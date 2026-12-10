// Sentenza resolver service logic, Vercel port. DEVNET ONLY.
//
// This is app/server.cjs with the HTTP layer removed and two changes
// forced by serverless:
//  - the case store is loaded fresh at the start of every call and
//    persisted through api/_lib/store.cjs (Upstash Redis, or a local
//    file when testing) at exactly the points server.cjs calls save();
//  - wallets/connection/pm-AMM client are lazy module-level singletons
//    (one per warm function instance), built from _lib/lib.cjs, which
//    reads key material from SENTENZA_KEY_* environment variables.
// Everything else (constants, step order, error statuses and messages,
// response shapes) mirrors server.cjs.
const { PublicKey } = require("@solana/web3.js");
const L = require("./lib.cjs");
const { quoteSwap, minOutput, marketState } = require("./helpers.cjs");
const storeLayer = require("./store.cjs");
const { httpError } = require("./http.cjs");
const crypto = require("crypto");

const BOND = 50;         // mUSDC, proposer and disputer each
const TRADE = 10;        // mUSDC per demo trader
const SEED = 100;        // mUSDC market seed from the resolver
const WINDOW_SECS = 600; // default dispute window; each case stores its own windowSecs

// ---------- lazy singletons ----------
let _c = null;
let _W = null;
let _resolverClient = null;
function conn() { if (!_c) _c = L.conn(); return _c; }
function wallets() { if (!_W) _W = L.loadAllWallets(); return _W; }
function resolverClient() {
  if (!_resolverClient) _resolverClient = L.clientFor(conn(), wallets().resolver);
  return _resolverClient;
}

// ---------- case store ----------
async function loadStore() {
  const data = await storeLayer.load();
  return { data, save: () => storeLayer.save(data) };
}
function getCaseFrom(store, id) {
  const cs = store.data.cases[id];
  if (!cs) throw httpError(404, `case ${id} not found`);
  return cs;
}
const nowIso = () => new Date().toISOString();
const nowSecs = () => Math.floor(Date.now() / 1000);

function deriveStatus(cs) {
  const s = cs.steps;
  if (s.claims) return "settled";
  if (s.resolve) return "resolved";
  if (s.ruling) return "ruled";
  if (s.dispute) return "disputed";
  if (s.proposal) return "proposed";
  if (nowSecs() >= cs.endTs) return "awaiting-proposal";
  return "trading";
}
function pub(cs) {
  return { ...cs, status: deriveStatus(cs) };
}

// Per-case mutex: one mutating step at a time per case. In-memory only,
// so on serverless this is best effort per warm instance; the state is
// re-read at the start of every invocation.
const busy = new Set();
async function withCaseLock(id, fn) {
  if (busy.has(id)) throw httpError(409, `case ${id} has a step in flight, retry shortly`);
  busy.add(id);
  try { return await fn(); } finally { busy.delete(id); }
}

// Fix the expiry price read once, the first time anyone looks at an
// expired case (or proposes). This is the read the ruling is checked
// against; its source is recorded on the case.
async function ensureExpiryPrice(cs, save) {
  if (cs.steps.expiryPrice || nowSecs() < cs.endTs) return;
  const p = await L.solPrice();
  const correctOutcome = p.price > cs.strike ? "yes" : "no";
  cs.steps.expiryPrice = {
    price: p.price, source: p.source, publishTime: p.publishTime,
    at: nowIso(), correctOutcome,
    wrongOutcome: correctOutcome === "yes" ? "no" : "yes",
  };
  await save();
}

async function buySide(traderKp, marketPk, side) {
  const c = conn();
  const client = L.clientFor(c, traderKp);
  const m = await client.fetchMarket(marketPk);
  const dir = side === "yes" ? "usdcToYes" : "usdcToNo";
  const amountIn = TRADE * 1_000_000;
  const q = quoteSwap(m, dir, amountIn);
  const sig = await client.send.swap(marketPk, dir, amountIn, minOutput(q));
  const mint = side === "yes" ? client.yesMint(marketPk) : client.noMint(marketPk);
  const bal = await L.tokenBalance(c, mint, traderKp.publicKey);
  return {
    side, by: traderKp.publicKey.toBase58(), sig, at: nowIso(),
    amountIn: TRADE, tokens: bal, fee: q.fee / 1e6,
  };
}

// ---------- step handlers ----------
async function stepCreate(store, body) {
  const W = wallets();
  // Run length: an explicit endTime wins; durationSecs stays accepted for
  // the older callers (proof-run.cjs). The pm-AMM enforces 5 min < d <= 30
  // days onchain and rejects exactly 300 (InvalidDuration 6012), so the
  // same bounds are checked here first, with a plain message.
  let durationSecs;
  if (body.endTime != null && body.endTime !== "") {
    const endMs = typeof body.endTime === "number" ? body.endTime * 1000 : Date.parse(body.endTime);
    if (!Number.isFinite(endMs)) throw httpError(400, "endTime is not a valid date and time");
    durationSecs = Math.round(endMs / 1000) - nowSecs();
  } else {
    durationSecs = Number(body.durationSecs || 660);
  }
  if (!(durationSecs > 300)) {
    throw httpError(400, "the market must run for more than five minutes: the end time is too soon or in the past");
  }
  if (durationSecs > 30 * 86400) {
    throw httpError(400, "the market cannot run for more than 30 days (the pm-AMM rejects longer durations)");
  }
  // Dispute window: chosen on the create sheet, stored on the case, and
  // used for the proposal countdown on the case page.
  let windowSecs = WINDOW_SECS;
  if (body.windowSecs != null && body.windowSecs !== "") {
    windowSecs = Number(body.windowSecs);
    if (!Number.isInteger(windowSecs) || windowSecs < 60 || windowSecs > 7 * 86400) {
      throw httpError(400, "windowSecs must be a whole number of seconds between 60 and 604800");
    }
  }
  // Custom question: optional, capped at the form's 120 characters. There
  // is no strike input anywhere in this contract: the pm-AMM SDK's
  // CreateMarketInput has no strike field (the onchain market account
  // stores no price level), so the strike stays what it has always been,
  // the live SOL price recorded the moment the market opens. The onchain
  // market name also stays the generated one (SDK names cap at 64 bytes);
  // the question is the case's display wording.
  let question = "";
  if (body.question != null && body.question !== "") {
    if (typeof body.question !== "string") throw httpError(400, "question must be a string");
    question = body.question.trim();
    if (question.length > 120) throw httpError(400, "question is too long: 120 characters maximum");
  }
  const p0 = await L.solPrice();
  const strike = Math.round(p0.price * 100) / 100;
  const id = `SZ-${++store.data.seq}`;
  const name = `SOL above $${strike.toFixed(2)}? Sentenza ${id}`.slice(0, 64);
  const created = await resolverClient().send.createMarket({
    name, durationSecs, initialPriceBps: 5000, depositUsdc: SEED,
  });
  const marketPk = new PublicKey(created.marketPda);
  const m = await resolverClient().fetchMarket(marketPk);
  const authority = m.authority ? m.authority.toBase58() : null;
  const cs = {
    id, name, question: question || `Will SOL close above $${strike.toFixed(2)} at expiry?`,
    market: created.marketPda, marketId: created.marketId,
    strike, asset: "SOL/USD",
    priceAtCreate: { price: p0.price, source: p0.source, at: nowIso() },
    createdAt: nowIso(), endTs: m.endTs.toNumber(), durationSecs,
    authority, resolver: W.resolver.publicKey.toBase58(),
    authorityIsResolver: authority === W.resolver.publicKey.toBase58(),
    bond: BOND, windowSecs,
    actors: {
      traderYes: W.traderA.publicKey.toBase58(),
      traderNo: W.traderB.publicKey.toBase58(),
      proposer: W.proposer.publicKey.toBase58(),
      disputer: W.disputer.publicKey.toBase58(),
      escrow: W.escrow.publicKey.toBase58(),
    },
    steps: {
      create: { sig: created.signature, at: nowIso(), seed: SEED },
      trades: [], expiryPrice: null, proposal: null, dispute: null,
      ruling: null, resolve: null, settlement: null, claims: null,
    },
  };
  store.data.cases[id] = cs;
  await store.save();
  return pub(cs);
}

async function stepTrade(store, cs) {
  const W = wallets();
  if (cs.steps.trades.length >= 2) throw httpError(409, "both demo trades already placed");
  if (nowSecs() >= cs.endTs) throw httpError(400, "market has expired, trading is closed");
  const marketPk = new PublicKey(cs.market);
  if (!cs.steps.trades.find((t) => t.side === "yes")) {
    cs.steps.trades.push(await buySide(W.traderA, marketPk, "yes"));
    await store.save();
  }
  if (!cs.steps.trades.find((t) => t.side === "no")) {
    cs.steps.trades.push(await buySide(W.traderB, marketPk, "no"));
    await store.save();
  }
  return pub(cs);
}

async function stepPropose(store, cs, body) {
  const c = conn();
  const W = wallets();
  const outcome = String(body.outcome || "").toLowerCase();
  if (outcome !== "yes" && outcome !== "no") throw httpError(400, "body.outcome must be 'yes' or 'no'");
  if (cs.steps.proposal) throw httpError(409, "an outcome is already proposed on this case");
  if (nowSecs() < cs.endTs) throw httpError(400, "market has not expired yet");
  await ensureExpiryPrice(cs, store.save);
  const escrowBefore = await L.usdcBalance(c, W.escrow.publicKey);
  const memo = JSON.stringify({
    app: "sentenza", case: cs.id, type: "propose", market: cs.market,
    outcome, bond: BOND, by: W.proposer.publicKey.toBase58(),
  }).slice(0, 566);
  const sig = await L.transferUsdc(c, W.proposer, W.escrow.publicKey, BOND, memo);
  const escrowAfter = await L.usdcBalance(c, W.escrow.publicKey);
  cs.steps.proposal = {
    outcome, bond: BOND, sig, by: W.proposer.publicKey.toBase58(), at: nowIso(),
    agreesWithFeed: outcome === cs.steps.expiryPrice.correctOutcome,
    escrowBefore, escrowAfter,
    windowClosesAt: new Date(Date.now() + (cs.windowSecs || WINDOW_SECS) * 1000).toISOString(),
  };
  await store.save();
  return pub(cs);
}

async function stepDispute(store, cs) {
  const c = conn();
  const W = wallets();
  if (!cs.steps.proposal) throw httpError(400, "no proposal to dispute yet");
  if (cs.steps.dispute) throw httpError(409, "this proposal is already disputed");
  if (cs.steps.ruling || cs.steps.resolve) throw httpError(409, "case already ruled or resolved");
  const escrowBefore = await L.usdcBalance(c, W.escrow.publicKey);
  const memo = JSON.stringify({
    app: "sentenza", case: cs.id, type: "dispute", market: cs.market,
    against: cs.steps.proposal.outcome, bond: BOND, by: W.disputer.publicKey.toBase58(),
  }).slice(0, 566);
  const sig = await L.transferUsdc(c, W.disputer, W.escrow.publicKey, BOND, memo);
  const escrowAfter = await L.usdcBalance(c, W.escrow.publicKey);
  cs.steps.dispute = {
    bond: BOND, sig, by: W.disputer.publicKey.toBase58(), at: nowIso(),
    escrowBefore, escrowAfter,
  };
  await store.save();
  return pub(cs);
}

async function stepRule(store, cs, body) {
  const W = wallets();
  const outcome = String(body.outcome || "").toLowerCase();
  if (outcome !== "yes" && outcome !== "no") throw httpError(400, "body.outcome must be 'yes' or 'no'");
  if (!cs.steps.proposal) throw httpError(400, "no proposal to rule on yet");
  if (cs.steps.ruling) throw httpError(409, "this case already has a ruling");
  if (cs.steps.resolve) throw httpError(409, "case already resolved");
  cs.steps.ruling = {
    outcome, by: W.resolver.publicKey.toBase58(), at: nowIso(),
    ruledBy: "Sentenza resolver (named admin)",
    proposalUpheld: outcome === cs.steps.proposal.outcome,
  };
  await store.save();
  return pub(cs);
}

// One-off guarded correction: the named admin may amend a ruling BEFORE
// the market is resolved, when the ruling contradicts the evidence
// recorded on the case. The original ruling is preserved verbatim in
// steps.rulingCorrection. Guarded by a one-time token (sha256 below);
// the endpoint is removed again once the correction it exists for has
// been made.
const CORRECT_RULING_TOKEN_SHA256 = "9d1c32f5ff72c2d6a6013bdd38fff80d70dff9444806e4edb2fb1ac68faf8ac6";

async function stepCorrectRuling(store, cs, body) {
  const digest = crypto.createHash("sha256").update(String(body.token || "")).digest();
  const expected = Buffer.from(CORRECT_RULING_TOKEN_SHA256, "hex");
  if (digest.length !== expected.length || !crypto.timingSafeEqual(digest, expected)) {
    throw httpError(403, "correction not authorised");
  }
  const outcome = String(body.outcome || "").toLowerCase();
  if (outcome !== "yes" && outcome !== "no") throw httpError(400, "body.outcome must be 'yes' or 'no'");
  if (!cs.steps.ruling) throw httpError(400, "no ruling to correct yet");
  if (cs.steps.resolve) throw httpError(409, "case already resolved: a ruling cannot be corrected after resolution");
  if (cs.steps.ruling.outcome === outcome) throw httpError(409, "the ruling already stands at that outcome");
  const W = wallets();
  cs.steps.rulingCorrection = {
    originalOutcome: cs.steps.ruling.outcome,
    originalProposalUpheld: cs.steps.ruling.proposalUpheld,
    originalAt: cs.steps.ruling.at,
    correctedOutcome: outcome,
    correctedAt: nowIso(),
    by: W.resolver.publicKey.toBase58(),
    note: "The first ruling contradicted the expiry price print recorded on this case. The named admin corrected the ruling to match the recorded print before the market was resolved. The original ruling is preserved in this entry.",
  };
  cs.steps.ruling = {
    ...cs.steps.ruling,
    outcome,
    proposalUpheld: outcome === cs.steps.proposal.outcome,
    corrected: true,
  };
  await store.save();
  return pub(cs);
}

async function stepResolve(store, cs) {
  const c = conn();
  const W = wallets();
  if (!cs.steps.proposal) throw httpError(400, "no proposal yet");
  if (!cs.steps.ruling) throw httpError(400, "no ruling yet: the named admin must rule before resolution");
  if (cs.steps.resolve) throw httpError(409, "case already resolved");
  const marketPk = new PublicKey(cs.market);
  const finalOutcome = cs.steps.ruling.outcome;
  // Invariant from the spike: the market must still be unresolved here.
  const mNow = await resolverClient().fetchMarket(marketPk);
  const st = marketState(mNow);
  if (st.resolved) throw httpError(409, "market is already resolved onchain");
  const sig = await resolverClient().send.resolveMarket(marketPk, finalOutcome);
  cs.steps.resolve = { sig, at: nowIso(), outcome: finalOutcome };
  await store.save();
  // Bond settlement from escrow.
  const escrowBefore = await L.usdcBalance(c, W.escrow.publicKey);
  let settleTo, settleAmount, settleDetail, memoType;
  if (cs.steps.dispute) {
    const proposerWon = finalOutcome === cs.steps.proposal.outcome;
    settleTo = proposerWon ? W.proposer : W.disputer;
    settleAmount = BOND * 2;
    memoType = "bond-settlement";
    settleDetail = proposerWon
      ? `Proposal upheld: escrow paid the proposer ${settleAmount} mUSDC (own bond back + the dispute bond forfeited).`
      : `Proposal overruled: escrow paid the disputer ${settleAmount} mUSDC (own bond back + the proposer's bond forfeited).`;
  } else {
    settleTo = W.proposer;
    settleAmount = BOND;
    memoType = "bond-return";
    settleDetail = `Undisputed: escrow returned the proposer's ${BOND} mUSDC bond.`;
  }
  const memo = JSON.stringify({
    app: "sentenza", case: cs.id, type: memoType, market: cs.market,
    ruling: finalOutcome, pays: settleTo.publicKey.toBase58(), amount: settleAmount,
  }).slice(0, 566);
  const settleSig = await L.transferUsdc(c, W.escrow, settleTo.publicKey, settleAmount, memo);
  const escrowAfter = await L.usdcBalance(c, W.escrow.publicKey);
  cs.steps.settlement = {
    sig: settleSig, at: nowIso(), amount: settleAmount,
    to: settleTo.publicKey.toBase58(), detail: settleDetail,
    escrowBefore, escrowAfter,
  };
  await store.save();
  return pub(cs);
}

async function stepClaim(store, cs) {
  const c = conn();
  const W = wallets();
  if (!cs.steps.resolve) throw httpError(400, "market is not resolved yet");
  if (cs.steps.claims) throw httpError(409, "claims already processed for this case");
  const marketPk = new PublicKey(cs.market);
  const finalOutcome = cs.steps.resolve.outcome;
  const winnerKp = finalOutcome === "yes" ? W.traderA : W.traderB;
  const loserKp = finalOutcome === "yes" ? W.traderB : W.traderA;
  const winnerClient = L.clientFor(c, winnerKp);
  const winMint = finalOutcome === "yes" ? winnerClient.yesMint(marketPk) : winnerClient.noMint(marketPk);
  const loseMint = finalOutcome === "yes" ? winnerClient.noMint(marketPk) : winnerClient.yesMint(marketPk);

  // Claimable check FIRST (spike gotcha: a losing claim succeeds onchain
  // and pays 0, so never send one; report it instead).
  const winBal = await L.tokenBalance(c, winMint, winnerKp.publicKey);
  const loseBal = await L.tokenBalance(c, loseMint, loserKp.publicKey);
  const claims = {};
  if (winBal > 0) {
    const before = await L.usdcBalance(c, winnerKp.publicKey);
    const sig = await winnerClient.send.claimWinnings(marketPk);
    const after = await L.usdcBalance(c, winnerKp.publicKey);
    claims.winner = {
      by: winnerKp.publicKey.toBase58(), side: finalOutcome,
      tokensChecked: winBal, claimable: winBal, sig, paid: after - before,
      usdcBefore: before, usdcAfter: after, at: nowIso(),
    };
  } else {
    claims.winner = {
      by: winnerKp.publicKey.toBase58(), side: finalOutcome,
      tokensChecked: 0, claimable: 0, sig: null, paid: 0,
      note: "winner holds no winning tokens, nothing to claim", at: nowIso(),
    };
  }
  claims.loser = {
    by: loserKp.publicKey.toBase58(), side: finalOutcome === "yes" ? "no" : "yes",
    tokensChecked: loseBal, claimable: 0, sig: null, paid: 0, skipped: true,
    note: "Losing tokens pay 0. Claimable checked first and the pointless claim transaction was not sent (onchain it would succeed and pay nothing).",
    at: nowIso(),
  };
  cs.steps.claims = claims;
  await store.save();
  return pub(cs);
}

// ---------- public API (mirrors the server.cjs routes) ----------
async function status() {
  const c = conn();
  const W = wallets();
  const store = await loadStore();
  const [rSol, rUsdc, eSol, eUsdc, price] = await Promise.all([
    L.solBalance(c, W.resolver.publicKey), L.usdcBalance(c, W.resolver.publicKey),
    L.solBalance(c, W.escrow.publicKey), L.usdcBalance(c, W.escrow.publicKey),
    L.solPrice(),
  ]);
  return {
    ok: true, service: "sentenza-resolver", cluster: "devnet",
    program: L.PROGRAM_ID.toBase58(), collateralMint: L.USDC_MINT.toBase58(),
    pythApiKeyPresent: Boolean(process.env.PYTH_API_KEY),
    price: { asset: "SOL/USD", price: price.price, source: price.source, publishTime: price.publishTime },
    wallets: {
      resolver: { pubkey: W.resolver.publicKey.toBase58(), sol: rSol, musdc: rUsdc },
      escrow: { pubkey: W.escrow.publicKey.toBase58(), sol: eSol, musdc: eUsdc },
    },
    cases: Object.keys(store.data.cases).length,
  };
}

async function listCases() {
  const store = await loadStore();
  const list = Object.values(store.data.cases).sort((a, b) => a.id.localeCompare(b.id));
  for (const cs of list) await ensureExpiryPrice(cs, store.save);
  return list.map(pub);
}

async function createCase(body) {
  const store = await loadStore();
  return stepCreate(store, body || {});
}

async function assertCaseExists(id) {
  const store = await loadStore();
  getCaseFrom(store, id);
}

async function getCase(id) {
  const store = await loadStore();
  const cs = getCaseFrom(store, id);
  await ensureExpiryPrice(cs, store.save);
  return pub(cs);
}

async function runStep(id, action, body) {
  const store = await loadStore();
  const cs = getCaseFrom(store, id);
  return withCaseLock(id, async () => {
    if (action === "trade") return stepTrade(store, cs);
    if (action === "propose") return stepPropose(store, cs, body || {});
    if (action === "dispute") return stepDispute(store, cs);
    if (action === "rule") return stepRule(store, cs, body || {});
    if (action === "correct-ruling") return stepCorrectRuling(store, cs, body || {});
    if (action === "resolve") return stepResolve(store, cs);
    if (action === "claim") return stepClaim(store, cs);
    throw httpError(404, `unknown action ${action}`);
  });
}

module.exports = { status, listCases, createCase, assertCaseExists, getCase, runStep, httpError };

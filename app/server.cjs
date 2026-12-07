// Sentenza resolver service. DEVNET ONLY.
//
// A plain node http service that runs the Sentenza referee loop on the
// pm-AMM: the resolver wallet creates every market (so it is the market's
// resolution authority), demo traders take both sides, outcomes are
// proposed and disputed against mUSDC bonds held by the escrow wallet
// (every bond movement is an SPL transfer with a Memo program record),
// a named admin (the resolver) rules, the market resolves onchain, bonds
// settle, and winners claim. No custom Solana program.
//
// Case state persists to data/cases.json after every step.
// Run: node server.cjs   (PORT env, default 8787)
const http = require("http");
const fs = require("fs");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const L = require("./lib.cjs");
const { quoteSwap, minOutput, marketState } = require("../spike/helpers.cjs");

const PORT = Number(process.env.PORT || 8787);
const SITE_DIR = path.join(__dirname, "site");
const DATA_DIR = path.join(__dirname, "data");
const CASES_FILE = path.join(DATA_DIR, "cases.json");
const BOND = 50;        // mUSDC, proposer and disputer each
const TRADE = 10;       // mUSDC per demo trader
const SEED = 100;       // mUSDC market seed from the resolver
const WINDOW_SECS = 600; // demo dispute window shown on the case page

fs.mkdirSync(DATA_DIR, { recursive: true });

const c = L.conn();
const W = L.loadAllWallets();
const resolverClient = L.clientFor(c, W.resolver);

// ---------- case store ----------
function loadStore() {
  if (fs.existsSync(CASES_FILE)) {
    try { return JSON.parse(fs.readFileSync(CASES_FILE, "utf8")); } catch { /* fall through */ }
  }
  return { seq: 2000, cases: {} };
}
const store = loadStore();
function save() {
  fs.writeFileSync(CASES_FILE, JSON.stringify(store, null, 2));
}
function getCase(id) {
  const cs = store.cases[id];
  if (!cs) throw httpError(404, `case ${id} not found`);
  return cs;
}
function httpError(status, message) {
  const e = new Error(message);
  e.status = status;
  return e;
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

// Per-case mutex: one mutating step at a time per case.
const busy = new Set();
async function withCaseLock(id, fn) {
  if (busy.has(id)) throw httpError(409, `case ${id} has a step in flight, retry shortly`);
  busy.add(id);
  try { return await fn(); } finally { busy.delete(id); }
}

// Fix the expiry price read once, the first time anyone looks at an
// expired case (or proposes). This is the read the ruling is checked
// against; its source is recorded on the case.
async function ensureExpiryPrice(cs) {
  if (cs.steps.expiryPrice || nowSecs() < cs.endTs) return;
  const p = await L.solPrice();
  const correctOutcome = p.price > cs.strike ? "yes" : "no";
  cs.steps.expiryPrice = {
    price: p.price, source: p.source, publishTime: p.publishTime,
    at: nowIso(), correctOutcome,
    wrongOutcome: correctOutcome === "yes" ? "no" : "yes",
  };
  save();
}

async function buySide(traderKp, marketPk, side) {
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
async function stepCreate(body) {
  const durationSecs = Number(body.durationSecs || 660);
  if (!(durationSecs > 300)) {
    throw httpError(400, "durationSecs must be greater than 300 (the pm-AMM rejects 300 exactly, InvalidDuration 6012)");
  }
  const p0 = await L.solPrice();
  const strike = Math.round(p0.price * 100) / 100;
  const id = `SZ-${++store.seq}`;
  const name = `SOL above $${strike.toFixed(2)}? Sentenza ${id}`.slice(0, 64);
  const created = await resolverClient.send.createMarket({
    name, durationSecs, initialPriceBps: 5000, depositUsdc: SEED,
  });
  const marketPk = new PublicKey(created.marketPda);
  const m = await resolverClient.fetchMarket(marketPk);
  const authority = m.authority ? m.authority.toBase58() : null;
  const cs = {
    id, name, question: `Will SOL close above $${strike.toFixed(2)} at expiry?`,
    market: created.marketPda, marketId: created.marketId,
    strike, asset: "SOL/USD",
    priceAtCreate: { price: p0.price, source: p0.source, at: nowIso() },
    createdAt: nowIso(), endTs: m.endTs.toNumber(), durationSecs,
    authority, resolver: W.resolver.publicKey.toBase58(),
    authorityIsResolver: authority === W.resolver.publicKey.toBase58(),
    bond: BOND, windowSecs: WINDOW_SECS,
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
  store.cases[id] = cs;
  save();
  return pub(cs);
}

async function stepTrade(cs) {
  if (cs.steps.trades.length >= 2) throw httpError(409, "both demo trades already placed");
  if (nowSecs() >= cs.endTs) throw httpError(400, "market has expired, trading is closed");
  const marketPk = new PublicKey(cs.market);
  if (!cs.steps.trades.find((t) => t.side === "yes")) {
    cs.steps.trades.push(await buySide(W.traderA, marketPk, "yes"));
    save();
  }
  if (!cs.steps.trades.find((t) => t.side === "no")) {
    cs.steps.trades.push(await buySide(W.traderB, marketPk, "no"));
    save();
  }
  return pub(cs);
}

async function stepPropose(cs, body) {
  const outcome = String(body.outcome || "").toLowerCase();
  if (outcome !== "yes" && outcome !== "no") throw httpError(400, "body.outcome must be 'yes' or 'no'");
  if (cs.steps.proposal) throw httpError(409, "an outcome is already proposed on this case");
  if (nowSecs() < cs.endTs) throw httpError(400, "market has not expired yet");
  await ensureExpiryPrice(cs);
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
    windowClosesAt: new Date(Date.now() + WINDOW_SECS * 1000).toISOString(),
  };
  save();
  return pub(cs);
}

async function stepDispute(cs) {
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
  save();
  return pub(cs);
}

async function stepRule(cs, body) {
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
  save();
  return pub(cs);
}

async function stepResolve(cs) {
  if (!cs.steps.proposal) throw httpError(400, "no proposal yet");
  if (!cs.steps.ruling) throw httpError(400, "no ruling yet: the named admin must rule before resolution");
  if (cs.steps.resolve) throw httpError(409, "case already resolved");
  const marketPk = new PublicKey(cs.market);
  const finalOutcome = cs.steps.ruling.outcome;
  // Invariant from the spike: the market must still be unresolved here.
  const mNow = await resolverClient.fetchMarket(marketPk);
  const st = marketState(mNow);
  if (st.resolved) throw httpError(409, "market is already resolved onchain");
  const sig = await resolverClient.send.resolveMarket(marketPk, finalOutcome);
  cs.steps.resolve = { sig, at: nowIso(), outcome: finalOutcome };
  save();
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
  save();
  return pub(cs);
}

async function stepClaim(cs) {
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
  save();
  return pub(cs);
}

// ---------- http ----------
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".svg": "image/svg+xml", ".md": "text/markdown; charset=utf-8",
};

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj, null, 2);
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (ch) => { data += ch; if (data.length > 1e6) req.destroy(); });
    req.on("end", () => {
      if (!data) return resolve({});
      try { resolve(JSON.parse(data)); } catch { reject(httpError(400, "request body is not valid JSON")); }
    });
    req.on("error", reject);
  });
}

async function api(req, res, parts) {
  const [, resource, id, action] = parts; // ["api", ...]
  if (resource === "status" && req.method === "GET") {
    const [rSol, rUsdc, eSol, eUsdc, price] = await Promise.all([
      L.solBalance(c, W.resolver.publicKey), L.usdcBalance(c, W.resolver.publicKey),
      L.solBalance(c, W.escrow.publicKey), L.usdcBalance(c, W.escrow.publicKey),
      L.solPrice(),
    ]);
    return sendJson(res, 200, {
      ok: true, service: "sentenza-resolver", cluster: "devnet",
      program: L.PROGRAM_ID.toBase58(), collateralMint: L.USDC_MINT.toBase58(),
      pythApiKeyPresent: Boolean(process.env.PYTH_API_KEY),
      price: { asset: "SOL/USD", price: price.price, source: price.source, publishTime: price.publishTime },
      wallets: {
        resolver: { pubkey: W.resolver.publicKey.toBase58(), sol: rSol, musdc: rUsdc },
        escrow: { pubkey: W.escrow.publicKey.toBase58(), sol: eSol, musdc: eUsdc },
      },
      cases: Object.keys(store.cases).length,
    });
  }
  if (resource === "cases" && !id) {
    if (req.method === "GET") {
      const list = Object.values(store.cases).sort((a, b) => a.id.localeCompare(b.id));
      for (const cs of list) await ensureExpiryPrice(cs);
      return sendJson(res, 200, list.map(pub));
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      return sendJson(res, 201, await stepCreate(body));
    }
  }
  if (resource === "cases" && id) {
    const cs = getCase(id);
    if (req.method === "GET" && !action) {
      await ensureExpiryPrice(cs);
      return sendJson(res, 200, pub(cs));
    }
    if (req.method === "POST" && action) {
      const body = await readBody(req);
      const out = await withCaseLock(id, async () => {
        if (action === "trade") return stepTrade(cs);
        if (action === "propose") return stepPropose(cs, body);
        if (action === "dispute") return stepDispute(cs);
        if (action === "rule") return stepRule(cs, body);
        if (action === "resolve") return stepResolve(cs);
        if (action === "claim") return stepClaim(cs);
        throw httpError(404, `unknown action ${action}`);
      });
      return sendJson(res, 200, out);
    }
  }
  throw httpError(404, "not found");
}

function serveStatic(req, res, urlPath) {
  let p = decodeURIComponent(urlPath);
  if (p === "/") p = "/index.html";
  const file = path.join(SITE_DIR, p);
  if (!file.startsWith(SITE_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404, { "content-type": "text/plain" });
    return res.end("not found");
  }
  res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    if (req.method === "OPTIONS") return sendJson(res, 204, {});
    if (u.pathname.startsWith("/api/")) {
      return await api(req, res, u.pathname.split("/").filter(Boolean));
    }
    return serveStatic(req, res, u.pathname);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    return sendJson(res, status, { error: String(e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`sentenza resolver service on http://localhost:${PORT} (devnet)`);
  console.log(`resolver ${W.resolver.publicKey.toBase58()} · escrow ${W.escrow.publicKey.toBase58()}`);
});

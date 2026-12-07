// Proof run: drive ONE full disputed case through the resolver service's
// HTTP API only (no direct chain calls here). Create -> trade -> wait for
// expiry -> propose the WRONG outcome -> dispute -> rule for the correct
// outcome -> resolve + settle bonds -> winner claim, loser claim check.
// Exports the finished case to site/data/latest-case.json.
const fs = require("fs");
const path = require("path");

const BASE = process.env.SENTENZA_API || "http://localhost:8787";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

async function call(method, p, body) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(300_000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} -> ${res.status}: ${j.error || JSON.stringify(j)}`);
  return j;
}

async function main() {
  const status0 = await call("GET", "/api/status");
  const escrowStart = status0.wallets.escrow.musdc;
  log(`service up. price $${status0.price.price} (${status0.price.source}). escrow start: ${escrowStart} mUSDC`);

  const cs = await call("POST", "/api/cases", { durationSecs: 660 });
  log(`case ${cs.id} created: market ${cs.market}, strike $${cs.strike}, create sig ${cs.steps.create.sig}, authorityIsResolver=${cs.authorityIsResolver}`);
  if (!cs.authorityIsResolver) throw new Error("market authority is not the resolver");

  const traded = await call("POST", `/api/cases/${cs.id}/trade`);
  for (const t of traded.steps.trades) log(`trade ${t.side}: sig ${t.sig}, ${t.tokens} tokens, fee ${t.fee}`);

  log(`waiting for expiry at ${new Date(cs.endTs * 1000).toISOString()} ...`);
  let cur = traded;
  for (;;) {
    await sleep(20_000);
    cur = await call("GET", `/api/cases/${cs.id}`);
    if (cur.steps.expiryPrice) break;
    log(`not expired yet (${cur.status})`);
  }
  const ex = cur.steps.expiryPrice;
  log(`expiry price $${ex.price} (${ex.source}) vs strike $${cur.strike} -> correct ${ex.correctOutcome}, wrong ${ex.wrongOutcome}`);

  const proposed = await call("POST", `/api/cases/${cs.id}/propose`, { outcome: ex.wrongOutcome });
  log(`proposed WRONG outcome ${ex.wrongOutcome}: bond sig ${proposed.steps.proposal.sig}, escrow ${proposed.steps.proposal.escrowBefore} -> ${proposed.steps.proposal.escrowAfter}, agreesWithFeed=${proposed.steps.proposal.agreesWithFeed}`);

  const disputed = await call("POST", `/api/cases/${cs.id}/dispute`);
  log(`disputed: bond sig ${disputed.steps.dispute.sig}, escrow -> ${disputed.steps.dispute.escrowAfter}`);

  const ruled = await call("POST", `/api/cases/${cs.id}/rule`, { outcome: ex.correctOutcome });
  log(`ruled ${ruled.steps.ruling.outcome} by ${ruled.steps.ruling.ruledBy}, proposalUpheld=${ruled.steps.ruling.proposalUpheld}`);

  const resolved = await call("POST", `/api/cases/${cs.id}/resolve`);
  log(`resolved: sig ${resolved.steps.resolve.sig}; settlement: ${resolved.steps.settlement.detail} sig ${resolved.steps.settlement.sig}, escrow -> ${resolved.steps.settlement.escrowAfter}`);

  const claimed = await call("POST", `/api/cases/${cs.id}/claim`);
  log(`winner claim: sig ${claimed.steps.claims.winner.sig}, paid ${claimed.steps.claims.winner.paid}`);
  log(`loser claim check: claimable ${claimed.steps.claims.loser.claimable}, paid ${claimed.steps.claims.loser.paid}, skipped=${claimed.steps.claims.loser.skipped}`);

  const status1 = await call("GET", "/api/status");
  const escrowEnd = status1.wallets.escrow.musdc;
  log(`escrow end: ${escrowEnd} mUSDC (start ${escrowStart})`);
  if (escrowEnd !== escrowStart) throw new Error(`escrow does not reconcile: ${escrowStart} -> ${escrowEnd}`);

  const outFile = path.join(__dirname, "site", "data", "latest-case.json");
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify({ exportedAt: new Date().toISOString(), escrowStart, escrowEnd, case: claimed }, null, 2));
  log(`exported completed case to ${outFile}`);
  console.log(JSON.stringify({ caseId: claimed.id, market: claimed.market, escrowStart, escrowEnd }, null, 2));
  log("PROOF RUN COMPLETE");
}

main().catch((e) => { console.error("PROOF RUN FAILED:", e); process.exit(1); });

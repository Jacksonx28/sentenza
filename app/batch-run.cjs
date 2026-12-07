// Batch driver: run ONE case through the resolver service's HTTP API only.
// Usage: node batch-run.cjs disputed|undisputed [durationSecs]
// - disputed:   propose WRONG outcome -> dispute -> rule correct -> resolve
//               (settlement pays disputer 100) -> winner claim, loser check.
// - undisputed: propose CORRECT outcome -> no dispute -> resolve (bond
//               returned in full to proposer) -> winner claim, loser check.
// After completion, verifies via GET /api/status that the escrow wallet is
// back to exactly its starting balance. Does NOT write latest-case.json
// (the service's own export path handles that).
const BASE = process.env.SENTENZA_API || "http://localhost:8787";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);

const mode = process.argv[2];
const durationSecs = parseInt(process.argv[3] || "420", 10);
if (!["disputed", "undisputed"].includes(mode)) {
  console.error("usage: node batch-run.cjs disputed|undisputed [durationSecs]");
  process.exit(2);
}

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
  log(`[${mode}] service up. price $${status0.price.price} (${status0.price.source}). escrow start: ${escrowStart} mUSDC`);

  const cs = await call("POST", "/api/cases", { durationSecs });
  log(`[${mode}] case ${cs.id} created: market ${cs.market}, strike $${cs.strike}, create sig ${cs.steps.create.sig}, authorityIsResolver=${cs.authorityIsResolver}`);
  if (!cs.authorityIsResolver) throw new Error("market authority is not the resolver");

  const traded = await call("POST", `/api/cases/${cs.id}/trade`);
  for (const t of traded.steps.trades) log(`[${mode}] trade ${t.side}: sig ${t.sig}, ${t.tokens} tokens, fee ${t.fee}`);

  log(`[${mode}] waiting for expiry at ${new Date(cs.endTs * 1000).toISOString()} ...`);
  let cur = traded;
  for (;;) {
    await sleep(20_000);
    cur = await call("GET", `/api/cases/${cs.id}`);
    if (cur.steps.expiryPrice) break;
    log(`[${mode}] not expired yet (${cur.status})`);
  }
  const ex = cur.steps.expiryPrice;
  log(`[${mode}] expiry price $${ex.price} (${ex.source}) vs strike $${cur.strike} -> correct ${ex.correctOutcome}, wrong ${ex.wrongOutcome}`);

  let finalCase;
  if (mode === "disputed") {
    const proposed = await call("POST", `/api/cases/${cs.id}/propose`, { outcome: ex.wrongOutcome });
    log(`[${mode}] proposed WRONG outcome ${ex.wrongOutcome}: bond sig ${proposed.steps.proposal.sig}, escrow ${proposed.steps.proposal.escrowBefore} -> ${proposed.steps.proposal.escrowAfter}, agreesWithFeed=${proposed.steps.proposal.agreesWithFeed}`);

    const disputed = await call("POST", `/api/cases/${cs.id}/dispute`);
    log(`[${mode}] disputed: bond sig ${disputed.steps.dispute.sig}, escrow -> ${disputed.steps.dispute.escrowAfter}`);

    const ruled = await call("POST", `/api/cases/${cs.id}/rule`, { outcome: ex.correctOutcome });
    log(`[${mode}] ruled ${ruled.steps.ruling.outcome} by ${ruled.steps.ruling.ruledBy}, proposalUpheld=${ruled.steps.ruling.proposalUpheld}`);

    const resolved = await call("POST", `/api/cases/${cs.id}/resolve`);
    log(`[${mode}] resolved: sig ${resolved.steps.resolve.sig}; settlement: ${resolved.steps.settlement.detail} sig ${resolved.steps.settlement.sig}, escrow -> ${resolved.steps.settlement.escrowAfter}`);
    finalCase = resolved;
  } else {
    const proposed = await call("POST", `/api/cases/${cs.id}/propose`, { outcome: ex.correctOutcome });
    log(`[${mode}] proposed CORRECT outcome ${ex.correctOutcome}: bond sig ${proposed.steps.proposal.sig}, escrow ${proposed.steps.proposal.escrowBefore} -> ${proposed.steps.proposal.escrowAfter}, agreesWithFeed=${proposed.steps.proposal.agreesWithFeed}`);

    // The service requires a ruling on record before /resolve in all paths:
    // undisputed, the named admin confirms the standing proposal.
    const ruled = await call("POST", `/api/cases/${cs.id}/rule`, { outcome: ex.correctOutcome });
    log(`[${mode}] ruled ${ruled.steps.ruling.outcome} by ${ruled.steps.ruling.ruledBy}, proposalUpheld=${ruled.steps.ruling.proposalUpheld}`);

    const resolved = await call("POST", `/api/cases/${cs.id}/resolve`);
    log(`[${mode}] resolved (undisputed): sig ${resolved.steps.resolve.sig}; settlement: ${resolved.steps.settlement.detail} sig ${resolved.steps.settlement.sig}, escrow -> ${resolved.steps.settlement.escrowAfter}`);
    finalCase = resolved;
  }

  const claimed = await call("POST", `/api/cases/${cs.id}/claim`);
  log(`[${mode}] winner claim: sig ${claimed.steps.claims.winner.sig}, paid ${claimed.steps.claims.winner.paid}`);
  log(`[${mode}] loser claim check: claimable ${claimed.steps.claims.loser.claimable}, paid ${claimed.steps.claims.loser.paid}, skipped=${claimed.steps.claims.loser.skipped}`);
  finalCase = claimed;

  const status1 = await call("GET", "/api/status");
  const escrowEnd = status1.wallets.escrow.musdc;
  log(`[${mode}] escrow end: ${escrowEnd} mUSDC (start ${escrowStart})`);
  if (escrowEnd !== escrowStart) throw new Error(`escrow does not reconcile: ${escrowStart} -> ${escrowEnd}`);
  if (escrowEnd !== 1000) throw new Error(`escrow is not exactly 1000 after case: ${escrowEnd}`);

  console.log("RESULT_JSON " + JSON.stringify({
    mode,
    caseId: finalCase.id,
    market: finalCase.market,
    strike: finalCase.strike,
    expiryPrice: ex,
    escrowStart,
    escrowEnd,
    steps: finalCase.steps,
  }));
  log(`[${mode}] CASE COMPLETE`);
}

main().catch((e) => { console.error("BATCH RUN FAILED:", e); process.exit(1); });

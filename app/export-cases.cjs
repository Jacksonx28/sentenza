// Export the completed cases from the resolver service's state file into
// the site's data folder, so the static site can show every completed case,
// not just the latest.
//
// Reads  app/data/cases.json          (service state; READ-ONLY here)
// Writes app/site/data/cases.json     (array of public records, newest first)
//        app/site/data/latest-case.json (the newest record alone)
//
// A public record has exactly the shape the proof run exports for one case:
// { exportedAt, escrowStart, escrowEnd, case }, where case is the service's
// case object plus its derived status (the same derivation the service's
// pub() applies). Nothing is stripped: the service state holds only public
// material (wallet addresses and transaction signatures), and nothing is
// added beyond the derived status.
//
// "Completed" means the market has been resolved and the bonds settled:
// derived status "settled" (claims recorded) or "resolved" (resolved and
// settled, claims not yet taken). Cases still trading, proposed, disputed
// or ruled are live-mode material and stay out of the recorded export.
//
// exportedAt is the case's own completion time (winner claim, else the
// settlement), not the wall clock of this export, so re-running the export
// is deterministic and the site's "Recorded ..." banner names the moment
// the case completed. escrowStart/escrowEnd come from the case record
// itself: the escrow balance before the proposal bond landed, and after
// the settlement payout.
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "data", "cases.json");
const OUT_DIR = path.join(__dirname, "site", "data");

// Same derivation as the resolver service (server.cjs deriveStatus),
// without the wall-clock branches, which only separate "trading" from
// "awaiting-proposal" and never apply to a completed case.
function deriveStatus(cs) {
  const s = cs.steps || {};
  if (s.claims) return "settled";
  if (s.resolve) return "resolved";
  if (s.ruling) return "ruled";
  if (s.dispute) return "disputed";
  if (s.proposal) return "proposed";
  return "trading";
}

function completionAt(cs) {
  const s = cs.steps || {};
  return (s.claims && s.claims.winner && s.claims.winner.at) ||
    (s.settlement && s.settlement.at) ||
    (s.resolve && s.resolve.at) ||
    cs.createdAt;
}

function toPublicRecord(cs) {
  const s = cs.steps || {};
  return {
    exportedAt: completionAt(cs),
    escrowStart: s.proposal ? s.proposal.escrowBefore : null,
    escrowEnd: s.settlement ? s.settlement.escrowAfter : null,
    case: { ...cs, status: deriveStatus(cs) },
  };
}

function main() {
  const store = JSON.parse(fs.readFileSync(SRC, "utf8"));
  const all = Object.values(store.cases || {});
  const completed = all.filter((cs) => {
    const st = deriveStatus(cs);
    return st === "settled" || st === "resolved";
  });
  const records = completed.map(toPublicRecord).sort((a, b) =>
    String(b.exportedAt).localeCompare(String(a.exportedAt)) ||
    String(b.case.createdAt).localeCompare(String(a.case.createdAt)));

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const casesFile = path.join(OUT_DIR, "cases.json");
  fs.writeFileSync(casesFile, JSON.stringify(records, null, 2) + "\n");
  console.log(`wrote ${casesFile}: ${records.length} completed case(s)`);

  if (records.length) {
    const latestFile = path.join(OUT_DIR, "latest-case.json");
    fs.writeFileSync(latestFile, JSON.stringify(records[0], null, 2) + "\n");
    console.log(`wrote ${latestFile}: newest case ${records[0].case.id}`);
  } else {
    console.log("no completed cases yet; latest-case.json left untouched");
  }
  for (const r of records) {
    console.log(`  ${r.case.id}  status=${r.case.status}  completed=${r.exportedAt}  escrow ${r.escrowStart} -> ${r.escrowEnd}`);
  }
  const skipped = all.length - completed.length;
  if (skipped) console.log(`skipped ${skipped} case(s) not yet completed`);
}

main();

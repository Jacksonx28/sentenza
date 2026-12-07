// Sentenza wallet setup for running the resolver service on your own
// machine. DEVNET ONLY. Generates a FRESH set of demo wallets (it never
// touches the spike keys) and funds them: devnet SOL from one faucet
// claim you make by hand, mock USDC from the pm-AMM faucet.
//
//   node setup-wallets.cjs init [keysDir]   create the wallet set
//   node setup-wallets.cjs fund [keysDir]   distribute SOL + claim mUSDC
//
// keysDir defaults to ./keys-local. Key files use exactly the format
// app/lib.cjs loads: one `<name>.json` per wallet holding the secret key
// as a JSON array of bytes. Secret keys are written to disk only, never
// printed.
const fs = require("fs");
const path = require("path");

const MODE = process.argv[2];
const keysDirArg = process.argv[3] || "./keys-local";
const KEYS_DIR = path.resolve(process.cwd(), keysDirArg);

// The funder is the resolver: claim devnet SOL for it once, by hand, and
// the fund step spreads SOL to the other wallets from there.
const FUNDER = "resolver";
const MIN_FUNDER_SOL = 2; // fund stops below this
const SOL_TARGET = 0.3; // per non-funder wallet: fees + token-account rent
const FUNDER_RESERVE = 0.5; // SOL the funder should keep after distributing
const USDC_TARGET = 1000; // the pm-AMM faucet gives 1,000 mUSDC per wallet
const USDC_SKIP_ABOVE = 950; // already funded enough: do not re-claim
const USDC_WALLETS = ["resolver", "traderA", "traderB", "proposer", "disputer", "escrow"];
const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

// Load the project lib AFTER pinning SENTENZA_KEYS_DIR, so fund mode uses
// the service's own loader (same names, same file format) on this set.
process.env.SENTENZA_KEYS_DIR = KEYS_DIR;
const L = require("./lib.cjs");
const { Keypair, Transaction, SystemProgram, LAMPORTS_PER_SOL } = require("@solana/web3.js");
const {
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
} = require("@solana/spl-token");

const fmtSol = (n) => n.toFixed(3);
const fmtUsdc = (n) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const short = (a) => `${a.slice(0, 4)}...${a.slice(-4)}`;

// HTTP polling confirmation, same pattern as lib.cjs (no websockets).
async function confirmByPolling(c, sig) {
  for (let i = 0; i < 45; i++) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st) {
      if (st.err) throw new Error(`transaction failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return sig;
    }
    await L.sleep(2000);
  }
  throw new Error(`transaction ${sig} not confirmed after 90s of polling`);
}

function displayKeysDir() {
  const rel = path.relative(process.cwd(), KEYS_DIR);
  return rel && !rel.startsWith("..") ? `./${rel}` : KEYS_DIR;
}

// ---------------------------------------------------------------- init
function init() {
  const files = L.WALLET_NAMES.map((n) => path.join(KEYS_DIR, `${n}.json`));
  const existing = files.filter((f) => fs.existsSync(f));
  if (existing.length > 0) {
    console.error(`Refusing to overwrite: wallet files already exist in ${KEYS_DIR}:`);
    for (const f of existing) console.error(`  ${path.basename(f)}`);
    console.error("Pick a different folder (node setup-wallets.cjs init ./other-dir) or delete that folder first.");
    process.exit(1);
  }
  fs.mkdirSync(KEYS_DIR, { recursive: true });
  const addrs = {};
  for (const name of L.WALLET_NAMES) {
    const kp = Keypair.generate();
    fs.writeFileSync(path.join(KEYS_DIR, `${name}.json`), JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
    addrs[name] = kp.publicKey.toBase58();
  }
  console.log(`Created a fresh Sentenza demo wallet set in ${KEYS_DIR}\n`);
  for (const name of L.WALLET_NAMES) {
    console.log(`  ${name.padEnd(9)} ${addrs[name]}${name === FUNDER ? "   <- FUNDER" : ""}`);
  }
  console.log(`
Next step, one manual claim:
  The FUNDER is the resolver wallet: ${addrs[FUNDER]}
  Go to https://faucet.solana.com, choose Devnet, paste that address and
  claim the devnet SOL (one claim is plenty). Then run:

    node setup-wallets.cjs fund ${keysDirArg}

  The fund step spreads SOL to the other wallets and claims 1,000 mock
  USDC for each wallet that needs it.`);
}

// ---------------------------------------------------------------- fund
async function faucet(pubkey) {
  const res = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ wallet: pubkey.toBase58() }),
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

async function fund() {
  let W;
  try {
    W = L.loadAllWallets();
  } catch (e) {
    console.error(`Could not load wallets from ${KEYS_DIR}: ${e.message}`);
    console.error(`Run the init step first: node setup-wallets.cjs init ${keysDirArg}`);
    process.exit(1);
  }
  const c = L.conn();
  const funder = W[FUNDER];

  // 1. Funder SOL guard.
  const funderSol = await L.solBalance(c, funder.publicKey);
  console.log(`Funder (resolver) ${funder.publicKey.toBase58()}: ${fmtSol(funderSol)} SOL`);
  if (funderSol < MIN_FUNDER_SOL) {
    console.error(`
STOP: the funder wallet needs at least ~${MIN_FUNDER_SOL} devnet SOL before funding can start (it has ${fmtSol(funderSol)}).
  1. Go to https://faucet.solana.com and choose Devnet.
  2. Paste the resolver address: ${funder.publicKey.toBase58()}
  3. Claim the SOL, wait for it to land, then re-run:
       node setup-wallets.cjs fund ${keysDirArg}`);
    process.exit(1);
  }

  // 2. Top up every other wallet's SOL to SOL_TARGET, in one transaction.
  const topUps = [];
  for (const name of L.WALLET_NAMES) {
    if (name === FUNDER) continue;
    const bal = await L.solBalance(c, W[name].publicKey);
    if (bal < SOL_TARGET - 0.001) topUps.push({ name, lamports: Math.ceil((SOL_TARGET - bal) * LAMPORTS_PER_SOL) });
  }
  if (topUps.length > 0) {
    const totalSol = topUps.reduce((s, t) => s + t.lamports, 0) / LAMPORTS_PER_SOL;
    if (funderSol - totalSol < FUNDER_RESERVE) {
      console.log(`Note: distributing ${fmtSol(totalSol)} SOL leaves the funder under the ${FUNDER_RESERVE} SOL reserve; claim more SOL for it if it runs low.`);
    }
    const tx = new Transaction();
    for (const t of topUps) {
      tx.add(SystemProgram.transfer({ fromPubkey: funder.publicKey, toPubkey: W[t.name].publicKey, lamports: t.lamports }));
    }
    const sig = await c.sendTransaction(tx, [funder], { preflightCommitment: "confirmed" });
    await confirmByPolling(c, sig);
    for (const t of topUps) console.log(`  SOL  ${t.name.padEnd(9)} +${fmtSol(t.lamports / LAMPORTS_PER_SOL)} (topped up to ~${SOL_TARGET})`);
  } else {
    console.log("  SOL  every wallet already at target, nothing to distribute");
  }

  // 3. Mock USDC from the pm-AMM faucet, only for wallets that need it.
  for (const name of USDC_WALLETS) {
    const kp = W[name];
    const bal = await L.usdcBalance(c, kp.publicKey);
    if (bal >= USDC_SKIP_ABOVE) {
      console.log(`  mUSDC ${name.padEnd(9)} already has ${fmtUsdc(bal)}, skipping faucet`);
      continue;
    }
    const r = await faucet(kp.publicKey);
    if (r.status === 200 && r.body && r.body.signature) {
      await confirmByPolling(c, r.body.signature).catch(() => {});
      await L.sleep(1500);
      const after = await L.usdcBalance(c, kp.publicKey);
      console.log(`  mUSDC ${name.padEnd(9)} faucet claim: ${fmtUsdc(bal)} -> ${fmtUsdc(after)}`);
    } else {
      console.log(`  mUSDC ${name.padEnd(9)} faucet did not fund it (HTTP ${r.status}${r.body && r.body.error ? `: ${r.body.error}` : ""}). Balance stays ${fmtUsdc(bal)}. The faucet allows one claim per wallet per hour; re-run fund later if needed.`);
    }
    await L.sleep(1000);
  }

  // 4. Make sure every mUSDC wallet actually has a token account.
  for (const name of USDC_WALLETS) {
    const owner = W[name].publicKey;
    const ata = getAssociatedTokenAddressSync(L.USDC_MINT, owner);
    const info = await c.getAccountInfo(ata);
    if (!info) {
      const tx = new Transaction().add(
        createAssociatedTokenAccountIdempotentInstruction(funder.publicKey, ata, owner, L.USDC_MINT),
      );
      const sig = await c.sendTransaction(tx, [funder], { preflightCommitment: "confirmed" });
      await confirmByPolling(c, sig);
      console.log(`  ATA  ${name.padEnd(9)} created its mUSDC token account`);
    }
  }

  // 5. Balance table + how to start the service.
  console.log("\nBalances (devnet):");
  console.log(`  ${"role".padEnd(9)} ${"address".padEnd(12)} ${"SOL".padStart(8)} ${"mUSDC".padStart(10)}`);
  let ready = true;
  for (const name of L.WALLET_NAMES) {
    const kp = W[name];
    const sol = await L.solBalance(c, kp.publicKey);
    const usdc = await L.usdcBalance(c, kp.publicKey);
    console.log(`  ${name.padEnd(9)} ${short(kp.publicKey.toBase58()).padEnd(12)} ${fmtSol(sol).padStart(8)} ${fmtUsdc(usdc).padStart(10)}`);
    if (USDC_WALLETS.includes(name) && usdc < 50) ready = false;
    if (sol < 0.05) ready = false;
  }
  if (!ready) {
    console.log("\nNot fully funded yet: a wallet above is short on SOL or mUSDC. Fix the gap noted above and re-run fund (it only tops up what is missing).");
  }
  console.log(`
Start the resolver service with this wallet set:

  SENTENZA_KEYS_DIR=${displayKeysDir()} node server.cjs

Then open http://localhost:8787/ in your browser.`);
}

// ---------------------------------------------------------------- main
if (MODE === "init") {
  init();
} else if (MODE === "fund") {
  fund().catch((e) => { console.error("FUND FAILED:", e.message || e); process.exit(1); });
} else {
  console.error("Usage:\n  node setup-wallets.cjs init [keysDir]\n  node setup-wallets.cjs fund [keysDir]");
  process.exit(1);
}

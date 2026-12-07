// Sentenza resolver service lib, Vercel port. DEVNET ONLY.
// Identical to app/lib.cjs except wallet loading:
//  - each wallet's key material is read from an environment variable
//    (SENTENZA_KEY_<NAME>) holding the JSON byte-array string exactly as
//    in the <name>.json key files, when that variable is set;
//  - otherwise it falls back to the key files under SENTENZA_KEYS_DIR
//    (default: the workspace spike keys folder), so local testing and
//    the original service behave the same.
// Key material is never logged.
const fs = require("fs");
const path = require("path");
const {
  Connection, Keypair, PublicKey, Transaction, TransactionInstruction, LAMPORTS_PER_SOL,
} = require("@solana/web3.js");
const { AnchorProvider, Wallet } = require("@anchor-lang/core");
const {
  getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction,
  createTransferInstruction,
} = require("@solana/spl-token");
const { PmAmmClient } = require("@pm-amm/sdk");

const RPC = process.env.RPC_URL || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
const USDC_MINT = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ"); // devnet mUSDC
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const KEYS_DIR = process.env.SENTENZA_KEYS_DIR || path.join(__dirname, "..", "..", "..", "spike", "keys");
const WALLET_NAMES = ["creator", "resolver", "traderA", "traderB", "proposer", "disputer", "escrow"];
const ENV_KEY_FOR = {
  creator: "SENTENZA_KEY_CREATOR",
  resolver: "SENTENZA_KEY_RESOLVER",
  traderA: "SENTENZA_KEY_TRADERA",
  traderB: "SENTENZA_KEY_TRADERB",
  proposer: "SENTENZA_KEY_PROPOSER",
  disputer: "SENTENZA_KEY_DISPUTER",
  escrow: "SENTENZA_KEY_ESCROW",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function conn() {
  const c = new Connection(RPC, "confirmed");
  // Anchor's sendAndConfirm relies on websocket confirmation, which times
  // out in this sandbox even for finalized transactions. Replace with HTTP
  // polling of getSignatureStatuses (proven in the spike).
  c.confirmTransaction = async (strategy, commitment = "confirmed") => {
    const sig = typeof strategy === "string" ? strategy : strategy.signature;
    const okStatuses = commitment === "finalized" ? ["finalized"] : ["confirmed", "finalized"];
    for (let i = 0; i < 60; i++) {
      const st = (await c.getSignatureStatuses([sig])).value[0];
      if (st) {
        if (st.err) return { context: { slot: st.slot }, value: { err: st.err } };
        if (okStatuses.includes(st.confirmationStatus)) {
          return { context: { slot: st.slot }, value: { err: null } };
        }
      }
      await sleep(2000);
    }
    throw new Error(`confirmTransaction polling timeout (120s) for ${sig}`);
  };
  return c;
}

function loadKeypair(name) {
  const envName = ENV_KEY_FOR[name];
  const raw = envName ? process.env[envName] : undefined;
  if (raw) {
    try {
      return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
    } catch {
      throw new Error(`environment variable ${envName} is not a valid JSON byte array`);
    }
  }
  const file = path.join(KEYS_DIR, `${name}.json`);
  if (!fs.existsSync(file)) throw new Error(`wallet key file missing for ${name} (looked in ${KEYS_DIR})`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}
function loadAllWallets() {
  const out = {};
  for (const n of WALLET_NAMES) out[n] = loadKeypair(n);
  return out;
}

function clientFor(c, kp) {
  const provider = new AnchorProvider(c, new Wallet(kp), { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, USDC_MINT);
}

async function usdcBalance(c, owner) {
  const ata = getAssociatedTokenAddressSync(USDC_MINT, owner);
  try {
    return Number((await c.getTokenAccountBalance(ata)).value.uiAmount);
  } catch { return 0; }
}
async function tokenBalance(c, mint, owner) {
  const ata = getAssociatedTokenAddressSync(mint, owner);
  try {
    return Number((await c.getTokenAccountBalance(ata)).value.uiAmount);
  } catch { return 0; }
}
async function solBalance(c, owner) {
  return (await c.getBalance(owner)) / LAMPORTS_PER_SOL;
}

// SPL transfer of mUSDC with an optional Memo program record attached.
// This memo is the onchain case record for every bond movement.
async function transferUsdc(c, fromKp, toOwner, amountHuman, memo) {
  const raw = Math.round(amountHuman * 1_000_000);
  const fromAta = getAssociatedTokenAddressSync(USDC_MINT, fromKp.publicKey);
  const toAta = getAssociatedTokenAddressSync(USDC_MINT, toOwner);
  const tx = new Transaction();
  tx.add(createAssociatedTokenAccountIdempotentInstruction(fromKp.publicKey, toAta, toOwner, USDC_MINT));
  if (memo) {
    tx.add(new TransactionInstruction({
      programId: MEMO_PROGRAM,
      keys: [{ pubkey: fromKp.publicKey, isSigner: true, isWritable: false }],
      data: Buffer.from(memo, "utf8"),
    }));
  }
  tx.add(createTransferInstruction(fromAta, toAta, fromKp.publicKey, raw));
  const sig = await c.sendTransaction(tx, [fromKp], { preflightCommitment: "confirmed" });
  for (let i = 0; i < 45; i++) {
    const st = (await c.getSignatureStatuses([sig])).value[0];
    if (st) {
      if (st.err) throw new Error(`transfer failed on-chain: ${JSON.stringify(st.err)}`);
      if (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized") return sig;
    }
    await sleep(2000);
  }
  throw new Error(`transfer ${sig} not confirmed after 90s of polling`);
}

// SOL/USD price read. Pyth Hermes first ONLY if PYTH_API_KEY is present
// (Hermes returns 401 without one). Otherwise Kraken's public ticker,
// CoinGecko second. The source is always returned with the read.
const SOL_USD_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
async function solPrice() {
  const key = process.env.PYTH_API_KEY;
  let hermesError = null;
  if (key) {
    try {
      const res = await fetch(`https://hermes.pyth.network/v2/updates/price/latest?ids[]=${SOL_USD_FEED}`, {
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) throw new Error(`hermes ${res.status}`);
      const j = await res.json();
      const p = j.parsed[0].price;
      return {
        price: Number(p.price) * 10 ** Number(p.expo),
        publishTime: p.publish_time,
        source: "pyth-hermes",
        confidence: Number(p.conf) * 10 ** Number(p.expo),
      };
    } catch (e) {
      hermesError = String(e.message || e);
    }
  }
  try {
    const res = await fetch("https://api.kraken.com/0/public/Ticker?pair=SOLUSD");
    if (!res.ok) throw new Error(`kraken ${res.status}`);
    const j = await res.json();
    const last = Number(j.result.SOLUSD.c[0]);
    return { price: last, publishTime: Math.floor(Date.now() / 1000), source: "kraken-fallback", hermesError };
  } catch (e) {
    const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd&include_last_updated_at=true");
    if (!res.ok) throw new Error(`coingecko ${res.status} (kraken: ${e.message}; hermes: ${hermesError})`);
    const j = await res.json();
    return { price: Number(j.solana.usd), publishTime: j.solana.last_updated_at, source: "coingecko-fallback", hermesError };
  }
}

module.exports = {
  RPC, PROGRAM_ID, USDC_MINT, KEYS_DIR, WALLET_NAMES, ENV_KEY_FOR, sleep, conn,
  loadAllWallets, loadKeypair, clientFor, usdcBalance, tokenBalance,
  solBalance, transferUsdc, solPrice,
};

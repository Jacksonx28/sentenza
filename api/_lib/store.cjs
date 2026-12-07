// Case-state persistence for the Vercel port.
//
// The whole store ({seq, cases}) is kept as ONE JSON value:
//  - in Upstash Redis (Vercel Storage / marketplace integration) under
//    the key "sentenza:cases", via the Upstash REST API, when
//    KV_REST_API_URL + KV_REST_API_TOKEN (the names the Vercel
//    integration injects) or UPSTASH_REDIS_REST_URL +
//    UPSTASH_REDIS_REST_TOKEN are present;
//  - otherwise in a local file for testing: SENTENZA_LOCAL_STATE_FILE
//    if set, else vercel-app/.local-state.json.
// On the first load with an empty store, the state is seeded from
// seed-cases.json (the five completed cases SZ-2001..SZ-2005, copied
// from app/data/cases.json at port time) so the public docket keeps
// its history.
const fs = require("fs");
const path = require("path");

const KV_KEY = "sentenza:cases";
const SEED_FILE = path.join(__dirname, "seed-cases.json");
const LOCAL_FILE = process.env.SENTENZA_LOCAL_STATE_FILE
  || path.join(__dirname, "..", "..", ".local-state.json");

function kvConfig() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

function seed() {
  return JSON.parse(fs.readFileSync(SEED_FILE, "utf8"));
}

async function kvGet(kv) {
  const res = await fetch(`${kv.url}/get/${encodeURIComponent(KV_KEY)}`, {
    headers: { Authorization: `Bearer ${kv.token}` },
  });
  if (!res.ok) throw new Error(`state store GET failed: HTTP ${res.status}`);
  const j = await res.json();
  return j.result == null ? null : j.result;
}

async function kvSet(kv, value) {
  const res = await fetch(`${kv.url}/set/${encodeURIComponent(KV_KEY)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${kv.token}` },
    body: value,
  });
  if (!res.ok) throw new Error(`state store SET failed: HTTP ${res.status}`);
}

async function load() {
  const kv = kvConfig();
  if (kv) {
    const raw = await kvGet(kv);
    if (raw == null) {
      const s = seed();
      await kvSet(kv, JSON.stringify(s));
      return s;
    }
    return JSON.parse(raw);
  }
  if (fs.existsSync(LOCAL_FILE)) {
    try { return JSON.parse(fs.readFileSync(LOCAL_FILE, "utf8")); } catch { /* fall through to seed */ }
  }
  const s = seed();
  await save(s);
  return s;
}

async function save(data) {
  const kv = kvConfig();
  if (kv) return kvSet(kv, JSON.stringify(data));
  fs.writeFileSync(LOCAL_FILE, JSON.stringify(data, null, 2));
}

module.exports = { load, save, kvConfig, KV_KEY, LOCAL_FILE };

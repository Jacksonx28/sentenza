# Sentenza app

Sentenza is a referee layer for pm-AMM prediction markets on Solana
devnet. The resolver service creates every market itself, so the resolver
wallet is each market's resolution authority. Outcomes are proposed
against an mUSDC bond, anyone can dispute by matching the bond inside a
public window, a named admin rules, and only then does the market
resolve. Every bond movement is an SPL transfer to or from the escrow
wallet with a Memo program record attached, so the whole case is
auditable onchain. No custom Solana program.

Built for the Solana Perps and Prediction Markets hackathon
(submissions close Tue 8 Dec 2026, 22:00 WAT). Devnet only.

## Layout

- `server.cjs`: the resolver service (plain node http). Serves the API
  under `/api/` and the wired site from `site/` on the same port.
- `lib.cjs`: wallet loading, pm-AMM client, memo-tagged transfers,
  price reads. Adapted from `../spike/lib.cjs`.
- `proof-run.cjs`: drives one full disputed case through the HTTP API
  only, then exports it to `site/data/latest-case.json`.
- `site/`: the approved Oxblood Court design (copied from
  `../site-design-v2/`) wired by `site/assets/live.js`. When the service
  is reachable the pages show the live case and the buttons drive it;
  when it is not, they show the last recorded case and say so.
- `data/cases.json`: case state, rewritten after every step
  (crash-safe, same pattern as the spike). Gitignored.
- `previews/`: screenshots of the wired pages showing the proof case.

## Run it

Prerequisites: node 20+, the dependencies installed (this folder reuses
the spike's installed packages through the `node_modules` symlink to
`../spike/node_modules`; a fresh `npm install` here works too), and the
seven funded devnet wallets from the spike.

```sh
cd app
node server.cjs          # http://localhost:8787
```

Environment:

- `PORT`: default 8787.
- `RPC_URL`: default `https://api.devnet.solana.com`.- `SENTENZA_KEYS_DIR`: folder holding the wallet key files
  (`resolver.json`, `escrow.json`, `traderA.json`, `traderB.json`,
  `proposer.json`, `disputer.json`, `creator.json`). Default:
  `../spike/keys`. Keys never leave this machine and are never printed.
- `PYTH_API_KEY`: optional. Pyth Hermes is auth-gated (HTTP 401
  without a key). If this variable is set, price reads try Hermes first
  with the key as a Bearer token; if it is absent (or Hermes fails), the
  read falls back to Kraken's public SOL/USD ticker, then CoinGecko.
  Every read is tagged with its source on the case record. No code
  change is needed when a key arrives.

## Run it on your own machine

You do not need the original spike wallets. `setup-wallets.cjs` creates
a fresh set of seven devnet demo wallets and funds them:

```sh
cd app
npm install
node setup-wallets.cjs init     # writes the set to ./keys-local
```

It prints one manual step: claim devnet SOL for the **resolver**
address it shows (the funder) at https://faucet.solana.com. Then:

```sh
node setup-wallets.cjs fund     # spreads SOL to the other wallets and
                                # claims 1,000 mUSDC each from the
                                # pm-AMM faucet; safe to re-run, it only
                                # tops up what is missing
SENTENZA_KEYS_DIR=./keys-local node server.cjs
```

Open http://localhost:8787/ and drive cases from the pages. Key files
in `keys-local/` are secrets for worthless devnet wallets, but keep
them out of git anyway (the folder is gitignored).

## The demo sequence

With the service running, open `http://localhost:8787/` and either use
the pages or drive the API directly:

1. `POST /api/cases` with `{"durationSecs": 660}`: the resolver creates
   and seeds a SOL price market; the strike is the current price read.
   Duration must be over 300 seconds (300 exactly is rejected onchain).
2. Open the case on `market.html`: **Place both demo trades** (traderA
   buys YES, traderB buys NO, 10 mUSDC each), or
   `POST /api/cases/:id/trade`.
3. Wait for expiry. The case records the expiry price read and the
   outcome it settles.
4. **Propose** an outcome with the 50 mUSDC bond (the proposal form on
   the case console, or `POST /api/cases/:id/propose`). Proposing the
   outcome the feed contradicts is the demo's wrong claim; the page
   flags the contradiction in public.
5. **Dispute this proposal** (matching 50 mUSDC bond into escrow), or
   `POST /api/cases/:id/dispute`.
6. **Rule YES / Rule NO**: the named admin ruling (the resolver), or
   `POST /api/cases/:id/rule`.
7. **Resolve market and settle bonds**, or
   `POST /api/cases/:id/resolve`. Disputed and overruled: the disputer
   receives 100 mUSDC (bond back plus the forfeited proposer bond).
   Undisputed: the bond returns to the proposer.
8. **Claim winnings**, or `POST /api/cases/:id/claim`. The winner's
   claimable balance is checked first and claimed; the losing side is
   checked, reported as claimable 0, and no claim transaction is sent
   for it (onchain it would succeed and pay nothing).

`case.html` is the public receipt: ruling, evidence, money ledger and
every transaction signature with Solana explorer (devnet) links.
`markets.html` is the docket and lists the service's cases.

## Proof run

```sh
node server.cjs &        # in one terminal
node proof-run.cjs       # in another: runs the full disputed case
```

The proof run takes about 13 minutes (the market's real 660 seconds
plus confirmations) and verifies at the end that the escrow wallet is
back to exactly its starting balance. See `BUILD_NOTES.md` for the
recorded run.

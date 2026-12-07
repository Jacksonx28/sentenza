# Sentenza

A referee layer for pm-AMM prediction markets on Solana devnet.

On the pm-AMM, the wallet that creates a market also settles it, and the
protocol's own documentation admits there is no oracle, timelock or
dispute process yet. Sentenza removes that power. Markets are created
through Sentenza, so the Sentenza resolver is each market's resolution
authority, named at creation and verified onchain. Outcomes are proposed
against a bond, price proposals are checked against the recorded price
print and flagged in public when they contradict it, anyone can dispute
by matching the bond inside a public window, a named admin rules on
disputed cases, the loser's bond pays the dispute winner, and only then
does the market resolve. Every case is a public receipt page.

A result is only a claim until the window closes.

- Live site: https://sentenza-gray.vercel.app
- Case page (receipt for the proof run): https://sentenza-gray.vercel.app/case.html
- Built for the Solana Perps and Prediction Markets hackathon
  (submissions close Tue 8 Dec 2026, 22:00 WAT). Devnet only.

## How the loop works

1. **Create.** The resolver service creates and seeds (100 mUSDC) a
   pm-AMM SOL price market. The strike is the current price read. The
   service reads the market's authority back onchain and records that
   it is the resolver.
2. **Trade.** Demo traders buy YES and NO at pm-AMM prices, quoted with
   the pm-AMM kit helpers so swaps on idle markets do not fail on
   slippage.
3. **Propose.** At expiry the service records the price print (source
   tagged) and the outcome it settles. Anyone can propose an outcome by
   posting a 50 mUSDC bond to the escrow wallet as an SPL transfer with
   a Memo program JSON record. The case records whether the proposal
   agrees with the print; a contradicting proposal is flagged in
   public.
4. **Dispute.** Anyone can match the 50 mUSDC bond inside the window.
   Both bonds sit in escrow, each movement memo-tagged.
5. **Rule.** A disputed case gets a named ruling (the resolver wallet,
   acting as named admin), recorded with whether the proposal was
   upheld.
6. **Resolve and settle.** The service checks the market is still
   unresolved onchain, resolves it to the ruled outcome, then settles
   bonds from escrow: disputed and overruled pays the disputer 100
   mUSDC (bond back plus the forfeited bond); disputed and upheld pays
   the proposer 100; undisputed returns the 50 bond.
7. **Claim.** Claimable balances are checked first. The winner claims
   and the mUSDC delta is recorded. The loser is reported claimable 0
   and no claim transaction is sent (onchain a losing claim succeeds
   and pays nothing, so sending one would be a pointless transaction
   dressed up as a step).
8. **Receipt.** The case page shows the ruling, the evidence, the money
   ledger and every transaction signature with Solana explorer
   (devnet) links.

## Addresses (all devnet)

- pm-AMM program: `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y`
  (the same program ID runs on mainnet; Sentenza uses devnet only)
- Collateral, mock USDC (mUSDC), 6 decimals:
  `3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ`
- Resolver (market authority and named admin):
  `7PJYLBMER1Fgt2fLbuBgMA8dGpUL21EdzWpn59jk3xK9`
- Escrow (bond holder): `8JGZB2iizmGGvhfLbMBZNqq8a93NQV97U29zUcwJ74Vv`

Those are the wallets behind the local proof runs (the spike and
SZ-2001 to SZ-2005). The live deployment runs on a second funded
wallet set, created with `app/setup-wallets.cjs`: resolver
`DN7tCDa7Nb56ALykYF9DvoA22ub2nMd1WrNjdpGsK4py`, escrow
`6eghLYCk8quWDFLymBTRMjT4RxSZiC7fq6orRE91BuHX`. `GET /api/status` on
the live site reports the live set and its balances.

### Real markets created by Sentenza

| Case | Market | What happened |
|---|---|---|
| SZ-2001, app proof run, 7 Dec | [DLfH8nVUMamVtwQQGJ3srMijfeJi27Aa9pjmrUyELys2](https://explorer.solana.com/address/DLfH8nVUMamVtwQQGJ3srMijfeJi27Aa9pjmrUyELys2?cluster=devnet) | Wrong proposal bonded, disputed and overruled; disputer paid 100 mUSDC; winner claimed 20.173291 mUSDC |
| SZ-2002, demo run, 7 Dec | [8ur5mPLQSQxVwSNzUqiWWWdmGebozyAaGXWxXj14hkou](https://explorer.solana.com/address/8ur5mPLQSQxVwSNzUqiWWWdmGebozyAaGXWxXj14hkou?cluster=devnet) | Wrong NO proposal against a $62.70 print on a $62.61 strike; disputed, ruled YES; disputer paid 100 mUSDC; winner claimed 19.022605 mUSDC |
| SZ-2003, batch run, 7 Dec | [2LrAGjwgipdaJHzwmzpqUpTpyg6eS6dBLek9BqZ1HFZX](https://explorer.solana.com/address/2LrAGjwgipdaJHzwmzpqUpTpyg6eS6dBLek9BqZ1HFZX?cluster=devnet) | Wrong YES proposal against a $60.24 print on a $60.39 strike; disputed, ruled NO; disputer paid 100 mUSDC; winner claimed 20.173224 mUSDC |
| SZ-2004, batch run, 7 Dec | [DbJiDzXPy3ybcQ1wvF6LywdRcdhLqfJi6CJe5qUTZSJg](https://explorer.solana.com/address/DbJiDzXPy3ybcQ1wvF6LywdRcdhLqfJi6CJe5qUTZSJg?cluster=devnet) | Wrong YES proposal against a $59.89 print on a $60.27 strike; disputed, ruled NO; disputer paid 100 mUSDC; winner claimed 20.172587 mUSDC |
| SZ-2005, batch run, fast path, 7 Dec | [EdxJiuTHXCDY3YEREKvk7WHS2RmZPosWA4hAF4Q9476M](https://explorer.solana.com/address/EdxJiuTHXCDY3YEREKvk7WHS2RmZPosWA4hAF4Q9476M?cluster=devnet) | Correct NO proposal on a $59.88 strike against a $59.74 print; undisputed; bond returned in full; winner claimed 20.173224 mUSDC |
| SZ-2006, first public case, 7 Dec | [4BgzeTbryXtiEdwxzrEjkbYdp8yoLnue9RzuDu7qFEjS](https://explorer.solana.com/address/4BgzeTbryXtiEdwxzrEjkbYdp8yoLnue9RzuDu7qFEjS?cluster=devnet) | First case run end to end through the public live site; wrong YES proposal against a $59.59 print on a $59.62 strike; disputed, ruled NO; disputer paid 100 mUSDC; winner claimed 20.182452 mUSDC |
| Spike case 1, disputed path, 4 Dec | [5D2HrMQLRGTgamMs51yHS8sK4frPPwJwdmNTVjRczj5e](https://explorer.solana.com/address/5D2HrMQLRGTgamMs51yHS8sK4frPPwJwdmNTVjRczj5e?cluster=devnet) | Wrong proposal overruled; disputer paid 100 mUSDC; winner claimed 20.17329 mUSDC |
| Spike case 2, fast path, 4 Dec | [6ontpYUihPo2YQaHSbvYvAcApjfM5jaCYxEvpFVPPqqW](https://explorer.solana.com/address/6ontpYUihPo2YQaHSbvYvAcApjfM5jaCYxEvpFVPPqqW?cluster=devnet) | Correct proposal undisputed; bond returned; winner claimed 19.022603 mUSDC |

## Live deployment

The public site at https://sentenza-gray.vercel.app is live, not a
recording. The resolver service runs as Vercel serverless functions
in this repo's `api/` folder, on the same domain as the static site,
so the pages find the service at their own origin and the banner
flips to Live case. Case state is one JSON value in Upstash Redis.
The seven service wallet keys are held as server-side environment
variables in the Vercel project (funded devnet demo wallets, created
and funded with `app/setup-wallets.cjs`); they are never in the repo
and never served to the browser.

Any visitor can open a market from the Create page (duration
presets) and drive create, trade, propose, dispute, rule, resolve
and claim from the market console. The service signs every step with
its demo wallets, so no wallet connection is needed. Function steps
are capped at 60 seconds by `vercel.json`; if a step ever times out
client-side while its transaction lands, the onchain checks (already
proposed, already resolved, claimable first) still guard the money,
and the case page re-reads the record. If the functions are ever
unreachable, the site falls back to the last recorded case and
labels it as recorded.

## Run the resolver service

The service is in `app/`: plain Node, no framework. It serves the API
under `/api/` and the wired site from `app/site/` on the same port.

Prerequisites: Node 20+, and devnet wallet key files for the seven
service wallets (resolver, escrow, traderA, traderB, proposer,
disputer, creator), funded with devnet SOL and mUSDC. Key files are
never committed to this repo; the service reads them from a local
folder only.

```sh
cd app
npm install
node server.cjs          # http://localhost:8787
```

Environment variables:

- `PORT`: default 8787.
- `RPC_URL`: default `https://api.devnet.solana.com`.
- `SENTENZA_KEYS_DIR`: folder holding the wallet key files
  (`resolver.json`, `escrow.json`, `traderA.json`, `traderB.json`,
  `proposer.json`, `disputer.json`, `creator.json`).
- `PYTH_API_KEY`: optional. Pyth Hermes is auth-gated (HTTP 401
  without a key). With this set, price reads try Hermes first with the
  key as a Bearer token; without it, reads fall back to Kraken's
  public SOL/USD ticker, then CoinGecko. Every read is tagged with its
  source on the case record, and the pages show the tag.

Then open `http://localhost:8787/` and use the pages, or drive the API
directly (`POST /api/cases`, then `/trade`, `/propose`, `/dispute`,
`/rule`, `/resolve`, `/claim` on the case). Market duration must be
over 300 seconds; exactly 300 is rejected onchain with
InvalidDuration (6012), and the service refuses it up front. The full
click-by-click demo sequence is in `app/README.md`.

To replay the recorded proof run end to end (about 13 minutes, one
real 660 second market plus confirmations):

```sh
node server.cjs &        # in one terminal
node proof-run.cjs       # in another
```

When the service is not running locally, the site falls back to the
last recorded case (`app/site/data/latest-case.json`) and labels it
as recorded. The public site no longer depends on that fallback: it
runs the service itself (see Live deployment above), and the
fallback only appears there if the functions are unreachable.

## Proof record

- **Spike, 4 Dec 2026.** The loop proven at script level, twice: the
  disputed path and the no-dispute fast path, every step a real devnet
  transaction. Escrow reconciled to exactly 1,000 mUSDC.
- **App proof run, case SZ-2001, 7 Dec 2026.** The same loop driven
  only through the service's HTTP API, rendered live on the wired
  pages. Escrow trail 1,000, 1,050, 1,100, back to exactly 1,000
  mUSDC. Full step table with every signature in `app/BUILD_NOTES.md`;
  the exported case record is `app/site/data/latest-case.json`.
- **Batch runs, cases SZ-2003 to SZ-2005, 7 Dec 2026.** Two more
  disputed and overruled cases and one undisputed fast path through
  the same API. Escrow at exactly 1,000 mUSDC before and after each
  case; all five cases are on the public docket.
- **First public case, SZ-2006, 7 Dec 2026.** The full loop run end
  to end through the public live site (the Vercel functions), not
  the local service: wrong YES proposal on a $59.62 strike against a
  $59.59 print, disputed, ruled NO, disputer paid 100 mUSDC, winner
  claimed 20.182452 mUSDC, escrow 1,000 mUSDC before and after. The
  docket now holds six settled cases, SZ-2001 to SZ-2006.

All proof runs are the team's own devnet runs. The public site has
been open to visitors only since the night of 7 Dec 2026, and no
external user has traded a Sentenza market yet; nothing here claims
otherwise.

## Honest scope and limits

- Devnet only, mock USDC. No custom Solana program: bonds are plain
  SPL transfers to a service escrow wallet with Memo program records.
- Sentenza referees only markets created through Sentenza. Resolution
  authority is set at market creation and cannot be borrowed later, so
  markets opened elsewhere keep their own authority.
- Rulings are made by a named admin, not a built panel. The dispute
  window (10 minutes) is shown and counted down, but at demo pace the
  admin can rule as soon as a dispute exists.
- Price reads currently come from a tagged public fallback because
  Pyth Hermes requires an API key; a key drops in via `PYTH_API_KEY`
  with no code change.
- The traders, proposer and disputer on the public console are
  service-held devnet demo wallets, and the service signs every
  visitor-driven step with them. Visitor-held wallets, burner or
  connected, are not in this build.
- In the live deployment the service keys are server-side Vercel
  environment variables; in the local run they are files in a local
  folder. Devnet only; keys are never printed or committed.

## Links

- Live site: https://sentenza-gray.vercel.app
- Case page: https://sentenza-gray.vercel.app/case.html
- pm-AMM: https://predict-pm-amm.dev

# Sentenza app: build notes

Built 7 Dec 2026, the last full build day before submissions close
(Tue 8 Dec, 22:00 WAT). Scope as locked in the revival: devnet only,
price markets plus bonded proposals, resolver-service escrow wallet
with onchain records, named admin ruling, no custom Solana program.

## What was built

**Resolver service** (`app/server.cjs`, plain node http, no framework;
`app/lib.cjs` adapted from the spike lib):

- `GET /api/status`: service state, resolver and escrow balances
  (SOL + mUSDC), current SOL/USD price read with its source tagged,
  whether a Pyth API key is present.
- `POST /api/cases`: the resolver creates and seeds (100 mUSDC) a
  pm-AMM SOL price market; strike is the current price read; durations
  of 300s or less are refused up front (the program rejects exactly 300
  with InvalidDuration 6012; default and proof duration 660s). The
  created market's authority is read back onchain and recorded
  (`authorityIsResolver`).
- `POST /api/cases/:id/trade`: demo traders: traderA buys YES,
  traderB buys NO, 10 mUSDC each, quoted with the kit helpers (the
  spike's `helpers.cjs`) so idle-market swaps do not fail slippage.
- `POST /api/cases/:id/propose`: fixes the expiry price read first
  (source recorded), then moves the 50 mUSDC proposer bond to the
  escrow wallet as an SPL transfer with a Memo program JSON record.
  Records whether the proposal agrees with the feed.
- `POST /api/cases/:id/dispute`: matching 50 mUSDC bond, same
  memo-tagged pattern.
- `POST /api/cases/:id/rule`: the named admin ruling (the resolver
  wallet), recorded with whether the proposal was upheld.
- `POST /api/cases/:id/resolve`: checks the market is still
  unresolved onchain, resolves it to the ruled outcome, then settles
  bonds from escrow: disputed and overruled pays the disputer 100
  (bond back plus the forfeited bond); disputed and upheld pays the
  proposer 100; undisputed returns the 50 bond.
- `POST /api/cases/:id/claim`: checks claimable balances FIRST.
  The winner's winning-token balance is claimed and the mUSDC delta
  recorded. The loser is reported claimable 0 / paid 0 and NO claim
  transaction is sent (spike gotcha: onchain a losing claim succeeds
  and pays nothing, so sending one would be a pointless transaction
  dressed as a step).
- `GET /api/cases`, `GET /api/cases/:id`: full case state. State
  persists to `app/data/cases.json` after every step. One mutating
  step at a time per case (409 while a step is in flight).
- The same server serves the wired site from `app/site/`.

**Frontend** (`app/site/`, the approved Oxblood Court design copied
from `site-design-v2/`, wired by `assets/live.js`):

- `market.html` is the case console: live case (real market address
  with explorer link, real signatures, live countdown to expiry or to
  the dispute-window close), the feed scale drawn from the real strike
  and print, the resolution panel with checks, escrow breakdown, and
  action buttons that call the API in order and disable invalid steps.
  The proposal form posts the bond when a case is awaiting proposal.
- `case.html` is the receipt: ruling narrative, evidence scale, money
  ledger, and a transactions table where every signature opens the
  Solana explorer on devnet.
- `markets.html` lists the service's real cases as the docket;
  `create.html` creates a real market through the API when the service
  is reachable and redirects to its case console.
- Fallback: if the service is unreachable, the pages load
  `site/data/latest-case.json` and show a "Last recorded case" banner.
  Verified working with the service stopped (static file server only).
- Copy nit fixed: the failed check now reads "Proposal contradicts
  the print: the print settles NO, the proposal says YES" (and the
  past-tense twin on the case page). The static design paragraph that
  quoted a 500 mUSDC bond and a panel was rewritten to match the real
  50 mUSDC named-admin flow. OG tags retained; `og:url` now points at
  the actual live domain (sentenza-gray.vercel.app).

## Proof run (7 Dec 2026, through the HTTP API only)

Driver: `app/proof-run.cjs`. Case **SZ-2001**, market
`DLfH8nVUMamVtwQQGJ3srMijfeJi27Aa9pjmrUyELys2`, "SOL above $62.33?",
660s, seeded 100 mUSDC by the resolver.

| Step | Signature | Detail |
|---|---|---|
| Create market | `3E9ykCdgVnJM14ikJqenXapKi6i3M69yDaZzKj95SQns82t5QGDCUkEFmcGgqyHAtyUbRfEEgYpW1rkqRcwUGcjB` | Authority onchain = resolver, verified by the service |
| TraderA buys YES (10) | `3N5N7G2pocqBfDLVAL5kgZTHfhfpuvMB5VyqoVxsr8hQMYaD3NuJX98HkzEzxKfV3n65BtFyEhPsjf154GyrBynP` | 19.022605 YES tokens, fee 0.2 |
| TraderB buys NO (10) | `2TXVdHqBYqqM3oB2Y9GyXZX7N1uQvtn8kQokfRQ5dKFSqsgSozHvAToUfUWQZuxAgHUZRksx2YuvBHtopLpedTNE` | 20.173291 NO tokens, fee 0.2 |
| Expiry price read | (Kraken fallback read, 08:25 UTC) | $62.18 vs strike $62.33, so the feed settles NO |
| Propose WRONG (YES) + 50 bond | `2U4fw9UerBS3VVRQJAUf6BB6g3feoU3s5Va3EHQUrd3GsSafbugrxqbXdbjs4ue5j64CEytcU6WSrpNiwVWLmsbP` | Memo-tagged; escrow 1,000 → 1,050; recorded as contradicting the feed |
| Dispute + 50 bond | `3EXeG6rbfrLa1kvJRsqEiZDE4WmbZrEWoYAd3DFtgE74DgksvihdJbvYNFFSjq79EoV2Wa68rUAU9gxKmfRQ2CFq` | Escrow 1,050 → 1,100 |
| Ruling | (service record) | Named admin (resolver) ruled NO; proposal not upheld |
| Resolve market | `GLWXxqmP5G1MqjfLYDnfqjBXN6CpJ6X26w1fHjPw3TJR3yfzoC7y3gcxgMVDFXzFfND1koZwqwmvdtswxnfDYaE` | Pre-resolve check: market still unresolved |
| Bond settlement | `4QaYr29q18gcAih5UNHNNwHEUoD4gWAQPCigc8yZsjZmUheNCgffoTyjXBxiB5vU3jF2PEqJ2Lsx8YHpimX4EudU` | Escrow paid the disputer 100 (own bond back + proposer's forfeited bond); escrow 1,100 → 1,000 |
| Winner claim (traderB) | `23qQxrZqF3tsz5Dph5mKwnuGQoEBKyXcXR1Q25xeVqYtTnRaxnxmZD187iLU4FTQJj6dadHv2i6H6B41kWM1KHMn` | +20.173291 mUSDC |
| Loser claim check (traderA) | (no transaction, by design) | Claimable checked first: 0. Reported paid 0, skipped |

**Escrow reconciliation: 1,000 mUSDC before the run, 1,000 mUSDC
after (trail 1,000 → 1,050 → 1,100 → 1,000, each step a memo-tagged
transfer).** The completed case is exported at
`app/site/data/latest-case.json`; full state in `app/data/cases.json`;
driver log in `app/proof-run.log`.

Screenshots in `app/previews/`: `market-1440.png`, `market-390.png`,
`case-1440.png`, `case-390.png`, all showing case SZ-2001 rendered
from the live service, checked at desktop and phone widths.

## The Pyth situation

Pyth Hermes is auth-gated: unauthenticated calls return HTTP 401
(verified in the spike, 4 Dec). This build does not stall on it:

- If `PYTH_API_KEY` is set in the environment, price reads try Hermes
  first with the key as an `Authorization: Bearer` token. Dropping a
  key in needs no code change.
- Otherwise reads use Kraken's public SOL/USD ticker (CoinGecko as
  second fallback), exactly the spike's proven fallback.
- Every read is tagged with its source (`pyth-hermes`,
  `kraken-fallback`, `coingecko-fallback`) on the case record and
  shown on the pages, so no fallback read is ever dressed up as a
  Pyth print. The proof run's strike and expiry reads are tagged
  `kraken-fallback`.
- Per the note added to MEMORY.md today: the hackathon path to a real
  key is a free Pyth Terminal trial token, server-side only. If that
  signup asks for payment, stop and report (free plan has no API
  access; Starter is $500/mo). No key was available at build time, so
  the service currently runs on the tagged fallback.

## Honest failures and limits

- Nothing in the proof run failed. The one design-time failure carried
  over from the spike still applies: market duration must exceed
  300s (300 exactly is rejected onchain), and the service enforces it.
- The demo traders, proposer and disputer are service-held demo
  wallets (the spike's seven devnet wallets), not visitor wallets.
  Visitor burner wallets were cut with the revival scope.
- The dispute window (10 minutes) is shown and counted down on the
  case page, but the service does not refuse a ruling inside the
  window: the named admin can rule as soon as a dispute exists. That
  is the hackathon demo pace, stated here rather than hidden.
- `index.html` and `how.html` remain the approved design pages (they
  carry the design's illustrative case); the live data surfaces are
  `market.html`, `case.html`, `markets.html` and `create.html`.
- The service holds the resolver key on the machine it runs on
  (devnet only). Keys were never printed, copied into `app/`, or
  committed; `app/.gitignore` covers `keys/`, `data/cases.json` and
  logs, and the service reads the spike's key folder by default via
  `SENTENZA_KEYS_DIR`.
- Not done here, by instruction: no GitHub push, no deploy. The live
  Vercel site was not touched.

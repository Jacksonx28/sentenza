# Sentenza site design v2: The Docket

Static design build, six pages (Home, Markets, Market detail, Case, How it works, Create), sample data carried over from v1. Nothing deployed, no repo created, the v1 folder untouched.

Skills in force for this pass: easy-viz as the main governing lens for every data surface, taste-skill (design-taste-frontend) as text guidance for structure, font-awesome-icons for all iconography. Palette locked to Oxblood Court, Jackson's pick, with the v1 switcher (Ink and Parchment, Indigo Docket) and dark mode still working and persisting.

## Structural moves vs v1

v1 read as a generic product template: a centred hero with a floating card, identical card rows, and an eyebrow-heading rhythm repeated down every page. v2 is rebuilt around what Sentenza actually is: a court record. The organising objects are case files, a docket, ruled lines and a hearing record.

- **Type system changed.** Fraunces (display serif) for rulings, questions and judgments; IBM Plex Sans for UI and body; IBM Plex Mono for data, addresses, timestamps and labels. v1's Playfair and Inter pairing was part of the template feel.
- **Files, not cards.** Content sits in ruled documents: a file head with the case number and a status stamp, sections separated by hairlines inside the file, and sections on the page separated by ground change or a 2px ink rule. No floating cards, no shadows, sharp 3px corners.
- **One wrap, equal edges.** Every section aligns to the same wrap at every width. (Verification caught one exception, a desktop hero rule that stretched the hero full-bleed; fixed and re-verified.)
- **The home hero deals one moment.** No floating UI card. The hero is a headline and a short ruled fact column ("On the docket now"); the dealt moment below it is the open case itself, presented as the living case file SZ-1051 with its feed evidence, escrow ledger and a live dispute countdown.
- **Status is a stamp.** Market states are bordered stamps, uppercase, always an icon plus a text label: Disputed (gavel), In window (clock), Trading (chart line), Settled (stamp). Colour is never the only signal.
- **Each page has its own editorial logic.** Home argues (hero, the open case, a comparison table, recent rulings). Markets is a docket ledger. Market detail is a case file beside a decision panel. Case is the judgment record. How it works is a numbered procedure. Create is a filing form.

## How easy-viz governed the data surfaces

Every display was rebuilt from the question it answers:

- **Feed vs strike (Home, Market, Case).** v1 stated the Pyth evidence in prose. v2 draws it as a dot scale: a labelled axis range, a strike rule, the print as a dot, and both values labelled directly on the scale. On the BTC case the feed's uncertainty is drawn, not hidden: the plus or minus $41.20 confidence interval is a shaded band, and a sentence states the gap ($1,795.89 below the strike) so the reader can judge whether the interval matters.
- **Bonds.** v1 showed bonds in two soft boxes. v2 uses an escrow ledger table with a total row (1,000 mUSDC held), because the question is accounting: who posted what, and what is the total at risk.
- **Dispute window.** Shown as a progress bar with opened and closes labels plus a live countdown, driven by the same script tick, so the bar and the number can never disagree.
- **Prices.** Price bars keep direct YES and NO labels in cents, with a note stating the unit: cents of the 1 mUSDC each winning token pays. A settled market no longer gets a price bar at all. v1 encoded a ruling as a 0/100 price, which is the wrong data; settled rows get a verdict line instead.
- **Hero facts.** v1's stat strip became plain facts in a ruled column. No number appears without its label and unit.
- **Comparison.** "Who settles" is a real table with row questions, not two stacked cards, because the reader's task is comparing across columns.
- **Panels that answered no clear question were cut or merged** rather than decorated, per the one-purpose-per-panel rule.

## References used

Patterns borrowed from the affectUI component catalog (affectui.com/components), rebuilt in static HTML and CSS in Sentenza's docket aesthetic. No code or visual identity copied.

- **Approval Card / Approval Gates** became the resolution panel on Market detail. One decision sits on top ("does the NO proposal stand?"), the conditions are listed under it, the dispute countdown pauses the eye in the middle, and the actions sit below. On the Case page the same panel appears in its resolved state, the gate after the morph: the checks all closed, the ruling published, the losing bond released.
- **Decision Loop** shaped How it works. The flow is event, typed choice, rules that tick or cross, then an action or a person. Steps 3 to 5 carry rule rows with tick and cross icons: the print is recorded (tick), a contradicting proposal is flagged, not blocked (cross), no dispute by the close settles the market (tick), a matched bond escalates the case to a person (tick).
- **Case Model** is the skeleton of Market detail and Case: a stage tracker across the top of each file (Created, Trading ended, Proposed, Disputed, Panel review, Settlement) with milestones done, current and waiting.
- **Agent Ledger** maps to the public record: docket rows on Markets are ledger entries, each one inspectable through its case file, and the Case page closes with the transactions table.
- **Agent Trail / Agent Checkpoints** is the case timeline: one quiet trail of timed steps, completed steps filled, the current step live, waiting steps hollow.
- **Compact Breakdown** is the escrow breakdown in the resolution panel: the 1,000 mUSDC total split into its two 500 mUSDC parts as a two-segment bar with direct labels. The full ledger table stays on Home and Case, where the accounting question is primary; the panel needed the compact form only.
- **Badge** informed the stamps: icon plus label, restrained tones. The catalog's pulsing live dot was not used; the live signal on Sentenza is the countdown numeral itself.
- **Empty State** is wired into the Markets filters: icon on a soft tile, one line, and a "Show all markets" action, shown whenever a filter matches nothing.

From Inspora (inspora.design), used as a finish bar rather than a component source: the archive's current work closes pages with one oversized typographic gesture and a lot of confidence. Adapted into Sentenza's world, every page now ends with a giant ghost wordmark ("Sentenza" in Fraunces at up to 12.5rem, ink at 9 percent) under the footer. The general lesson taken was restraint: one bold gesture per page, generous negative space, no decorative filler. Its motion-led pieces were not followed; this build is CSS-only micro-motion by rule.

## Mobile-first decisions

- Designed at 390px first. The mobile layout is composed, not stacked: the header is a jurisdiction strip (Solana devnet, amounts in mUSDC) over a sticky bar, with a scrollable nav row under it; the desktop inline nav and header CTA only appear at 1024px and up.
- Case progress stages flow three per row on mobile and six across on desktop, with no horizontal scrolling.
- Tables hold at phone width: the escrow ledger and comparison table were checked line by line at 390px; the comparison table keeps three narrow columns because comparison is its job, and type sizes were set for that width rather than shrunk from desktop.
- Countdowns, window bars, stamps and scale labels were all sized and positioned at 390px first, then checked at 768, 1024 and 1440.

## Icons used

All icons are Font Awesome 6, always paired with a text label where they carry status: scale-balanced (logo), gavel (disputed, rulings), clock (windows, countdowns), chart-line (trading), stamp (settled), flag (Pyth check), lock (escrow, claim state), file-lines (case files, records), folder-open (empty state), circle-check and circle-xmark (gate checks and rule rows), arrow-right and arrow-up-right-from-square (actions, explorer links), moon and sun (mode toggle), coins (money moved). No emojis appear anywhere in the UI; this was verified by a character scan of every HTML, CSS and JS file.

Per the font-awesome-icons skill's offline provision, Font Awesome is self-hosted in assets/fontawesome/ (CSS plus woff2 and ttf webfonts, 1.1 MB) instead of hotlinked from the CDN, because the sandbox browser could not reach the CDN and the preview screenshots lost every icon. The three typefaces are likewise self-hosted in assets/fonts/ with assets/fonts.css, after the Google Fonts stylesheet failed intermittently in the same environment. The build now has zero external requests.

## Deliberately not followed, and why

- **taste-skill's fixed 100svh section boxes.** These are working record pages whose length is set by the data. Clipping a case file to a screen height would hide evidence, which easy-viz forbids. Sections are full height; the hero alone keeps a near-full-screen presence on desktop.
- **taste-skill's script-based dealing and gate mechanics.** Not used, and nothing in its scripts folder or hooks was run, imported or invoked at any point in this build, per the files-only condition Jackson set when the skill was installed. Only its written guidance was read. The dealt moments here are static by design: the case file on Home, the judgment on Case.
- **Scroll-reveal motion from v1's app.js.** Dropped. taste-skill bans scroll reveals, and a record should stand as written. Remaining motion is CSS-only: a staggered hero entrance and hover and press states.
- **affectUI's pulsing live badge dot.** A lone pulsing dot is decoration; the live countdown numeral does that job with real information.

## Verification

- All six pages screenshotted at 390, 768, 1024 and 1440 (24 shots, in ../previews/v2/): horizontal overflow 0px everywhere, zero console errors on every page.
- Interactions exercised in the browser: palette switcher and dark mode toggle, both persisting across reload; docket filters (Settled shows 2 rows); the empty state appearing on a zero-match filter and clearing on reset; the countdown ticking and driving its window bar; the Create form's segmented control.
- Copy checks: zero em dashes and zero emoji characters across all HTML, CSS and JS.
- Sample transaction signatures on the Case page are labelled as samples in the page itself.

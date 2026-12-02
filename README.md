### 2.1.0
- **Targets** tab: a county-level campaign analyzer. Sweeps every county in the open
  race and keeps one identical record per county - name, type, population, region,
  lean, district, per-candidate county votes, party turnout, unaffiliated
  turnout/persuasion/share - plus the game's live quote for a rally, a canvass, the
  district canvass and a TV ad in that county. Anything the page does not publish for
  a county lands in that row's `missing` list instead of being guessed.
- Ranks cheapest-first by **dollars per vote**, from the quote's own "Adds about N
  votes" line, with the statewide points and cost per point alongside. Price grows
  with roughly the square root of population while votes grow with population, so
  the ranking is not the same as "cheapest action": New York County canvasses at
  about $44/vote where Saratoga is $133.
- The stat each button raises is recorded with it: rally -> name recognition,
  canvass and district canvass -> organization, issue ad -> approval, demographic
  outreach -> no stat. Quoting is read-only; the analyzer never submits an action.
- Export writes `data/campaign/{state}-{election}-{stamp}.json` plus `-latest.json`.

### 2.0.0
- One repo, one extension. The references collector and the PPUSA Research Dashboard
  are folded in here; nothing else needs installing, and their repos stay as they were.
- **Crawl** tab: paginated, resumable walk of the whole site into the configured repo,
  with `sitemap.json`, `collector/coverage.json` and run logs. Scopes: plan, everything,
  this page, core, bills, corporations, players, states/parties, elections, API
  snapshots - plus cancel and clear-resume-state. Client-side chamber tables are read
  from a hidden same-origin iframe that drives the game's own pager.
- **Research** tab: state overview scan, open-election scan (chosen party's primary and
  general rosters plus candidate wiki/profile records), sequential player archive
  (1001 until the first 404), floor-bill approval analysis with voting to the
  highest-Record option, and linked-account scans. Datasets go to `data/states/`,
  `data/players/`, `data/active-bills/` and `data/accounts/`.
- Dropped from the old dashboard as duplicates: its own page scrape and API sync (the
  Scrape and API tabs do these), its updater, its cosponsor scanner (Cosponsor tab),
  its HTML page capture, and its popup/election-index UI.

### 1.0.2
- No custom icon. `icons/` and the manifest's `icons` and `action.default_icon`
  entries are gone, so Chrome draws its own; the updater file list and the release
  zip no longer carry the PNGs.

### 1.0.1
- Three ways to show it. Besides the floating in-page panel, the toolkit now runs in
  the browser's own side panel (`panel.html`, permission `sidePanel`) and as a full
  page tab (`toolkit.html`). Setup -> *Where it opens* switches between them and the
  toolbar icon follows the same choice; the panel header has one-click **Sidebar**
  and **Page** buttons.
- Every button now goes through `lib/commands.js`, a single command registry on the
  game page, so all three homes run identical code on the same page (the one with the
  session, the CSRF token and the DOM). The sidebar and page forward commands to that
  tab and receive its status line and console live.
- Side panel needs Chrome 114+; older versions fall back to the full page.

# Power Play Toolkit

Chrome extension for Power Play USA. Uses the game's own forms, its quote endpoint
and the public Bot API. Nothing here is part of Madigan; Madigan stays a
redistricting tool.

Install: unzip → `chrome://extensions` → Developer mode → **Load unpacked** → pick
this folder. Click the toolbar icon on any `powerplayusa.net` page to open the panel
(there is no on-page button). Reload the game page after installing or reloading the
extension.

## Where it opens

Three homes, chosen in Setup -> *Where it opens* or from the buttons in the panel
header. The toolbar icon opens whichever one is selected.

- **In-page panel** (default) - floats top-right of the game page.
- **Browser sidebar** - Chrome's own side panel (`panel.html`), so the game page stays
  visible next to it while a run is going. Chrome 114+; older versions open the page.
- **Full page** - its own tab (`toolkit.html`).

The tools always execute in the game page itself, because that page holds the session,
the CSRF token and the markup they read. The sidebar and page versions send each
command to that tab and display its status and console live, so keep one
`powerplayusa.net` tab open. If the header says the game tab needs a reload, reload it
once after updating the extension.

## What it does

### Campaignmaxx (Campaign tab)
- Reads **Campaign Organization**, **Name Recognition** and **Approval Rating** from
  the page's own progress bars.
- Extracts each action's cap **from that card's text**: organization 70%,
  recognition 70%, approval 60%, each saying the cap lifts during a primary or
  election ("knock doors / hold rallies / run ads"). On a `/primaries/` or
  `/elections/` page those caps are reported as lifted.
- Reads **PAC Money**: controversial money, voters object past, approval ceiling.
- Prices every action through the game's own quote endpoint
  (`/api/campaign-actions/quote`) so money, stamina, affordability and the effect
  string are the game's numbers, not guesses.
- **Campaignmaxx** spends until your targets are met, stopping on: cap reached,
  action unaffordable, no progress twice, or the per-run action limit.

Targets default to org 70 / recognition 70 / approval 60 and are editable in
Settings.

### Race plan (closed primary / election)
On a primary or election page it prints an exact, ordered to-do list to the console:
which measures are still under their base caps, every action available on that page
with the game's price and effect, best value first, and the ballot controls it found.

### Approvalmaxx (Bills tab)
- Walks every bill in the open chamber — floor **and** committee tables, all pages
  via the table's own pager.
- Reads each bill's approval effect from the bill page and votes **Yes** only when it
  raises approval.
- Remembers outcome per bill (`voted`, `finished`, `neutral`, `noform`) so finished
  bills are skipped next run. **Dry run** records the decision without voting.
- Votes by submitting the bill page's own vote form (CSRF handled the same way the
  site's `csrf.js` does), so it does not depend on an endpoint that may change.

### Cosponsor (Cosponsor tab)
- **Free** mode: only bills whose sponsor is in another party.
- **Regular** mode: every bill.
- Chamber comes from the page: `S` bills at `/chambers/1`, `HR` bills at
  `/chambers/2`. Your party comes from the header's own state-party link.

### Scrape (Scrape tab)
Sends **server HTML** (not the rendered DOM) to your references repo as
`view-source_https___powerplayusa.net_<path>.txt`, the same naming the repo already
uses, and maintains `sitemap.json`.
- **Scrape this page** — the page you are on.
- **Core / Bills page sets** — the fixed list in `lib/sitemap.js`.
- **Scrape bills** — every bill in the chamber that is not yet documented. Bills that
  look finished (passed/failed/signed/vetoed/dead/enacted) go to `bills/passover.json`
  and are skipped from then on.
- **Scrape corp** — all eight corporation subpages for the corporation you are on.

### API (API tab)
Bot API client (`/api/v1`), throttled under the 20/min standard limit and honouring
`Retry-After`:
- Tick, open elections, all elections → snapshot committed to `api/elections/`.
- **Scrape players** — player ids come from the politicians directory (the API has no
  list endpoint), then `/users/{id}` for each, committed to `api/users/`.

The API is read-only and only exposes what the site already shows. Anything the API
does not cover (campaign actions, bill votes, cosponsors) is done through the pages
themselves, because the site blocks non-browser requests.

## Crawl (Crawl tab)

The references collector, driven from the panel. Every directory is paginated (rel=next,
`?page=N`, pager anchors, and the game's own scroll buttons inside a hidden iframe for
client-side chamber tables), each page is fetched as server HTML and committed as
`view-source_https___powerplayusa.net_<path>.txt`. `sitemap.json` is the manifest, and a
re-run skips what it lists. A page family with one example in the repo counts as
documented, so `Crawl everything` does not re-crawl it; bills and players are enumerated
and always topped up. Scopes: plan, everything, this page, core, bills, corporations,
players, states/parties, elections, API snapshots.

## Research (Research tab)

Ported from the research dashboard, minus its duplicated scrape/API/updater/UI:
- **State overview scan** - every `/states/{id}` page: banner stats, labeled rows,
  tables, and the `PPUSA_STATE_MOVE` region/county data.
- **Open-election scan** - every open-election card across all jurisdictions, the
  selected party's displayed candidate counts, then that party's primary and general
  rosters with candidate wiki stances and live profile metrics.
- **Player archive** - `/users/{id}` from 1001 until the first 404, merged with
  `/wiki/politician/{id}`, committed as 20-profile batches plus an index.
- **Floor-bill analysis** - reads `floorBillsData` on a chamber page, opens each bill,
  parses every vote button's Record / Showing-up tooltip, and picks the best option.
  Voting resumes across page loads; each cast vote is verified before moving on.
- **Account scan** - on a `/wiki/account/{id}` page, follows every linked politician,
  captures their wiki and profile, then the state pages they belong to, and writes the
  comparison dataset.

CSRF tokens are stripped from stored HTML. Nothing here votes or spends except the
explicit floor-bill voting buttons.

## Settings

`options.html`: repo + branch + fine-grained GitHub token (Contents read/write), Bot
API key, cosponsor mode, campaign targets, delay, action cap. Stored in
`chrome.storage.local`; never written to the repo.

The token needs Contents read/write on the references repo only.

## Updating

`updater.html` (Setup tab → Open updater) is the **drop-in updater** from
`Internetanyahu/autosolve_ai`, parameterised in `updater-config.js`. It compares the
linked Load-unpacked folder against the latest commit via jsDelivr, writes only
changed files, verifies each blob SHA before and after writing, and refuses a
manifest that is not this extension.

## Limits worth knowing

- Selectors come from the game's rendered markup and its JS. If the site changes,
  the Diagnostics-style console in each tab is where it will say so.
- Bill ids/links are read from the page's own table data (`window.floorBillsData`,
  `window.committeeBillsData`) with a DOM fallback. If the game renames those, the
  fallback still reads the rendered rows.
- GitHub's Contents API rejects very large files; the production corp page is ~1.8 MB
  of HTML, which is within limits but the error is surfaced verbatim if it is not.

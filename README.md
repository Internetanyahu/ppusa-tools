# Power Play Toolkit

Chrome extension for Power Play USA. Uses the game's own forms, its quote endpoint
and the public Bot API. Nothing here is part of Madigan; Madigan stays a
redistricting tool.

Install: unzip → `chrome://extensions` → Developer mode → **Load unpacked** → pick
this folder. Click the toolbar icon on any `powerplayusa.net` page to open the panel
(there is no on-page button). Reload the game page after installing or reloading the
extension.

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

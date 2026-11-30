# Drop-in updater for unpacked Chrome extensions

Same updater as `Internetanyahu/autosolve_ai`, but parameterised so any extension
repo can use it. Chrome never auto-updates an unpacked extension; this does it
directly: resolve the repo's `main` commit, list the installed files via jsDelivr's
CDN mirror (no GitHub token, no API rate limit), compare each file's git blob SHA
against the folder loaded with **Load unpacked**, download only what differs, write
it with the File System Access API, verify every byte, then reload the extension.

## Install in a repo (5 steps)

1. Copy these four files into the repo root:
   `updater.js`, `updater.html`, `updater-page.js`, `updater-config.js`.
2. Edit `updater-config.js`: `repo`, `branch`, `expectedName` (must equal
   `manifest.json`'s `name`), and `files` (every installed file; missing one means
   that file is never updated).
3. Add `updater.js`, `updater-page.js`, `updater-config.js`, `updater.html` to
   `manifest.json`'s file set if you package the extension, and add them to your
   release zip step.
4. Give the user a way to open the page, for example from the options page:
   `chrome.tabs.create({ url: chrome.runtime.getURL('updater.html') })`.
   `updater.html` must be reachable as an extension page (it is, once packaged).
5. Commit the four files. The updater feeds itself: because `updater.js` and
   `updater-page.js` are in the repo, the first install also updates the updater.

## How it behaves

- **No token.** Uses `api.github.com` only to resolve the branch to a commit SHA,
  then jsDelivr pinned to that SHA for the file tree and bytes.
- **No blind writes.** It downloads and SHA-checks every changed file before
  writing any file, writes `manifest.json` last, refuses a manifest whose
  `manifest_version` is not 3 or whose `name` is not `expectedName`, and re-reads
  each file after writing.
- **Folder grant.** The folder handle lives in IndexedDB. Chrome may ask again for
  read/write permission after a browser restart; the page says so.
- **Concurrency.** `navigator.locks` prevents two apply runs at once.

## Optional release workflow

`.github/workflows/release.yml` in your repo tags `v<version>` from `manifest.json`
and uploads a zip. It is independent of the updater (which reads raw repo files),
so a broken release run never breaks updates.

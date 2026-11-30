/* Drop-in updater for unpacked Chrome extensions.
 *
 * Copy this file, updater.html and updater-page.js into any extension repo, then
 * create updater-config.js with UPDATER_CONFIG (see README). Nothing else changes:
 * the updater resolves the repo's main commit, lists files through jsDelivr's CDN
 * mirror (no GitHub token, no API rate limit), compares each file's git blob SHA
 * with the folder you loaded unpacked, downloads only what differs, writes it via
 * the File System Access API, verifies every byte, and asks for a reload.
 *
 * Adapted from Internetanyahu/autosolve_ai's updater.
 */
(() => {
  if (self.DropInUpdater) return;

  function cfg() {
    const c = self.UPDATER_CONFIG || {};
    if (!c.repo) throw new Error('UPDATER_CONFIG.repo is missing.');
    return {
      repo: c.repo,
      branch: c.branch || 'main',
      expectedName: c.expectedName || null,
      files: Array.isArray(c.files) && c.files.length ? c.files : ['manifest.json', 'background.js'],
      storageKey: c.storageKey || 'dropinUpdaterHandle',
      dbName: c.dbName || 'dropin-updater',
      storeName: c.storeName || 'handles',
      label: c.label || c.expectedName || 'extension'
    };
  }

  /* ---------- IndexedDB (folder handle survives service-worker restarts) ---------- */
  function openDb(c) {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(c.dbName, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(c.storeName)) req.result.createObjectStore(c.storeName); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  async function idb(c, mode, action) {
    const db = await openDb(c);
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(c.storeName, mode);
        const req = action(tx.objectStore(c.storeName));
        tx.oncomplete = () => resolve(req ? req.result : null);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  const getHandle = async () => idb(cfg(), 'readonly', s => s.get(cfg().storageKey));
  const setHandle = h => idb(cfg(), 'readwrite', s => s.put(h, cfg().storageKey));
  const clearHandle = () => idb(cfg(), 'readwrite', s => s.delete(cfg().storageKey));

  /* ---------- CDN helpers ---------- */
  async function cdnFetch(url, label) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(url, { cache: 'no-store', signal: ctl.signal });
      if (!res.ok) throw new Error((label || 'CDN request') + ' failed (' + res.status + ').');
      return res;
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error((label || 'CDN request') + ' timed out after 20 seconds.');
      throw e;
    } finally { clearTimeout(timer); }
  }

  async function latestCommitSha(c) {
    const res = await cdnFetch('https://api.github.com/repos/' + c.repo + '/git/ref/heads/' + c.branch, 'GitHub branch check');
    const data = await res.json();
    const sha = data && data.object && data.object.sha;
    if (!/^[a-f0-9]{40}$/i.test(sha || '')) throw new Error('GitHub returned an invalid ' + c.branch + ' commit.');
    return sha;
  }

  function flatten(entries, prefix, out) {
    for (const entry of entries || []) {
      const path = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.type === 'directory') flatten(entry.files, path, out);
      else if (entry.type === 'file' && cfg().files.indexOf(path) >= 0) out.push(path);
    }
    return out;
  }

  async function remoteFiles() {
    const c = cfg();
    const sha = await latestCommitSha(c);
    const listingRes = await cdnFetch('https://data.jsdelivr.com/v1/package/gh/' + c.repo + '@' + sha, 'Pinned CDN listing');
    const listing = await listingRes.json();
    const paths = flatten(listing.files, '', []);
    if (paths.indexOf('manifest.json') < 0) throw new Error('The pinned commit has no manifest.json; refusing to update.');
    const base = 'https://cdn.jsdelivr.net/gh/' + c.repo + '@' + sha + '/';
    const files = await Promise.all(paths.map(async path => {
      const res = await cdnFetch(base + path.split('/').map(encodeURIComponent).join('/'), 'Download of ' + path);
      const bytes = new Uint8Array(await res.arrayBuffer());
      return { path, sha: await gitBlobSha(bytes), bytes };
    }));
    return files;
  }

  async function snapshotSha(files) {
    const text = files.map(f => f.path + ':' + f.sha).sort().join('\n');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  /* ---------- files ---------- */
  async function gitBlobSha(bytes) {
    const header = new TextEncoder().encode('blob ' + bytes.length + '\0');
    const all = new Uint8Array(header.length + bytes.length);
    all.set(header); all.set(bytes, header.length);
    const digest = await crypto.subtle.digest('SHA-1', all);
    return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  async function readLocal(root, path) {
    const parts = path.split('/');
    const name = parts.pop();
    try {
      let dir = root;
      for (const part of parts) dir = await dir.getDirectoryHandle(part);
      const file = await (await dir.getFileHandle(name)).getFile();
      return new Uint8Array(await file.arrayBuffer());
    } catch (e) {
      if (e && (e.name === 'NotFoundError' || e.name === 'TypeMismatchError')) return null;
      throw e;
    }
  }

  async function writeLocal(root, path, bytes) {
    const parts = path.split('/');
    const name = parts.pop();
    let dir = root;
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
    const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
    await writable.write(bytes);
    await writable.close();
  }

  async function findRoot(picked) {
    const c = cfg();
    const candidates = [picked];
    try { candidates.push(await picked.getDirectoryHandle(picked.name)); } catch (e) {}
    for (const dir of candidates) {
      try {
        const file = await (await dir.getFileHandle('manifest.json')).getFile();
        const manifest = JSON.parse(await file.text());
        if (manifest.manifest_version !== 3) continue;
        if (c.expectedName && manifest.name !== c.expectedName) continue;
        return dir;
      } catch (e) { /* next */ }
    }
    throw new Error('That folder does not look like the ' + c.label + ' folder (manifest.json missing or a different extension).');
  }

  async function linkFolder() {
    if (!self.showDirectoryPicker) throw new Error('This browser has no folder picker. Use current Chrome.');
    const picked = await self.showDirectoryPicker({ id: 'dropin-updater', mode: 'readwrite' });
    const root = await findRoot(picked);
    await setHandle(root);
    return root.name;
  }

  /* ---------- public API ---------- */
  async function getState() {
    return (await chrome.storage.local.get('dropinUpdaterState')).dropinUpdaterState || {};
  }

  async function check() {
    const c = cfg();
    const prior = await getState();
    try {
      const handle = await getHandle().catch(() => null);
      const files = await remoteFiles();
      const remoteSha = await snapshotSha(files);
      let permission = 'none';
      if (handle) permission = await handle.queryPermission({ mode: 'readwrite' }).catch(() => 'prompt');
      const changed = [];
      if (handle && permission === 'granted') {
        for (const file of files) {
          const local = await readLocal(handle, file.path);
          if (!local || await gitBlobSha(local) !== file.sha) changed.push(file.path);
        }
      }
      return {
        currentVersion: chrome.runtime.getManifest().version,
        remoteSha,
        appliedSha: prior.appliedSha || null,
        updateAvailable: !!(handle && permission === 'granted' && changed.length),
        changedFiles: changed,
        linked: !!handle,
        permission,
        lastApplied: prior.lastApplied || null,
        checkedAt: new Date().toISOString(),
        githubUrl: 'https://github.com/' + c.repo,
        label: c.label,
        error: null
      };
    } catch (e) {
      return {
        currentVersion: chrome.runtime.getManifest().version,
        linked: !!(await getHandle().catch(() => null)),
        checkedAt: new Date().toISOString(),
        githubUrl: 'https://github.com/' + c.repo,
        label: c.label,
        error: (e && e.message) || 'Update check failed.'
      };
    }
  }

  async function apply({ interactive = false } = {}) {
    if (!navigator.locks) return runApply(interactive);
    return navigator.locks.request('dropin-updater', { ifAvailable: true }, async lock => {
      if (!lock) return { ok: false, busy: true, error: 'Another update is already running.' };
      return runApply(interactive);
    });
  }

  async function runApply(interactive) {
    const c = cfg();
    const handle = await getHandle();
    if (!handle) return { ok: false, needsLink: true, error: 'The extension folder is not linked yet. Link the folder that contains manifest.json.' };
    let permission = await handle.queryPermission({ mode: 'readwrite' });
    if (permission !== 'granted' && interactive) permission = await handle.requestPermission({ mode: 'readwrite' });
    if (permission !== 'granted') return { ok: false, needsPermission: true, error: 'Folder access needs granting again.' };

    const files = await remoteFiles();
    const remoteSha = await snapshotSha(files);
    const changed = [];
    for (const file of files) {
      const local = await readLocal(handle, file.path);
      if (!local || await gitBlobSha(local) !== file.sha) changed.push(file);
    }
    changed.sort((a, b) => (a.path === 'manifest.json') - (b.path === 'manifest.json'));

    for (const file of changed) {
      if (await gitBlobSha(file.bytes) !== file.sha) throw new Error('Download of ' + file.path + ' failed its integrity check.');
    }
    const manifest = changed.find(f => f.path === 'manifest.json');
    if (manifest) {
      const parsed = JSON.parse(new TextDecoder().decode(manifest.bytes));
      if (parsed.manifest_version !== 3) throw new Error('The new manifest.json is not MV3; refusing to install it.');
      if (c.expectedName && parsed.name !== c.expectedName) throw new Error('The new manifest.json belongs to a different extension; refusing to install it.');
    }
    for (const file of changed) {
      await writeLocal(handle, file.path, file.bytes);
      const written = await readLocal(handle, file.path);
      if (!written || await gitBlobSha(written) !== file.sha) throw new Error('Could not verify ' + file.path + ' after writing it.');
    }

    const prior = await getState();
    await chrome.storage.local.set({
      dropinUpdaterState: Object.assign({}, prior, {
        appliedSha: remoteSha,
        lastApplied: new Date().toISOString(),
        lastAppliedFiles: changed.map(f => f.path)
      })
    });
    return { ok: true, changed: changed.map(f => f.path), reload: changed.length > 0 };
  }

  self.DropInUpdater = { check, apply, linkFolder, getHandle, clearHandle, cfg };
})();

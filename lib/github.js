/* Power Play Toolkit - GitHub.
   Commits scraped files into the configured repo with the user's own token.
   Token lives in chrome.storage (options page), never in this source. */
(function () {
  'use strict';
  const T = window.PPT;
  const API = 'https://api.github.com';

  async function cfg() {
    const s = await T.getSettings();
    return { repo: s.repo, branch: s.branch || 'main', token: s.githubToken };
  }

  function b64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }
  function unb64(str) {
    const bin = atob(String(str).replace(/\n/g, ''));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  async function request(path, opts) {
    const c = await cfg();
    if (!c.token) throw new Error('No GitHub token set. Open Settings in the toolkit.');
    const res = await fetch(API + path, Object.assign({}, opts, {
      headers: Object.assign({
        Authorization: 'Bearer ' + c.token,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28'
      }, (opts && opts.headers) || {})
    }));
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) {}
    if (!res.ok) {
      const msg = (json && json.message) || ('HTTP ' + res.status);
      throw new Error('GitHub ' + msg + (msg.indexOf('size') >= 0 ? ' (file too large for the contents API)' : ''));
    }
    return json;
  }

  async function getFile(path) {
    const c = await cfg();
    try {
      const j = await request(`/repos/${c.repo}/contents/${encodeURI(path)}?ref=${encodeURIComponent(c.branch)}`);
      if (!j || Array.isArray(j) || !j.content) return null;
      return { sha: j.sha, text: unb64(j.content), size: j.size };
    } catch (e) {
      if (/Not Found|HTTP 404/.test(e.message)) return null;
      throw e;
    }
  }

  /* Create or replace one file. Returns {path, sha, created}. */
  async function putFile(path, text, message, force) {
    const c = await cfg();
    const existing = force ? null : await getFile(path);
    const body = {
      message: message || ('Update ' + path),
      content: b64(text),
      branch: c.branch
    };
    if (existing) body.sha = existing.sha;
    const j = await request(`/repos/${c.repo}/contents/${encodeURI(path)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    return { path, sha: j && j.content && j.content.sha, created: !existing };
  }

  async function putJson(path, value, message) {
    return putFile(path, JSON.stringify(value, null, 2) + '\n', message);
  }

  async function whoami() {
    return request('/user');
  }
  async function repos() {
    return request('/user/repos?per_page=100&sort=updated');
  }

  window.PPTGit = { getFile, putFile, putJson, whoami, repos, b64, unb64, request };
})();

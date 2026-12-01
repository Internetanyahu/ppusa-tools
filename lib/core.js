/* Power Play Toolkit - core.
   Shared plumbing: settings, logging, CSRF, the game's quote endpoint, form
   submission, HTML fetching, and the small parsers every tool uses. */
(function () {
  'use strict';
  if (window.PPT) return;
  const T = window.PPT = {};

  /* ---------- settings ---------- */
  const DEFAULTS = {
    repo: 'Internetanyahu/references',
    branch: 'main',
    githubToken: '',
    apiKey: '',
    cosponsorMode: 'regular',      // 'free' = other-party bills only, 'regular' = all
    notifyRepo: 'Internetanyahu/ppusa-notify',
    campaignTargets: { org: 70, nr: 70, approval: 60 },
    maxActionsPerRun: 60,
    dryRunBills: false,
    delayMs: 1200,
    view: 'panel',                // 'panel' in the page, 'sidebar' browser side panel, 'page' full tab
    /* crawl + research (folded in from the references collector and the research dashboard) */
    maxListPages: 80,
    maxBillsPerChamber: 600,
    maxUsers: 1200,
    maxCorps: 400,
    collectApi: true,
    apiPlayers: false,
    selectedParty: 'party-color-1'
  };
  let cache = null;
  /* Keep the cache honest when another surface (side panel, page tab, worker) changes
     a setting, so a save here never writes a stale view back over it. */
  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.ppt_settings) cache = Object.assign({}, changes.ppt_settings.newValue || {});
    });
  } catch (e) { /* storage events unavailable */ }
  function getSettings() {
    if (cache) return Promise.resolve(Object.assign({}, DEFAULTS, cache));
    return new Promise(resolve => {
      try {
        chrome.storage.local.get('ppt_settings', r => {
          cache = (r && r.ppt_settings) || {};
          resolve(Object.assign({}, DEFAULTS, cache));
        });
      } catch (e) { resolve(Object.assign({}, DEFAULTS)); }
    });
  }
  function saveSettings(patch) {
    return getSettings().then(s => {
      const next = Object.assign({}, s, patch);
      cache = next;
      return new Promise(r => { try { chrome.storage.local.set({ ppt_settings: next }, r); } catch (e) { r(); } });
    });
  }
  T.getSettings = getSettings;
  T.saveSettings = saveSettings;

  /* ---------- log + status ---------- */
  const logLines = [];
  const listeners = new Set();
  function log(message, kind) {
    const entry = { ts: new Date().toLocaleTimeString(), kind: kind || 'info', message: String(message) };
    logLines.push(entry);
    while (logLines.length > 400) logLines.shift();
    try { (kind === 'error' ? console.error : console.log)('[PPT] ' + entry.message); } catch (e) {}
    listeners.forEach(fn => { try { fn(entry); } catch (e) {} });
    return entry;
  }
  T.log = log;
  T.getLog = () => logLines.slice();
  T.onLog = fn => { listeners.add(fn); return () => listeners.delete(fn); };

  let status = { text: 'Ready.', error: false };
  const statusFns = new Set();
  function setStatus(text, error) {
    status = { text: String(text), error: !!error };
    statusFns.forEach(fn => { try { fn(status); } catch (e) {} });
    log(text, error ? 'error' : 'info');
  }
  T.setStatus = setStatus;
  T.status = () => status;
  T.onStatus = fn => { statusFns.add(fn); return () => statusFns.delete(fn); };

  /* ---------- misc ---------- */
  T.sleep = ms => new Promise(r => setTimeout(r, ms));
  T.qs = (sel, root) => (root || document).querySelector(sel);
  T.qsa = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  T.clean = s => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  T.path = () => location.pathname + location.search;
  T.urlPath = () => location.pathname;

  T.money = function (text) {
    const m = /(-?\$[\d,.]+\s*[KMB]?|-?[\d,.]+\s*[KMB]?\s*LC)/i.exec(String(text || ''));
    if (!m) return null;
    const s = m[1].replace(/[$,]/g, '');
    const mult = /k$/i.test(m[1]) ? 1e3 : /m$/i.test(m[1]) ? 1e6 : /b$/i.test(m[1]) ? 1e9 : 1;
    const n = parseFloat(s);
    return Number.isFinite(n) ? n * mult : null;
  };
  T.pct = function (text) {
    const m = /(-?\d+(?:\.\d+)?)\s*%/.exec(String(text || ''));
    return m ? parseFloat(m[1]) : null;
  };
  T.int = function (text) {
    const m = /(-?\d[\d,]*)/.exec(String(text || ''));
    return m ? parseInt(m[1].replace(/,/g, ''), 10) : null;
  };
  T.fmtMoney = n => (n == null ? '?' : '$' + Math.round(n).toLocaleString());

  /* ---------- CSRF ---------- */
  function csrf() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }
  T.csrf = csrf;
  async function refreshCsrf() {
    try {
      const r = await fetch('/api/general/csrf', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) return csrf();
      const d = await r.json();
      const meta = document.querySelector('meta[name="csrf-token"]');
      if (d && d.token && meta) meta.setAttribute('content', d.token);
      return (d && d.token) || csrf();
    } catch (e) { return csrf(); }
  }
  T.refreshCsrf = refreshCsrf;

  /* ---------- same-origin helpers ---------- */
  async function fetchHtml(url, asText) {
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'text/html' }, cache: 'no-store' });
    const text = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
    if (asText) return text;
    return { html: text, doc: new DOMParser().parseFromString(text, 'text/html'), url };
  }
  T.fetchHtml = fetchHtml;

  /* The game prices every campaign action here. batch = [{action:'fundraise_org', qty:'1'}]
     Returns an array of quotes: {ok, money, stamina, currency, affordable, balance, breakdown, effect, error}. */
  async function quote(actions) {
    const batch = actions.map(a => Object.assign({ qty: '1' }, a));
    const url = '/api/campaign-actions/quote?batch=' + encodeURIComponent(JSON.stringify(batch));
    const res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!res.ok) throw new Error('Quote failed: HTTP ' + res.status);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Quote response was not a list.');
    return data;
  }
  T.quote = quote;

  /* Submit a real form the way the page does (csrf.js adds _csrf, ajax-forms sends FormData). */
  async function submitForm(form, submitter) {
    const fd = new FormData(form);
    if (submitter && submitter.name) fd.append(submitter.name, submitter.value);
    if (!fd.has('_csrf')) fd.append('_csrf', await refreshCsrf());
    const action = form.getAttribute('action') || location.href;
    const res = await fetch(action, {
      method: (form.getAttribute('method') || 'post').toUpperCase(),
      body: fd,
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'text/html,application/json' }
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, url: res.url, text };
  }
  T.submitForm = submitForm;

  /* Find a form in a fetched document by what its button says or its action, then submit it
     against the original page. This is how bill votes / cosponsors are cast without
     hard-coding endpoints the game may change. */
  async function submitMatching(doc, pageUrl, matcher) {
    const forms = Array.from(doc.querySelectorAll('form[method="post"], form:not([method])'));
    for (const form of forms) {
      const btn = form.querySelector('button, input[type="submit"]');
      const label = T.clean((btn && (btn.textContent || btn.value)) || '');
      const action = new URL(form.getAttribute('action') || pageUrl, pageUrl).href;
      const hit = matcher({ form, btn, label, action, html: form.outerHTML });
      if (!hit) continue;
      const fd = new FormData();
      for (const el of form.querySelectorAll('input, select, textarea')) {
        if (!el.name || el.disabled) continue;
        if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) continue;
        fd.append(el.name, el.value || '');
      }
      if (btn && btn.name) fd.append(btn.name, btn.value || '1');
      if (!fd.has('_csrf')) fd.append('_csrf', await refreshCsrf());
      const res = await fetch(action, {
        method: 'POST', body: fd, credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'text/html,application/json' }
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, url: action, text, label };
    }
    return null;
  }
  T.submitMatching = submitMatching;

  /* Read page-world globals (window.floorBillsData & co) through hook.js. */
  let globalsSeq = 0;
  function readGlobals(keys) {
    return new Promise(resolve => {
      const id = ++globalsSeq;
      let done = false;
      const onMsg = ev => {
        if (ev.source !== window || !ev.data || ev.data.__ppt !== 'globals' || ev.data.id !== id) return;
        done = true;
        window.removeEventListener('message', onMsg);
        resolve(ev.data.values || {});
      };
      window.addEventListener('message', onMsg);
      window.postMessage({ __ppt: 'read-globals', id, keys }, '*');
      setTimeout(() => { if (!done) { window.removeEventListener('message', onMsg); resolve({}); } }, 1200);
    });
  }
  T.readGlobals = readGlobals;

  /* Soft concurrency guard so two buttons cannot drive the same page at once. */
  let busy = false;
  T.isBusy = () => busy;
  T.run = async function (name, fn) {
    if (busy) { setStatus('Busy: ' + busy + ' is still running.', true); return; }
    busy = name;
    try { return await fn(); }
    catch (e) { setStatus(name + ' failed: ' + (e && e.message ? e.message : e), true); }
    finally { busy = false; }
  };

  /* Fund / stamina snapshot from any quote (every quote carries the balance). */
  T.balanceFrom = function (quotes) {
    for (const q of quotes || []) if (q && q.balance) return q.balance;
    return null;
  };
})();

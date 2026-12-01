/* Power Play Toolkit - crawl.
   The references collector, folded in: paginated, resumable crawl of the whole site
   into the configured repo as raw server HTML (view-source_*.txt), plus sitemap.json,
   coverage and a run log. Resumes from sitemap.json instead of re-pushing. */
(function () {
  'use strict';
  if (window.PPTCollect) return;
  const T = window.PPT;
  const SM = window.PPTSitemap;
  const KEY = 'ppt_collect_state';
  const CANCEL = 'ppt_cancel';

  const CORE = [
    '/', '/outreach', '/notifications', '/account',
    '/chambers/1', '/chambers/2', '/chambers/1/committees', '/chambers/2/committees',
    '/elections/overview', '/executive/metrics', '/conflicts', '/wiki/docs',
    '/national/states', '/national/politicians', '/national/parties', '/economy/corporations'
  ];
  const CORP_SUBS = ['overview', 'settings', 'production', 'commodities', 'research', 'contracts', 'board', 'finance'];
  const API_PATHS = ['/tick', '/states', '/parties', '/elections', '/commodities', '/stocks', '/presidential'];

  /* Gap-driven: a page family with one example already in sitemap.json is documented,
     so a run does not re-crawl it. Bills and players are enumerated and always topped up. */
  const FAMILY = [
    [/^bills\//, 'bills'],
    [/^api\//, 'api'],
    [/_users_\d+/, 'players'],
    [/_corporations_\d+/, 'corporations'],
    [/_state-parties_\d+/, 'state-parties'],
    [/_primaries_\d+/, 'primaries'],
    [/_elections_\d+/, 'elections'],
    [/_states_\d+/, 'states'],
    [/_parties_\d+/, 'parties']
  ];
  const TEMPLATED = ['primaries', 'elections', 'states', 'parties', 'state-parties', 'corporations'];

  const abs = url => new URL(url, location.href).href;

  /* ---------- state ---------- */
  function getState() {
    return new Promise(r => {
      try { chrome.storage.local.get(KEY, v => r((v && v[KEY]) || { done: {}, counts: {} })); }
      catch (e) { r({ done: {}, counts: {} }); }
    });
  }
  function setState(v) {
    return new Promise(r => { try { chrome.storage.local.set({ [KEY]: v }, r); } catch (e) { r(); } });
  }
  function cancelled() {
    return new Promise(r => { try { chrome.storage.local.get(CANCEL, v => r(!!(v && v[CANCEL]))); } catch (e) { r(false); } });
  }
  async function checkCancel() { if (await cancelled()) throw new Error('Cancelled.'); }

  /* ---------- discovery ---------- */
  const NEXT_TEXT = /^(next|next\s*page|older|more|›|»|→)\s*$/i;

  function nextHref(doc, current) {
    const cur = abs(current);
    const cand = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const rel = (a.getAttribute('rel') || '').toLowerCase();
      const text = T.clean(a.textContent);
      const href = a.getAttribute('href') || '';
      if (!href || href === '#') continue;
      const u = abs(href);
      if (u === cur) continue;
      let score = 0;
      if (rel.indexOf('next') >= 0) score += 5;
      if (NEXT_TEXT.test(text)) score += 3;
      if (/[?&]page=\d+/.test(u)) score += 2;
      if ((a.className || '').toString().indexOf('disabled') >= 0) score -= 9;
      if (a.getAttribute('aria-disabled') === 'true') score -= 9;
      if (a.closest('.pagination, .pager, nav')) score += 1;
      if (score > 0) cand.push({ u, score });
    }
    cand.sort((a, b) => b.score - a.score);
    return cand.length ? cand[0].u : null;
  }

  function links(doc, pattern) {
    const out = new Set();
    for (const a of doc.querySelectorAll('a[href]')) {
      const href = a.getAttribute('href') || '';
      if (!pattern.test(href)) continue;
      out.add(abs(href.split('#')[0]));
    }
    return Array.from(out);
  }

  async function paginate(start, opts) {
    const o = opts || {};
    const seen = new Set();
    const found = new Set();
    let url = abs(start);
    for (let page = 0; page < (o.maxPages || 80); page++) {
      await checkCancel();
      if (seen.has(url)) break;
      seen.add(url);
      const { doc } = await T.fetchHtml(url);
      (o.pattern ? links(doc, o.pattern) : []).forEach(h => found.add(h));
      if (o.onPage) o.onPage(page + 1, found.size);
      const next = nextHref(doc, url);
      if (!next || seen.has(next)) break;
      url = next;
      await T.sleep(250);
    }
    return Array.from(found);
  }

  /* Client-side tables (chamber bills) only exist after the game's JS runs, so render
     the page in a hidden same-origin iframe and drive the game's own pager. */
  function frame(url, waitMs) {
    return new Promise((resolve, reject) => {
      const f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:900px;opacity:0;pointer-events:none';
      f.src = abs(url);
      let done = false;
      const timer = setTimeout(() => finish(null), waitMs || 6000);
      function finish(err) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (err || !f.contentDocument) {
          try { f.remove(); } catch (e) {}
          reject(err || new Error('iframe did not load ' + url));
          return;
        }
        resolve({ doc: f.contentDocument, win: f.contentWindow, destroy: () => { try { f.remove(); } catch (e) {} } });
      }
      f.addEventListener('load', () => setTimeout(() => finish(null), waitMs || 2500));
      f.addEventListener('error', () => finish(new Error('iframe failed: ' + url)));
      document.documentElement.appendChild(f);
    });
  }

  async function chamberBills(chamber, opts) {
    const o = opts || {};
    const f = await frame('/chambers/' + chamber + (o.committees ? '/committees' : ''), 2000);
    const found = new Map();
    const pattern = /\/chambers\/\d+\/[a-z-]*\/?\d+|\/(bill|resolution|amendment)s?\/\d+/i;
    try {
      for (let pass = 0; pass < (o.maxPages || 60); pass++) {
        await checkCancel();
        const before = found.size;
        for (const a of f.doc.querySelectorAll('a[href]')) {
          const href = a.getAttribute('href') || '';
          if (pattern.test(href) && !/create-|committees|calendar|requests|elections/i.test(href)) {
            const u = abs(href.split('#')[0]);
            if (!found.has(u)) found.set(u, T.clean(a.textContent).slice(0, 80));
          }
        }
        const btns = ['#floorBillsScrollRightBtn', '#committeeBillsScrollRightBtn']
          .map(sel => f.doc.querySelector(sel)).filter(Boolean)
          .filter(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
        if (!btns.length) break;
        btns.forEach(b => b.click());
        await T.sleep(450);
        if (found.size === before && pass > 2) break;
      }
    } finally { f.destroy(); }
    return Array.from(found, ([url, title]) => ({ url, title }));
  }

  async function frameLinks(url, pattern, opts) {
    const o = opts || {};
    const f = await frame(url, 2000);
    const found = new Set();
    try {
      for (let pass = 0; pass < (o.maxPages || 80); pass++) {
        await checkCancel();
        const before = found.size;
        for (const a of f.doc.querySelectorAll('a[href]')) {
          const href = a.getAttribute('href') || '';
          if (pattern.test(href)) found.add(abs(href.split('#')[0]));
        }
        const next = nextHref(f.doc, url);
        const btn = f.doc.querySelector('#floorBillsScrollRightBtn, .pagination .next:not(.disabled), [aria-label="Next"]');
        let moved = false;
        if (btn && !btn.disabled && btn.getAttribute('aria-disabled') !== 'true') { btn.click(); moved = true; }
        if (!next && !moved) break;
        await T.sleep(450);
        if (found.size === before && pass > 2) break;
      }
    } finally { f.destroy(); }
    return Array.from(found);
  }

  /* ---------- sitemap + planning ---------- */
  let sitemap = null;
  let RUN = null;

  async function loadSitemap() {
    if (sitemap) return sitemap;
    try {
      const cur = await PPTGit.getFile('sitemap.json');
      sitemap = cur ? JSON.parse(cur.text) : { host: SM.host, pages: {} };
    } catch (e) { sitemap = { host: SM.host, pages: {} }; }
    sitemap.pages = sitemap.pages || {};
    return sitemap;
  }
  function note(entry) {
    if (!sitemap) return;
    sitemap.pages[entry.file] = { url: entry.url, bytes: entry.bytes, kind: entry.kind || 'page', scrapedAt: new Date().toISOString() };
  }
  async function flushSitemap() {
    if (!sitemap) return;
    sitemap.generatedAt = new Date().toISOString();
    sitemap.count = Object.keys(sitemap.pages).length;
    await PPTGit.putJson('sitemap.json', sitemap, 'Update sitemap (' + sitemap.count + ' files)');
    T.log('sitemap.json: ' + sitemap.count + ' files.');
  }
  function familyOf(file) {
    for (const [re, name] of FAMILY) if (re.test(file)) return name;
    return 'core';
  }
  function coverage() {
    const fam = { core: 0 };
    Object.keys((sitemap && sitemap.pages) || {}).forEach(f => {
      const k = familyOf(f);
      fam[k] = (fam[k] || 0) + 1;
    });
    return fam;
  }
  function planFor(fam) {
    const plan = [
      { label: 'core', why: 'fixed pages, top-up (' + (fam.core || 0) + ' in repo)' },
      { label: 'bills', why: 'enumerated, every bill needed (' + (fam.bills || 0) + ' in repo)' },
      { label: 'players', why: 'enumerated, every player needed (' + (fam.players || 0) + ' in repo)' }
    ];
    for (const f of TEMPLATED) {
      plan.push(fam[f]
        ? { label: f, skip: true, why: 'documented by ' + fam[f] + ' example' + (fam[f] === 1 ? '' : 's') }
        : { label: f, why: 'missing, no example in repo' });
    }
    plan.push({ label: 'api', why: 'snapshots always refreshed (' + (fam.api || 0) + ' stored)' });
    return plan;
  }

  async function writeRunLog(totals) {
    if (!RUN) return;
    RUN.finishedAt = new Date().toISOString();
    RUN.totals = totals;
    const lines = [
      '# References collector run',
      'scope: ' + RUN.scope,
      'started: ' + RUN.startedAt,
      'finished: ' + RUN.finishedAt,
      'pushed: ' + totals.pushed + '   already present: ' + totals.skipped + '   failed: ' + totals.failed,
      '', '## pushed'
    ];
    RUN.pushed.forEach(p => lines.push(p.file + '  ' + p.url + '  ' + p.bytes + ' bytes'));
    lines.push('', '## failed');
    if (!RUN.failed.length) lines.push('(none)');
    RUN.failed.forEach(f => lines.push((f.file || '?') + '  ' + f.url + '  ' + f.error));
    try { await PPTGit.putFile('collector/run-log.txt', lines.join('\n') + '\n', 'Collector run log: ' + totals.pushed + ' pushed, ' + totals.failed + ' failed'); }
    catch (e) { T.log('run-log.txt: ' + e.message, 'warn'); }
    try { await PPTGit.putJson('collector/run-log.json', RUN, 'Collector run log (json)'); } catch (e) {}
    try {
      const fam = coverage();
      await PPTGit.putJson('collector/coverage.json', { generatedAt: new Date().toISOString(), families: fam, plan: planFor(fam) }, 'Coverage: what the repo already has');
    } catch (e) {}
  }

  /* ---------- engine ---------- */
  function job(url, extra) {
    const u = abs(url);
    return Object.assign({ url: u, file: SM.fileName(u) }, extra || {});
  }

  async function pushJobs(jobs, label, st, totals) {
    const s = await T.getSettings();
    const delay = Math.max(0, s.delayMs || 400);
    for (let i = 0; i < jobs.length; i++) {
      await checkCancel();
      const j = jobs[i];
      if (!j.file) { totals.failed++; T.log('No filename for ' + j.url, 'warn'); continue; }
      if (st.done[j.file]) { totals.skipped++; continue; }
      try {
        const html = await T.fetchHtml(j.url, true);
        await PPTGit.putFile(j.file, html, 'Collect ' + j.url);
        st.done[j.file] = { url: j.url, bytes: html.length, ts: Date.now() };
        totals.pushed++;
        note({ file: j.file, url: j.url, bytes: html.length, kind: j.kind });
        if (RUN) RUN.pushed.push({ file: j.file, url: j.url, bytes: html.length });
        T.setStatus(label + ': ' + (totals.pushed + totals.skipped + totals.failed) + ' - ' + j.file);
      } catch (e) {
        totals.failed++;
        if (RUN) RUN.failed.push({ file: j.file, url: j.url, error: e.message });
        st.failed = st.failed || {};
        st.failed[j.file] = { url: j.url, error: e.message, ts: Date.now() };
        T.log(j.url + ': ' + e.message, 'warn');
        if (/rate limit|403|401/i.test(e.message) && totals.failed > 8) throw new Error('Stopping: GitHub is refusing writes (' + e.message + ').');
      }
      if (i % 5 === 0) { st.counts[label] = totals; await setState(st); }
      if (i % 25 === 0 && i) await flushSitemap();
      await T.sleep(delay);
    }
    st.counts[label] = totals;
    await setState(st);
    T.log(label + ': pushed ' + totals.pushed + ', skipped ' + totals.skipped + ', failed ' + totals.failed + '.');
    return totals;
  }
  const newTotals = total => ({ total, pushed: 0, skipped: 0, failed: 0 });

  /* ---------- sources ---------- */
  async function coreJobs() {
    const list = CORE.concat([location.pathname]);
    const jobs = [];
    const seen = new Set();
    for (const p of list) {
      const j = job(p);
      if (!j.file || seen.has(j.file)) continue;
      seen.add(j.file);
      jobs.push(Object.assign(j, { kind: 'core' }));
    }
    return jobs;
  }

  async function billJobs(st) {
    const s = await T.getSettings();
    const jobs = [];
    for (const chamber of [1, 2]) {
      T.setStatus('Finding bills in chamber ' + chamber + ' (paging the live table)...');
      let rows = [];
      try { rows = await chamberBills(chamber, { maxPages: 60 }); }
      catch (e) { T.log('Chamber ' + chamber + ' paging failed: ' + e.message, 'warn'); }
      rows = rows.slice(0, s.maxBillsPerChamber || 600);
      const have = await PPTGit.listDir('bills/chamber-' + chamber).catch(() => []);
      const byId = {};
      have.forEach(name => { const m = /^(\d+)(?:-|\.txt)/.exec(name); if (m) byId[m[1]] = 'bills/chamber-' + chamber + '/' + name; });
      Object.keys(byId).forEach(id => { const f = byId[id]; if (!st.done[f]) st.done[f] = { seededRepo: true, ts: 0 }; });
      T.log('Chamber ' + chamber + ': ' + rows.length + ' bills, ' + have.length + ' already in repo.');
      for (const row of rows) {
        const url = typeof row === 'string' ? row : row.url;
        if (!url) continue;
        const id = (/(\d+)\s*$/.exec(new URL(url).pathname) || [])[1] || 'unknown';
        if (byId[id]) continue;
        const slug = String((row && row.title) || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
        jobs.push({ url, file: 'bills/chamber-' + chamber + '/' + id + (slug ? '-' + slug : '') + '.txt', kind: 'bill' });
      }
    }
    return jobs;
  }

  async function corpJobs() {
    const s = await T.getSettings();
    T.setStatus('Paginating the corporation directory...');
    let found = [];
    try { found = await paginate('/economy/corporations', { pattern: /\/corporations\/\d+/, maxPages: s.maxListPages }); }
    catch (e) { T.log('Corporation directory: ' + e.message, 'warn'); }
    if (!found.length) {
      try { found = await frameLinks('/economy/corporations', /\/corporations\/\d+/, { maxPages: s.maxListPages }); }
      catch (e) { T.log('Corporation frame fallback: ' + e.message, 'warn'); }
    }
    const ids = Array.from(new Set(found.map(u => (/\/corporations\/(\d+)/.exec(u) || [])[1]).filter(Boolean)))
      .slice(0, s.maxCorps || 400);
    T.log('Corporations found: ' + ids.length);
    const jobs = [];
    for (const id of ids) for (const sub of CORP_SUBS) jobs.push(Object.assign(job('/corporations/' + id + '/' + sub), { kind: 'corporation' }));
    return jobs;
  }

  async function peopleJobs(st) {
    const s = await T.getSettings();
    T.setStatus('Paginating the politicians directory...');
    let found = [];
    try { found = await paginate('/national/politicians', { pattern: /\/users\/\d+/, maxPages: s.maxListPages }); }
    catch (e) { T.log('Politicians directory: ' + e.message, 'warn'); }
    if (!found.length) {
      try { found = await frameLinks('/national/politicians', /\/users\/\d+/, { maxPages: s.maxListPages }); }
      catch (e) { T.log('Politicians frame fallback: ' + e.message, 'warn'); }
    }
    const users = Array.from(new Set(found)).slice(0, s.maxUsers || 1200);
    T.log('Players found: ' + users.length);
    st.ids = Object.assign({}, st.ids, { users: users.map(u => (/\/users\/(\d+)/.exec(u) || [])[1]).filter(Boolean) });
    await setState(st);
    return users.map(u => Object.assign(job(u), { kind: 'player' }));
  }

  async function govJobs() {
    const s = await T.getSettings();
    const jobs = [];
    for (const [list, pattern, kind] of [
      ['/national/states', /\/states\/\d+$/, 'state'],
      ['/national/parties', /\/parties\/\d+$/, 'party']
    ]) {
      let found = [];
      try { found = await paginate(list, { pattern, maxPages: s.maxListPages }); }
      catch (e) { T.log(list + ': ' + e.message, 'warn'); }
      if (!found.length) {
        try { found = await frameLinks(list, pattern, { maxPages: s.maxListPages }); }
        catch (e) { T.log(list + ' frame fallback: ' + e.message, 'warn'); }
      }
      T.log(list + ': ' + found.length + ' links');
      found.forEach(u => jobs.push(Object.assign(job(u), { kind })));
      if (kind === 'state') {
        for (const stateUrl of found.slice(0, 80)) {
          try {
            const { doc } = await T.fetchHtml(stateUrl);
            links(doc, /\/state-parties\/\d+$/).forEach(u => jobs.push(Object.assign(job(u), { kind: 'state-party' })));
          } catch (e) { T.log('State page ' + stateUrl + ': ' + e.message, 'warn'); }
          await T.sleep(150);
        }
      }
    }
    return jobs;
  }

  async function electionsJobs(st) {
    const s = await T.getSettings();
    const jobs = [];
    const seen = new Set();
    for (const start of ['/elections', '/elections/overview', '/primaries']) {
      let found = [];
      try { found = await paginate(start, { pattern: /\/elections\/\d+|\/primaries\/\d+/, maxPages: s.maxListPages }); }
      catch (e) { T.log(start + ': ' + e.message, 'warn'); }
      if (!found.length) {
        try { found = await frameLinks(start, /\/elections\/\d+|\/primaries\/\d+/, { maxPages: s.maxListPages }); }
        catch (e) { T.log(start + ' frame fallback: ' + e.message, 'warn'); }
      }
      for (const u of found) {
        if (seen.has(u)) continue;
        seen.add(u);
        jobs.push(Object.assign(job(u), { kind: 'election' }));
      }
    }
    for (const list of ['/elections', '/primaries']) {
      const j = job(list);
      if (j.file && !jobs.some(x => x.file === j.file)) jobs.push(Object.assign(j, { kind: 'core' }));
    }
    st.ids = Object.assign({}, st.ids, {
      elections: Array.from(seen).map(u => (/\/(?:elections|primaries)\/(\d+)/.exec(u) || [])[1]).filter(Boolean)
    });
    await setState(st);
    T.log('Elections/primaries found: ' + seen.size);
    return jobs;
  }

  /* API snapshots are JSON, not HTML: same repo, api/ folder. 20/min limit. */
  async function apiSnapshots(st) {
    const s = await T.getSettings();
    if (!s.collectApi || !s.apiKey) { T.log('API snapshots skipped (no key or disabled).'); return { pushed: 0, skipped: 0, failed: 0 }; }
    let pushed = 0, failed = 0;
    const snap = async (path, file, label) => {
      if (st.done[file]) return;
      try {
        const res = await fetch(path, { credentials: 'same-origin', headers: { 'X-API-Key': s.apiKey } });
        if (res.status === 429) { await T.sleep(6000); return; }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        await PPTGit.putJson(file, json, 'API snapshot ' + label);
        st.done[file] = { url: path, ts: Date.now() };
        note({ file, url: path, bytes: JSON.stringify(json).length, kind: 'api' });
        pushed++;
        T.setStatus('API ' + label + ' saved.');
      } catch (e) { failed++; T.log('API ' + label + ': ' + e.message, 'warn'); }
      await T.sleep(Math.max(3400, s.delayMs || 0));
    };
    for (const path of API_PATHS) {
      await checkCancel();
      await snap('/api/v1' + path, 'api/' + path.replace(/^\//, '').replace(/[^\w-]/g, '_') + '.json', path);
    }
    if (s.apiPlayers && st.ids) {
      for (const id of (st.ids.elections || []).slice(0, 40)) await snap('/api/v1/elections/' + id, 'api/elections/' + id + '.json', 'election ' + id);
      for (const id of (st.ids.users || []).slice(0, s.maxUsers || 1200)) await snap('/api/v1/users/' + id, 'api/users/' + id + '.json', 'user ' + id);
    }
    await setState(st);
    return { pushed, skipped: 0, failed };
  }

  /* ---------- entry ---------- */
  async function runScope(scope) {
    const st = await getState();
    await loadSitemap();
    for (const file of Object.keys(sitemap.pages || {})) {
      if (!st.done[file]) st.done[file] = { url: sitemap.pages[file].url, seeded: true, ts: 0 };
    }
    const totals = { pushed: 0, skipped: 0, failed: 0 };
    RUN = { scope, startedAt: new Date().toISOString(), pushed: [], failed: [] };
    const add = r => { totals.pushed += (r && r.pushed) || 0; totals.skipped += (r && r.skipped) || 0; totals.failed += (r && r.failed) || 0; };
    await new Promise(r => { try { chrome.storage.local.set({ [CANCEL]: false }, r); } catch (e) { r(); } });
    try {
      if (scope === 'page') add(await pushJobs([job(location.pathname + location.search)], 'page', st, newTotals(1)));
      if (scope === 'core') add(await pushJobs(await coreJobs(), 'core', st, newTotals(20)));
      if (scope === 'bills') add(await pushJobs(await billJobs(st), 'bills', st, newTotals(1200)));
      if (scope === 'corps') add(await pushJobs(await corpJobs(), 'corporations', st, newTotals(3200)));
      if (scope === 'people') add(await pushJobs(await peopleJobs(st), 'players', st, newTotals(1200)));
      if (scope === 'gov') add(await pushJobs(await govJobs(), 'states-parties', st, newTotals(500)));
      if (scope === 'elections') add(await pushJobs(await electionsJobs(st), 'elections', st, newTotals(200)));
      if (scope === 'api') add(await apiSnapshots(st));

      if (scope === 'all' || scope === 'plan') {
        const step = async (label, fn) => {
          try { add(await fn()); }
          catch (e) {
            T.log(label + ' stopped: ' + e.message, 'warn');
            if (RUN) RUN.failed.push({ file: '(source)', url: label, error: e.message });
          }
        };
        const plan = planFor(coverage());
        plan.forEach(p => T.log((p.skip ? 'skip    ' : 'collect ') + p.label + ' - ' + p.why));
        const skip = f => plan.some(p => p.label === f && p.skip);
        if (scope === 'all') {
          await step('core', async () => pushJobs(await coreJobs(), 'core', st, newTotals(30)));
          if (!skip('elections') || !skip('primaries')) await step('elections', async () => pushJobs(await electionsJobs(st), 'elections', st, newTotals(200)));
          await step('bills', async () => pushJobs(await billJobs(st), 'bills', st, newTotals(1200)));
          await step('players', async () => pushJobs(await peopleJobs(st), 'players', st, newTotals(1200)));
          if (!skip('states') || !skip('parties') || !skip('state-parties')) await step('states-parties', async () => pushJobs(await govJobs(), 'states-parties', st, newTotals(500)));
          if (!skip('corporations')) await step('corporations', async () => pushJobs(await corpJobs(), 'corporations', st, newTotals(3200)));
          await step('api', async () => apiSnapshots(st));
        }
      }
    } finally {
      await flushSitemap();
      await writeRunLog(totals);
      RUN = null;
    }
    T.setStatus('Done: pushed ' + totals.pushed + ', already had ' + totals.skipped + ', failed ' + totals.failed + '.', totals.failed > 0);
    return totals;
  }

  function cancel() {
    try { chrome.storage.local.set({ [CANCEL]: true }); } catch (e) {}
    T.setStatus('Cancel requested; stopping after the current page.');
  }
  async function reset() {
    sitemap = null;
    await new Promise(r => { try { chrome.storage.local.remove(KEY, r); } catch (e) { r(); } });
    T.setStatus('Crawl resume state cleared; the next run re-checks every file.');
  }

  window.PPTCollect = {
    all: () => runScope('all'), page: () => runScope('page'), core: () => runScope('core'),
    bills: () => runScope('bills'), corps: () => runScope('corps'), people: () => runScope('people'),
    gov: () => runScope('gov'), elections: () => runScope('elections'), api: () => runScope('api'),
    plan: () => runScope('plan'), cancel, reset,
    planFor, coverage
  };
})();

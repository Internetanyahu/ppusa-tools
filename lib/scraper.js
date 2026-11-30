/* Power Play Toolkit - scraper.
   Fetches the server HTML of a page (not the rendered DOM) and commits it to the
   references repo using the same txt naming the repo already uses. Bills and corp
   pages keep progress lists so finished/known work is skipped next run. */
(function () {
  'use strict';
  const T = window.PPT;
  const SM = window.PPTSitemap;

  async function pushPageSource(url, pathOverride) {
    const abs = new URL(url, location.href).href;
    const file = pathOverride || SM.fileName(abs);
    if (!file) throw new Error('Not a powerplayusa.net URL: ' + abs);
    const text = await T.fetchHtml(abs, true);
    const r = await PPTGit.putFile(file, text, 'Scrape ' + abs);
    T.log('Pushed ' + file + ' (' + text.length.toLocaleString() + ' bytes)');
    return { file, url: abs, bytes: text.length, sha: r.sha };
  }

  /* sitemap.json = the machine list of everything that has been scraped. */
  async function updateSitemap(entries) {
    let map = null;
    try {
      const cur = await PPTGit.getFile('sitemap.json');
      if (cur) map = JSON.parse(cur.text);
    } catch (e) { T.log('sitemap.json unreadable, recreating: ' + e.message, 'warn'); }
    map = map && typeof map === 'object' ? map : { host: SM.host, pages: {} };
    map.pages = map.pages || {};
    map.generatedAt = new Date().toISOString();
    for (const e of entries) {
      map.pages[e.file] = { url: e.url, bytes: e.bytes, scrapedAt: new Date().toISOString() };
    }
    await PPTGit.putJson('sitemap.json', map, 'Update sitemap (' + entries.length + ' page(s))');
    T.log('sitemap.json now lists ' + Object.keys(map.pages).length + ' pages.');
    return map;
  }

  async function page() {
    const e = await pushPageSource(location.href);
    await updateSitemap([e]);
    T.setStatus('Scraped ' + e.file + ' (' + e.bytes.toLocaleString() + ' bytes).');
    return e;
  }

  async function set(name) {
    const pages = SM.pagesFor(name);
    if (!pages.length) { T.setStatus('Nothing to scrape for set "' + name + '" on this page.', true); return; }
    const done = [];
    for (const p of pages) {
      try {
        done.push(await pushPageSource(p));
        await T.sleep(600);
      } catch (e) { T.log('Failed ' + p + ': ' + e.message, 'warn'); }
    }
    if (done.length) await updateSitemap(done);
    T.setStatus('Scraped ' + done.length + '/' + pages.length + ' pages from the ' + name + ' set.');
    return done;
  }

  /* ---------- bills ---------- */
  const BILL_STATE = 'ppt_bill_scrape';
  async function billIndex() {
    return new Promise(r => { try { chrome.storage.local.get(BILL_STATE, v => r((v && v[BILL_STATE]) || {})); } catch (e) { r({}); } });
  }
  function saveBillIndex(v) { return new Promise(r => { try { chrome.storage.local.set({ [BILL_STATE]: v }, r); } catch (e) { r(); } }); }

  function billFileName(chamber, row) {
    const id = row.id || (row.href && (/(\d+)\s*$/.exec(row.href) || [])[1]) || 'unknown';
    const slug = String(row.title || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    return 'bills/chamber-' + chamber + '/' + id + (slug ? '-' + slug : '') + '.txt';
  }

  async function bills() {
    const chamber = (/\/chambers\/(\d+)/.exec(location.pathname) || [])[1];
    if (!chamber) { T.setStatus('Scrape bills: open /chambers/1 or /chambers/2 first.', true); return; }
    const idx = await billIndex();
    const rows = await PPTBills.collectAllPages(40, (p, n, total) => T.log('Page ' + p + ': ' + n + ' rows (' + total + ')'));
    T.log('Bills listed: ' + rows.length);
    let scraped = 0, passed = 0, failed = 0;

    for (const row of rows) {
      const key = chamber + ':' + (row.id || row.href);
      if (idx[key] && (idx[key].status === 'scraped' || idx[key].status === 'finished')) { passed++; continue; }
      if (!row.href) continue;
      try {
        const abs = new URL(row.href, location.href).href;
        const text = await T.fetchHtml(abs, true);
        const file = billFileName(chamber, row);
        await PPTGit.putFile(file, text, 'Scrape bill ' + abs);
        const finished = /\b(passed|failed|signed|vetoed|dead|enacted)\b/i.test(text.replace(/<[^>]+>/g, ' '));
        idx[key] = { status: finished ? 'finished' : 'scraped', file, href: abs, ts: Date.now() };
        if (finished) passed++; else scraped++;
        T.setStatus('Bills: ' + (scraped + passed) + '/' + rows.length + ' done - ' + file);
        await T.sleep(700);
      } catch (e) {
        failed++;
        T.log('Bill ' + row.href + ': ' + e.message, 'warn');
      }
      if ((scraped + passed) % 5 === 0) await saveBillIndex(idx);
    }
    await saveBillIndex(idx);
    await PPTGit.putJson('bills/passover.json', {
      updatedAt: new Date().toISOString(),
      chamber,
      finished: Object.keys(idx).filter(k => idx[k].status === 'finished').length,
      scraped: Object.keys(idx).filter(k => idx[k].status === 'scraped').length,
      entries: idx
    }, 'Update bill passover list');
    T.setStatus('Scrape bills done: ' + scraped + ' new, ' + passed + ' already finished/known, ' + failed + ' failed.');
    return { scraped, passed, failed };
  }

  /* ---------- corporation ---------- */
  async function corp() {
    const id = (/\/corporations\/(\d+)/.exec(location.pathname) || [])[1];
    if (!id) { T.setStatus('Corp scrape: open a corporation page first.', true); return; }
    const subs = ['overview', 'settings', 'production', 'commodities', 'research', 'contracts', 'board', 'finance'];
    const done = [];
    for (const sub of subs) {
      const url = '/corporations/' + id + '/' + sub;
      try { done.push(await pushPageSource(url)); await T.sleep(700); }
      catch (e) { T.log('Corp ' + sub + ': ' + e.message, 'warn'); }
    }
    if (done.length) await updateSitemap(done);
    T.setStatus('Corp ' + id + ': scraped ' + done.length + '/' + subs.length + ' subpages.');
    return done;
  }

  window.PPTScrape = { page, set, bills, corp, pushPageSource, updateSitemap };
})();

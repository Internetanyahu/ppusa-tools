/* Power Play Toolkit - approvalmaxx.
   Walks every bill in the current chamber (both floor and committee tables, all
   pages), opens each bill, reads its approval effect, and votes Yes on bills that
   raise approval for the player's state. Finished bills go to a passover list so
   later runs skip them. */
(function () {
  'use strict';
  const T = window.PPT;
  const STATE_KEY = 'ppt_bill_state';

  async function billState() {
    return new Promise(r => {
      try { chrome.storage.local.get(STATE_KEY, v => r((v && v[STATE_KEY]) || {})); } catch (e) { r({}); }
    });
  }
  function saveBillState(all) {
    return new Promise(r => { try { chrome.storage.local.set({ [STATE_KEY]: all }, r); } catch (e) { r(); } });
  }

  const FINISHED = /\b(passed|failed|signed|vetoed|dead|tabled|withdrawn|enacted|rejected)\b/i;

  function hrefFromRow(tr) {
    const a = Array.from(tr.querySelectorAll('a[href]'))
      .find(x => /\/(bill|resolution|amendment)s?\/\d+|\/chambers\/\d+\/[^/]+\/\d+/.test(x.getAttribute('href') || ''));
    return a ? a.getAttribute('href') : null;
  }

  function rowsFromDom() {
    const out = [];
    for (const table of T.qsa('#floorBillsTable, #committeeBillsTable')) {
      const kind = table.id.indexOf('floor') === 0 ? 'floor' : 'committee';
      for (const tr of table.querySelectorAll('tbody tr')) {
        const cells = Array.from(tr.querySelectorAll('td')).map(td => T.clean(td.textContent));
        if (!cells.length) continue;
        const link = hrefFromRow(tr);
        out.push({
          href: link,
          id: (link && (/(\d+)\s*$/.exec(link) || [])[1]) || null,
          resolution: cells[0],
          title: cells[1] || cells[0],
          sponsor: cells[2],
          votes: cells[3],
          kind
        });
      }
    }
    return out;
  }

  async function collect() {
    const g = await T.readGlobals(['floorBillsData', 'committeeBillsData']);
    const out = [];
    for (const key of ['floorBillsData', 'committeeBillsData']) {
      const arr = Array.isArray(g[key]) ? g[key] : [];
      for (const item of arr) {
        out.push({
          href: item.url || item.link || (item.id != null ? '/chambers/' + (item.chamber_id || 1) + '/bills/' + item.id : null),
          id: item.id != null ? String(item.id) : null,
          resolution: item.resolution || item.bill_type || '',
          title: item.title || item.name || '',
          sponsor: item.sponsor || '',
          sponsorId: item.sponsor_id != null ? String(item.sponsor_id) : null,
          sponsorParty: item.sponsor_party_class || item.party || '',
          votes: item.votes || '',
          userVote: item.user_vote != null ? Number(item.user_vote) : null,
          kind: key.indexOf('floor') === 0 ? 'floor' : 'committee'
        });
      }
    }
    /* The chamber script may omit a url; borrow links from the rendered rows. */
    const dom = rowsFromDom();
    const byId = {}, byTitle = {};
    for (const r of dom) {
      if (r.id && r.href) byId[r.id] = r.href;
      if (r.title && r.href) byTitle[r.title.toLowerCase()] = r.href;
    }
    for (const r of out) {
      if (!r.href) r.href = (r.id && byId[r.id]) || byTitle[String(r.title || '').toLowerCase()] || null;
    }
    if (!out.length) out.push(...dom);
    const seen = new Set();
    return out.filter(r => {
      const k = r.id || r.href || r.title;
      if (!k || seen.has(k)) return false;
      seen.add(k); return true;
    });
  }

  /* Click through the table's own pager and collect each page. */
  async function collectAllPages(maxPages, onPage) {
    const all = [];
    const seen = new Set();
    for (let page = 1; page <= (maxPages || 25); page++) {
      await T.sleep(350);
      const rows = await collect();
      for (const r of rows) {
        const k = r.id || r.href || r.title;
        if (!seen.has(k)) { seen.add(k); all.push(r); }
      }
      if (onPage) onPage(page, rows.length, all.length);
      const btns = ['#floorBillsScrollRightBtn', '#committeeBillsScrollRightBtn']
        .map(sel => document.querySelector(sel)).filter(Boolean);
      let moved = false;
      for (const btn of btns) {
        if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') continue;
        btn.click(); moved = true;
      }
      if (!moved) break;
      await T.sleep(500);
    }
    return all;
  }

  function approvalFromText(text) {
    const t = String(text || '').replace(/\s+/g, ' ');
    const m = /approval[^.|]{0,60}?([+-]\s?\d+(?:\.\d+)?)\s*%?/i.exec(t)
      || /([+-]\s?\d+(?:\.\d+)?)\s*%?[^.|]{0,30}approval/i.exec(t);
    return m ? parseFloat(m[1].replace(/\s+/g, '')) : null;
  }

  function statusOf(body) {
    const m = /\bstatus\b\s*[:\-]?\s*([A-Za-z][A-Za-z /-]{2,40})/i.exec(body);
    if (m && FINISHED.test(m[1])) return m[1].trim();
    const m2 = /\b(passed|failed|signed into law|vetoed|dead|enacted|rejected)\b[^.]{0,30}(?:the )?(?:house|senate|congress|chamber)?/i.exec(body);
    return m2 && /passed|failed|signed|vetoed|dead|enacted|rejected/i.test(m2[0]) ? m2[0] : null;
  }

  async function inspectBill(href) {
    const { doc, html } = await T.fetchHtml(href);
    const body = T.clean(doc.body ? doc.body.textContent : '');
    const delta = approvalFromText(body);
    const status = statusOf(body);
    const finished = !!status && /passed|failed|signed|vetoed|dead|enacted|rejected/i.test(status);
    const voted = /you voted\s*(yea|yes|aye)/i.test(body) || /your vote[^.]{0,20}yea/i.test(body);
    const forms = Array.from(doc.querySelectorAll('form')).length;
    return { href, doc, html, delta, finished, status, voted, forms, snippet: (body.match(/.{0,90}approval.{0,60}/i) || [''])[0] };
  }

  /* Some vote forms are a single <select/input name="vote"> instead of Yea/Nay
     buttons. Set it to Yea (1) and post the form. */
  async function voteYes(doc, pageUrl) {
    for (const form of doc.querySelectorAll('form[method="post"], form:not([method])')) {
      const field = form.querySelector('select[name*="vote" i], input[name*="vote" i][type="hidden"], input[name*="vote" i][type="radio"]');
      if (!field) continue;
      const fd = new FormData();
      const set = (name, value) => fd.append(name, value);
      for (const el of form.querySelectorAll('input, select, textarea')) {
        if (!el.name || el.disabled) continue;
        if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked) set(el.name, el.value); continue; }
        if (el === field) continue;
        set(el.name, el.value || '');
      }
      let value = '1';
      if (field.tagName === 'SELECT') {
        const opt = Array.from(field.options).find(o => /yea|yes|aye/i.test(o.textContent + ' ' + o.value));
        if (!opt) continue;
        value = opt.value;
      } else if (field.type === 'radio') {
        const group = Array.from(form.querySelectorAll('input[name="' + field.name + '"]'))
          .find(i => /yea|yes|aye/i.test((i.value || '') + ' ' + (i.nextSibling ? i.nextSibling.textContent : '')));
        if (!group) continue;
        value = group.value;
      }
      set(field.name, value);
      if (!fd.has('_csrf')) set('_csrf', await T.refreshCsrf());
      const action = new URL(form.getAttribute('action') || pageUrl, pageUrl).href;
      const res = await fetch(action, {
        method: 'POST', body: fd, credentials: 'same-origin',
        headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: 'text/html,application/json' }
      });
      return { ok: res.ok, status: res.status, url: action, label: 'vote=' + value };
    }
    return null;
  }

  function yesMatcher() {
    return ({ label, action, html }) => {
      if (/cosponsor/i.test(label) || /endorse/i.test(label)) return false;
      if (/^(vote\s*)?(yea|yes|aye|for)\b/i.test(label)) return true;
      if (/vote/i.test(action) && /(yea|yes|aye)/i.test(html)) return true;
      return false;
    };
  }

  async function approvalMaxx(opts) {
    const s = await T.getSettings();
    const chamber = (/\/chambers\/(\d+)/.exec(location.pathname) || [])[1];
    if (!chamber) { T.setStatus('Approvalmaxx: open /chambers/1 or /chambers/2 first.', true); return; }
    const dry = !!(opts && opts.dryRun) || s.dryRunBills;
    const state = await billState();
    T.log('Collecting bills in chamber ' + chamber + '...');
    const rows = await collectAllPages(40, (p, n, total) => T.log('Page ' + p + ': ' + n + ' rows (' + total + ' unique)'));
    T.log('Bills found: ' + rows.length + (dry ? ' (dry run)' : ''));

    let voted = 0, skippedFinished = 0, noForm = 0, seen = 0;
    for (const row of rows) {
      const key = row.id || row.href;
      if (!key) continue;
      if (state[key] && (state[key].status === 'finished' || state[key].status === 'voted' || state[key].status === 'noform')) { skippedFinished++; continue; }
      if (!row.href) { T.log('No bill link for "' + row.title + '" - skipped.', 'warn'); continue; }
      seen++;
      let info;
      try { info = await inspectBill(row.href); } catch (e) { T.log('Bill ' + row.href + ': ' + e.message, 'warn'); continue; }
      if (info.finished) { state[key] = { status: 'finished', href: row.href, ts: Date.now() }; skippedFinished++; continue; }
      if (info.voted) { state[key] = { status: 'voted', href: row.href, ts: Date.now() }; skippedFinished++; continue; }
      if (info.delta == null || info.delta <= 0) {
        state[key] = { status: 'neutral', href: row.href, delta: info.delta, ts: Date.now() };
        continue;
      }
      T.log(row.title.slice(0, 70) + ' -> approval ' + info.delta + '%' + (info.snippet ? ' (' + info.snippet.slice(0, 80) + ')' : ''));
      if (dry) { state[key] = { status: 'would-vote', delta: info.delta, href: row.href, ts: Date.now() }; continue; }
      const res = await T.submitMatching(info.doc, info.href, yesMatcher()) || await voteYes(info.doc, info.href);
      if (!res) { noForm++; state[key] = { status: 'noform', href: row.href, delta: info.delta, ts: Date.now() }; T.log('No Yes control found on ' + info.href, 'warn'); continue; }
      voted++;
      state[key] = { status: 'voted', delta: info.delta, href: row.href, ts: Date.now() };
      T.setStatus('Voted Yes: ' + row.title.slice(0, 60) + ' (approval +' + info.delta + '%)');
      await saveBillState(state);
      await T.sleep(s.delayMs || 1200);
    }
    await saveBillState(state);
    T.setStatus('Approvalmaxx done: ' + voted + ' yes vote(s), ' + seen + ' inspected, ' + skippedFinished + ' skipped (finished/already voted), ' + noForm + ' without a vote control.');
    return { voted, skippedFinished, noForm, seen };
  }

  window.PPTBills = { collect, collectAllPages, inspectBill, approvalMaxx, approvalFromText, billState };
})();

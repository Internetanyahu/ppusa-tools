/* Power Play Toolkit - player archive.
   From the PPUSA Research Dashboard's player scraper: walks /users/{id} from 1001
   until the first 404, merges each /wiki/politician/{id} record, and commits the
   directory, 20-profile batches and a final index to data/players/. CSRF tokens are
   stripped from the stored HTML. */
(function () {
  'use strict';
  if (window.PPTPlayers) return;
  const T = window.PPT;
  const CANCEL = 'ppt_cancel';
  const BATCH = 20;

  async function checkCancel() {
    const v = await new Promise(r => { try { chrome.storage.local.get(CANCEL, x => r(!!(x && x[CANCEL]))); } catch (e) { r(false); } });
    if (v) throw new Error('Cancelled.');
  }
  const safeHtml = html => String(html || '')
    .replace(/<meta\b(?=[^>]*\bname=["']csrf-token["'])[^>]*>/gi, '')
    .replace(/<input\b(?=[^>]*\bname=["']_token["'])[^>]*>/gi, '');

  function rowsFrom(doc) {
    return Array.from(doc.querySelectorAll('tr')).map(row => ({
      label: T.clean((row.querySelector('th') || row.querySelector('td:first-child') || {}).textContent),
      value: T.clean((row.querySelector('td:last-child') || {}).textContent)
    })).filter(row => row.label && row.value && row.label !== row.value);
  }
  function statCardsFrom(doc) {
    const out = {};
    for (const node of doc.querySelectorAll('.ppusa-banner-stat,.stat-card,.profile-stat,[class*=stat-item],[class*=metric-card]')) {
      const label = T.clean((node.querySelector('label,.label,.stat-label,.ppusa-banner-stat-label,small') || {}).textContent || node.getAttribute('aria-label'));
      const value = T.clean((node.querySelector('.value,.stat-value,.ppusa-banner-stat-value,strong,b,[class*=value]') || {}).textContent);
      if (label && value) out[label] = value;
    }
    return out;
  }
  function tablesFrom(doc) {
    return Array.from(doc.querySelectorAll('table')).map((table, index) => ({
      index,
      headers: Array.from(table.querySelectorAll('thead th, tr:first-child th')).map(x => T.clean(x.textContent)).filter(Boolean),
      rows: Array.from(table.querySelectorAll('tbody tr')).map(row => Array.from(row.querySelectorAll('th,td')).map(cell => T.clean(cell.textContent)))
    }));
  }
  function labeledMetrics(rows, text) {
    const find = patterns => {
      const row = rows.find(x => patterns.some(p => p.test(x.label)));
      return row ? { label: row.label, value: row.value, source: 'labeled page field' } : null;
    };
    const fromText = (label, pattern) => {
      const m = T.clean(text).match(pattern);
      return m && m[1] ? { label, value: T.clean(m[1]), source: 'page text' } : null;
    };
    return {
      approvalRating: find([/approval\s*rating/i]) || fromText('Approval rating', /approval rating(?: stands at| is|:)?\s*([\d.]+\s*%)/i),
      nameRecognition: find([/name\s*recognition/i, /recognition\s*rating/i]) || fromText('Name recognition', /name recognition(?: rating)?(?: stands at| is|:)?\s*([^|;\n]{1,40})/i),
      campaignOrganization: find([/campaign\s*(organization|org|hq)/i, /campaign\s*team/i, /^organization$/i, /^campaign$/i]) || fromText('Campaign organization', /(?:campaign )?(?:organization|org|hq|team)(?: rating| strength)?(?: stands at| is|:)?\s*([^|;\n]{1,60})/i),
      campaignFunds: find([/campaign\s*funds/i, /campaign\s*budget/i])
    };
  }
  function publicRecordFromRows(rows) {
    const find = patterns => {
      const row = rows.find(x => patterns.some(p => p.test(x.label)));
      return row ? { label: row.label, value: row.value, source: 'profile field' } : null;
    };
    const wealth = find([/net\s*worth/i, /personal\s*wealth/i, /^wealth$/i, /^assets$/i]);
    const currentOffice = find([/current\s*office/i, /current\s*position/i, /office\s*currently\s*held/i, /serving\s*as/i]);
    const incumbentEvidence = find([/^incumbent$/i, /incumbency/i, /currently\s*holds\s*office/i]);
    const previousElectedOffice = find([/previous\s*elected\s*office/i, /prior\s*elected\s*office/i, /former\s*elected\s*office/i, /previous\s*office/i, /prior\s*office/i, /offices\s*held/i, /previously\s*held/i]);
    const explicit = T.clean((incumbentEvidence && incumbentEvidence.value) || '').toLowerCase();
    const incumbent = /^(yes|true|1|incumbent|currently serving|in office)$/i.test(explicit) ? true
      : /^(no|false|0|not incumbent|former)$/i.test(explicit) ? false
      : currentOffice ? true : null;
    return {
      wealth, currentOffice, incumbent, incumbentEvidence, previousElectedOffice,
      hasPreviousElectedOffice: previousElectedOffice ? !/^(none|no|never|n\/?a|unknown)$/i.test(previousElectedOffice.value.trim()) : null
    };
  }

  function directoryRecord(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const scripts = Array.from(doc.querySelectorAll('script')).map(s => s.textContent || '').join('\n');
    const m = scripts.match(/(?:window\.)?politiciansData\s*=\s*(\[[\s\S]*?\]);/);
    let data = [];
    if (m) { try { data = JSON.parse(m[1]); } catch (e) { data = []; } }
    return {
      title: T.clean(doc.title),
      description: (doc.querySelector('meta[name="description"]') || {}).content || '',
      headings: Array.from(doc.querySelectorAll('h1,h2,h3')).map(n => T.clean(n.textContent)).filter(Boolean),
      politiciansData: data,
      links: Array.from(doc.querySelectorAll('a[href*="/users/"]')).map(a => ({
        name: T.clean(a.textContent), url: new URL(a.getAttribute('href'), location.origin).href
      })).filter(x => /\/users\/\d+\/?$/.test(new URL(x.url).pathname)),
      text: T.clean(doc.body ? doc.body.innerText : ''),
      html: safeHtml(html)
    };
  }

  function profileRecord(id, html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const meta = sel => (doc.querySelector(sel) || {}).content || '';
    const rows = rowsFrom(doc);
    const stats = statCardsFrom(doc);
    const text = T.clean(doc.body ? doc.body.innerText : '');
    return {
      id: Number(id),
      url: location.origin + '/users/' + id,
      capturedAt: new Date().toISOString(),
      title: T.clean(doc.title),
      description: meta('meta[name="description"]'),
      image: meta('meta[property="og:image"]'),
      headings: Array.from(doc.querySelectorAll('h1,h2,h3,h4')).map(n => T.clean(n.textContent)).filter(Boolean),
      text,
      links: Array.from(doc.querySelectorAll('a[href]')).map(a => ({
        text: T.clean(a.textContent), url: new URL(a.getAttribute('href'), location.origin).href
      })).filter(x => x.text || x.url),
      tables: tablesFrom(doc),
      rows,
      statCards: stats,
      metrics: labeledMetrics(rows.concat(Object.entries(stats).map(([label, value]) => ({ label, value }))), text),
      publicRecord: publicRecordFromRows(rows),
      party: (rows.find(r => /^party$/i.test(r.label)) || {}).value || (text.match(/\bParty\s*:\s*([^\n|]+)/i) || [])[1] || null,
      html: safeHtml(html)
    };
  }

  function wikiRecord(id, html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const rows = rowsFrom(doc);
    const stats = statCardsFrom(doc);
    const infobox = doc.querySelector('.infobox');
    const infoboxRows = infobox ? rowsFrom(infobox) : [];
    const positions = Array.from(doc.querySelectorAll('.wiki-stance-table tr')).map(row => ({
      label: T.clean((row.querySelector('th') || {}).textContent),
      value: T.clean((row.querySelector('td') || {}).textContent)
    })).filter(row => row.label && row.value);
    const stateId = Array.from((infobox || doc).querySelectorAll('a[href*="/wiki/state/"]'))
      .map(a => (new URL(a.getAttribute('href'), location.origin).pathname.match(/\/wiki\/state\/(\d+)/) || [])[1])
      .find(Boolean) || null;
    return {
      politicianId: Number(id),
      url: location.origin + '/wiki/politician/' + id,
      title: T.clean((doc.querySelector('.wiki-article-title') || {}).textContent || doc.title),
      stateId,
      infobox: infoboxRows,
      demographics: Object.fromEntries(infoboxRows.filter(r => /^(age|gender|race|religion|education)$/i.test(r.label)).map(r => [r.label, r.value])),
      politicalPositions: positions,
      statCards: stats,
      metrics: labeledMetrics(rows.concat(Object.entries(stats).map(([label, value]) => ({ label, value }))), T.clean(doc.body ? doc.body.innerText : '')),
      publicRecord: publicRecordFromRows(infoboxRows)
    };
  }

  async function scrape() {
    const startedAt = new Date().toISOString();
    try { chrome.storage.local.set({ [CANCEL]: false }); } catch (e) {}
    if (location.pathname.replace(/\/$/, '') !== '/national/politicians') {
      throw new Error('Open /national/politicians to start the player archive.');
    }
    let profileCount = 0, batchNumber = 1, lastId = 1000, stoppedAt404 = false;
    let batch = [];
    const batches = [];
    const players = [];
    try {
      await checkCancel();
      const res = await fetch(location.origin + '/national/politicians', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('Politicians directory returned HTTP ' + res.status + '.');
      const directory = directoryRecord(await res.text());
      await PPTGit.putJson('data/players/politicians-directory.json', Object.assign({ schemaVersion: 1, capturedAt: startedAt, url: location.origin + '/national/politicians' }, directory), 'Player directory');

      for (let id = 1001; id <= 20000; id++) {
        await checkCancel();
        const r = await fetch(location.origin + '/users/' + id, { credentials: 'same-origin', cache: 'no-store', redirect: 'follow' });
        if (r.status === 404) { stoppedAt404 = true; lastId = id; break; }
        if (!r.ok) throw new Error('Profile ' + id + ' returned HTTP ' + r.status + '; archive paused without treating it as the end.');
        const finalPath = new URL(r.url).pathname;
        if (!new RegExp('^/users/' + id + '/?$').test(finalPath)) throw new Error('Profile ' + id + ' redirected to ' + finalPath + '; stopped to avoid saving a login or error page.');
        const profile = profileRecord(id, await r.text());
        try {
          const w = await fetch(location.origin + '/wiki/politician/' + id, { credentials: 'same-origin', cache: 'no-store', redirect: 'follow' });
          if (w.ok && new URL(w.url).pathname.replace(/\/$/, '') === '/wiki/politician/' + id) {
            profile.wiki = wikiRecord(id, await w.text());
            profile.stateId = profile.wiki.stateId;
            profile.politicalPositions = profile.wiki.politicalPositions;
            profile.demographics = profile.wiki.demographics;
            profile.name = profile.wiki.title || profile.title;
            profile.publicRecord = profile.wiki.publicRecord;
            profile.metrics = {
              approvalRating: profile.metrics.approvalRating || profile.wiki.metrics.approvalRating,
              nameRecognition: profile.metrics.nameRecognition || profile.wiki.metrics.nameRecognition,
              campaignOrganization: profile.metrics.campaignOrganization || profile.wiki.metrics.campaignOrganization,
              campaignFunds: profile.metrics.campaignFunds || profile.wiki.metrics.campaignFunds
            };
          }
        } catch (e) { profile.wikiCaptureError = e.message; }
        if (!profile.title || /log in|sign in/i.test(profile.title)) throw new Error('Profile ' + id + ' appears to be a login page; archive stopped.');
        batch.push(profile);
        players.push({
          id: profile.id, title: profile.title, description: profile.description,
          image: profile.image, url: profile.url, capturedAt: profile.capturedAt, batch: batchNumber
        });
        profileCount++;
        lastId = id;
        if (batch.length >= BATCH) {
          const path = 'data/players/profile-batches/batch-' + String(batchNumber).padStart(4, '0') + '.json';
          await PPTGit.putJson(path, { schemaVersion: 1, batch: batchNumber, firstId: batch[0].id, lastId: batch[batch.length - 1].id, profiles: batch }, 'Player batch ' + batchNumber);
          batches.push({ path, count: batch.length, firstId: batch[0].id, lastId: batch[batch.length - 1].id });
          batch = [];
          batchNumber++;
        }
        T.setStatus('Players: id ' + id + ', ' + profileCount + ' profiles, ' + batches.length + ' batch(es) saved.');
        await T.sleep(100);
      }

      await checkCancel();
      if (batch.length) {
        const path = 'data/players/profile-batches/batch-' + String(batchNumber).padStart(4, '0') + '.json';
        await PPTGit.putJson(path, { schemaVersion: 1, batch: batchNumber, firstId: batch[0].id, lastId: batch[batch.length - 1].id, profiles: batch }, 'Player batch ' + batchNumber);
        batches.push({ path, count: batch.length, firstId: batch[0].id, lastId: batch[batch.length - 1].id });
      }
      const index = {
        schemaVersion: 1,
        dataset: 'PPUSA sequential player profile archive',
        startedAt,
        completedAt: new Date().toISOString(),
        directoryPath: 'data/players/politicians-directory.json',
        startId: 1001,
        lastProfileId: profileCount ? players[players.length - 1].id : null,
        first404Id: stoppedAt404 ? lastId : null,
        stoppedAt404,
        profileCount,
        batchCount: batches.length,
        batches,
        players
      };
      await PPTGit.putJson('data/players/index.json', index, 'Player archive index');
      T.setStatus('Player archive done: ' + profileCount + ' profiles, first 404 at ' + (index.first404Id || 'none') + '.');
      return { profileCount, first404Id: index.first404Id, indexPath: 'data/players/index.json' };
    } catch (e) {
      T.log('Player archive stopped at id ' + lastId + ' after ' + profileCount + ' profiles: ' + e.message, 'error');
      throw e;
    }
  }

  window.PPTPlayers = {
    run: scrape,
    cancel: () => { try { chrome.storage.local.set({ [CANCEL]: true }); } catch (e) {} T.setStatus('Cancel requested.'); }
  };
})();

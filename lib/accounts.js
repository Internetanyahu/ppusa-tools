/* Power Play Toolkit - linked account scan.
   From the PPUSA Research Dashboard: reads a /wiki/account/{id} page, follows every
   linked /wiki/politician/{id}, captures each character's wiki and live profile, then
   the state pages those characters belong to, and writes a comparison dataset. */
(function () {
  'use strict';
  if (window.PPTAccounts) return;
  const T = window.PPT;
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

  const safeHtml = html => String(html || '')
    .replace(/<meta\b(?=[^>]*\bname=["']csrf-token["'])[^>]*>/gi, '')
    .replace(/<input\b(?=[^>]*\bname=["']_token["'])[^>]*>/gi, '');

  function rowsFrom(doc) {
    const rows = [];
    for (const row of doc.querySelectorAll('tr')) {
      const label = T.clean((row.querySelector('th') || row.querySelector('td:first-child') || {}).textContent);
      const value = T.clean((row.querySelector('td:last-child') || {}).textContent);
      if (label && value && label !== value) rows.push({ label, value });
    }
    for (const item of doc.querySelectorAll('dl')) {
      for (const term of item.querySelectorAll('dt')) {
        const value = term.nextElementSibling;
        if (value && value.tagName === 'DD') rows.push({ label: T.clean(term.textContent), value: T.clean(value.textContent) });
      }
    }
    return rows;
  }
  function tablesFrom(doc) {
    return Array.from(doc.querySelectorAll('table')).map((table, index) => ({
      index,
      heading: T.clean((table.closest('section') || {}).querySelector ? ((table.closest('section').querySelector('h2,h3') || {}).textContent || '') : ''),
      classes: table.className || '',
      headers: Array.from(table.querySelectorAll('thead th')).map(x => T.clean(x.textContent)),
      rows: Array.from(table.querySelectorAll('tbody tr')).map(row => Array.from(row.querySelectorAll('th,td')).map(cell => T.clean(cell.textContent)))
    }));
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
  function metricsFrom(rows, text) {
    const find = patterns => {
      const row = rows.find(x => patterns.some(p => p.test(x.label)));
      return row ? { label: row.label, value: row.value, source: 'labeled field or profile stat card' } : null;
    };
    const fromText = (label, pattern) => {
      const m = T.clean(text).match(pattern);
      return m && m[1] ? { label, value: T.clean(m[1]), source: 'page text' } : null;
    };
    return {
      approvalRating: find([/approval\s*rating/i]) || fromText('Approval rating', /approval rating(?: stands at| is|:)?\s*([\d.]+\s*%)/i),
      nameRecognition: find([/name\s*recognition/i, /recognition\s*rating/i]) || fromText('Name recognition', /name recognition(?: rating)?(?: stands at| is|:)?\s*([^|;]{1,60})/i),
      campaignOrganization: find([/campaign\s*(organization|org|hq)/i, /campaign\s*team/i, /^organization$/i, /^campaign$/i]) || fromText('Campaign organization', /(?:campaign )?(?:organization|org|hq|team)(?: rating| strength)?(?: stands at| is|:)?\s*([^|;]{1,60})/i),
      campaignFunds: find([/campaign\s*funds/i, /campaign\s*budget/i])
    };
  }
  const positionWord = value => {
    const m = T.clean(value).match(/[\p{L}][\p{L}'’-]*/u);
    return m ? m[0].toLocaleLowerCase() : '';
  };

  function wikiRecord(id, html, url) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const text = T.clean(doc.body ? doc.body.innerText : '');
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
    const accountId = Array.from(doc.querySelectorAll('a[href*="/wiki/account/"]'))
      .map(a => (new URL(a.getAttribute('href'), location.origin).pathname.match(/\/wiki\/account\/(\d+)/) || [])[1])
      .find(Boolean) || null;
    return {
      type: 'politician-wiki', politicianId: Number(id), url,
      capturedAt: new Date().toISOString(),
      title: T.clean((doc.querySelector('.wiki-article-title') || {}).textContent || doc.title),
      description: (doc.querySelector('meta[name="description"]') || {}).content || '',
      image: (doc.querySelector('meta[property="og:image"]') || {}).content || '',
      stateId, accountId,
      infobox: infoboxRows,
      politicalPositions: positions,
      electoralHistory: tablesFrom(doc).filter(t => /wiki-results/.test(t.classes)),
      tables: tablesFrom(doc),
      statCards: stats,
      metrics: metricsFrom(rows.concat(Object.entries(stats).map(([label, value]) => ({ label, value }))), text),
      text,
      html: safeHtml(html)
    };
  }

  function profileRecord(id, html, url) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const text = T.clean(doc.body ? doc.body.innerText : '');
    const rows = rowsFrom(doc);
    const stats = statCardsFrom(doc);
    return {
      type: 'user-profile', politicianId: Number(id), url,
      capturedAt: new Date().toISOString(),
      title: T.clean(doc.title),
      description: (doc.querySelector('meta[name="description"]') || {}).content || '',
      image: (doc.querySelector('meta[property="og:image"]') || {}).content || '',
      headings: Array.from(doc.querySelectorAll('h1,h2,h3,h4')).map(x => T.clean(x.textContent)).filter(Boolean),
      rows, stats,
      metrics: metricsFrom(rows.concat(Object.entries(stats).map(([label, value]) => ({ label, value }))), text),
      tables: tablesFrom(doc),
      text,
      html: safeHtml(html)
    };
  }

  function accountRecord(html, url) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const main = doc.querySelector('main') || doc.querySelector('article') || doc.body;
    const links = Array.from(main.querySelectorAll('a[href*="/wiki/politician/"]')).map(a => {
      const path = new URL(a.getAttribute('href'), location.origin).pathname;
      return { id: (path.match(/\/wiki\/politician\/(\d+)/) || [])[1] || null, name: T.clean(a.textContent), href: path };
    }).filter(x => x.id);
    const unique = Array.from(new Map(links.map(x => [x.id, x])).values());
    return {
      type: 'account-wiki', url, capturedAt: new Date().toISOString(),
      title: T.clean(doc.title),
      accountId: (new URL(url).pathname.match(/\/wiki\/account\/(\d+)/) || [])[1] || null,
      characterLinks: unique,
      text: T.clean(main.innerText),
      html: safeHtml(main.innerHTML)
    };
  }

  async function fetchHtml(url) {
    const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status + ' at ' + url);
    const finalUrl = new URL(res.url);
    if (finalUrl.origin !== location.origin) throw new Error('Unexpected cross-origin redirect at ' + url);
    return res.text();
  }

  async function scan() {
    const url = location.origin + location.pathname;
    const accountId = location.pathname.match(/^\/wiki\/account\/(\d+)\/?$/);
    if (!accountId) throw new Error('Open an account wiki page (powerplayusa.net/wiki/account/<id>) first.');
    const startedAt = new Date().toISOString();
    T.setStatus('Account scan: reading account wiki ' + accountId[1] + '...');
    const account = accountRecord(await fetchHtml(url), url);
    if (!account.characterLinks.length) throw new Error('No /wiki/politician/{id} links were found on this account page.');
    T.log('Found ' + account.characterLinks.length + ' linked character(s): ' + account.characterLinks.map(x => x.id + ' ' + x.name).join(', '));

    const characters = [];
    const stateIds = new Set();
    for (const character of account.characterLinks) {
      const id = character.id;
      const wikiUrl = location.origin + '/wiki/politician/' + id;
      const wiki = wikiRecord(id, await fetchHtml(wikiUrl), wikiUrl);
      if (wiki.stateId) stateIds.add(wiki.stateId);
      await T.sleep(120);
      const profileUrl = location.origin + '/users/' + id;
      const profile = profileRecord(id, await fetchHtml(profileUrl), profileUrl);
      characters.push({
        politicianId: Number(id),
        name: character.name || wiki.title,
        wiki, profile,
        metrics: {
          approvalRating: wiki.metrics.approvalRating || profile.metrics.approvalRating,
          nameRecognition: profile.metrics.nameRecognition || wiki.metrics.nameRecognition,
          campaignOrganization: profile.metrics.campaignOrganization || wiki.metrics.campaignOrganization,
          campaignFunds: profile.metrics.campaignFunds || wiki.metrics.campaignFunds
        }
      });
      T.setStatus('Account scan: ' + characters.length + '/' + account.characterLinks.length + ' characters.');
      await T.sleep(180);
    }

    const stateBaselines = [];
    for (const stateId of stateIds) {
      for (const route of ['/wiki/state/' + stateId, '/states/' + stateId, '/states/' + stateId + '/elections', '/states/' + stateId + '/metrics']) {
        const stateUrl = location.origin + route;
        try {
          const html = await fetchHtml(stateUrl);
          const doc = new DOMParser().parseFromString(html, 'text/html');
          stateBaselines.push({
            stateId, url: stateUrl, capturedAt: new Date().toISOString(),
            title: T.clean(doc.title), rows: rowsFrom(doc), tables: tablesFrom(doc),
            politicalPositions: Array.from(doc.querySelectorAll('.wiki-stance-table tr')).map(row => ({
              label: T.clean((row.querySelector('th') || {}).textContent),
              value: T.clean((row.querySelector('td') || {}).textContent)
            })).filter(row => row.label && row.value),
            text: T.clean(doc.body ? doc.body.innerText : ''),
            html: safeHtml(html)
          });
        } catch (e) {
          stateBaselines.push({ stateId, url: stateUrl, unavailable: e.message });
          T.log('State page unavailable: ' + stateUrl + ' - ' + e.message, 'warn');
        }
        await T.sleep(120);
      }
    }

    const result = {
      schemaVersion: 1,
      dataset: 'PPUSA linked character account and election profile scan',
      accountId: Number(accountId[1]),
      sourceUrl: url,
      startedAt,
      completedAt: new Date().toISOString(),
      characterCount: characters.length,
      account, characters, stateBaselines,
      comparison: {
        method: 'Preserves all observed political-position labels and values; records state election/metrics tables separately for side-by-side comparison.',
        candidateProfiles: characters.map(c => ({
          politicianId: c.politicianId, name: c.name, stateId: c.wiki.stateId,
          demographics: Object.fromEntries(c.wiki.infobox.filter(r => /^(age|gender|race|religion)$/i.test(r.label)).map(r => [r.label, r.value])),
          politicalPositions: c.wiki.politicalPositions,
          approvalRating: c.metrics.approvalRating,
          nameRecognition: c.metrics.nameRecognition,
          campaignOrganization: c.metrics.campaignOrganization,
          campaignFunds: c.metrics.campaignFunds
        })),
        ideologyComparison: characters.map(c => {
          const stateWiki = stateBaselines.find(s => String(s.stateId) === String(c.wiki.stateId) && s.url.includes('/wiki/state/'));
          const statePositions = new Map(((stateWiki && stateWiki.politicalPositions) || []).map(r => [r.label.toLowerCase(), r.value]));
          return {
            politicianId: c.politicianId, stateId: c.wiki.stateId,
            positions: c.wiki.politicalPositions.map(row => ({
              label: row.label,
              characterPosition: row.value,
              statePosition: statePositions.get(row.label.toLowerCase()) || null,
              comparisonAvailable: statePositions.has(row.label.toLowerCase()),
              aligned: statePositions.has(row.label.toLowerCase()) && positionWord(row.value) === positionWord(statePositions.get(row.label.toLowerCase())),
              characterWord: positionWord(row.value),
              stateWord: positionWord(statePositions.get(row.label.toLowerCase()))
            }))
          };
        }),
        stateDemographicBenchmarks: stateBaselines.filter(s => !s.unavailable).map(s => ({
          stateId: s.stateId, url: s.url,
          fields: (s.rows || []).filter(r => /population|age|gender|race|religion|education|income|urban|rural|voter|registered|turnout/i.test(r.label)),
          politicalPositions: s.politicalPositions || [],
          tables: (s.tables || []).filter(t => /demograph|population|voter|election|income|age/i.test(t.heading + ' ' + t.classes))
        })),
        demographicBenchmarks: 'State demographic rows and tables are retained as sourced data. No demographic targeting recommendations or unsupported election-probability score are inferred.',
        unavailableMetrics: characters.map(c => ({
          politicianId: c.politicianId,
          nameRecognition: !c.metrics.nameRecognition,
          campaignOrganization: !c.metrics.campaignOrganization,
          approvalRating: !c.metrics.approvalRating
        }))
      }
    };

    for (const person of result.comparison.candidateProfiles) {
      T.log(person.name + ' (State ' + (person.stateId || 'unknown') + '): ' +
        'approval ' + ((person.approvalRating || {}).value || 'not published') +
        '; recognition ' + ((person.nameRecognition || {}).value || 'not published') +
        '; organization ' + ((person.campaignOrganization || {}).value || 'not published') +
        '; funds ' + ((person.campaignFunds || {}).value || 'not published') + '.');
      const cmp = result.comparison.ideologyComparison.find(x => x.politicianId === person.politicianId);
      for (const position of (cmp && cmp.positions) || []) {
        if (!position.comparisonAvailable) T.log('  ' + position.label + ': character ' + position.characterPosition + ' / state benchmark not published.');
        else T.log('  ' + position.label + ': character ' + position.characterPosition + ' / state ' + position.statePosition + ' - ' + (position.aligned ? 'aligned' : 'different') + '.');
      }
    }
    let changes = 0;
    for (const person of result.comparison.candidateProfiles) {
      const cmp = result.comparison.ideologyComparison.find(x => x.politicianId === person.politicianId);
      for (const position of (cmp && cmp.positions) || []) {
        if (position.comparisonAvailable && !position.aligned) {
          changes++;
          T.log('Change to make: ' + person.name + ' - ' + position.label + ': ' + position.characterPosition + ' to ' + position.statePosition + '.', 'warn');
        }
      }
    }
    T.log(changes ? changes + ' position change(s) identified (same position word counts as aligned).' : 'No published state-position mismatches were found.');

    const file = 'data/accounts/' + accountId[1] + '-' + stamp() + '.json';
    await PPTGit.putJson(file, result, 'Account scan ' + accountId[1]);
    await PPTGit.putJson('data/accounts/' + accountId[1] + '-latest.json', result, 'Account scan ' + accountId[1] + ' (latest)');
    T.setStatus('Saved ' + characters.length + ' linked character(s) to ' + file + '.');
    return { file, characters: characters.length };
  }

  window.PPTAccounts = { scan };
})();

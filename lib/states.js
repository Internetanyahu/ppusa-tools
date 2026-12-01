/* Power Play Toolkit - state and open-election scans.
   From the PPUSA Research Dashboard's state scraper: every /states/{id} page (overview
   rows, banner stats, moving data) and every open election card, then the selected
   party's primary and general rosters with candidate wiki/profile records. */
(function () {
  'use strict';
  if (window.PPTStates) return;
  const T = window.PPT;

  const CANCEL = 'ppt_cancel';
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

  async function checkCancel() {
    const v = await new Promise(r => { try { chrome.storage.local.get(CANCEL, x => r(!!(x && x[CANCEL]))); } catch (e) { r(false); } });
    if (v) throw new Error('Cancelled.');
  }

  async function fetchPage(url) {
    let res;
    try {
      res = await fetch(new URL(url, location.href).href, { credentials: 'include', cache: 'no-store', redirect: 'follow' });
    } catch (e) {
      throw new Error('Network/CORS failure fetching ' + url + ': ' + (e && e.message ? e.message : e));
    }
    if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
    const text = await res.text();
    if (!text.trim()) throw new Error('Empty response for ' + url);
    if (/cloudflare|verify you are human|checking your browser/i.test(text.slice(0, 5000)) && !/\/states\/\d+/.test(text)) {
      throw new Error('Anti-bot/interstitial HTML returned for ' + url + ' (HTTP ' + res.status + ').');
    }
    return text;
  }

  const parsePage = html => new DOMParser().parseFromString(html, 'text/html');
  const pageText = doc => T.clean(doc.body && doc.body.innerText ? doc.body.innerText : '').slice(0, 45000);

  function labeledRows(doc) {
    return Array.from(doc.querySelectorAll('tr')).map(row => {
      const label = T.clean((row.querySelector('th') || row.querySelector('td:first-child') || {}).innerText);
      const value = T.clean((row.querySelector('td:last-child') || {}).innerText);
      return label && value && label !== value ? { label, value } : null;
    }).filter(Boolean);
  }

  function bannerStats(doc) {
    const out = {};
    for (const item of doc.querySelectorAll('.ppusa-banner-stat')) {
      const label = T.clean((item.querySelector('.ppusa-banner-stat-label') || {}).innerText);
      const value = T.clean((item.querySelector('.ppusa-banner-stat-value') || {}).innerText);
      if (label && value) out[label] = value;
    }
    return out;
  }

  function moveData(html) {
    const m = html.match(/window\.PPUSA_STATE_MOVE\s*=\s*(\{[\s\S]*?\});/);
    if (!m) return null;
    try {
      const d = JSON.parse(m[1]);
      return {
        regions: d.regions || [], counties: d.counties || [],
        playerCap: d.playerCap == null ? null : d.playerCap,
        isTickOne: d.isTickOne == null ? null : d.isTickOne,
        moneyCoef: d.moneyCoef == null ? null : d.moneyCoef,
        finalPriceFormulaExposed: false,
        note: 'Region/county inputs and money coefficient captured; final move price formula was not exposed in page markup.'
      };
    } catch (e) { return { parseError: true }; }
  }

  function pageRecord(route, html, scanType) {
    const doc = parsePage(html);
    const cards = scanType !== 'elections' ? [] : Array.from(doc.querySelectorAll('[data-election-card-id]')).map(card => {
      const candidateLinks = Array.from(card.querySelectorAll('a[href]')).map(a => {
        const href = new URL(a.getAttribute('href'), location.origin).href;
        return { name: T.clean(a.innerText || a.getAttribute('aria-label') || a.title), href, path: new URL(href).pathname };
      });
      const partyEntries = Array.from(card.querySelectorAll('a[href*="/primaries/"]')).map(a => {
        const href = new URL(a.getAttribute('href'), location.origin).href;
        const holder = a.closest('li,tr') || a.parentElement;
        const context = T.clean((holder && holder.innerText) || (a.parentElement && a.parentElement.innerText) || a.innerText);
        const count = context.match(/(?:^|\D)(\d+)(?:\D|$)/);
        return { party: T.clean(a.innerText).replace(/\s*\(.*$/, ''), href, path: new URL(href).pathname, candidateCount: count ? Number(count[1]) : null, context };
      });
      const known = ['Democratic Socialists of America', 'America First Party', 'Democratic Party', 'Republican Party', 'Constitution Party', 'Green Party', 'Independent'];
      for (const row of card.querySelectorAll('li,tr')) {
        const context = T.clean(row.innerText);
        const party = known.find(name => context.toLowerCase().includes(name.toLowerCase()));
        if (!party || partyEntries.some(x => x.party.toLowerCase() === party.toLowerCase())) continue;
        const count = context.match(/(?:^|\D)(\d+)(?:\D|$)/);
        const anchor = row.querySelector('a[href*="/primaries/"]');
        partyEntries.push({
          party,
          href: anchor ? new URL(anchor.getAttribute('href'), location.origin).href : null,
          path: anchor ? new URL(anchor.getAttribute('href'), location.origin).pathname : null,
          candidateCount: count ? Number(count[1]) : null,
          context
        });
      }
      const historicalElections = Array.from(card.querySelectorAll('tr')).map(row => {
        const text = T.clean(row.innerText);
        const status = (text.match(/\b(Ended|Primary)\b/i) || [])[1] || null;
        const anchor = row.querySelector('a[href]');
        return status && anchor ? {
          text, status: status.toLowerCase(),
          href: new URL(anchor.getAttribute('href'), location.origin).href,
          path: new URL(anchor.getAttribute('href'), location.origin).pathname
        } : null;
      }).filter(Boolean);
      const profiles = candidateLinks.filter(l => /^\/(?:users|wiki\/politician)\/\d+\/?$/.test(l.path));
      const candidateIds = Array.from(new Set(profiles.map(l => (l.path.match(/\/(\d+)\/?$/) || [])[1]).filter(Boolean)));
      return {
        id: card.getAttribute('data-election-card-id'),
        title: T.clean((card.querySelector('h4,h5,h3') || {}).innerText),
        text: T.clean(card.innerText).slice(0, 6000),
        candidateLinks, candidateIds, partyEntries, historicalElections,
        linkedCandidateProfileCount: candidateIds.length,
        rosterNote: 'Candidate counts are read from displayed party primary counts, not profile-link counts.'
      };
    });
    return {
      url: route, title: T.clean(doc.title), text: pageText(doc), rows: labeledRows(doc),
      bannerStats: scanType === 'overview' ? bannerStats(doc) : {},
      electionCards: cards,
      tables: Array.from(doc.querySelectorAll('table')).map(t => Array.from(t.querySelectorAll('tr')).map(r => Array.from(r.querySelectorAll('th,td')).map(c => T.clean(c.innerText)))),
      movingData: scanType === 'overview' ? moveData(html) : null
    };
  }

  const PARTY_DEFAULTS = {
    'party-color-1': 'Democratic Party', 'party-color-2': 'Republican Party', 'party-color-6': 'Green Party',
    'party-color-28': 'Constitution Party', 'party-color-29': 'Democratic Socialists of America',
    'party-color-30': 'America First Party', 'party-color-3': 'Independent'
  };
  const PARTY_LIST = [
    { id: 'party-color-1', name: 'Democratic Party' }, { id: 'party-color-2', name: 'Republican Party' },
    { id: 'party-color-6', name: 'Green Party' }, { id: 'party-color-28', name: 'Constitution Party' },
    { id: 'party-color-29', name: 'Democratic Socialists of America' }, { id: 'party-color-30', name: 'America First Party' },
    { id: 'party-color-3', name: 'Independent' }
  ];

  async function enrichElectionCandidates(results) {
    const s = await T.getSettings();
    const chosen = (PARTY_LIST.find(p => p.id === s.selectedParty) || {}).name || PARTY_DEFAULTS[s.selectedParty] || '';
    const key = v => T.clean(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const seen = new Set();
    const cards = results.flatMap(state => (state.page && state.page.electionCards || []).map(card => ({ state, card })));
    for (const item of cards) {
      const card = item.card;
      card.selectedParty = chosen;
      const entry = chosen ? (card.partyEntries || []).find(x => key(x.party).includes(key(chosen)) || key(chosen).includes(key(x.party))) : null;
      card.selectedPartyEntry = entry || null;
      card.selectedPartyCandidateCount = entry ? entry.candidateCount : null;
      card.selectedPartyStatus = !entry ? 'count-unavailable' : entry.candidateCount === 0 ? 'no-candidate' : 'candidate-present';
      card.primaryRoster = [];
      card.generalElection = (card.historicalElections || []).find(x => x.status === 'ended') || null;
      card.currentPrimary = (card.historicalElections || []).find(x => x.status === 'primary') || null;
    }
    const collected = [];
    for (const item of cards) {
      const card = item.card;
      const targets = [];
      if (card.selectedPartyCandidateCount > 0 && card.selectedPartyEntry && card.selectedPartyEntry.href) targets.push({ type: 'primary', url: card.selectedPartyEntry.href });
      if (card.generalElection && card.generalElection.href) targets.push({ type: 'election', url: card.generalElection.href });
      for (const target of targets) {
        await checkCancel();
        try {
          const html = await fetchPage(target.url);
          const doc = parsePage(html);
          const rosterLinks = Array.from(doc.querySelectorAll('a[href]')).map(a => {
            const u = new URL(a.getAttribute('href'), location.origin);
            const m = u.pathname.match(/^\/(?:users|wiki\/politician)\/(\d+)\/?$/);
            return m ? { id: m[1], name: T.clean(a.innerText || a.title), href: u.href, path: u.pathname } : null;
          }).filter(Boolean);
          const unique = Array.from(new Map(rosterLinks.map(x => [x.id, x])).values());
          const roster = [];
          for (const entry of unique) {
            await checkCancel();
            if (seen.has(entry.id)) { roster.push(Object.assign({}, entry, { reused: true })); continue; }
            seen.add(entry.id);
            const profileUrl = location.origin + '/users/' + entry.id;
            const wikiUrl = location.origin + '/wiki/politician/' + entry.id;
            let profileHtml = '', wikiHtml = '';
            try { profileHtml = await fetchPage(profileUrl); } catch (e) { T.log('Candidate profile #' + entry.id + ' unavailable: ' + e.message, 'warn'); }
            try { wikiHtml = await fetchPage(wikiUrl); } catch (e) { T.log('Candidate wiki #' + entry.id + ' unavailable: ' + e.message, 'warn'); }
            const pd = profileHtml ? parsePage(profileHtml) : null;
            const wd = wikiHtml ? parsePage(wikiHtml) : null;
            const profile = pd ? {
              id: entry.id,
              name: T.clean((pd.querySelector('h1,h2') || {}).innerText) || entry.name || 'Candidate ' + entry.id,
              title: T.clean(pd.title), text: pageText(pd), html: profileHtml, rows: labeledRows(pd)
            } : null;
            const wiki = wd ? {
              text: pageText(wd), html: wikiHtml, infobox: labeledRows(wd),
              politicalPositions: Array.from(wd.querySelectorAll('.wiki-stance-table tr')).map(r => ({
                label: T.clean((r.querySelector('th') || {}).innerText), value: T.clean((r.querySelector('td') || {}).innerText)
              })).filter(x => x.label && x.value)
            } : null;
            const record = Object.assign({}, entry, { profileUrl, wikiUrl, profile, wiki });
            collected.push(record);
            roster.push(record);
          }
          if (target.type === 'primary') card.primaryRoster = roster;
          else card.generalElectionRoster = roster;
          T.log('Collected ' + roster.length + ' candidate(s) from ' + target.type + ' page for ' + card.title + '.');
        } catch (e) {
          T.log('Could not collect ' + target.type + ' roster for ' + card.title + ': ' + e.message, 'warn');
        }
      }
    }
    return { selectedParty: chosen, candidateIds: Array.from(seen), candidates: collected };
  }

  async function discoverJurisdictions(root) {
    const directoryUrl = root + '/national/states';
    const html = await fetchPage(directoryUrl);
    T.log('Directory response received (' + html.length + ' characters) from ' + directoryUrl + '.');
    const doc = parsePage(html);
    const links = Array.from(doc.querySelectorAll('a[href]'))
      .map(a => ({ href: new URL(a.getAttribute('href'), root).pathname, label: T.clean(a.innerText || a.getAttribute('aria-label') || a.title) }))
      .filter(x => /^\/states\/\d+\/?$/.test(x.href));
    const fallback = Array.from(html.matchAll(/href=["'](\/states\/(\d+)\/?)(?:["']|[?#])/gi)).map(m => ({ href: m[1], label: 'Jurisdiction ' + m[2] }));
    const unique = Array.from(new Map(links.concat(fallback).map(x => [x.href.replace(/\/$/, ''), x])).values());
    if (!unique.length) {
      const title = T.clean((doc.querySelector('title') || {}).textContent);
      const preview = T.clean(doc.body ? doc.body.innerText : html.replace(/<[^>]*>/g, ' ')).slice(0, 240);
      throw new Error('No /states/{id} links found on ' + directoryUrl + '. Page title: ' + (title || '(none)') + '. Preview: ' + (preview || '(empty)'));
    }
    return unique;
  }

  async function scan(scanType) {
    const root = location.origin;
    T.setStatus((scanType === 'elections' ? 'Open-election' : 'State-overview') + ' scan: discovering jurisdictions.');
    const jurisdictions = await discoverJurisdictions(root);
    await checkCancel();
    T.log('Discovered ' + jurisdictions.length + ' jurisdiction links.');
    const results = [];
    const suffix = scanType === 'elections' ? '/elections' : '';
    for (let i = 0; i < jurisdictions.length; i++) {
      await checkCancel();
      const item = jurisdictions[i];
      const path = item.href.replace(/\/$/, '');
      const id = path.split('/').pop();
      const route = path + suffix;
      let page;
      try {
        page = pageRecord(route, await fetchPage(root + route), scanType);
      } catch (e) {
        page = { url: route, unavailable: e.message, rows: [], electionCards: [] };
        T.log('Page failed: ' + route + ' - ' + e.message, 'warn');
      }
      if (!page.unavailable) T.log('Captured ' + route + (scanType === 'elections' ? ' with ' + (page.electionCards || []).length + ' election cards.' : ' with ' + (page.rows || []).length + ' labeled rows.'));
      if (scanType === 'overview') {
        page.demographics = { url: root + route, title: page.title || '', rows: page.rows || [], tables: page.tables || [], text: page.text || '' };
      }
      const title = scanType === 'overview'
        ? (T.clean(page.title || '').replace(/\s*\|\s*Power Play USA.*/i, '') || item.label || ('State ' + id))
        : (item.label || ('State ' + id));
      results.push(Object.assign({
        id, name: title, sourceUrl: root + route, scrapedAt: new Date().toISOString(), page
      }, scanType === 'overview' ? {
        scrapedFacts: { bannerStats: page.bannerStats || {}, overviewRows: page.rows || [], movingData: page.movingData || null }
      } : {
        electionFacts: { electionRows: page.rows || [], electionCards: page.electionCards || [], pageText: page.text || '' }
      }));
      T.setStatus((scanType === 'elections' ? 'Elections: ' : 'States: ') + (i + 1) + '/' + jurisdictions.length + ' - ' + title);
      await T.sleep(100);
    }

    let candidateEnrichment = null;
    if (scanType === 'elections') {
      candidateEnrichment = await enrichElectionCandidates(results);
      const allCards = results.flatMap(state => (state.page && state.page.electionCards || []).map(card => Object.assign({ stateName: state.name, stateId: state.id, sourceUrl: state.sourceUrl }, card)));
      T.log('Open-election scan found ' + allCards.length + ' election cards across ' + results.length + ' jurisdictions. Selected party: ' + (candidateEnrichment.selectedParty || '(none)') + '; candidate profiles collected: ' + candidateEnrichment.candidateIds.length + '.');
      for (const card of allCards) {
        T.log(card.stateName + ' - ' + (card.title || ('Election ' + card.id)) + ': ' +
          (card.selectedPartyCandidateCount == null ? 'candidate count unavailable' : card.selectedPartyCandidateCount === 0 ? 'No candidate' : card.selectedPartyCandidateCount + ' candidate(s) for ' + card.selectedParty) +
          ' by displayed count.');
      }
    }

    const failed = results.filter(x => x.page && x.page.unavailable).length;
    if (results.length === failed) throw new Error('All ' + results.length + ' jurisdiction pages failed. First error: ' + ((results[0].page && results[0].page.unavailable) || 'unknown'));
    const payload = {
      schemaVersion: 3,
      scanType,
      source: 'Power Play USA ' + (scanType === 'elections' ? 'state election pages' : 'state overview pages'),
      scannedAt: new Date().toISOString(),
      jurisdictionCount: results.length,
      failedCount: failed,
      comparisonPolicy: 'Displayed party candidate counts are collected before roster/profile enrichment. Candidate profiles and wiki alignment data are captured from linked primary and ended-election pages.',
      candidateEnrichment,
      states: results
    };
    const name = scanType === 'elections' ? 'open-elections' : 'overview';
    const file = 'data/states/' + name + '-' + stamp() + '.json';
    await PPTGit.putJson(file, payload, 'State scan: ' + name);
    await PPTGit.putJson('data/states/' + name + '-latest.json', payload, 'State scan: ' + name + ' (latest)');
    T.setStatus('Saved ' + results.length + ' jurisdictions to ' + file + ' (' + failed + ' failed pages).', failed > 0);
    return { file, states: results.length, failed };
  }

  async function begin(scanType) {
    const wasCancelled = await new Promise(r => { try { chrome.storage.local.get(CANCEL, v => r(!!(v && v[CANCEL]))); } catch (e) { r(false); } });
    if (wasCancelled) await new Promise(r => { try { chrome.storage.local.set({ [CANCEL]: false }, r); } catch (e) { r(); } });
    return scan(scanType);
  }

  window.PPTStates = {
    overview: () => begin('overview'),
    elections: () => begin('elections'),
    cancel: () => { try { chrome.storage.local.set({ [CANCEL]: true }); } catch (e) {} T.setStatus('Cancel requested.'); },
    partyList: PARTY_LIST
  };
})();

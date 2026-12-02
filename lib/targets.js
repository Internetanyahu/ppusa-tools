/* Power Play Toolkit - targeted campaign analyzer.
   Reads one identical record for every county in the race on screen: the county
   registry fields (name, type, population, region, lean), the independent share
   fields (turnout, persuasion, share of unaffiliated), the party turnout, the
   county's district, the per-candidate votes in that county, and then prices each
   campaign action in that county through the game's own quote endpoint.
   Everything it keeps is a field the county panel shows for every county, so the
   table is comparable row to row instead of a hand-picked set of counties.
   Actions and the stat each one raises (from /wiki/docs/elections-and-campaigns):
     rally           -> name recognition
     canvass         -> campaign organization
     district_canvass-> campaign organization (region price = 70%, effect = 85%)
     ad              -> approval
     demo_ad         -> no stat (group persuasion + national group mood only)
   It does not spend anything: quoting is read-only and never submits a form. */
(function () {
  'use strict';
  if (window.PPTTargets) return;
  const T = window.PPT;

  const STAT_OF = {
    rally: 'recognition',
    canvass: 'organization',
    district_canvass: 'organization',
    ad: 'approval',
    demo_ad: null
  };
  const LABEL_OF = {
    rally: 'Rally (recognition)',
    canvass: 'Canvass (organization)',
    district_canvass: 'District canvass (organization)',
    ad: 'Issue ad, TV (approval)',
    demo_ad: 'Demographic outreach (no stat)'
  };

  let LAST = null;

  /* ---------- ids ---------- */
  function electionId(path) {
    const m = /\/(?:elections|primaries)\/(\d+)/.exec(path || location.pathname);
    return m ? m[1] : null;
  }

  /* ---------- county fields ---------- */
  /* countyRegistryData is the page's own list; countyMeta is the same shape keyed by
     id on older builds. Both carry name/population/type/lean/region. */
  function countyRows(globals) {
    const list = [];
    const reg = globals.countyRegistryData;
    if (Array.isArray(reg) && reg.length) {
      for (const c of reg) list.push(Object.assign({}, c));
    } else if (globals.countyMeta && typeof globals.countyMeta === 'object') {
      for (const k of Object.keys(globals.countyMeta)) list.push(Object.assign({}, globals.countyMeta[k]));
    }
    return list;
  }

  function num(v) {
    const n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/[,%]/g, ''));
    return Number.isFinite(n) ? n : null;
  }

  /* One county record with every field the panel publishes, normalised so rows can
     be sorted against each other. */
  function countyRecord(raw, ctx) {
    const id = String(raw.county_id != null ? raw.county_id : raw.id);
    const indie = (ctx.indie && ctx.indie[id]) || {};
    const votes = (ctx.votes && ctx.votes[id]) || {};
    const candidates = Object.keys(votes).map(cid => {
      const meta = (ctx.candidates && ctx.candidates[cid]) || {};
      return {
        cid,
        name: meta.name || ('#' + cid),
        party: meta.party || null,
        votes: num(votes[cid]) || 0
      };
    }).sort((a, b) => b.votes - a.votes);
    const total = candidates.reduce((s, c) => s + c.votes, 0);
    candidates.forEach(c => { c.share = total ? +(c.votes / total * 100).toFixed(2) : null; });
    return {
      county_id: id,
      name: raw.name || String(id),
      type: raw.type || null,
      population: num(raw.population),
      region: raw.regionName || null,
      lean_left: num(raw.axis_left),
      lean_right: num(raw.axis_right),
      district: ctx.districtOf[id] || null,
      district_id: ctx.districtIdOf[id] || null,
      share_in_district: ctx.shareOf[id] == null ? null : +(ctx.shareOf[id] * 100).toFixed(2),
      party_turnout: num(indie.party_turnout),
      indie_turnout: num(indie.turnout),
      indie_persuasion: num(indie.persuasion),
      indie_share: num(indie.share),
      winner: candidates.length ? candidates[0].cid : null,
      candidates,
      quotes: {},
      missing: []
    };
  }

  /* ---------- district map (county -> district, votes per county) ---------- */
  async function districtMap(stateId, eid) {
    const out = { districts: [], districtOf: {}, districtIdOf: {}, shareOf: {}, votes: {}, ok: false };
    if (!stateId || !eid) return out;
    const url = '/api/ajax/house_district_map?state_id=' + encodeURIComponent(stateId) +
      '&election_id=' + encodeURIComponent(eid);
    try {
      const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const list = Array.isArray(data.districts) ? data.districts : [];
      out.ok = true;
      out.districts = list.map(d => ({
        district_id: d.district_id,
        district_number: d.district_number,
        name: d.name,
        population: num(d.population),
        counties: (d.counties || []).map(String),
        winner: d.winner_cid || null
      }));
      for (const d of list) {
        for (const c of (d.counties || [])) {
          const cid = String(c);
          out.districtOf[cid] = d.district_number || null;
          out.districtIdOf[cid] = d.district_id || null;
          if (d.county_shares && d.county_shares[c] != null) out.shareOf[cid] = num(d.county_shares[c]);
        }
        const slices = d.slice_results || {};
        for (const cid of Object.keys(slices)) {
          const per = slices[cid] || {};
          out.votes[String(cid)] = out.votes[String(cid)] || {};
          for (const cand of Object.keys(per)) {
            out.votes[String(cid)][cand] = num((per[cand] || {}).votes) || 0;
          }
        }
      }
    } catch (e) {
      T.log('District map unavailable: ' + (e && e.message ? e.message : e), 'warn');
    }
    return out;
  }

  /* ---------- quotes ---------- */
  /* The quote payload keeps the numbers the county panel shows: money, stamina and
     an effect line ("Adds about 4,100 votes, 0.1 points statewide"). */
  function parseEffect(text) {
    const s = T.clean(text || '');
    const v = /adds about ([\d,]+) votes?/i.exec(s);
    const p = /([\d.]+) points? statewide/i.exec(s);
    const tenth = /less than a tenth of a point/i.test(s);
    return {
      votes: v ? parseInt(v[1].replace(/,/g, ''), 10) : null,
      points: p ? parseFloat(p[1]) : (tenth ? 0.05 : null),
      pointsExact: !!p,
      text: s
    };
  }

  function quoteRow(action, params, q) {
    if (!q) return { action, stat: STAT_OF[action] || null, ok: false, error: 'no quote' };
    if (q.ok === false) return { action, stat: STAT_OF[action] || null, ok: false, error: q.error || 'unavailable' };
    const eff = parseEffect(q.effect);
    const money = num(q.money);
    const row = {
      action,
      stat: STAT_OF[action] || null,
      ok: true,
      money,
      stamina: num(q.stamina),
      currency: q.currency || 'money',
      affordable: q.affordable !== false,
      votes: eff.votes,
      points: eff.points,
      pointsExact: eff.pointsExact,
      effect: eff.text,
      cost_per_vote: money && eff.votes ? +(money / eff.votes).toFixed(2) : null,
      votes_per_million: money && eff.votes ? Math.round(eff.votes * 1e6 / money) : null,
      cost_per_point: money && eff.points ? Math.round(money / eff.points) : null,
      params
    };
    return row;
  }

  async function quoteCounty(county, eid, opts) {
    const countyId = county.county_id;
    const batch = [
      { action: 'rally', qty: '1', election_id: eid, county_id: countyId },
      { action: 'canvass', qty: '1', election_id: eid, county_id: countyId }
    ];
    if (opts.ads) {
      batch.push({ action: 'ad', qty: '1', election_id: eid, target_user_id: opts.candidateId || '', medium: 'analog', district_id: '0' });
    }
    if (opts.outreach) {
      batch.push({ action: 'demo_ad', qty: '1', election_id: eid, demo_target: 'white', user_id: opts.candidateId || '' });
    }
    let quotes = [];
    try {
      quotes = await T.quote(batch);
    } catch (e) {
      T.log('Quote failed for ' + county.name + ': ' + (e && e.message ? e.message : e), 'warn');
      return {};
    }
    const out = {};
    quotes.forEach((q, i) => {
      const b = batch[i];
      if (!b) return;
      /* One statewide quote per action is enough; keep it on every county so a column
         is never empty, but flag it so the plan does not rank it as a county effect. */
      out[b.action] = quoteRow(b.action, b, q);
      if (b.action === 'ad' || b.action === 'demo_ad') out[b.action].statewide = true;
    });
    return out;
  }

  async function quoteDistricts(districts, eid) {
    const out = [];
    for (const d of districts) {
      let row = null;
      try {
        const q = (await T.quote([{ action: 'district_canvass', qty: '1', election_id: eid, district_id: d.district_id }]))[0];
        row = quoteRow('district_canvass', { action: 'district_canvass', election_id: eid, district_id: d.district_id }, q);
      } catch (e) {
        row = { action: 'district_canvass', stat: 'organization', ok: false, error: e && e.message ? e.message : String(e) };
      }
      out.push({ district: d, quote: row });
      await T.sleep(120);
    }
    return out;
  }

  /* ---------- ranking ---------- */
  function rank(rows, by, limit) {
    return rows
      .filter(r => r && r.ok && r[by] != null)
      .sort((a, b) => a[by] - b[by])
      .slice(0, limit || 10);
  }

  function planFor(counties, districtQuotes) {
    const pick = (action, by, n) => rank(
      counties.map(c => Object.assign({ label: c.name, county: c }, c.quotes[action])).filter(r => r.action),
      by, n
    ).map(r => ({
      label: r.label,
      type: r.county ? r.county.type : null,
      population: r.county ? r.county.population : null,
      district: r.county ? r.county.district : null,
      money: r.money,
      stamina: r.stamina,
      votes: r.votes,
      points: r.points,
      cost_per_vote: r.cost_per_vote,
      votes_per_million: r.votes_per_million,
      cost_per_point: r.cost_per_point,
      affordable: r.affordable
    }));
    const dRank = (districtQuotes || [])
      .filter(x => x.quote && x.quote.ok && x.quote.cost_per_vote != null)
      .sort((a, b) => a.quote.cost_per_vote - b.quote.cost_per_vote)
      .slice(0, 10)
      .map(x => ({
        label: 'NY-' + String(x.district.district_number).padStart(2, '0'),
        counties: x.district.counties.length,
        money: x.quote.money,
        stamina: x.quote.stamina,
        votes: x.quote.votes,
        points: x.quote.points,
        cost_per_vote: x.quote.cost_per_vote,
        votes_per_million: x.quote.votes_per_million,
        cost_per_point: x.quote.cost_per_point
      }));
    return {
      rally: pick('rally', 'cost_per_vote'),
      canvass: pick('canvass', 'cost_per_vote'),
      ad: pick('ad', 'cost_per_vote'),
      district_canvass: dRank,
      stat_of: STAT_OF,
      label_of: LABEL_OF
    };
  }

  /* ---------- scan ---------- */
  function cancelled() {
    return new Promise(r => {
      try { chrome.storage.local.get('ppt_cancel', x => r(!!(x && x.ppt_cancel))); } catch (e) { r(false); }
    });
  }

  async function scan(opts) {
    opts = opts || {};
    const eid = electionId();
    if (!eid) throw new Error('Open an election page first (/elections/{id}).');
    const globals = await T.readGlobals([
      'countyRegistryData', 'countyRegistryIndieData', 'countyMeta',
      'countyRegistryStateId', 'electionCandidateData', 'partyData', 'PPUSA_GE_POLL'
    ]);
    const stateId = String(globals.countyRegistryStateId || (globals.PPUSA_GE_POLL && globals.PPUSA_GE_POLL.stateId) || '');
    const rawCounties = countyRows(globals);
    if (!rawCounties.length) throw new Error('No county registry on this page (open the election, not the primary).');

    const dm = await districtMap(stateId, eid);
    const cands = {};
    const meta = globals.electionCandidateData || {};
    const parties = globals.partyData || {};
    for (const cid of Object.keys(meta)) {
      const m = meta[cid] || {};
      const pid = m.pid != null ? String(m.pid) : null;
      cands[cid] = { name: m.name || ('#' + cid), party: (parties[pid] && parties[pid].name) || null };
    }
    const ctx = {
      indie: globals.countyRegistryIndieData || {},
      votes: dm.votes,
      candidates: cands,
      districtOf: dm.districtOf,
      districtIdOf: dm.districtIdOf,
      shareOf: dm.shareOf
    };

    const counties = rawCounties.map(raw => countyRecord(raw, ctx));
    T.setStatus('County sweep: ' + counties.length + ' counties, pricing actions...');
    for (let i = 0; i < counties.length; i++) {
      if (await cancelled()) throw new Error('Cancelled.');
      const c = counties[i];
      c.quotes = await quoteCounty(c, eid, opts);
      if (!c.quotes.rally || !c.quotes.canvass) c.missing.push('quote');
      if (c.population == null) c.missing.push('population');
      if (c.party_turnout == null) c.missing.push('party_turnout');
      if (c.indie_persuasion == null) c.missing.push('indie_persuasion');
      if (c.candidates.length === 0) c.missing.push('county_votes');
      T.setStatus('County sweep ' + (i + 1) + '/' + counties.length + ': ' + c.name);
      await T.sleep(opts.delayMs == null ? 120 : opts.delayMs);
    }

    const districtQuotes = opts.districtQuotes === false ? [] : await quoteDistricts(dm.districts, eid);
    const plan = planFor(counties, districtQuotes);

    LAST = {
      ok: true,
      generated: new Date().toISOString(),
      election_id: eid,
      state_id: stateId || null,
      district_map: dm.ok,
      counts: {
        counties: counties.length,
        districts: dm.districts.length,
        with_quotes: counties.filter(c => c.quotes.rally || c.quotes.canvass).length,
        incomplete: counties.filter(c => c.missing.length).length
      },
      stat_of: STAT_OF,
      counties,
      districts: dm.districts,
      district_quotes: districtQuotes,
      plan
    };
    T.log('County sweep done: ' + LAST.counts.counties + ' counties, ' + LAST.counts.with_quotes + ' priced, ' +
      LAST.counts.incomplete + ' with a missing field.');
    return LAST;
  }

  /* Reuse the sweep if it is for this race, so Plan right after Sweep is instant. */
  async function current(opts) {
    const eid = electionId();
    if (LAST && LAST.election_id === eid) return LAST;
    return scan(opts);
  }

  async function plan(opts) {
    const data = await current(opts);
    const lines = [];
    const show = (title, rows) => {
      lines.push('=== ' + title + ' ===');
      if (!rows || !rows.length) { lines.push('  no priced rows'); return; }
      rows.slice(0, 8).forEach((r, i) => lines.push('  ' + String(i + 1).padStart(2) + '. ' +
        r.label.padEnd(12) + (r.type ? r.type.slice(0, 3).toLowerCase() + ' ' : '') +
        (r.population ? Math.round(r.population / 1000) + 'k ' : '') +
        T.fmtMoney(r.money) + '  ' + (r.votes == null ? '?' : r.votes.toLocaleString()) + ' votes  ' +
        (r.cost_per_vote == null ? '?' : '$' + r.cost_per_vote.toFixed(2) + '/vote') +
        (r.cost_per_point == null ? '' : '  ' + T.fmtMoney(r.cost_per_point) + '/pt')));
    };
    show('Rally -> name recognition', data.plan.rally);
    show('Canvass -> organization', data.plan.canvass);
    show('District canvass -> organization', data.plan.district_canvass);
    show('Issue ad (TV) -> approval', data.plan.ad);
    lines.push('');
    lines.push('Cheapest: rally ' + ((data.plan.rally[0] || {}).label || '?') +
      ', canvass ' + ((data.plan.canvass[0] || {}).label || '?') +
      ', district ' + ((data.plan.district_canvass[0] || {}).label || '?'));
    lines.forEach(l => T.log(l));
    T.setStatus('Campaign targets ranked: ' + data.counts.counties + ' counties.');
    return data;
  }

  function latest() { return LAST; }

  async function exportData() {
    const data = await current();
    const file = 'data/campaign/' + (data.state_id || 'state') + '-' + data.election_id + '-' +
      new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    await PPTGit.putJson(file, data, 'County campaign targets');
    const latestFile = 'data/campaign/' + (data.state_id || 'state') + '-' + data.election_id + '-latest.json';
    await PPTGit.putJson(latestFile, data, 'County campaign targets (latest)');
    T.setStatus('Wrote ' + file);
    return { file, latest: latestFile, counts: data.counts };
  }

  window.PPTTargets = { scan, plan, exportData, latest, parseEffect, countyRecord };
})();

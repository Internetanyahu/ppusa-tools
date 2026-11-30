/* Power Play Toolkit - campaignmaxx.
   Reads Campaign Organization / Name Recognition / Approval Rating from the page,
   extracts each action's cap from its own description, prices actions through the
   game's quote endpoint, then runs the winning action until the target is met.
   Caps: org 70%, recognition 70%, approval 60% outside a primary/election; the same
   cards say the cap lifts during one ("knock doors/rallies/ads"), which raceMode lifts. */
(function () {
  'use strict';
  const T = window.PPT;

  const LABELS = [
    { key: 'org', re: /campaign organization/i },
    { key: 'nr', re: /name recognition/i },
    { key: 'approval', re: /approval rating/i }
  ];
  const ACTION_OF = { org: 'fundraise_org', nr: 'fundraise_nr', approval: 'fundraise_approval' };

  function barFrom(root, re) {
    const nodes = T.qsa('span, div, h4, h5', root).filter(el =>
      el.children.length === 0 && re.test(T.clean(el.textContent)));
    for (const node of nodes) {
      let el = node;
      for (let depth = 0; depth < 5 && el; depth++, el = el.parentElement) {
        const bar = el.querySelector && el.querySelector('.progress-bar[aria-valuenow]');
        if (bar) {
          const val = parseFloat(bar.getAttribute('aria-valuenow'));
          return Number.isFinite(val) ? val : null;
        }
        const label = el.querySelector && el.querySelector('.progress-label');
        if (label) {
          const m = /(\d+(?:\.\d+)?)\s*%/.exec(label.textContent);
          if (m) return parseFloat(m[1]);
        }
      }
    }
    return null;
  }

  function raceMode() {
    if (/\/(primaries|elections)\b/i.test(location.pathname)) return true;
    const h = T.clean((document.querySelector('h1, h2, .page-title') || {}).textContent || '');
    return /primary|general election|runoff/i.test(h);
  }

  function pacStats(root) {
    const out = {};
    for (const cell of T.qsa('.ppusa-pac-stat', root)) {
      const parts = T.qsa('div', cell).map(d => T.clean(d.textContent));
      if (parts.length >= 2) out[parts[0]] = parts[1];
    }
    const ceilingLine = (T.clean(root.body ? root.body.innerText : '').match(/Your campaign accepts money from interest groups[\s\S]{0,220}/i) || [''])[0];
    return { stats: out, ceilingLine };
  }

  /* Every action card on the page: the form, its hidden field, cost, and the cap
     sentence from its own description. */
  function actions(root) {
    const list = [];
    for (const container of T.qsa('[data-quote-action]', root)) {
      const form = container.closest('form') || container.querySelector('form');
      if (!form) continue;
      const card = container.closest('.pac-card') || container.closest('.col-lg-6') || container.parentElement;
      const desc = T.clean(card ? card.textContent : '');
      const capM = /up to\s*(\d+)\s*%/i.exec(desc);
      const liftM = /(primary|election)/i.test(desc) && /increase it further|knock doors|rallies|run ads/i.test(desc);
      const field = T.qsa('input[type="hidden"]', form).map(i => i.name).filter(Boolean)[0] || null;
      const moneyEl = container.querySelector('[data-quote-money]');
      const stamEl = container.querySelector('[data-quote-stamina]');
      const btn = container.querySelector('[data-quote-submit], button');
      list.push({
        action: container.getAttribute('data-quote-action'),
        field,
        label: T.clean(btn ? btn.textContent : (card ? card.textContent.slice(0, 40) : '')),
        cap: capM ? parseInt(capM[1], 10) : null,
        capLiftedByRace: !!liftM,
        cost: T.money(moneyEl ? moneyEl.textContent : ''),
        stamina: T.int(stamEl ? stamEl.textContent : ''),
        form
      });
    }
    return list;
  }

  function stateFrom(doc, root) {
    const r = root || doc;
    const s = {};
    for (const l of LABELS) s[l.key] = barFrom(r, l.re);
    const nav = r.body ? r.body.innerHTML : '';
    const st = /\/states\/(\d+)\/state-parties\/(\d+)/.exec(nav) || [];
    return {
      org: s.org, nr: s.nr, approval: s.approval,
      race: raceMode(),
      stateId: st[1] || null,
      partyId: st[2] || null,
      pac: pacStats(r),
      actions: r === document ? actions(r) : []
    };
  }

  async function readState() { return stateFrom(document, document); }
  async function readRemoteState() {
    const { doc } = await T.fetchHtml(location.href);
    const r = doc.documentElement;
    const s = {};
    for (const l of LABELS) s[l.key] = barFrom(r, l.re);
    return { org: s.org, nr: s.nr, approval: s.approval, pac: pacStats(r) };
  }

  function effectiveCap(action, race) {
    if (action.cap == null) return 100;
    if (race && action.capLiftedByRace) return 100;
    return action.cap;
  }

  /* Reads the current page and reports the caps, where they come from, and the
     per-action price/effect straight from the quote endpoint. */
  async function report() {
    const st = await readState();
    const lines = [];
    lines.push('Race mode: ' + (st.race ? 'primary/election page' : 'no (normal cap)'));
    lines.push('Org ' + st.org + '%  Recognition ' + st.nr + '%  Approval ' + st.approval + '%');
    if (st.pac && st.pac.stats['Approval Ceiling']) lines.push('Approval ceiling: ' + st.pac.stats['Approval Ceiling'] + ' (PAC money: ' + (st.pac.stats['Controversial Money'] || '?') + ')');
    lines.push('');
    lines.push('CAPS (from each card\'s own text):');
    for (const a of st.actions) {
      const cap = effectiveCap(a, st.race);
      lines.push('  ' + a.action + ': cap ' + cap + '%' + (a.cap == null ? ' (no stated cap)' : '') +
        (a.capLiftedByRace ? (st.race ? ' - LIFTED by race page' : ' - lifts during primary/election') : '') +
        ' | cost ' + T.fmtMoney(a.cost) + ' / ' + (a.stamina == null ? '? ES' : a.stamina + ' ES'));
    }
    try {
      const priced = st.actions.filter(a => a.action !== 'fundraise_drive');
      const quotes = await T.quote(priced.map(a => ({ action: a.action })));
      lines.push('');
      lines.push('QUOTES (live):');
      quotes.forEach((q, i) => {
        const a = priced[i];
        lines.push('  ' + (a ? a.action : '?') + ': ' + (q.ok ? T.fmtMoney(q.money) + ' / ' + q.stamina + ' ES' + (q.affordable ? '' : ' - NOT AFFORDABLE') + (q.effect ? ' - ' + q.effect : '') : 'error: ' + q.error));
      });
      const bal = T.balanceFrom(quotes);
      if (bal) lines.push('Balance: ' + T.fmtMoney(bal.money) + (bal.stamina != null ? ' / ' + bal.stamina + ' ES' : ''));
    } catch (e) { lines.push('Quote failed: ' + e.message); }
    lines.forEach(l => T.log(l));
    return { state: st, lines };
  }

  const sleep = T.sleep;

  async function maxx() {
    const s = await T.getSettings();
    const targets = s.campaignTargets || { org: 70, nr: 70, approval: 60 };
    const maxActions = s.maxActionsPerRun || 60;
    let st = await readState();
    T.log('Starting campaignmaxx. Targets org ' + targets.org + ' / recognition ' + targets.nr + ' / approval ' + targets.approval);
    let acted = 0, stalls = 0;

    while (acted < maxActions && stalls < 2) {
      /* On a primary/election page the card caps are lifted, so maximize to the
         lifted cap (100); otherwise stop at the user's target. */
      const goal = k => (st.race ? 100 : (targets[k] || 0));
      const need = ['org', 'nr', 'approval'].find(k => (st[k] == null ? 0 : st[k]) < goal(k));
      if (!need) { T.setStatus('Campaignmaxx: all targets met' + (st.race ? ' (race caps).' : '.')); break; }
      const list = actions(document).filter(a => a.action === ACTION_OF[need]);
      const a = list[0];
      if (!a) { T.setStatus('Campaignmaxx: no "' + need + '" action card on this page.', true); break; }
      const cap = effectiveCap(a, st.race);
      if ((st[need] || 0) >= cap) { T.setStatus('Campaignmaxx: ' + need + ' is at its ' + cap + '% cap here; go to a primary/election page.'); break; }

      let q = null;
      try { q = (await T.quote([{ action: a.action }]))[0]; } catch (e) { T.log('Quote failed: ' + e.message, 'warn'); }
      if (q && q.ok === false) { T.setStatus('Campaignmaxx: ' + (q.error || 'action unavailable') + ' (' + need + ').', true); break; }
      if (q && q.affordable === false) { T.setStatus('Campaignmaxx: cannot afford ' + a.action + ' (' + T.fmtMoney(q.money) + ' / ' + q.stamina + ' ES).', true); break; }

      if (q && q.effect) T.log(need + ': ' + q.effect);
      const res = await T.submitForm(a.form);
      if (!res.ok) { T.setStatus('Campaignmaxx: ' + a.action + ' was rejected (HTTP ' + res.status + ').', true); break; }
      acted++;
      await sleep(s.delayMs || 1200);
      const before = st[need];
      const remote = await readRemoteState();
      st = Object.assign({}, st, remote);
      if (st[need] == null) st[need] = before;
      T.setStatus('Campaignmaxx: ' + acted + ' action(s). org ' + st.org + '% / rec ' + st.nr + '% / appr ' + st.approval + '%.');
      if (st[need] <= before) stalls++;
      else stalls = 0;
    }
    T.log('Campaignmaxx finished after ' + acted + ' action(s).');
    return st;
  }

  /* Closed primary / election: raise the three measures first, then list exactly
     what to click on this page, best value first, with the game's own prices. */
  async function racePlan() {
    const st = await readState();
    const lines = [];
    lines.push('=== ' + (st.race ? 'PRIMARY/ELECTION' : 'CAMPAIGN') + ' PLAN ===');
    const caps = { org: 70, nr: 70, approval: 60 };
    for (const k of ['org', 'nr', 'approval']) {
      const v = st[k];
      lines.push(k + ': ' + (v == null ? '?' : v + '%') + ' (base cap ' + caps[k] + '%, lifted on race page)');
    }
    const gaps = ['org', 'nr', 'approval'].filter(k => (st[k] == null ? 0 : st[k]) < caps[k]);
    if (gaps.length) lines.push('1) Raise first: ' + gaps.join(', ') + ' - run Campaignmaxx from /outreach.');

    const cards = actions(document);
    if (cards.length) {
      let quotes = [];
      try { quotes = await T.quote(cards.map(a => ({ action: a.action }))); } catch (e) { lines.push('quote failed: ' + e.message); }
      const scored = cards.map((a, i) => ({ a, q: quotes[i] }))
        .filter(x => x.q && x.q.ok)
        .map(x => ({ action: x.a.action, label: x.a.label, money: x.q.money, stamina: x.q.stamina, effect: x.q.effect, affordable: x.q.affordable, per: x.q.money > 0 ? x.q.money : Infinity }))
        .sort((a, b) => (b.affordable ? 1 : 0) - (a.affordable ? 1 : 0) || a.per - b.per);
      lines.push('2) Actions on this page, best price first:');
      scored.forEach((x, i) => lines.push('   ' + (i + 1) + '. ' + x.label + ' [' + x.action + '] ' + T.fmtMoney(x.money) + ' / ' + x.stamina + ' ES' + (x.affordable ? '' : ' - NOT AFFORDABLE') + (x.effect ? ' - ' + x.effect : '')));
    }
    const ballot = T.qsa('form[action*="/primaries/"], form[action*="/elections/"]').length;
    if (ballot) lines.push('3) Ballot controls found on this page (' + ballot + ') - endorsements are the small check-to-slot buttons.');
    lines.push('4) Endorse allies, then repeat Campaignmaxx after the tick: bar caps reset with the race.');
    lines.forEach(l => T.log(l));
    return lines;
  }

  window.PPTCampaign = { readState, readRemoteState, report, maxx, racePlan, actions, effectiveCap, raceMode };
})();

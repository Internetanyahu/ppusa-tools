/* Power Play Toolkit - the panel.
   One UI, three homes:
     inline  - floating panel on the game page (toolbar icon, default)
     sidebar - the browser's own side panel (panel.html), game page still visible
     page    - a full page tab (toolkit.html)
   Every action goes through lib/commands.js: called directly in the page, or
   forwarded to the game tab by the extension pages. */
(function () {
  'use strict';
  if (window.__pptUI) return;
  window.__pptUI = true;
  const T = window.PPT;
  const IS_EXT = location.protocol === 'chrome-extension:';
  const HOST = IS_EXT ? (document.body.dataset.host || 'page') : 'inline';

  let hostEl = null, root = null, tabsEl = null, bodyEl = null, statusEl = null, connEl = null;
  let visible = IS_EXT, tab = 'campaign', lastState = null, target = null, targetPlan = null;

  const CSS = `
  #ppt-panel{position:fixed;top:14px;right:14px;width:396px;max-height:calc(100vh - 28px);z-index:2147483000;
    background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.45);
    font:12px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-direction:column;overflow:hidden}
  #ppt-panel *{box-sizing:border-box}
  #ppt-head{display:flex;align-items:center;gap:8px;padding:9px 11px;background:#111c33;border-bottom:1px solid #24334f}
  #ppt-head b{color:#7dd3fc;font-size:13px;letter-spacing:.2px;white-space:nowrap}
  #ppt-head .sp{flex:1}
  #ppt-close{background:none;border:0;color:#94a3b8;font-size:16px;cursor:pointer;line-height:1}
  .ppt-mini{background:#1e293b;border:1px solid #334155;color:#cbd5e1;border-radius:5px;padding:3px 7px;
    font-size:11px;cursor:pointer;white-space:nowrap}
  .ppt-mini:hover{border-color:#475569;color:#e2e8f0}
  #ppt-conn{font-size:11px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #ppt-conn.ok{color:#6ee7b7}
  #ppt-tabs{display:flex;flex-wrap:wrap;gap:4px;padding:7px 9px;border-bottom:1px solid #1e293b}
  #ppt-tabs button{background:#1e293b;color:#cbd5e1;border:1px solid #334155;border-radius:5px;padding:4px 8px;font-size:11px;cursor:pointer}
  #ppt-tabs button.on{background:#1d4ed8;border-color:#2563eb;color:#fff}
  #ppt-body{padding:9px 11px;overflow:auto}
  #ppt-body h4{margin:8px 0 4px;font-size:12px;color:#93c5fd;text-transform:uppercase;letter-spacing:.4px}
  #ppt-body p{margin:0 0 7px;color:#94a3b8}
  .ppt-row{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:7px}
  .ppt-btn{background:#1d4ed8;border:0;color:#fff;border-radius:5px;padding:6px 9px;font-size:11.5px;font-weight:600;cursor:pointer}
  .ppt-btn.alt{background:#334155}
  .ppt-btn.green{background:#047857}
  .ppt-btn:disabled{opacity:.45;cursor:wait}
  #ppt-status{padding:6px 11px;border-top:1px solid #1e293b;background:#0b1222;color:#cbd5e1;font-size:11px;min-height:26px}
  #ppt-status.err{color:#fca5a5}
  #ppt-console{width:100%;height:150px;margin-top:6px;background:#030712;color:#cbd5e1;border:1px solid #1e293b;
    border-radius:5px;padding:6px;font:10.5px/1.45 ui-monospace,SFMono-Regular,Menlo,monospace;resize:vertical}
  .ppt-tbl{width:100%;border-collapse:collapse;margin:2px 0 8px;font-size:11px}
  .ppt-tbl td{padding:2px 4px;border-bottom:1px solid #1e293b;color:#cbd5e1;white-space:nowrap}
  .ppt-tbl td:first-child{color:#e2e8f0;font-weight:600}
  .ppt-tbl td:last-child{text-align:right;color:#6ee7b7}
  .ppt-kv{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;margin-bottom:8px;color:#cbd5e1}
  .ppt-kv span:nth-child(odd){color:#94a3b8}
  .ppt-modes{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}
  .ppt-modes button.on{background:#1d4ed8;border-color:#2563eb;color:#fff}
  /* sidebar + full page homes */
  body[data-host] #ppt-panel{position:static;width:100%;height:100vh;max-height:none;border:0;border-radius:0;box-shadow:none}
  body[data-host] #ppt-body{flex:1;padding:12px 14px}
  body[data-host="page"] #ppt-panel{max-width:900px;margin:0 auto;border-left:1px solid #24334f;border-right:1px solid #24334f}
  body[data-host="page"] #ppt-body{padding:14px 20px}
  body[data-host="page"] #ppt-console{height:220px}
  `;

  function el(tag, attrs, kids) {
    const n = document.createElement(tag);
    Object.assign(n, attrs || {});
    (kids || []).forEach(k => n.appendChild(typeof k === 'string' ? document.createTextNode(k) : k));
    return n;
  }

  function button(label, fn, cls) {
    const b = el('button', { className: 'ppt-btn ' + (cls || ''), textContent: label });
    b.addEventListener('click', async () => {
      b.disabled = true;
      try { await T.run(label, fn); } catch (e) { T.setStatus(e.message || String(e), true); }
      b.disabled = false;
    });
    return b;
  }

  function applyStatus(s) {
    if (!statusEl) return;
    statusEl.textContent = s.text;
    statusEl.className = s.error ? 'err' : '';
  }

  function appendLog(entry) {
    if (!root) return;
    const c = root.querySelector('#ppt-console');
    if (!c) return;
    c.value += '[' + entry.ts + '] ' + entry.message + '\n';
    c.scrollTop = c.scrollHeight;
  }

  /* ---------- talking to the game page ---------- */
  async function findTarget() {
    if (!IS_EXT) return null;
    let tabs;
    try { tabs = await chrome.tabs.query({ url: ['*://powerplayusa.net/*', '*://*.powerplayusa.net/*'] }); }
    catch (e) { tabs = []; }
    if (!tabs || !tabs.length) { target = null; return null; }
    let active = null;
    try { [active] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); } catch (e) { active = null; }
    target = (active && tabs.some(t => t.id === active.id)) ? active : tabs[tabs.length - 1];
    return target;
  }

  async function updateConn() {
    if (!connEl) return;
    const t = IS_EXT ? await findTarget() : null;
    if (!IS_EXT || !t) {
      connEl.textContent = IS_EXT ? 'No game tab: open powerplayusa.net in a tab' : '';
      connEl.className = '';
      return;
    }
    let path = '';
    try { const pong = await chrome.tabs.sendMessage(t.id, { ppt: 'ping' }); path = (pong && pong.path) || ''; } catch (e) { path = ''; }
    connEl.textContent = path ? 'On ' + path : 'Game tab needs a reload';
    connEl.className = path ? 'ok' : '';
  }

  async function invoke(cmd, args) {
    if (!IS_EXT) {
      if (!window.PPTCommand) throw new Error('Toolkit not fully loaded on this page: reload it (the extension changed).');
      return window.PPTCommand.run(cmd, args || {});
    }
    const t = await findTarget();
    if (!t) throw new Error('Open powerplayusa.net in another tab first.');
    let res;
    try { res = await chrome.tabs.sendMessage(t.id, { ppt: 'cmd', cmd, args: args || {} }); }
    catch (e) { throw new Error('That tab is not listening: reload the game page once (the extension was reloaded).'); }
    if (!res) throw new Error('The game tab did not answer.');
    if (!res.ok) throw new Error(res.error || 'Command failed.');
    return res.result;
  }

  function act(label, cmd, args, cls) {
    return button(label, async () => {
      const r = await invoke(cmd, args);
      if (cmd === 'campaign.report' || cmd === 'campaign.maxx') {
        if (r && r.state) lastState = r.state;
        render();
      }
      if (cmd === 'cosponsor.toggle') render();
      if (cmd.indexOf('targets.') === 0 && r && r.plan) { targetPlan = r; render(); }
      return r;
    }, cls);
  }

  /* ---------- where it opens ---------- */
  const VIEWS = { panel: 'In-page panel', sidebar: 'Browser sidebar', page: 'Full page' };

  function setView(next) {
    const tabId = IS_EXT && target ? target.id : null;
    try { chrome.runtime.sendMessage({ ppt: 'set-view', view: next, tabId }, () => void chrome.runtime.lastError); } catch (e) { /* no worker */ }
    if (!IS_EXT) {
      if (next !== 'panel') hide();
      T.setStatus('Toolkit will open in the ' + VIEWS[next].toLowerCase() + '.');
      render();
      return;
    }
    if ((next === 'sidebar' && HOST === 'page') || (next === 'page' && HOST === 'sidebar')) setTimeout(() => window.close(), 250);
    render();
  }

  /* ---------- layout ---------- */
  function header() {
    const kids = [el('b', { textContent: 'Power Play Toolkit' })];
    if (IS_EXT) {
      connEl = el('span', { id: 'ppt-conn', textContent: 'Looking for a game tab...' });
      kids.push(connEl);
    }
    kids.push(el('div', { className: 'sp' }));
    if (!IS_EXT) {
      const pop = el('button', { className: 'ppt-mini', title: 'Open in the browser sidebar', textContent: 'Sidebar' });
      pop.addEventListener('click', () => setView('sidebar'));
      const page = el('button', { className: 'ppt-mini', title: 'Open as a full page', textContent: 'Page' });
      page.addEventListener('click', () => setView('page'));
      kids.push(pop, page);
      const close = el('button', { id: 'ppt-close', textContent: 'x' });
      close.addEventListener('click', () => hide());
      kids.push(close);
    } else if (HOST === 'sidebar') {
      const b = el('button', { className: 'ppt-mini', title: 'Open as a full page', textContent: 'Full page' });
      b.addEventListener('click', () => setView('page'));
      kids.push(b);
    } else {
      const b = el('button', { className: 'ppt-mini', title: 'Open in the browser sidebar', textContent: 'Sidebar' });
      b.addEventListener('click', () => setView('sidebar'));
      kids.push(b);
    }
    return el('div', { id: 'ppt-head' }, kids);
  }

  function mount() {
    hostEl = document.createElement('div');
    hostEl.id = 'ppt-host';
    root = el('div', { id: 'ppt-panel' });
    tabsEl = el('div', { id: 'ppt-tabs' });
    bodyEl = el('div', { id: 'ppt-body' });
    statusEl = el('div', { id: 'ppt-status', textContent: 'Ready.' });
    root.append(header(), tabsEl, bodyEl);
    hostEl.append(el('style', { textContent: CSS }), root, statusEl);
    (document.body || document.documentElement).appendChild(hostEl);
    T.onStatus(applyStatus);
    T.onLog(appendLog);
    renderTabs();
    const cur = T.status();
    if (cur) applyStatus(cur);
  }

  const TABS = [
    ['campaign', 'Campaign'], ['targets', 'Targets'], ['bills', 'Bills'], ['cosponsor', 'Cosponsor'],
    ['scrape', 'Scrape'], ['crawl', 'Crawl'], ['research', 'Research'],
    ['api', 'API'], ['setup', 'Setup']
  ];

  function renderTabs() {
    tabsEl.innerHTML = '';
    TABS.forEach(([k, label]) => {
      const b = el('button', { textContent: label, className: tab === k ? 'on' : '' });
      b.addEventListener('click', () => { tab = k; renderTabs(); });
      tabsEl.appendChild(b);
    });
    render();
  }

  function stateBlock() {
    const st = lastState;
    if (!st) return el('div');
    const kv = el('div', { className: 'ppt-kv' });
    const add = (k, v) => { kv.append(el('span', { textContent: k }), el('span', { textContent: v == null ? '?' : String(v) })); };
    add('Organization', st.org + '%'); add('Recognition', st.nr + '%'); add('Approval', st.approval + '%');
    add('Race page', st.race ? 'yes' : 'no');
    if (st.pac && st.pac.stats && st.pac.stats['Approval Ceiling']) add('Approval ceiling', st.pac.stats['Approval Ceiling']);
    return kv;
  }

  function consoleBox() {
    const c = el('textarea', { id: 'ppt-console', readOnly: true });
    c.value = T.getLog().map(x => '[' + x.ts + '] ' + x.message).join('\n');
    return c;
  }

  function modeRow(current) {
    const wrap = el('div', { className: 'ppt-modes' });
    Object.keys(VIEWS).forEach(k => {
      const b = el('button', { className: 'ppt-mini' + (current === k ? ' on' : ''), textContent: VIEWS[k] });
      b.addEventListener('click', () => setView(k));
      wrap.appendChild(b);
    });
    return wrap;
  }

  function render() {
    if (!bodyEl) return;
    bodyEl.innerHTML = '';

    if (tab === 'campaign') {
      bodyEl.append(el('p', { textContent: 'Reads the three campaign bars, extracts each action\'s cap from its own card text, prices every action through the game, then spends until the target is met.' }));
      bodyEl.append(stateBlock());
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Analyze caps + prices', 'campaign.report'),
        act('Campaignmaxx', 'campaign.maxx', null, 'green')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Race plan (primary/election)', 'campaign.racePlan', null, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'targets') {
      bodyEl.append(el('p', { textContent: 'County sweep: one identical record for every county in the race (name, type, population, region, lean, district, county votes, party turnout, unaffiliated turnout/persuasion/share) plus the game\'s live price and expected votes for a rally, a canvass, the district canvass and a TV ad in that county. Quoting is read-only; nothing is spent.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Sweep counties', 'targets.scan'),
        act('Rank targets', 'targets.plan', null, 'green')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Export JSON to repo', 'targets.export', null, 'alt')
      ]));
      if (targetPlan && targetPlan.plan) {
        const groups = [['rally', 'Rally -> recognition'], ['canvass', 'Canvass -> organization'],
          ['district_canvass', 'District canvass -> organization'], ['ad', 'TV ad -> approval']];
        for (const g of groups) {
          const rows = (targetPlan.plan[g[0]] || []).slice(0, 8);
          bodyEl.append(el('h4', { textContent: g[1] + ' (cheapest first)' }));
          if (!rows.length) { bodyEl.append(el('p', { textContent: 'no priced rows' })); continue; }
          const tbl = el('table', { className: 'ppt-tbl' });
          rows.forEach(r => {
            const tr = el('tr');
            tr.append(
              el('td', { textContent: r.label }),
              el('td', { textContent: r.votes == null ? '?' : r.votes.toLocaleString() }),
              el('td', { textContent: r.cost_per_vote == null ? '?' : '$' + r.cost_per_vote.toFixed(2) })
            );
            tbl.append(tr);
          });
          bodyEl.append(tbl);
        }
        const c = targetPlan.counts || {};
        bodyEl.append(el('p', { textContent: 'Counties: ' + (c.counties || 0) + ' swept, ' + (c.with_quotes || 0) + ' priced, ' + (c.incomplete || 0) + ' with a missing field.' }));
      }
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'bills') {
      bodyEl.append(el('p', { textContent: 'Pulls every bill in the open chamber, reads its approval effect, votes Yes on the ones that help. Finished bills are remembered and skipped.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('List bills', 'bills.list'),
        act('Approvalmaxx (vote yes)', 'bills.approvalmaxx', { dryRun: false }, 'green')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Dry run', 'bills.approvalmaxx', { dryRun: true }, 'alt'),
        act('Clear passover list', 'bills.reset', null, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'cosponsor') {
      bodyEl.append(el('p', { textContent: 'Free mode: other-party bills only. Regular mode: every bill. S bills = chamber 1, HR bills = chamber 2.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Run cosponsor', 'cosponsor.run', null, 'green'),
        act('Toggle free/regular', 'cosponsor.toggle', null, 'alt')
      ]));
      T.getSettings().then(s => {
        if (tab !== 'cosponsor' || !bodyEl.firstChild) return;
        bodyEl.insertBefore(el('p', { textContent: 'Mode now: ' + s.cosponsorMode }), bodyEl.firstChild);
      });
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'scrape') {
      bodyEl.append(el('p', { textContent: 'Sends the server HTML of pages to the references repo as view-source_*.txt, plus sitemap.json. Bills and corp pages keep progress lists.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Scrape this page', 'scrape.page'),
        act('Scrape bills (chamber)', 'scrape.bills'),
        act('Scrape corp (8 pages)', 'scrape.corp', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Core page set', 'scrape.set', { set: 'core' }, 'alt'),
        act('Bills page set', 'scrape.set', { set: 'bills' }, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'crawl') {
      bodyEl.append(el('p', { textContent: 'Full-site crawl into the repo: every directory is paginated, each page saved as raw server HTML as view-source_*.txt, resumable through sitemap.json. Plan first to see what the repo is missing.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Plan (what is missing)', 'collect.plan'),
        act('Crawl everything', 'collect.all', null, 'green')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('This page', 'collect.page'),
        act('Core pages', 'collect.core', null, 'alt'),
        act('Bills', 'collect.bills', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Players', 'collect.people', null, 'alt'),
        act('States + parties', 'collect.gov', null, 'alt'),
        act('Elections', 'collect.elections', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Corporations', 'collect.corps', null, 'alt'),
        act('API snapshots', 'collect.api', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Cancel', 'collect.cancel', null, 'alt'),
        act('Clear resume state', 'collect.reset', null, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'research') {
      bodyEl.append(el('p', { textContent: 'Read-only research scans, folded in from the retired dashboard. Datasets land in data/ of the same repo: states, players, active-bills, accounts.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('State overview scan', 'states.overview'),
        act('Open-election scan', 'states.elections', null, 'green')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Player archive (1001+)', 'players.run', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Floor-bill analysis', 'floor.analyze'),
        act('Vote to best Record', 'floor.autoVote', null, 'green')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Stop voting', 'floor.stop', null, 'alt'),
        act('Account scan (this page)', 'accounts.scan', null, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'api') {
      bodyEl.append(el('p', { textContent: 'Bot API (read-only). Needs the key from Account -> API Keys, pasted in Setup.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Tick', 'api.tick'),
        act('Open elections', 'api.elections', { status: 'open' }),
        act('Find all elections', 'api.electionsAll', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        act('Scrape players (API)', 'api.players', null, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'setup') {
      bodyEl.append(el('p', { textContent: 'GitHub token + repo go to the extension settings (never into the repo). Bot API key is optional.' }));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        button('Open settings page', () => { chrome.runtime.sendMessage({ ppt: 'open-options' }); }),
        act('Check GitHub token', 'github.whoami', null, 'alt')
      ]));
      bodyEl.append(el('div', { className: 'ppt-row' }, [
        button('Open updater', () => { chrome.runtime.sendMessage({ ppt: 'open-updater' }); }, 'alt'),
        button('Reload page', () => {
          if (IS_EXT) { if (target) chrome.tabs.reload(target.id); }
          else location.reload();
        }, 'alt')
      ]));
      bodyEl.append(el('h4', { textContent: 'Where it opens' }));
      T.getSettings().then(s => {
        if (tab !== 'setup') return;
        bodyEl.append(modeRow(s.view || 'panel'));
        bodyEl.append(el('p', { textContent: 'The toolbar icon follows this: sidebar keeps the game page visible next to it, page opens a tab, panel floats on the game page.' }));
      });
      bodyEl.append(el('h4', { textContent: 'Console' }), consoleBox());
    }
  }

  function hide() {
    if (IS_EXT) { window.close(); return; }
    visible = false;
    if (hostEl) hostEl.style.display = 'none';
  }

  function toggle() {
    if (!hostEl) mount();
    visible = !visible;
    hostEl.style.display = visible ? '' : 'none';
    if (!visible) return;
    T.getSettings().then(() => render());
    invoke('campaign.state')
      .then(st => { lastState = st; if (tab === 'campaign') render(); })
      .catch(() => {});
  }

  if (IS_EXT) {
    chrome.runtime.onMessage.addListener(msg => {
      if (!msg || msg.ppt !== 'evt') return;
      if (msg.type === 'status') applyStatus(msg.payload || { text: '' });
      if (msg.type === 'log') appendLog(msg.payload || { ts: '', message: '' });
    });
    const refresh = () => updateConn();
    try {
      chrome.tabs.onActivated.addListener(refresh);
      chrome.tabs.onUpdated.addListener((id, info) => { if (info.status === 'complete') refresh(); });
      chrome.tabs.onRemoved.addListener(refresh);
    } catch (e) { /* tabs API unavailable */ }

    mount();
    updateConn();
    invoke('campaign.state')
      .then(st => { if (st) { lastState = st; if (tab === 'campaign') render(); } })
      .catch(() => {});
  } else {
    chrome.runtime.onMessage.addListener(msg => {
      if (msg && msg.ppt === 'toggle') toggle();
    });
    window.addEventListener('keydown', e => {
      if (e.altKey && e.key.toLowerCase() === 'p' && e.shiftKey) toggle();
    });
  }
})();

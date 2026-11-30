/* Power Play Toolkit - panel UI.
   Same shape as Madigan's panel: one toolbar click toggles it, X hides it,
   everything runs from buttons and reports into the console box. */
(function () {
  'use strict';
  if (window.__pptUI) return;
  window.__pptUI = true;
  const T = window.PPT;
  let host, root, visible = false, tab = 'campaign';

  const CSS = `
  #ppt-panel{position:fixed;top:14px;right:14px;width:396px;max-height:calc(100vh - 28px);z-index:2147483000;
    background:#0f172a;color:#e2e8f0;border:1px solid #334155;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.45);
    font:12px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-direction:column;overflow:hidden}
  #ppt-panel *{box-sizing:border-box}
  #ppt-head{display:flex;align-items:center;gap:8px;padding:9px 11px;background:#111c33;border-bottom:1px solid #24334f}
  #ppt-head b{color:#7dd3fc;font-size:13px;letter-spacing:.2px}
  #ppt-head .sp{flex:1}
  #ppt-close{background:none;border:0;color:#94a3b8;font-size:16px;cursor:pointer;line-height:1}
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
  .ppt-kv{display:grid;grid-template-columns:auto 1fr;gap:2px 8px;margin-bottom:8px;color:#cbd5e1}
  .ppt-kv span:nth-child(odd){color:#94a3b8}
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
      try { await fn(); } catch (e) { T.setStatus(e.message || String(e), true); }
      b.disabled = false;
    });
    return b;
  }

  function panel() {
    host = document.createElement('div');
    host.id = 'ppt-host';
    const style = el('style', { textContent: CSS });
    root = el('div', { id: 'ppt-panel' });
    const head = el('div', { id: 'ppt-head' }, [
      el('b', { textContent: 'Power Play Toolkit' }), el('div', { className: 'sp' }),
      el('button', { id: 'ppt-close', textContent: 'x' })
    ]);
    const tabs = el('div', { id: 'ppt-tabs' });
    const body = el('div', { id: 'ppt-body' });
    const status = el('div', { id: 'ppt-status', textContent: 'Ready.' });
    root.append(head, tabs, body);
    host.append(style, root, status);
    document.documentElement.appendChild(host);
    head.querySelector('#ppt-close').addEventListener('click', () => { visible = false; host.style.display = 'none'; });
    root._tabs = tabs; root._body = body; root._status = status;
    T.onStatus(s => { status.textContent = s.text; status.className = s.error ? 'err' : ''; });
    T.onLog(entry => { const c = root.querySelector('#ppt-console'); if (c) { c.value += '[' + entry.ts + '] ' + entry.message + '\n'; c.scrollTop = c.scrollHeight; } });
    renderTabs();
  }

  const TABS = [
    ['campaign', 'Campaign'], ['bills', 'Bills'], ['cosponsor', 'Cosponsor'],
    ['scrape', 'Scrape'], ['api', 'API'], ['setup', 'Setup']
  ];

  function renderTabs() {
    const tabs = root._tabs;
    tabs.innerHTML = '';
    TABS.forEach(([k, label]) => {
      const b = el('button', { textContent: label, className: tab === k ? 'on' : '' });
      b.addEventListener('click', () => { tab = k; renderTabs(); render(); });
      tabs.appendChild(b);
    });
    render();
  }

  function stateBlock() {
    const st = window.__pptLastState;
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

  function render() {
    const body = root._body;
    body.innerHTML = '';
    if (tab === 'campaign') {
      body.append(el('p', { textContent: 'Reads the three campaign bars, extracts each action\'s cap from its own card text, prices every action through the game, then spends until the target is met.' }));
      body.append(stateBlock());
      body.append(el('div', { className: 'ppt-row' }, [
        button('Analyze caps + prices', async () => {
          const r = await PPTCampaign.report();
          window.__pptLastState = r.state;
          render();
        }),
        button('Campaignmaxx', () => T.run('Campaignmaxx', async () => {
          window.__pptLastState = await PPTCampaign.maxx();
          render();
        }), 'green')
      ]));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Race plan (primary/election)', () => T.run('Race plan', async () => { await PPTCampaign.racePlan(); }), 'alt')
      ]));
      body.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'bills') {
      body.append(el('p', { textContent: 'Pulls every bill in the open chamber, reads its approval effect, votes Yes on the ones that help. Finished bills are remembered and skipped.' }));
      body.append(el('div', { className: 'ppt-row' }, [
        button('List bills', async () => {
          const rows = await PPTBills.collectAllPages(40, (p, n, t) => T.log('Page ' + p + ': ' + n + ' rows (' + t + ')'));
          T.setStatus(rows.length + ' bills found in this chamber.');
        }),
        button('Approvalmaxx (vote yes)', () => T.run('Approvalmaxx', () => PPTBills.approvalMaxx({})), 'green')
      ]));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Dry run', () => T.run('Approvalmaxx dry', () => PPTBills.approvalMaxx({ dryRun: true })), 'alt'),
        button('Clear passover list', async () => {
          await new Promise(r => chrome.storage.local.remove('ppt_bill_state', r));
          T.setStatus('Bill passover list cleared.');
        }, 'alt')
      ]));
      body.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'cosponsor') {
      body.append(el('p', { textContent: 'Free mode: other-party bills only. Regular mode: every bill. S bills = chamber 1, HR bills = chamber 2.' }));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Run cosponsor', () => T.run('Cosponsor', () => PPTCosponsor.run()), 'green'),
        button('Toggle free/regular', async () => {
          const s = await T.getSettings();
          await T.saveSettings({ cosponsorMode: s.cosponsorMode === 'free' ? 'regular' : 'free' });
          render();
        }, 'alt')
      ]));
      T.getSettings().then(s => body.insertBefore(el('p', { textContent: 'Mode now: ' + s.cosponsorMode }), body.firstChild));
      body.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'scrape') {
      body.append(el('p', { textContent: 'Sends the server HTML of pages to the references repo as view-source_*.txt, plus sitemap.json. Bills and corp pages keep progress lists.' }));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Scrape this page', () => T.run('Scrape page', () => PPTScrape.page())),
        button('Scrape bills (chamber)', () => T.run('Scrape bills', () => PPTScrape.bills())),
        button('Scrape corp (8 pages)', () => T.run('Scrape corp', () => PPTScrape.corp()), 'alt')
      ]));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Core page set', () => T.run('Scrape core', () => PPTScrape.set('core')), 'alt'),
        button('Bills page set', () => T.run('Scrape bill set', () => PPTScrape.set('bills')), 'alt')
      ]));
      body.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'api') {
      body.append(el('p', { textContent: 'Bot API (read-only). Needs the key from Account -> API Keys, pasted in Setup.' }));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Tick', async () => { const t = await PPTApi.tick(); T.log(JSON.stringify(t)); T.setStatus('Tick loaded.'); }),
        button('Open elections', () => T.run('Elections', async () => {
          const list = await PPTApi.elections({ status: 'open' });
          T.log('Open elections: ' + (Array.isArray(list) ? list.length : 0));
          T.log(JSON.stringify(list).slice(0, 4000));
          T.setStatus('Open elections written to console.');
        })),
        button('Find all elections', () => T.run('Elections all', async () => {
          const list = await PPTApi.elections({});
          T.log('Elections returned: ' + (Array.isArray(list) ? list.length : 0));
          const file = 'api/elections/' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
          await PPTGit.putJson(file, list, 'Elections snapshot');
          T.setStatus('Saved ' + file);
        }), 'alt')
      ]));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Scrape players (API)', () => T.run('Players', async () => {
          const users = await PPTApi.scrapePlayers((u, i, n) => { if (i % 10 === 0) T.setStatus('Players ' + i + '/' + n); });
          const file = 'api/users/' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
          await PPTGit.putJson(file, users, 'Player snapshot');
          T.setStatus('Saved ' + users.length + ' players to ' + file);
        }), 'alt')
      ]));
      body.append(el('h4', { textContent: 'Console' }), consoleBox());
    }

    if (tab === 'setup') {
      body.append(el('p', { textContent: 'GitHub token + repo go to the extension settings (never into the repo). Bot API key is optional.' }));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Open settings page', () => { chrome.runtime.sendMessage({ ppt: 'open-options' }); }),
        button('Check GitHub token', () => T.run('GitHub check', async () => {
          const me = await PPTGit.whoami();
          T.setStatus('GitHub: ' + me.login);
        }), 'alt')
      ]));
      body.append(el('div', { className: 'ppt-row' }, [
        button('Open updater', () => { chrome.runtime.sendMessage({ ppt: 'open-updater' }); }, 'alt'),
        button('Reload page', () => location.reload(), 'alt')
      ]));
      body.append(el('h4', { textContent: 'Console' }), consoleBox());
    }
  }

  function toggle() {
    if (!host) panel();
    visible = !visible;
    host.style.display = visible ? '' : 'none';
    if (visible) {
      T.getSettings().then(() => render());
      PPTCampaign.readState().then(st => { window.__pptLastState = st; if (tab === 'campaign') render(); }).catch(() => {});
    }
  }

  chrome.runtime.onMessage.addListener(msg => {
    if (msg && msg.ppt === 'toggle') toggle();
  });

  window.addEventListener('keydown', e => {
    if (e.altKey && e.key.toLowerCase() === 'p' && e.shiftKey) toggle();
  });
})();

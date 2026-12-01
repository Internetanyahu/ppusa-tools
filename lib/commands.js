/* Power Play Toolkit - command registry.
   Every tool action lives here, so the same code runs whichever home the toolkit
   is shown in: floating on the game page (inline), the browser side panel
   (panel.html) or a full page tab (toolkit.html). Extension pages have no access
   to the game page, so they send {ppt:'cmd'} to the content script and get the
   result back; status and console lines are broadcast to them as they happen. */
(function () {
  'use strict';
  if (window.PPTCommand) return;
  const T = window.PPT;

  function stamp() { return new Date().toISOString().replace(/[:.]/g, '-'); }

  function clearBillState() {
    return new Promise(resolve => {
      try { chrome.storage.local.remove('ppt_bill_state', resolve); } catch (e) { resolve(); }
    });
  }

  const CMD = {
    /* ---------- campaign ---------- */
    'campaign.state': () => PPTCampaign.readState(),
    'campaign.report': () => PPTCampaign.report(),
    'campaign.maxx': () => PPTCampaign.maxx(),
    'campaign.racePlan': () => PPTCampaign.racePlan(),

    /* ---------- bills ---------- */
    'bills.list': async () => {
      const rows = await PPTBills.collectAllPages(40, (p, n, t) => T.log('Page ' + p + ': ' + n + ' rows (' + t + ')'));
      T.setStatus(rows.length + ' bills found in this chamber.');
      return { count: rows.length };
    },
    'bills.approvalmaxx': a => PPTBills.approvalMaxx({ dryRun: !!(a && a.dryRun) }),
    'bills.reset': async () => {
      await clearBillState();
      T.setStatus('Bill passover list cleared.');
      return { ok: true };
    },

    /* ---------- cosponsor ---------- */
    'cosponsor.run': () => PPTCosponsor.run(),
    'cosponsor.toggle': async () => {
      const s = await T.getSettings();
      const mode = s.cosponsorMode === 'free' ? 'regular' : 'free';
      await T.saveSettings({ cosponsorMode: mode });
      T.setStatus('Cosponsor mode: ' + mode);
      return { mode };
    },

    /* ---------- scrape ---------- */
    'scrape.page': () => PPTScrape.page(),
    'scrape.bills': () => PPTScrape.bills(),
    'scrape.corp': () => PPTScrape.corp(),
    'scrape.set': a => PPTScrape.set((a && a.set) || 'core'),

    /* ---------- bot API ---------- */
    'api.tick': async () => {
      const tick = await PPTApi.tick();
      T.log(JSON.stringify(tick));
      T.setStatus('Tick loaded.');
      return tick;
    },
    'api.elections': async a => {
      const list = await PPTApi.elections({ status: (a && a.status) || 'open' });
      T.log('Elections: ' + (Array.isArray(list) ? list.length : 0));
      T.log(JSON.stringify(list).slice(0, 4000));
      T.setStatus('Elections written to the console.');
      return Array.isArray(list) ? { count: list.length } : list;
    },
    'api.electionsAll': async () => {
      const list = await PPTApi.elections({});
      T.log('Elections returned: ' + (Array.isArray(list) ? list.length : 0));
      const file = 'api/elections/' + stamp() + '.json';
      await PPTGit.putJson(file, list, 'Elections snapshot');
      T.setStatus('Saved ' + file);
      return { file, count: Array.isArray(list) ? list.length : null };
    },
    'api.players': async () => {
      const users = await PPTApi.scrapePlayers((u, i, n) => { if (i % 10 === 0) T.setStatus('Players ' + i + '/' + n); });
      const file = 'api/users/' + stamp() + '.json';
      await PPTGit.putJson(file, users, 'Player snapshot');
      T.setStatus('Saved ' + users.length + ' players to ' + file);
      return { file, count: users.length };
    },

    /* ---------- github ---------- */
    'github.whoami': async () => {
      const me = await PPTGit.whoami();
      T.setStatus('GitHub: ' + me.login);
      return me;
    }
  };

  /* Results cross a message boundary, so drop anything that cannot be serialised. */
  function plain(value) {
    if (value == null) return null;
    try { return JSON.parse(JSON.stringify(value)); } catch (e) { return null; }
  }

  async function run(cmd, args) {
    const fn = CMD[cmd];
    if (!fn) return { ok: false, error: 'Unknown command: ' + cmd };
    try { return { ok: true, result: plain(await fn(args || {})) }; }
    catch (e) { return { ok: false, error: (e && e.message) ? e.message : String(e) }; }
  }

  /* In-page callers get the value or an exception, exactly like a direct call. */
  window.PPTCommand = {
    run(cmd, args) {
      return run(cmd, args).then(r => { if (!r.ok) throw new Error(r.error); return r.result; });
    },
    has: cmd => !!CMD[cmd]
  };

  /* ---------- extension side panel / full page tab ---------- */
  function broadcast(type, payload) {
    try {
      chrome.runtime.sendMessage({ ppt: 'evt', type, payload }, () => {
        /* No receiver (no extension page open) is normal; reading lastError keeps it quiet. */
        void chrome.runtime.lastError;
      });
    } catch (e) { /* context invalidated */ }
  }
  T.onStatus(s => broadcast('status', s));
  T.onLog(entry => broadcast('log', entry));

  chrome.runtime.onMessage.addListener((msg, sender, respond) => {
    if (!msg || typeof msg !== 'object' || !msg.ppt) return;
    if (msg.ppt === 'ping') {
      respond({ ok: true, path: location.pathname + location.search, title: document.title });
      return true;
    }
    if (msg.ppt === 'cmd') {
      run(msg.cmd, msg.args).then(respond);
      return true;
    }
  });
})();

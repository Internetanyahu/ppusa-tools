/* Power Play Toolkit - Bot API client.
   Read-only JSON from https://powerplayusa.net/api/v1 with the key the user
   creates on the Account page. Rate limits: 20/min standard, 120/min premium.
   We self-throttle to 18 req/min and honour Retry-After. */
(function () {
  'use strict';
  const T = window.PPT;
  const BASE = '/api/v1';

  let lastCall = 0;
  const MIN_GAP = 3400;   // ~17.6 requests a minute

  async function call(path, params) {
    const s = await T.getSettings();
    if (!s.apiKey) throw new Error('No Bot API key set. Account -> API Keys, then paste it in Settings.');
    const wait = Math.max(0, MIN_GAP - (Date.now() - lastCall));
    if (wait) await T.sleep(wait);
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    lastCall = Date.now();
    const res = await fetch(BASE + path + qs, {
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'X-API-Key': s.apiKey, Accept: 'application/json' }
    });
    if (res.status === 429) {
      const after = parseInt(res.headers.get('Retry-After') || '60', 10);
      T.log('Rate limited; waiting ' + after + 's.', 'warn');
      await T.sleep(after * 1000);
      return call(path, params);
    }
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.error) {
      throw new Error((json && json.error) || ('API HTTP ' + res.status));
    }
    return json.data !== undefined ? json.data : json;
  }

  /* Player ids visible in the politicians directory (the API has no list endpoint). */
  async function playerIdsFromDirectory() {
    const { doc } = await T.fetchHtml('/national/politicians');
    const ids = new Set();
    for (const a of doc.querySelectorAll('a[href^="/users/"]')) {
      const m = /^\/users\/(\d+)/.exec(a.getAttribute('href') || '');
      if (m) ids.add(m[1]);
    }
    return Array.from(ids);
  }

  async function scrapePlayers(onOne) {
    const ids = await playerIdsFromDirectory();
    T.log('Directory lists ' + ids.length + ' players.');
    const users = [];
    for (let i = 0; i < ids.length; i++) {
      try {
        const u = await call('/users/' + ids[i]);
        users.push(u);
        if (onOne) onOne(u, i + 1, ids.length);
      } catch (e) {
        T.log('users/' + ids[i] + ': ' + e.message, 'warn');
      }
    }
    return users;
  }

  async function elections(filter) {
    const params = {};
    if (filter && filter.state) params.state = filter.state;
    if (filter && filter.status) params.status = filter.status;
    return call('/elections', params);
  }

  async function election(id) { return call('/elections/' + id); }
  async function states() { return call('/states'); }
  async function parties() { return call('/parties'); }
  async function tick() { return call('/tick'); }

  window.PPTApi = { call, scrapePlayers, playerIdsFromDirectory, elections, election, states, parties, tick };
})();

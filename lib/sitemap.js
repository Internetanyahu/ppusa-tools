/* Power Play Toolkit - sitemap.
   The reference pages each tool needs, and the exact filename convention the
   references repo already uses: view-source_https___powerplayusa.net_<path>.txt
   (slashes become underscores, no query string). Scrape page writes these. */
(function () {
  'use strict';
  const T = window.PPT;
  const HOST = 'powerplayusa.net';

  function fileName(url) {
    let u;
    try { u = new URL(url, location.origin); } catch (e) { return null; }
    if (u.hostname.indexOf(HOST) < 0) return null;
    let p = u.pathname.replace(/\/+$/, '');
    if (!p) p = '/';
    return 'view-source_https___' + HOST + p.replace(/\//g, '_') + '.txt';
  }

  /* Static sets. {id} placeholders are filled from the current page. */
  const SETS = {
    core: [
      '/', '/outreach', '/notifications', '/account',
      '/chambers/1', '/chambers/2', '/elections/overview',
      '/national/politicians', '/users/{userId}', '/primaries/{primaryId}'
    ],
    bills: ['/chambers/1', '/chambers/2', '/chambers/1/committees', '/chambers/2/committees'],
    corp: [
      '/corporations/{corpId}/overview', '/corporations/{corpId}/settings',
      '/corporations/{corpId}/production', '/corporations/{corpId}/commodities',
      '/corporations/{corpId}/research', '/corporations/{corpId}/contracts',
      '/corporations/{corpId}/board', '/corporations/{corpId}/finance'
    ]
  };

  function ctx() {
    const m = {
      corpId: (/\/corporations\/(\d+)/.exec(location.pathname) || [])[1],
      userId: (/\/users\/(\d+)/.exec(location.pathname) || [])[1],
      primaryId: (/\/primaries\/(\d+)/.exec(location.pathname) || [])[1],
      chamber: (/\/chambers\/(\d+)/.exec(location.pathname) || [])[1]
    };
    return m;
  }

  function expand(list) {
    const c = ctx();
    return list
      .map(p => p.replace('{corpId}', c.corpId || '').replace('{userId}', c.userId || '').replace('{primaryId}', c.primaryId || ''))
      .filter(p => !/\{/.test(p));
  }

  function pagesFor(setName) {
    return expand(SETS[setName] || []);
  }

  window.PPTSitemap = { fileName, pagesFor, sets: SETS, ctx, host: HOST };
})();

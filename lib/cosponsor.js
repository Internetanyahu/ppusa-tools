/* Power Play Toolkit - cosponsor.
   Free mode cosponsors only bills from the other party; regular mode cosponsors
   every bill that still accepts cosponsors. S bills live in chamber 1, HR in 2.
   Party identity comes from the header's own state-party link, so no API key needed. */
(function () {
  'use strict';
  const T = window.PPT;

  function myPartyId() {
    const links = T.qsa('a[href*="/state-parties/"]').map(a => a.getAttribute('href') || '');
    for (const href of links) {
      const m = /\/states\/\d+\/state-parties\/(\d+)/.exec(href);
      if (m) return m[1];
    }
    return null;
  }

  /* sponsor party from the row: bill tables print a link class like text-primary,
     but the JS data has party ids; fall back to the sponsor profile page. */
  async function sponsorPartyOf(row) {
    if (row.sponsorParty && /^\d+$/.test(String(row.sponsorParty))) return String(row.sponsorParty);
    if (!row.sponsorId) return null;
    try {
      const { doc } = await T.fetchHtml('/users/' + row.sponsorId);
      const links = Array.from(doc.querySelectorAll('a[href*="/parties/"]'))
        .map(a => a.getAttribute('href') || '');
      for (const href of links) {
        const m = /\/parties\/(\d+)/.exec(href);
        if (m) return m[1];
      }
    } catch (e) { T.log('Could not read sponsor ' + row.sponsorId + ': ' + e.message, 'warn'); }
    return null;
  }

  function cosponsorMatcher() {
    return ({ label, action, html }) => {
      if (/cosponsor/i.test(label)) return !/withdraw|remove/i.test(label);
      if (/cosponsor/i.test(action)) return true;
      return /cosponsor/i.test(html) && !/withdraw/i.test(html) && /submit/i.test(html);
    };
  }

  async function run() {
    const s = await T.getSettings();
    const mode = s.cosponsorMode === 'free' ? 'free' : 'regular';
    const chamber = (/\/chambers\/(\d+)/.exec(location.pathname) || [])[1];
    if (!chamber) { T.setStatus('Cosponsor: open /chambers/1 (S) or /chambers/2 (HR) first.', true); return; }
    const me = myPartyId();
    T.log('Cosponsor mode: ' + mode + (mode === 'free' ? ' (other-party bills only)' : ' (all bills)') + ', chamber ' + chamber + ', my party id ' + (me || '?'));

    const rows = await PPTBills.collectAllPages(40);
    T.log('Bills found: ' + rows.length);
    let added = 0, considered = 0, skippedParty = 0, skippedState = 0;
    for (const row of rows) {
      if (!row.href) continue;
      if (mode === 'free' && me) {
        const party = await sponsorPartyOf(row);
        if (party && party !== me) { skippedParty++; continue; }
        if (!party) T.log('Party unknown for "' + (row.title || '').slice(0, 50) + '" - treating as own party and skipping in free mode.', 'warn');
        if (!party) { skippedParty++; continue; }
      }
      considered++;
      let info;
      try { info = await PPTBills.inspectBill(row.href); } catch (e) { T.log('Bill ' + row.href + ': ' + e.message, 'warn'); continue; }
      if (info.finished) { skippedState++; continue; }
      if (/already a cosponsor|you cosponsor/i.test(T.clean(info.doc.body ? info.doc.body.textContent : ''))) { skippedState++; continue; }
      const res = await T.submitMatching(info.doc, info.href, cosponsorMatcher());
      if (!res) { T.log('No cosponsor control on ' + info.href, 'warn'); skippedState++; continue; }
      added++;
      T.setStatus('Cosponsored: ' + (row.title || '').slice(0, 60) + ' (' + added + ')');
      await T.sleep(s.delayMs || 1200);
    }
    T.setStatus('Cosponsor done: ' + added + ' added, ' + considered + ' eligible, ' + skippedParty + ' wrong party, ' + skippedState + ' skipped.');
    return { added, considered, skippedParty, skippedState };
  }

  window.PPTCosponsor = { run, myPartyId, sponsorPartyOf };
})();

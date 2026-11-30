/* Power Play Toolkit - service worker.
   The panel lives in the page (content scripts). This worker only toggles it and
   opens the updater page. Same pattern as Madigan so both extensions behave alike. */

const CONTENT_FILES = [
  'lib/core.js', 'lib/github.js', 'lib/api.js', 'lib/sitemap.js',
  'lib/campaign.js', 'lib/bills.js', 'lib/cosponsor.js', 'lib/scraper.js', 'lib/ui.js'
];

async function toggle(tabId) {
  if (tabId == null) return;
  try { await chrome.tabs.sendMessage(tabId, { ppt: 'toggle' }); return; } catch (e) { /* page opened before install/reload */ }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
    setTimeout(() => chrome.tabs.sendMessage(tabId, { ppt: 'toggle' }).catch(() => {}), 300);
  } catch (e) { console.warn('Power Play Toolkit: cannot run on this tab', e); }
}

chrome.action.onClicked.addListener(tab => toggle(tab && tab.id));

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.ppt === 'open-updater') {
    chrome.tabs.create({ url: chrome.runtime.getURL('updater.html') });
    respond && respond({ ok: true });
    return true;
  }
  if (msg.ppt === 'open-options') {
    chrome.runtime.openOptionsPage();
    respond && respond({ ok: true });
    return true;
  }
});

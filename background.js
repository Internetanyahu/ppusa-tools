/* Power Play Toolkit - service worker.
   The toolkit has three homes: floating on the game page (panel), the browser
   side panel (panel.html) and a full page tab (toolkit.html). The `view` setting
   picks what the toolbar icon opens; the panel's own buttons can switch too. The
   tools always run on the game page itself, so this worker only routes. */

const CONTENT_FILES = [
  'lib/core.js', 'lib/github.js', 'lib/api.js', 'lib/sitemap.js',
  'lib/campaign.js', 'lib/bills.js', 'lib/cosponsor.js', 'lib/scraper.js',
  'lib/collect.js', 'lib/states.js', 'lib/players.js', 'lib/floorbills.js', 'lib/accounts.js', 'lib/targets.js',
  'lib/commands.js', 'lib/ui.js'
];

const SIDEBAR_PAGE = 'panel.html';
const TOOLKIT_PAGE = 'toolkit.html';

/* Cached so a toolbar click can open the side panel without an await first:
   chrome.sidePanel.open needs the user gesture to still be live. */
let currentView = 'panel';
function readView() {
  try {
    chrome.storage.local.get('ppt_settings', r => {
      currentView = (r && r.ppt_settings && r.ppt_settings.view) || 'panel';
    });
  } catch (e) { /* storage unavailable */ }
}
readView();
try {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.ppt_settings) {
      currentView = (changes.ppt_settings.newValue && changes.ppt_settings.newValue.view) || 'panel';
    }
  });
} catch (e) { /* no storage events */ }

async function toggle(tabId) {
  if (tabId == null) return;
  try { await chrome.tabs.sendMessage(tabId, { ppt: 'toggle' }); return; } catch (e) { /* page opened before install/reload */ }
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: CONTENT_FILES });
    setTimeout(() => chrome.tabs.sendMessage(tabId, { ppt: 'toggle' }).catch(() => {}), 300);
  } catch (e) { console.warn('Power Play Toolkit: cannot run on this tab', e); }
}

async function openSidebar(tabId) {
  if (!chrome.sidePanel) return openPage();        // Chrome before 114
  try {
    if (tabId != null) await chrome.sidePanel.setOptions({ tabId, path: SIDEBAR_PAGE, enabled: true });
    await chrome.sidePanel.open(tabId != null ? { tabId } : {});
  } catch (e) {
    console.warn('Power Play Toolkit: side panel refused, opening the page instead', e);
    return openPage();
  }
}

async function openPage() {
  const url = chrome.runtime.getURL(TOOLKIT_PAGE);
  try {
    const open = await chrome.tabs.query({ url });
    if (open && open.length) {
      await chrome.tabs.update(open[0].id, { active: true });
      if (open[0].windowId != null) {
        try { await chrome.windows.update(open[0].windowId, { focused: true }); } catch (e) { /* window gone */ }
      }
      return;
    }
  } catch (e) { /* query failed; just create */ }
  await chrome.tabs.create({ url });
}

function show(view, tabId) {
  if (view === 'sidebar') return openSidebar(tabId);
  if (view === 'page') return openPage();
  return toggle(tabId);
}

async function setView(next, tabId) {
  currentView = next;
  try {
    const r = await chrome.storage.local.get('ppt_settings');
    await chrome.storage.local.set({ ppt_settings: Object.assign({}, (r && r.ppt_settings) || {}, { view: next }) });
  } catch (e) { /* storage unavailable */ }
  if (next !== 'panel') return show(next, tabId);
  return undefined;
}

chrome.action.onClicked.addListener(tab => show(currentView, tab && tab.id));

chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || typeof msg !== 'object' || !msg.ppt) return;
  const tabId = (sender && sender.tab && sender.tab.id != null) ? sender.tab.id : (msg.tabId != null ? msg.tabId : null);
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
  if (msg.ppt === 'open-sidebar') {
    setView('sidebar', tabId);
    respond && respond({ ok: true });
    return true;
  }
  if (msg.ppt === 'open-page') {
    setView('page', tabId);
    respond && respond({ ok: true });
    return true;
  }
  if (msg.ppt === 'set-view') {
    setView(msg.view === 'sidebar' || msg.view === 'page' ? msg.view : 'panel', tabId);
    respond && respond({ ok: true });
    return true;
  }
});

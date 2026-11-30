const $ = id => document.getElementById(id);
const logEl = $('log');
const linkButton = $('link');
const checkButton = $('check');
const applyButton = $('apply');
let busy = false;

const log = message => { logEl.textContent += '\n' + message; logEl.scrollTop = logEl.scrollHeight; };
const short = sha => (sha || '').slice(0, 7);

function setBusy(value) {
  busy = value;
  for (const b of [linkButton, checkButton, applyButton]) b.disabled = value;
}

async function render() {
  $('title').textContent = (DropInUpdater.cfg().label || 'Extension') + ' updates';
  $('version').textContent = 'Installed version v' + chrome.runtime.getManifest().version;
  const info = await DropInUpdater.check();
  const linkStatus = $('linkStatus');
  const updateStatus = $('updateStatus');
  const repoLink = $('repoLink');

  if (repoLink) {
    repoLink.href = info.githubUrl || '#';
    repoLink.style.display = info.error ? 'inline' : 'none';
  }

  linkStatus.className = 'msg' + (info.linked ? ' good' : '');
  linkStatus.textContent = info.linked
    ? (info.permission === 'granted' ? 'Linked. Folder access is active.' : 'Linked. Chrome will ask again when installing an update.')
    : 'Not linked yet.';

  applyButton.disabled = !info.linked;
  if (info.error) {
    updateStatus.className = 'msg error';
    updateStatus.textContent = info.error;
  } else if (!info.linked) {
    updateStatus.className = 'msg';
    updateStatus.textContent = 'Link your Load unpacked folder to compare its files and install updates.';
  } else if (info.permission !== 'granted') {
    updateStatus.className = 'msg';
    updateStatus.textContent = 'Folder linked. Click Install update and allow folder access.';
  } else if (info.updateAvailable) {
    updateStatus.className = 'msg';
    updateStatus.textContent = 'Update available: ' + (info.changedFiles || []).length + ' file(s) differ from GitHub (' + short(info.remoteSha) + ').';
  } else {
    updateStatus.className = 'msg good';
    updateStatus.textContent = 'Installed folder files match the latest GitHub commit.';
  }
  return info;
}

async function installUpdate() {
  if (busy) return;
  setBusy(true);
  try {
    log('Comparing local files with GitHub...');
    const result = await DropInUpdater.apply({ interactive: true });
    if (!result.ok) { log(result.error || 'Update failed.'); return; }
    if (result.reload) {
      log('Updated ' + result.changed.length + ' file(s):\n  ' + result.changed.join('\n  '));
      log('Reloading the extension...');
      setTimeout(() => chrome.runtime.reload(), 700);
      return;
    }
    log('Everything already matches GitHub. Nothing to install.');
    await render();
  } catch (e) {
    log('Update failed: ' + (e && e.message ? e.message : e));
  } finally {
    setBusy(false);
  }
}

linkButton.addEventListener('click', async () => {
  if (busy) return;
  setBusy(true);
  try {
    const name = await DropInUpdater.linkFolder();
    log('Linked folder: ' + name);
  } catch (e) {
    if (e && e.name === 'AbortError') log('Folder selection cancelled.');
    else log('Could not link folder: ' + (e && e.message ? e.message : e));
    setBusy(false);
    await render();
    return;
  }
  setBusy(false);
  await installUpdate();
  if (!busy) await render();
});

checkButton.addEventListener('click', async () => {
  if (busy) return;
  setBusy(true);
  log('Checking GitHub...');
  try {
    const info = await render();
    if (info && !info.error) log(info.updateAvailable ? 'Update available.' : 'Already up to date.');
  } catch (e) {
    log('GitHub check failed: ' + (e && e.message ? e.message : e));
  } finally { setBusy(false); }
});

applyButton.addEventListener('click', installUpdate);

(async () => {
  try {
    const info = await render();
    const auto = new URLSearchParams(location.search).get('apply') === '1';
    if (auto && info && info.linked) {
      if (info.permission === 'granted') installUpdate();
      else log('Click "Install update" and allow folder access when Chrome asks.');
    }
  } catch (e) {
    $('updateStatus').className = 'msg error';
    $('updateStatus').textContent = (e && e.message) || String(e);
  }
})();

const $ = id => document.getElementById(id);
const msg = (text, err) => { const m = $('msg'); m.textContent = text; m.className = err ? 'err' : ''; };

const DEFAULTS = {
  repo: 'Internetanyahu/references',
  branch: 'main',
  githubToken: '',
  apiKey: '',
  cosponsorMode: 'regular',
  campaignTargets: { org: 70, nr: 70, approval: 60 },
  maxActionsPerRun: 60,
  delayMs: 1200
};

function load() {
  chrome.storage.local.get('ppt_settings', r => {
    const s = Object.assign({}, DEFAULTS, r.ppt_settings || {});
    $('repo').value = s.repo || '';
    $('branch').value = s.branch || 'main';
    $('githubToken').value = s.githubToken || '';
    $('apiKey').value = s.apiKey || '';
    $('cosponsorMode').value = s.cosponsorMode || 'regular';
    const t = s.campaignTargets || DEFAULTS.campaignTargets;
    $('tOrg').value = t.org;
    $('tNr').value = t.nr;
    $('tApproval').value = t.approval;
    $('delayMs').value = s.delayMs || 1200;
    $('maxActionsPerRun').value = s.maxActionsPerRun || 60;
  });
}

function collect() {
  return {
    repo: $('repo').value.trim(),
    branch: $('branch').value.trim() || 'main',
    githubToken: $('githubToken').value.trim(),
    apiKey: $('apiKey').value.trim(),
    cosponsorMode: $('cosponsorMode').value,
    campaignTargets: {
      org: Number($('tOrg').value),
      nr: Number($('tNr').value),
      approval: Number($('tApproval').value)
    },
    delayMs: Number($('delayMs').value) || 1200,
    maxActionsPerRun: Number($('maxActionsPerRun').value) || 60
  };
}

$('save').addEventListener('click', () => {
  const s = collect();
  if (!/^[^/\s]+\/[^/\s]+$/.test(s.repo)) { msg('Repository must look like owner/name.', true); return; }
  chrome.storage.local.set({ ppt_settings: s }, () => msg('Saved.'));
});

$('test').addEventListener('click', async () => {
  const s = collect();
  const out = [];
  if (!s.githubToken) out.push('No GitHub token.');
  else {
    try {
      const res = await fetch('https://api.github.com/user', {
        headers: { Authorization: 'Bearer ' + s.githubToken, Accept: 'application/vnd.github+json' }
      });
      const j = await res.json();
      out.push(res.ok ? 'GitHub OK as ' + j.login : 'GitHub failed: ' + (j.message || res.status));
      if (res.ok) {
        const r2 = await fetch('https://api.github.com/repos/' + s.repo, {
          headers: { Authorization: 'Bearer ' + s.githubToken, Accept: 'application/vnd.github+json' }
        });
        out.push(r2.ok ? 'Repo ' + s.repo + ' reachable.' : 'Repo ' + s.repo + ' failed: ' + r2.status);
      }
    } catch (e) { out.push('GitHub error: ' + e.message); }
  }
  if (!s.apiKey) out.push('No Bot API key.');
  else {
    try {
      const res = await fetch('https://powerplayusa.net/api/v1/tick', { headers: { 'X-API-Key': s.apiKey } });
      out.push(res.ok ? 'Bot API OK.' : 'Bot API failed: HTTP ' + res.status);
    } catch (e) { out.push('Bot API error: ' + e.message); }
  }
  msg(out.join(' '), out.some(x => /failed|error|No /.test(x)));
});

$('updater').addEventListener('click', () => chrome.tabs.create({ url: 'updater.html' }));

load();

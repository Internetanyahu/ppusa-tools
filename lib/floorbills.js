/* Power Play Toolkit - floor bills.
   From the PPUSA Research Dashboard: reads the chamber's floorBillsData, fetches each
   bill detail page, parses every vote button's tooltip (Record / Showing up impact) and
   picks the highest-Record option; optionally votes them, resuming across page loads. */
(function () {
  'use strict';
  if (window.PPTFloorBills) return;
  const T = window.PPT;
  const JOB = 'ppt_bill_vote_job';
  const ANALYSIS = 'ppt_bill_analysis';
  const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

  const voteRank = value => ({ '1': 3, '0': 2, '2': 1 }[String(value)] || 0);
  const saveJson = (key, value) => new Promise(r => { try { chrome.storage.local.set({ [key]: value }, r); } catch (e) { r(); } });
  const loadJson = key => new Promise(r => { try { chrome.storage.local.get(key, v => r(v && v[key])); } catch (e) { r(null); } });

  function floorDataFromDocument() {
    for (const script of document.querySelectorAll('script')) {
      const m = (script.textContent || '').match(/(?:window\.)?floorBillsData\s*=\s*(\[[\s\S]*?\]);/);
      if (m) {
        try { return JSON.parse(m[1]); }
        catch (e) { throw new Error('Could not parse floorBillsData: ' + e.message); }
      }
    }
    return null;
  }

  function parseImpact(button) {
    const tooltip = button.getAttribute('title') || '';
    const lines = tooltip.split(/\r?\n/).map(T.clean).filter(Boolean);
    const record = tooltip.match(/to your Record\s*([+-]?\d+(?:\.\d+)?)/i);
    const show = tooltip.match(/Showing up:\s*([+-]?\d+(?:\.\d+)?)/i);
    const relation = tooltip.match(/\b(with|against)\s+([^.\r\n]+)/i);
    const metrics = {};
    for (const line of lines) {
      const m = line.match(/^(.+?):\s*([+-]?\d+(?:\.\d+)?)(?:\s|$)/);
      if (m) metrics[T.clean(m[1])] = Number(m[2]);
    }
    return {
      choice: String(button.value),
      label: T.clean(button.textContent),
      recordDelta: record ? Number(record[1]) : null,
      showingUpDelta: show ? Number(show[1]) : null,
      metrics,
      stateRelation: relation ? relation[1].toLowerCase() : null,
      stateName: relation ? T.clean(relation[2]) : null,
      tooltip
    };
  }

  function parseBillDetail(html, bill, chamber) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const form = Array.from(doc.querySelectorAll('form')).find(f => f.querySelector('button[name="vote"]'));
    const buttons = form ? Array.from(form.querySelectorAll('button[name="vote"]')).map(parseImpact) : [];
    const selected = form ? form.querySelector('button[name="vote"].ppusa-your-vote') : null;
    const currentChoice = selected ? String(selected.value)
      : (bill.user_voted && bill.user_vote != null ? String(bill.user_vote) : null);
    const currentImpact = buttons.find(x => x.choice === currentChoice) || null;
    const best = buttons.filter(x => Number.isFinite(x.recordDelta))
      .sort((a, b) => b.recordDelta - a.recordDelta ||
        ((b.showingUpDelta == null ? -Infinity : b.showingUpDelta) - (a.showingUpDelta == null ? -Infinity : a.showingUpDelta)) ||
        (voteRank(b.choice) - voteRank(a.choice)))[0] || null;
    const statusRow = Array.from(doc.querySelectorAll('tr')).find(row => /^Status$/i.test(T.clean((row.querySelector('th') || {}).textContent)));
    return {
      resolution: bill.resolution || '',
      number: bill.resolution || '',
      title: bill.title || T.clean((doc.querySelector('h1,h2') || {}).textContent) || '',
      url: new URL(bill.title_link, location.origin).href,
      chamber,
      sponsor: bill.sponsor || '',
      sponsorId: bill.sponsor_id == null ? null : bill.sponsor_id,
      sponsorParty: bill.sponsor_party_class || '',
      step: bill.step || '',
      hoursRemaining: bill.hours == null ? null : bill.hours,
      votesYes: bill.votes_yes == null ? null : bill.votes_yes,
      votesNo: bill.votes_no == null ? null : bill.votes_no,
      userVoted: currentChoice !== null,
      currentChoice,
      currentVote: currentImpact,
      choices: buttons,
      bestChoice: best,
      status: T.clean((statusRow && statusRow.querySelector('td') || {}).textContent),
      description: (doc.querySelector('meta[name="description"]') || {}).content || '',
      detailCapturedAt: new Date().toISOString()
    };
  }

  async function analyze() {
    const chamber = location.pathname === '/chambers/1' ? 'Senate' : location.pathname === '/chambers/2' ? 'House' : null;
    if (!chamber) throw new Error('Open the Senate or House chamber page before analyzing floor bills.');
    const source = floorDataFromDocument();
    if (!source) {
      const g = await T.readGlobals(['floorBillsData']);
      if (g && Array.isArray(g.floorBillsData)) return runAnalysis(g.floorBillsData, chamber);
      throw new Error('This chamber page did not expose floorBillsData.');
    }
    return runAnalysis(source, chamber);
  }

  async function runAnalysis(source, chamber) {
    if (!source.length) throw new Error('No active floor bills were found on this page.');
    const bills = [];
    const concurrency = 3;
    for (let offset = 0; offset < source.length; offset += concurrency) {
      const group = source.slice(offset, offset + concurrency);
      const records = await Promise.all(group.map(async bill => {
        const url = new URL(bill.title_link, location.origin).href;
        const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
        if (!res.ok) {
          return {
            resolution: bill.resolution || '', title: bill.title || '', url, chamber,
            status: 'Detail unavailable (HTTP ' + res.status + ')',
            userVoted: Boolean(bill.user_voted),
            currentChoice: bill.user_vote == null ? null : String(bill.user_vote),
            choices: [], bestChoice: null
          };
        }
        return parseBillDetail(await res.text(), bill, chamber);
      }));
      bills.push.apply(bills, records);
      T.setStatus('Floor bills: ' + Math.min(offset + concurrency, source.length) + '/' + source.length + ' analyzed.');
      await T.sleep(80);
    }
    const payload = {
      schemaVersion: 1,
      dataset: 'PPUSA active floor bill approval-impact analysis',
      chamber,
      sourceUrl: location.href,
      capturedAt: new Date().toISOString(),
      floorBillCount: source.length,
      crossChamberBillsIncluded: true,
      bills
    };
    const file = 'data/active-bills/' + chamber.toLowerCase() + '-' + stamp() + '.json';
    await PPTGit.putJson(file, payload, 'Floor bill analysis: ' + chamber);
    await PPTGit.putJson('data/active-bills/' + chamber.toLowerCase() + '-latest.json', payload, 'Floor bill analysis: ' + chamber + ' (latest)');
    await saveJson(ANALYSIS, payload);
    const unvoted = bills.filter(b => !b.userVoted).length;
    T.setStatus('Analyzed ' + bills.length + ' floor bills in the ' + chamber + '; ' + unvoted + ' not voted yet.');
    return { file, count: bills.length, unvoted, chamber, bills };
  }

  async function autoVote(includeExisting) {
    const analysis = await loadJson(ANALYSIS);
    if (!analysis || !analysis.bills || !analysis.bills.length) throw new Error('Analyze floor bills first.');
    const chamber = location.pathname === '/chambers/2' ? 'House' : 'Senate';
    if (analysis.chamber !== chamber) throw new Error('Open the same chamber that was analyzed (' + analysis.chamber + ').');
    const queue = analysis.bills
      .filter(b => b.bestChoice && b.bestChoice.recordDelta !== null &&
        (b.currentChoice == null || (includeExisting && String(b.currentChoice) !== String(b.bestChoice.choice))))
      .map(b => ({
        url: b.url, resolution: b.resolution, title: b.title,
        choice: b.bestChoice.choice, choiceLabel: b.bestChoice.label,
        recordDelta: b.bestChoice.recordDelta, attempted: false
      }));
    if (!queue.length) { T.setStatus('All recorded votes already use the highest-Record option.'); return { count: 0 }; }
    const job = { running: true, chamber, queue, index: 0, completed: 0, failed: 0, results: [], startedAt: new Date().toISOString() };
    await saveJson(JOB, job);
    T.setStatus('Voting ' + queue.length + ' floor bills to maximize Record.');
    setTimeout(() => { location.href = queue[0].url; }, 500);
    return { count: queue.length };
  }

  async function resumeVote() {
    const job = await loadJson(JOB);
    if (!job || !job.running) return;
    const item = job.queue[job.index];
    if (!item) {
      job.running = false;
      job.finishedAt = new Date().toISOString();
      await saveJson(JOB, job);
      T.setStatus('Voting finished: ' + job.completed + ' completed, ' + job.failed + ' failed.');
      return;
    }
    const currentPath = location.pathname.replace(/\/$/, '');
    const targetPath = new URL(item.url).pathname.replace(/\/$/, '');
    if (currentPath !== targetPath) return;

    const form = Array.from(document.querySelectorAll('form')).find(f => f.querySelector('button[name="vote"]'));
    const buttons = Array.from(form ? form.querySelectorAll('button[name="vote"]') : []);
    const selected = buttons.find(b => b.classList.contains('ppusa-your-vote'));
    if (selected && String(selected.value) === String(item.choice)) {
      job.completed++;
      job.results.push({ resolution: item.resolution, result: 'voted', choice: item.choiceLabel });
      job.index++;
      await saveJson(JOB, job);
      T.setStatus('Verified ' + job.completed + ' of ' + job.queue.length + ' votes.');
      if (job.queue[job.index]) location.href = job.queue[job.index].url;
      else resumeVote();
      return;
    }
    const target = buttons.find(b => String(b.value) === String(item.choice));
    if (!target || item.attempted) {
      job.failed++;
      job.results.push({ resolution: item.resolution, result: 'failed', reason: !target ? 'Vote option unavailable' : 'Vote was not confirmed after submission' });
      job.index++;
      await saveJson(JOB, job);
      T.log('Skipped ' + item.resolution + '; continuing.', 'warn');
      if (job.queue[job.index]) location.href = job.queue[job.index].url;
      else resumeVote();
      return;
    }
    item.attempted = true;
    await saveJson(JOB, job);
    target.click();
  }

  /* Same-page resume: the worker keeps the job, so a reload mid-run continues. */
  chrome.storage.local.get(JOB, v => {
    const job = v && v[JOB];
    if (job && job.running && /^\/resolutions\/\d+\/?$/.test(location.pathname)) setTimeout(resumeVote, 900);
  });

  window.PPTFloorBills = {
    analyze,
    autoVote,
    resume: resumeVote,
    stop: async () => {
      const job = await loadJson(JOB);
      if (job) { job.running = false; await saveJson(JOB, job); }
      T.setStatus('Floor-bill voting stopped.');
    },
    lastAnalysis: () => loadJson(ANALYSIS)
  };
})();

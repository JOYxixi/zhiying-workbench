((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.historyData = api;
})(globalThis, () => {
  function normalizeProgress(value) {
    if (typeof value !== 'number' && typeof value !== 'string') return null;
    if (typeof value === 'string' && !/^\d+(?:\.\d+)?\s*%?$/.test(value.trim())) return null;
    const number = Number(String(value).trim().replace(/\s*%$/, ''));
    return Number.isFinite(number) && number >= 0 && number <= 100 ? number : null;
  }
  function getJobProgress(job) {
    if (job.status === 'completed') return 100;
    if (job.progressKnown === false) return null;
    const value = normalizeProgress(job.progress);
    // Old records used 0 when the provider omitted its progress field.
    return value === 0 && job.progressKnown !== true ? null : value;
  }
  function groupJobsByBatch(jobs, batches, selected = '', search = '') {
    const query = String(search || '').trim().toLowerCase();
    const byId = new Map((batches || []).map(batch => [batch.id, batch]));
    const groups = new Map();
    for (const job of jobs || []) {
      const id = job.batchId || 'unknown';
      if (selected && selected !== id) continue;
      if (query && ![job.id, job.taskId, job.batchId].some(value => String(value || '').toLowerCase().includes(query))) continue;
      if (!groups.has(id)) groups.set(id, { id, batch: byId.get(id) || null, jobs: [] });
      groups.get(id).jobs.push(job);
    }
    return [...groups.values()].map(group => {
      group.jobs.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return group;
    }).sort((a, b) => String(b.batch?.createdAt || b.jobs[0]?.createdAt || '').localeCompare(String(a.batch?.createdAt || a.jobs[0]?.createdAt || '')));
  }
  function formatTerminalNotification(job) {
    const item = [job.windowLabel ? `[${job.windowLabel}]` : '', job.benchmarkName, job.sku ? `× ${job.sku}` : '', job.color].filter(Boolean).join(' ');
    const platformId = job.taskId || (job.submittedRequest
      ? '未取得（提交结果待核对）'
      : job.status === 'failed' ? '未生成（失败发生在提交视频请求前）' : '未取得');
    const outcome = job.status === 'completed'
      ? `已完成，成片已保存到本地：${job.resultFile || '文件名未记录'}`
      : `生成失败：${job.error || '请查看任务详情'}`;
    return `本地任务 ID：${job.id || '未记录'}\n批次 ID：${job.batchId || '未记录'}\n平台任务 ID：${platformId}\n${item} · ${outcome}`;
  }
  function createFailureWatch(onFailure) {
    let previous = null;
    return { scan(jobs) {
      const current = new Map((jobs || []).map(job => [job.id, job.status]));
      if (previous) for (const job of jobs || []) if (job.status === 'failed' && previous.get(job.id) !== 'failed') onFailure(job);
      previous = current;
    } };
  }
  function createTerminalWatch(onTerminal) {
    let previous = null;
    return { scan(jobs) {
      const current = new Map((jobs || []).map(job => [job.id, job.status]));
      if (previous) for (const job of jobs || []) {
        if (['completed', 'failed'].includes(job.status) && previous.get(job.id) !== job.status) onTerminal(job);
      }
      previous = current;
    } };
  }
  function reportWorkbenchVisibility({window:win,document:doc,now=Date.now}) {
    let last=-Infinity,disposed=false;
    const active=()=>!disposed&&doc.visibilityState==='visible'&&doc.hasFocus();
    function send(openedAt,attempt=0){
      if(!active())return;
      win.fetch('http://127.0.0.1:18765/workbench-visible',{method:'POST',credentials:'omit',headers:{'Content-Type':'text/plain'},body:JSON.stringify({openedAt}),signal:AbortSignal.timeout(2500)})
        .then(response=>{if(!response.ok)throw Error('notifier unavailable');})
        .catch(()=>{if(attempt<2&&active())win.setTimeout(()=>send(openedAt,attempt+1),1000);});
    }
    function entered(){if(!active())return;const at=now();if(at-last<700)return;last=at;send(at);}
    win.addEventListener('focus',entered);win.addEventListener('pageshow',entered);doc.addEventListener('visibilitychange',entered);entered();
    return {dispose(){disposed=true;win.removeEventListener('focus',entered);win.removeEventListener('pageshow',entered);doc.removeEventListener('visibilitychange',entered);}};
  }
  return { groupJobsByBatch, normalizeProgress, getJobProgress, formatTerminalNotification, createFailureWatch, createTerminalWatch, reportWorkbenchVisibility };
});

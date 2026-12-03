(() => {
  'use strict';
  historyData.reportWorkbenchVisibility({ window, document });
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const labels = { queued: '排队中', uploading: '上传素材中', creating: '提交中', submitted: '已提交', processing: '生成中', downloading: '下载中', completed: '已完成', failed: '失败', uncertain: '待核对' };
  const controls = $('.history-controls');
  if (!$('#history-search')) {
    const searchInput = document.createElement('input');
    searchInput.type = 'search'; searchInput.id = 'history-search';
    searchInput.setAttribute('aria-label', '搜索提交 ID');
    searchInput.placeholder = '搜索本地提交 ID、平台任务 ID 或批次 ID';
    searchInput.autocomplete = 'off';
    controls.prepend(searchInput);
  }
  if (!$('#history-refresh')) {
    const refreshButton = document.createElement('button');
    refreshButton.type = 'button'; refreshButton.className = 'btn'; refreshButton.id = 'history-refresh';
    refreshButton.textContent = '刷新进度';
    controls.append(refreshButton);
  }
  if (!$('#history-refresh-status')) {
    const status = document.createElement('p');
    status.id = 'history-refresh-status'; status.className = 'hint'; status.setAttribute('aria-live', 'polite');
    status.textContent = '每 5 秒同步记录；点击刷新进度可立即查询平台。未提供的百分比会明确标注。';
    $('#history-list').before(status);
  }
  let latestState = null, selectedBatch = '', search = '', reading = null;
  const historyPager = archiveData.createPager({ list: $('#history-list'), label: '生成历史', storageKey: 'zhiying-history-pagination-v1', filters: { search: '', filter: '' }, onChange: () => { if (latestState) render(latestState); } });
  selectedBatch = historyPager.filters.filter; search = historyPager.filters.search;
  $('#history-search').value = search;
  const failureBanner = document.createElement('div');
  failureBanner.className = 'failure-banner'; failureBanner.hidden = true;
  failureBanner.innerHTML = '<span id="failure-message"></span><button class="btn small" id="failure-open-history">查看生成历史</button><button class="btn small" id="failure-enable-desktop">开启桌面通知</button>';
  if (window.zhiyingNoticePanel) window.zhiyingNoticePanel.add(failureBanner);
  else $('.topbar').after(failureBanner);
  failureBanner.querySelector('#failure-open-history').onclick = () => {
    const latest = (latestState?.jobs || []).filter(job => job.status === 'failed').at(-1);
    document.querySelector('[data-route="history"]').click();
    if (latest) window.dispatchEvent(new CustomEvent('zhiying:open-history-job', { detail: latest.id }));
  };
  failureBanner.querySelector('#failure-enable-desktop').onclick = async () => { if ('Notification' in window) await Notification.requestPermission(); updateNotificationButton(); };
  function updateNotificationButton() { failureBanner.querySelector('#failure-enable-desktop').hidden = !('Notification' in window) || Notification.permission !== 'default'; }
  updateNotificationButton();
  const failureToast = document.createElement('div'); failureToast.className = 'failure-toast'; failureToast.hidden = true; document.body.append(failureToast);
  let failureToastTimer;
  const terminalWatch = historyData.createTerminalWatch(job => {
    const completed = job.status === 'completed';
    const message = historyData.formatTerminalNotification(job);
    failureToast.textContent = message; failureToast.hidden = false;
    failureToast.classList.toggle('success-toast', completed);
    clearTimeout(failureToastTimer); failureToastTimer = setTimeout(() => { failureToast.hidden = true; }, 12000);
    if ('Notification' in window && Notification.permission === 'granted') {
      const notification = new Notification(completed ? '织影成片已完成' : '织影生成失败', { body: message, tag: `zhiying-job-${job.id}` });
      notification.onclick = () => {
        window.focus();
        document.querySelector(`[data-route="${completed ? 'archive' : 'history'}"]`)?.click();
        window.dispatchEvent(new CustomEvent('zhiying:open-history-job', { detail: job.id }));
        notification.close();
      };
    }
  });
  const overlay = document.createElement('div');
  overlay.className = 'history-overlay';
  overlay.hidden = true;
  overlay.innerHTML = '<div class="history-shade"></div><aside class="history-drawer"><button class="history-close" aria-label="关闭详情">×</button><div id="history-detail"></div></aside>';
  document.body.append(overlay);
  const close = () => { overlay.hidden = true; $('#history-detail').innerHTML = ''; };
  overlay.querySelector('.history-shade').onclick = close;
  overlay.querySelector('.history-close').onclick = close;
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !overlay.hidden) close(); });
  async function copy(value) {
    if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
    const field = document.createElement('textarea'); field.value = value; document.body.append(field); field.select(); document.execCommand('copy'); field.remove();
  }
  function fileBlock(title, file, kind) {
    if (!file) return `<section class="history-section"><h3>${title}</h3><p class="hint">未保存文件</p></section>`;
    const preview = file.exists ? ['image', 'uploadImage'].includes(kind) ? `<img class="history-image" src="${esc(file.url)}" alt="${title}">` : `<video class="history-video" controls preload="metadata" src="${esc(file.url)}"></video>` : '<p class="hint">本地文件已丢失</p>';
    return `<section class="history-section"><h3>${title}</h3>${preview}<div class="history-path"><code>${esc(file.path)}</code><button class="btn small" data-copy-path="${kind}">复制路径</button></div>${file.exists ? `<a class="btn small" href="${esc(file.downloadUrl || file.url)}" download>下载文件</a>` : ''}</section>`;
  }
  async function open(id) {
    overlay.hidden = false;
    $('#history-detail').innerHTML = '<p class="hint">正在读取任务快照…</p>';
    try {
      const response = await fetch(`/api/jobs/${encodeURIComponent(id)}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '读取失败');
      const { job, batch, files } = data;
      const prompt = job.prompt || '';
      const requestText = job.submittedRequest ? JSON.stringify(job.submittedRequest, null, 2) : '';
      const actualMime = job.submittedImageMime || job.imageMime;
      const converted = files.uploadImage && files.uploadImage.path !== files.image?.path;
      const oldPng = job.taskId && !job.submittedImageFile && job.imageMime === 'image/png';
      const formatText = converted ? `原图 ${job.imageMime === 'image/png' ? 'PNG' : 'WebP'}，提交给视频模型前转换为 JPG；两个文件均保留在本地。` : oldPng ? '旧任务直接提交了 PNG；平台只返回通用失败时，无法确定是否由图片格式造成。' : !job.taskId ? `尚未确认提交给视频模型；原图格式为 ${job.imageMime === 'image/png' ? 'PNG' : job.imageMime === 'image/webp' ? 'WebP' : 'JPG'}。` : `实际提交图片格式：${actualMime === 'image/jpeg' ? 'JPG' : actualMime === 'image/png' ? 'PNG' : actualMime === 'image/webp' ? 'WebP' : '未知'}。`;
      $('#history-detail').innerHTML = `<h2>${esc(job.benchmarkName)} × ${esc(job.sku)} ${esc(job.color)}</h2><p class="history-meta"><span class="status-pill ${job.status === 'completed' ? 'ready' : 'warn'}">${esc(labels[job.status] || job.status)}</span> ${esc(new Date(job.createdAt).toLocaleString('zh-CN'))}</p>${job.error ? `<p class="history-error">${esc(job.error)}</p>` : ''}<section class="history-section"><h3>模型与接口</h3><p><b>${esc(batch?.modelName || job.model)}</b></p><p>模型 ID：<code>${esc(job.model)}</code></p><p>视频接口：<code>${esc(batch?.apiEndpoint || '旧记录未保存接口地址')}</code></p><p>${esc(job.seconds || '默认')} 秒 · ${esc(job.aspectRatio || '默认比例')} · ${esc(job.resolution || '默认分辨率')}</p><p>本地任务 ID：<code>${esc(job.id)}</code>${job.taskId ? `<br>平台任务 ID：<code>${esc(job.taskId)}</code>` : ''}</p></section><section class="history-section"><h3>图片提交格式</h3><p class="${oldPng ? 'image-format-warning' : 'hint'}">${esc(formatText)}</p></section><section class="history-section"><h3>提交时的最终提示词 <button class="btn small" id="history-copy-prompt">复制</button></h3><pre class="history-prompt">${esc(prompt)}</pre></section>${fileBlock('提交时的对标视频快照', files.video, 'video')}${fileBlock('原始款式图片快照', files.image, 'image')}${converted ? fileBlock('实际提交给模型的 JPG 图片', files.uploadImage, 'uploadImage') : ''}${files.result ? fileBlock('本地生成成片', files.result, 'result') : ''}<section class="history-section"><h3>发送到模型的请求体 ${requestText ? '<button class="btn small" id="history-copy-request">复制</button>' : ''}</h3>${requestText ? `<pre class="history-prompt history-json">${esc(requestText)}</pre>` : '<p class="hint">这条旧记录没有保存完整请求体；上方保留了提交时的提示词、模型参数和素材快照。未取得平台任务 ID 的记录也可能尚未发出生成请求。</p>'}</section>`;
      $('#history-copy-prompt').onclick = () => copy(prompt);
      if (requestText) $('#history-copy-request').onclick = () => copy(requestText);
      overlay.querySelectorAll('[data-copy-path]').forEach(button => { button.onclick = () => copy(files[button.dataset.copyPath].path); });
    } catch (error) { $('#history-detail').textContent = `读取详情失败：${error.message}`; }
  }
  document.addEventListener('click', event => { const button = event.target.closest('[data-history-job]'); if (button) open(button.dataset.historyJob); });
  window.addEventListener('zhiying:open-history-job', event => { if (event.detail) open(String(event.detail)); });
  function render(state) {
    if (!$('#page-history').classList.contains('active')) return;
    const jobs = state.jobs || [];
    const allGroups = historyData.groupJobsByBatch(jobs, state.batches || []);
    if (selectedBatch && !allGroups.some(group => group.id === selectedBatch)) selectedBatch = '';
    const groups = historyData.groupJobsByBatch(jobs, state.batches || [], selectedBatch, search);
    historyPager.setFilters({ search, filter: selectedBatch });
    const visible = historyPager.paginateGroups(groups);
    const filter = $('#history-batch-filter');
    filter.innerHTML = '<option value="">全部批次</option>' + allGroups.map(group => `<option value="${esc(group.id)}">${esc(group.batch?.modelName || group.batch?.model || '旧批次')} · ${esc(new Date(group.batch?.createdAt || group.jobs[0].createdAt).toLocaleString('zh-CN'))} · ${group.jobs.length} 条</option>`).join('');
    filter.value = selectedBatch;
    const matched = groups.reduce((count, group) => count + group.jobs.length, 0);
    $('#history-count').textContent = `${matched} / ${jobs.length} 条`;
    const html = groups.length ? visible.groups.map(group => `<div class="history-batch"><div class="history-batch-head"><b title="${esc(group.id)}">批次 ${esc(group.id.slice(0, 8))}</b><span>${esc(group.batch?.modelName || group.batch?.model || '旧批次')} · ${esc(new Date(group.batch?.createdAt || group.jobs[0].createdAt).toLocaleString('zh-CN'))} · 本页 ${group.jobs.length} / 共 ${group.totalCount} 条</span></div>${group.jobs.map(job => {
      const progress = historyData.getJobProgress(job);
      const active = ['submitted', 'processing', 'downloading'].includes(job.status);
      const progressText = job.status === 'downloading' ? '生成 100% · 正在下载成片' : progress === null ? active ? '平台未提供百分比' : '' : `${progress}%`;
      return `<button class="history-row" data-history-job="${esc(job.id)}"><span><b>${esc(job.windowLabel ? `[${job.windowLabel}] ` : '')}${esc(job.benchmarkName)} × ${esc(job.sku)} ${esc(job.color)}</b><small>${esc(new Date(job.createdAt).toLocaleString('zh-CN'))} · ${esc(job.model)}</small><small class="history-id">本地提交 ID：${esc(job.id)}</small><small class="history-id">平台任务 ID：${esc(job.taskId || '尚未取得')}</small>${job.error ? `<small class="history-inline-error">${esc(job.error)}</small>` : ''}</span><span class="history-job-status"><span class="status-pill ${job.status === 'completed' ? 'ready' : 'warn'}">${esc(labels[job.status] || job.status)}</span>${progressText ? `<small>${progressText}</small>` : ''}${active && progress !== null ? `<progress max="100" value="${progress}" aria-label="平台生成进度 ${progress}%"></progress>` : ''}${active && job.progressUpdatedAt ? `<small>查询于 ${esc(new Date(job.progressUpdatedAt).toLocaleTimeString('zh-CN'))}</small>` : ''}</span><span class="history-row-arrow">${job.status === 'completed' && job.resultFile ? '查看成片与详情 →' : '查看详情 →'}</span></button>`;
    }).join('')}</div>`).join('') : `<div class="empty empty-compact"><strong>${jobs.length ? '没有符合条件的生成记录' : '还没有生成记录'}</strong><p>${jobs.length ? '可清空提交 ID 或切换到全部批次后重新查看。' : '提交生成任务后，这里会按批次保存提示词、模型和素材快照。'}</p></div>`;
    // Keep focus and scroll stable when polling returns the same visible records.
    const list = $('#history-list'); if (list.innerHTML !== html) list.innerHTML = html;
  }
  function refresh() {
    if (reading) return reading;
    reading = (async () => { try {
      const response = await fetch('/api/state', { cache: 'no-store' }); const state = await response.json();
      if (!response.ok) throw new Error(state.error || '读取失败');
      latestState = state;
      const failures = (state.jobs || []).filter(job => job.status === 'failed');
      terminalWatch.scan(state.jobs || []);
      failureBanner.hidden = !failures.length;
      if (failures.length) {
        const latest = failures.at(-1);
        failureBanner.querySelector('#failure-message').textContent = `${failures.length} 条生成任务失败。最近任务本地 ID：${latest.id}；批次 ID：${latest.batchId || '未记录'}。${latest.error || '请查看详情'}`;
      }
      render(state);
      return true;
    } catch (error) {
      $('#history-refresh-status').textContent = `读取历史失败：${error.message}`;
      if (!latestState) $('#history-list').textContent = '暂时无法读取历史，请点击刷新重试。';
      return false;
    } })().finally(() => { reading = null; });
    return reading;
  }
  $('#history-batch-filter').onchange = event => { selectedBatch = event.target.value; if (latestState) render(latestState); };
  $('#history-search').oninput = event => { search = event.target.value; if (latestState) render(latestState); };
  $('#history-refresh').onclick = async () => {
    const button = $('#history-refresh'), status = $('#history-refresh-status');
    button.disabled = true; button.textContent = '查询进度中…'; status.textContent = '正在向平台查询生成进度…';
    try {
      const response = await fetch('/api/jobs/refresh', { method: 'POST' });
      const result = response.status === 404 ? { fallback: true, checked: 0, errors: [], refreshedAt: new Date().toISOString() } : await response.json();
      if (!response.ok && !result.fallback) throw new Error(result.error || '查询失败');
      if (!await refresh()) return;
      status.textContent = result.fallback
        ? `已读取最新本地状态 ${new Date().toLocaleTimeString('zh-CN')} · 后台持续同步平台进度`
        : `已更新 ${new Date(result.refreshedAt).toLocaleTimeString('zh-CN')} · 查询 ${result.checked} 条生成中任务${result.errors.length ? ` · ${result.errors.length} 条查询异常，保留上次进度` : ''}`;
      window.dispatchEvent(new Event('zhiying:jobs-updated'));
    } catch (error) { status.textContent = `刷新失败：${error.message}`; }
    finally { button.disabled = false; button.textContent = '刷新进度'; }
  };
  window.addEventListener('zhiying:route', event => {
    if (event.detail.route === 'history') { if (latestState) render(latestState); refresh(); }
  });
  window.addEventListener('zhiying:jobs-updated', refresh);
  if ($('#page-history').classList.contains('active')) refresh();
  setInterval(refresh, 5000);
})();

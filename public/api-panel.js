(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const request = async (url, options) => { const response = await fetch(url, options); const data = await response.json(); if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`); return data; };
  const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  // Keep the archive usable when an older running server cannot serve archive-data.js.
  const filterArchiveResults = window.archiveData?.filterResults || ((jobs, archive, query = '', selected = 'all') => {
    const normalized = String(query || '').trim().toLocaleLowerCase();
    const saved = archive?.favorites || {};
    return (jobs || []).filter(job => {
      const isFavorite = Object.prototype.hasOwnProperty.call(saved, job.id);
      if (selected === 'favorites' && !isFavorite) return false;
      if (selected === 'uncategorized' && (!isFavorite || saved[job.id])) return false;
      if (selected.startsWith('folder:') && saved[job.id] !== selected.slice('folder:'.length)) return false;
      if (!normalized) return true;
      return [job.id, job.taskId, job.batchId, job.windowLabel, job.benchmarkName, job.sku, job.styleName, job.color, job.resultFile, job.model]
        .some(value => String(value || '').toLocaleLowerCase().includes(normalized));
    });
  });
  const statusText = { queued: '排队中', uploading: '上传素材中', creating: '提交中', submitted: '已提交', processing: '生成中', downloading: '下载成片中', completed: '已存档', failed: '失败', uncertain: '待人工核对' };
  let models = [], preview = null, state = null, modelGroup = 'all', batchBenchmark = '';
  const selectedByBenchmark = new Map();

  const settingsCard = document.createElement('div');
  settingsCard.className = 'card card-pad api-extra-card';
  settingsCard.innerHTML = '<div class="card-head"><h2>网络代理与模型</h2></div><label class="field"><div class="field-label">代理地址（可选）</div><input id="api-proxy-url" type="url" placeholder="留空则自动使用 Windows 系统代理，例如 http://127.0.0.1:7890"></label><p id="proxy-detected" class="hint">正在检测系统代理…</p><button class="btn primary" id="check-api">检查账户与模型目录</button><div id="api-check-result" class="hint" style="margin-top:16px">此操作只读取账户和模型，不提交生成任务。</div>';
  $('#page-settings .settings-grid').append(settingsCard);

  const notificationCard = document.createElement('div');
  notificationCard.className = 'card card-pad api-extra-card';
  notificationCard.innerHTML = '<div class="card-head"><h2>任务完成通知</h2></div><label class="field"><div class="field-label">ntfy 主题</div><input id="ntfy-topic" maxlength="64" placeholder="填写你自己的通知主题" autocomplete="off"></label><p class="hint">任务成片下载完成或生成失败时推送到此主题。请在手机 ntfy 中订阅同名主题。</p><div class="pair-actions"><button class="btn" id="test-ntfy">发送测试通知</button><button class="btn primary" id="save-ntfy">保存通知设置</button></div><div id="ntfy-message" class="upload-progress"></div><div class="divider"></div><div class="desktop-notification-row"><div><b>电脑桌面弹窗</b><p class="hint">织影页面运行时检测到任务完成或失败后弹窗；关闭页面时由 ntfy 推送。</p></div><button type="button" class="btn" id="desktop-notification-enable">开启弹窗</button></div><p id="desktop-notification-status" class="hint" aria-live="polite"></p>';
  $('#page-settings .settings-grid').append(notificationCard);
  $('#save-ntfy').onclick = async () => {
    try {
      const result = await request('/api/settings/notifications', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ntfyTopic: $('#ntfy-topic').value }) });
      $('#ntfy-topic').value = result.ntfyTopic;
      $('#ntfy-message').textContent = result.ntfyTopic ? '通知主题已保存到本机工作区。' : '通知已关闭。';
    } catch (error) { $('#ntfy-message').textContent = error.message; }
  };
  $('#test-ntfy').onclick = async () => {
    try { await request('/api/settings/notifications/test', { method: 'POST' }); $('#ntfy-message').textContent = '测试通知已发送。'; }
    catch (error) { $('#ntfy-message').textContent = error.message; }
  };
  function updateDesktopNotificationControl() {
    const button = $('#desktop-notification-enable');
    const status = $('#desktop-notification-status');
    if (!('Notification' in window)) {
      button.disabled = true;
      button.textContent = '不支持';
      status.textContent = '当前浏览器不支持桌面通知。';
    } else if (Notification.permission === 'granted') {
      button.disabled = true;
      button.textContent = '已开启';
      status.textContent = '任务完成和失败时会显示电脑桌面弹窗。';
    } else if (Notification.permission === 'denied') {
      button.disabled = true;
      button.textContent = '权限已关闭';
      status.textContent = '请在浏览器的网站设置中允许织影发送通知。';
    } else {
      button.disabled = false;
      button.textContent = '开启弹窗';
      status.textContent = '浏览器会询问通知权限。';
    }
  }
  $('#desktop-notification-enable').onclick = async () => {
    if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
    updateDesktopNotificationControl();
  };
  updateDesktopNotificationControl();
  request('/api/state').then(data => { $('#ntfy-topic').value = data.settings?.ntfyTopic || ''; }).catch(() => {});

  const serviceCard = document.createElement('div');
  serviceCard.className = 'card card-pad api-extra-card';
  serviceCard.innerHTML = '<div class="card-head"><h2>本机工作台服务</h2></div><p class="hint">停止后本机和局域网将暂时无法访问；重新运行“启动织影.bat”即可恢复。已提交的平台任务不会取消，重启后会继续同步状态。</p><div class="pair-actions"><button type="button" class="btn danger" id="stop-service">停止工作台服务</button></div><p id="stop-service-status" class="hint" aria-live="polite"></p>';
  $('#page-settings .settings-grid').append(serviceCard);
  const stopButton = $('#stop-service');
  const stopStatus = $('#stop-service-status');
  if (!['localhost', '127.0.0.1'].includes(location.hostname)) {
    stopButton.disabled = true;
    stopStatus.textContent = '停止操作仅允许在运行工作台的电脑上通过本机地址进行。';
  }
  stopButton.onclick = async () => {
    if (!window.confirm('确定停止织影工作台？已提交的平台任务不会取消，但本机状态同步会暂停，重启工作台后继续检查。')) return;
    stopButton.disabled = true;
    stopStatus.textContent = '正在关闭工作台服务…';
    try {
      await request('/api/service/stop', post({ confirmed: true }));
      stopStatus.textContent = '关闭指令已发送。需要恢复时重新运行“启动织影.bat”。';
    } catch (error) {
      stopButton.disabled = false;
      stopStatus.textContent = `停止失败：${error.message}`;
    }
  };

  const batchCard = document.createElement('div');
  batchCard.className = 'card card-pad api-extra-card';
  batchCard.innerHTML = `<div class="card-head"><div><h2>生成设置</h2><p id="batch-model-summary" class="hint">选择当前账户支持提示词与款式主图的模型</p></div><strong id="batch-model-price" class="api-price-tag">—</strong></div><p class="hint">默认只提交最终提示词和款式主图；对标视频保留在本地。费用会自动预览，提交仍需确认。</p><div class="api-section-label">生成模型</div><div id="batch-model-groups" class="api-model-groups"></div><label class="field api-model-field"><div class="field-label">选择模型</div><select id="batch-model"><option value="">先检查 API 连接</option></select></label><div class="api-fields"><label class="field"><div class="field-label" id="batch-ratio-label">画面比例</div><select id="batch-ratio" disabled><option value="">先选择模型</option></select></label><label class="field"><div class="field-label" id="batch-seconds-label">视频时长</div><select id="batch-seconds" disabled><option value="">先选择模型</option></select></label><label class="field" id="batch-resolution-field" hidden><div class="field-label" id="batch-resolution-label">分辨率</div><select id="batch-resolution" disabled><option value="">先选择模型</option></select></label></div><p id="batch-parameter-hint" class="hint">先检查 API 连接并选择模型，随后显示该模型支持的参数。</p><div class="api-section-label">选择对标视频</div><label class="field api-model-field"><div class="field-label">当前对标视频</div><select id="batch-benchmark"><option value="">先添加对标视频</option></select></label><div class="api-section-label">选择款式颜色 <small id="batch-selected-count">已选 0 条</small></div><div id="batch-choices" class="api-choice-list"></div><div class="pair-actions"><button class="btn" id="batch-reload">刷新模型与组合</button></div><div class="api-estimate-card"><div><span>预估费用</span><strong id="batch-estimate-amount">—</strong></div><p id="batch-preview-result" class="hint">选择资料齐全的组合后自动计算；实际扣费以平台账单为准。</p><div class="pair-actions"><button class="btn" id="batch-preview">重新计算费用</button><button class="btn primary" id="batch-submit" disabled>确认后提交生成</button></div></div><div class="divider"></div><h3>最近任务</h3><div id="batch-job-list"></div>`;
  $('#page-batch').append(batchCard);
  const reviewedContent = document.createElement('div');
  reviewedContent.id = 'batch-reviewed-content';
  reviewedContent.className = 'batch-reviewed-content';
  batchCard.querySelector('.api-estimate-card').insertBefore(reviewedContent, batchCard.querySelector('.api-estimate-card .pair-actions'));
  batchCard.querySelector('#batch-model-summary').textContent = '选择当前账户支持提示词与多张参考图的模型';
  batchCard.querySelector('.card-head + p').textContent = '提交内容包括最终提示词、颜色主图和补充参考图；对标视频保留在本地。提交前可检查图片和提示词，费用会自动预览。';

  const archiveCard = document.createElement('div');
  archiveCard.className = 'card card-pad api-extra-card';
  archiveCard.innerHTML = '<div class="card-head result-card-toolbar"><div><h2>本地视频</h2><p class="hint">成片自动保存到本机，可直接播放、搜索和收藏。</p></div><div class="result-refresh-controls"><span id="archive-refresh-status" class="hint" aria-live="polite">自动同步中</span><button type="button" class="btn small" id="archive-refresh">刷新列表与进度</button></div></div><div class="archive-library-controls"><input id="archive-search" type="search" placeholder="搜索批次号、任务 ID、款号或商品" aria-label="搜索本地视频"><select id="archive-filter" aria-label="筛选本地视频"></select><button type="button" class="btn small" id="archive-folder-create">新建收藏夹</button><button type="button" class="btn small danger" id="archive-folder-delete" disabled>删除当前收藏夹</button><span id="archive-count" class="hint" aria-live="polite"></span></div><p id="archive-action-status" class="hint" aria-live="polite"></p><div id="archive-active-jobs" class="archive-active-jobs" hidden></div><div id="result-list" class="result-grid"></div>';
  $('#page-archive').append(archiveCard);
  const completedResults = () => [...(state?.jobs || [])].reverse().filter(job => job.status === 'completed' && job.resultFile);
  const archivePager = archiveData.createPager({ list: $('#result-list'), label: '本地档案', storageKey: 'zhiying-archive-pagination-v1', filters: { search: '', filter: 'all' }, onChange: () => renderResults(completedResults()) });
  $('#archive-search').value = archivePager.filters.search;
  $('#page-batch .page-header p').textContent = '检查组合、选择视频模型、预览费用，然后确认提交。';
  $('#page-archive .page-header p').textContent = '成片自动保存到本地，可直接播放或另存。';
  $('#page-settings .page-header p').textContent = '密钥加密保存在这台电脑，检查账户与可用模型。';
  const addressLabel = $('#api-base-url')?.closest('.field')?.querySelector('.field-label span');
  if (addressLabel) addressLabel.textContent = '可含 /v1';
  $('#api-base-url').placeholder = 'https://open.hongniaoai.com/v1';
  const sidebarChip = $('.prototype-chip');
  if (sidebarChip) sidebarChip.innerHTML = '本地生成版<br>资料和素材保存到电脑；API 任务可提交并归档';
  const settingsRule = $('#page-settings .rule-box');
  if (settingsRule) settingsRule.textContent = '连接检查只读取账户和模型目录。视频生成会按批次显示预估费用，并在你确认后提交。';
  const flowSteps = [...document.querySelectorAll('#page-overview .flow-step')];
  if (flowSteps[2]) { flowSteps[2].querySelector('strong').textContent = '整理对应词'; flowSteps[2].querySelector('p').textContent = '可手写，也可让 Codex 看图、抽帧后批量归纳和保存。'; }
  if (flowSteps[3]) { flowSteps[3].querySelector('strong').textContent = '预览并生成'; flowSteps[3].querySelector('p').textContent = '选择模型与组合，核对费用后提交，成片存到本机。'; }
  const formulaNote = $('#page-overview .result-part small');
  if (formulaNote) formulaNote.textContent = '人工或 Codex 整理后保存；提交前再次核对模型和费用';
  const oldHint = $('#page-batch .card .hint');
  if (oldHint) oldHint.textContent = '上方清单仍可导出 JSON；在线生成请使用下方批次面板。';
  const oldEmpty = $('#page-archive .archive-empty');
  if (oldEmpty) oldEmpty.remove();

  const groupFor = model => /minimax/i.test(`${model.id} ${model.displayName || ''}`) ? 'minimax' : /\bwan3/i.test(`${model.id} ${model.displayName || ''}`) ? 'wan' : 'other';
  function renderModelChoices(preferred = $('#batch-model').value) {
    const groups = [['all', '全部'], ['minimax', 'MiniMax'], ['wan', 'Wan3'], ['other', '其他']];
    $('#batch-model-groups').innerHTML = groups.map(([id, name]) => `<button type="button" class="api-group-chip ${modelGroup === id ? 'active' : ''}" data-group="${id}">${name} <small>${id === 'all' ? models.length : models.filter(model => groupFor(model) === id).length}</small></button>`).join('');
    const visible = models.filter(model => modelGroup === 'all' || groupFor(model) === modelGroup);
    $('#batch-model').innerHTML = visible.length ? visible.map(model => `<option value="${esc(model.id)}">${esc(model.displayName || model.name || model.id)}</option>`).join('') : '<option value="">暂无适配模型</option>';
    if (visible.some(model => model.id === preferred)) $('#batch-model').value = preferred;
    renderModelParameters();
  }
  $('#batch-model-groups').addEventListener('click', event => {
    const chip = event.target.closest('[data-group]');
    if (!chip) return;
    modelGroup = chip.dataset.group;
    renderModelChoices();
    autoQuote.schedule(selectedPayload());
  });

  async function checkConnection() {
    $('#api-check-result').textContent = '正在读取账户与模型目录…';
    try {
      const previousModel = $('#batch-model').value;
      const data = await request('/api/connection/check');
      const allModels = data.models || [];
      models = allModels.filter(model => (data.compatibleModelIds || []).includes(model.id));
      const quota = data.account?.quota;
      $('#api-check-result').innerHTML = `账户：${esc(data.account?.account_id || '已连接')} · 视频模型 ${allModels.length} 个，其中 ${models.length} 个支持参考图生成${quota?.daily_remaining != null ? ` · 今日剩余额度 ${esc(quota.daily_remaining)}` : ''}<br><small>额度不是人民币余额；实际扣费以平台账单为准。</small>`;
      renderModelChoices(previousModel);
      autoQuote.schedule(selectedPayload());
    } catch (error) { $('#api-check-result').textContent = `连接检查失败：${error.message}`; models = []; renderModelChoices(); autoQuote.schedule(selectedPayload()); }
  }

  function renderModelParameters() {
    const model = models.find(item => item.id === $('#batch-model').value);
    const params = Array.isArray(model?.tasks) ? model.tasks.flatMap(task => task.parameters || []) : model?.tasks?.parameters || [];
    const selectFor = (selector, name, label) => {
      const item = params.find(param => param.name === name);
      const select = $(selector);
      const choices = (item?.options || []).map(option => ({ value: String(option.value), label: String(option.label || option.value) }));
      if (item && !choices.length && name === 'seconds') {
        const min = Number(item.min), max = Number(item.max);
        if (Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max <= 300 && min <= max) {
          for (let value = min; value <= max; value++) choices.push({ value: String(value), label: `${value}秒` });
        }
      }
      const fallback = item?.defaultValue ?? item?.default;
      if (item && !choices.length && fallback != null) choices.push({ value: String(fallback), label: String(fallback) });
      const defaultValue = String(fallback ?? item?.options?.find(option => option.default)?.value ?? choices[0]?.value ?? '');
      const available = choices.filter(choice => name !== 'seconds' || ((item.min == null || Number(choice.value) >= Number(item.min)) && (item.max == null || Number(choice.value) <= Number(item.max))));
      select.innerHTML = available.length ? `${item.required ? '' : '<option value="">由模型默认决定</option>'}${available.map(choice => `<option value="${esc(choice.value)}">${esc(choice.label)}</option>`).join('')}` : `<option value="">${model ? '模型未提供可选值' : '先选择模型'}</option>`;
      select.disabled = !available.length;
      if (available.some(choice => choice.value === defaultValue)) select.value = defaultValue;
      $(`${selector}-label`).textContent = `${label}${item?.required ? ' *' : '（可选）'}`;
      return { item, available };
    };
    selectFor('#batch-seconds', 'seconds', '视频时长');
    selectFor('#batch-ratio', 'aspect_ratio', '画面比例');
    const resolution = selectFor('#batch-resolution', 'resolution', '分辨率');
    $('#batch-resolution-field').hidden = !resolution.item;
    $('.api-fields').classList.toggle('has-resolution', !!resolution.item);
    $('#batch-model-summary').textContent = model ? `${model.displayName || model.name || model.id} · ${$('#batch-ratio').value || '默认比例'} · ${$('#batch-seconds').value ? `${$('#batch-seconds').value}秒` : '默认时长'}` : '选择当前账户支持提示词与款式主图的模型';
    const price = model?.pricing;
    $('#batch-model-price').textContent = price?.amount != null ? `${price.currency === 'CNY' || !price.currency ? '¥' : price.currency}${price.amount}/${price.type === 'per_second' ? '秒' : '次'}` : '—';
    $('#batch-parameter-hint').textContent = model ? '参数已按当前模型的实时目录限制，只显示可用选项。' : '先检查 API 连接并选择模型，随后显示该模型支持的参数。';
  }

  function renderResults(completed) {
    const list = $('#result-list');
    const existing = new Map([...list.querySelectorAll('[data-result-id]')].map(card => [card.dataset.resultId, card]));
    const folders = state?.archive?.folders || [];
    const favorites = state?.archive?.favorites || {};
    const filter = $('#archive-filter');
    const selectedFilter = filter.value || archivePager.filters.filter;
    filter.innerHTML = `<option value="all">全部视频</option><option value="favorites">全部收藏</option><option value="uncategorized">未分类收藏</option>${folders.map(folder => `<option value="folder:${esc(folder.id)}">收藏夹：${esc(folder.name)}</option>`).join('')}`;
    filter.value = [...filter.options].some(option => option.value === selectedFilter) ? selectedFilter : 'all';
    if (!Object.keys(favorites).length && ['favorites', 'uncategorized'].includes(filter.value)) filter.value = 'all';
    $('#archive-folder-delete').disabled = !filter.value.startsWith('folder:');
    const search = $('#archive-search').value;
    const filtered = filterArchiveResults(completed, state?.archive, search, filter.value);
    archivePager.setFilters({ search, filter: filter.value });
    const visible = archivePager.paginate(filtered);
    $('#archive-count').textContent = `${filtered.length} / ${completed.length} 条`;
    list.querySelector('.result-empty')?.remove();
    visible.items.forEach((job, index) => {
      let card = existing.get(job.id);
      if (!card) {
        const url = `/results/${encodeURIComponent(job.resultFile)}`;
        card = document.createElement('article');
        card.className = 'result-card';
        card.dataset.resultId = job.id;
        card.innerHTML = `<div class="result-card-head"><b>${esc(job.windowLabel ? `[${job.windowLabel}] ` : '')}${esc(job.benchmarkName)} × ${esc(job.sku)} ${esc(job.color)}</b><small>${esc(new Date(job.updatedAt || job.createdAt).toLocaleString('zh-CN'))}</small></div><video class="result-video" controls playsinline preload="metadata" src="${url}">浏览器不支持播放此视频。</video><div class="result-card-actions"><button class="btn small" data-history-job="${esc(job.id)}">查看任务详情</button><a class="btn small" href="${url}" download>下载 MP4</a></div><div class="result-favorite-actions"></div>`;
      }
      const isFavorite = Object.prototype.hasOwnProperty.call(favorites, job.id);
      const assignedFolder = favorites[job.id] || '';
      card.querySelector('.result-favorite-actions').innerHTML = `<button type="button" class="btn small ${isFavorite ? 'soft' : ''}" data-favorite-toggle data-favorite-job="${esc(job.id)}" data-favorited="${isFavorite}" aria-pressed="${isFavorite}" title="${isFavorite ? '取消收藏' : '收藏视频'}">${isFavorite ? '已收藏' : '收藏视频'}</button>${isFavorite ? `<label class="result-folder-field"><span>收藏夹</span><select data-folder-job="${esc(job.id)}" aria-label="设置视频收藏夹"><option value="">未分类</option>${folders.map(folder => `<option value="${esc(folder.id)}" ${assignedFolder === folder.id ? 'selected' : ''}>${esc(folder.name)}</option>`).join('')}</select></label>` : ''}`;
      if (list.children[index] !== card) list.insertBefore(card, list.children[index] || null);
      existing.delete(job.id);
    });
    for (const card of existing.values()) card.remove();
    if (!filtered.length) {
      const message = completed.length ? '当前搜索或分类下没有视频。' : '还没有完成的结果视频。';
      list.innerHTML = `<div class="hint result-empty">${message}${completed.length ? ' <button type="button" class="btn small" data-show-all-videos>清除筛选</button>' : ''}</div>`;
    }
  }

  $('#archive-search').addEventListener('input', () => renderResults(completedResults()));
  $('#archive-filter').addEventListener('change', () => renderResults(completedResults()));
  $('#result-list').addEventListener('click', event => {
    if (!event.target.closest('[data-show-all-videos]')) return;
    $('#archive-search').value = '';
    $('#archive-filter').value = 'all';
    renderResults(completedResults());
  });
  $('#archive-folder-create').onclick = async () => {
    const name = window.prompt('请输入收藏夹名称');
    if (name == null || !name.trim()) return;
    try {
      await request('/api/archive/folders', post({ name }));
      $('#archive-action-status').textContent = `已创建收藏夹“${name.trim()}”。`;
      await refreshState();
    } catch (error) { $('#archive-action-status').textContent = `创建失败：${error.message}`; }
  };
  $('#archive-folder-delete').onclick = async () => {
    const folderId = $('#archive-filter').value.slice('folder:'.length);
    const folder = state?.archive?.folders?.find(item => item.id === folderId);
    if (!folder || !window.confirm(`删除收藏夹“${folder.name}”？其中的视频会保留在收藏中，变为未分类。`)) return;
    try {
      await request(`/api/archive/folders/${encodeURIComponent(folderId)}`, { method: 'DELETE' });
      $('#archive-filter').value = 'favorites';
      $('#archive-action-status').textContent = `已删除收藏夹“${folder.name}”，视频仍保留在收藏中。`;
      await refreshState();
    } catch (error) { $('#archive-action-status').textContent = `删除失败：${error.message}`; }
  };
  $('#result-list').addEventListener('click', async event => {
    const button = event.target.closest('[data-favorite-toggle]');
    if (!button) return;
    button.disabled = true;
    const jobId = button.dataset.favoriteJob;
    const favorite = button.dataset.favorited !== 'true';
    try {
      await request(`/api/archive/favorites/${encodeURIComponent(jobId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ favorite }) });
      $('#archive-action-status').textContent = favorite ? '视频已加入收藏。' : '视频已取消收藏。';
      await refreshState();
    } catch (error) { button.disabled = false; $('#archive-action-status').textContent = `收藏操作失败：${error.message}`; }
  });
  $('#result-list').addEventListener('change', async event => {
    const select = event.target.closest('[data-folder-job]');
    if (!select) return;
    select.disabled = true;
    try {
      await request(`/api/archive/favorites/${encodeURIComponent(select.dataset.folderJob)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ favorite: true, folderId: select.value || null }) });
      $('#archive-action-status').textContent = select.value ? '视频已移动到所选收藏夹。' : '视频已设为未分类收藏。';
      await refreshState();
    } catch (error) { select.disabled = false; $('#archive-action-status').textContent = `分类失败：${error.message}`; }
  });

  function renderState() {
    batchBenchmark = batchSelection.chooseBenchmark(state, batchBenchmark);
    const benchmarkSelect = $('#batch-benchmark');
    benchmarkSelect.innerHTML = state?.benchmarks?.length ? state.benchmarks.map(b => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('') : '<option value="">先添加对标视频</option>';
    benchmarkSelect.value = batchBenchmark;
    benchmarkSelect.disabled = !batchBenchmark;
    const options = batchSelection.listBatchChoices(state, batchBenchmark);
    const selected = selectedByBenchmark.get(batchBenchmark) || new Set();
    $('#batch-choices').innerHTML = options.length ? options.map(x => { const mime = x.v.image?.mime; const format = mime === 'image/png' || mime === 'image/webp' ? `<small class="image-format-note">${mime === 'image/png' ? 'PNG' : 'WebP'} 原图 → 提交 JPG</small>` : mime === 'image/jpeg' ? '<small>JPG 直接提交</small>' : ''; const speech = x.ready && hasDialogueGap(x.b.prompt, state.pairs[x.key]?.prompt) ? '<small class="image-format-note">口播缺少逐字台词</small>' : ''; return `<label class="api-choice"><input type="checkbox" value="${esc(x.key)}" ${x.ready ? '' : 'disabled'} ${x.ready && selected.has(x.key) ? 'checked' : ''}><span>${esc(x.b.name)} × ${esc(x.s.sku)} ${esc(x.v.color)}</span>${format}${speech}<small>${x.ready ? '资料齐全' : '缺款式图片或对应提示词'}</small></label>`; }).join('') : '<p class="hint">先添加对标视频和款式颜色。</p>';
    $('#batch-selected-count').textContent = `已选 ${document.querySelectorAll('#batch-choices input:checked').length} 条`;
    const jobs = [...(state.jobs || [])].reverse();
    const progressText = job => {
      const value = historyData.getJobProgress(job);
      return value === null ? ['submitted', 'processing'].includes(job.status) ? ' · 平台未提供百分比' : '' : ` · ${value}%`;
    };
    const jobRow = job => `<div class="api-job"><b>${esc(job.windowLabel ? `[${job.windowLabel}] ` : '')}${esc(job.benchmarkName)} × ${esc(job.sku)} ${esc(job.color)}</b><span>${esc(statusText[job.status] || job.status)}${progressText(job)}</span>${job.error ? `<small>${esc(job.error)}</small>` : ''}<button class="btn small" data-history-job="${esc(job.id)}">查看提交详情</button>${job.resultFile ? `<a href="/results/${encodeURIComponent(job.resultFile)}" download>下载成片</a>` : ''}</div>`;
    $('#batch-job-list').innerHTML = jobs.length ? jobs.slice(0, 30).map(jobRow).join('') : '<p class="hint">尚未提交生成任务。</p>';
    const active = jobs.filter(job => ['queued', 'uploading', 'creating', 'submitted', 'processing', 'downloading'].includes(job.status));
    $('#archive-active-jobs').hidden = !active.length;
    $('#archive-active-jobs').innerHTML = active.length ? `<h3>正在处理 ${active.length} 条</h3>${active.map(jobRow).join('')}` : '';
    const completed = jobs.filter(job => job.status === 'completed' && job.resultFile);
    renderResults(completed);
  }
  async function refreshState({ propagate = false } = {}) { try { const before = selectedPayload().pairKeys.join('|'); state = await request('/api/state'); renderState(); if (selectedPayload().pairKeys.join('|') !== before) autoQuote.schedule(selectedPayload()); return true; } catch (error) { $('#batch-job-list').textContent = error.message; if (propagate) throw error; return false; } }
  $('#archive-refresh').onclick = async () => {
    const button = $('#archive-refresh'), status = $('#archive-refresh-status');
    button.disabled = true;
    button.textContent = '刷新中…';
    status.textContent = '';
    try {
      let result;
      try { result = await request('/api/jobs/refresh', { method: 'POST' }); }
      catch (error) { if (!/^(?:HTTP 404\b|接口不存在$)/.test(error.message)) throw error; result = { fallback: true, checked: 0, errors: [], refreshedAt: new Date().toISOString() }; }
      await refreshState({ propagate: true });
      status.textContent = result.fallback
        ? `已读取最新本地状态 ${new Date().toLocaleTimeString('zh-CN')} · 后台持续同步平台进度`
        : `已更新 ${new Date(result.refreshedAt).toLocaleTimeString('zh-CN')} · 查询 ${result.checked} 条${result.errors.length ? ` · ${result.errors.length} 条查询异常` : ''}`;
      window.dispatchEvent(new Event('zhiying:jobs-updated'));
    } catch (error) { status.textContent = `刷新失败：${error.message}`; }
    finally { button.disabled = false; button.textContent = '刷新列表与进度'; }
  };
  function selectedPayload() { return { model: $('#batch-model').value, pairKeys: [...document.querySelectorAll('#batch-choices input:checked')].map(el => el.value).filter(key => key.startsWith(`${batchBenchmark}:`)), seconds: $('#batch-seconds').value, aspectRatio: $('#batch-ratio').value, resolution: $('#batch-resolution').value }; }
  const autoQuote = createAutoPreview({
    request: payload => request('/api/batches/preview', post(payload)),
    onClear: () => { preview = null; $('#batch-submit').disabled = true; $('#batch-estimate-amount').textContent = '—'; $('#batch-preview-result').textContent = '选择资料齐全的组合后自动计算；实际扣费以平台账单为准。'; $('#batch-reviewed-content').innerHTML = ''; },
    onPending: () => { $('#batch-preview-result').textContent = '正在计算费用…'; },
    onResult: result => {
      preview = result;
      if (!result.tasks.length) { $('#batch-preview-result').textContent = '所选组合没有资料齐全的任务'; return; }
      const price = result.estimate.amount == null ? '价格无法计算' : `${result.estimate.currency === 'CNY' ? '¥' : esc(result.estimate.currency)}${result.estimate.amount.toFixed(2)}`;
      $('#batch-estimate-amount').textContent = price;
      const imageCount = result.tasks.reduce((total, task) => total + (task.variantImages || [task.variantImage].filter(Boolean)).length, 0);
      const converted = result.tasks.reduce((total, task) => total + (task.variantImages || [task.variantImage].filter(Boolean)).filter(image => ['image/png', 'image/webp'].includes(image.mime)).length, 0);
      $('#batch-preview-result').textContent = `可提交 ${result.tasks.length} 条 · ${imageCount} 张参考图 · 费用估算 ${price}。${converted ? `${converted} 张图片会先转成 JPG。` : ''}${result.estimate.note}`;
      $('#batch-reviewed-content').innerHTML = result.tasks.map(task => {
        const images = task.variantImages || [task.variantImage].filter(Boolean);
        return `<details class="batch-reviewed-task"><summary>${esc(task.sku)} ${esc(task.color)} · ${images.length} 张图片 · 查看提交内容</summary><div class="batch-reviewed-images">${images.map((image, index) => `<figure><img src="${esc(image.url)}" alt=""><figcaption>${index + 1}. ${esc(image.name)}</figcaption></figure>`).join('')}</div><details class="batch-reviewed-prompt"><summary>查看最终提示词</summary><pre>${esc(task.prompt)}</pre></details></details>`;
      }).join('');
      $('#batch-submit').disabled = false;
    },
    onError: error => { preview = null; $('#batch-submit').disabled = true; $('#batch-estimate-amount').textContent = '—'; $('#batch-preview-result').textContent = `预览失败：${error.message}`; $('#batch-reviewed-content').innerHTML = ''; },
  });
  $('#check-api').onclick = checkConnection;
  $('#batch-model').addEventListener('change', () => {
    renderModelParameters();
  });
  $('#batch-benchmark').addEventListener('change', event => { batchBenchmark = event.target.value; renderState(); autoQuote.schedule(selectedPayload()); });
  $('#batch-reload').onclick = async () => { await Promise.all([checkConnection(), refreshState()]); };
  $('#batch-preview').onclick = () => autoQuote.schedule(selectedPayload());
  $('#batch-submit').onclick = async () => {
    if (!preview) return;
    const payload = selectedPayload();
    const latest = await request('/api/batches/preview', post(payload)).catch(error => { $('#batch-preview-result').textContent = `重新核对失败：${error.message}`; return null; });
    if (!latest) return;
    const amount = latest.estimate.amount == null ? '价格未知' : `约 ${latest.estimate.currency === 'CNY' ? '¥' : latest.estimate.currency}${latest.estimate.amount.toFixed(2)}`;
    const missingDialogue = latest.tasks.filter(task => hasDialogueGap(state.benchmarks.find(b => b.id === task.benchmarkId)?.prompt, task.prompt)).length;
    if (!window.confirm(`确认提交 ${latest.tasks.length} 条视频生成任务？估算费用 ${amount}，实际扣费以平台为准。${missingDialogue ? `\n注意：其中 ${missingDialogue} 组对标含口播，但最终提示词缺少逐字台词，生成后可能没有口播。` : ''}`)) return;
    try { const batch = await request('/api/batches', post({ ...payload, confirmed: true })); $('#batch-preview-result').textContent = `批次 ${batch.id} 已提交，正在顺序处理。`; preview = null; $('#batch-submit').disabled = true; $('#batch-reviewed-content').innerHTML = ''; await refreshState(); }
    catch (error) { $('#batch-preview-result').textContent = `提交失败：${error.message}`; }
  };
  ['#batch-model', '#batch-seconds', '#batch-ratio', '#batch-resolution', '#batch-choices'].forEach(selector => $(selector).addEventListener('change', () => {
    if (selector === '#batch-choices') selectedByBenchmark.set(batchBenchmark, new Set([...document.querySelectorAll('#batch-choices input:checked')].map(el => el.value)));
    autoQuote.schedule(selectedPayload());
    $('#batch-selected-count').textContent = `已选 ${document.querySelectorAll('#batch-choices input:checked').length} 条`;
    const model = models.find(item => item.id === $('#batch-model').value);
    if (model) $('#batch-model-summary').textContent = `${model.displayName || model.name || model.id} · ${$('#batch-ratio').value || '默认比例'} · ${$('#batch-seconds').value ? `${$('#batch-seconds').value}秒` : '默认时长'}`;
  }));
  $('#save-connection').addEventListener('click', () => setTimeout(checkConnection, 500));
  async function renderProxy() { try { const info = await request('/api/connection'); $('#api-proxy-url').value = info.proxyUrl || ''; $('#proxy-detected').textContent = info.detectedProxyUrl ? `自动检测到：${info.detectedProxyUrl}` : '未检测到系统代理，将尝试直连；也可手动填写代理地址。'; } catch {} }
  renderProxy();
  checkConnection();
  $('#save-connection').addEventListener('click', () => setTimeout(renderProxy, 500));
  refreshState();
  window.addEventListener('zhiying:jobs-updated', () => refreshState());
  setInterval(refreshState, 5000);
})();

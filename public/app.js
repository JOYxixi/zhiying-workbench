(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const $$ = selector => [...document.querySelectorAll(selector)];
  const icon = name => `<svg><use href="#i-${name}"/></svg>`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let state = { benchmarks: [], styles: [], pairs: {}, settings: {} };
  let selectedBenchmark = null, selectedStyle = null, selectedVariant = null, pairBenchmark = null, pairVariant = null;
  let toastTimer = null;
  const labels = { overview: '项目概览', benchmarks: '对标视频', styles: '款式资料', pairs: '对应提示词', batch: '批量任务', history: '生成历史', archive: '本地档案', settings: 'API 设置' };

  async function api(route, options = {}) {
    const response = await fetch(route, options);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `请求失败：${response.status}`);
    return data;
  }
  const jsonOptions = (method, body) => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  function toast(message) { const el = $('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3000); }
  async function copyText(text) {
    if (navigator.clipboard?.writeText) { try { await navigator.clipboard.writeText(text); return; } catch {} }
    const field = document.createElement('textarea');
    field.value = text;
    field.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('浏览器未允许写入剪切板');
  }
  function showError(error) { toast(error.message || String(error)); }
  function confirmAction(message) { return new Promise(resolve => { const modal = $('#confirm-modal'); $('#confirm-message').textContent = message; modal.classList.add('open'); const finish = value => { modal.classList.remove('open'); $('#confirm-cancel').onclick = $('#confirm-yes').onclick = null; resolve(value); }; $('#confirm-cancel').onclick = () => finish(false); $('#confirm-yes').onclick = () => finish(true); }); }
  async function refresh() { state = await api('/api/state'); renderAll(); }
  function go(route) {
    $$('.page').forEach(el => el.classList.toggle('active', el.id === `page-${route}`));
    $$('.nav-item').forEach(el => el.classList.toggle('active', el.dataset.route === route));
    $('[data-route="archive"]').classList.toggle('section-active', route === 'history');
    $('#breadcrumb').textContent = route === 'history' ? '本地档案 / 生成历史' : labels[route];
    $('#mobile-nav').value = route;
    renderAll();
    if (route === 'settings') { renderConnection(); renderHandoffSettings(); }
    window.dispatchEvent(new CustomEvent('zhiying:route', { detail: { route } }));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $$('[data-route]').forEach(el => el.addEventListener('click', () => go(el.dataset.route)));
  $$('[data-go]').forEach(el => el.addEventListener('click', () => go(el.dataset.go)));
  $('#mobile-nav').addEventListener('change', event => go(event.target.value));
  const sidebarToggle = document.createElement('button');
  sidebarToggle.type = 'button';
  sidebarToggle.id = 'sidebar-toggle';
  sidebarToggle.className = 'sidebar-toggle';
  sidebarToggle.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
  const topbarStart = document.createElement('div');
  topbarStart.className = 'topbar-start';
  topbarStart.append(sidebarToggle, $('.crumb'));
  $('.topbar').prepend(topbarStart);
  let sidebarCollapsed = false;
  try { sidebarCollapsed = localStorage.getItem('zhiying-sidebar-collapsed') === 'true'; } catch {}
  function setSidebarCollapsed(collapsed) {
    sidebarCollapsed = collapsed;
    $('.app').classList.toggle('sidebar-collapsed', collapsed);
    sidebarToggle.title = collapsed ? '展开工作区' : '折叠工作区';
    sidebarToggle.setAttribute('aria-label', sidebarToggle.title);
    $$('[data-route]').forEach(item => {
      const label = item.querySelector('span')?.textContent.trim();
      if (label) item.setAttribute('aria-label', label);
      item.title = collapsed ? label || '' : '';
    });
    try { localStorage.setItem('zhiying-sidebar-collapsed', String(collapsed)); } catch {}
  }
  sidebarToggle.addEventListener('click', () => setSidebarCollapsed(!sidebarCollapsed));
  setSidebarCollapsed(sidebarCollapsed);
  go('archive');

  function renderAll() {
    if (!state.benchmarks.some(b => b.id === selectedBenchmark)) selectedBenchmark = state.benchmarks[0]?.id || null;
    if (!state.styles.some(s => s.id === selectedStyle)) selectedStyle = state.styles[0]?.id || null;
    const chosenStyle = state.styles.find(s => s.id === selectedStyle);
    if (!chosenStyle?.variants?.some(v => v.id === selectedVariant)) selectedVariant = chosenStyle?.variants?.[0]?.id || null;
    if (!state.benchmarks.some(b => b.id === pairBenchmark)) pairBenchmark = state.benchmarks[0]?.id || null;
    if (!state.styles.some(s => s.variants?.some(v => v.id === pairVariant))) pairVariant = state.styles.flatMap(s => s.variants || [])[0]?.id || null;
    renderOverview(); renderBenchmarks(); renderStyles(); renderPairs(); renderBatch(); renderArchive();
  }
  function pairKey(b, v) { return `${b.id}:${v.id}`; }
  function pairReady(b, v) { return !!(v.image && state.pairs[pairKey(b, v)]?.prompt?.trim()); }
  function allVariants() { return state.styles.flatMap(s => (s.variants || []).map(v => ({ style: s, variant: v }))); }
  function renderOverview() {
    $('#nav-benchmark-count').textContent = String(state.benchmarks.length).padStart(2, '0');
    $('#nav-style-count').textContent = String(state.styles.length).padStart(2, '0');
    const written = Object.values(state.pairs).filter(p => p.prompt?.trim()).length;
    $('#stat-benchmarks').textContent = `${state.benchmarks.length} 条`;
    $('#stat-styles').textContent = `${state.styles.length} 款 · ${allVariants().length} 色`;
    $('#stat-pairs').textContent = `${written} 组`;
    const checks = [
      ['至少保存一条对标视频', state.benchmarks.some(b => b.video), '视频文件会保存到本机 data/assets'],
      ['至少保存一款颜色主图', allVariants().some(({ variant }) => variant.image), '每个颜色独立保存图片'],
      ['填写对应的最终提示词', written > 0, '每组视频 × 款式独立保存'],
    ];
    $('#overview-checks').innerHTML = checks.map(([label, done, note]) => `<div class="check-row ${done ? 'done' : ''}"><span class="check-icon">✓</span><div><strong>${label}</strong><small>${note}</small></div></div>`).join('');
  }

  function renderBenchmarks() {
    $('#benchmark-list-count').textContent = `${state.benchmarks.length} 条`;
    $('#benchmark-list').innerHTML = state.benchmarks.length ? state.benchmarks.map((b, i) => `<div class="list-row ${b.id === selectedBenchmark ? 'active' : ''}" data-benchmark="${b.id}"><span class="list-icon">${icon('video')}</span><span style="flex:1;min-width:0"><b>${esc(b.name)}</b><small>${b.video ? esc(b.video.name) : '待上传视频文件'} · 对标 ${i + 1}</small></span><span class="status-pill ${b.video ? 'ready' : 'warn'}">${b.video ? '已存' : '待补'}</span></div>`).join('') : `<div class="empty empty-compact">${icon('video')}<strong>还没有对标视频</strong><p>先点击右上角新增</p></div>`;
    $$('[data-benchmark]').forEach(el => el.addEventListener('click', () => { selectedBenchmark = el.dataset.benchmark; renderBenchmarks(); }));
    const b = state.benchmarks.find(x => x.id === selectedBenchmark);
    const box = $('#benchmark-detail');
    if (!b) { box.innerHTML = `<div class="empty" style="height:620px">${icon('video')}<strong>选择或新增一条对标视频</strong></div>`; return; }
    box.innerHTML = `<div class="detail-top"><h2>${esc(b.name)}</h2><p>对标视频文件和提示词保存在本地 · 每条视频独立管理</p></div><div class="detail-content"><div class="media-split"><div><div class="media-preview">${b.video ? `<video controls preload="metadata" src="${esc(b.video.url)}"></video>` : icon('upload')}</div><label class="btn image-upload" for="benchmark-upload">${icon('upload')} ${b.video ? '替换视频文件' : '选择本地视频'}</label><input type="file" id="benchmark-upload" accept="video/mp4,video/webm,video/quicktime" hidden><div class="file-label">${b.video ? `${esc(b.video.name)} · ${(b.video.size / 1024 / 1024).toFixed(1)} MB` : '支持 MP4 / WebM / MOV，最大 500 MB'}</div><div class="upload-progress" id="benchmark-progress"></div></div><div><label class="field"><div class="field-label">对标视频名称</div><input id="benchmark-name" maxlength="100" value="${esc(b.name)}" placeholder="例如：对标视频1"></label><label class="field"><div class="field-label">对标提示词 <span>该视频的固定描述</span></div><textarea id="benchmark-prompt" class="large" placeholder="描述人物、场景、动作、镜头、光线和节奏。">${esc(b.prompt)}</textarea></label><label class="field"><div class="field-label">替换范围说明 <span>哪些内容允许变</span></div><textarea id="benchmark-scope" placeholder="例如：只替换模特上衣的颜色、面料、领口和袖口。">${esc(b.scope)}</textarea></label></div></div></div><div class="detail-bottom"><button class="btn small danger" id="delete-benchmark">删除对标视频</button><div class="save-row"><span class="hint">修改文字后点击保存</span><button class="btn primary" id="save-benchmark">保存对标资料</button></div></div>`;
    $('#save-benchmark').addEventListener('click', async () => { try { await api(`/api/benchmarks/${b.id}`, jsonOptions('PATCH', { name: $('#benchmark-name').value, prompt: $('#benchmark-prompt').value, scope: $('#benchmark-scope').value })); await refresh(); toast('对标资料已保存到本机'); } catch (e) { showError(e); } });
    $('#benchmark-upload').addEventListener('change', async event => { const file = event.target.files[0]; if (!file) return; $('#benchmark-progress').textContent = '正在保存视频到本机，请稍候…'; try { await upload(`/api/benchmarks/${b.id}/video`, file); await refresh(); toast('对标视频文件已保存'); } catch (e) { $('#benchmark-progress').textContent = ''; showError(e); } });
    $('#delete-benchmark').addEventListener('click', async () => { if (!await confirmAction(`删除“${b.name}”及其所有对应提示词和本地视频文件？此操作无法撤销。`)) return; try { await api(`/api/benchmarks/${b.id}`, { method: 'DELETE' }); selectedBenchmark = null; pairBenchmark = null; await refresh(); toast('对标视频已删除'); } catch (e) { showError(e); } });
  }
  $('#add-benchmark').addEventListener('click', async () => { let index = 1; while (state.benchmarks.some(b => b.name === `对标视频${index}`)) index++; try { const b = await api('/api/benchmarks', jsonOptions('POST', { name: `对标视频${index}` })); selectedBenchmark = b.id; pairBenchmark = b.id; await refresh(); $('#benchmark-name')?.focus(); toast('已新增对标视频，可直接修改名称'); } catch (e) { showError(e); } });

  function renderStyles() {
    $('#style-list-count').textContent = `${state.styles.length} 款 · ${allVariants().length} 色`;
    $('#style-list').innerHTML = state.styles.length ? state.styles.map(s => { const first = s.variants?.find(v => v.image); return `<div class="list-row ${s.id === selectedStyle ? 'active' : ''}" data-style="${s.id}"><span class="list-icon">${first ? `<img src="${esc(first.image.url)}" alt="">` : icon('shirt')}</span><span style="flex:1;min-width:0"><b>${esc(s.sku)} · ${esc(s.name || '待填写名称')}</b><small>${s.variants.length} 个颜色 · ${s.variants.filter(v => v.image).length} 张图片</small></span></div>`; }).join('') : `<div class="empty empty-compact">${icon('shirt')}<strong>还没有款式</strong><p>先点击右上角新增</p></div>`;
    $$('[data-style]').forEach(el => el.addEventListener('click', () => { selectedStyle = el.dataset.style; selectedVariant = state.styles.find(s => s.id === selectedStyle)?.variants?.[0]?.id || null; renderStyles(); }));
    const s = state.styles.find(x => x.id === selectedStyle);
    const box = $('#style-detail');
    if (!s) { box.innerHTML = `<div class="empty" style="height:620px">${icon('shirt')}<strong>选择或新增一个款式</strong></div>`; return; }
    const v = s.variants.find(x => x.id === selectedVariant) || s.variants[0];
    if (v) selectedVariant = v.id;
    const colorTabs = s.variants.map(x => `<button class="color-chip ${x.id === selectedVariant ? 'active' : ''}" data-variant="${x.id}">${x.image ? `<img src="${esc(x.image.url)}" alt="">` : icon('image')}<span>${esc(x.color)}</span></button>`).join('');
    const variantEditor = v ? `<div class="media-split"><div><div class="media-preview">${v.image ? `<img src="${esc(v.image.url)}" alt="${esc(v.color)}主图">` : icon('image')}</div><label class="btn image-upload" for="variant-upload">${icon('upload')} ${v.image ? '替换此颜色主图' : '上传此颜色主图'}</label><input type="file" id="variant-upload" accept="image/jpeg,image/png,image/webp" hidden><div class="file-label">${v.image ? esc(v.image.name) : '主图单张最大 20 MB'}</div><div class="upload-progress" id="variant-progress"></div><div class="reference-images"><div class="field-label">补充参考图 <span>${(v.referenceImages || []).length}/8</span></div><div class="reference-image-grid">${(v.referenceImages || []).map(image => `<div class="reference-image"><img src="${esc(image.url)}" alt="${esc(image.name)}"><button class="btn small danger" data-delete-reference="${esc(image.id)}" title="删除补充参考图">删除</button></div>`).join('')}</div><label class="btn image-upload" for="reference-upload">${icon('upload')} 添加补充图</label><input type="file" id="reference-upload" accept="image/jpeg,image/png,image/webp" multiple hidden><div class="upload-progress" id="reference-progress">生成时主图和补充图会一并提交，最多 9 张。</div></div></div><div><label class="field"><div class="field-label">颜色名称</div><input id="variant-color" maxlength="100" value="${esc(v.color)}" placeholder="例如：黑色"></label><label class="field"><div class="field-label">面料</div><input id="variant-fabric" maxlength="1000" value="${esc(v.fabric)}" placeholder="例如：微光泽缎面"></label><label class="field"><div class="field-label">此颜色的图片与款式提示词</div><textarea id="variant-details" class="large" placeholder="描述这一颜色的版型、面料纹理、领口、袖口等。">${esc(v.details)}</textarea></label></div></div><div class="variant-actions"><button class="btn small danger" id="delete-variant">删除此颜色</button><button class="btn primary" id="save-variant">保存此颜色资料</button></div>` : `<div class="empty empty-compact">${icon('image')}<strong>此款式还没有颜色</strong><p>点击上方“新增颜色”建立图片和提示词位置</p></div>`;
    box.innerHTML = `<div class="detail-top"><h2>${esc(s.sku)} · ${esc(s.name || '未命名款式')}</h2><p>先保存款号和款式名，再为它添加多个颜色</p></div><div class="detail-content"><div class="style-form-2"><label class="field"><div class="field-label">款号 / SKU</div><input id="style-sku" maxlength="100" value="${esc(s.sku)}"></label><label class="field"><div class="field-label">款式名称</div><input id="style-name" maxlength="100" value="${esc(s.name)}"></label></div><div class="save-row" style="margin-bottom:18px"><button class="btn small primary" id="save-style">保存款式基本资料</button></div><div class="color-section-head"><strong>颜色资料 <span class="number-tag">${s.variants.length} 色</span></strong><button class="btn small soft" id="add-variant">${icon('plus')} 新增颜色</button></div><div class="color-tabs">${colorTabs}</div><div class="divider"></div>${variantEditor}</div><div class="detail-bottom"><button class="btn small danger" id="delete-style">删除整个款式</button><span class="hint">各颜色的图片与提示词独立保存</span></div>`;
    $$('[data-variant]').forEach(el => el.onclick = () => { selectedVariant = el.dataset.variant; renderStyles(); });
    $('#save-style').onclick = async () => { try { await api(`/api/styles/${s.id}`, jsonOptions('PATCH', { sku: $('#style-sku').value, name: $('#style-name').value })); await refresh(); toast('款式基本资料已保存'); } catch (e) { showError(e); } };
    $('#add-variant').onclick = async () => { let n = 1; while (s.variants.some(x => x.color === `待填写颜色${n}`)) n++; try { const added = await api(`/api/styles/${s.id}/variants`, jsonOptions('POST', { color: `待填写颜色${n}` })); selectedVariant = added.id; pairVariant = added.id; await refresh(); $('#variant-color')?.focus(); toast('已新增颜色，可填写图片和提示词'); } catch (e) { showError(e); } };
    if (v) {
      $('#save-variant').onclick = async () => { try { await api(`/api/styles/${s.id}/variants/${v.id}`, jsonOptions('PATCH', { color: $('#variant-color').value, fabric: $('#variant-fabric').value, details: $('#variant-details').value })); await refresh(); toast('此颜色资料已保存'); } catch (e) { showError(e); } };
      $('#variant-upload').onchange = async event => { const file = event.target.files[0]; if (!file) return; $('#variant-progress').textContent = '正在保存此颜色图片…'; try { await upload(`/api/styles/${s.id}/variants/${v.id}/image`, file); await refresh(); toast('此颜色图片已保存'); } catch (e) { $('#variant-progress').textContent = ''; showError(e); } };
      $('#reference-upload').onchange = async event => { const files = [...event.target.files]; if (!files.length) return; const currentCount = (v.referenceImages || []).length; if (files.length + currentCount > 8) { showError(new Error('每个颜色最多保存 8 张补充参考图')); return; } $('#reference-progress').textContent = `正在保存 ${files.length} 张补充参考图…`; try { for (const file of files) await upload(`/api/styles/${s.id}/variants/${v.id}/references`, file, 'POST'); await refresh(); toast(`已保存 ${files.length} 张补充参考图`); } catch (e) { $('#reference-progress').textContent = ''; showError(e); } };
      $$('[data-delete-reference]').forEach(button => button.onclick = async () => { if (!await confirmAction('删除这张补充参考图？')) return; try { await api(`/api/styles/${s.id}/variants/${v.id}/references/${button.dataset.deleteReference}`, { method: 'DELETE' }); await refresh(); toast('补充参考图已删除'); } catch (e) { showError(e); } });
      $('#delete-variant').onclick = async () => { if (!await confirmAction(`删除“${s.sku} · ${v.color}”的图片、描述及所有对应提示词？此操作无法撤销。`)) return; try { await api(`/api/styles/${s.id}/variants/${v.id}`, { method: 'DELETE' }); selectedVariant = null; pairVariant = null; await refresh(); toast('颜色资料已删除'); } catch (e) { showError(e); } };
    }
    $('#delete-style').onclick = async () => { if (!await confirmAction(`删除整个“${s.sku}”及所有颜色、图片和对应提示词？此操作无法撤销。`)) return; try { await api(`/api/styles/${s.id}`, { method: 'DELETE' }); selectedStyle = null; selectedVariant = null; pairVariant = null; await refresh(); toast('款式已删除'); } catch (e) { showError(e); } };
  }
  $('#add-style').addEventListener('click', async () => { let index = 1; while (state.styles.some(s => s.sku === `待填写-${String(index).padStart(3, '0')}`)) index++; const sku = `待填写-${String(index).padStart(3, '0')}`; try { const s = await api('/api/styles', jsonOptions('POST', { sku })); selectedStyle = s.id; selectedVariant = null; await refresh(); $('#style-sku')?.focus(); toast('已新增款式，请填写款号并添加颜色'); } catch (e) { showError(e); } });
  async function upload(route, file, method = 'PUT') { const response = await fetch(route, { method, headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, body: file }); const result = await response.json(); if (!response.ok) throw new Error(result.error || '上传失败'); return result; }

  function renderPairs() {
    $('#pair-count').textContent = `${Object.values(state.pairs).filter(p => p.prompt?.trim()).length} 组已写`;
    const select = $('#pair-benchmark');
    select.innerHTML = state.benchmarks.length ? state.benchmarks.map(b => `<option value="${b.id}" ${b.id === pairBenchmark ? 'selected' : ''}>${esc(b.name)}</option>`).join('') : '<option value="">请先添加对标视频</option>';
    select.disabled = !state.benchmarks.length;
    select.onchange = event => { pairBenchmark = event.target.value; renderPairs(); };
    const b = state.benchmarks.find(x => x.id === pairBenchmark);
    const variants = allVariants();
    $('#pair-style-list').innerHTML = variants.length ? variants.map(({ style, variant }) => { const written = b && state.pairs[pairKey(b, variant)]?.prompt?.trim(); return `<div class="pair-style ${variant.id === pairVariant ? 'active' : ''}" data-pair-variant="${variant.id}"><div><b>${esc(style.sku)} · ${esc(variant.color)}</b><small>${esc(style.name || '未命名款式')} · ${variant.image ? '图片已存' : '图片待上传'}</small></div><span class="status-pill ${written ? 'ready' : 'warn'}">${written ? '已写' : '待写'}</span></div>`; }).join('') : `<div class="empty empty-compact">${icon('shirt')}<strong>请先添加款式颜色</strong></div>`;
    $$('[data-pair-variant]').forEach(el => el.addEventListener('click', () => { pairVariant = el.dataset.pairVariant; renderPairs(); }));
    const found = variants.find(x => x.variant.id === pairVariant), s = found?.style, v = found?.variant;
    const box = $('#pair-detail');
    if (!b || !s || !v) { box.innerHTML = `<div class="empty" style="height:590px">${icon('info')}<strong>需要对标视频和款式颜色</strong><p>先在“款式资料”中添加颜色</p></div>`; return; }
    const saved = state.pairs[pairKey(b, v)]?.prompt || '';
    box.innerHTML = `<div class="detail-top"><h2>${esc(b.name)} × ${esc(s.sku)} ${esc(v.color)}</h2><p>这一颜色与这条对标视频的最终提示词独立保存</p></div><div class="detail-content"><p class="pair-intro">先参考对标提示词和此颜色的资料，再手动写最终提示词。</p><div class="reference-box"><b>对标提示词 · ${esc(b.name)}</b><p>${esc(b.prompt || '尚未填写对标提示词')}</p></div><div class="reference-box"><b>${esc(s.sku)} · ${esc(v.color)}的提示词</b><p>${esc([v.fabric, v.details].filter(Boolean).join('；') || '尚未填写此颜色提示词')}</p></div><label class="field"><div class="field-label">这一组的最终提示词 <span>手动调整，独立保存</span></div><textarea id="pair-prompt" class="pair-editor" placeholder="例如：对标视频1，7708黑色款提示词。">${esc(saved)}</textarea></label><div class="pair-actions"><button class="btn soft" id="suggest-prompt">插入组合草稿</button><button class="btn primary" id="save-pair">保存这一组</button></div><div class="upload-progress" id="pair-save-state">${saved ? '已保存到本机' : '尚未填写'}</div></div>`;
    const aiActions = document.createElement('div');
    aiActions.className = 'pair-ai-actions';
    aiActions.innerHTML = '<button type="button" class="btn primary" id="copy-pair-handoff">一键复制给 Codex / Claude</button><button type="button" class="btn" id="sync-pair-prompt">读取 MCP 写回结果</button><button type="button" class="btn" id="edit-pair-handoff-template">调整 AI 模板</button>';
    box.querySelector('.detail-top').append(aiActions);
    if (hasDialogueGap(b.prompt, saved)) {
      const note = document.createElement('div');
      note.className = 'error-note';
      note.textContent = '这条对标视频存有口播逐字稿，但当前最终提示词没有明确的台词。默认生成不会上传原视频音轨；请补充口播内容并保存后再生成。';
      box.querySelector('.detail-content').prepend(note);
    }
    $('#edit-pair-handoff-template').onclick = () => { go('settings'); $('#pair-handoff-template-card').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    $('#copy-pair-handoff').onclick = async () => {
      try { await copyText(buildPairHandoff({ benchmark: b, style: s, variant: v, template: state.settings.pairHandoffTemplate })); toast('已复制当前组合的 AI 整合指令'); }
      catch (error) { showError(new Error(`复制失败：${error.message || error}`)); }
    };
    $('#sync-pair-prompt').onclick = async () => {
      if ($('#pair-prompt').value !== saved && !await confirmAction('当前输入尚未保存。读取 MCP 结果会替换编辑框中的文字，是否继续？')) return;
      try {
        const latest = await api('/api/state');
        const next = latest.pairs[pairKey(b, v)]?.prompt || '';
        state = latest;
        renderAll();
        toast(next === saved ? '这一组暂时没有新的 MCP 写回内容' : '已读取这一组最新的最终提示词');
      } catch (error) { showError(error); }
    };
    $('#suggest-prompt').onclick = async () => { if ($('#pair-prompt').value.trim() && !await confirmAction('用组合草稿替换当前输入内容？原文字会留在存档中，直到你点击保存。')) return; $('#pair-prompt').value = `${b.name}，${s.sku}${v.color}款。\n对标要求：${b.prompt || '请补充对标提示词'}\n替换范围：${b.scope || '仅替换服装款式和面料细节'}\n此颜色要求：${[v.fabric, v.details].filter(Boolean).join('；') || '请补充此颜色细节'}\n此颜色图片作为服装版型、颜色和纹理参考；其他画面尽量保持对标视频。`; $('#pair-save-state').textContent = '草稿尚未保存，请检查并点击保存'; $('#pair-prompt').focus(); };
    $('#pair-prompt').oninput = () => { $('#pair-save-state').textContent = '有未保存的修改'; };
    $('#save-pair').onclick = async () => { try { await api(`/api/pairs/${b.id}/${v.id}`, jsonOptions('PUT', { prompt: $('#pair-prompt').value })); state.pairs[pairKey(b, v)] = { prompt: $('#pair-prompt').value }; $('#pair-save-state').textContent = '已保存到本机'; renderOverview(); renderBatch(); $('#pair-count').textContent = `${Object.values(state.pairs).filter(p => p.prompt?.trim()).length} 组已写`; const row = $(`[data-pair-variant="${v.id}"] .status-pill`); if (row) { row.className = `status-pill ${$('#pair-prompt').value.trim() ? 'ready' : 'warn'}`; row.textContent = $('#pair-prompt').value.trim() ? '已写' : '待写'; } toast('对应提示词已保存'); } catch (e) { showError(e); } };
  }

  function renderBatch() {
    const combinations = state.benchmarks.flatMap(b => allVariants().map(({ style, variant }) => ({ b, s: style, v: variant, prompt: state.pairs[pairKey(b, variant)]?.prompt?.trim() || '' })));
    const ready = combinations.filter(({ b, v }) => pairReady(b, v));
    $('#batch-count').textContent = `${combinations.length} 组 · ${ready.length} 组资料齐全`;
    $('#batch-table').innerHTML = combinations.length ? `<div class="table-wrap"><table class="job-table"><thead><tr><th>对标视频</th><th>款式 / 颜色</th><th>本地对标视频</th><th>颜色图片</th><th>手写提示词</th><th>状态</th><th></th></tr></thead><tbody>${combinations.map(({ b, s, v, prompt }) => `<tr><td><b>${esc(b.name)}</b></td><td><b>${esc(s.sku)} · ${esc(v.color)}</b><small>${esc(s.name)}</small></td><td>${b.video ? '已保存' : '未存（可生成）'}</td><td>${v.image ? '已保存' : '待上传'}</td><td>${prompt ? esc(prompt.slice(0, 32)) + (prompt.length > 32 ? '…' : '') : '待填写'}</td><td><span class="status-pill ${pairReady(b, v) ? 'ready' : 'warn'}">${pairReady(b, v) ? '可导出' : '待补'}</span></td><td><button class="btn small" data-edit-pair="${b.id}:${v.id}">编辑</button></td></tr>`).join('')}</tbody></table></div>` : `<div class="empty empty-compact">${icon('stack')}<strong>还没有可组合的资料</strong><p>至少需要一条对标视频和一个款式颜色</p></div>`;
    $$('[data-edit-pair]').forEach(el => el.onclick = () => { [pairBenchmark, pairVariant] = el.dataset.editPair.split(':'); go('pairs'); });
  }
  $('#export-jobs').onclick = async () => { try { const exportData = await api('/api/export'); if (!exportData.tasks.length) { toast('没有资料齐全的组合可导出'); return; } const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' }); const url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = `织影_任务清单_${new Date().toISOString().slice(0, 10)}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); toast(`已导出 ${exportData.tasks.length} 组任务`); } catch (e) { showError(e); } };
  function renderArchive() { $('#data-path').textContent = state.dataDir || 'data/'; $('#archive-summary').innerHTML = `<div class="archive-metric"><span>对标视频记录</span><strong>${state.benchmarks.length} 条</strong></div><div class="archive-metric"><span>已上传对标视频文件</span><strong>${state.benchmarks.filter(b => b.video).length} 个</strong></div><div class="archive-metric"><span>款式记录</span><strong>${state.styles.length} 款</strong></div><div class="archive-metric"><span>颜色记录</span><strong>${allVariants().length} 色</strong></div><div class="archive-metric"><span>已上传颜色图片</span><strong>${allVariants().filter(({ variant }) => variant.image).length} 张</strong></div><div class="archive-metric"><span>手写对应提示词</span><strong>${Object.values(state.pairs).filter(p => p.prompt?.trim()).length} 组</strong></div>`; }
  async function renderConnection() { try { const connection = await api('/api/connection'); $('#api-base-url').value = connection.baseUrl || ''; $('#api-proxy-url').value = connection.proxyUrl || ''; $('#api-key').value = ''; $('#connection-status').textContent = connection.hasKey ? '本机已保存密钥' : '未设置密钥'; $('#connection-status').className = `status-pill ${connection.hasKey ? 'ready' : 'warn'}`; $('#connection-message').textContent = connection.hasKey ? '密钥已由 Windows 当前用户加密保存；重启后自动恢复' : '请输入密钥并保存'; } catch (e) { showError(e); } }
  $('#save-connection').onclick = async () => { try { const result = await api('/api/connection', jsonOptions('PUT', { baseUrl: $('#api-base-url').value, proxyUrl: $('#api-proxy-url').value, key: $('#api-key').value })); $('#api-key').value = ''; $('#connection-status').textContent = result.hasKey ? '本机已保存密钥' : '未设置密钥'; $('#connection-status').className = `status-pill ${result.hasKey ? 'ready' : 'warn'}`; $('#connection-message').textContent = '连接资料已保存；可点击检查账户与模型目录'; toast('API 设置已保存'); } catch (e) { showError(e); } };
  $('#clear-api-key').onclick = async () => { try { await api('/api/connection/key', { method: 'DELETE' }); await renderConnection(); toast('本机密钥已删除'); } catch (e) { showError(e); } };
  const handoffCard = document.createElement('div');
  handoffCard.id = 'pair-handoff-template-card';
  handoffCard.className = 'card card-pad api-extra-card';
  handoffCard.innerHTML = '<div class="card-head"><div><h2>Codex / Claude 整合指令模板</h2><p class="hint">“对应提示词”页的一键复制使用此模板。修改后保存到本机，新的复制立即生效。</p></div></div><p class="hint">可使用 {{benchmarkName}}、{{benchmarkId}}、{{sku}}、{{styleId}}、{{color}}、{{variantId}}、{{styleName}}。保留三个 ID 占位符和 set_pair_prompt 写回步骤。默认模板要求明确处理口播逐字台词与时间点。</p><label class="field"><div class="field-label">完整指令模板</div><textarea id="pair-handoff-template-editor" class="handoff-template-editor" spellcheck="false"></textarea></label><div class="pair-actions"><button class="btn" id="pair-handoff-template-default">恢复默认内容</button><button class="btn" id="pair-handoff-template-preview">预览当前组合</button><button class="btn primary" id="pair-handoff-template-save">保存模板</button></div><p id="pair-handoff-template-status" class="hint">模板只影响以后复制的指令，不会批量改动已经保存的最终提示词。</p><pre id="pair-handoff-template-preview-text" class="handoff-template-preview" hidden></pre>';
  $('#page-settings').append(handoffCard);
  function renderHandoffSettings() {
    $('#pair-handoff-template-editor').value = state.settings.pairHandoffTemplate || DEFAULT_PAIR_HANDOFF_TEMPLATE;
    $('#pair-handoff-template-status').textContent = state.settings.pairHandoffTemplate ? '正在使用本机自定义模板' : '正在使用默认模板';
    $('#pair-handoff-template-preview-text').hidden = true;
  }
  $('#pair-handoff-template-editor').oninput = () => { $('#pair-handoff-template-status').textContent = '有未保存的模板修改'; };
  $('#pair-handoff-template-default').onclick = () => { $('#pair-handoff-template-editor').value = DEFAULT_PAIR_HANDOFF_TEMPLATE; $('#pair-handoff-template-status').textContent = '已恢复默认内容，点击“保存模板”后生效'; $('#pair-handoff-template-preview-text').hidden = true; };
  $('#pair-handoff-template-preview').onclick = () => {
    try {
      const b = state.benchmarks.find(x => x.id === pairBenchmark);
      const found = allVariants().find(x => x.variant.id === pairVariant);
      const text = buildPairHandoff({ benchmark: b, style: found?.style, variant: found?.variant, template: $('#pair-handoff-template-editor').value });
      $('#pair-handoff-template-preview-text').textContent = text;
      $('#pair-handoff-template-preview-text').hidden = false;
      $('#pair-handoff-template-status').textContent = `预览：${b.name} × ${found.style.sku} ${found.variant.color}`;
    } catch (e) { showError(e); }
  };
  $('#pair-handoff-template-save').onclick = async () => {
    try {
      const text = $('#pair-handoff-template-editor').value;
      const template = text === DEFAULT_PAIR_HANDOFF_TEMPLATE ? '' : validatePairHandoffTemplate(text);
      const result = await api('/api/settings/pair-handoff', jsonOptions('PUT', { template }));
      state.settings.pairHandoffTemplate = result.template || undefined;
      $('#pair-handoff-template-status').textContent = result.template ? '自定义模板已保存到本机' : '默认模板已恢复并保存';
      toast('AI 整合指令模板已保存');
    } catch (e) { showError(e); }
  };
  refresh().catch(error => { $('#toast').textContent = `无法连接本地服务：${error.message}`; $('#toast').classList.add('show'); });
})();

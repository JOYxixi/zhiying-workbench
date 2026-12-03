(() => {
  'use strict';
  const page = document.querySelector('#page-archive');
  const archiveNav = document.querySelector('[data-route="archive"]');
  const historyNav = document.querySelector('[data-route="history"]');
  const sidebar = archiveNav?.closest('.sidebar');
  if (sidebar && archiveNav && historyNav) {
    const group = document.createElement('div');
    group.className = 'nav-archive-group';
    group.append(archiveNav, historyNav);
    sidebar.querySelector('.nav-title')?.after(group);
    archiveNav.classList.remove('active');
    archiveNav.classList.add('section-active');
    historyNav.classList.add('nav-subitem');
    historyNav.setAttribute('title', '本地档案 · 生成历史');
  }
  document.querySelectorAll('#mobile-nav option').forEach(option => {
    if (option.value === 'archive') option.textContent = '本地档案 · 生成成片';
    if (option.value === 'history') option.textContent = '本地档案 · 生成历史';
  });
  document.querySelectorAll('.page').forEach(item => item.classList.toggle('active', item.id === 'page-archive'));
  if (document.querySelector('#mobile-nav option[value="archive"]')) document.querySelector('#mobile-nav').value = 'archive';
  document.querySelector('#breadcrumb').textContent = '本地档案';
  window.dispatchEvent(new CustomEvent('zhiying:route', { detail: { route: 'archive' } }));
  const archiveHeader = page.querySelector('.page-header');
  const historyButton = document.createElement('button');
  historyButton.type = 'button'; historyButton.className = 'btn'; historyButton.textContent = '生成历史';
  historyButton.addEventListener('click', () => document.querySelector('[data-route="history"]')?.click());
  archiveHeader?.lastElementChild?.replaceWith(historyButton);
  const card = document.createElement('div');
  card.className = 'card card-pad api-extra-card';
  card.innerHTML = `<div class="card-head"><h2>批量导入 / 导出款式资料</h2></div><p class="hint">ZIP 包含款号、款式名称、各颜色主图、面料和细节提示词。导入时按“款号 + 颜色”合并；已有同名颜色的描述和图片会更新。</p><div class="pair-actions"><button class="btn" id="style-export">导出全部款式 ZIP</button><input id="style-import-file" type="file" accept=".zip,application/zip"><button class="btn" id="style-preview" disabled>预览导入</button><button class="btn primary" id="style-import" disabled>确认导入</button></div><div id="style-archive-status" class="hint" style="margin-top:14px"></div>`;
  page.append(card);
  const $ = selector => card.querySelector(selector);
  let preview = null;
  const status = message => { $('#style-archive-status').textContent = message; };
  const errorMessage = async response => { try { return (await response.json()).error || `HTTP ${response.status}`; } catch { return `HTTP ${response.status}`; } };
  $('#style-export').onclick = async () => {
    status('正在打包款式资料…');
    try {
      const response = await fetch('/api/styles/archive');
      if (!response.ok) throw new Error(await errorMessage(response));
      const blob = await response.blob();
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = `HuoNiao_款式资料_${new Date().toISOString().slice(0, 10)}.zip`; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status(`已导出 ZIP（${(blob.size / 1024 / 1024).toFixed(1)} MB）。`);
    } catch (error) { status(`导出失败：${error.message}`); }
  };
  $('#style-import-file').onchange = () => { preview = null; $('#style-preview').disabled = !$('#style-import-file').files.length; $('#style-import').disabled = true; status($('#style-import-file').files[0]?.name || ''); };
  $('#style-preview').onclick = async () => {
    const file = $('#style-import-file').files[0]; if (!file) return;
    status('正在检查 ZIP 内容…');
    try {
      const response = await fetch('/api/styles/archive/preview', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file });
      if (!response.ok) throw new Error(await errorMessage(response));
      preview = await response.json();
      $('#style-import').disabled = false;
      status(`共 ${preview.styles} 款、${preview.colors} 色、${preview.images} 张图；将新增 ${preview.addedStyles} 款 / ${preview.addedColors} 色，更新 ${preview.updatedStyles} 款 / ${preview.updatedColors} 色。`);
    } catch (error) { preview = null; $('#style-import').disabled = true; status(`预览失败：${error.message}`); }
  };
  $('#style-import').onclick = async () => {
    const file = $('#style-import-file').files[0]; if (!file || !preview) return;
    if (!window.confirm(`确认导入 ${preview.styles} 款、${preview.colors} 色？同款号同颜色的描述与图片会更新。`)) return;
    status('正在导入并保存主图…');
    try {
      const response = await fetch('/api/styles/archive/import', { method: 'POST', headers: { 'Content-Type': 'application/zip', 'X-Import-Confirmed': 'yes' }, body: file });
      if (!response.ok) throw new Error(await errorMessage(response));
      const result = await response.json();
      status(`导入完成：${result.styles} 款、${result.colors} 色。`);
      sessionStorage.setItem('huoniao-show-archive', '1');
      location.reload();
    } catch (error) { status(`导入失败：${error.message}`); }
  };
  if (sessionStorage.getItem('huoniao-show-archive')) { sessionStorage.removeItem('huoniao-show-archive'); document.querySelector('[data-route="archive"]')?.click(); }
})();

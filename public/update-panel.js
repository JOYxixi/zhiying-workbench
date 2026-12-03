(() => {
  'use strict';
  const banner = document.createElement('div');
  banner.className = 'update-banner';
  banner.hidden = true;
  banner.innerHTML = '<span id="update-message"></span><button type="button" class="btn small" id="update-action">立即更新</button>';
  if (window.zhiyingNoticePanel) window.zhiyingNoticePanel.add(banner);
  else document.querySelector('.topbar').after(banner);
  const message = banner.querySelector('#update-message'), action = banner.querySelector('#update-action');
  const request = async (url, options) => {
    const response = await fetch(url, { cache: 'no-store', ...options });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  };
  let latest = '', updating = false;
  async function check() {
    if (updating) return;
    try {
      const status = await request('/api/update');
      if (!status.available && !status.blocked) { banner.hidden = true; return; }
      banner.hidden = false;
      latest = status.latest;
      message.textContent = status.blocked ? `更新检查：${status.blocked}` : `发现新版本 ${status.latest}（当前 ${status.current}）。本机资料会先备份。`;
      action.hidden = !status.canInstall;
      action.disabled = false;
      action.textContent = '立即更新';
    } catch (error) {
      banner.hidden = false;
      message.textContent = `暂时无法检查更新：${error.message}`;
      action.hidden = false;
      action.disabled = false;
      action.textContent = '重试检查';
      latest = '';
    }
  }
  async function waitForVersion(target) {
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      try {
        const status = await request('/api/update/local');
        if (status.current === target) { location.reload(); return; }
      } catch { /* 服务重启期间连接会暂时中断。 */ }
    }
    updating = false;
    message.textContent = '更新尚未完成。请查看安装目录 backups/update.log，或重新检查更新。';
    action.disabled = false;
    action.textContent = '重试检查';
    latest = '';
  }
  action.onclick = async () => {
    if (!latest) return check();
    if (!window.confirm(`安装新版本 ${latest}？更新器会备份本地资料并短暂重启网页。`)) return;
    action.disabled = true;
    try {
      const result = await request('/api/update', { method: 'POST' });
      updating = true;
      message.textContent = `正在安装 ${result.target}，服务重启后页面会自动刷新…`;
      waitForVersion(result.target);
    } catch (error) { action.disabled = false; message.textContent = `更新未启动：${error.message}`; }
  };
  check();
  setInterval(check, 10 * 60 * 1000);
})();

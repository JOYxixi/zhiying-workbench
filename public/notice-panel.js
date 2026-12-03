(() => {
  'use strict';
  const panel = document.createElement('details');
  panel.className = 'notice-drawer';
  panel.hidden = true;
  panel.innerHTML = '<summary><span>系统消息</span><span class="notice-count"></span></summary><div class="notice-list"></div>';
  document.querySelector('.topbar').after(panel);
  const list = panel.querySelector('.notice-list');
  const count = panel.querySelector('.notice-count');
  const observer = new MutationObserver(sync);
  observer.observe(list, { childList: true });

  function sync() {
    const visible = [...list.children].filter(item => !item.hidden);
    panel.hidden = visible.length === 0;
    count.textContent = visible.length ? `${visible.length} 条提醒` : '';
    if (!visible.length) panel.open = false;
  }

  window.zhiyingNoticePanel = {
    add(item) {
      list.append(item);
      observer.observe(item, { attributes: true, attributeFilter: ['hidden'] });
      sync();
    },
  };
})();

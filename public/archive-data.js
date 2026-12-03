((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.archiveData = api;
})(globalThis, () => {
  function filterResults(jobs, archive, search = '', filter = 'all') {
    const query = String(search || '').trim().toLocaleLowerCase();
    const favorites = archive?.favorites || {};
    return (jobs || []).filter(job => {
      const isFavorite = Object.prototype.hasOwnProperty.call(favorites, job.id);
      if (filter === 'favorites' && !isFavorite) return false;
      if (filter === 'uncategorized' && (!isFavorite || favorites[job.id])) return false;
      if (filter.startsWith('folder:') && favorites[job.id] !== filter.slice('folder:'.length)) return false;
      if (!query) return true;
      return [job.id, job.taskId, job.batchId, job.windowLabel, job.benchmarkName, job.sku, job.styleName, job.color, job.resultFile, job.model]
        .some(value => String(value || '').toLocaleLowerCase().includes(query));
    });
  }
  const PAGE_SIZES = [10, 20, 50];
  function pageNumber(value) { return Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) || 1 : 1; }
  function paginateItems(items, page = 1, pageSize = 20) {
    pageSize = PAGE_SIZES.includes(Number(pageSize)) ? Number(pageSize) : 20;
    const total = items.length, pageCount = Math.max(1, Math.ceil(total / pageSize));
    page = Math.min(pageNumber(page), pageCount);
    const offset = (page - 1) * pageSize;
    return { items: items.slice(offset, offset + pageSize), total, page, pageSize, pageCount, start: total ? offset + 1 : 0, end: Math.min(offset + pageSize, total) };
  }
  function paginateGroups(groups, page, pageSize) {
    const result = paginateItems(groups.flatMap(group => group.jobs), page, pageSize);
    const ids = new Set(result.items.map(job => job.id));
    return { ...result, groups: groups.map(group => ({ ...group, totalCount: group.jobs.length, jobs: group.jobs.filter(job => ids.has(job.id)) })).filter(group => group.jobs.length) };
  }
  function readPaginationState(storage, key, filters) {
    let saved;
    try { saved = JSON.parse(storage?.getItem(key) || 'null'); } catch {}
    return { page: pageNumber(saved?.page), pageSize: PAGE_SIZES.includes(saved?.pageSize) ? saved.pageSize : 20,
      filters: Object.fromEntries(Object.entries(filters).map(([name, fallback]) => [name, typeof saved?.filters?.[name] === 'string' ? saved.filters[name] : fallback])) };
  }
  function writePaginationState(storage, key, state) { try { storage?.setItem(key, JSON.stringify(state)); } catch {} }
  function createPager({ list, label, storageKey, filters = {}, onChange }) {
    const doc = list.ownerDocument;
    let storage; try { storage = doc.defaultView.localStorage; } catch {}
    const state = readPaginationState(storage, storageKey, filters);
    const bars = [false, true].map(bottom => {
      const nav = doc.createElement('nav');
      nav.className = 'pagination-bar'; nav.setAttribute('aria-label', `${label}分页${bottom ? '底部' : '顶部'}`);
      nav.innerHTML = '<span class="pagination-summary" role="status" aria-live="polite"></span><label>每页 <select data-page-size><option value="10">10 条</option><option value="20">20 条</option><option value="50">50 条</option></select></label><div class="pagination-buttons"><button type="button" class="btn small" data-page="first">首页</button><button type="button" class="btn small" data-page="previous">上一页</button><label>第 <input type="number" min="1" step="1" data-page-jump> 页</label><button type="button" class="btn small" data-page="next">下一页</button><button type="button" class="btn small" data-page="last">末页</button></div>';
      nav.querySelector('[data-page-size]').setAttribute('aria-label', `${label}每页条数`);
      nav.querySelector('[data-page-jump]').setAttribute('aria-label', `${label}跳转页码`);
      if (bottom) list.after(nav); else list.before(nav);
      nav.addEventListener('click', event => {
        const button = event.target.closest('[data-page]'); if (!button || button.disabled) return;
        const last = Number(nav.querySelector('[data-page-jump]').max) || 1;
        state.page = ({ first: 1, previous: state.page - 1, next: state.page + 1, last })[button.dataset.page];
        writePaginationState(storage, storageKey, state); onChange();
        if (bottom) bars[0].scrollIntoView?.({ block: 'start' });
      });
      nav.addEventListener('change', event => {
        if (event.target.matches('[data-page-size]')) { state.pageSize = Number(event.target.value); state.page = 1; }
        else if (event.target.matches('[data-page-jump]')) state.page = pageNumber(event.target.value);
        else return;
        writePaginationState(storage, storageKey, state); onChange();
        if (event.target.matches('[data-page-jump]')) event.target.value = String(state.page);
      });
      nav.addEventListener('keydown', event => {
        if (event.key === 'Enter' && event.target.matches('[data-page-jump]')) { event.preventDefault(); event.target.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true })); }
      });
      return nav;
    });
    function update(result) {
      state.page = result.page;
      writePaginationState(storage, storageKey, state);
      for (const bar of bars) {
        bar.querySelector('.pagination-summary').textContent = `共 ${result.total} 条 · 第 ${result.page} / ${result.pageCount} 页 · 显示 ${result.start}–${result.end} 条`;
        bar.querySelector('[data-page-size]').value = String(state.pageSize);
        const jump = bar.querySelector('[data-page-jump]'); jump.max = String(result.pageCount);
        if (doc.activeElement !== jump) jump.value = String(result.page);
        for (const button of bar.querySelectorAll('[data-page]')) button.disabled = ['first', 'previous'].includes(button.dataset.page) ? result.page <= 1 : result.page >= result.pageCount;
      }
      return result;
    }
    return {
      get filters() { return { ...state.filters }; },
      setFilters(next) {
        if (JSON.stringify(state.filters) !== JSON.stringify(next)) { state.filters = { ...next }; state.page = 1; writePaginationState(storage, storageKey, state); }
      },
      paginate(items) { return update(paginateItems(items, state.page, state.pageSize)); },
      paginateGroups(groups) { return update(paginateGroups(groups, state.page, state.pageSize)); },
    };
  }
  return { filterResults, paginateItems, paginateGroups, readPaginationState, writePaginationState, createPager };
});

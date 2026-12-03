'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { paginateItems, paginateGroups, readPaginationState, writePaginationState, filterResults } = require('../public/archive-data');

test('pagination bounds media to one page and never loses or duplicates records', () => {
  const items = Array.from({ length: 53 }, (_, id) => ({ id }));
  const pages = [1, 2, 3].map(page => paginateItems(items, page, 20));
  assert.deepEqual(pages.map(page => page.items.length), [20, 20, 13]);
  assert.deepEqual(pages.flatMap(page => page.items), items);
  assert.equal(paginateItems(items, 99, 20).page, 3);
  assert.deepEqual(paginateItems([], 8, 20), { items: [], total: 0, page: 1, pageSize: 20, pageCount: 1, start: 0, end: 0 });
});
test('search and favorites are applied across all records before selecting a page', () => {
  const jobs = Array.from({ length: 63 }, (_, id) => ({ id: String(id), sku: id === 60 ? '1829' : '911' }));
  const filtered = filterResults(jobs, { favorites: { '60': null } }, '1829', 'favorites');
  assert.deepEqual(paginateItems(filtered, 9, 20).items.map(job => job.id), ['60']);
});
test('history limits jobs even when a single batch crosses a page boundary', () => {
  const groups = [{ id: 'a', jobs: Array.from({ length: 23 }, (_, id) => ({ id })) }, { id: 'b', jobs: [{ id: 23 }, { id: 24 }] }];
  const page = paginateGroups(groups, 2, 20);
  assert.equal(page.items.length, 5);
  assert.deepEqual(page.groups.map(group => [group.id, group.jobs.length, group.totalCount]), [['a', 3, 23], ['b', 2, 2]]);
  assert.equal(groups[0].jobs.length, 23);
});
test('each panel remembers page, size and filters without sharing state', () => {
  const values = new Map();
  const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
  const saved = { page: 4, pageSize: 10, filters: { search: '1829', filter: 'favorites' } };
  writePaginationState(storage, 'archive', saved);
  assert.deepEqual(readPaginationState(storage, 'archive', { search: '', filter: 'all' }), saved);
  assert.equal(readPaginationState(storage, 'history', { search: '', filter: '' }).page, 1);
});
test('corrupted or unavailable browser storage falls back safely', () => {
  const broken = { getItem() { throw Error('blocked'); }, setItem() { throw Error('full'); } };
  assert.equal(readPaginationState(broken, 'x', {}).pageSize, 20);
  assert.doesNotThrow(() => writePaginationState(broken, 'x', {}));
  assert.equal(readPaginationState({ getItem: () => '{' }, 'x', {}).page, 1);
  assert.deepEqual(readPaginationState({ getItem: () => '{"page":-2,"pageSize":999,"filters":{"search":42}}' }, 'x', { search: '' }), { page: 1, pageSize: 20, filters: { search: '' } });
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { filterResults } = require('../public/archive-data');

const jobs = [
  { id: 'local-a', taskId: 'task-abc', batchId: 'f7347609-4f07-4837-8286-d5223d3b2f9b', sku: '271', color: '灰色' },
  { id: 'local-b', taskId: 'task-def', batchId: 'batch-two', sku: '823', color: '黑色' },
];
const archive = { folders: [{ id: 'folder-a', name: '待发布' }], favorites: { 'local-a': 'folder-a', 'local-b': null } };

test('video search matches batch prefixes, platform task IDs and product details', () => {
  assert.deepEqual(filterResults(jobs, archive, 'f7347609').map(job => job.id), ['local-a']);
  assert.deepEqual(filterResults(jobs, archive, 'TASK-DEF').map(job => job.id), ['local-b']);
  assert.deepEqual(filterResults(jobs, archive, '823').map(job => job.id), ['local-b']);
});

test('video filters separate all favorites, uncategorized favorites and folders', () => {
  assert.deepEqual(filterResults(jobs, archive, '', 'favorites').map(job => job.id), ['local-a', 'local-b']);
  assert.deepEqual(filterResults(jobs, archive, '', 'uncategorized').map(job => job.id), ['local-b']);
  assert.deepEqual(filterResults(jobs, archive, '', 'folder:folder-a').map(job => job.id), ['local-a']);
});

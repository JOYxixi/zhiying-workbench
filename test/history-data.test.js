'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { groupJobsByBatch, normalizeProgress, getJobProgress, formatTerminalNotification, createFailureWatch, createTerminalWatch } = require('../public/history-data');

test('history groups newest batches and filters one batch without losing older jobs', () => {
  const batches = [{ id: 'a', createdAt: '2026-01-01', modelName: '模型A' }, { id: 'b', createdAt: '2026-02-01', modelName: '模型B' }];
  const jobs = [{ id: 'one', batchId: 'a', createdAt: '2026-01-01' }, { id: 'two', batchId: 'b', createdAt: '2026-02-01' }, { id: 'old', batchId: 'missing', createdAt: '2025-01-01' }];
  assert.deepEqual(groupJobsByBatch(jobs, batches).map(group => group.id), ['b', 'a', 'missing']);
  assert.deepEqual(groupJobsByBatch(jobs, batches, 'a')[0].jobs.map(job => job.id), ['one']);
});

test('failure watch only alerts on a new transition to failed', () => {
  const alerts = [], watch = createFailureWatch(job => alerts.push(job.id));
  watch.scan([{ id: 'old', status: 'failed' }, { id: 'new', status: 'processing' }]);
  watch.scan([{ id: 'old', status: 'failed' }, { id: 'new', status: 'failed' }]);
  watch.scan([{ id: 'old', status: 'failed' }, { id: 'new', status: 'failed' }]);
  assert.deepEqual(alerts, ['new']);
});

test('terminal watch alerts once when a job newly completes or fails', () => {
  const alerts = [], watch = createTerminalWatch(job => alerts.push(`${job.id}:${job.status}`));
  watch.scan([{ id: 'done', status: 'downloading' }, { id: 'bad', status: 'processing' }]);
  watch.scan([{ id: 'done', status: 'completed' }, { id: 'bad', status: 'failed' }]);
  watch.scan([{ id: 'done', status: 'completed' }, { id: 'bad', status: 'failed' }]);
  assert.deepEqual(alerts, ['done:completed', 'bad:failed']);
});

test('history search matches local task, platform task and batch IDs', () => {
  const jobs = [
    { id: 'local-123', taskId: 'remote-abc', batchId: 'batch-x' },
    { id: 'local-456', taskId: 'remote-def', batchId: 'batch-y' },
  ];
  assert.deepEqual(groupJobsByBatch(jobs, [], '', 'REMOTE-ABC').flatMap(group => group.jobs.map(job => job.id)), ['local-123']);
  assert.deepEqual(groupJobsByBatch(jobs, [], '', 'batch-y').flatMap(group => group.jobs.map(job => job.id)), ['local-456']);
});

test('terminal notification includes searchable IDs and explains when no platform ID exists', () => {
  const preSubmitFailure = formatTerminalNotification({
    id: 'local-job-7708', batchId: 'batch-7708', benchmarkName: '测试视频', sku: '7708', color: '黑色',
    status: 'failed', error: '第 1 张款式参考图转换 JPG 失败', taskId: null,
  });
  assert.match(preSubmitFailure, /本地任务 ID：local-job-7708/);
  assert.match(preSubmitFailure, /批次 ID：batch-7708/);
  assert.match(preSubmitFailure, /平台任务 ID：未生成（失败发生在提交视频请求前）/);

  const submittedFailure = formatTerminalNotification({
    id: 'local-job-2', batchId: 'batch-2', taskId: 'remote-task-2', status: 'failed', error: '生成失败', submittedRequest: {},
  });
  assert.match(submittedFailure, /平台任务 ID：remote-task-2/);
  assert.doesNotMatch(submittedFailure, /未生成（失败发生在提交视频请求前）/);
});

test('progress distinguishes an explicit zero from a provider that omitted progress', () => {
  assert.equal(normalizeProgress(' 34% '), 34);
  assert.equal(normalizeProgress('unknown'), null);
  assert.equal(getJobProgress({ status: 'processing', progress: 0, progressKnown: true }), 0);
  assert.equal(getJobProgress({ status: 'processing', progress: 0 }), null);
  assert.equal(getJobProgress({ status: 'completed', progressKnown: false }), 100);
});

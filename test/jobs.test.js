const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createJobEngine } = require('../jobs');

function fixture(t, client, notify) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-jobs-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dataDir, 'assets'));
  fs.writeFileSync(path.join(dataDir, 'assets', 'source.mp4'), 'video');
  fs.writeFileSync(path.join(dataDir, 'assets', 'image.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVR4nGP4z8DQAMIMMAYAOOgF/REzMMkAAAAASUVORK5CYII=', 'base64'));
  const state = { benchmarks: [{ id: 'b1', name: '对标1', video: { stored: 'source.mp4', mime: 'video/mp4' } }], styles: [{ id: 's1', sku: '7708', variants: [{ id: 'v1', color: '黑色', image: { stored: 'image.png', mime: 'image/png' } }, { id: 'v2', color: '白色' }] }], pairs: { 'b1:v1': { prompt: '保持镜头，只改服装' }, 'b1:v2': { prompt: '白色' } }, batches: [], jobs: [] };
  let saves = 0;
  const engine = createJobEngine({ state, dataDir, save: () => { saves++; }, getClient: () => client, notify });
  return { state, engine, dataDir, saves: () => saves };
}

test('preview filters incomplete pairs and estimates per-call price', t => {
  const { engine } = fixture(t, {});
  const preview = engine.preview({ model: { id: 'model1', pricing: { type: 'per_call', amount: 4.8, currency: 'CNY' } }, pairKeys: ['b1:v1', 'b1:v2'] });
  assert.equal(preview.tasks.length, 1);
  assert.equal(preview.tasks[0].pairKey, 'b1:v1');
  assert.equal(preview.estimate.amount, 4.8);
});

test('confirmed batch snapshots media and completes one job to local result', async t => {
  const calls = [];
  const client = {
    uploadFile: async (file, mime) => { calls.push(['upload', path.basename(file), mime]); return { url: `https://files.test/${path.basename(file)}` }; },
    createVideo: async payload => { calls.push(['create', payload]); return { id: 'remote-1', status: 'queued' }; },
    getVideo: async () => ({ id: 'remote-1', status: 'completed', video_url: 'https://files.test/result.mp4' }),
    downloadVideo: async (_url, file) => { fs.writeFileSync(file, 'result'); return { path: file, bytes: 6 }; },
  };
  const { engine, state, dataDir } = fixture(t, client);
  assert.throws(() => engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'] }), /确认/);
  const batch = engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], seconds: 15, aspectRatio: '9:16', resolution: '720p', apiEndpoint: 'https://example.test/v1/videos', windowLabel: '窗口三', confirmed: true });
  assert.equal(batch.jobIds.length, 1);
  assert.equal(batch.apiEndpoint, 'https://example.test/v1/videos');
  assert.equal(batch.windowLabel, '窗口三');
  assert.equal(state.jobs[0].windowLabel, '窗口三');
  fs.rmSync(path.join(dataDir, 'assets', 'source.mp4'));
  fs.rmSync(path.join(dataDir, 'assets', 'image.png'));
  await engine.tick();
  assert.equal(state.jobs[0].taskId, 'remote-1');
  assert.deepEqual(calls.find(x => x[0] === 'create')[1].prompt, '保持镜头，只改服装');
  assert.equal('videos' in calls.find(x => x[0] === 'create')[1], false);
  assert.deepEqual(state.jobs[0].submittedRequest, calls.find(x => x[0] === 'create')[1]);
  assert.equal(calls.find(x => x[0] === 'create')[1].resolution, '720p');
  assert.equal(calls.filter(x => x[0] === 'upload').length, 1);
  assert.match(calls.find(x => x[0] === 'upload')[1], /-upload\.jpg$/);
  await engine.tick();
  assert.equal(state.jobs[0].status, 'completed');
  assert.equal(state.jobs[0].resultFile, `窗口三_${state.jobs[0].id}.mp4`);
  assert.equal(fs.readFileSync(path.join(dataDir, 'results', state.jobs[0].resultFile), 'utf8'), 'result');
});

test('window labels safely rename completed result files and update the job record', t => {
  const { engine, state, dataDir } = fixture(t, {});
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  const job = state.jobs[0];
  job.status = 'completed';
  job.resultFile = `${job.id}.mp4`;
  const oldPath = path.join(dataDir, 'results', job.resultFile);
  fs.writeFileSync(oldPath, 'saved-video');

  assert.throws(() => engine.setWindowLabel(job.id, '../other'), /窗口标记/);
  assert.equal(fs.existsSync(oldPath), true);
  const updated = engine.setWindowLabel(job.id, '窗口三');
  assert.equal(updated.windowLabel, '窗口三');
  assert.equal(updated.resultFile, `窗口三_${job.id}.mp4`);
  assert.equal(fs.existsSync(oldPath), false);
  assert.equal(fs.readFileSync(path.join(dataDir, 'results', updated.resultFile), 'utf8'), 'saved-video');
});

test('manual progress refresh reads the latest provider progress without submitting a new job', async t => {
  const calls = [];
  const client = {
    getVideo: async id => { calls.push(id); return { id, status: 'processing', progress: 43 }; },
  };
  const { engine, state } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  Object.assign(state.jobs[0], { taskId: 'remote-1', status: 'processing', progress: 12, progressKnown: true, nextPollAt: new Date(Date.now() + 60000).toISOString() });
  const result = await engine.refreshProgress();
  assert.equal(result.checked, 1);
  assert.equal(result.errors.length, 0);
  assert.deepEqual(calls, ['remote-1']);
  assert.equal(state.jobs[0].progress, 43);
  assert.equal(state.jobs[0].progressKnown, true);
  assert.equal(state.jobs[0].status, 'processing');
  assert.equal(state.jobs[0].taskId, 'remote-1');
});

test('manual progress refresh preserves status and previous progress on provider errors', async t => {
  const client = { getVideo: async () => { throw Object.assign(new Error('temporary provider error'), { status: 502 }); } };
  const { engine, state } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  Object.assign(state.jobs[0], { taskId: 'remote-1', status: 'processing', progress: 43, progressKnown: true });
  const result = await engine.refreshProgress();
  assert.equal(result.checked, 1);
  assert.equal(result.errors.length, 1);
  assert.equal(state.jobs[0].status, 'processing');
  assert.equal(state.jobs[0].progress, 43);
  assert.match(state.jobs[0].error, /temporary provider error/);
  assert.ok(state.jobs[0].nextPollAt);
});

test('manual progress refresh keeps the last real percentage when provider omits progress', async t => {
  const client = { getVideo: async () => ({ status: 'processing' }) };
  const { engine, state } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  Object.assign(state.jobs[0], { taskId: 'remote-1', status: 'processing', progress: 43, progressKnown: true });
  const result = await engine.refreshProgress();
  assert.equal(result.checked, 1);
  assert.equal(state.jobs[0].progress, 43);
  assert.equal(state.jobs[0].progressKnown, true);
});

test('temporary status polling network errors keep the same remote task active', async t => {
  let reads = 0;
  let creates = 0;
  const client = {
    uploadFile: async () => ({ url: 'https://files.test/input' }),
    createVideo: async () => { creates++; return { id: 'remote-stable', status: 'queued' }; },
    getVideo: async id => {
      assert.equal(id, 'remote-stable');
      reads++;
      if (reads === 1) throw new Error('API 网络请求失败：fetch failed');
      return { id, status: 'completed', video_url: 'https://files.test/result.mp4' };
    },
    downloadVideo: async (_url, file) => { fs.writeFileSync(file, 'result'); },
  };
  const { engine, state } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  await engine.tick();
  const job = state.jobs[0];
  assert.equal(job.status, 'submitted');
  assert.equal(job.taskId, 'remote-stable');
  assert.equal(job.pollNetworkFailures, 1);
  assert.equal(creates, 1);

  job.nextPollAt = null;
  await engine.tick();
  assert.equal(job.status, 'completed');
  assert.equal(job.taskId, 'remote-stable');
  assert.equal(creates, 1);
  assert.equal(reads, 2);
});

test('terminal jobs notify once and retry delivery failures', async t => {
  const notifications = [];
  let attempts = 0;
  const client = {
    uploadFile: async () => ({ url: 'https://files.test/input' }),
    createVideo: async () => ({ id: 'remote-1' }),
    getVideo: async () => ({ status: 'failed', error: 'render failed' }),
  };
  const { engine, state } = fixture(t, client, async job => {
    attempts++;
    if (attempts === 1) throw new Error('ntfy offline');
    notifications.push({ id: job.id, batchId: job.batchId, taskId: job.taskId, status: job.status, error: job.error });
  });
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  await engine.tick();
  const job = state.jobs[0];
  assert.equal(job.status, 'failed');
  await engine.tick();
  assert.equal(job.notificationPending, true);
  assert.equal(job.notificationError, 'ntfy offline');
  await engine.tick();
  assert.equal(attempts, 2);
  assert.equal(job.notificationPending, false);
  assert.deepEqual(notifications, [{ id: job.id, batchId: job.batchId, taskId: 'remote-1', status: 'failed', error: 'render failed' }]);
  await engine.tick();
  assert.equal(attempts, 2);
});

test('image and final prompt are sufficient when benchmark video is not stored', t => {
  const { engine, state } = fixture(t, {});
  state.benchmarks[0].video = null;
  const preview = engine.preview({ model: { id: 'model1' }, pairKeys: ['b1:v1'] });
  assert.equal(preview.tasks.length, 1);
  const batch = engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  assert.equal(batch.jobIds.length, 1);
  assert.equal(state.jobs[0].videoFile, null);
});

test('PNG original stays archived while the video API receives an opaque JPEG copy', async t => {
  const uploads = [];
  const client = {
    uploadFile: async (file, mime) => { uploads.push({ file, mime, bytes: fs.readFileSync(file) }); return { url: 'https://files.test/input.jpg' }; },
    createVideo: async () => ({ id: 'remote-1', status: 'queued' }),
  };
  const { engine, state, dataDir } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  const job = state.jobs[0];
  assert.equal(job.taskId, 'remote-1');
  assert.equal(job.imageMime, 'image/png');
  assert.match(job.imageFile, /-image\.png$/);
  assert.equal(job.submittedImageMime, 'image/jpeg');
  assert.match(job.submittedImageFile, /-upload\.jpg$/);
  assert.equal(uploads[0].mime, 'image/jpeg');
  assert.deepEqual([...uploads[0].bytes.subarray(0, 3)], [255, 216, 255]);
  assert.deepEqual([...fs.readFileSync(path.join(dataDir, 'job-assets', job.imageFile)).subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
});

test('supplemental reference images are snapshotted and all image URLs are sent in order', async t => {
  const calls = [];
  const client = {
    uploadFile: async (file, mime) => { calls.push(['upload', path.basename(file), mime]); return { url: `https://files.test/${path.basename(file)}` }; },
    createVideo: async payload => { calls.push(['create', payload]); return { id: 'remote-multi', status: 'queued' }; },
  };
  const { engine, state, dataDir } = fixture(t, client);
  state.styles[0].variants[0].image.name = '裤子正面.png';
  fs.copyFileSync(path.join(dataDir, 'assets', 'image.png'), path.join(dataDir, 'assets', 'lining.png'));
  state.styles[0].variants[0].referenceImages = [{ stored: 'lining.png', mime: 'image/png', name: '绒里细节.png' }];
  const preview = engine.preview({ model: { id: 'model1' }, pairKeys: ['b1:v1'] });
  assert.deepEqual(preview.tasks[0].variantImages.map(image => image.name), ['裤子正面.png', '绒里细节.png']);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  const job = state.jobs[0];
  const request = calls.find(call => call[0] === 'create')[1];
  assert.equal(job.status, 'submitted');
  assert.equal(request.images.length, 2);
  assert.match(request.images[0], /-upload\.jpg$/);
  assert.match(request.images[1], /-2-upload\.jpg$/);
  assert.equal(calls.filter(call => call[0] === 'upload').length, 2);
  assert.equal(job.submittedImageFiles.length, 2);
});

test('failed image upload does not claim the converted JPEG was submitted to the video model', async t => {
  const client = { uploadFile: async () => { throw new Error('素材上传失败'); }, createVideo: async () => { throw new Error('不可调用'); } };
  const { engine, state } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  assert.equal(state.jobs[0].status, 'failed');
  assert.equal(state.jobs[0].submittedImageFile, undefined);
  assert.equal(state.jobs[0].taskId, null);
});

test('uncertain create never gets submitted again', async t => {
  let creates = 0;
  const client = { uploadFile: async () => ({ url: 'https://files.test/input' }), createVideo: async () => { creates++; const error = new Error('timeout'); error.uncertain = true; throw error; } };
  const { engine, state } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  await engine.tick();
  assert.equal(state.jobs[0].status, 'uncertain');
  assert.equal(creates, 1);
});

test('completed local file is not downloaded again after restart recovery', async t => {
  let downloads = 0;
  const client = { uploadFile: async () => ({ url: 'https://files.test/input' }), createVideo: async () => ({ id: 'remote-1', status: 'queued' }), getVideo: async () => ({ id: 'remote-1', status: 'completed', video_url: 'https://files.test/result.mp4' }), downloadVideo: async () => { downloads++; } };
  const { engine, state, dataDir } = fixture(t, client);
  engine.createBatch({ model: { id: 'model1' }, pairKeys: ['b1:v1'], confirmed: true });
  await engine.tick();
  const job = state.jobs[0];
  fs.writeFileSync(path.join(dataDir, 'results', `${job.id}.mp4`), 'saved-video');
  job.status = 'downloading';
  await engine.tick();
  assert.equal(downloads, 0);
  assert.equal(job.status, 'completed');
  assert.equal(job.resultFile, `${job.id}.mp4`);
});

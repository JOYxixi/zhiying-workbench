const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { createApp } = require('../server');
const compatibleTasks = { parameters: [{ name: 'images', maxItems: 9 }, { name: 'videos', maxItems: 3 }, { name: 'seconds', required: true, defaultValue: 15, options: [{ value: 15 }] }, { name: 'aspect_ratio', defaultValue: '9:16', options: [{ value: '9:16' }] }] };

function validPng() { return sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer(); }

async function fixture(t, existingDir) {
  const dataDir = existingDir || fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-'));
  const server = createApp({ dataDir, publicDir: path.join(__dirname, '..', 'public') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  if (!existingDir) t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return { dataDir, base: `http://127.0.0.1:${server.address().port}` };
}

async function api(base, route, method = 'GET', body, headers = {}) {
  const response = await fetch(base + route, {
    method,
    headers: { ...(body && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body instanceof Uint8Array ? body : body == null ? undefined : JSON.stringify(body),
  });
  const type = response.headers.get('content-type') || '';
  const result = type.includes('json') ? await response.json() : await response.arrayBuffer();
  return { status: response.status, result, response };
}

function rawGet(base, pathName, headers) {
  const target = new URL(base);
  return new Promise((resolve, reject) => {
    const request = http.get({ hostname: target.hostname, port: target.port, path: pathName, headers }, response => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
    });
    request.on('error', reject);
  });
}

function rawPost(base, pathName, headers, body) {
  const target = new URL(base);
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: target.hostname, port: target.port, path: pathName, method: 'POST', headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('homepage and browser icon use the supplied local image', async t => {
  const { base } = await fixture(t);
  const html = await (await fetch(base)).text();
  assert.match(html, /rel="icon"[^>]*href="\/icon\.png"/);
  assert.match(html, /class="brand-mark"[^>]*>\s*<img[^>]*src="\/icon\.png"/);
  assert.match(html, /src="\/pair-handoff\.js"/);
  const response = await fetch(base + '/icon.png');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^image\/png/);
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer()).slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal((await fetch(base + '/pair-handoff.js')).status, 200);
  for (const asset of ['auto-preview.js', 'notice-panel.js', 'update-panel.js', 'batch-selection.js', 'archive-data.js', 'history-data.js', 'history-panel.js']) assert.equal((await fetch(base + '/' + asset)).status, 200);
  assert.equal((await api(base, '/api/jobs/refresh', 'POST')).result.checked, 0);
});

test('archive folders classify favorites and deleting a folder keeps its videos saved', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-favorites-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const jobId = '38aa5b95-dc8e-40d5-9df4-c814c4ade9fb';
  const resultFile = `窗口二_${jobId}.mp4`;
  fs.mkdirSync(path.join(dataDir, 'results'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'results', resultFile), 'video');
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify({
    version: 3,
    settings: { projectName: '测试', apiBaseUrl: 'https://open.hongniaoai.com/v1' },
    benchmarks: [], styles: [], pairs: {}, batches: [],
    jobs: [{ id: jobId, batchId: 'f7347609-4f07-4837-8286-d5223d3b2f9b', status: 'completed', resultFile }],
  }));
  const { base } = await fixture(t, dataDir);
  const state = (await api(base, '/api/state')).result;
  assert.deepEqual(state.archive, { folders: [], favorites: {} });

  const created = await api(base, '/api/archive/folders', 'POST', { name: '待发布' });
  assert.equal(created.status, 201);
  const folderId = created.result.id;
  assert.equal((await api(base, '/api/archive/folders', 'POST', { name: '待发布' })).status, 409);
  assert.equal((await api(base, `/api/archive/favorites/${jobId}`, 'PUT', { favorite: true, folderId: 'not-a-folder' })).status, 400);
  assert.equal((await api(base, `/api/archive/favorites/${jobId}`, 'PUT', { favorite: true, folderId })).status, 200);
  assert.equal((await api(base, '/api/state')).result.archive.favorites[jobId], folderId);

  assert.equal((await api(base, `/api/archive/folders/${folderId}`, 'DELETE')).status, 200);
  const afterDelete = (await api(base, '/api/state')).result.archive;
  assert.deepEqual(afterDelete.folders, []);
  assert.equal(Object.hasOwn(afterDelete.favorites, jobId), true);
  assert.equal(afterDelete.favorites[jobId], null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')).archive.favorites[jobId], null);
  assert.equal((await api(base, `/api/archive/favorites/${jobId}`, 'PUT', { favorite: false })).status, 200);
  assert.equal(Object.hasOwn((await api(base, '/api/state')).result.archive.favorites, jobId), false);
});

test('LAN requests accept only configured private interface addresses with matching origin', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-lan-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const server = createApp({ dataDir, lanAddresses: ['192.168.1.223'] });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const host = `192.168.1.223:${server.address().port}`;
  assert.equal(await rawGet(base, '/api/state', { Host: host, Origin: `http://${host}` }), 200);
  assert.equal(await rawGet(base, '/api/state', { Host: `192.168.1.224:${server.address().port}`, Origin: `http://192.168.1.224:${server.address().port}` }), 403);
  assert.equal(await rawGet(base, '/api/state', { Host: host, Origin: `http://192.168.1.224:${server.address().port}` }), 403);
});

test('service stop requires explicit confirmation and a loopback request', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-stop-service-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let stopRequests = 0;
  const server = createApp({ dataDir, lanAddresses: ['192.168.1.223'], onStopRequested: () => { stopRequests++; } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const host = `192.168.1.223:${server.address().port}`;
  const remote = await rawPost(base, '/api/service/stop', { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json' }, JSON.stringify({ confirmed: true }));
  assert.equal(remote.status, 403);
  assert.equal((await api(base, '/api/service/stop', 'POST', { confirmed: false })).status, 400);
  const accepted = await api(base, '/api/service/stop', 'POST', { confirmed: true });
  assert.equal(accepted.status, 202);
  assert.deepEqual(accepted.result, { stopping: true });
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(stopRequests, 1);
  assert.equal((await api(base, '/api/service/stop', 'POST', { confirmed: true })).status, 409);
});

test('ntfy topic is configured locally and can send a test notification', async t => {
  const published = [];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-ntfy-'));
  const server = createApp({ dataDir, notificationFetch: async (url, options) => { published.push({ url, options }); return new Response('', { status: 200 }); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.settings.ntfyTopic, '');
  assert.equal((await api(base, '/api/settings/notifications/test', 'POST')).status, 502);
  assert.equal(published.length, 0);
  assert.deepEqual((await api(base, '/api/settings/notifications', 'PUT', { ntfyTopic: 'example-test-topic' })).result, { ntfyTopic: 'example-test-topic' });
  assert.deepEqual((await api(base, '/api/settings/notifications/test', 'POST')).result, { sent: true });
  assert.equal(published[0].url, 'https://ntfy.sh/example-test-topic');
  assert.equal(published[0].options.headers.Title, 'Zhiying notification test');
  assert.equal((await api(base, '/api/settings/notifications', 'PUT', { ntfyTopic: '../bad' })).status, 400);
  assert.deepEqual((await api(base, '/api/settings/notifications', 'PUT', { ntfyTopic: 'topic_1-abc' })).result, { ntfyTopic: 'topic_1-abc' });
  assert.equal((await api(base, '/api/state')).result.settings.ntfyTopic, 'topic_1-abc');
});

test('web update API checks read only and starts only after explicit POST', async t => {
  let starts = 0;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-update-api-'));
  const server = createApp({ dataDir, updateService: { check: async () => ({ current: '12345678', latest: '87654321', available: true, canInstall: true }), local: async () => ({ current: '12345678' }), start: async () => { starts++; return { starting: true, target: '87654321' }; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await new Promise(resolve => server.close(resolve)); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await api(base, '/api/update')).result.available, true);
  assert.equal((await api(base, '/api/update/local')).result.current, '12345678');
  assert.equal(starts, 0);
  assert.equal((await api(base, '/api/update', 'POST')).result.starting, true);
  assert.equal(starts, 1);
});

test('multiple benchmark videos and styles persist independently after restart', async t => {
  const first = await fixture(t);
  const a = (await api(first.base, '/api/benchmarks', 'POST', { name: '对标视频1', prompt: '固定镜头' })).result;
  const b = (await api(first.base, '/api/benchmarks', 'POST', { name: '对标视频2', prompt: '固定节奏' })).result;
  const style = (await api(first.base, '/api/styles', 'POST', { sku: '7708', name: '衬衫' })).result;
  const variant = (await api(first.base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色', details: '黑色面料' })).result;
  assert.notEqual(a.id, b.id);
  assert.equal((await api(first.base, `/api/benchmarks/${a.id}/video`, 'PUT', new Uint8Array([0, 1, 2, 3]), { 'Content-Type': 'video/mp4', 'X-File-Name': encodeURIComponent('one.mp4') })).status, 200);
  assert.equal((await api(first.base, `/api/benchmarks/${b.id}/video`, 'PUT', new Uint8Array([4, 5, 6]), { 'Content-Type': 'video/mp4', 'X-File-Name': encodeURIComponent('two.mp4') })).status, 200);
  assert.equal((await api(first.base, `/api/styles/${style.id}/variants/${variant.id}/image`, 'PUT', await validPng(), { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('black.png') })).status, 200);
  const state = (await api(first.base, '/api/state')).result;
  assert.equal(state.benchmarks.length, 2);
  assert.equal(state.styles.length, 1);
  assert.equal(state.benchmarks[0].video.name, 'one.mp4');
  assert.equal(state.benchmarks[1].video.name, 'two.mp4');
  const replay = await api(first.base, state.benchmarks[0].video.url);
  assert.deepEqual([...new Uint8Array(replay.result)], [0, 1, 2, 3]);
  const second = await fixture(t, first.dataDir);
  const restarted = (await api(second.base, '/api/state')).result;
  assert.equal(restarted.benchmarks.length, 2);
  assert.equal(restarted.styles[0].sku, '7708');
  assert.equal(restarted.styles[0].variants[0].color, '黑色');
  assert.deepEqual([...new Uint8Array((await api(second.base, restarted.benchmarks[1].video.url)).result)], [4, 5, 6]);
});

test('supplemental color references can be added, served, and removed independently', async t => {
  const { base, dataDir } = await fixture(t);
  const style = (await api(base, '/api/styles', 'POST', { sku: '911' })).result;
  const variant = (await api(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).result;
  const uploaded = await api(base, `/api/styles/${style.id}/variants/${variant.id}/references`, 'POST', await validPng(), { 'Content-Type': 'image/png', 'X-File-Name': encodeURIComponent('绒里细节.png') });
  assert.equal(uploaded.status, 201);
  const reference = uploaded.result;
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.styles[0].variants[0].referenceImages[0].name, '绒里细节.png');
  assert.deepEqual([...new Uint8Array((await api(base, reference.url)).result)], [...await validPng()]);
  assert.equal(fs.existsSync(path.join(dataDir, 'assets', reference.stored)), true);
  assert.equal((await api(base, `/api/styles/${style.id}/variants/${variant.id}/references/${reference.id}`, 'DELETE')).status, 200);
  assert.equal(fs.existsSync(path.join(dataDir, 'assets', reference.stored)), false);
});

test('unsupported image bytes are rejected before they enter a style record', async t => {
  const { base, dataDir } = await fixture(t);
  const style = (await api(base, '/api/styles', 'POST', { sku: '7708' })).result;
  const variant = (await api(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).result;
  const invalid = await api(base, `/api/styles/${style.id}/variants/${variant.id}/image`, 'PUT', new Uint8Array([1, 2, 3]), { 'Content-Type': 'image/png' });
  assert.equal(invalid.status, 415);
  assert.match(invalid.result.error, /重新导出为 JPG、PNG 或 WebP/);
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.styles[0].variants[0].image, null);
  assert.equal(fs.readdirSync(path.join(dataDir, 'assets')).length, 0);
});

test('manual prompts are independent for each benchmark and style pair', async t => {
  const { base } = await fixture(t);
  const one = (await api(base, '/api/benchmarks', 'POST', { name: '对标视频1' })).result;
  const two = (await api(base, '/api/benchmarks', 'POST', { name: '对标视频2' })).result;
  const style = (await api(base, '/api/styles', 'POST', { sku: '7708', name: '衬衫' })).result;
  const variant = (await api(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).result;
  await api(base, `/api/pairs/${one.id}/${variant.id}`, 'PUT', { prompt: '对标视频1，7708款黑色提示词' });
  await api(base, `/api/pairs/${two.id}/${variant.id}`, 'PUT', { prompt: '对标视频2，7708款黑色提示词' });
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.pairs[`${one.id}:${variant.id}`].prompt, '对标视频1，7708款黑色提示词');
  assert.equal(state.pairs[`${two.id}:${variant.id}`].prompt, '对标视频2，7708款黑色提示词');
});

test('handoff template settings persist across restarts and reject broken placeholders', async t => {
  const { base, dataDir } = await fixture(t);
  const template = '对标 {{benchmarkId}} 款式 {{styleId}} 颜色 {{variantId}}；调用 set_pair_prompt 保存，含口播逐字台词。';
  const saved = await api(base, '/api/settings/pair-handoff', 'PUT', { template });
  assert.equal(saved.status, 200);
  assert.equal(saved.result.template, template);
  const invalid = await api(base, '/api/settings/pair-handoff', 'PUT', { template: '只看图即可' });
  assert.equal(invalid.status, 400);
  assert.equal((await api(base, '/api/state')).result.settings.pairHandoffTemplate, template);
  const restarted = await fixture(t, dataDir);
  assert.equal((await api(restarted.base, '/api/state')).result.settings.pairHandoffTemplate, template);
  const reset = await api(restarted.base, '/api/settings/pair-handoff', 'PUT', { template: '' });
  assert.equal(reset.status, 200);
  assert.equal((await api(restarted.base, '/api/state')).result.settings.pairHandoffTemplate, undefined);
});

test('batch export includes only media-complete pairs with a manual prompt', async t => {
  const { base } = await fixture(t);
  const benchmark = (await api(base, '/api/benchmarks', 'POST', { name: '对标1', prompt: '固定动作' })).result;
  const style = (await api(base, '/api/styles', 'POST', { sku: '7709' })).result;
  const variant = (await api(base, `/api/styles/${style.id}/variants`, 'POST', { color: '白色', details: '白色面料' })).result;
  await api(base, `/api/pairs/${benchmark.id}/${variant.id}`, 'PUT', { prompt: '手工确认后的最终提示词' });
  assert.equal((await api(base, '/api/export')).result.tasks.length, 0);
  await api(base, `/api/benchmarks/${benchmark.id}/video`, 'PUT', new Uint8Array([1]), { 'Content-Type': 'video/mp4' });
  await api(base, `/api/styles/${style.id}/variants/${variant.id}/image`, 'PUT', await validPng(), { 'Content-Type': 'image/png' });
  const result = (await api(base, '/api/export')).result;
  assert.equal(result.tasks.length, 1);
  assert.equal(result.tasks[0].prompt, '手工确认后的最终提示词');
  assert.equal(result.tasks[0].sku, '7709');
});

test('invalid inputs and cross-origin writes are rejected', async t => {
  const { base } = await fixture(t);
  assert.equal((await api(base, '/api/benchmarks', 'POST', { name: '' })).status, 400);
  assert.equal((await api(base, '/api/benchmarks', 'POST', { name: 'x' }, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await api(base, '/media/../../server.js')).status, 404);
});

test('rejected edits leave existing records unchanged', async t => {
  const { base } = await fixture(t);
  const benchmark = (await api(base, '/api/benchmarks', 'POST', { name: '原名称' })).result;
  const style = (await api(base, '/api/styles', 'POST', { sku: '7708' })).result;
  assert.equal((await api(base, `/api/benchmarks/${benchmark.id}`, 'PATCH', { name: '' })).status, 400);
  assert.equal((await api(base, `/api/styles/${style.id}`, 'PATCH', { sku: '' })).status, 400);
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.benchmarks[0].name, '原名称');
  assert.equal(state.styles[0].sku, '7708');
});

test('API key is encrypted locally, not returned, and restores after restart', async t => {
  const { base, dataDir } = await fixture(t);
  const saved = await api(base, '/api/connection', 'PUT', { baseUrl: 'https://example.com', key: 'secret-for-test' });
  assert.equal(saved.status, 200);
  assert.equal(saved.result.hasKey, true);
  assert.equal(JSON.stringify((await api(base, '/api/state')).result).includes('secret-for-test'), false);
  assert.equal(fs.readFileSync(path.join(dataDir, 'workspace.json'), 'utf8').includes('secret-for-test'), false);
  assert.equal(fs.readFileSync(path.join(dataDir, 'api-key.dpapi'), 'utf8').includes('secret-for-test'), false);
  assert.equal((await api(base, '/api/connection')).result.hasKey, true);
  const restarted = await fixture(t, dataDir);
  assert.equal((await api(restarted.base, '/api/connection')).result.hasKey, true);
  assert.equal((await api(restarted.base, '/api/connection/key', 'DELETE')).result.hasKey, false);
  assert.equal(fs.existsSync(path.join(dataDir, 'api-key.dpapi')), false);
});

test('proxy setting accepts a local address and rejects embedded credentials', async t => {
  const { base } = await fixture(t);
  assert.equal((await api(base, '/api/connection', 'PUT', { proxyUrl: 'http://127.0.0.1:7890' })).status, 200);
  assert.equal((await api(base, '/api/connection')).result.proxyUrl, 'http://127.0.0.1:7890');
  assert.equal((await api(base, '/api/connection', 'PUT', { proxyUrl: 'http://user:password@127.0.0.1:7890' })).status, 400);
  assert.equal((await api(base, '/api/connection', 'PUT', { proxyUrl: 'http://example.com:7890' })).status, 400);
  assert.equal((await api(base, '/api/connection')).result.proxyUrl, 'http://127.0.0.1:7890');
  assert.equal((await api(base, '/api/connection', 'PUT', { proxyUrl: '' })).status, 200);
  assert.equal((await api(base, '/api/connection')).result.proxyUrl, '');
});

test('connection check reads account and video catalog without exposing key', async t => {
  const requests = [];
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-check-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const server = createApp({ dataDir, apiFetch: async (url, options) => {
    requests.push({ url, auth: options.headers.Authorization });
    const data = url.endsWith('/account') ? { account_id: 'acct-test', quota: { daily_remaining: 2 } } : { models: [{ id: 'video-one', type: 'video_generation', tasks: compatibleTasks, pricing: { type: 'per_call', amount: 2 } }, { id: 'image-one', type: 'image_generation' }] };
    return new Response(JSON.stringify({ code: 200, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await api(base, '/api/connection/check')).status, 400);
  await api(base, '/api/connection', 'PUT', { baseUrl: 'https://example.com/v1', key: 'secret-for-test' });
  const checked = await api(base, '/api/connection/check');
  assert.equal(checked.status, 200);
  assert.equal(checked.result.account.account_id, 'acct-test');
  assert.deepEqual(checked.result.models.map(x => x.id), ['video-one']);
  assert.deepEqual(checked.result.compatibleModelIds, ['video-one']);
  assert.equal(JSON.stringify(checked.result).includes('secret-for-test'), false);
  assert.deepEqual(requests.map(x => x.url), ['https://example.com/v1/account', 'https://example.com/v1/catalog/models']);
  assert.ok(requests.every(x => x.auth === 'Bearer secret-for-test'));
});

test('batch preview is read only and submission requires explicit confirmation', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-batch-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  let creates = 0;
  const server = createApp({ dataDir, apiFetch: async (url) => {
    if (url.endsWith('/catalog/models')) return new Response(JSON.stringify({ code: 200, data: { models: [{ id: 'video-one', type: 'video_generation', tasks: compatibleTasks, pricing: { type: 'per_call', amount: 3, currency: 'CNY' } }, { id: 'image-only-video', type: 'video_generation', tasks: { parameters: [{ name: 'images', maxItems: 9 }] } }] } }), { headers: { 'Content-Type': 'application/json' } });
    if (url.endsWith('/videos')) { creates++; return new Response(JSON.stringify({ id: 'remote-1', status: 'queued' }), { headers: { 'Content-Type': 'application/json' } }); }
    return new Response(JSON.stringify({ code: 200, data: { url: 'https://files.test/input' } }), { headers: { 'Content-Type': 'application/json' } });
  } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const benchmark = (await api(base, '/api/benchmarks', 'POST', { name: '对标' })).result;
  const style = (await api(base, '/api/styles', 'POST', { sku: '7708' })).result;
  const variant = (await api(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).result;
  await api(base, `/api/benchmarks/${benchmark.id}/video`, 'PUT', new Uint8Array([1]), { 'Content-Type': 'video/mp4' });
  await api(base, `/api/styles/${style.id}/variants/${variant.id}/image`, 'PUT', await validPng(), { 'Content-Type': 'image/png' });
  await api(base, `/api/pairs/${benchmark.id}/${variant.id}`, 'PUT', { prompt: '只换衣服' });
  await api(base, '/api/connection', 'PUT', { baseUrl: 'https://example.com', key: 'secret' });
  const payload = { model: 'video-one', pairKeys: [`${benchmark.id}:${variant.id}`] };
  const preview = await api(base, '/api/batches/preview', 'POST', payload);
  assert.equal(preview.status, 200);
  assert.equal(preview.result.estimate.amount, 3);
  assert.equal(preview.result.tasks.length, 1);
  assert.equal(creates, 0);
  assert.equal((await api(base, '/api/batches', 'POST', payload)).status, 400);
  assert.equal((await api(base, '/api/batches/preview', 'POST', { ...payload, model: 'image-only-video' })).status, 200);
  assert.equal((await api(base, '/api/batches/preview', 'POST', { ...payload, seconds: 30 })).status, 400);
  assert.equal((await api(base, '/api/batches/preview', 'POST', { ...payload, aspectRatio: '16:9' })).status, 400);
  assert.equal((await api(base, '/api/batches/preview', 'POST', { ...payload, resolution: '1080p' })).status, 400);
  assert.equal(creates, 0);
  const submitted = await api(base, '/api/batches', 'POST', { ...payload, confirmed: true, windowLabel: '窗口三' });
  assert.equal(submitted.status, 201);
  assert.equal(submitted.result.seconds, 15);
  assert.equal(submitted.result.windowLabel, '窗口三');
  const jobs = (await api(base, '/api/state')).result.jobs;
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].windowLabel, '窗口三');
  const detail = await api(base, `/api/jobs/${jobs[0].id}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.result.job.prompt, '只换衣服');
  assert.equal(detail.result.batch.apiEndpoint, 'https://example.com/v1/videos');
  assert.match(detail.result.files.video.path, /job-assets/);
  assert.equal(detail.result.files.image.exists, true);
  assert.deepEqual([...new Uint8Array((await api(base, detail.result.files.video.url)).result)], [1]);
  assert.deepEqual([...new Uint8Array((await api(base, detail.result.files.image.url)).result)], [...await validPng()]);
});

test('window-labeled result files remain available through job and named result routes', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-labeled-result-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const jobId = 'a8dadf40-4560-444d-a306-d6a4ca4bb9b5';
  const batchId = '1ade4a35-a6c9-4ed0-b6e8-b671e5def8b9';
  const resultFile = `窗口三_${jobId}.mp4`;
  fs.mkdirSync(path.join(dataDir, 'results'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'results', resultFile), 'saved-video');
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify({
    version: 3,
    settings: { projectName: 'test', apiBaseUrl: 'https://example.test/v1', ntfyTopic: 'test' },
    benchmarks: [], styles: [], pairs: {},
    batches: [{ id: batchId, jobIds: [jobId], windowLabel: '窗口三' }],
    jobs: [{ id: jobId, batchId, status: 'completed', resultFile, windowLabel: '窗口三' }],
  }));
  const server = createApp({ dataDir, publicDir: path.join(__dirname, '..', 'public') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const detail = await api(base, `/api/jobs/${jobId}`);
  assert.equal(detail.result.files.result.exists, true);
  assert.match(detail.result.files.result.path, /窗口三_/);
  assert.equal(detail.result.files.result.downloadUrl, `/results/${encodeURIComponent(resultFile)}`);
  assert.deepEqual([...new Uint8Array((await api(base, detail.result.files.result.url)).result)], [...Buffer.from('saved-video')]);
  assert.deepEqual([...new Uint8Array((await api(base, `/results/${encodeURIComponent(resultFile)}`)).result)], [...Buffer.from('saved-video')]);
});

test('Codex batch descriptions and pair prompts save together', async t => {
  const { base } = await fixture(t);
  const benchmark = (await api(base, '/api/benchmarks', 'POST', { name: '对标' })).result;
  const style = (await api(base, '/api/styles', 'POST', { sku: '7708' })).result;
  const variant = (await api(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).result;
  const update = await api(base, '/api/variants/batch', 'PATCH', { items: [{ styleId: style.id, variantId: variant.id, fabric: '细纹棉布', details: '翻领和单排扣' }] });
  assert.equal(update.status, 200);
  const pairs = await api(base, '/api/pairs/batch', 'PUT', { items: [{ benchmarkId: benchmark.id, variantId: variant.id, prompt: '沿用原镜头，只将服装改为黑色细纹棉布翻领衬衫' }] });
  assert.equal(pairs.status, 200);
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.styles[0].variants[0].fabric, '细纹棉布');
  assert.match(state.pairs[`${benchmark.id}:${variant.id}`].prompt, /原镜头/);
  assert.equal((await api(base, '/api/pairs/batch', 'PUT', { items: [{ benchmarkId: 'bad', variantId: variant.id, prompt: '不应保存' }] })).status, 400);
});

test('existing version 2 workspace migrates without losing saved records', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-v2-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify({ version: 2, settings: { projectName: '旧工作区', apiBaseUrl: 'https://open.hongniaoai.com/v1' }, benchmarks: [{ id: 'b1', name: '旧对标' }], styles: [{ id: 's1', sku: '7708', variants: [{ id: 'v1', color: '黑色' }] }], pairs: { 'b1:v1': { prompt: '旧提示词' } } }));
  const { base } = await fixture(t, dataDir);
  const state = (await api(base, '/api/state')).result;
  assert.equal(state.version, 3);
  assert.equal(state.benchmarks[0].name, '旧对标');
  assert.equal(state.pairs['b1:v1'].prompt, '旧提示词');
  assert.deepEqual(state.jobs, []);
});

test('style ZIP API previews and imports images with explicit confirmation', async t => {
  const source = await fixture(t);
  const style = (await api(source.base, '/api/styles', 'POST', { sku: '7708', name: '衬衫' })).result;
  const color = (await api(source.base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色', fabric: '棉布', details: '翻领' })).result;
  await api(source.base, `/api/styles/${style.id}/variants/${color.id}/image`, 'PUT', await validPng(), { 'Content-Type': 'image/png' });
  const exported = await fetch(source.base + '/api/styles/archive');
  assert.equal(exported.status, 200);
  const zip = new Uint8Array(await exported.arrayBuffer());
  const target = await fixture(t);
  const preview = await api(target.base, '/api/styles/archive/preview', 'POST', zip, { 'Content-Type': 'application/zip' });
  assert.equal(preview.result.addedColors, 1);
  assert.equal((await api(target.base, '/api/styles/archive/import', 'POST', zip, { 'Content-Type': 'application/zip' })).status, 400);
  const imported = await api(target.base, '/api/styles/archive/import', 'POST', zip, { 'Content-Type': 'application/zip', 'X-Import-Confirmed': 'yes' });
  assert.equal(imported.status, 200);
  const state = (await api(target.base, '/api/state')).result;
  assert.equal(state.styles[0].variants[0].details, '翻领');
  assert.deepEqual([...new Uint8Array((await api(target.base, state.styles[0].variants[0].image.url)).result)], [...await validPng()]);
});

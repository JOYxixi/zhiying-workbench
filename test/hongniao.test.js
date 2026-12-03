const test = require('node:test');
const assert = require('node:assert/strict');
const { createHongniaoClient, normalizeBaseUrl, HongniaoError } = require('../hongniao');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { fetch: undiciFetch } = require('undici');

test('file upload is real multipart when sent through the configured undici transport', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-upload-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'reference.mp4');
  fs.writeFileSync(file, 'reference-video-bytes');
  let captured;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    captured = { type: req.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') };
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ data: { url: 'https://files.test/uploaded' } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const local = `http://127.0.0.1:${server.address().port}`;
  const client = createHongniaoClient({ baseUrl: 'https://example.test', key: 'test-key', fetchImpl: (_url, options) => undiciFetch(local, options) });
  await client.uploadFile(file, 'video/mp4');
  assert.match(captured.type || '', /^multipart\/form-data; boundary=/);
  assert.match(captured.body, /name="file"; filename="reference.mp4"/);
  assert.match(captured.body, /reference-video-bytes/);
});

test('SDK URL is normalized before appending API paths', () => {
  assert.equal(normalizeBaseUrl('https://open.hongniaoai.com/v1/'), 'https://open.hongniaoai.com');
  assert.equal(normalizeBaseUrl('https://example.com/gateway/v1'), 'https://example.com/gateway');
});

test('account and catalog reads use bearer key and distinct paths', async () => {
  const calls = [];
  const client = createHongniaoClient({ baseUrl: 'https://example.com/v1', key: 'test-key', fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ code: 200, data: url.endsWith('/account') ? { account_id: 'acct-1' } : { models: [{ id: 'video-1', type: 'video_generation' }] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } });
  assert.equal((await client.getAccount()).account_id, 'acct-1');
  assert.equal((await client.getCatalog()).models[0].id, 'video-1');
  assert.deepEqual(calls.map(x => x.url), ['https://example.com/v1/account', 'https://example.com/v1/catalog/models']);
  assert.ok(calls.every(x => x.options.headers.Authorization === 'Bearer test-key'));
});

test('429 response carries Retry-After and never pretends a task was created', async () => {
  const client = createHongniaoClient({ baseUrl: 'https://example.com', key: 'test-key', fetchImpl: async () => new Response(JSON.stringify({ code: 429, message: 'rate limited' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '7' } }) });
  await assert.rejects(client.createVideo({ model: 'video-1', prompt: 'test' }), e => e instanceof HongniaoError && e.status === 429 && e.retryAfterMs === 7000);
});

test('video request sends reference URLs as images and videos', async () => {
  let captured;
  const client = createHongniaoClient({ baseUrl: 'https://example.com', key: 'test-key', fetchImpl: async (url, options) => { captured = { url, options }; return new Response(JSON.stringify({ id: 'task-1', status: 'queued' }), { status: 200, headers: { 'Content-Type': 'application/json' } }); } });
  const task = await client.createVideo({ model: 'video-1', prompt: 'final', images: ['https://x/image.png'], videos: ['https://x/video.mp4'] });
  assert.equal(task.id, 'task-1');
  assert.equal(captured.url, 'https://example.com/v1/videos');
  assert.deepEqual(JSON.parse(captured.options.body).images, ['https://x/image.png']);
  assert.deepEqual(JSON.parse(captured.options.body).videos, ['https://x/video.mp4']);
});

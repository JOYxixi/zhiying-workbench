const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { createApp } = require('../server');

function validPng() { return sharp({ create: { width: 2, height: 2, channels: 3, background: '#fff' } }).png().toBuffer(); }

async function setup(t, seeded) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-colors-'));
  if (seeded) { fs.mkdirSync(path.join(dataDir, 'assets')); fs.writeFileSync(path.join(dataDir, 'workspace.json'), JSON.stringify(seeded)); }
  const server = createApp({ dataDir, publicDir: path.join(__dirname, '..', 'public') });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  return `http://127.0.0.1:${server.address().port}`;
}
async function request(base, route, method = 'GET', body, headers = {}) {
  const r = await fetch(base + route, { method, headers: { ...(body && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body instanceof Uint8Array ? body : body == null ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json() };
}

test('one style stores two colors with separate images and final prompts', async t => {
  const base = await setup(t);
  const benchmark = (await request(base, '/api/benchmarks', 'POST', { name: '对标1' })).data;
  const style = (await request(base, '/api/styles', 'POST', { sku: '7708', name: '衬衫' })).data;
  const black = (await request(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色', details: '黑色缎面' })).data;
  const white = (await request(base, `/api/styles/${style.id}/variants`, 'POST', { color: '白色', details: '白色棉麻' })).data;
  assert.notEqual(black.id, white.id);
  await request(base, `/api/benchmarks/${benchmark.id}/video`, 'PUT', new Uint8Array([1]), { 'Content-Type': 'video/mp4' });
  await request(base, `/api/styles/${style.id}/variants/${black.id}/image`, 'PUT', await validPng(), { 'Content-Type': 'image/png' });
  await request(base, `/api/styles/${style.id}/variants/${white.id}/image`, 'PUT', await validPng(), { 'Content-Type': 'image/png' });
  await request(base, `/api/pairs/${benchmark.id}/${black.id}`, 'PUT', { prompt: '对标1，7708黑色' });
  await request(base, `/api/pairs/${benchmark.id}/${white.id}`, 'PUT', { prompt: '对标1，7708白色' });
  const state = (await request(base, '/api/state')).data;
  assert.equal(state.styles[0].variants.length, 2);
  assert.notEqual(state.styles[0].variants[0].image.stored, state.styles[0].variants[1].image.stored);
  assert.equal(state.pairs[`${benchmark.id}:${black.id}`].prompt, '对标1，7708黑色');
  assert.equal(state.pairs[`${benchmark.id}:${white.id}`].prompt, '对标1，7708白色');
  const tasks = (await request(base, '/api/export')).data.tasks;
  assert.deepEqual(tasks.map(x => x.color).sort(), ['白色', '黑色']);
  assert.equal(tasks[0].sku, '7708');
  assert.ok(tasks.every(x => x.variantId));
});

test('duplicate or blank color is rejected without damaging existing color', async t => {
  const base = await setup(t);
  const style = (await request(base, '/api/styles', 'POST', { sku: '7709' })).data;
  const black = (await request(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).data;
  assert.equal((await request(base, `/api/styles/${style.id}/variants`, 'POST', { color: '黑色' })).status, 409);
  assert.equal((await request(base, `/api/styles/${style.id}/variants/${black.id}`, 'PATCH', { color: '' })).status, 400);
  assert.equal((await request(base, '/api/state')).data.styles[0].variants[0].color, '黑色');
});

test('version 1 style and pair prompt migrate into first color variant', async t => {
  const benchmarkId = '00000000-0000-4000-8000-000000000001';
  const styleId = '00000000-0000-4000-8000-000000000002';
  const oldImage = { stored: '00000000-0000-4000-8000-000000000003.png', name: 'black.png', url: '/media/00000000-0000-4000-8000-000000000003.png', mime: 'image/png', size: 1 };
  const base = await setup(t, { version: 1, settings: {}, benchmarks: [{ id: benchmarkId, name: '对标1', video: null }], styles: [{ id: styleId, sku: '7708', name: '衬衫', color: '黑色', fabric: '缎面', details: '黑色缎面', image: oldImage }], pairs: { [`${benchmarkId}:${styleId}`]: { prompt: '原来的手写提示词' } } });
  const state = (await request(base, '/api/state')).data;
  assert.equal(state.version, 3);
  assert.equal(state.styles[0].variants.length, 1);
  const variant = state.styles[0].variants[0];
  assert.equal(variant.color, '黑色');
  assert.deepEqual(variant.image, oldImage);
  assert.equal(state.pairs[`${benchmarkId}:${variant.id}`].prompt, '原来的手写提示词');
});

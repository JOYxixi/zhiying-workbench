const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { exportStyles, previewStyles, importStyles } = require('../style-archive');
const { zipSync, strToU8 } = require('fflate');

test('style ZIP preserves color descriptions and images across workspaces', t => {
  const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-export-'));
  const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-import-'));
  t.after(() => { fs.rmSync(sourceDir, { recursive: true, force: true }); fs.rmSync(targetDir, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(sourceDir, 'assets'));
  fs.mkdirSync(path.join(targetDir, 'assets'));
  fs.writeFileSync(path.join(sourceDir, 'assets', 'black.png'), Buffer.from([1, 2, 3]));
  const source = { styles: [{ id: 's1', sku: '7708', name: '衬衫', variants: [{ id: 'v1', color: '黑色', fabric: '细纹棉', details: '翻领，单排扣', image: { stored: 'black.png', name: '黑色主图.png', mime: 'image/png' } }, { id: 'v2', color: '白色', fabric: '棉布', details: '白色翻领', image: null }] }] };
  const zip = exportStyles(source, sourceDir);
  const target = { styles: [] };
  const preview = previewStyles(zip, target);
  assert.equal(preview.addedStyles, 1);
  assert.equal(preview.addedColors, 2);
  assert.equal(preview.images, 1);
  let saves = 0;
  const result = importStyles(zip, target, targetDir, () => { saves++; });
  assert.equal(result.addedStyles, 1);
  assert.equal(saves, 1);
  assert.equal(target.styles[0].variants[0].fabric, '细纹棉');
  assert.deepEqual([...fs.readFileSync(path.join(targetDir, 'assets', target.styles[0].variants[0].image.stored))], [1, 2, 3]);
  const second = importStyles(zip, target, targetDir, () => { saves++; });
  assert.equal(second.addedStyles, 0);
  assert.equal(target.styles.length, 1);
  assert.equal(target.styles[0].variants.length, 2);
});

test('invalid archive is rejected before changing workspace', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-badzip-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const state = { styles: [] };
  assert.throws(() => importStyles(Buffer.from('not a zip'), state, dataDir, () => {}), /ZIP|压缩包/);
  assert.deepEqual(state.styles, []);
});

test('archive image paths cannot escape the ZIP image folder', t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-zip-path-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const state = { styles: [] };
  const manifest = { format: 'huoniao-style-archive', version: 1, styles: [{ sku: '7708', variants: [{ color: '黑色', image: { file: '../escape.png' } }] }] };
  const zip = zipSync({ 'manifest.json': strToU8(JSON.stringify(manifest)), '../escape.png': new Uint8Array([1]) });
  assert.throws(() => importStyles(zip, state, dataDir, () => {}), /无效|缺失/);
  assert.deepEqual(state.styles, []);
  assert.equal(fs.existsSync(path.join(dataDir, 'escape.png')), false);
});

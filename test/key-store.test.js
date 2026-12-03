const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { saveKey, loadKey, deleteKey } = require('../key-store');

test('API key is encrypted for current Windows user and survives restart', t => {
  if (process.platform !== 'win32') return t.skip('Windows DPAPI');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  saveKey(dir, 'test-secret-中文');
  const stored = fs.readFileSync(path.join(dir, 'api-key.dpapi'), 'utf8');
  assert.equal(stored.includes('test-secret-中文'), false);
  assert.equal(loadKey(dir), 'test-secret-中文');
  saveKey(dir, 'rotated-secret');
  assert.equal(loadKey(dir), 'rotated-secret');
  deleteKey(dir);
  assert.equal(loadKey(dir), '');
});

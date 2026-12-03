'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createUpdateService } = require('../update-service');
function git(cwd, ...args) { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); }

test('checks a private remote, refuses local edits, and starts update only on request', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'remote.git'), source = path.join(root, 'source'), target = path.join(root, 'target');
  fs.mkdirSync(source);
  git(root, 'init', '--bare', remote); git(source, 'init', '-b', 'main');
  git(source, 'config', 'user.name', 'Test'); git(source, 'config', 'user.email', 'test@example.test');
  fs.writeFileSync(path.join(source, 'version.txt'), '1');
  fs.writeFileSync(path.join(source, '安装或更新织影.ps1'), 'param([string]$InstallDir)\n[IO.File]::WriteAllText((Join-Path $InstallDir "started.flag"), "yes")\n');
  git(source, 'add', '.'); git(source, 'commit', '-m', 'one');
  git(source, 'remote', 'add', 'origin', remote); git(source, 'push', '-u', 'origin', 'main');
  git(root, 'clone', '--branch', 'main', remote, target);
  let launches = 0;
  const updates = createUpdateService({ appDir: target, repositoryUrl: remote, launch: () => { launches++; } });
  assert.equal((await updates.check()).available, false);
  fs.writeFileSync(path.join(source, 'version.txt'), '2');
  git(source, 'add', '.'); git(source, 'commit', '-m', 'two'); git(source, 'push', 'origin', 'main');
  const status = await updates.check();
  assert.equal(status.available, true);
  assert.equal(status.canInstall, true);
  assert.equal(launches, 0);
  fs.writeFileSync(path.join(target, 'version.txt'), 'local');
  assert.equal((await updates.check()).canInstall, false);
  await assert.rejects(updates.start(), /未提交修改/);
  git(target, 'checkout', '--', 'version.txt');
  assert.equal((await updates.start()).starting, true);
  assert.equal(launches, 1);
  await assert.rejects(updates.start(), /正在更新/);
  if (process.platform === 'win32') {
    const realUpdates = createUpdateService({ appDir: target, repositoryUrl: remote });
    assert.equal((await realUpdates.start()).starting, true);
    for (let i = 0; i < 30 && !fs.existsSync(path.join(target, 'started.flag')); i++) await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(fs.readFileSync(path.join(target, 'started.flag'), 'utf8'), 'yes');
  }
});

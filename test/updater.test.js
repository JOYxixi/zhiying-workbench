'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const script = path.join(__dirname, '..', '安装或更新织影.ps1');
test('install launcher offers a folder picker and startup uses its own directory', () => {
  const root = path.join(__dirname, '..');
  const installer = fs.readFileSync(path.join(root, '一键安装或更新织影.cmd'), 'utf8');
  const launcher = fs.readFileSync(path.join(root, '启动织影.bat'), 'utf8');
  assert.match(installer, /FolderBrowserDialog/);
  assert.match(installer, /INSTALL_PARENT/);
  assert.match(installer, /-InstallDir "%APP_DIR%"/);
  assert.match(launcher, /-InstallDir "%CD%"/);
});

test('desktop launcher passes its directory without a stray quote', { skip: process.platform !== 'win32' }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-launch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.copyFileSync(path.join(__dirname, '..', '启动织影.bat'), path.join(root, '启动织影.bat'));
  fs.writeFileSync(path.join(root, '安装或更新织影.ps1'), '\ufeffparam([string]$InstallDir)\ntry { $full = [IO.Path]::GetFullPath($InstallDir) } catch { exit 7 }\n[IO.File]::WriteAllText((Join-Path $PSScriptRoot "received.txt"), $full)\n');
  const result = spawnSync('cmd.exe', ['/d', '/c', path.join(root, '启动织影.bat')], { cwd: root, encoding: 'utf8', input: '\n', timeout: 10000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.realpathSync.native(fs.readFileSync(path.join(root, 'received.txt'), 'utf8')).toLowerCase(), fs.realpathSync.native(root).toLowerCase());
});

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 60000 });
  if (result.error) throw result.error;
  return result;
}
function git(args, cwd) {
  const result = run('git', args, cwd);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}
function update(target, remote) {
  return run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-InstallDir', target, '-RepositoryUrl', remote, '-NoStart'], path.dirname(script));
}

test('one-click installer clones, updates, backs up data, and protects local edits', { skip: process.platform !== 'win32' }, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zhiying-updater-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, 'remote.git'), source = path.join(root, 'source'), target = path.join(root, 'install');
  fs.mkdirSync(source);
  git(['init', '--bare', remote], root);
  git(['init', '-b', 'main'], source);
  git(['config', 'user.name', 'Updater Test'], source);
  git(['config', 'user.email', 'updater@example.test'], source);
  fs.writeFileSync(path.join(source, 'package.json'), JSON.stringify({ name: 'updater-fixture', version: '1.0.0', private: true }));
  fs.writeFileSync(path.join(source, 'package-lock.json'), JSON.stringify({ name: 'updater-fixture', version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: 'updater-fixture', version: '1.0.0' } } }));
  fs.writeFileSync(path.join(source, 'version.txt'), 'v1');
  git(['add', '.'], source); git(['commit', '-m', 'v1'], source);
  git(['remote', 'add', 'origin', remote], source); git(['push', '-u', 'origin', 'main'], source);

  const first = update(target, remote);
  assert.equal(first.status, 0, first.stderr || first.stdout);
  assert.equal(fs.readFileSync(path.join(target, 'version.txt'), 'utf8'), 'v1');
  fs.mkdirSync(path.join(target, 'data'));
  fs.writeFileSync(path.join(target, 'data', 'saved.txt'), 'keep this');

  fs.writeFileSync(path.join(source, 'version.txt'), 'v2');
  git(['add', '.'], source); git(['commit', '-m', 'v2'], source); git(['push', 'origin', 'main'], source);
  const second = update(target, remote);
  assert.equal(second.status, 0, second.stderr || second.stdout);
  assert.equal(fs.readFileSync(path.join(target, 'version.txt'), 'utf8'), 'v2');
  assert.equal(fs.readFileSync(path.join(target, 'data', 'saved.txt'), 'utf8'), 'keep this');
  assert.ok(fs.readdirSync(path.join(target, 'backups')).some(name => name.endsWith('.zip')));

  const offlineRemote = path.join(root, 'remote-offline.git');
  fs.renameSync(remote, offlineRemote);
  const offline = update(target, remote);
  assert.equal(offline.status, 0, offline.stderr || offline.stdout);
  assert.equal(fs.readFileSync(path.join(target, 'version.txt'), 'utf8'), 'v2');
  fs.renameSync(offlineRemote, remote);

  const aheadTarget = path.join(root, 'ahead');
  git(['clone', '--branch', 'main', remote, aheadTarget], root);
  git(['config', 'user.name', 'Updater Test'], aheadTarget);
  git(['config', 'user.email', 'updater@example.test'], aheadTarget);
  fs.writeFileSync(path.join(aheadTarget, 'local-only.txt'), 'keep local commit');
  git(['add', '.'], aheadTarget); git(['commit', '-m', 'local ahead'], aheadTarget);
  const localAheadHead = git(['rev-parse', 'HEAD'], aheadTarget);
  const localAhead = update(aheadTarget, remote);
  assert.equal(localAhead.status, 0, localAhead.stderr || localAhead.stdout);
  assert.equal(git(['rev-parse', 'HEAD'], aheadTarget), localAheadHead);

  fs.writeFileSync(path.join(target, 'version.txt'), 'my local edit');
  fs.writeFileSync(path.join(source, 'version.txt'), 'v3');
  git(['add', '.'], source); git(['commit', '-m', 'v3'], source); git(['push', 'origin', 'main'], source);
  const third = update(target, remote);
  assert.notEqual(third.status, 0);
  assert.equal(fs.readFileSync(path.join(target, 'version.txt'), 'utf8'), 'my local edit');

  git(['checkout', '--', 'version.txt'], target);
  assert.equal(update(target, remote).status, 0);
  assert.equal(fs.readFileSync(path.join(target, 'version.txt'), 'utf8'), 'v3');
  fs.writeFileSync(path.join(source, 'package-lock.json'), 'not valid json');
  git(['add', '.'], source); git(['commit', '-m', 'broken dependencies'], source); git(['push', 'origin', 'main'], source);
  const broken = update(target, remote);
  assert.notEqual(broken.status, 0);
  assert.equal(git(['rev-parse', 'HEAD'], target), git(['rev-parse', 'HEAD~1'], source));
  assert.equal(fs.readFileSync(path.join(target, 'data', 'saved.txt'), 'utf8'), 'keep this');
});

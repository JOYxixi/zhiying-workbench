'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');
const { promisify } = require('node:util');
const exec = promisify(execFile);
const REPOSITORY_URL = 'https://github.com/JOYxixi/zhiying-workbench';

function createUpdateService({ appDir = __dirname, repositoryUrl = REPOSITORY_URL, launch } = {}) {
  let inProgressUntil = 0;
  async function git(...args) {
    const { stdout } = await exec('git', ['-C', appDir, ...args], { timeout: 20000, windowsHide: true, maxBuffer: 1024 * 1024 });
    return stdout.trim();
  }
  async function check() {
    if ((await git('remote', 'get-url', 'origin')) !== repositoryUrl) throw new Error('仓库地址与安装配置不一致');
    if ((await git('branch', '--show-current')) !== 'main') throw new Error('当前不是 main 分支，无法自动更新');
    const current = await git('rev-parse', 'HEAD');
    const dirty = !!(await git('status', '--porcelain', '--untracked-files=no'));
    await git('fetch', '--quiet', 'origin', 'main');
    const latest = await git('rev-parse', 'FETCH_HEAD');
    let available = false, blocked = '';
    if (current !== latest) {
      try { await git('merge-base', '--is-ancestor', current, latest); available = true; }
      catch { blocked = '远端版本与本机历史不一致，无法自动更新'; }
    }
    if (dirty) blocked = '代码文件有未提交修改，无法自动更新';
    return { current: current.slice(0, 8), latest: latest.slice(0, 8), available, canInstall: available && !blocked, blocked, checkedAt: new Date().toISOString() };
  }
  async function local() { return { current: (await git('rev-parse', 'HEAD')).slice(0, 8) }; }
  async function start() {
    if (Date.now() < inProgressUntil) throw new Error('正在更新，请稍候');
    const status = await check();
    if (status.blocked) throw new Error(status.blocked);
    if (!status.available) throw new Error('已经是最新版本');
    if (launch) await launch();
    else {
      if (process.platform !== 'win32') throw new Error('网页更新目前只支持 Windows');
      const logPath = path.join(appDir, 'backups', 'update.log');
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      const log = fs.openSync(logPath, 'w');
      try {
        await new Promise((resolve, reject) => {
          const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(appDir, '安装或更新织影.ps1'), '-InstallDir', appDir], { cwd: appDir, windowsHide: true, stdio: ['ignore', log, log] });
          child.once('error', reject);
          child.once('spawn', () => { child.unref(); resolve(); });
        });
      } finally { fs.closeSync(log); }
    }
    inProgressUntil = Date.now() + 120000;
    return { starting: true, target: status.latest };
  }
  return { check, local, start };
}
module.exports = { createUpdateService };

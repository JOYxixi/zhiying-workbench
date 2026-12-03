'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const fileName = dataDir => path.join(dataDir, 'api-key.dpapi');
function dpapi(mode, encoded) {
  if (process.platform !== 'win32') throw new Error('本机密钥保存目前需要 Windows');
  const prefix = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; ";
  const encrypt = prefix + '$raw=[Console]::In.ReadToEnd().Trim(); $bytes=[Convert]::FromBase64String($raw); $result=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($result))';
  const decrypt = prefix + '$raw=[Console]::In.ReadToEnd().Trim(); $bytes=[Convert]::FromBase64String($raw); $result=[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser); [Console]::Out.Write([Convert]::ToBase64String($result))';
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', mode === 'encrypt' ? encrypt : decrypt], { input: encoded, encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 }).trim();
}
function saveKey(dataDir, key) {
  fs.mkdirSync(dataDir, { recursive: true });
  const ciphertext = dpapi('encrypt', Buffer.from(key, 'utf8').toString('base64'));
  const target = fileName(dataDir), temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, ciphertext, 'utf8');
  fs.renameSync(temp, target);
}
function loadKey(dataDir) {
  const target = fileName(dataDir);
  if (!fs.existsSync(target)) return '';
  try { return Buffer.from(dpapi('decrypt', fs.readFileSync(target, 'utf8')), 'base64').toString('utf8'); }
  catch { return ''; }
}
function deleteKey(dataDir) { fs.rmSync(fileName(dataDir), { force: true }); }
module.exports = { saveKey, loadKey, deleteKey };

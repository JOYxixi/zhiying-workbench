'use strict';
const { execFileSync } = require('node:child_process');
const { fetch, ProxyAgent } = require('undici');

const proxyCache = new Map();
const agentCache = new Map();
function proxyFor(url, manualProxy = '') {
  if (manualProxy) return manualProxy;
  if (process.env.HUONIAO_PROXY_URL) return process.env.HUONIAO_PROXY_URL;
  const explicit = new URL(url).protocol === 'https:' ? process.env.HTTPS_PROXY || process.env.https_proxy : process.env.HTTP_PROXY || process.env.http_proxy;
  if (explicit) return explicit;
  if (process.platform !== 'win32') return '';
  const origin = new URL(url).origin;
  const cached = proxyCache.get(origin);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  let proxy = '';
  try {
    const script = '$u=[uri]$env:HUONIAO_PROXY_TARGET; $p=[System.Net.WebRequest]::GetSystemWebProxy().GetProxy($u); if ($p.AbsoluteUri -ne $u.AbsoluteUri) { $p.AbsoluteUri }';
    proxy = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 5000, windowsHide: true, env: { ...process.env, HUONIAO_PROXY_TARGET: url } }).trim();
    if (proxy && !/^(https?|socks5?):\/\//i.test(proxy)) proxy = '';
  } catch { proxy = ''; }
  proxyCache.set(origin, { value: proxy, expiresAt: Date.now() + 30000 });
  return proxy;
}
async function networkFetch(url, options = {}, manualProxy = '') {
  const proxy = proxyFor(url, manualProxy);
  if (!proxy) return fetch(url, options);
  if (!agentCache.has(proxy)) agentCache.set(proxy, new ProxyAgent(proxy));
  return fetch(url, { ...options, dispatcher: agentCache.get(proxy) });
}
module.exports = { networkFetch, proxyFor };

'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Readable } = require('node:stream');
const { FormData } = require('undici');

class HongniaoError extends Error {
  constructor(message, { status = 0, code = '', retryAfterMs = 0, uncertain = false } = {}) {
    super(message); this.name = 'HongniaoError'; this.status = status; this.code = code; this.retryAfterMs = retryAfterMs; this.uncertain = uncertain;
  }
}
function normalizeBaseUrl(value) {
  const trimmed = String(value || '').trim().replace(/\/+$/, '');
  if (!/^https:\/\//i.test(trimmed) || !URL.canParse(trimmed)) throw new HongniaoError('API 根地址须为 HTTPS 地址');
  return trimmed.replace(/\/v1$/i, '');
}
function createHongniaoClient({ baseUrl, key, fetchImpl = fetch }) {
  const root = normalizeBaseUrl(baseUrl);
  if (!String(key || '').trim()) throw new HongniaoError('请先在 API 设置中填写密钥');
  const auth = `Bearer ${String(key).trim()}`;
  async function requestJson(method, apiPath, body, { timeoutMs = 30000, uncertainOnNetwork = false } = {}) {
    let response;
    try {
      response = await fetchImpl(`${root}${apiPath}`, { method, headers: { Authorization: auth, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(timeoutMs) });
    } catch (cause) { throw new HongniaoError(`API 网络请求失败：${cause.message}`, { uncertain: uncertainOnNetwork }); }
    let data;
    try { data = await response.json(); } catch { throw new HongniaoError(`API 返回了非 JSON 响应（HTTP ${response.status}）`, { status: response.status, uncertain: uncertainOnNetwork }); }
    if (!response.ok || (typeof data.code === 'number' && data.code >= 400)) {
      const seconds = Number(response.headers.get('Retry-After'));
      throw new HongniaoError(data.message || data.error?.message || `API HTTP ${response.status}`, { status: response.ok && Number(data.code) >= 400 ? Number(data.code) : response.status, code: String(data.error?.code || data.code || ''), retryAfterMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0 });
    }
    return data;
  }
  const unwrap = result => result?.data && typeof result.data === 'object' ? result.data : result;
  return {
    baseUrl: root,
    getAccount: async () => unwrap(await requestJson('GET', '/v1/account')),
    getCatalog: async () => unwrap(await requestJson('GET', '/v1/catalog/models')),
    createVideo: async payload => unwrap(await requestJson('POST', '/v1/videos', payload, { timeoutMs: 60000, uncertainOnNetwork: true })),
    getVideo: async taskId => unwrap(await requestJson('GET', `/v1/videos/${encodeURIComponent(taskId)}`)),
    async uploadFile(filePath, mime, name = path.basename(filePath)) {
      const form = new FormData();
      const blob = await fs.openAsBlob(filePath, { type: mime });
      form.append('file', blob, name);
      let response;
      try { response = await fetchImpl(`${root}/v1/files`, { method: 'POST', headers: { Authorization: auth }, body: form, signal: AbortSignal.timeout(120000) }); }
      catch (cause) { throw new HongniaoError(`素材上传失败：${cause.message}`); }
      let data; try { data = await response.json(); } catch { throw new HongniaoError(`素材上传返回非 JSON（HTTP ${response.status}）`, { status: response.status }); }
      if (!response.ok || (typeof data.code === 'number' && data.code >= 400)) throw new HongniaoError(data.message || `素材上传 HTTP ${response.status}`, { status: response.status });
      const file = unwrap(data);
      if (!file.url) throw new HongniaoError('素材上传成功但没有返回 URL');
      return file;
    },
    async downloadVideo(url, destination) {
      if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) throw new HongniaoError('结果视频地址无效');
      let response;
      try { response = await fetchImpl(url, { signal: AbortSignal.timeout(180000) }); } catch (cause) { throw new HongniaoError(`结果视频下载失败：${cause.message}`); }
      if (!response.ok || !response.body) throw new HongniaoError(`结果视频下载 HTTP ${response.status}`, { status: response.status });
      if (/text\/html|application\/json/i.test(response.headers.get('Content-Type') || '')) throw new HongniaoError('结果地址未返回视频文件');
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      const temp = destination + '.part';
      try { await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temp)); fs.renameSync(temp, destination); return { path: destination, bytes: fs.statSync(destination).size }; }
      catch (cause) { try { fs.rmSync(temp, { force: true }); } catch {} throw new HongniaoError(`结果视频保存失败：${cause.message}`); }
    },
  };
}
module.exports = { createHongniaoClient, normalizeBaseUrl, HongniaoError };

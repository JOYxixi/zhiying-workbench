'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const sharp = require('sharp');
const { createHongniaoClient, HongniaoError } = require('./hongniao');
const { createJobEngine } = require('./jobs');
const { networkFetch, proxyFor } = require('./network-fetch');
const { exportStyles, previewStyles, importStyles, MAX_ARCHIVE } = require('./style-archive');
const { isReferenceModel, resolveGenerationOptions } = require('./model-catalog');
const { saveKey, loadKey, deleteKey } = require('./key-store');
const { createUpdateService } = require('./update-service');
const { validatePairHandoffTemplate } = require('./public/pair-handoff');
const { formatTerminalNotification } = require('./public/history-data');

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' };
const MEDIA = { 'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };
const IMAGE_FORMATS = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' };
const newId = () => crypto.randomUUID();
const DEFAULT_API_BASE = 'https://open.hongniaoai.com/v1';
const initial = () => ({ version: 3, settings: { projectName: '服装同款视频工作区', apiBaseUrl: DEFAULT_API_BASE, ntfyTopic: '' }, benchmarks: [], styles: [], pairs: {}, batches: [], jobs: [], archive: { folders: [], favorites: {} } });

function isPrivateIPv4(address) {
  const parts = String(address || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168);
}

function getLanAddresses() {
  const addresses = new Set();
  for (const entries of Object.values(os.networkInterfaces())) for (const entry of entries || []) {
    if (entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address)) addresses.add(entry.address);
  }
  return [...addresses];
}

function createApp({ dataDir = path.join(__dirname, 'data'), publicDir = path.join(__dirname, 'public'), apiFetch, updateService, notificationFetch = globalThis.fetch, lanAddresses = getLanAddresses(), onStopRequested } = {}) {
  const assetsDir = path.join(dataDir, 'assets');
  const stateFile = path.join(dataDir, 'workspace.json');
  fs.mkdirSync(assetsDir, { recursive: true });
  let state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : initial();
  let apiSecret = loadKey(dataDir);
  function save() {
    const temp = `${stateFile}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(temp, stateFile);
  }
  if (state.version === 1) {
    for (const style of state.styles) {
      const variant = { id: newId(), color: style.color || '默认颜色', fabric: style.fabric || '', details: style.details || '', image: style.image || null, createdAt: style.createdAt || new Date().toISOString() };
      style.variants = [variant];
      for (const benchmark of state.benchmarks) {
        const oldKey = `${benchmark.id}:${style.id}`;
        if (state.pairs[oldKey]) { state.pairs[`${benchmark.id}:${variant.id}`] = state.pairs[oldKey]; delete state.pairs[oldKey]; }
      }
      delete style.color; delete style.fabric; delete style.details; delete style.image;
    }
    state.version = 2;
    save();
  }
  if (state.version === 2) { state.version = 3; state.batches = []; state.jobs = []; save(); }
  if (!state.settings.apiBaseUrl) { state.settings.apiBaseUrl = DEFAULT_API_BASE; save(); }
  if (state.settings.ntfyTopic === undefined) { state.settings.ntfyTopic = ''; save(); }
  const archiveState = { folders: Array.isArray(state.archive?.folders) ? state.archive.folders : [], favorites: state.archive?.favorites && typeof state.archive.favorites === 'object' && !Array.isArray(state.archive.favorites) ? state.archive.favorites : {} };
  if (JSON.stringify(state.archive) !== JSON.stringify(archiveState)) { state.archive = archiveState; save(); }
  const client = () => createHongniaoClient({ baseUrl: state.settings.apiBaseUrl, key: apiSecret, fetchImpl: apiFetch || ((url, options) => networkFetch(url, options, state.settings.apiProxyUrl || '')) });
  const proxyDisplay = value => { try { const url = new URL(value); url.username = ''; url.password = ''; return url.toString().replace(/\/$/, ''); } catch { return ''; } };
  const connectionInfo = () => ({ baseUrl: state.settings.apiBaseUrl || DEFAULT_API_BASE, hasKey: !!apiSecret, proxyUrl: state.settings.apiProxyUrl || '', detectedProxyUrl: proxyDisplay(proxyFor(state.settings.apiBaseUrl || DEFAULT_API_BASE)) });
  const sendNotification = async (job, test = false) => {
    const topic = String(state.settings.ntfyTopic || '').trim();
    if (!topic) throw new Error('尚未配置 ntfy 主题');
    const completed = job.status === 'completed';
    const title = test ? 'Zhiying notification test' : completed ? 'Zhiying job completed' : 'Zhiying job failed';
    const body = test ? 'ntfy 通知配置正常。' : formatTerminalNotification(job);
    const response = await notificationFetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, { method: 'POST', headers: { Title: title, Tags: completed || test ? 'white_check_mark' : 'warning' }, body, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`ntfy 返回 HTTP ${response.status}`);
  };
  const jobs = createJobEngine({ state, dataDir, save, getClient: client, notify: job => sendNotification(job) });
  const updates = updateService || createUpdateService({ appDir: __dirname });
  const timer = setInterval(() => { jobs.tick().catch(() => {}); }, 3000);
  timer.unref();
  const json = (res, status, value) => { const data = Buffer.from(JSON.stringify(value)); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(data); };
  const error = (res, status, message) => json(res, status, { error: message });
  async function readJson(req) {
    let chunks = [], size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > 1024 * 1024) { const e = new Error('JSON 请求过大'); e.status = 413; throw e; } chunks.push(chunk); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { const e = new Error('JSON 格式错误'); e.status = 400; throw e; }
  }
  async function readZip(req) {
    if (String(req.headers['content-type'] || '').split(';')[0].toLowerCase() !== 'application/zip') { const e = new Error('请上传 ZIP 压缩包'); e.status = 415; throw e; }
    if (Number(req.headers['content-length'] || 0) > MAX_ARCHIVE) { const e = new Error('ZIP 超过 250 MB'); e.status = 413; throw e; }
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > MAX_ARCHIVE) { const e = new Error('ZIP 超过 250 MB'); e.status = 413; throw e; } chunks.push(chunk); }
    return Buffer.concat(chunks);
  }
  async function receiveFile(req, limit) {
    const mime = String(req.headers['content-type'] || '').split(';')[0].toLowerCase();
    if (!MEDIA[mime]) { const e = new Error('不支持的文件类型'); e.status = 415; throw e; }
    if (Number(req.headers['content-length'] || 0) > limit) { const e = new Error('文件超过大小限制'); e.status = 413; throw e; }
    const stored = newId() + MEDIA[mime], finalPath = path.join(assetsDir, stored), tempPath = finalPath + '.part';
    const out = fs.createWriteStream(tempPath, { flags: 'wx' }); let size = 0;
    try {
      for await (const chunk of req) { size += chunk.length; if (size > limit) { const e = new Error('文件超过大小限制'); e.status = 413; throw e; } if (!out.write(chunk)) await new Promise(resolve => out.once('drain', resolve)); }
      await new Promise((resolve, reject) => out.end(err => err ? reject(err) : resolve()));
      if (!size) { const e = new Error('文件为空'); e.status = 400; throw e; }
      if (mime.startsWith('image/')) {
        try {
          const metadata = await sharp(tempPath).metadata();
          if (metadata.format !== IMAGE_FORMATS[mime] || !metadata.width || !metadata.height) throw new Error('图片内容与文件类型不一致');
        } catch {
          const e = new Error('图片无法解码或内容与文件类型不一致，请重新导出为 JPG、PNG 或 WebP 后上传');
          e.status = 415;
          throw e;
        }
      }
      fs.renameSync(tempPath, finalPath);
      let name; try { name = decodeURIComponent(String(req.headers['x-file-name'] || '未命名文件')); } catch { name = '未命名文件'; }
      return { name: path.basename(name).slice(0, 180), stored, url: `/media/${stored}`, mime, size };
    } catch (e) { out.destroy(); try { fs.rmSync(tempPath, { force: true }); } catch {} throw e; }
  }
  function serveFile(req, res, file, mime, rangeAllowed = false) {
    if (!fs.existsSync(file)) return error(res, 404, '文件不存在');
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
    if (rangeAllowed && req.headers.range) {
      const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
      if (!match) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      const start = Number(match[1]), end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
      if (start >= size || end < start) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}` });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': size });
    fs.createReadStream(file).pipe(res);
  }
  const localAddresses = new Set(lanAddresses.filter(isPrivateIPv4));
  let stopRequested = false;
  function isLoopbackRequest(req) {
    let hostname, remoteAddress = String(req.socket.remoteAddress || '').toLowerCase();
    try { hostname = new URL(`http://${String(req.headers.host || '')}`).hostname.toLowerCase(); } catch { return false; }
    if (remoteAddress.startsWith('::ffff:')) remoteAddress = remoteAddress.slice(7);
    return (hostname === 'localhost' || hostname === '127.0.0.1') && (remoteAddress === '::1' || remoteAddress.startsWith('127.'));
  }
  function allowedRequest(req) {
    let parsed;
    try { parsed = new URL(`http://${String(req.headers.host || '')}`); } catch { return false; }
    if (!parsed.port || Number(parsed.port) !== req.socket.localPort) return false;
    const hostname = parsed.hostname.toLowerCase();
    const loopbackHost = hostname === 'localhost' || hostname === '127.0.0.1';
    const lanHost = localAddresses.has(hostname);
    if (!loopbackHost && !lanHost) return false;
    let remoteAddress = String(req.socket.remoteAddress || '').toLowerCase();
    if (remoteAddress.startsWith('::ffff:')) remoteAddress = remoteAddress.slice(7);
    const loopbackRemote = remoteAddress === '::1' || remoteAddress === '127.0.0.1';
    if (loopbackHost && !loopbackRemote) return false;
    if (lanHost && !loopbackRemote && !isPrivateIPv4(remoteAddress)) return false;
    if (req.headers.origin && req.headers.origin !== parsed.origin) return false;
    return true;
  }
  const server = http.createServer(async (req, res) => {
    if (!allowedRequest(req)) return error(res, 403, '仅允许本机或可信局域网同源访问');
    const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
    try {
      if (req.method === 'POST' && pathname === '/api/service/stop') {
        if (!isLoopbackRequest(req)) return error(res, 403, '停止工作台只能从运行它的本机操作');
        const body = await readJson(req);
        if (body.confirmed !== true) return error(res, 400, '请先确认停止工作台');
        if (stopRequested) return error(res, 409, '工作台正在关闭');
        stopRequested = true;
        res.once('finish', () => {
          const shutdown = setTimeout(() => {
            if (onStopRequested) onStopRequested();
            else server.close();
          }, 50);
          shutdown.unref();
        });
        return json(res, 202, { stopping: true });
      }
      if (req.method === 'GET' && pathname === '/api/state') return json(res, 200, { ...state, dataDir });
      if (req.method === 'POST' && pathname === '/api/archive/folders') {
        const body = await readJson(req);
        const name = String(body.name || '').trim();
        if (!name || name.length > 40) return error(res, 400, '收藏夹名称须为 1 至 40 个字符');
        if (state.archive.folders.length >= 50) return error(res, 400, '最多创建 50 个收藏夹');
        if (state.archive.folders.some(folder => folder.name.toLocaleLowerCase() === name.toLocaleLowerCase())) return error(res, 409, '收藏夹名称已存在');
        const folder = { id: newId(), name, createdAt: new Date().toISOString() };
        state.archive.folders.push(folder);
        save();
        return json(res, 201, folder);
      }
      const archiveFolderMatch = /^\/api\/archive\/folders\/([a-f0-9-]{36})$/.exec(pathname);
      if (archiveFolderMatch && req.method === 'DELETE') {
        const folder = state.archive.folders.find(item => item.id === archiveFolderMatch[1]);
        if (!folder) return error(res, 404, '收藏夹不存在');
        state.archive.folders = state.archive.folders.filter(item => item.id !== folder.id);
        for (const jobId of Object.keys(state.archive.favorites)) if (state.archive.favorites[jobId] === folder.id) state.archive.favorites[jobId] = null;
        save();
        return json(res, 200, { deleted: true });
      }
      const archiveFavoriteMatch = /^\/api\/archive\/favorites\/([a-f0-9-]{36})$/.exec(pathname);
      if (archiveFavoriteMatch && req.method === 'PUT') {
        const job = state.jobs.find(item => item.id === archiveFavoriteMatch[1]);
        if (!job || job.status !== 'completed' || !job.resultFile) return error(res, 404, '已完成的本地成片不存在');
        if (!/^(?:[\p{L}\p{N}_-]+_)?[a-f0-9-]{36}\.mp4$/u.test(job.resultFile) || !fs.existsSync(path.join(dataDir, 'results', job.resultFile))) return error(res, 409, '本地成片文件缺失，无法收藏');
        const body = await readJson(req);
        if (typeof body.favorite !== 'boolean') return error(res, 400, '收藏状态无效');
        if (!body.favorite) delete state.archive.favorites[job.id];
        else {
          const folderId = body.folderId == null || body.folderId === '' ? null : String(body.folderId);
          if (folderId && !state.archive.folders.some(folder => folder.id === folderId)) return error(res, 400, '收藏夹不存在');
          state.archive.favorites[job.id] = folderId;
        }
        save();
        return json(res, 200, { jobId: job.id, favorite: body.favorite, folderId: body.favorite ? state.archive.favorites[job.id] : null });
      }
      if (req.method === 'POST' && pathname === '/api/jobs/refresh') return json(res, 200, await jobs.refreshProgress());
      if (req.method === 'GET' && pathname === '/api/update') return json(res, 200, await updates.check());
      if (req.method === 'GET' && pathname === '/api/update/local') return json(res, 200, await updates.local());
      if (req.method === 'POST' && pathname === '/api/update') return json(res, 202, await updates.start());
      if (req.method === 'GET' && pathname === '/api/connection') return json(res, 200, connectionInfo());
      if (req.method === 'PUT' && pathname === '/api/settings/notifications') {
        const body = await readJson(req);
        const topic = String(body.ntfyTopic || '').trim();
        if (topic && !/^[A-Za-z0-9_-]{1,64}$/.test(topic)) return error(res, 400, 'ntfy 主题只能包含字母、数字、下划线和连字符，且不超过 64 位');
        state.settings.ntfyTopic = topic;
        save();
        return json(res, 200, { ntfyTopic: state.settings.ntfyTopic || '' });
      }
      if (req.method === 'POST' && pathname === '/api/settings/notifications/test') {
        try { await sendNotification({ status: 'completed' }, true); return json(res, 200, { sent: true }); }
        catch (e) { return error(res, 502, `通知发送失败：${e.message}`); }
      }
      if (req.method === 'GET' && pathname === '/api/connection/check') {
        if (!apiSecret) return error(res, 400, '请先填写 API Key');
        const account = await client().getAccount();
        const catalog = await client().getCatalog();
        const models = (catalog.models || []).filter(model => model.type === 'video_generation' && model.id);
        return json(res, 200, { account, models, compatibleModelIds: models.filter(isReferenceModel).map(model => model.id) });
      }
      if (req.method === 'POST' && (pathname === '/api/batches/preview' || pathname === '/api/batches')) {
        const body = await readJson(req);
        if (!apiSecret) return error(res, 400, '请先填写 API Key');
        if (pathname === '/api/batches' && body.confirmed !== true) return error(res, 400, '请先确认批次与预估费用');
        const seconds = body.seconds == null || body.seconds === '' ? null : Number(body.seconds);
        const catalog = await client().getCatalog();
        const model = (catalog.models || []).find(item => item.id === body.model && item.type === 'video_generation');
        if (!model) return error(res, 400, '所选视频模型不在当前账户目录中');
        if (!isReferenceModel(model)) return error(res, 400, '所选模型不支持当前的提示词加参考图生成方式');
        const generation = resolveGenerationOptions(model, { seconds, aspectRatio: String(body.aspectRatio || '').trim().slice(0, 30), resolution: String(body.resolution || '').trim().slice(0, 30) });
        const options = { model, pairKeys: body.pairKeys, ...generation };
        if (pathname.endsWith('/preview')) return json(res, 200, jobs.preview(options));
        const batch = jobs.createBatch({ ...options, windowLabel: body.windowLabel, apiEndpoint: `${client().baseUrl}/v1/videos`, confirmed: true });
        jobs.tick().catch(() => {});
        return json(res, 201, batch);
      }
      if (req.method === 'PUT' && pathname === '/api/connection') {
        const body = await readJson(req);
        if ('baseUrl' in body) {
          const value = String(body.baseUrl || '').trim().replace(/\/+$/, '');
          if (value && (!/^https:\/\//i.test(value) || !URL.canParse(value))) return error(res, 400, 'API 地址须为 HTTPS 根地址');
          state.settings.apiBaseUrl = value || DEFAULT_API_BASE; save();
        }
        if ('proxyUrl' in body) {
          const value = String(body.proxyUrl || '').trim().replace(/\/$/, '');
          if (value) { let parsed; try { parsed = new URL(value); } catch { return error(res, 400, '代理地址格式无效'); } if (!['http:', 'https:', 'socks:', 'socks5:'].includes(parsed.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) || parsed.username || parsed.password) return error(res, 400, '代理地址须为不含账号密码的本机 HTTP 或 SOCKS 地址'); }
          state.settings.apiProxyUrl = value; save();
        }
        if ('key' in body && String(body.key || '').trim()) { const value = String(body.key).trim(); saveKey(dataDir, value); apiSecret = value; }
        return json(res, 200, connectionInfo());
      }
      if (req.method === 'DELETE' && pathname === '/api/connection/key') { deleteKey(dataDir); apiSecret = ''; return json(res, 200, connectionInfo()); }
      if (req.method === 'PUT' && pathname === '/api/settings/pair-handoff') {
        const body = await readJson(req);
        if (typeof body.template !== 'string') return error(res, 400, '请提交提示词模板文字');
        if (body.template.trim()) {
          try { state.settings.pairHandoffTemplate = validatePairHandoffTemplate(body.template); }
          catch (e) { return error(res, 400, e.message); }
        } else delete state.settings.pairHandoffTemplate;
        save();
        return json(res, 200, { template: state.settings.pairHandoffTemplate || '' });
      }
      if (req.method === 'GET' && pathname === '/api/export') {
        const tasks = [];
        for (const b of state.benchmarks) for (const s of state.styles) for (const v of s.variants || []) {
          const prompt = state.pairs[`${b.id}:${v.id}`]?.prompt?.trim();
          if (prompt && v.image) tasks.push({ benchmarkId: b.id, benchmarkName: b.name, benchmarkVideo: b.video?.url || null, styleId: s.id, sku: s.sku, styleName: s.name, variantId: v.id, color: v.color, styleImage: v.image.url, prompt });
        }
        return json(res, 200, { version: 2, exportedAt: new Date().toISOString(), tasks });
      }
      if (req.method === 'GET' && pathname === '/api/styles/archive') {
        const zip = Buffer.from(exportStyles(state, dataDir));
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Content-Disposition': 'attachment; filename="huoniao-styles.zip"', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(zip);
      }
      if (req.method === 'POST' && (pathname === '/api/styles/archive/preview' || pathname === '/api/styles/archive/import')) {
        if (pathname.endsWith('/import') && req.headers['x-import-confirmed'] !== 'yes') return error(res, 400, '请先确认导入款式资料');
        const zip = await readZip(req);
        return json(res, 200, pathname.endsWith('/preview') ? previewStyles(zip, state) : importStyles(zip, state, dataDir, save));
      }
      if (req.method === 'PUT' && pathname === '/api/pairs/batch') {
        const body = await readJson(req);
        if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500) return error(res, 400, '请提供 1–500 组对应提示词');
        for (const item of body.items) if (!state.benchmarks.some(b => b.id === item.benchmarkId) || !state.styles.some(s => s.variants.some(v => v.id === item.variantId)) || typeof item.prompt !== 'string') return error(res, 400, '对应提示词中有无效的对标视频、颜色款或文字');
        for (const item of body.items) state.pairs[`${item.benchmarkId}:${item.variantId}`] = { prompt: item.prompt.slice(0, 30000), updatedAt: new Date().toISOString() };
        save(); return json(res, 200, { updated: body.items.length });
      }
      if (req.method === 'PATCH' && pathname === '/api/variants/batch') {
        const body = await readJson(req);
        if (!Array.isArray(body.items) || !body.items.length || body.items.length > 500) return error(res, 400, '请提供 1–500 条颜色描述');
        const changes = [];
        for (const item of body.items) {
          const style = state.styles.find(s => s.id === item.styleId);
          const variant = style?.variants.find(v => v.id === item.variantId);
          if (!variant || item.color !== undefined) return error(res, 400, '颜色描述中有无效的款式或颜色');
          changes.push({ variant, item });
        }
        for (const { variant, item } of changes) for (const key of ['fabric', 'details']) if (key in item) variant[key] = String(item[key] || '').trim().slice(0, key === 'details' ? 30000 : 1000);
        save(); return json(res, 200, { updated: changes.length });
      }
      if (req.method === 'POST' && pathname === '/api/benchmarks') {
        const body = await readJson(req); if (!String(body.name || '').trim()) return error(res, 400, '请填写对标视频名称');
        const item = { id: newId(), name: String(body.name).trim().slice(0, 100), prompt: String(body.prompt || '').slice(0, 30000), scope: String(body.scope || '').slice(0, 10000), video: null, createdAt: new Date().toISOString() };
        state.benchmarks.push(item); save(); return json(res, 201, item);
      }
      if (req.method === 'POST' && pathname === '/api/styles') {
        const body = await readJson(req); if (!String(body.sku || '').trim()) return error(res, 400, '请填写款号');
        if (state.styles.some(s => s.sku === String(body.sku).trim())) return error(res, 409, '款号已存在');
        const item = { id: newId(), sku: String(body.sku).trim().slice(0, 100), name: String(body.name || '').slice(0, 100), variants: [], createdAt: new Date().toISOString() };
        state.styles.push(item); save(); return json(res, 201, item);
      }
      const bm = /^\/api\/benchmarks\/([a-f0-9-]+)(?:\/(video))?$/.exec(pathname);
      if (bm) {
        const item = state.benchmarks.find(x => x.id === bm[1]); if (!item) return error(res, 404, '对标视频不存在');
        if (req.method === 'PATCH' && !bm[2]) { const body = await readJson(req); if ('name' in body && !String(body.name || '').trim()) return error(res, 400, '请填写对标视频名称'); for (const key of ['name', 'prompt', 'scope']) if (key in body) item[key] = String(body[key] || '').slice(0, key === 'name' ? 100 : 30000); save(); return json(res, 200, item); }
        if (req.method === 'PUT' && bm[2] === 'video') { const file = await receiveFile(req, 500 * 1024 * 1024); if (!file.mime.startsWith('video/')) { fs.rmSync(path.join(assetsDir, file.stored), { force: true }); return error(res, 415, '请上传视频'); } const old = item.video; item.video = file; save(); if (old) fs.rmSync(path.join(assetsDir, old.stored), { force: true }); return json(res, 200, item); }
        if (req.method === 'DELETE' && !bm[2]) { state.benchmarks = state.benchmarks.filter(x => x.id !== item.id); for (const key of Object.keys(state.pairs)) if (key.startsWith(item.id + ':')) delete state.pairs[key]; save(); if (item.video) fs.rmSync(path.join(assetsDir, item.video.stored), { force: true }); return json(res, 200, { deleted: true }); }
      }
      const vr = /^\/api\/styles\/([a-f0-9-]+)\/variants\/([a-f0-9-]+)\/references(?:\/([a-f0-9-]{36}))?$/.exec(pathname);
      if (vr) {
        const style = state.styles.find(x => x.id === vr[1]); if (!style) return error(res, 404, '款式不存在');
        const variant = style.variants.find(x => x.id === vr[2]); if (!variant) return error(res, 404, '颜色款不存在');
        variant.referenceImages ||= [];
        if (req.method === 'POST' && !vr[3]) {
          if (variant.referenceImages.length >= 8) return error(res, 400, '每个颜色最多保存 8 张补充参考图');
          const file = await receiveFile(req, 20 * 1024 * 1024);
          if (!file.mime.startsWith('image/')) { fs.rmSync(path.join(assetsDir, file.stored), { force: true }); return error(res, 415, '请上传图片'); }
          const reference = { id: newId(), ...file };
          variant.referenceImages.push(reference); save(); return json(res, 201, reference);
        }
        if (req.method === 'DELETE' && vr[3]) {
          const index = variant.referenceImages.findIndex(image => image.id === vr[3]);
          if (index < 0) return error(res, 404, '补充参考图不存在');
          const [removed] = variant.referenceImages.splice(index, 1); save();
          fs.rmSync(path.join(assetsDir, removed.stored), { force: true }); return json(res, 200, { deleted: true });
        }
      }
      const vm = /^\/api\/styles\/([a-f0-9-]+)\/variants(?:\/([a-f0-9-]+)(?:\/(image))?)?$/.exec(pathname);
      if (vm) {
        const style = state.styles.find(x => x.id === vm[1]); if (!style) return error(res, 404, '款式不存在');
        if (req.method === 'POST' && !vm[2]) {
          const body = await readJson(req); const color = String(body.color || '').trim();
          if (!color) return error(res, 400, '请填写颜色');
          if (style.variants.some(v => v.color.toLowerCase() === color.toLowerCase())) return error(res, 409, '此款式已有相同颜色');
          const variant = { id: newId(), color: color.slice(0, 100), fabric: String(body.fabric || '').slice(0, 1000), details: String(body.details || '').slice(0, 30000), image: null, createdAt: new Date().toISOString() };
          style.variants.push(variant); save(); return json(res, 201, variant);
        }
        const variant = style.variants.find(x => x.id === vm[2]); if (!variant) return error(res, 404, '颜色款不存在');
        if (req.method === 'PATCH' && !vm[3]) {
          const body = await readJson(req);
          if ('color' in body && !String(body.color || '').trim()) return error(res, 400, '请填写颜色');
          if ('color' in body && style.variants.some(v => v.id !== variant.id && v.color.toLowerCase() === String(body.color).trim().toLowerCase())) return error(res, 409, '此款式已有相同颜色');
          for (const key of ['color', 'fabric', 'details']) if (key in body) variant[key] = String(body[key] || '').trim().slice(0, key === 'details' ? 30000 : key === 'fabric' ? 1000 : 100);
          save(); return json(res, 200, variant);
        }
        if (req.method === 'PUT' && vm[3] === 'image') { const file = await receiveFile(req, 20 * 1024 * 1024); if (!file.mime.startsWith('image/')) { fs.rmSync(path.join(assetsDir, file.stored), { force: true }); return error(res, 415, '请上传图片'); } const old = variant.image; variant.image = file; save(); if (old) fs.rmSync(path.join(assetsDir, old.stored), { force: true }); return json(res, 200, variant); }
        if (req.method === 'DELETE' && !vm[3]) { style.variants = style.variants.filter(x => x.id !== variant.id); for (const key of Object.keys(state.pairs)) if (key.endsWith(':' + variant.id)) delete state.pairs[key]; save(); if (variant.image) fs.rmSync(path.join(assetsDir, variant.image.stored), { force: true }); for (const image of variant.referenceImages || []) fs.rmSync(path.join(assetsDir, image.stored), { force: true }); return json(res, 200, { deleted: true }); }
      }
      const sm = /^\/api\/styles\/([a-f0-9-]+)$/.exec(pathname);
      if (sm) {
        const item = state.styles.find(x => x.id === sm[1]); if (!item) return error(res, 404, '款式不存在');
        if (req.method === 'PATCH') { const body = await readJson(req); if ('sku' in body && !String(body.sku || '').trim()) return error(res, 400, '请填写款号'); if ('sku' in body && String(body.sku).trim() !== item.sku && state.styles.some(s => s.sku === String(body.sku).trim())) return error(res, 409, '款号已存在'); for (const key of ['sku', 'name']) if (key in body) item[key] = String(body[key] || '').slice(0, 100); save(); return json(res, 200, item); }
        if (req.method === 'DELETE') { state.styles = state.styles.filter(x => x.id !== item.id); for (const variant of item.variants) { for (const key of Object.keys(state.pairs)) if (key.endsWith(':' + variant.id)) delete state.pairs[key]; if (variant.image) fs.rmSync(path.join(assetsDir, variant.image.stored), { force: true }); for (const image of variant.referenceImages || []) fs.rmSync(path.join(assetsDir, image.stored), { force: true }); } save(); return json(res, 200, { deleted: true }); }
      }
      const pm = /^\/api\/pairs\/([a-f0-9-]+)\/([a-f0-9-]+)$/.exec(pathname);
      if (pm && req.method === 'PUT') { if (!state.benchmarks.some(x => x.id === pm[1]) || !state.styles.some(s => s.variants.some(v => v.id === pm[2]))) return error(res, 404, '对标视频或颜色款不存在'); const body = await readJson(req); const pair = { prompt: String(body.prompt || '').slice(0, 30000), updatedAt: new Date().toISOString() }; state.pairs[`${pm[1]}:${pm[2]}`] = pair; save(); return json(res, 200, pair); }
      if (req.method === 'PATCH' && pathname === '/api/settings') { const body = await readJson(req); state.settings.projectName = String(body.projectName || '').trim().slice(0, 100) || '服装同款视频工作区'; save(); return json(res, 200, state.settings); }
      if (req.method === 'GET' && pathname.startsWith('/media/')) { const stored = pathname.slice(7); if (!/^[0-9a-f-]{36}\.(mp4|webm|mov|jpg|png|webp)$/.test(stored)) return error(res, 404, '文件不存在'); const used = [...state.benchmarks.map(x => x.video?.stored), ...state.styles.flatMap(s => s.variants.flatMap(v => [v.image?.stored, ...(v.referenceImages || []).map(image => image.stored)]))].includes(stored); if (!used) return error(res, 404, '文件不存在'); const type = Object.entries(MEDIA).find(([, ext]) => stored.endsWith(ext))?.[0] || 'application/octet-stream'; return serveFile(req, res, path.join(assetsDir, stored), type, true); }
      const jm = /^\/api\/jobs\/([a-f0-9-]{36})(?:\/media\/(video|image|upload-image|result))?$/.exec(pathname);
      const jlm = /^\/api\/jobs\/([a-f0-9-]{36})\/window-label$/.exec(pathname);
      if (req.method === 'PATCH' && jlm) {
        const body = await readJson(req);
        try { return json(res, 200, jobs.setWindowLabel(jlm[1], body.windowLabel)); }
        catch (e) { return error(res, e.message === '生成记录不存在' ? 404 : 400, e.message); }
      }
      if (req.method === 'GET' && jm) {
        const job = state.jobs.find(item => item.id === jm[1]);
        if (!job) return error(res, 404, '生成记录不存在');
        const batch = state.batches.find(item => item.id === job.batchId) || null;
        const file = (name, folder, mime, kind) => {
          const validName = folder === 'results'
            ? name === job.resultFile && /^(?:[\p{L}\p{N}_-]+_)?[a-f0-9-]{36}\.mp4$/u.test(name || '')
            : /^[a-f0-9-]{36}(?:-[0-9]+)?(?:-image|-upload)?\.(mp4|webm|mov|jpg|png|webp)$/.test(name || '');
          if (!validName) return null;
          const filePath = path.join(dataDir, folder, name);
          const url = `/api/jobs/${job.id}/media/${kind}`;
          return { path: filePath, url, downloadUrl: folder === 'results' ? `/results/${encodeURIComponent(name)}` : url, mime, exists: fs.existsSync(filePath) };
        };
        const files = { video: file(job.videoFile, 'job-assets', job.videoMime || 'video/mp4', 'video'), image: file(job.imageFile, 'job-assets', job.imageMime || 'image/png', 'image'), uploadImage: file(job.submittedImageFile, 'job-assets', job.submittedImageMime || 'image/jpeg', 'upload-image'), result: file(job.resultFile, 'results', 'video/mp4', 'result') };
        if (jm[2]) { const media = jm[2] === 'upload-image' ? files.uploadImage : files[jm[2]]; if (!media?.exists) return error(res, 404, '本地文件不存在'); return serveFile(req, res, media.path, media.mime, true); }
        return json(res, 200, { job, batch, files });
      }
      if (req.method === 'GET' && pathname.startsWith('/results/')) {
        let stored;
        try { stored = decodeURIComponent(pathname.slice(9)); } catch { return error(res, 404, '结果视频不存在'); }
        if (!/^(?:[\p{L}\p{N}_-]+_)?[a-f0-9-]{36}\.mp4$/u.test(stored)) return error(res, 404, '结果视频不存在');
        if (!state.jobs.some(job => job.status === 'completed' && job.resultFile === stored)) return error(res, 404, '结果视频不存在');
        return serveFile(req, res, path.join(dataDir, 'results', stored), 'video/mp4', true);
      }
      if (req.method === 'GET' && (pathname === '/' || ['/index.html', '/styles.css', '/app.js', '/pair-handoff.js', '/api-panel.js', '/archive-panel.js', '/archive-data.js', '/auto-preview.js', '/notice-panel.js', '/update-panel.js', '/batch-selection.js', '/history-data.js', '/history-panel.js', '/icon.png'].includes(pathname))) { const file = path.join(publicDir, pathname === '/' ? 'index.html' : pathname.slice(1)); return serveFile(req, res, file, MIME[path.extname(file)] || (pathname === '/icon.png' ? 'image/png' : 'application/octet-stream')); }
      return error(res, 404, '接口不存在');
    } catch (e) { return error(res, e instanceof HongniaoError ? (e.status >= 400 && e.status < 500 ? e.status : 502) : e.status || (/^(请|所选|秒数)/.test(e.message) ? 400 : 500), pathname.startsWith('/api/update') || e instanceof HongniaoError || e.status || /^(请|所选|秒数)/.test(e.message) ? e.message : '服务器处理失败'); }
  });
  server.once('close', () => clearInterval(timer));
  return server;
}

if (require.main === module) {
  const server = createApp();
  const port = Number(process.env.ZHIYING_PORT || 8765);
  server.listen(port, '0.0.0.0', () => {
    console.log(`织影本地工作台：http://127.0.0.1:${port}`);
    for (const address of getLanAddresses()) console.log(`局域网访问：http://${address}:${port}`);
  });
}

module.exports = { createApp, getLanAddresses, isPrivateIPv4 };

import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const base = process.env.HUONIAO_LOCAL_URL || 'http://127.0.0.1:8765';
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error('HUONIAO_LOCAL_URL 只允许 127.0.0.1');

async function call(route, method = 'GET', body, headers = {}) {
  const response = await fetch(base + route, { method, headers: { ...(body !== undefined && !(body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : body instanceof Uint8Array ? body : JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `本地服务 HTTP ${response.status}`);
  return data;
}
const output = value => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });
const mediaType = file => ({ '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' })[path.extname(file).toLowerCase()];
async function upload(route, filePath, kind, method = 'PUT') {
  const resolved = path.resolve(filePath);
  const type = mediaType(resolved);
  if (!type?.startsWith(kind + '/')) throw new Error(`请选择支持的${kind === 'video' ? '视频' : '图片'}文件`);
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) throw new Error('路径不是文件');
  const limit = kind === 'video' ? 500 * 1024 * 1024 : 20 * 1024 * 1024;
  if (stat.size > limit) throw new Error('文件超过本地上传限制');
  const response = await fetch(base + route, { method, headers: { 'Content-Type': type, 'Content-Length': String(stat.size), 'X-File-Name': encodeURIComponent(path.basename(resolved)) }, body: fs.createReadStream(resolved), duplex: 'half', signal: AbortSignal.timeout(180000) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `上传失败：HTTP ${response.status}`);
  return data;
}

function buildServer() {
  const server = new McpServer({ name: 'huoniao-local-studio', version: '0.2.0' });
  const tool = (name, description, schema, handler, readOnly = false) => server.registerTool(name, { description, inputSchema: schema, annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly } }, async args => { try { return output(await handler(args)); } catch (error) { return { content: [{ type: 'text', text: error.message }], isError: true }; } });
  const id = z.string().uuid();
  const filePath = z.string().min(1).describe('这台电脑上的文件绝对路径');
  tool('get_workspace', '读取完整工作区：对标视频、款式、颜色、对应提示词、批次及任务状态。不包含 API Key。', z.object({}), () => call('/api/state'), true);
  tool('get_connection_status', '读取 API 根地址与密钥是否已在本地网页设置；不返回密钥。', z.object({}), () => call('/api/connection'), true);
  tool('check_api_connection', '只读检查红鸟账户额度和当前可用的视频模型、价格。不会生成或扣费。', z.object({}), () => call('/api/connection/check'), true);
  tool('create_benchmark', '新增一条对标视频记录及对标提示词。', z.object({ name: z.string().min(1), prompt: z.string().default(''), scope: z.string().default('') }), x => call('/api/benchmarks', 'POST', x));
  tool('update_benchmark', '修改对标视频名称、对标提示词或替换范围。', z.object({ benchmarkId: id, name: z.string().optional(), prompt: z.string().optional(), scope: z.string().optional() }), ({ benchmarkId, ...body }) => call(`/api/benchmarks/${benchmarkId}`, 'PATCH', body));
  tool('upload_benchmark_video', '把本地视频文件上传到指定对标视频记录。会替换旧文件。', z.object({ benchmarkId: id, filePath }), ({ benchmarkId, filePath: file }) => upload(`/api/benchmarks/${benchmarkId}/video`, file, 'video'));
  tool('delete_benchmark', '删除对标视频记录和它的对应提示词。', z.object({ benchmarkId: id }), ({ benchmarkId }) => call(`/api/benchmarks/${benchmarkId}`, 'DELETE'));
  tool('create_style', '新增款式，包含款号和名称。', z.object({ sku: z.string().min(1), name: z.string().default('') }), x => call('/api/styles', 'POST', x));
  tool('update_style', '修改款式的款号或名称。', z.object({ styleId: id, sku: z.string().optional(), name: z.string().optional() }), ({ styleId, ...body }) => call(`/api/styles/${styleId}`, 'PATCH', body));
  tool('delete_style', '删除款式及其颜色、图片和对应提示词。', z.object({ styleId: id }), ({ styleId }) => call(`/api/styles/${styleId}`, 'DELETE'));
  tool('create_color', '在款式内新增颜色、面料描述和款式细节提示词。', z.object({ styleId: id, color: z.string().min(1), fabric: z.string().default(''), details: z.string().default('') }), ({ styleId, ...body }) => call(`/api/styles/${styleId}/variants`, 'POST', body));
  tool('update_color', '修改颜色、面料描述或细节提示词。', z.object({ styleId: id, variantId: id, color: z.string().optional(), fabric: z.string().optional(), details: z.string().optional() }), ({ styleId, variantId, ...body }) => call(`/api/styles/${styleId}/variants/${variantId}`, 'PATCH', body));
  tool('upload_color_image', '上传指定款式颜色的本地主图。会替换旧图。', z.object({ styleId: id, variantId: id, filePath }), ({ styleId, variantId, filePath: file }) => upload(`/api/styles/${styleId}/variants/${variantId}/image`, file, 'image'));
  tool('upload_color_reference_image', '为指定款式颜色追加一张补充参考图，不替换主图；每色最多 8 张。', z.object({ styleId: id, variantId: id, filePath }), ({ styleId, variantId, filePath: file }) => upload(`/api/styles/${styleId}/variants/${variantId}/references`, file, 'image', 'POST'));
  tool('delete_color', '删除指定颜色和它的对应提示词。', z.object({ styleId: id, variantId: id }), ({ styleId, variantId }) => call(`/api/styles/${styleId}/variants/${variantId}`, 'DELETE'));
  tool('set_pair_prompt', '保存一条对标视频 × 款式颜色的最终手写生成提示词。', z.object({ benchmarkId: id, variantId: id, prompt: z.string() }), ({ benchmarkId, variantId, prompt }) => call(`/api/pairs/${benchmarkId}/${variantId}`, 'PUT', { prompt }));
  tool('set_pair_prompts_batch', '批量保存 Codex 整合后的对标视频 × 款式颜色最终提示词；每组独立归档。', z.object({ items: z.array(z.object({ benchmarkId: id, variantId: id, prompt: z.string() })).min(1).max(500) }), x => call('/api/pairs/batch', 'PUT', x));
  tool('organize_colors_batch', '批量写入 Codex 根据款式主图归纳的面料和款式细节描述。', z.object({ items: z.array(z.object({ styleId: id, variantId: id, fabric: z.string().optional(), details: z.string().optional() })).min(1).max(500) }), x => call('/api/variants/batch', 'PATCH', x));
  tool('get_media_paths', '获取当前对标视频、款式主图和补充参考图的绝对路径，供 Codex 分析素材。', z.object({}), async () => { const state = await call('/api/state'); return { benchmarks: state.benchmarks.map(b => ({ id: b.id, name: b.name, prompt: b.prompt, scope: b.scope, videoPath: b.video ? path.join(state.dataDir, 'assets', b.video.stored) : null })), styles: state.styles.map(s => ({ id: s.id, sku: s.sku, name: s.name, variants: s.variants.map(v => ({ id: v.id, color: v.color, fabric: v.fabric, details: v.details, imagePath: v.image ? path.join(state.dataDir, 'assets', v.image.stored) : null, referenceImagePaths: (v.referenceImages || []).map(image => path.join(state.dataDir, 'assets', image.stored)) })) })) }; }, true);
  server.registerTool('view_color_image', { description: '读取指定款式颜色主图，供 Codex 直接看图并归纳颜色、面料、版型、领口和装饰细节。', inputSchema: z.object({ styleId: id, variantId: id }), annotations: { readOnlyHint: true } }, async ({ styleId, variantId }) => {
    try {
      const state = await call('/api/state');
      const variant = state.styles.find(s => s.id === styleId)?.variants.find(v => v.id === variantId);
      if (!variant?.image) throw new Error('这个颜色款还没有主图');
      const file = path.join(state.dataDir, 'assets', variant.image.stored);
      const bytes = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', 'scale=960:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'], { maxBuffer: 5 * 1024 * 1024 });
      const content = [{ type: 'text', text: `${variant.color}主图及补充参考图` }, { type: 'image', data: bytes.toString('base64'), mimeType: 'image/jpeg' }];
      for (const reference of variant.referenceImages || []) {
        const referenceFile = path.join(state.dataDir, 'assets', reference.stored);
        const referenceBytes = execFileSync('ffmpeg', ['-v', 'error', '-i', referenceFile, '-frames:v', '1', '-vf', 'scale=960:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'], { maxBuffer: 5 * 1024 * 1024 });
        content.push({ type: 'text', text: `补充参考图：${reference.name}` }, { type: 'image', data: referenceBytes.toString('base64'), mimeType: 'image/jpeg' });
      }
      return { content };
    } catch (error) { return { content: [{ type: 'text', text: error.message }], isError: true }; }
  });
  server.registerTool('view_benchmark_frames', { description: '从指定对标视频抽取开头、中间和结尾三帧供 Codex 分析场景、镜头与动作。视频动态仍需结合原片核对。', inputSchema: z.object({ benchmarkId: id }), annotations: { readOnlyHint: true } }, async ({ benchmarkId }) => {
    try {
      const state = await call('/api/state');
      const benchmark = state.benchmarks.find(b => b.id === benchmarkId);
      if (!benchmark?.video) throw new Error('这条对标视频还没有上传原片');
      const file = path.join(state.dataDir, 'assets', benchmark.video.stored);
      const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { encoding: 'utf8', timeout: 10000 }).trim()) || 0;
      const positions = [...new Set([0, duration / 2, Math.max(0, duration - 0.5)].map(x => x.toFixed(2)))];
      const content = [{ type: 'text', text: `对标视频：${benchmark.name}；时长约 ${duration.toFixed(1)} 秒。以下是抽样画面。` }];
      for (const position of positions) {
        const bytes = execFileSync('ffmpeg', ['-v', 'error', '-ss', position, '-i', file, '-frames:v', '1', '-vf', 'scale=960:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'], { maxBuffer: 5 * 1024 * 1024, timeout: 20000 });
        content.push({ type: 'text', text: `时间 ${position} 秒` }, { type: 'image', data: bytes.toString('base64'), mimeType: 'image/jpeg' });
      }
      return { content };
    } catch (error) { return { content: [{ type: 'text', text: error.message }], isError: true }; }
  });
  tool('export_ready_tasks', '只读导出资料齐全的组合清单。', z.object({}), () => call('/api/export'), true);
  tool('preview_batch', '只读预览选定组合、当前模型价格和估算费用。时长、比例、分辨率须符合实时模型目录。不会提交生成。', z.object({ model: z.string().min(1), pairKeys: z.array(z.string()).min(1), seconds: z.number().int().positive().optional(), aspectRatio: z.string().optional(), resolution: z.string().optional() }), x => call('/api/batches/preview', 'POST', x), true);
  tool('submit_batch', '可能扣费：仅在用户明确要求提交这一批生成任务并确认数量与费用后调用。参数须符合实时模型目录；按窗口归档时传入 windowLabel。', z.object({ model: z.string().min(1), pairKeys: z.array(z.string()).min(1), seconds: z.number().int().positive().optional(), aspectRatio: z.string().optional(), resolution: z.string().optional(), windowLabel: z.string().regex(/^[\p{L}\p{N}_-]{1,32}$/u).optional().describe('提交窗口标记，例如窗口三；保存到成片文件名'), userConfirmed: z.literal(true).describe('用户已明确确认这批任务会实际提交并可能扣费') }), ({ userConfirmed, ...body }) => call('/api/batches', 'POST', { ...body, confirmed: userConfirmed }));
  tool('set_job_window_label', '为已有生成记录设置窗口标记，并同步重命名本地成片文件。', z.object({ jobId: z.string().uuid(), windowLabel: z.string().regex(/^[\p{L}\p{N}_-]{1,32}$/u) }), ({ jobId, windowLabel }) => call(`/api/jobs/${jobId}/window-label`, 'PATCH', { windowLabel }));
  tool('list_results', '读取任务状态及已完成结果的本地文件路径。', z.object({}), async () => { const state = await call('/api/state'); return { dataDir: state.dataDir, batches: state.batches || [], jobs: (state.jobs || []).map(job => ({ ...job, resultPath: job.resultFile ? path.join(state.dataDir, 'results', job.resultFile) : null })) }; }, true);
  tool('get_job_detail', '读取一条生成历史的提交提示词、模型接口、参数及本地素材和成片路径。', z.object({ jobId: z.string().uuid() }), async ({ jobId }) => call(`/api/jobs/${jobId}`), true);
  tool('export_style_archive', '将全部款式、颜色、主图、面料和细节提示词导出为本地 ZIP 文件。', z.object({ outputPath: z.string().optional().describe('可选的 ZIP 输出绝对路径') }), async ({ outputPath }) => {
    const state = await call('/api/state');
    const destination = outputPath ? path.resolve(outputPath) : path.join(state.dataDir, 'exports', `styles-${new Date().toISOString().slice(0, 10)}.zip`);
    const response = await fetch(base + '/api/styles/archive');
    if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
    return { path: destination, bytes: fs.statSync(destination).size };
  });
  const sendZip = async (filePath, route, confirmed) => {
    const file = path.resolve(filePath);
    const size = fs.statSync(file).size;
    if (size > 250 * 1024 * 1024) throw new Error('ZIP 超过 250 MB');
    const response = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/zip', 'Content-Length': String(size), ...(confirmed ? { 'X-Import-Confirmed': 'yes' } : {}) }, body: fs.createReadStream(file), duplex: 'half', signal: AbortSignal.timeout(180000) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  };
  tool('preview_style_archive', '只读预览款式 ZIP 将新增或更新多少款、颜色和主图。', z.object({ filePath }), ({ filePath: file }) => sendZip(file, '/api/styles/archive/preview', false), true);
  tool('import_style_archive', '在用户确认后批量导入款式 ZIP；同款号和颜色的面料、细节、主图会更新。', z.object({ filePath, userConfirmed: z.literal(true).describe('用户已明确确认此次导入及现有同名款式的更新') }), ({ filePath: file, userConfirmed }) => sendZip(file, '/api/styles/archive/import', userConfirmed));
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  serveStdio(buildServer);
}
export { buildServer };

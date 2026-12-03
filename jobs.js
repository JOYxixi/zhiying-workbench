'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('sharp');
const { normalizeProgress } = require('./public/history-data');

const now = () => new Date().toISOString();
function normalizeWindowLabel(value) {
  if (value == null || String(value).trim() === '') return null;
  const label = String(value).trim();
  if (!/^[\p{L}\p{N}_-]{1,32}$/u.test(label)) throw new Error('窗口标记只能包含字母、数字、下划线或连字符，且不超过 32 个字符');
  return label;
}
function resultFileName(job, windowLabel = job.windowLabel) {
  return `${windowLabel ? `${windowLabel}_` : ''}${job.id}.mp4`;
}
function estimate(pricing, count, seconds) {
  const amount = Number(pricing?.amount);
  if (!Number.isFinite(amount) || amount < 0) return { amount: null, currency: pricing?.currency || 'CNY', note: '模型未提供可计算的价格，请在平台核对' };
  if (pricing.type === 'per_call') return { amount: Number((amount * count).toFixed(2)), currency: pricing.currency || 'CNY', note: '目录单次价格估算，实际扣费以平台为准' };
  if (pricing.type === 'per_second' && seconds) return { amount: Number((amount * count * seconds).toFixed(2)), currency: pricing.currency || 'CNY', note: '按所选秒数估算，实际扣费以平台为准' };
  return { amount: null, currency: pricing?.currency || 'CNY', note: '模型计费方式需在平台核对' };
}

function createJobEngine({ state, dataDir, save, getClient, notify = async () => {} }) {
  state.batches ||= [];
  state.jobs ||= [];
  const snapshotDir = path.join(dataDir, 'job-assets');
  const resultDir = path.join(dataDir, 'results');
  fs.mkdirSync(snapshotDir, { recursive: true });
  fs.mkdirSync(resultDir, { recursive: true });
  let running = null, refreshing = null;
  const notifying = new Set();

  function exclusive(work) {
    const result = (running || Promise.resolve()).catch(() => {}).then(work);
    running = result;
    return result.finally(() => { if (running === result) running = null; });
  }
  function progressFields(value, job) {
    const progress = normalizeProgress(value);
    if (progress === null && (job?.progressKnown === true || job?.progressKnown !== false && normalizeProgress(job?.progress) > 0)) {
      return { progress: job.progress, progressKnown: true };
    }
    return { progress, progressKnown: progress !== null, ...(progress === null ? {} : { progressUpdatedAt: now() }) };
  }

  function preview({ model, pairKeys, seconds }) {
    if (!model?.id) throw new Error('请选择视频模型');
    if (!Array.isArray(pairKeys) || !pairKeys.length) throw new Error('请选择至少一组任务');
    const tasks = [];
    for (const pairKey of [...new Set(pairKeys)]) {
      const [benchmarkId, variantId] = String(pairKey).split(':');
      const benchmark = state.benchmarks.find(x => x.id === benchmarkId);
      const style = state.styles.find(x => x.variants?.some(v => v.id === variantId));
      const variant = style?.variants.find(v => v.id === variantId);
      const prompt = state.pairs[pairKey]?.prompt?.trim();
      if (!benchmark || !variant?.image || !prompt) continue;
      const variantImages = [variant.image, ...(variant.referenceImages || [])].filter(image => image && fs.existsSync(path.join(dataDir, 'assets', image.stored)));
      if (!variantImages.length) continue;
      const benchmarkVideo = benchmark.video && fs.existsSync(path.join(dataDir, 'assets', benchmark.video.stored)) ? benchmark.video : null;
      tasks.push({ pairKey, benchmarkId, benchmarkName: benchmark.name, sku: style.sku, styleName: style.name, variantId, color: variant.color, prompt, benchmarkVideo, variantImages });
    }
    return { tasks, estimate: estimate(model.pricing, tasks.length, seconds) };
  }

  function createBatch({ model, pairKeys, seconds, aspectRatio, resolution, apiEndpoint, windowLabel, confirmed }) {
    if (confirmed !== true) throw new Error('请先确认批次与预估费用');
    windowLabel = normalizeWindowLabel(windowLabel);
    const plan = preview({ model, pairKeys, seconds });
    if (!plan.tasks.length) throw new Error('所选组合缺少素材或对应提示词');
    const batch = { id: crypto.randomUUID(), model: model.id, modelName: model.displayName || model.name || model.id, apiEndpoint: apiEndpoint || null, pricing: model.pricing || null, estimate: plan.estimate, seconds: seconds || null, aspectRatio: aspectRatio || null, resolution: resolution || null, windowLabel, jobIds: [], createdAt: now() };
    const created = [];
    try {
      for (const task of plan.tasks) {
        const id = crypto.randomUUID();
        const videoFile = task.benchmarkVideo ? `${id}${path.extname(task.benchmarkVideo.stored)}` : null;
        const imageFiles = task.variantImages.map((image, index) => `${id}-${index + 1}-image${path.extname(image.stored)}`);
        if (videoFile) { fs.copyFileSync(path.join(dataDir, 'assets', task.benchmarkVideo.stored), path.join(snapshotDir, videoFile)); created.push(videoFile); }
        task.variantImages.forEach((image, index) => { fs.copyFileSync(path.join(dataDir, 'assets', image.stored), path.join(snapshotDir, imageFiles[index])); created.push(imageFiles[index]); });
        state.jobs.push({ id, batchId: batch.id, pairKey: task.pairKey, benchmarkName: task.benchmarkName, sku: task.sku, styleName: task.styleName, color: task.color, prompt: task.prompt, model: model.id, seconds: batch.seconds, aspectRatio: batch.aspectRatio, resolution: batch.resolution, windowLabel, videoFile, videoMime: task.benchmarkVideo?.mime || null, imageFile: imageFiles[0], imageMime: task.variantImages[0].mime, imageFiles, imageMimes: task.variantImages.map(image => image.mime), status: 'queued', progress: null, progressKnown: false, taskId: null, resultFile: null, error: null, createdAt: now(), updatedAt: now() });
        batch.jobIds.push(id);
      }
      state.batches.push(batch); save(); return batch;
    } catch (error) {
      state.jobs = state.jobs.filter(job => job.batchId !== batch.id);
      for (const file of created) fs.rmSync(path.join(snapshotDir, file), { force: true });
      throw error;
    }
  }

  function setWindowLabel(jobId, value) {
    const job = state.jobs.find(item => item.id === jobId);
    if (!job) throw new Error('生成记录不存在');
    if (job.status === 'downloading') throw new Error('成片正在下载，请稍后再修改窗口标记');
    const windowLabel = normalizeWindowLabel(value);
    const resultFile = job.resultFile ? resultFileName(job, windowLabel) : null;
    if (job.resultFile && resultFile !== job.resultFile) {
      const oldPath = path.join(resultDir, job.resultFile);
      const newPath = path.join(resultDir, resultFile);
      if (fs.existsSync(newPath)) throw new Error('目标文件名已存在');
      if (fs.existsSync(oldPath)) fs.renameSync(oldPath, newPath);
    }
    job.windowLabel = windowLabel;
    if (resultFile) job.resultFile = resultFile;
    job.updatedAt = now();
    save();
    return job;
  }

  function tick() {
    if (running) return running;
    return exclusive(tickNext);
  }

  async function tickNext() {
    for (const pending of state.jobs) {
      if (!pending.notificationPending || !['completed', 'failed'].includes(pending.status) || notifying.has(pending.id)) continue;
      notifying.add(pending.id);
      try {
        await notify(pending);
        pending.notificationPending = false;
        pending.notificationSentAt = now();
        delete pending.notificationError;
        save();
      } catch (error) {
        pending.notificationError = error.message;
        save();
      } finally { notifying.delete(pending.id); }
    }
    let client;
    try { client = getClient(); } catch { return; }
    const due = x => !x.nextPollAt || Date.parse(x.nextPollAt) <= Date.now();
    const job = state.jobs.filter(x => ['submitted', 'processing', 'downloading'].includes(x.status) && due(x))
      .sort((a, b) => String(a.lastPolledAt || '').localeCompare(String(b.lastPolledAt || '')))[0] || state.jobs.find(x => x.status === 'queued');
    if (!job) return;
    await processJob(job, client);
  }

  function refreshProgress() {
    if (refreshing) return refreshing;
    refreshing = exclusive(async () => {
      const active = state.jobs.filter(job => job.taskId && ['submitted', 'processing', 'downloading'].includes(job.status));
      const result = { checked: 0, skipped: 0, errors: [], refreshedAt: null };
      if (active.length) {
        const client = getClient();
        for (const job of active) {
          await processJob(job, client, { statusOnly: true });
          result.checked++;
          if (job.error) result.errors.push({ id: job.id, message: job.error });
        }
      }
      result.refreshedAt = now();
      return result;
    }).finally(() => { refreshing = null; });
    return refreshing;
  }

  async function processJob(job, client, { statusOnly = false } = {}) {
    const update = (patch) => {
      const previousStatus = job.status;
      Object.assign(job, patch, { updatedAt: now() });
      if (['completed', 'failed'].includes(job.status) && previousStatus !== job.status && !job.notificationSentAt) job.notificationPending = true;
      save();
    };
    try {
      if (job.taskId) {
        const resultFile = resultFileName(job);
        const existingResult = path.join(resultDir, resultFile);
        if (fs.existsSync(existingResult) && fs.statSync(existingResult).size > 0) return update({ status: 'completed', resultFile, progress: 100, error: null });
        job.lastPolledAt = now();
        const remote = await client.getVideo(job.taskId);
        const progress = progressFields(remote.progress, job);
        if (remote.status === 'failed') return update({ ...progress, status: 'failed', error: remote.error?.message || String(remote.error || '上游任务失败') });
        if (remote.status === 'completed') {
          const url = remote.video_url || remote.result?.video_url;
          if (!url) return update({ status: 'failed', error: '任务已完成，但未返回视频地址' });
          update({ status: 'downloading', ...progressFields(100), error: null, pollNetworkFailures: 0, nextPollAt: null });
          if (statusOnly) return;
          await client.downloadVideo(url, path.join(resultDir, resultFile));
          return update({ status: 'completed', resultFile, error: null });
        }
        return update({ status: remote.status === 'processing' ? 'processing' : 'submitted', ...progress, error: null, pollNetworkFailures: 0, nextPollAt: null });
      }
      update({ status: 'uploading' });
      const sourceFiles = job.imageFiles || [job.imageFile];
      const sourceMimes = job.imageMimes || [job.imageMime];
      const uploads = [];
      for (let index = 0; index < sourceFiles.length; index++) {
        let uploadFile = sourceFiles[index], uploadMime = sourceMimes[index];
        if (['image/png', 'image/webp'].includes(uploadMime)) {
          uploadFile = index === 0 ? `${job.id}-upload.jpg` : `${job.id}-${index + 1}-upload.jpg`;
          const output = path.join(snapshotDir, uploadFile);
          if (!fs.existsSync(output) || !fs.statSync(output).size) {
            const temp = `${output}.part`;
            fs.rmSync(temp, { force: true });
            try {
              await sharp(path.join(snapshotDir, sourceFiles[index])).rotate().flatten({ background: '#ffffff' }).resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 92 }).toFile(temp);
              fs.renameSync(temp, output);
            } catch (error) {
              fs.rmSync(temp, { force: true });
              throw new Error(`第 ${index + 1} 张款式参考图转换 JPG 失败，请重新上传图片：${error.message}`);
            }
          }
          uploadMime = 'image/jpeg';
        }
        const uploaded = await client.uploadFile(path.join(snapshotDir, uploadFile), uploadMime);
        uploads.push({ file: uploadFile, mime: uploadMime, url: uploaded.url });
      }
      update({ status: 'creating' });
      let remote;
      try {
        const requestPayload = { model: job.model, prompt: job.prompt, images: uploads.map(image => image.url), ...(job.seconds ? { seconds: String(job.seconds) } : {}), ...(job.aspectRatio ? { aspect_ratio: job.aspectRatio } : {}), ...(job.resolution ? { resolution: job.resolution } : {}), metadata: { local_job_id: job.id } };
        update({ submittedRequest: requestPayload });
        remote = await client.createVideo(requestPayload);
      } catch (error) {
        if (error.uncertain) return update({ status: 'uncertain', error: error.message });
        throw error;
      }
      if (!remote.id) return update({ status: 'uncertain', error: '创建响应未包含任务 ID，请到平台核对' });
      return update({ status: 'submitted', taskId: String(remote.id), ...progressFields(remote.progress), submittedImageFiles: uploads.map(image => image.file), submittedImageMimes: uploads.map(image => image.mime), submittedImageFile: uploads[0].file, submittedImageMime: uploads[0].mime });
    } catch (error) {
      if (job.taskId && (statusOnly || error.message.startsWith('API 网络请求失败：') || error.status === 429 || error.status >= 500)) {
        const failures = (job.pollNetworkFailures || 0) + 1;
        const delayMs = Math.min(60000, 3000 * 2 ** Math.min(failures - 1, 4));
        return update({ status: statusOnly ? job.status : 'submitted', error: error.message, pollNetworkFailures: failures, nextPollAt: new Date(Date.now() + delayMs).toISOString() });
      }
      if (job.status === 'downloading') return update({ status: 'submitted', error: error.message });
      return update({ status: 'failed', error: error.message });
    }
  }

  // A process can stop between sending POST /v1/videos and persisting its ID.
  // Never re-submit that job after restart because it may already have been charged.
  for (const job of state.jobs) {
    if (job.status === 'creating') { job.status = 'uncertain'; job.error = '创建阶段服务中断，请到平台核对后手动处理'; save(); }
    if (job.status === 'uploading') { job.status = 'queued'; save(); }
    if (job.status === 'failed' && job.taskId && job.error?.startsWith('API 网络请求失败：')) {
      job.status = 'submitted';
      job.error = '状态查询遇到临时网络错误，已恢复对原任务的轮询';
      job.nextPollAt = null;
      job.pollNetworkFailures = 0;
      job.updatedAt = now();
      save();
    }
    if (job.status === 'completed' && job.resultFile && !fs.existsSync(path.join(resultDir, job.resultFile))) { job.status = 'submitted'; job.error = '本地成片文件缺失，准备重新下载'; save(); }
  }
  return { preview, createBatch, setWindowLabel, tick, refreshProgress };
}
module.exports = { createJobEngine, estimate };

'use strict';

function parameters(model) {
  if (Array.isArray(model?.tasks)) return model.tasks.flatMap(task => task.parameters || []);
  return Array.isArray(model?.tasks?.parameters) ? model.tasks.parameters : [];
}
function parameter(model, name) { return parameters(model).find(item => item.name === name); }
function isReferenceModel(model) {
  if (model?.type !== 'video_generation' || (model.status && model.status !== 'available')) return false;
  const supported = new Set(['prompt', 'images', 'videos', 'seconds', 'aspect_ratio', 'aspectRatio', 'resolution']);
  if (parameters(model).some(item => item.required && !supported.has(item.name))) return false;
  const image = parameter(model, 'images');
  const video = parameter(model, 'videos');
  return !!image && (image.minItems == null || Number(image.minItems) <= 1) && (image.maxItems == null || Number(image.maxItems) >= 1) && (!video || (!video.required && (video.minItems == null || Number(video.minItems) === 0)));
}
function invalid(message) { const error = new Error(message); error.status = 400; throw error; }
function resolvedValue(item, supplied) {
  if (supplied !== undefined && supplied !== null && supplied !== '') return supplied;
  return item?.defaultValue ?? item?.default ?? item?.options?.find(option => option.default)?.value ?? item?.options?.[0]?.value ?? null;
}
function resolveGenerationOptions(model, { seconds, aspectRatio, resolution } = {}) {
  const duration = parameter(model, 'seconds');
  const ratio = parameter(model, 'aspect_ratio') || parameter(model, 'aspectRatio');
  const size = parameter(model, 'resolution');
  if (!duration && seconds !== undefined && seconds !== null && seconds !== '') invalid('所选模型不支持设置视频时长');
  if (!ratio && aspectRatio !== undefined && aspectRatio !== null && aspectRatio !== '') invalid('所选模型不支持设置画面比例');
  if (!size && resolution !== undefined && resolution !== null && resolution !== '') invalid('所选模型不支持设置分辨率');
  const chosenSeconds = resolvedValue(duration, seconds);
  const chosenRatio = resolvedValue(ratio, aspectRatio);
  const chosenResolution = resolvedValue(size, resolution);
  if (duration?.required && chosenSeconds == null) invalid('请填写模型要求的视频时长');
  if (ratio?.required && chosenRatio == null) invalid('请填写模型要求的画面比例');
  if (size?.required && chosenResolution == null) invalid('请选择模型要求的分辨率');
  const numericSeconds = chosenSeconds == null ? null : Number(chosenSeconds);
  if (numericSeconds != null && (!Number.isInteger(numericSeconds) || numericSeconds < 1 || numericSeconds > 300)) invalid('视频时长须为 1–300 秒的整数');
  if (numericSeconds != null && ((duration.min != null && numericSeconds < Number(duration.min)) || (duration.max != null && numericSeconds > Number(duration.max)))) invalid('所选视频时长不在模型支持范围内');
  if (duration?.options?.length && numericSeconds != null && !duration.options.some(option => Number(option.value) === numericSeconds)) invalid('所选视频时长不在模型支持范围内');
  const finalRatio = chosenRatio == null ? null : String(chosenRatio);
  if (ratio?.options?.length && finalRatio != null && !ratio.options.some(option => String(option.value) === finalRatio)) invalid('所选画面比例不在模型支持范围内');
  const finalResolution = chosenResolution == null ? null : String(chosenResolution);
  if (size?.options?.length && finalResolution != null && !size.options.some(option => String(option.value) === finalResolution)) invalid('所选分辨率不在模型支持范围内');
  return { seconds: numericSeconds, aspectRatio: finalRatio, resolution: finalResolution };
}
module.exports = { parameters, isReferenceModel, resolveGenerationOptions };

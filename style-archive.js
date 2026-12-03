'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { zipSync, unzipSync, strToU8, strFromU8 } = require('fflate');

const MAX_ARCHIVE = 250 * 1024 * 1024;
const MAX_IMAGE = 20 * 1024 * 1024;
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const fail = message => { const error = new Error(message); error.status = 400; throw error; };
const text = (value, max) => String(value ?? '').trim().slice(0, max);

function exportStyles(state, dataDir) {
  const files = {};
  let total = 0, images = 0;
  const styles = (state.styles || []).map((style, styleIndex) => ({
    sku: style.sku, name: style.name || '',
    variants: (style.variants || []).map((variant, variantIndex) => {
      const record = { color: variant.color, fabric: variant.fabric || '', details: variant.details || '', image: null, referenceImages: [] };
      if (variant.image) {
        const ext = path.extname(variant.image.stored).toLowerCase();
        if (!MIME[ext]) fail('存在不支持的款式图片格式');
        const source = path.join(dataDir, 'assets', variant.image.stored);
        if (!fs.existsSync(source)) fail(`款式 ${style.sku} ${variant.color} 的主图文件不存在`);
        const size = fs.statSync(source).size;
        if (size > MAX_IMAGE || total + size > MAX_ARCHIVE || ++images > 500) fail('款式图片超出 ZIP 导出限制（单张 20 MB，总计 250 MB，最多 500 张）');
        total += size;
        const file = `images/${styleIndex}-${variantIndex}${ext}`;
        files[file] = [new Uint8Array(fs.readFileSync(source)), { level: 0 }];
        record.image = { file, name: path.basename(variant.image.name || `${variant.color}${ext}`).slice(0, 180), mime: MIME[ext] };
      }
      for (const [referenceIndex, reference] of (variant.referenceImages || []).entries()) {
        const ext = path.extname(reference.stored).toLowerCase();
        if (!MIME[ext]) fail('存在不支持的补充参考图格式');
        const source = path.join(dataDir, 'assets', reference.stored);
        if (!fs.existsSync(source)) fail(`款式 ${style.sku} ${variant.color} 的补充参考图文件不存在`);
        const size = fs.statSync(source).size;
        if (size > MAX_IMAGE || total + size > MAX_ARCHIVE || ++images > 500) fail('款式图片超出 ZIP 导出限制（单张 20 MB，总计 250 MB，最多 500 张）');
        total += size;
        const file = `references/${styleIndex}-${variantIndex}-${referenceIndex}${ext}`;
        files[file] = [new Uint8Array(fs.readFileSync(source)), { level: 0 }];
        record.referenceImages.push({ file, name: path.basename(reference.name || `${variant.color}-参考图${referenceIndex + 1}${ext}`).slice(0, 180), mime: MIME[ext] });
      }
      return record;
    }),
  }));
  files['manifest.json'] = strToU8(JSON.stringify({ format: 'huoniao-style-archive', version: 1, exportedAt: new Date().toISOString(), styles }, null, 2));
  return zipSync(files, { level: 1 });
}

function parseArchive(buffer) {
  if (!buffer || buffer.length > MAX_ARCHIVE) fail('ZIP 压缩包超过 250 MB');
  let files, count = 0, total = 0;
  try {
    files = unzipSync(new Uint8Array(buffer), { filter: file => {
      count++;
      if (count > 501) fail('ZIP 文件数量超过限制');
      const limit = file.name === 'manifest.json' ? 1024 * 1024 : MAX_IMAGE;
      if (file.originalSize > limit || total + file.originalSize > MAX_ARCHIVE) fail('ZIP 解压内容超过限制');
      total += file.originalSize;
      return true;
    } });
  } catch (error) { if (error.status) throw error; fail('ZIP 压缩包格式无效'); }
  if (!files['manifest.json']) fail('ZIP 缺少 manifest.json');
  let manifest;
  try { manifest = JSON.parse(strFromU8(files['manifest.json'])); } catch { fail('manifest.json 格式无效'); }
  if (manifest.format !== 'huoniao-style-archive' || manifest.version !== 1 || !Array.isArray(manifest.styles) || manifest.styles.length > 500) fail('ZIP 不是受支持的款式资料包');
  const skus = new Set();
  let imageCount = 0;
  for (const style of manifest.styles) {
    if (!style || typeof style.sku !== 'string' || !text(style.sku, 100) || (style.name != null && typeof style.name !== 'string') || !Array.isArray(style.variants) || style.variants.length > 500) fail('款式资料缺少款号或颜色列表');
    const sku = text(style.sku, 100).toLowerCase();
    if (skus.has(sku)) fail('ZIP 中存在重复款号');
    skus.add(sku);
    const colors = new Set();
    for (const variant of style.variants) {
      if (!variant || typeof variant.color !== 'string' || !text(variant.color, 100)) fail('款式颜色名称不能为空');
      const color = text(variant.color, 100).toLowerCase();
      if (colors.has(color)) fail('同一款式中存在重复颜色');
      colors.add(color);
      for (const key of ['fabric', 'details']) if (variant[key] != null && typeof variant[key] !== 'string') fail('面料和细节提示词须为文字');
      if (variant.image) {
        const file = variant.image.file;
        if (typeof file !== 'string' || !/^images\/[0-9]+-[0-9]+\.(jpg|jpeg|png|webp)$/.test(file) || !files[file] || (variant.image.name != null && typeof variant.image.name !== 'string')) fail('ZIP 中有无效或缺失的颜色图片');
        if (++imageCount > 500) fail('颜色图片超过 500 张');
      }
      if (variant.referenceImages != null && (!Array.isArray(variant.referenceImages) || variant.referenceImages.length > 8)) fail('每个颜色最多导入 8 张补充参考图');
      for (const reference of variant.referenceImages || []) {
        if (!reference || typeof reference.file !== 'string' || !/^references\/[0-9]+-[0-9]+-[0-9]+\.(jpg|jpeg|png|webp)$/.test(reference.file) || !files[reference.file] || (reference.name != null && typeof reference.name !== 'string')) fail('ZIP 中有无效或缺失的补充参考图');
        if (++imageCount > 500) fail('颜色图片超过 500 张');
      }
    }
  }
  return { manifest, files, imageCount };
}

function summaryFor(manifest, imageCount, state) {
  const summary = { styles: manifest.styles.length, colors: 0, images: imageCount, addedStyles: 0, updatedStyles: 0, addedColors: 0, updatedColors: 0 };
  for (const style of manifest.styles) {
    const existing = (state.styles || []).find(x => x.sku.toLowerCase() === style.sku.toLowerCase());
    if (existing) summary.updatedStyles++; else summary.addedStyles++;
    for (const variant of style.variants) {
      summary.colors++;
      if (existing?.variants?.some(x => x.color.toLowerCase() === variant.color.toLowerCase())) summary.updatedColors++; else summary.addedColors++;
    }
  }
  return summary;
}
function previewStyles(buffer, state) { const { manifest, imageCount } = parseArchive(buffer); return summaryFor(manifest, imageCount, state); }

function importStyles(buffer, state, dataDir, save) {
  const { manifest, files, imageCount } = parseArchive(buffer);
  const summary = summaryFor(manifest, imageCount, state);
  const assetsDir = path.join(dataDir, 'assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const copied = [];
  const updates = [];
  const previousStyles = structuredClone(state.styles);
  try {
    for (const item of manifest.styles) for (const variant of item.variants) {
      let image = null;
      const referenceImages = [];
      if (variant.image) {
        const ext = path.extname(variant.image.file).toLowerCase() === '.jpeg' ? '.jpg' : path.extname(variant.image.file).toLowerCase();
        const stored = crypto.randomUUID() + ext;
        fs.writeFileSync(path.join(assetsDir, stored), Buffer.from(files[variant.image.file]), { flag: 'wx' });
        copied.push(stored);
        image = { stored, url: `/media/${stored}`, name: text(variant.image.name || `${variant.color}${ext}`, 180), mime: MIME[ext], size: files[variant.image.file].length };
      }
      for (const reference of variant.referenceImages || []) {
        const ext = path.extname(reference.file).toLowerCase() === '.jpeg' ? '.jpg' : path.extname(reference.file).toLowerCase();
        const stored = crypto.randomUUID() + ext;
        fs.writeFileSync(path.join(assetsDir, stored), Buffer.from(files[reference.file]), { flag: 'wx' });
        copied.push(stored);
        referenceImages.push({ id: crypto.randomUUID(), stored, url: `/media/${stored}`, name: text(reference.name || `${variant.color}-参考图${referenceImages.length + 1}${ext}`, 180), mime: MIME[ext], size: files[reference.file].length });
      }
      updates.push({ item, variant, image, referenceImages });
    }
    for (const { item, variant, image, referenceImages } of updates) {
      let style = state.styles.find(x => x.sku.toLowerCase() === item.sku.toLowerCase());
      if (!style) { style = { id: crypto.randomUUID(), sku: text(item.sku, 100), name: text(item.name, 100), variants: [], createdAt: new Date().toISOString() }; state.styles.push(style); }
      else if (item.name != null) style.name = text(item.name, 100);
      let color = style.variants.find(x => x.color.toLowerCase() === variant.color.toLowerCase());
      if (!color) { color = { id: crypto.randomUUID(), color: text(variant.color, 100), fabric: '', details: '', image: null, createdAt: new Date().toISOString() }; style.variants.push(color); }
      color.fabric = text(variant.fabric, 1000);
      color.details = text(variant.details, 30000);
      if (image) color.image = image;
      if (variant.referenceImages != null) color.referenceImages = referenceImages;
    }
    save();
    return summary;
  } catch (error) { state.styles = previousStyles; for (const stored of copied) fs.rmSync(path.join(assetsDir, stored), { force: true }); throw error; }
}

module.exports = { exportStyles, previewStyles, importStyles, MAX_ARCHIVE };

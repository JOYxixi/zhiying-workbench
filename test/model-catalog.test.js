const test = require('node:test');
const assert = require('node:assert/strict');
const { isReferenceModel, resolveGenerationOptions } = require('../model-catalog');

const model = { id: 'video-one', type: 'video_generation', status: 'available', tasks: { parameters: [
  { name: 'images', maxItems: 9 }, { name: 'videos', maxItems: 3 },
  { name: 'seconds', required: true, defaultValue: '15', options: [{ value: '10' }, { value: '15' }] },
  { name: 'aspect_ratio', required: true, defaultValue: '9:16', options: [{ value: '9:16' }, { value: '16:9' }] },
] } };

test('catalog accepts image reference without video input and excludes required videos', () => {
  assert.equal(isReferenceModel(model), true);
  assert.equal(isReferenceModel({ ...model, tasks: { parameters: model.tasks.parameters.filter(x => x.name !== 'videos') } }), true);
  assert.equal(isReferenceModel({ ...model, tasks: { parameters: model.tasks.parameters.filter(x => x.name !== 'images') } }), false);
  assert.equal(isReferenceModel({ ...model, tasks: { parameters: model.tasks.parameters.map(x => x.name === 'images' ? { ...x, minItems: 2 } : x) } }), false);
  assert.equal(isReferenceModel({ ...model, tasks: { parameters: model.tasks.parameters.map(x => x.name === 'videos' ? { ...x, required: true } : x) } }), false);
  assert.equal(isReferenceModel({ ...model, status: 'unavailable' }), false);
  assert.equal(isReferenceModel({ ...model, tasks: { parameters: [...model.tasks.parameters, { name: 'special_mode', required: true }] } }), false);
});

test('catalog defaults required seconds and aspect ratio, rejects unsupported values', () => {
  assert.deepEqual(resolveGenerationOptions(model, {}), { seconds: 15, aspectRatio: '9:16', resolution: null });
  assert.deepEqual(resolveGenerationOptions(model, { seconds: 10, aspectRatio: '16:9' }), { seconds: 10, aspectRatio: '16:9', resolution: null });
  assert.throws(() => resolveGenerationOptions(model, { seconds: 20 }), /时长/);
  assert.throws(() => resolveGenerationOptions(model, { aspectRatio: '1:1' }), /比例/);
  assert.throws(() => resolveGenerationOptions(model, { resolution: '1080p' }), /分辨率/);
});

test('catalog applies model bounds and only accepts advertised resolution', () => {
  const bounded = { ...model, tasks: { parameters: [
    { name: 'images', maxItems: 1 }, { name: 'videos', maxItems: 1 },
    { name: 'seconds', required: true, min: 5, max: 10 },
    { name: 'resolution', options: [{ value: '720p' }], defaultValue: '720p' },
  ] } };
  assert.deepEqual(resolveGenerationOptions(bounded, { seconds: 8 }), { seconds: 8, aspectRatio: null, resolution: '720p' });
  assert.throws(() => resolveGenerationOptions(bounded, { seconds: 4 }), /时长/);
  assert.throws(() => resolveGenerationOptions(bounded, { seconds: 11 }), /时长/);
  assert.throws(() => resolveGenerationOptions(bounded, { seconds: 8, aspectRatio: '9:16' }), /比例/);
  assert.throws(() => resolveGenerationOptions(bounded, { seconds: 8, resolution: '1080p' }), /分辨率/);
});

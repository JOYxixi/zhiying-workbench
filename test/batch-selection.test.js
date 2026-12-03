'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { chooseBenchmark, listBatchChoices } = require('../public/batch-selection');

test('batch choices contain only the selected benchmark and each style color', () => {
  const state = {
    benchmarks: [{ id: 'b1', name: '视频一', video: { stored: 'a' } }, { id: 'b2', name: '视频二', video: null }],
    styles: [{ sku: '7708', variants: [{ id: 'v1', color: '黑色', image: { stored: 'i' } }, { id: 'v2', color: '白色' }] }],
    pairs: { 'b1:v1': { prompt: '组合一' }, 'b2:v1': { prompt: '组合二' } },
  };
  assert.equal(chooseBenchmark(state, ''), 'b1');
  assert.equal(chooseBenchmark(state, 'b2'), 'b2');
  assert.deepEqual(listBatchChoices(state, 'b2').map(item => [item.key, item.ready]), [['b2:v1', true], ['b2:v2', false]]);
  assert.deepEqual(listBatchChoices(state, 'missing'), []);
});

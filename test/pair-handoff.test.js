'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPairHandoff, hasDialogueGap } = require('../public/pair-handoff');

test('copied handoff targets only the selected benchmark and color via MCP', () => {
  const prompt = buildPairHandoff({
    benchmark: { id: 'benchmark-1', name: '对标视频1' },
    style: { id: 'style-9', sku: '911', name: '外套' },
    variant: { id: 'color-black', color: '黑色' },
  });
  assert.match(prompt, /对标视频1/);
  assert.match(prompt, /911.*黑色/);
  assert.match(prompt, /benchmark-1/);
  assert.match(prompt, /style-9/);
  assert.match(prompt, /color-black/);
  assert.match(prompt, /get_workspace/);
  assert.match(prompt, /view_benchmark_frames/);
  assert.match(prompt, /view_color_image/);
  assert.match(prompt, /set_pair_prompt/);
  assert.match(prompt, /只覆写这一组/);
  assert.match(prompt, /不要提交视频生成/);
  assert.equal(prompt.match(/不要提交视频生成/g).length, 1);
});

test('default handoff requires explicit verified dialogue when source has speech', () => {
  const prompt = buildPairHandoff({
    benchmark: { id: 'benchmark-1', name: '口播对标', prompt: '00:00–00:02 These are seriously the comfiest pants for winter.' },
    style: { id: 'style-1', sku: '589' },
    variant: { id: 'variant-1', color: '黑色' },
  });
  assert.match(prompt, /逐字台词/);
  assert.match(prompt, /时间点/);
  assert.match(prompt, /不能仅写.*保留原音轨/);
  assert.match(prompt, /不会.*原视频音轨/);
});

test('custom handoff template expands current IDs and blocks generation', () => {
  const template = '目标 {{benchmarkName}} × {{sku}} {{color}}；benchmarkId={{benchmarkId}} styleId={{styleId}} variantId={{variantId}}。调用 set_pair_prompt 写入。要求英语口播。';
  const prompt = buildPairHandoff({
    benchmark: { id: 'benchmark-1', name: '对标一' },
    style: { id: 'style-1', sku: '589' },
    variant: { id: 'variant-1', color: '黑色' },
    template,
  });
  assert.match(prompt, /目标 对标一 × 589 黑色/);
  assert.match(prompt, /benchmarkId=benchmark-1 styleId=style-1 variantId=variant-1/);
  assert.match(prompt, /要求英语口播/);
  assert.match(prompt, /不要提交视频生成/);
  assert.doesNotMatch(prompt, /\{\{(?:benchmarkId|styleId|variantId)\}\}/);
});

test('dialogue warning recognizes timed transcript without a fixed heading and requires spoken lines', () => {
  const source = '00:00–00:02 EN: “See the pockets.”\n最后模特对镜说话。';
  assert.equal(hasDialogueGap(source, '画面保持，口播台词待核对。'), true);
  assert.equal(hasDialogueGap(source, '00:00–00:02 EN: “See the pockets.”'), false);
  assert.equal(hasDialogueGap('无口播，只有音乐。', '画面保持。'), false);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAutoPreview } = require('../public/auto-preview');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test('auto preview debounces changes and ignores stale quotes', async () => {
  const calls = [], shown = [];
  const quote = createAutoPreview({ delay: 10, request: payload => new Promise(resolve => calls.push({ payload, resolve })), onResult: value => shown.push(value), onClear: () => shown.push(null) });
  quote.schedule({ model: 'one', pairKeys: ['a'] });
  quote.schedule({ model: 'two', pairKeys: ['a'] });
  await wait(25);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.model, 'two');
  quote.schedule({ model: 'three', pairKeys: ['a'] });
  calls[0].resolve({ amount: 2 });
  await wait(25);
  assert.deepEqual(shown, [null, null, null]);
  assert.equal(calls.length, 2);
  calls[1].resolve({ amount: 3 });
  await wait(1);
  assert.deepEqual(shown.at(-1), { amount: 3 });
  quote.schedule({ model: 'three', pairKeys: [] });
  assert.equal(shown.at(-1), null);
  assert.equal(calls.length, 2);
  quote.destroy();
});

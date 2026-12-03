((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.batchSelection = api;
})(globalThis, () => {
  function chooseBenchmark(state, current) {
    const benchmarks = state?.benchmarks || [];
    return benchmarks.some(item => item.id === current) ? current : benchmarks[0]?.id || '';
  }
  function listBatchChoices(state, benchmarkId) {
    const benchmark = (state?.benchmarks || []).find(item => item.id === benchmarkId);
    if (!benchmark) return [];
    return (state.styles || []).flatMap(style => (style.variants || []).map(variant => {
      const key = `${benchmark.id}:${variant.id}`;
      return { b: benchmark, s: style, v: variant, key, ready: !!(variant.image && state.pairs?.[key]?.prompt?.trim()) };
    }));
  }
  return { chooseBenchmark, listBatchChoices };
});

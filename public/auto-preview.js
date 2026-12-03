((root, factory) => {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.createAutoPreview = api.createAutoPreview;
})(globalThis, () => {
  function createAutoPreview({ request, onResult, onClear, onPending = () => {}, onError = () => {}, delay = 300 }) {
    let timer, revision = 0;
    return {
      schedule(payload) {
        const current = ++revision;
        clearTimeout(timer);
        onClear();
        if (!payload?.model || !payload.pairKeys?.length) return;
        timer = setTimeout(async () => {
          onPending();
          try {
            const result = await request(payload);
            if (revision === current) onResult(result);
          } catch (error) { if (revision === current) onError(error); }
        }, delay);
      },
      destroy() { revision++; clearTimeout(timer); },
    };
  }
  return { createAutoPreview };
});

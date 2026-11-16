class RecommendationTimeoutError extends Error {
  constructor(message = 'Recommendation request timed out') { super(message); this.name = 'RecommendationTimeoutError'; }
}

function aborted(signal) {
  return signal?.aborted;
}

function throwIfAborted(signal) {
  if (aborted(signal)) throw signal.reason instanceof Error ? signal.reason : new RecommendationTimeoutError();
}

function createRecommendationContext({ deadlineMs, signal } = {}) {
  const configured = Number(process.env.AI_RECOMMENDATION_TIMEOUT_MS) || 9000;
  const budget = Math.min(10_000, Math.max(8_000, Number(deadlineMs) || configured));
  const controller = new AbortController();
  const startedAt = Date.now();
  const cancel = () => controller.abort(new RecommendationTimeoutError());
  const timer = setTimeout(cancel, budget);
  timer.unref?.();
  const onAbort = () => controller.abort(signal.reason || new Error('Request aborted'));
  signal?.addEventListener?.('abort', onAbort, { once: true });
  return {
    signal: controller.signal,
    startedAt,
    deadlineMs: budget,
    remainingMs: () => Math.max(0, budget - (Date.now() - startedAt)),
    throwIfExpired() { throwIfAborted(controller.signal); },
    close() { clearTimeout(timer); signal?.removeEventListener?.('abort', onAbort); },
  };
}

function waitFor(promise, signal) {
  throwIfAborted(signal);
  if (!signal) return promise;
  return Promise.race([
    promise,
    new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason || new RecommendationTimeoutError()), { once: true })),
  ]);
}

module.exports = { RecommendationTimeoutError, createRecommendationContext, throwIfAborted, waitFor };

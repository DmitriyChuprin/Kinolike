const test = require('node:test');
const assert = require('node:assert/strict');
const { llm_semantic_rerank } = require('../services/aiSearch');

function candidate(id, type = 'movie') {
  return {
    id, tmdb_id: id, media_type: type, title: `Candidate ${id}`,
    overview: 'A concise, verified TMDB overview.',
    genres: [{ id: 878, name: 'Science Fiction' }], score: 70 - id,
  };
}

function fakeClient(content) {
  return { chat: { completions: { create: async () => ({ choices: [{ message: { content } }] }) } } };
}

test('semantic reranker cannot introduce a TMDB ID and preserves coverage', async () => {
  const input = [candidate(1), candidate(2), candidate(3)];
  const response = JSON.stringify({ results: [
    { tmdbId: 2, mediaType: 'movie', score: 97, reason: 'space evidence' },
    { tmdbId: 99999, mediaType: 'movie', score: 100, reason: 'fabricated candidate' },
  ] });
  const result = await llm_semantic_rerank('science fiction in space', {}, input, { client: fakeClient(response), remainingMs: 2000 });
  assert.equal(result.used, true);
  assert.deepEqual(result.candidates.map((item) => item.id).sort(), [1, 2, 3]);
  assert.equal(result.candidates[0].id, 2);
});

test('semantic reranker has a deterministic fallback on malformed JSON and provider errors', async () => {
  const input = [candidate(1), candidate(2)];
  const malformed = await llm_semantic_rerank('comedy', {}, input, { client: fakeClient('not-json'), remainingMs: 2000 });
  assert.equal(malformed.used, false);
  assert.deepEqual(malformed.candidates.map((item) => item.id), [1, 2]);
  const failedClient = { chat: { completions: { create: async () => { throw new Error('provider unavailable'); } } } };
  const failed = await llm_semantic_rerank('comedy', {}, input, { client: failedClient, remainingMs: 2000 });
  assert.equal(failed.used, false);
  assert.equal(failed.reason, 'provider_error');
  assert.deepEqual(failed.candidates.map((item) => item.id), [1, 2]);
});

test('semantic reranker does not run when the remaining request budget is insufficient', async () => {
  let called = false;
  const client = { chat: { completions: { create: async () => { called = true; return {}; } } } };
  const result = await llm_semantic_rerank('comedy', {}, [candidate(1)], { client, remainingMs: 300 });
  assert.equal(result.used, false);
  assert.equal(called, false);
});

test('semantic reranker returns a fallback when a provider ignores its abort signal', async () => {
  let receivedSignal;
  const never = new Promise(() => {});
  const client = { chat: { completions: { create: ({ signal }) => { receivedSignal = signal; return never; } } } };
  const result = await llm_semantic_rerank('comedy', {}, [candidate(1)], { client, remainingMs: 500, timeoutMs: 250 });
  assert.equal(result.used, false);
  assert.equal(result.reason, 'timeout');
  assert.equal(receivedSignal.aborted, true);
});

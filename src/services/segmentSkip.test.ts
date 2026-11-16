import { afterEach, expect, test, vi } from 'vitest';
import type Artplayer from 'artplayer';

const segments = vi.hoisted(() => vi.fn());
vi.mock('./api', () => ({ api: { streaming: { segments } } }));
import { attachSegmentSkip } from './segmentSkip';

afterEach(() => { segments.mockReset(); vi.useRealTimers(); });

function player(initialDuration: number) {
  const video = document.createElement('video');
  let duration = initialDuration;
  const layers = { add: vi.fn(), remove: vi.fn() };
  const art = { video, layers, on: vi.fn(), off: vi.fn(), currentTime: 0, get duration() { return duration; } } as unknown as Artplayer;
  return { art, video, layers, setDuration(value: number) { duration = value; } };
}

test('episode switch waits for new media metadata before using duration', async () => {
  const current = player(3600); // duration of the previous episode
  segments.mockResolvedValue({ intro: { start: 20, end: 80 }, credits: null, source: 'kinoapi' });
  const attached = attachSegmentSkip(current.art, { tmdbId: 1399, mediaType: 'tv', season: 2, episode: 3, waitForMetadata: true });
  current.video.dispatchEvent(new Event('durationchange'));
  expect(segments).not.toHaveBeenCalled();
  current.setDuration(2400);
  current.video.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  expect(segments).toHaveBeenCalledWith(expect.objectContaining({ tmdbId: 1399, season: 2, episode: 3, duration: 2400 }));
  attached.dispose();
});

test('skip button seeks to the end and disposal removes stale markers', async () => {
  const current = player(120);
  segments.mockResolvedValue({ intro: { start: 10, end: 30 }, credits: null, source: 'kinoapi' });
  const attached = attachSegmentSkip(current.art, { tmdbId: 550, mediaType: 'movie' });
  await Promise.resolve();
  current.art.currentTime = 15;
  current.video.dispatchEvent(new Event('timeupdate'));
  expect(current.layers.add).toHaveBeenCalled();
  attached.skip();
  expect(current.art.currentTime).toBe(30);
  attached.dispose();
  expect(current.layers.remove).toHaveBeenCalled();
});

test('switching season, episode or source ignores the previous in-flight marker response', async () => {
  const current = player(3600);
  let resolveOld!: (value: unknown) => void;
  segments.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  segments.mockResolvedValueOnce({ intro: { start: 5, end: 20 }, credits: null, source: 'kinoapi' });
  const old = attachSegmentSkip(current.art, { tmdbId: 1399, mediaType: 'tv', season: 1, episode: 8 });
  old.dispose();
  const next = attachSegmentSkip(current.art, { tmdbId: 1399, mediaType: 'tv', season: 2, episode: 1, waitForMetadata: true });
  resolveOld({ intro: { start: 100, end: 200 }, credits: null, source: 'introdb' });
  await Promise.resolve();
  expect(current.layers.add).not.toHaveBeenCalled();
  current.setDuration(1800);
  current.video.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  expect(segments).toHaveBeenLastCalledWith(expect.objectContaining({ season: 2, episode: 1, duration: 1800 }));
  next.dispose();
});

test('missing duration stops polling and a later metadata event can still load markers', async () => {
  vi.useFakeTimers();
  const current = player(0);
  segments.mockResolvedValue({ intro: null, credits: null, source: 'none' });
  const attached = attachSegmentSkip(current.art, { tmdbId: 550, mediaType: 'movie' });
  await vi.advanceTimersByTimeAsync(15_000);
  expect(vi.getTimerCount()).toBe(0);
  expect(segments).not.toHaveBeenCalled();
  current.setDuration(120);
  current.video.dispatchEvent(new Event('loadedmetadata'));
  await Promise.resolve();
  expect(segments).toHaveBeenCalledOnce();
  attached.dispose();
});

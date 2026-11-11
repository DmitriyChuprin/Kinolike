import { describe, expect, it } from 'vitest';
import { phantomResumeKey, PlaybackOperationGuard } from './DetailPage';

describe('DetailPage playback operation guard', () => {
  it('keeps the newer movie command current when the older response resolves last', () => {
    const guard = new PlaybackOperationGuard();
    const movieA = guard.start();
    const movieB = guard.start();

    expect(guard.isCurrent(movieB)).toBe(true);
    expect(guard.isCurrent(movieA)).toBe(false);
  });

  it('invalidates a pending continue command when a source is selected manually', () => {
    const guard = new PlaybackOperationGuard();
    const continueOperation = guard.start();
    guard.invalidate();

    expect(guard.isCurrent(continueOperation)).toBe(false);
  });

  it('only keeps the final command current after repeated continue clicks', () => {
    const guard = new PlaybackOperationGuard();
    const first = guard.start();
    const second = guard.start();
    const third = guard.start();

    expect([guard.isCurrent(first), guard.isCurrent(second), guard.isCurrent(third)]).toEqual([false, false, true]);
  });

  it('does not make an obsolete failed operation current again', () => {
    const guard = new PlaybackOperationGuard();
    const failedOperation = guard.start();
    const activeOperation = guard.start();

    expect(guard.isCurrent(failedOperation)).toBe(false);
    expect(guard.isCurrent(activeOperation)).toBe(true);
  });
});

describe('DetailPage episode identity', () => {
  it('uses the selected episode identity within one season', () => {
    expect(phantomResumeKey(1396, 'tv', { season: 1, episode: 1 })).toBe('1396:tv:1:1');
    expect(phantomResumeKey(1396, 'tv', { season: 1, episode: 2 })).toBe('1396:tv:1:2');
  });

  it('uses the new season for every transition across a season boundary', () => {
    expect([
      phantomResumeKey(1396, 'tv', { season: 1, episode: 10 }),
      phantomResumeKey(1396, 'tv', { season: 2, episode: 1 }),
      phantomResumeKey(1396, 'tv', { season: 2, episode: 2 }),
    ]).toEqual(['1396:tv:1:10', '1396:tv:2:1', '1396:tv:2:2']);
  });

  it('keeps the saved S02E05 identity separate from the following S02E06', () => {
    expect(phantomResumeKey(1396, 'tv', { season: 2, episode: 5 })).toBe('1396:tv:2:5');
    expect(phantomResumeKey(1396, 'tv', { season: 2, episode: 6 })).toBe('1396:tv:2:6');
  });

  it('uses the unchanged movie progress contract', () => {
    expect(phantomResumeKey(550, 'movie')).toBe('550:movie:0:0');
  });
});

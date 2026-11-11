import { describe, expect, it } from 'vitest';
import { canRestorePosition, isRefreshableHlsError } from './PhantomPlayer';

describe('PhantomPlayer resume guard', () => {
  it('restores a movie position after metadata becomes available', () => {
    expect(canRestorePosition(35 * 60, 2 * 60 * 60)).toBe(true);
  });

  it('restores the exact saved series episode position', () => {
    expect(canRestorePosition(12 * 60, 44 * 60)).toBe(true);
  });

  it('keeps a saved position pending while an HLS source has no duration yet', () => {
    expect(canRestorePosition(12 * 60, Number.NaN)).toBe(true);
  });

  it('does not seek a completed item or overwrite it with a near-end resume', () => {
    expect(canRestorePosition(0, 44 * 60)).toBe(false);
    expect(canRestorePosition(43 * 60 + 59, 44 * 60)).toBe(false);
  });

  it('refreshes a protected URL only after a fatal HLS network error', () => {
    expect(isRefreshableHlsError('networkError', true)).toBe(true);
    expect(isRefreshableHlsError('mediaError', true)).toBe(false);
    expect(isRefreshableHlsError('networkError', false)).toBe(false);
  });
});

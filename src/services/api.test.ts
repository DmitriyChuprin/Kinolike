import { describe, expect, it } from 'vitest';
import { ApiRequestError, phantomProgressFromConflict } from './api';

describe('phantom progress conflicts', () => {
  it('keeps the server revision available for the next save without treating it as a successful write', () => {
    const progress = { position: 120, duration: 3600, updatedAt: null, revision: 4, completed: false, translationId: 'dub' };
    expect(phantomProgressFromConflict(new ApiRequestError('conflict', 409, { error: 'conflict', progress }))).toEqual(progress);
  });

  it('does not accept unrelated API errors as progress conflicts', () => {
    expect(phantomProgressFromConflict(new ApiRequestError('unavailable', 502, {}))).toBeNull();
  });
});

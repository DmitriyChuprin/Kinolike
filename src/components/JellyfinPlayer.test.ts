import { describe, expect, it } from 'vitest';
import { jellyfinPlaybackEpisodeParams } from './JellyfinPlayer';

describe('Jellyfin PlaybackInfo episode contract', () => {
  it('keeps the movie request free of season and episode fields', () => {
    expect(jellyfinPlaybackEpisodeParams('movie', {})).toEqual({});
  });

  it('sends the selected first episode', () => {
    expect(jellyfinPlaybackEpisodeParams('tv', { season: 1, episode: 1 })).toEqual({ season: 1, episode: 1 });
  });

  it('uses the current episode rather than a previous selection', () => {
    expect(jellyfinPlaybackEpisodeParams('tv', { season: 2, episode: 5 })).toEqual({ season: 2, episode: 5 });
  });

  it('updates the request identity across season and episode transitions', () => {
    const requests = [
      jellyfinPlaybackEpisodeParams('tv', { season: 1, episode: 10 }),
      jellyfinPlaybackEpisodeParams('tv', { season: 2, episode: 1 }),
      jellyfinPlaybackEpisodeParams('tv', { season: 2, episode: 2 }),
    ];
    expect(requests).toEqual([
      { season: 1, episode: 10 },
      { season: 2, episode: 1 },
      { season: 2, episode: 2 },
    ]);
  });

  it('does not invent an episode identity when a series item is incomplete', () => {
    expect(jellyfinPlaybackEpisodeParams('tv', { season: 2 })).toBeNull();
    expect(jellyfinPlaybackEpisodeParams('tv', { season: 0, episode: 1 })).toBeNull();
  });
});

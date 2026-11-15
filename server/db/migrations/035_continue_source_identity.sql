-- A Jellyfin item is a movie or one concrete episode. Playback sessions are
-- cleaned up after seven days, so Continue cannot infer episode identity from
-- them indefinitely. Keep it on the per-user position row instead.
ALTER TABLE jellyfin_watch_positions
  ADD COLUMN IF NOT EXISTS season INTEGER,
  ADD COLUMN IF NOT EXISTS episode INTEGER;

UPDATE jellyfin_watch_positions j
   SET season = CASE WHEN j.media_type = 'movie' THEN 0 ELSE s.season END,
       episode = CASE WHEN j.media_type = 'movie' THEN 0 ELSE s.episode END
  FROM (
    SELECT DISTINCT ON (user_id, jellyfin_item_id)
           user_id, jellyfin_item_id, season, episode
      FROM jellyfin_playback_sessions
     ORDER BY user_id, jellyfin_item_id, registration_order DESC
  ) s
 WHERE j.user_id = s.user_id AND j.jellyfin_item_id = s.jellyfin_item_id
   AND (j.season IS NULL OR j.episode IS NULL);

UPDATE jellyfin_watch_positions
   SET season = 0, episode = 0
 WHERE media_type = 'movie' AND (season IS NULL OR episode IS NULL);

-- The shared progress row already records whether Jellyfin or an online
-- player owns the latest position. Record the concrete online provider too.
-- Legacy online rows remain NULL: their provider cannot be reconstructed.
ALTER TABLE phantom_watch_positions
  ADD COLUMN IF NOT EXISTS online_source TEXT;

ALTER TABLE phantom_watch_positions
  ADD CONSTRAINT phantom_watch_positions_online_source_check
  CHECK (online_source IS NULL OR online_source IN ('phantom', 'videohub', 'rezka'));

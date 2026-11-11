-- Claims are capability grants, not permanent credentials. Existing claims
-- remain usable briefly after the rollout; legacy progress rows are untouched.
CREATE SEQUENCE IF NOT EXISTS jellyfin_playback_session_registration_order_seq;

ALTER TABLE jellyfin_playback_sessions
  ADD COLUMN IF NOT EXISTS registration_order BIGINT;

ALTER TABLE jellyfin_playback_sessions
  ALTER COLUMN registration_order SET DEFAULT nextval('jellyfin_playback_session_registration_order_seq');

UPDATE jellyfin_playback_sessions
   SET registration_order = nextval('jellyfin_playback_session_registration_order_seq')
 WHERE registration_order IS NULL;

ALTER TABLE jellyfin_playback_sessions
  ALTER COLUMN registration_order SET NOT NULL;

SELECT setval(
  'jellyfin_playback_session_registration_order_seq',
  GREATEST(COALESCE((SELECT MAX(registration_order) FROM jellyfin_playback_sessions), 0), 1),
  true
);

ALTER TABLE playback_progress_claims
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;

UPDATE playback_progress_claims
   SET expires_at = CURRENT_TIMESTAMP + INTERVAL '5 minutes'
 WHERE expires_at IS NULL;

ALTER TABLE playback_progress_claims
  ALTER COLUMN expires_at SET NOT NULL,
  ALTER COLUMN expires_at SET DEFAULT (CURRENT_TIMESTAMP + INTERVAL '5 minutes');

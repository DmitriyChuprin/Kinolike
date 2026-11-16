-- Neutral quality labels for evaluating recommendation relevance. They are
-- intentionally separate from user ratings and are not consumed by ranking.
ALTER TABLE recommendation_feedback
  DROP CONSTRAINT IF EXISTS recommendation_feedback_action_check;

ALTER TABLE recommendation_feedback
  ADD CONSTRAINT recommendation_feedback_action_check
  CHECK (action IN ('want_to_watch', 'watched', 'not_interested', 'hide', 'open', 'relevant', 'irrelevant'));

CREATE INDEX IF NOT EXISTS idx_recommendation_feedback_quality
  ON recommendation_feedback(user_id, action, created_at DESC)
  WHERE action IN ('relevant', 'irrelevant');

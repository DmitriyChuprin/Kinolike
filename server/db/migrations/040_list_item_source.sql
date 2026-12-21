-- Массовые отметки (пакетное скрытие франшизы) не должны попадать в модель вкуса:
-- они скрывают фильмы из ленты, но игнорируются build_user_profile.
ALTER TABLE user_lists ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'user';

ALTER TABLE user_lists DROP CONSTRAINT IF EXISTS user_lists_source_check;
ALTER TABLE user_lists ADD CONSTRAINT user_lists_source_check CHECK (source IN ('user', 'batch'));

CREATE INDEX IF NOT EXISTS idx_user_lists_source ON user_lists(user_id, source);

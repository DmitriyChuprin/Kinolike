-- Переключатель новизны на ленте рекомендаций: «Все / Свежие / Поглубже».
ALTER TABLE user_taste_preferences ADD COLUMN IF NOT EXISTS novelty text NOT NULL DEFAULT 'all';

ALTER TABLE user_taste_preferences DROP CONSTRAINT IF EXISTS user_taste_preferences_novelty_check;
ALTER TABLE user_taste_preferences ADD CONSTRAINT user_taste_preferences_novelty_check
  CHECK (novelty IN ('all', 'fresh', 'deep'));

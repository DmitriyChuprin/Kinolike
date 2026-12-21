-- Компактная проекция медиаданных для скоринга всего пула quality gate:
-- полный `data` весит ~18 КБ на тайтл (46 МБ на пул) и строится 12 с,
-- проекция — ~4 КБ (11.5 МБ) и читается готовой.
ALTER TABLE recommendation_pool ADD COLUMN IF NOT EXISTS features jsonb;

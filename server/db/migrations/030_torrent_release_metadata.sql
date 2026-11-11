ALTER TABLE streaming_links
  ADD COLUMN IF NOT EXISTS torrent_title TEXT,
  ADD COLUMN IF NOT EXISTS torrent_indexer TEXT,
  ADD COLUMN IF NOT EXISTS torrent_release JSONB NOT NULL DEFAULT '{}'::jsonb;

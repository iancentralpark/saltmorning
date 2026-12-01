-- Book interview host avatar assets (Phase 1 still image).

ALTER TABLE salt_morning.debrief_books
  ADD COLUMN IF NOT EXISTS host_assets JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE salt_morning.debrief_books
  ADD COLUMN IF NOT EXISTS host_still BYTEA;

ALTER TABLE salt_morning.debrief_books
  ADD COLUMN IF NOT EXISTS host_still_mime TEXT;

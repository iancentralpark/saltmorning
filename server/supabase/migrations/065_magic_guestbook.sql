-- Magic Academy room guestbook: a visitor leaves one sticker (+ optional short note) per room per day.
CREATE TABLE IF NOT EXISTS game_guestbook (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'mrpark',
  owner_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  sticker TEXT NOT NULL,
  note TEXT,
  day TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, owner_id, visitor_id, day)
);
CREATE INDEX IF NOT EXISTS game_guestbook_owner_idx ON game_guestbook (tenant_id, owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS game_guestbook_visitor_idx ON game_guestbook (tenant_id, visitor_id, day);
ALTER TABLE game_guestbook ENABLE ROW LEVEL SECURITY;

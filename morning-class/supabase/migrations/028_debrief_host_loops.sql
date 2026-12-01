-- Book interview host mood video loops (Phase 2).

CREATE TABLE IF NOT EXISTS salt_morning.debrief_host_loops (
  book_id    TEXT NOT NULL REFERENCES salt_morning.debrief_books(id) ON DELETE CASCADE,
  mood       TEXT NOT NULL,
  mime       TEXT NOT NULL DEFAULT 'video/mp4',
  data       BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (book_id, mood)
);

CREATE INDEX IF NOT EXISTS sm_debrief_host_loops_book_idx
  ON salt_morning.debrief_host_loops (book_id);

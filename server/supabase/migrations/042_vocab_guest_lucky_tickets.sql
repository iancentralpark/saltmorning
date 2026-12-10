-- Lucky Draw tickets for guest schools (vocab_tenants other than the Mr.Park host).
-- Mr.Park keeps lucky_draw_tickets (bare student_id, dollars, fusion, thief); guest schools
-- get a tenant-keyed table with a simple lifecycle: issued -> handed out by a teacher.
-- Prize table per school lives in vocab_tenants.features.luckyPrizes.

CREATE TABLE IF NOT EXISTS vocab_guest_lucky_tickets (
  ticket_id    TEXT PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES vocab_tenants(id) ON DELETE CASCADE,
  student_id   TEXT NOT NULL,
  class_id     TEXT,
  tier         TEXT NOT NULL DEFAULT '',
  prize_text   TEXT NOT NULL,
  source       TEXT NOT NULL DEFAULT 'vocab',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  redeemed_at  TIMESTAMPTZ,
  redeemed_by  TEXT
);

CREATE INDEX IF NOT EXISTS idx_vocab_guest_lucky_student
  ON vocab_guest_lucky_tickets (tenant_id, student_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_vocab_guest_lucky_class_open
  ON vocab_guest_lucky_tickets (tenant_id, class_id, created_at DESC)
  WHERE redeemed_at IS NULL;

ALTER TABLE vocab_guest_lucky_tickets ENABLE ROW LEVEL SECURITY;

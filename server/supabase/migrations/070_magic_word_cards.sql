-- Magic Academy word collection: one card per word a student meets in a duel (Booster words come from vocab_student_progress).
CREATE TABLE IF NOT EXISTS game_word_cards (
  tenant_id TEXT NOT NULL DEFAULT 'mrpark',
  student_id TEXT NOT NULL,
  word_id TEXT NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, word_id)
);
CREATE INDEX IF NOT EXISTS game_word_cards_recent_idx ON game_word_cards (tenant_id, student_id, updated_at DESC);
ALTER TABLE game_word_cards ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION game_word_card_hit(p_tenant TEXT, p_student TEXT, p_word TEXT, p_correct BOOLEAN)
RETURNS VOID LANGUAGE sql SET search_path = public AS $$
  INSERT INTO game_word_cards (tenant_id, student_id, word_id, seen, correct)
  VALUES (p_tenant, p_student, p_word, 1, CASE WHEN p_correct THEN 1 ELSE 0 END)
  ON CONFLICT (tenant_id, student_id, word_id) DO UPDATE
    SET seen = game_word_cards.seen + 1, correct = game_word_cards.correct + EXCLUDED.correct, updated_at = now();
$$;
REVOKE EXECUTE ON FUNCTION game_word_card_hit(TEXT, TEXT, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;

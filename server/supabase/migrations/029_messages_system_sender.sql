-- VocabBooster virtual messenger contact + optional system sender.
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_sender_check;
ALTER TABLE messages
  ADD CONSTRAINT messages_sender_check
  CHECK (sender IN ('student', 'teacher', 'system'));

INSERT INTO classes (id, name, updated_at)
VALUES ('SYS', 'VocabBooster', NOW())
ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, updated_at = NOW();

INSERT INTO students (id, name, class_id, login_id, password_hash, status, updated_at)
VALUES (
  'VOCAB_BOOSTER',
  'VocabBooster',
  'SYS',
  'vocabbooster',
  encode(sha256('vocab-bot-disabled'::bytea), 'hex'),
  'Enrolled',
  NOW()
)
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    class_id = EXCLUDED.class_id,
    updated_at = NOW();

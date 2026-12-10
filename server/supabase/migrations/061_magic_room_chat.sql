-- Magic Academy room chat log (students chat only with others in the same room). Blocked messages are kept for teachers.
CREATE TABLE IF NOT EXISTS game_chat_messages (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'mrpark',
  class_id TEXT NOT NULL,
  room_owner_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  text TEXT NOT NULL,
  blocked BOOLEAN NOT NULL DEFAULT FALSE,
  block_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_chat_messages_class_idx ON game_chat_messages (tenant_id, class_id, created_at DESC);
CREATE INDEX IF NOT EXISTS game_chat_messages_student_idx ON game_chat_messages (student_id, created_at DESC);
ALTER TABLE game_chat_messages ENABLE ROW LEVEL SECURITY;

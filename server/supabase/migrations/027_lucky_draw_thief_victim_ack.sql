-- Victim dismisses Thief steal notice on their Lucky Draw list
ALTER TABLE lucky_draw_transfers
  ADD COLUMN IF NOT EXISTS victim_acked_at TIMESTAMPTZ;

COMMENT ON COLUMN lucky_draw_transfers.victim_acked_at IS
  'When the victim dismissed the in-app Thief steal notice on their Lucky Draw list';

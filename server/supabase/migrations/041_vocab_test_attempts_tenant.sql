-- vocab_test_attempts was the only per-student vocab table without tenant_id, so guest
-- schools (salt-morning) sharing a student_id with Mr.Park (e.g. S002) mixed attempt history
-- (late-clear reward count, badges, teacher drill-down).

ALTER TABLE vocab_test_attempts ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'mrpark';

-- Relabel past guest attempts where the (student, date, class) only exists in the guest tenant.
-- Rows that match both tenants on the same day stay 'mrpark' (cannot be told apart).
UPDATE vocab_test_attempts a
SET tenant_id = d.tenant_id
FROM vocab_daily_progress d
WHERE a.tenant_id = 'mrpark'
  AND d.tenant_id <> 'mrpark'
  AND d.student_id = a.student_id
  AND d.quest_date = a.quest_date
  AND d.class_id IS NOT DISTINCT FROM a.class_id
  AND NOT EXISTS (
    SELECT 1 FROM vocab_daily_progress h
    WHERE h.tenant_id = 'mrpark'
      AND h.student_id = a.student_id
      AND h.quest_date = a.quest_date
      AND h.class_id IS NOT DISTINCT FROM a.class_id
  );

CREATE INDEX IF NOT EXISTS idx_vocab_test_attempts_tenant_student
  ON vocab_test_attempts (tenant_id, student_id, quest_date);

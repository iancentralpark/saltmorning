-- Bind practice-set questions to the concept-card lesson (grammar_points.id).
ALTER TABLE grammar_questions
  ADD COLUMN IF NOT EXISTS lesson_id TEXT;

ALTER TABLE grammar_questions
  ADD COLUMN IF NOT EXISTS question_order INTEGER;

COMMENT ON COLUMN grammar_questions.lesson_id IS
  'Practice-set lesson key; matches grammar_points.id (grade + topic).';
COMMENT ON COLUMN grammar_questions.question_order IS
  'Optional stable order within a lesson (1..N).';

CREATE INDEX IF NOT EXISTS grammar_questions_lesson_idx
  ON grammar_questions (lesson_id, question_order)
  WHERE active = true AND lesson_id IS NOT NULL;

-- Normalize category for join: strip punctuation, collapse to snake_case.
CREATE OR REPLACE FUNCTION grammar_category_slug(raw TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT trim(both '_' FROM lower(regexp_replace(
    regexp_replace(coalesce(raw, ''), '[,()]+', '', 'g'),
    '[^a-z0-9]+', '_', 'g'
  )));
$$;

-- Backfill lesson_id from matching grammar_points (same grade + category slug).
UPDATE grammar_questions q
SET lesson_id = p.id
FROM grammar_points p
WHERE q.active = true
  AND p.active = true
  AND q.grade_level = p.grade_level
  AND grammar_category_slug(q.grammar_category) = grammar_category_slug(p.grammar_category)
  AND (q.lesson_id IS NULL OR q.lesson_id = '');

-- Stable order within each lesson (existing rows).
WITH numbered AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY lesson_id
      ORDER BY play_mode, question_type, id
    ) AS ord
  FROM grammar_questions
  WHERE active = true AND lesson_id IS NOT NULL
)
UPDATE grammar_questions q
SET question_order = numbered.ord
FROM numbered
WHERE q.id = numbered.id
  AND (q.question_order IS NULL OR q.question_order <> numbered.ord);

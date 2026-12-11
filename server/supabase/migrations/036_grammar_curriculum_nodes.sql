-- Spiral curriculum nodes: 1:1 concept card ↔ quiz binding via node_id

ALTER TABLE grammar_points
  ADD COLUMN IF NOT EXISTS node_id TEXT,
  ADD COLUMN IF NOT EXISTS domain TEXT,
  ADD COLUMN IF NOT EXISTS spiral_stage TEXT,
  ADD COLUMN IF NOT EXISTS sub_topic TEXT;

ALTER TABLE grammar_questions
  ADD COLUMN IF NOT EXISTS node_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS grammar_points_node_id_uidx
  ON grammar_points (node_id)
  WHERE node_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS grammar_questions_node_id_idx
  ON grammar_questions (node_id)
  WHERE node_id IS NOT NULL AND active IS TRUE;

-- Backfill node_id from lesson_id when lesson looks like a curriculum node (G##_…)
UPDATE grammar_questions q
SET node_id = q.lesson_id
WHERE q.node_id IS NULL
  AND q.lesson_id ~ '^G[0-9]{2}_';

UPDATE grammar_points p
SET node_id = p.id
WHERE p.node_id IS NULL
  AND p.id ~ '^G[0-9]{2}_';

COMMENT ON COLUMN grammar_points.node_id IS 'Curriculum matrix node_id (1 lesson = 1 node)';
COMMENT ON COLUMN grammar_questions.node_id IS 'Must match grammar_points.node_id / curriculum matrix';

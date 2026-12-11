-- Word Trail v2: permanent node progress (stars), daily steps, persisted active run, found words.
CREATE TABLE IF NOT EXISTS game_explore_node (
  tenant_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  stars INTEGER NOT NULL DEFAULT 0,
  clears INTEGER NOT NULL DEFAULT 0,
  best_score INTEGER NOT NULL DEFAULT 0,
  first_cleared_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, node_id)
);
CREATE INDEX IF NOT EXISTS game_explore_node_student_idx ON game_explore_node (tenant_id, student_id);

CREATE TABLE IF NOT EXISTS game_explore_state (
  tenant_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  day DATE NOT NULL,
  steps_used INTEGER NOT NULL DEFAULT 0,
  pages INTEGER NOT NULL DEFAULT 0,
  shards INTEGER NOT NULL DEFAULT 0,
  meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id)
);

CREATE TABLE IF NOT EXISTS game_explore_run (
  tenant_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id)
);

CREATE TABLE IF NOT EXISTS game_explore_found (
  tenant_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  word_id TEXT NOT NULL,
  node_id TEXT NOT NULL,
  found_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, student_id, word_id)
);
CREATE INDEX IF NOT EXISTS game_explore_found_student_idx ON game_explore_found (tenant_id, student_id, found_at DESC);

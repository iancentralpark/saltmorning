-- Friends met in a shared place (plaza, parks). One row is the request; accepted means they are friends.
CREATE TABLE IF NOT EXISTS game_friendships (
  tenant_id text NOT NULL DEFAULT 'mrpark',
  from_id text NOT NULL,
  to_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, from_id, to_id),
  CHECK (from_id <> to_id)
);
CREATE INDEX IF NOT EXISTS game_friendships_to_idx ON game_friendships (tenant_id, to_id, status);
ALTER TABLE game_friendships ENABLE ROW LEVEL SECURITY;

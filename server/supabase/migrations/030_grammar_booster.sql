-- Grammar Booster Engine: multi-tenant registry + question bank + user progress
-- Spec: tenants, grammar_questions, grammar_user_progress (+ session/points helpers)

CREATE TABLE IF NOT EXISTS tenants (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  api_key     TEXT NOT NULL UNIQUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS tenants_api_key_idx ON tenants (api_key);

COMMENT ON TABLE tenants IS 'Grammar/Vocab multi-tenant registry; clients auth via X-Tenant-API-Key';
COMMENT ON COLUMN tenants.id IS 'Stable tenant slug, e.g. salt-morning, mrpark';
COMMENT ON COLUMN tenants.api_key IS 'Secret API key sent as X-Tenant-API-Key';

DO $$ BEGIN
  CREATE TYPE grammar_question_type AS ENUM (
    'GRAMMAR_OX',
    'SPOT_THE_ERROR',
    'SENTENCE_BUILDING'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS grammar_questions (
  id                 TEXT PRIMARY KEY,
  grade_level        INTEGER NOT NULL CHECK (grade_level BETWEEN 1 AND 12),
  grammar_category   TEXT NOT NULL,
  question_type      grammar_question_type NOT NULL,
  content            JSONB NOT NULL DEFAULT '{}'::jsonb,
  explanation        TEXT NOT NULL DEFAULT '',
  active             BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS grammar_questions_grade_type_idx
  ON grammar_questions (grade_level, question_type)
  WHERE active = true;

CREATE INDEX IF NOT EXISTS grammar_questions_category_idx
  ON grammar_questions (grammar_category);

COMMENT ON TABLE grammar_questions IS 'Grade 1–12 grammar quiz items (OX / spot error / sentence building)';
COMMENT ON COLUMN grammar_questions.content IS
  'JSONB: prompt/tokens/blocks, error_indices, correct_order, audio_url, correct_sentence, time_limit_sec, fixed_first';

-- Today's grammar-point summary cards (step 1 of a 10-item set)
CREATE TABLE IF NOT EXISTS grammar_points (
  id                 TEXT PRIMARY KEY,
  grade_level        INTEGER NOT NULL CHECK (grade_level BETWEEN 1 AND 12),
  grammar_category   TEXT NOT NULL,
  title              TEXT NOT NULL,
  summary            TEXT NOT NULL,
  display_seconds    INTEGER NOT NULL DEFAULT 3,
  active             BOOLEAN NOT NULL DEFAULT true,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS grammar_points_grade_idx
  ON grammar_points (grade_level)
  WHERE active = true;

CREATE TABLE IF NOT EXISTS grammar_user_progress (
  id                      BIGSERIAL PRIMARY KEY,
  user_id                 TEXT NOT NULL,
  tenant_id               TEXT NOT NULL REFERENCES tenants(id) ON UPDATE CASCADE,
  class_id                TEXT,
  current_grade_level     INTEGER NOT NULL DEFAULT 1
                            CHECK (current_grade_level BETWEEN 1 AND 12),
  promotion_score         NUMERIC NOT NULL DEFAULT 0,
  promotion_test_status   TEXT NOT NULL DEFAULT 'none',
  weekly_completed_count  INTEGER NOT NULL DEFAULT 0,
  daily_completed_count   INTEGER NOT NULL DEFAULT 0,
  last_completed_date     DATE,
  last_session_at         TIMESTAMPTZ,
  placement_done          BOOLEAN NOT NULL DEFAULT false,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

CREATE INDEX IF NOT EXISTS grammar_user_progress_tenant_class_idx
  ON grammar_user_progress (tenant_id, class_id);

COMMENT ON TABLE grammar_user_progress IS 'Per-tenant Grammar Booster ladder + weekly/daily set counts';
COMMENT ON COLUMN grammar_user_progress.promotion_test_status IS
  'none | ready | in_progress | passed | failed';

-- Completed set attempts (reward + quest audit trail)
CREATE TABLE IF NOT EXISTS grammar_session_attempts (
  id               BIGSERIAL PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id) ON UPDATE CASCADE,
  user_id          TEXT NOT NULL,
  class_id         TEXT,
  session_date     DATE NOT NULL DEFAULT (CURRENT_DATE),
  grade_level      INTEGER NOT NULL,
  grammar_point_id TEXT,
  correct_count    INTEGER NOT NULL DEFAULT 0,
  total_count      INTEGER NOT NULL DEFAULT 10,
  score_percent    NUMERIC NOT NULL DEFAULT 0,
  passed           BOOLEAN NOT NULL DEFAULT false,
  dollar_reward    NUMERIC NOT NULL DEFAULT 0,
  quest_counted    BOOLEAN NOT NULL DEFAULT false,
  answers          JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS grammar_session_attempts_user_date_idx
  ON grammar_session_attempts (tenant_id, user_id, session_date DESC);

ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE grammar_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE grammar_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE grammar_user_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE grammar_session_attempts ENABLE ROW LEVEL SECURITY;

-- Seed tenants (rotate api_key in production via env / admin)
INSERT INTO tenants (id, name, api_key) VALUES
  ('mrpark', 'Mr.Park Class', 'gb_mrpark_dev_key_change_me'),
  ('salt-morning', 'Salt Morning', 'gb_salt_morning_dev_key_change_me')
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name,
    api_key = COALESCE(tenants.api_key, EXCLUDED.api_key);

-- ── Seed: grammar points (grades 1, 3, 6, 9, 12) ───────────────────────────
INSERT INTO grammar_points (id, grade_level, grammar_category, title, summary, display_seconds) VALUES
('gp_g1_be', 1, 'be_verbs', 'Be verbs (am / is / are)', 'I am, you are, he/she/it is. Match the subject!', 3),
('gp_g3_tense', 3, 'tenses', 'Simple present vs past', 'Today → walk/walks. Yesterday → walked. Time words decide the tense.', 3),
('gp_g6_pronoun', 6, 'pronouns', 'Subject vs object pronouns', 'He/She/They do the action. Him/Her/Them receive it.', 3),
('gp_g9_clause', 9, 'clauses', 'Relative clauses (who / which / that)', 'who → people, which → things, that → both (restrictive).', 3),
('gp_g12_cond', 12, 'conditionals', 'Second conditional', 'If + past, would + verb → unreal present/future. If I were…', 3)
ON CONFLICT (id) DO NOTHING;

-- ── Seed questions: Grade 1 (be verbs) — full 10-set pool ──────────────────
INSERT INTO grammar_questions (id, grade_level, grammar_category, question_type, content, explanation) VALUES
('gq_g1_ox_01', 1, 'be_verbs', 'GRAMMAR_OX',
 '{"prompt":"I am a student.","is_correct":true,"correct_sentence":"I am a student.","time_limit_sec":5}'::jsonb,
 'I takes am.'),
('gq_g1_ox_02', 1, 'be_verbs', 'GRAMMAR_OX',
 '{"prompt":"She are happy.","is_correct":false,"correct_sentence":"She is happy.","time_limit_sec":5}'::jsonb,
 'She takes is, not are.'),
('gq_g1_ox_03', 1, 'be_verbs', 'GRAMMAR_OX',
 '{"prompt":"They is friends.","is_correct":false,"correct_sentence":"They are friends.","time_limit_sec":5}'::jsonb,
 'They takes are.'),
('gq_g1_ox_04', 1, 'be_verbs', 'GRAMMAR_OX',
 '{"prompt":"We are ready.","is_correct":true,"correct_sentence":"We are ready.","time_limit_sec":5}'::jsonb,
 'We takes are.'),
('gq_g1_ox_05', 1, 'be_verbs', 'GRAMMAR_OX',
 '{"prompt":"He am tall.","is_correct":false,"correct_sentence":"He is tall.","time_limit_sec":5}'::jsonb,
 'He takes is.'),
('gq_g1_spot_01', 1, 'be_verbs', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["She","are","my","friend."],"error_indices":[1],"correct_sentence":"She is my friend.","correct_tokens":["She","is","my","friend."]}'::jsonb,
 'Change are → is after She.'),
('gq_g1_spot_02', 1, 'be_verbs', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["I","is","hungry."],"error_indices":[1],"correct_sentence":"I am hungry.","correct_tokens":["I","am","hungry."]}'::jsonb,
 'Change is → am after I.'),
('gq_g1_spot_03', 1, 'be_verbs', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["They","is","at","home."],"error_indices":[1],"correct_sentence":"They are at home.","correct_tokens":["They","are","at","home."]}'::jsonb,
 'Change is → are after They.'),
('gq_g1_spot_04', 1, 'be_verbs', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["Tom","am","a","teacher."],"error_indices":[1],"correct_sentence":"Tom is a teacher.","correct_tokens":["Tom","is","a","teacher."]}'::jsonb,
 'Names take is.'),
('gq_g1_build_01', 1, 'be_verbs', 'SENTENCE_BUILDING',
 '{"blocks":["I","am","happy","today"],"correct_order":[0,1,2,3],"fixed_first":true,"audio_url":null,"correct_sentence":"I am happy today."}'::jsonb,
 'Subject + be + adjective.'),
('gq_g1_build_02', 1, 'be_verbs', 'SENTENCE_BUILDING',
 '{"blocks":["She","is","my","sister"],"correct_order":[0,1,2,3],"fixed_first":true,"audio_url":null,"correct_sentence":"She is my sister."}'::jsonb,
 'She + is + complement.'),
('gq_g1_build_03', 1, 'be_verbs', 'SENTENCE_BUILDING',
 '{"blocks":["They","are","good","friends"],"correct_order":[0,1,2,3],"fixed_first":true,"audio_url":null,"correct_sentence":"They are good friends."}'::jsonb,
 'They + are + plural noun.'),
('gq_g1_build_04', 1, 'be_verbs', 'SENTENCE_BUILDING',
 '{"blocks":["We","are","in","class"],"correct_order":[0,1,2,3],"fixed_first":true,"audio_url":null,"correct_sentence":"We are in class."}'::jsonb,
 'We + are + place.'),
('gq_g1_build_05', 1, 'be_verbs', 'SENTENCE_BUILDING',
 '{"blocks":["He","is","a","boy"],"correct_order":[0,1,2,3],"fixed_first":true,"audio_url":null,"correct_sentence":"He is a boy."}'::jsonb,
 'He + is + noun.'),

-- Grade 6 (pronouns)
('gq_g6_ox_01', 6, 'pronouns', 'GRAMMAR_OX',
 '{"prompt":"Give the book to she.","is_correct":false,"correct_sentence":"Give the book to her.","time_limit_sec":5}'::jsonb,
 'After a preposition use object pronoun: her.'),
('gq_g6_ox_02', 6, 'pronouns', 'GRAMMAR_OX',
 '{"prompt":"Him and I went to the store.","is_correct":false,"correct_sentence":"He and I went to the store.","time_limit_sec":5}'::jsonb,
 'Subject position needs He, not Him.'),
('gq_g6_ox_03', 6, 'pronouns', 'GRAMMAR_OX',
 '{"prompt":"This gift is for them.","is_correct":true,"correct_sentence":"This gift is for them.","time_limit_sec":5}'::jsonb,
 'for + object pronoun them is correct.'),
('gq_g6_ox_04', 6, 'pronouns', 'GRAMMAR_OX',
 '{"prompt":"Between you and I, it is fine.","is_correct":false,"correct_sentence":"Between you and me, it is fine.","time_limit_sec":5}'::jsonb,
 'Between is a preposition → me.'),
('gq_g6_spot_01', 6, 'pronouns', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["Please","help","I","with","this."],"error_indices":[2],"correct_sentence":"Please help me with this.","correct_tokens":["Please","help","me","with","this."]}'::jsonb,
 'Object of verb: me.'),
('gq_g6_spot_02', 6, 'pronouns', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["Her","finished","the","homework."],"error_indices":[0],"correct_sentence":"She finished the homework.","correct_tokens":["She","finished","the","homework."]}'::jsonb,
 'Subject needs She.'),
('gq_g6_spot_03', 6, 'pronouns', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["The","teacher","called","he."],"error_indices":[3],"correct_sentence":"The teacher called him.","correct_tokens":["The","teacher","called","him."]}'::jsonb,
 'Object of verb: him.'),
('gq_g6_build_01', 6, 'pronouns', 'SENTENCE_BUILDING',
 '{"blocks":["She","gave","him","the","letter"],"correct_order":[0,1,2,3,4],"fixed_first":true,"audio_url":null,"correct_sentence":"She gave him the letter."}'::jsonb,
 'Subject She; object him.'),
('gq_g6_build_02', 6, 'pronouns', 'SENTENCE_BUILDING',
 '{"blocks":["They","invited","us","to","dinner"],"correct_order":[0,1,2,3,4],"fixed_first":true,"audio_url":null,"correct_sentence":"They invited us to dinner."}'::jsonb,
 'Object pronoun us after invited.'),
('gq_g6_build_03', 6, 'pronouns', 'SENTENCE_BUILDING',
 '{"blocks":["This","message","is","for","her"],"correct_order":[0,1,2,3,4],"fixed_first":true,"audio_url":null,"correct_sentence":"This message is for her."}'::jsonb,
 'for + her.'),
('gq_g6_build_04', 6, 'pronouns', 'SENTENCE_BUILDING',
 '{"blocks":["He","and","I","are","classmates"],"correct_order":[0,1,2,3,4],"fixed_first":true,"audio_url":null,"correct_sentence":"He and I are classmates."}'::jsonb,
 'Compound subject: He and I.'),

-- Grade 12 (conditionals)
('gq_g12_ox_01', 12, 'conditionals', 'GRAMMAR_OX',
 '{"prompt":"If I was you, I would apologize.","is_correct":false,"correct_sentence":"If I were you, I would apologize.","time_limit_sec":5}'::jsonb,
 'Unreal conditional prefers were (subjunctive).'),
('gq_g12_ox_02', 12, 'conditionals', 'GRAMMAR_OX',
 '{"prompt":"If she studied harder, she would pass.","is_correct":true,"correct_sentence":"If she studied harder, she would pass.","time_limit_sec":5}'::jsonb,
 'Second conditional: If + past, would + verb.'),
('gq_g12_ox_03', 12, 'conditionals', 'GRAMMAR_OX',
 '{"prompt":"If it will rain, we will stay home.","is_correct":false,"correct_sentence":"If it rains, we will stay home.","time_limit_sec":5}'::jsonb,
 'First conditional: If + present, will + verb.'),
('gq_g12_spot_01', 12, 'conditionals', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["If","I","will","see","her,","I","will","say","hi."],"error_indices":[2],"correct_sentence":"If I see her, I will say hi.","correct_tokens":["If","I","see","her,","I","will","say","hi."]}'::jsonb,
 'No will in the if-clause of first conditional.'),
('gq_g12_spot_02', 12, 'conditionals', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["If","he","would","have","time,","he","would","help."],"error_indices":[2,3],"correct_sentence":"If he had time, he would help.","correct_tokens":["If","he","had","time,","he","would","help."]}'::jsonb,
 'Second conditional if-clause uses simple past.'),
('gq_g12_spot_03', 12, 'conditionals', 'SPOT_THE_ERROR',
 '{"sentence_tokens":["If","I","am","rich,","I","would","travel."],"error_indices":[2],"correct_sentence":"If I were rich, I would travel.","correct_tokens":["If","I","were","rich,","I","would","travel."]}'::jsonb,
 'Unreal present → were + would.'),
('gq_g12_build_01', 12, 'conditionals', 'SENTENCE_BUILDING',
 '{"blocks":["If","I","were","you,","I","would","wait"],"correct_order":[0,1,2,3,4,5,6],"fixed_first":true,"audio_url":null,"correct_sentence":"If I were you, I would wait."}'::jsonb,
 'Classic second conditional advice form.'),
('gq_g12_build_02', 12, 'conditionals', 'SENTENCE_BUILDING',
 '{"blocks":["If","it","rains,","we","will","cancel"],"correct_order":[0,1,2,3,4,5],"fixed_first":true,"audio_url":null,"correct_sentence":"If it rains, we will cancel."}'::jsonb,
 'First conditional: present + will.'),
('gq_g12_build_03', 12, 'conditionals', 'SENTENCE_BUILDING',
 '{"blocks":["If","she","had","known,","she","would","have","called"],"correct_order":[0,1,2,3,4,5,6,7],"fixed_first":true,"audio_url":null,"correct_sentence":"If she had known, she would have called."}'::jsonb,
 'Third conditional: had + past participle / would have.'),
('gq_g12_build_04', 12, 'conditionals', 'SENTENCE_BUILDING',
 '{"blocks":["If","they","practiced","more,","they","would","win"],"correct_order":[0,1,2,3,4,5,6],"fixed_first":true,"audio_url":null,"correct_sentence":"If they practiced more, they would win."}'::jsonb,
 'Second conditional for unreal present.')
ON CONFLICT (id) DO NOTHING;

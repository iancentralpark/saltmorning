-- Grammar Booster: rich concept / snack card payload on grammar_points
ALTER TABLE grammar_points
  ADD COLUMN IF NOT EXISTS concept_card JSONB;

COMMENT ON COLUMN grammar_points.concept_card IS
  'Snack-card UI: catchy_title, rule_formula, bad_example, good_example, secret_tip, warmup{question,options,correct_answer}';

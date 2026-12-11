-- Skill-tier demotion waits for two Seoul midnights under the line.
-- Promotion Test failures wait out a few sets instead of rewriting skill levels.
alter table vocab_student_state add column if not exists below_line_date text;
alter table vocab_student_state add column if not exists promo_cooldown_sets integer not null default 0;

-- Korean, English, and preferred names on the student profile.
-- The roster display name stays students.name (preferred, then English, then Korean).

ALTER TABLE salt_morning.student_profiles
  ADD COLUMN IF NOT EXISTS korean_name TEXT NOT NULL DEFAULT '';

ALTER TABLE salt_morning.student_profiles
  ADD COLUMN IF NOT EXISTS english_name TEXT NOT NULL DEFAULT '';

ALTER TABLE salt_morning.student_profiles
  ADD COLUMN IF NOT EXISTS preferred_name TEXT NOT NULL DEFAULT '';

-- Verbatim quote from the passage that proves the correct answer (highlighted after a wrong first try).
-- NULL = not processed yet, '' = whole-passage question (main idea / purpose) or no single sentence.
ALTER TABLE reading_questions
  ADD COLUMN IF NOT EXISTS evidence TEXT;

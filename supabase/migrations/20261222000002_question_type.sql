-- Question type, matching the two kinds on the official civic exam:
--   connaissance       knowledge question (28 of 40 on the real exam)
--   mise_en_situation  practical scenario (12 of 40 on the real exam)
-- Every existing row starts as 'connaissance'. The reviewed classification is
-- applied afterwards by a separate data script, not by this migration.

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS question_type text NOT NULL DEFAULT 'connaissance';

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'questions_question_type_check'
                   AND conrelid = 'public.questions'::regclass) THEN
    ALTER TABLE public.questions ADD CONSTRAINT questions_question_type_check
      CHECK (question_type IN ('connaissance', 'mise_en_situation'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS questions_type_category_idx
  ON public.questions (question_type, category) WHERE retired_at IS NULL;

-- Anonymous readers get column-level grants (see 20261220000005); keep the
-- new column readable for them when those grants are in place.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.column_privileges
              WHERE table_schema = 'public' AND table_name = 'questions'
                AND grantee = 'anon' AND column_name = 'id') THEN
    GRANT SELECT (question_type) ON public.questions TO anon;
  END IF;
END $$;

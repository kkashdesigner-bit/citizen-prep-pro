-- Retire questions instead of deleting them.
--
-- Deleting a question cascades to user_answers and question_difficulty, which
-- erases learners' history. A retired question keeps every row that points to
-- it, but learners and visitors no longer see it or its translations.
-- Admins still read retired questions (to review or bring them back).
--
-- Retire:   UPDATE public.questions SET retired_at = now(), retired_reason = '...' WHERE id = ...;
-- Restore:  UPDATE public.questions SET retired_at = NULL, retired_reason = NULL WHERE id = ...;
-- Class links (class_questions) are handled by the content script, which backs them up first.

ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE public.questions ADD COLUMN IF NOT EXISTS retired_reason text;

-- Translations are hidden through this helper. It reads questions as the
-- owner, so the RESTRICTIVE policy below on questions doesn't hide the row it checks.
CREATE OR REPLACE FUNCTION public.question_is_live(p_question_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.questions q WHERE q.id = p_question_id AND q.retired_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public.question_is_live(bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.question_is_live(bigint) TO anon, authenticated;

-- RESTRICTIVE policies are ANDed with the existing permissive ones, so every
-- current read path (free pool, SEO, subscribers) loses retired rows at once.
DROP POLICY IF EXISTS "Hide retired questions from visitors" ON public.questions;
CREATE POLICY "Hide retired questions from visitors" ON public.questions
  AS RESTRICTIVE FOR SELECT TO anon
  USING (retired_at IS NULL);

DROP POLICY IF EXISTS "Hide retired questions from members" ON public.questions;
CREATE POLICY "Hide retired questions from members" ON public.questions
  AS RESTRICTIVE FOR SELECT TO authenticated
  USING (retired_at IS NULL OR public.has_role((SELECT auth.uid()), 'admin'::public.app_role));

DROP POLICY IF EXISTS "Hide translations of retired questions" ON public.question_translations;
CREATE POLICY "Hide translations of retired questions" ON public.question_translations
  AS RESTRICTIVE FOR SELECT TO anon, authenticated
  USING (public.question_is_live(question_id));

-- The daily question is picked as the owner (bypasses RLS): skip retired rows.
CREATE OR REPLACE FUNCTION public.ensure_daily_question()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE v_category text; v_qid public.questions.id%TYPE;
BEGIN
  IF EXISTS (SELECT 1 FROM public.daily_questions WHERE active_date = CURRENT_DATE) THEN RETURN; END IF;
  v_category := (ARRAY['Principles and values of the Republic','Institutional and political system','Rights and duties','History, geography and culture','Living in French society'])[(extract(doy from CURRENT_DATE)::int % 5) + 1];
  SELECT q.id INTO v_qid FROM public.questions q
    WHERE q.language='fr' AND q.category = v_category AND q.retired_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.daily_questions dq WHERE dq.question_id = q.id AND dq.active_date > CURRENT_DATE - 60)
    ORDER BY random() LIMIT 1;
  IF v_qid IS NOT NULL THEN
    INSERT INTO public.daily_questions (question_id, active_date, category) VALUES (v_qid, CURRENT_DATE, v_category);
  END IF;
END; $function$;

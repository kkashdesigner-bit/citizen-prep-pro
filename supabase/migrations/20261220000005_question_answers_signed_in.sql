-- Questions: text and options stay public (SEO); the correct answer and the
-- explanation are only readable by signed-in users (rows still limited by the
-- existing plan-based RLS policies).
--
-- Client impact: anonymous reads must list columns explicitly (no select('*')).
-- Anonymous demo grading uses rpc('grade_free_pool_answer', { p_question_id, p_answer })
-- which returns true / false (NULL when the question is not in the free pool).

REVOKE ALL ON public.questions FROM anon;
GRANT SELECT (
  id, question_text, option_a, option_b, option_c, option_d, language, category,
  exam_category, level, subcategory, question_translated, option_a_translated,
  option_b_translated, option_c_translated, option_d_translated, is_free_pool, elo_rating
) ON public.questions TO anon;

REVOKE ALL ON public.question_translations FROM anon;
GRANT SELECT (
  id, question_id, language, question_text, option_a, option_b, option_c, option_d,
  created_at, updated_at
) ON public.question_translations TO anon;

CREATE OR REPLACE FUNCTION public.grade_free_pool_answer(p_question_id bigint, p_answer text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT lower(btrim(q.correct_answer)) = lower(btrim(p_answer))
    FROM public.questions q
   WHERE q.id = p_question_id
     AND q.is_free_pool;
$$;
REVOKE ALL ON FUNCTION public.grade_free_pool_answer(bigint, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.grade_free_pool_answer(bigint, text) TO anon, authenticated;

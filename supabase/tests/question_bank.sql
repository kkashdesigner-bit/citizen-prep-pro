-- Tests for question retirement, question_type and the exam-result append.
-- Run only through supabase/tests/run_sql_tests.sh (throwaway database).
\set ON_ERROR_STOP 1
\if :{?throwaway}
\else
  \echo 'Refusing to run: use supabase/tests/run_sql_tests.sh (throwaway database only).'
  \quit
\endif

\ir _baseline.sql

-- Production objects the baseline doesn't carry.
CREATE TYPE public.app_role AS ENUM ('admin', 'moderator', 'user');
CREATE TABLE public.user_roles (user_id uuid, role public.app_role);
CREATE FUNCTION public.has_role(_user_id uuid, _role public.app_role) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$ SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role) $$;
CREATE POLICY "Admins can read all questions" ON public.questions FOR SELECT TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin'::public.app_role));
CREATE TABLE public.user_answers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, question_id bigint
    REFERENCES public.questions(id) ON DELETE CASCADE,
  selected_answer text, is_correct boolean, category text, answered_at timestamptz DEFAULT now());
ALTER TABLE public.user_answers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can read own answers" ON public.user_answers FOR SELECT USING ((SELECT auth.uid()) = user_id);
CREATE TABLE public.daily_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), question_id bigint, active_date date, category text);

\ir ../migrations/20260614230123_lock_billing_columns_on_profiles.sql
\ir ../migrations/20261219000001_lock_profile_billing_columns.sql
\ir ../migrations/20261220000001_billing_events_and_alerts.sql
\ir ../migrations/20261220000002_paid_access_from_tier.sql
\ir ../migrations/20261220000005_question_answers_signed_in.sql

INSERT INTO auth.users (id, email) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 'paid@ex.fr'),
  ('bbbbbbbb-0000-0000-0000-000000000002', 'admin@ex.fr'),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'other@ex.fr');
UPDATE public.profiles SET subscription_tier = 'premium' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001';
UPDATE public.profiles SET subscription_tier = 'free' WHERE id <> 'bbbbbbbb-0000-0000-0000-000000000001';
UPDATE public.profiles SET exam_history = NULL WHERE id = 'bbbbbbbb-0000-0000-0000-000000000003';
INSERT INTO public.user_roles VALUES ('bbbbbbbb-0000-0000-0000-000000000002', 'admin');

INSERT INTO public.questions (id, question_text, correct_answer, language, category, is_free_pool) VALUES
  (10, 'live pool',   'a', 'fr', 'Rights and duties', true),
  (11, 'to retire',   'b', 'fr', 'Rights and duties', true),
  (12, 'live paid',   'c', 'fr', 'Rights and duties', false),
  (13, 'Vous êtes témoin… que faites-vous ?', 'a', 'fr', 'Rights and duties', false);
INSERT INTO public.question_translations (question_id, language, question_text) VALUES
  (10, 'en', 'live pool'), (11, 'en', 'to retire');
INSERT INTO public.user_answers (user_id, question_id, selected_answer, is_correct) VALUES
  ('bbbbbbbb-0000-0000-0000-000000000001', 11, 'b', true);

\ir ../migrations/20261222000001_question_retire.sql
\ir ../migrations/20261222000002_question_type.sql
\ir ../migrations/20261222000003_append_exam_result.sql
-- Applying twice must be harmless.
\ir ../migrations/20261222000001_question_retire.sql
\ir ../migrations/20261222000002_question_type.sql
\ir ../migrations/20261222000003_append_exam_result.sql

UPDATE public.questions SET retired_at = now(), retired_reason = 'test' WHERE id = 11;

-- Retirement ------------------------------------------------------------
SELECT pg_temp.expect_value('anon sees live pool question only', 'anon', NULL,
  $q$SELECT string_agg(id::text, ',' ORDER BY id) FROM public.questions WHERE is_free_pool$q$, '10');
SELECT pg_temp.expect_value('anon SEO read skips retired', 'anon', NULL,
  $q$SELECT count(*)::text FROM public.questions WHERE language = 'fr'$q$, '3');
SELECT pg_temp.expect_value('anon translations skip retired', 'anon', NULL,
  $q$SELECT string_agg(question_id::text, ',') FROM public.question_translations$q$, '10');
SELECT pg_temp.expect_value('subscriber does not see retired', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT string_agg(id::text, ',' ORDER BY id) FROM public.questions$q$, '10,12,13');
SELECT pg_temp.expect_value('subscriber translations skip retired', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT string_agg(question_id::text, ',') FROM public.question_translations$q$, '10');
SELECT pg_temp.expect_value('admin still sees retired', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000002',
  $q$SELECT string_agg(id::text, ',' ORDER BY id) FROM public.questions$q$, '10,11,12,13');
SELECT pg_temp.expect_value('free member sees pool minus retired', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000003',
  $q$SELECT string_agg(id::text, ',' ORDER BY id) FROM public.questions$q$, '10');
SELECT pg_temp.expect_value('learner history kept for retired question', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT count(*)::text FROM public.user_answers WHERE question_id = 11$q$, '1');
SELECT pg_temp.expect_value('anon cannot read retired_at column', 'anon', NULL,
  $q$SELECT count(retired_at)::text FROM public.questions$q$, 'ERROR: permission denied for table questions');
SELECT pg_temp.expect('anon cannot write retired_at', 'anon', NULL,
  $q$UPDATE public.questions SET retired_at = NULL WHERE id = 11$q$, true);
SELECT pg_temp.expect_value('member update cannot un-retire (no update policy)', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$WITH u AS (UPDATE public.questions SET retired_at = NULL WHERE id = 11 RETURNING 1) SELECT count(*)::text FROM u$q$, '0');

-- The daily pick depends on today's category: give every test row that category.
UPDATE public.questions SET category = (ARRAY['Principles and values of the Republic','Institutional and political system',
  'Rights and duties','History, geography and culture','Living in French society'])[(extract(doy from CURRENT_DATE)::int % 5) + 1];
DO $$ DECLARE picked bigint; seen int := 0; BEGIN
  FOR i IN 1..40 LOOP
    DELETE FROM public.daily_questions;
    PERFORM public.ensure_daily_question();
    SELECT question_id INTO picked FROM public.daily_questions WHERE active_date = CURRENT_DATE;
    IF picked IS NULL THEN RAISE EXCEPTION 'no daily question picked'; END IF;
    IF picked = 11 THEN RAISE EXCEPTION 'retired question picked'; END IF;
    seen := seen + 1;
  END LOOP;
  RAISE NOTICE 'draws %', seen;
END $$;
SELECT 'PASS  daily question: 40 draws, each picked a live row, none retired';
DELETE FROM public.daily_questions;

-- question_type ---------------------------------------------------------
SELECT pg_temp.expect_value('existing rows default to connaissance', 'postgres', NULL,
  $q$SELECT string_agg(DISTINCT question_type, ',') FROM public.questions$q$, 'connaissance');
SELECT pg_temp.expect('type check rejects unknown values', 'postgres', NULL,
  $q$UPDATE public.questions SET question_type = 'autre' WHERE id = 13$q$, true);
UPDATE public.questions SET question_type = 'mise_en_situation' WHERE id = 13;
SELECT pg_temp.expect_value('anon can read question_type', 'anon', NULL,
  $q$SELECT question_type FROM public.questions WHERE id = 13$q$, 'mise_en_situation');

-- append_exam_result ----------------------------------------------------
SELECT pg_temp.expect_value('append first result', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT public.append_exam_result('00000000-0000-0000-0000-0000000000a1', 33, 40, 'exam')::text$q$, 'true');
SELECT pg_temp.expect_value('same id again is a no-op', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT public.append_exam_result('00000000-0000-0000-0000-0000000000a1', 33, 40, 'exam')::text$q$, 'false');
SELECT pg_temp.expect_value('second result appended', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT public.append_exam_result('00000000-0000-0000-0000-0000000000a2', 20, 40, 'category', 'Rights and duties')::text$q$, 'true');
SELECT pg_temp.expect_value('history has two entries in order', 'postgres', NULL,
  $q$SELECT string_agg((e->>'score') || ':' || (e->>'passed'), ',' ORDER BY o) FROM public.profiles p,
     jsonb_array_elements(p.exam_history) WITH ORDINALITY AS t(e, o) WHERE p.id = 'bbbbbbbb-0000-0000-0000-000000000001'$q$, '33:true,20:false');
SELECT pg_temp.expect_value('entry keeps dashboard keys', 'postgres', NULL,
  $q$SELECT (e ?& array['date','score','totalQuestions','passed','mode']) AND e->>'category' = 'Rights and duties'
            AND NOT e ? 'classId' FROM public.profiles p, jsonb_array_elements(p.exam_history) e
     WHERE p.id = 'bbbbbbbb-0000-0000-0000-000000000001' AND e->>'score' = '20'$q$, 'true');
SELECT pg_temp.expect_value('NULL history starts a new array', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000003',
  $q$SELECT public.append_exam_result('00000000-0000-0000-0000-0000000000b1', 40, 40)::text$q$, 'true');
SELECT pg_temp.expect_value('only own profile written', 'postgres', NULL,
  $q$SELECT jsonb_array_length(exam_history)::text FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000003'$q$, '1');
SELECT pg_temp.expect('score above total rejected', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT public.append_exam_result(gen_random_uuid(), 41, 40)$q$, true);
SELECT pg_temp.expect('negative score rejected', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000001',
  $q$SELECT public.append_exam_result(gen_random_uuid(), -1, 40)$q$, true);
SELECT pg_temp.expect('anon cannot append', 'anon', NULL,
  $q$SELECT public.append_exam_result(gen_random_uuid(), 1, 40)$q$, true);
SELECT pg_temp.expect_value('legacy entries without id are kept', 'postgres', NULL,
  $q$WITH s AS (UPDATE public.profiles SET exam_history = '[{"score":5,"totalQuestions":40}]'
                 WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002' RETURNING 1) SELECT count(*)::text FROM s$q$, '1');
SELECT pg_temp.expect_value('append after legacy entry', 'authenticated', 'bbbbbbbb-0000-0000-0000-000000000002',
  $q$SELECT public.append_exam_result('00000000-0000-0000-0000-0000000000c1', 30, 40)::text$q$, 'true');
SELECT pg_temp.expect_value('legacy entry plus new one', 'postgres', NULL,
  $q$SELECT jsonb_array_length(exam_history)::text FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, '2');

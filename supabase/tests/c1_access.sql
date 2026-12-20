-- Tests for the 2026-12-20 access migrations (billing events, tier-based paid
-- access, referrals, class content, question answers, exam allowance).
-- Run only through supabase/tests/run_sql_tests.sh (throwaway database).
\set ON_ERROR_STOP 1
\if :{?throwaway}
\else
  \echo 'Refusing to run: use supabase/tests/run_sql_tests.sh (throwaway database only).'
  \quit
\endif

\ir _baseline.sql
\ir ../migrations/20260614230123_lock_billing_columns_on_profiles.sql
\ir ../migrations/20261219000001_lock_profile_billing_columns.sql

-- Data as it can exist before the migrations: NULL and '' tiers, and a
-- free tier with is_subscribed = true (seen in production).
INSERT INTO auth.users (id, email) VALUES
  ('aaaaaaaa-0000-0000-0000-000000000001', 'free@ex.fr'),
  ('aaaaaaaa-0000-0000-0000-000000000002', 'premium@ex.fr'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 'empty@ex.fr'),
  ('aaaaaaaa-0000-0000-0000-000000000004', 'drift@ex.fr'),
  ('aaaaaaaa-0000-0000-0000-000000000005', 'lifetime@ex.fr');
UPDATE public.profiles SET subscription_tier = 'free'     WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001';
UPDATE public.profiles SET subscription_tier = 'premium', is_subscribed = false WHERE id = 'aaaaaaaa-0000-0000-0000-000000000002';
UPDATE public.profiles SET subscription_tier = ''         WHERE id = 'aaaaaaaa-0000-0000-0000-000000000003';
UPDATE public.profiles SET subscription_tier = 'free', is_subscribed = true WHERE id = 'aaaaaaaa-0000-0000-0000-000000000004';
UPDATE public.profiles SET subscription_tier = 'lifetime', is_subscribed = true WHERE id = 'aaaaaaaa-0000-0000-0000-000000000005';
-- profile ...0003 keeps '' ; handle_new_user left others NULL before the update above
INSERT INTO auth.users (id, email) VALUES ('aaaaaaaa-0000-0000-0000-000000000006', 'null@ex.fr');

INSERT INTO public.classes (id, class_number, title, content) VALUES
  ('cccccccc-0000-0000-0000-000000000003', 3, 'Free class', 'free lesson text'),
  ('cccccccc-0000-0000-0000-000000000010', 10, 'Paid class', 'paid lesson text');
INSERT INTO public.class_questions (class_id, question_id) VALUES
  ('cccccccc-0000-0000-0000-000000000003', 1), ('cccccccc-0000-0000-0000-000000000010', 2);
INSERT INTO public.questions (id, question_text, correct_answer, explanation, language, is_free_pool) VALUES
  (1, 'Pool question', 'b', 'because', 'fr', true),
  (2, 'Paid question', 'c', 'reason', 'fr', false);
INSERT INTO public.question_translations (question_id, language, question_text, explanation) VALUES (1, 'en', 'Pool q', 'expl');
INSERT INTO public.referrals (referrer_user_id, referral_code) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'CODE1');

SELECT 'INFO  tiers before: ' || string_agg(coalesce(quote_literal(subscription_tier), 'NULL') || '=' || n, ', ' ORDER BY 1)
FROM (SELECT subscription_tier, count(*) n FROM public.profiles GROUP BY 1) t;

\ir ../migrations/20261220000001_billing_events_and_alerts.sql
\ir ../migrations/20261220000002_paid_access_from_tier.sql
\ir ../migrations/20261220000003_referrals_read_only.sql
\ir ../migrations/20261220000004_class_content_by_plan.sql
\ir ../migrations/20261220000005_question_answers_signed_in.sql
\ir ../migrations/20261220000006_exam_attempts.sql

\set FREE '''aaaaaaaa-0000-0000-0000-000000000001'''
\set PREM '''aaaaaaaa-0000-0000-0000-000000000002'''
\set DRIFT '''aaaaaaaa-0000-0000-0000-000000000004'''
\set LIFE '''aaaaaaaa-0000-0000-0000-000000000005'''
\set NEWU '''aaaaaaaa-0000-0000-0000-000000000007'''

BEGIN;
-- 02: tiers normalised, one source of paid access
SELECT pg_temp.expect_value('no NULL or empty tier left', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.profiles WHERE subscription_tier IS NULL OR subscription_tier = ''$q$, '0');
INSERT INTO auth.users (id, email) VALUES ('aaaaaaaa-0000-0000-0000-000000000009', 'n@ex.fr');
SELECT pg_temp.expect_value('new profile (handle_new_user) defaults to free', 'postgres', NULL,
  $q$SELECT subscription_tier FROM public.profiles WHERE id = 'aaaaaaaa-0000-0000-0000-000000000009'$q$, 'free');
SELECT pg_temp.expect('unknown tier value rejected by CHECK', 'service_role', NULL,
  $q$UPDATE public.profiles SET subscription_tier = 'gold' WHERE id = 'aaaaaaaa-0000-0000-0000-000000000001'$q$, true);
SELECT pg_temp.expect_value('has_paid_access: premium with is_subscribed=false', 'authenticated', :PREM, 'SELECT public.has_paid_access()::text', 'true');
SELECT pg_temp.expect_value('has_paid_access: free with is_subscribed=true', 'authenticated', :DRIFT, 'SELECT public.has_paid_access()::text', 'false');
SELECT pg_temp.expect_value('has_paid_access: lifetime', 'authenticated', :LIFE, 'SELECT public.has_paid_access()::text', 'true');
SELECT pg_temp.expect_value('has_paid_access: anon', 'anon', NULL, 'SELECT public.has_paid_access()::text', 'false');
SELECT pg_temp.expect('client insert with explicit free tier passes the trigger', 'owner', :NEWU,
  $q$INSERT INTO public.profiles (id, subscription_tier) VALUES ('aaaaaaaa-0000-0000-0000-000000000006', 'free') ON CONFLICT (id) DO NOTHING$q$, false);
SELECT pg_temp.expect('client insert with premium tier rejected', 'owner', :NEWU,
  $q$INSERT INTO public.profiles (id, subscription_tier) VALUES ('aaaaaaaa-0000-0000-0000-000000000006', 'premium') ON CONFLICT (id) DO NOTHING$q$, true);

-- 01: server-only bookkeeping tables
SELECT pg_temp.expect('anon reads stripe_events', 'anon', NULL, 'SELECT * FROM public.stripe_events', true);
SELECT pg_temp.expect('authenticated reads billing_alerts', 'authenticated', :FREE, 'SELECT * FROM public.billing_alerts', true);
SELECT pg_temp.expect('authenticated inserts stripe_events', 'authenticated', :FREE,
  $q$INSERT INTO public.stripe_events (event_id, type) VALUES ('evt_x', 't')$q$, true);
SELECT pg_temp.expect('service_role records an event', 'service_role', NULL,
  $q$INSERT INTO public.stripe_events (event_id, type) VALUES ('evt_1', 'checkout.session.completed')$q$, false);
SELECT pg_temp.expect('duplicate event id rejected (idempotency key)', 'service_role', NULL,
  $q$INSERT INTO public.stripe_events (event_id, type) VALUES ('evt_1', 'checkout.session.completed')$q$, true);
SELECT pg_temp.expect('service_role writes an alert', 'service_role', NULL,
  $q$INSERT INTO public.billing_alerts (event_id, kind, details) VALUES ('evt_1', 'unknown_product', '{}')$q$, false);

-- 03: referrals read-only
SELECT pg_temp.expect_value('owner reads own referral', 'authenticated', :FREE, 'SELECT count(*)::text FROM public.referrals', '1');
SELECT pg_temp.expect_value('other user sees none', 'authenticated', :PREM, 'SELECT count(*)::text FROM public.referrals', '0');
SELECT pg_temp.expect('user inserts a converted referral', 'authenticated', :FREE,
  $q$INSERT INTO public.referrals (referrer_user_id, referral_code, status) VALUES ('aaaaaaaa-0000-0000-0000-000000000001', 'CODE2', 'converted')$q$, true);
SELECT pg_temp.expect('user updates own referral status', 'authenticated', :FREE,
  $q$UPDATE public.referrals SET status = 'converted'$q$, true);
SELECT pg_temp.expect('anon reads referrals', 'anon', NULL, 'SELECT * FROM public.referrals', true);

-- 04: class content by plan
SELECT pg_temp.expect('anon select * on classes', 'anon', NULL, 'SELECT * FROM public.classes', true);
SELECT pg_temp.expect_value('anon reads class metadata', 'anon', NULL, 'SELECT count(*)::text FROM (SELECT id, class_number, title, description FROM public.classes) t', '2');
SELECT pg_temp.expect('authenticated selects content column directly', 'authenticated', :PREM, 'SELECT content FROM public.classes', true);
SELECT pg_temp.expect_value('free user gets class 3 content', 'authenticated', :FREE,
  $q$SELECT public.get_class_content('cccccccc-0000-0000-0000-000000000003')$q$, 'free lesson text');
SELECT pg_temp.expect_value('free user gets no class 10 content', 'authenticated', :FREE,
  $q$SELECT public.get_class_content('cccccccc-0000-0000-0000-000000000010')$q$, NULL);
SELECT pg_temp.expect_value('premium user gets class 10 content', 'authenticated', :PREM,
  $q$SELECT public.get_class_content('cccccccc-0000-0000-0000-000000000010')$q$, 'paid lesson text');
SELECT pg_temp.expect_value('lifetime user gets class 10 content', 'authenticated', :LIFE,
  $q$SELECT public.get_class_content('cccccccc-0000-0000-0000-000000000010')$q$, 'paid lesson text');
SELECT pg_temp.expect_value('drift account (free + is_subscribed) gets no class 10 content', 'authenticated', :DRIFT,
  $q$SELECT public.get_class_content('cccccccc-0000-0000-0000-000000000010')$q$, NULL);
SELECT pg_temp.expect_value('free user sees class_questions of class 3 only', 'authenticated', :FREE,
  'SELECT string_agg(question_id::text, $$,$$ ORDER BY question_id) FROM public.class_questions', '1');
SELECT pg_temp.expect_value('premium user sees all class_questions', 'authenticated', :PREM,
  'SELECT string_agg(question_id::text, $$,$$ ORDER BY question_id) FROM public.class_questions', '1,2');
SELECT pg_temp.expect('authenticated writes class_questions', 'authenticated', :PREM,
  $q$INSERT INTO public.class_questions (class_id, question_id) VALUES ('cccccccc-0000-0000-0000-000000000010', 9)$q$, true);

-- 05: answers for signed-in users only
SELECT pg_temp.expect('anon reads correct_answer', 'anon', NULL, 'SELECT correct_answer FROM public.questions', true);
SELECT pg_temp.expect('anon reads explanation', 'anon', NULL, 'SELECT explanation FROM public.questions', true);
SELECT pg_temp.expect('anon select * on questions', 'anon', NULL, 'SELECT * FROM public.questions', true);
SELECT pg_temp.expect_value('anon reads public question text (SEO)', 'anon', NULL,
  'SELECT count(*)::text FROM (SELECT id, question_text, option_a FROM public.questions) t', '2');
SELECT pg_temp.expect('anon reads translation explanation', 'anon', NULL, 'SELECT explanation FROM public.question_translations', true);
SELECT pg_temp.expect_value('free user reads the pool answer', 'authenticated', :FREE,
  'SELECT string_agg(correct_answer, $$,$$) FROM public.questions', 'b');
SELECT pg_temp.expect_value('premium user reads all answers', 'authenticated', :PREM,
  'SELECT string_agg(correct_answer, $$,$$ ORDER BY id) FROM public.questions', 'b,c');
SELECT pg_temp.expect_value('anon grades a pool answer (right)', 'anon', NULL, $q$SELECT public.grade_free_pool_answer(1, ' B ')::text$q$, 'true');
SELECT pg_temp.expect_value('anon grades a pool answer (wrong)', 'anon', NULL, $q$SELECT public.grade_free_pool_answer(1, 'a')::text$q$, 'false');
SELECT pg_temp.expect_value('anon cannot grade a paid question', 'anon', NULL, $q$SELECT public.grade_free_pool_answer(2, 'c')::text$q$, NULL);
SELECT pg_temp.expect('anon writes questions', 'anon', NULL, $q$UPDATE public.questions SET question_text = 'x'$q$, true);

-- 06: exam allowance
SELECT pg_temp.expect_value('free user can start an exam', 'authenticated', :FREE, 'SELECT public.can_start_exam()::text', 'true');
SELECT pg_temp.expect('free user starts the first exam of the day', 'authenticated', :FREE, 'SELECT public.start_exam()', false);
SELECT pg_temp.expect_value('free user cannot start a second one', 'authenticated', :FREE, 'SELECT public.can_start_exam()::text', 'false');
SELECT pg_temp.expect('second start raises daily_exam_limit', 'authenticated', :FREE, 'SELECT public.start_exam()', true);
SELECT pg_temp.expect('premium user starts twice', 'authenticated', :PREM, 'SELECT public.start_exam(), public.start_exam()', false);
SELECT pg_temp.expect_value('user reads own attempts only', 'authenticated', :FREE, 'SELECT count(*)::text FROM public.exam_attempts', '1');
SELECT pg_temp.expect('user inserts an attempt directly', 'authenticated', :FREE,
  $q$INSERT INTO public.exam_attempts (user_id) VALUES ('aaaaaaaa-0000-0000-0000-000000000001')$q$, true);
SELECT pg_temp.expect('user deletes own attempts', 'authenticated', :FREE, 'DELETE FROM public.exam_attempts', true);
SELECT pg_temp.expect('anon starts an exam', 'anon', NULL, 'SELECT public.start_exam()', true);
SELECT pg_temp.expect_value('anon can_start_exam not executable', 'anon', NULL, 'SELECT public.can_start_exam()::text', 'ERROR: permission denied for function can_start_exam');
SELECT pg_temp.expect_value('yesterday''s attempt does not count', 'postgres', NULL,
  $q$WITH upd AS (UPDATE public.exam_attempts SET started_at = now() - interval '1 day' WHERE user_id = 'aaaaaaaa-0000-0000-0000-000000000001' RETURNING 1)
     SELECT count(*)::text FROM upd$q$, '1');
SELECT pg_temp.expect_value('free user can start again the next day', 'authenticated', :FREE, 'SELECT public.can_start_exam()::text', 'true');
COMMIT;

SELECT 'INFO  tiers after: ' || string_agg(quote_literal(subscription_tier) || '=' || n, ', ' ORDER BY 1)
FROM (SELECT subscription_tier, count(*) n FROM public.profiles GROUP BY 1) t;

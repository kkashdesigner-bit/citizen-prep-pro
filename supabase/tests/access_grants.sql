-- Tests for 20261221000001_access_grants (grants ledger, current_access,
-- cached plan_level / access_until on profiles, legacy backfill).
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
\ir ../migrations/20261220000001_billing_events_and_alerts.sql
\ir ../migrations/20261220000002_paid_access_from_tier.sql
\ir ../migrations/20261220000003_referrals_read_only.sql
\ir ../migrations/20261220000004_class_content_by_plan.sql
\ir ../migrations/20261220000005_question_answers_signed_in.sql
\ir ../migrations/20261220000006_exam_attempts.sql

-- Backfill fixtures (profiles as they exist before the grants ledger).
-- tier_1 / tier_2 cannot exist after 20261220000002 (CHECK constraint).
INSERT INTO auth.users (id, email) VALUES
  ('cccccccc-0000-0000-0000-000000000001', 'std-sub@ex.fr'),
  ('cccccccc-0000-0000-0000-000000000002', 'prem-sub@ex.fr'),
  ('cccccccc-0000-0000-0000-000000000003', 'lifetime@ex.fr'),
  ('cccccccc-0000-0000-0000-000000000004', 'std-unsub@ex.fr'),
  ('cccccccc-0000-0000-0000-000000000005', 'free@ex.fr'),
  ('cccccccc-0000-0000-0000-000000000006', 'prem-unsub@ex.fr');
UPDATE public.profiles SET subscription_tier = 'standard', is_subscribed = true  WHERE id = 'cccccccc-0000-0000-0000-000000000001';
UPDATE public.profiles SET subscription_tier = 'premium',  is_subscribed = true  WHERE id = 'cccccccc-0000-0000-0000-000000000002';
UPDATE public.profiles SET subscription_tier = 'lifetime', is_subscribed = false WHERE id = 'cccccccc-0000-0000-0000-000000000003';
UPDATE public.profiles SET subscription_tier = 'standard', is_subscribed = false WHERE id = 'cccccccc-0000-0000-0000-000000000004';
-- Deliberate per the ledger spec: premium with is_subscribed = false gets no
-- grant. This differs from the c1 tier-only rule (20261220000002), where this
-- profile had paid access.
UPDATE public.profiles SET subscription_tier = 'premium',  is_subscribed = false WHERE id = 'cccccccc-0000-0000-0000-000000000006';

\ir ../migrations/20261221000001_access_grants.sql
SELECT 'INFO  grants after first run: ' || count(*) FROM public.access_grants;
-- Re-runnable: a second application changes nothing.
\ir ../migrations/20261221000001_access_grants.sql
SELECT 'INFO  grants after second run: ' || count(*) FROM public.access_grants;

-- Returns the SQLSTATE a statement raises ('' when it succeeds).
CREATE FUNCTION pg_temp.sqlstate_of(stmt text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RETURN '';
EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE;
END $$;

-- Users for the ledger cases (profiles created by handle_new_user).
INSERT INTO auth.users (id, email)
SELECT ('bbbbbbbb-0000-0000-0000-0000000000' || lpad(n::text, 2, '0'))::uuid, 'g' || n || '@ex.fr'
FROM generate_series(1, 26) n;

-- Content fixtures for the c1 guarantees (class 10 is paid-only).
INSERT INTO public.classes (id, class_number, title, content) VALUES
  ('dddddddd-0000-0000-0000-000000000010', 10, 'Paid class', 'paid lesson text');
INSERT INTO public.class_questions (class_id, question_id) VALUES ('dddddddd-0000-0000-0000-000000000010', 100);
INSERT INTO public.questions (id, question_text, correct_answer, explanation, language, is_free_pool) VALUES
  (100, 'Paid question', 'c', 'reason', 'fr', false);

-- Compares has_paid_access() (as each user) with current_access level <> 'free'.
CREATE FUNCTION pg_temp.paid_access_mismatches() RETURNS text LANGUAGE plpgsql AS $$
DECLARE r record; v_fast boolean; v_slow boolean; n int := 0; bad text := '';
BEGIN
  FOR r IN SELECT id FROM public.profiles ORDER BY id LOOP
    PERFORM set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', r.id)::text, true);
    v_fast := public.has_paid_access();
    PERFORM set_config('request.jwt.claims', '', true);
    SELECT c.level <> 'free' INTO v_slow FROM public.current_access(r.id) c;
    n := n + 1;
    IF v_fast IS DISTINCT FROM v_slow THEN bad := bad || r.id::text || ' '; END IF;
  END LOOP;
  RETURN 'users=' || n || ' mismatches=' || CASE WHEN bad = '' THEN 'none' ELSE bad END;
END $$;

\set U01 '''bbbbbbbb-0000-0000-0000-000000000001'''
\set U02 '''bbbbbbbb-0000-0000-0000-000000000002'''
\set U07 '''bbbbbbbb-0000-0000-0000-000000000007'''
\set U08 '''bbbbbbbb-0000-0000-0000-000000000008'''
\set U09 '''bbbbbbbb-0000-0000-0000-000000000009'''
\set U10 '''bbbbbbbb-0000-0000-0000-000000000010'''
\set U18 '''bbbbbbbb-0000-0000-0000-000000000018'''
\set U13 '''bbbbbbbb-0000-0000-0000-000000000013'''
\set U21 '''bbbbbbbb-0000-0000-0000-000000000021'''
\set U25 '''bbbbbbbb-0000-0000-0000-000000000025'''
\set C01 '''cccccccc-0000-0000-0000-000000000001'''
\set C03 '''cccccccc-0000-0000-0000-000000000003'''
\set C04 '''cccccccc-0000-0000-0000-000000000004'''

BEGIN;
-- Fixture grants, relative to the transaction's now() (constant inside it).
INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, revoked_at, stripe_ref) VALUES
  -- G2
  ('bbbbbbbb-0000-0000-0000-000000000002', 'essentiel', 'pass_exam', now(), now() + interval '10 days', NULL, 'g2'),
  -- G3 stacked
  ('bbbbbbbb-0000-0000-0000-000000000003', 'essentiel', 'pass_exam', now(), now() + interval '10 days', NULL, 'g3a'),
  ('bbbbbbbb-0000-0000-0000-000000000003', 'essentiel', 'extension', now() + interval '10 days', now() + interval '40 days', NULL, 'g3b'),
  -- G3 gap
  ('bbbbbbbb-0000-0000-0000-000000000004', 'essentiel', 'pass_exam', now(), now() + interval '10 days', NULL, 'g3c'),
  ('bbbbbbbb-0000-0000-0000-000000000004', 'essentiel', 'extension', now() + interval '12 days', now() + interval '40 days', NULL, 'g3d'),
  -- G4
  ('bbbbbbbb-0000-0000-0000-000000000005', 'essentiel', 'pass_3m', now(), now() + interval '90 days', NULL, 'g4a'),
  ('bbbbbbbb-0000-0000-0000-000000000005', 'complet', 'monthly', now(), now() + interval '30 days', NULL, 'g4b'),
  -- G5
  ('bbbbbbbb-0000-0000-0000-000000000006', 'complet', 'lifetime', now() - interval '1 day', NULL, NULL, 'g5a'),
  ('bbbbbbbb-0000-0000-0000-000000000006', 'essentiel', 'monthly', now(), now() + interval '30 days', NULL, 'g5b'),
  -- G6
  ('bbbbbbbb-0000-0000-0000-000000000007', 'essentiel', 'monthly', now() - interval '60 days', now() - interval '30 days', NULL, 'g6a'),
  ('bbbbbbbb-0000-0000-0000-000000000007', 'complet', 'pass_exam', now() - interval '20 days', now() - interval '1 day', NULL, 'g6b'),
  -- G7 revoked alone
  ('bbbbbbbb-0000-0000-0000-000000000008', 'essentiel', 'monthly', now(), now() + interval '10 days', now(), 'g7a'),
  -- G7 revoked link in a chain
  ('bbbbbbbb-0000-0000-0000-000000000009', 'essentiel', 'monthly', now(), now() + interval '10 days', NULL, 'g7b'),
  ('bbbbbbbb-0000-0000-0000-000000000009', 'essentiel', 'extension', now() + interval '10 days', now() + interval '20 days', now(), 'g7c'),
  ('bbbbbbbb-0000-0000-0000-000000000009', 'essentiel', 'extension', now() + interval '20 days', now() + interval '40 days', NULL, 'g7d'),
  -- chain starting in the past, future grant not yet started alone
  ('bbbbbbbb-0000-0000-0000-000000000014', 'complet', 'pass_exam', now() + interval '5 days', now() + interval '30 days', NULL, 'g14'),
  -- overlapping grants: now..+10, +5..+20, +15..+30 -> +30
  ('bbbbbbbb-0000-0000-0000-000000000015', 'essentiel', 'monthly', now(), now() + interval '10 days', NULL, 'e15a'),
  ('bbbbbbbb-0000-0000-0000-000000000015', 'essentiel', 'extension', now() + interval '5 days', now() + interval '20 days', NULL, 'e15b'),
  ('bbbbbbbb-0000-0000-0000-000000000015', 'essentiel', 'extension', now() + interval '15 days', now() + interval '30 days', NULL, 'e15c'),
  -- open-ended future grant starting exactly at the running end -> NULL
  ('bbbbbbbb-0000-0000-0000-000000000016', 'complet', 'monthly', now(), now() + interval '10 days', NULL, 'e16a'),
  ('bbbbbbbb-0000-0000-0000-000000000016', 'complet', 'lifetime', now() + interval '10 days', NULL, NULL, 'e16b'),
  -- same after a 1-day gap -> +10
  ('bbbbbbbb-0000-0000-0000-000000000017', 'complet', 'monthly', now(), now() + interval '10 days', NULL, 'e17a'),
  ('bbbbbbbb-0000-0000-0000-000000000017', 'complet', 'lifetime', now() + interval '11 days', NULL, NULL, 'e17b'),
  -- grant ending exactly at now() plus one starting now -> +10
  ('bbbbbbbb-0000-0000-0000-000000000018', 'essentiel', 'monthly', now() - interval '30 days', now(), NULL, 'e18a'),
  ('bbbbbbbb-0000-0000-0000-000000000018', 'essentiel', 'monthly', now(), now() + interval '10 days', NULL, 'e18b'),
  -- revoked link bridged by an overlapping non-revoked grant -> +25
  ('bbbbbbbb-0000-0000-0000-000000000019', 'essentiel', 'monthly', now(), now() + interval '10 days', NULL, 'e19a'),
  ('bbbbbbbb-0000-0000-0000-000000000019', 'essentiel', 'extension', now() + interval '10 days', now() + interval '20 days', now(), 'e19b'),
  ('bbbbbbbb-0000-0000-0000-000000000019', 'essentiel', 'extension', now() + interval '5 days', now() + interval '25 days', NULL, 'e19c'),
  -- cascade fixture
  ('bbbbbbbb-0000-0000-0000-000000000020', 'complet', 'monthly', now(), now() + interval '30 days', NULL, 'e20'),
  -- source fixtures (S*)
  ('bbbbbbbb-0000-0000-0000-000000000021', 'essentiel', 'monthly', now(), now() + interval '30 days', NULL, 's21'),
  ('bbbbbbbb-0000-0000-0000-000000000022', 'essentiel', 'pass_3m', now(), now() + interval '90 days', NULL, 's22'),
  ('bbbbbbbb-0000-0000-0000-000000000023', 'complet', 'extension', now(), now() + interval '30 days', NULL, 's23'),
  ('bbbbbbbb-0000-0000-0000-000000000024', 'complet', 'lifetime', now(), NULL, NULL, 's24'),
  ('bbbbbbbb-0000-0000-0000-000000000025', 'complet', 'pass_exam', now(), now() + interval '60 days', NULL, 's25a'),
  ('bbbbbbbb-0000-0000-0000-000000000025', 'complet', 'monthly', now(), now() + interval '30 days', NULL, 's25b'),
  ('bbbbbbbb-0000-0000-0000-000000000026', 'complet', 'pass_exam', now(), now() + interval '20 days', NULL, 's26a'),
  ('bbbbbbbb-0000-0000-0000-000000000026', 'essentiel', 'monthly', now(), now() + interval '30 days', NULL, 's26b');

-- Chain edge cases
SELECT pg_temp.expect_value('chain: overlapping grants -> +30d', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '30 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000015')$q$, 'essentiel|true');
SELECT pg_temp.expect_value('chain: open-ended grant at the running end -> NULL', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000016')$q$, 'complet|NULL');
SELECT pg_temp.expect_value('chain: open-ended grant after a 1-day gap -> +10d', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '10 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000017')$q$, 'complet|true');
SELECT pg_temp.expect_value('chain: grant ending exactly now + one starting now -> +10d', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '10 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000018')$q$, 'essentiel|true');
SELECT pg_temp.expect_value('chain: revoked link bridged by overlapping grant -> +25d', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '25 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000019')$q$, 'essentiel|true');

-- Sanity CHECKs
SELECT pg_temp.expect('inverted grant (ends before it starts) rejected', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'complet', 'monthly', now(), now() - interval '1 day')$q$, true);
SELECT pg_temp.expect('zero-length grant (ends = starts) rejected', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'complet', 'monthly', now(), now())$q$, true);
SELECT pg_temp.expect('negative amount rejected', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, amount_cents) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'complet', 'monthly', now(), now() + interval '1 day', -1)$q$, true);

-- c1 guarantees re-checked with the ledger
-- active grant (U02, essentiel)
SELECT pg_temp.expect_value('c1: active grant reads class 10 content', 'authenticated', :U02,
  $q$SELECT public.get_class_content('dddddddd-0000-0000-0000-000000000010')$q$, 'paid lesson text');
SELECT pg_temp.expect_value('c1: active grant sees class 10 class_questions', 'authenticated', :U02,
  $q$SELECT count(*)::text FROM public.class_questions WHERE class_id = 'dddddddd-0000-0000-0000-000000000010'$q$, '1');
SELECT pg_temp.expect_value('c1: active grant reads a paid answer', 'authenticated', :U02,
  'SELECT correct_answer FROM public.questions WHERE id = 100', 'c');
SELECT pg_temp.expect('c1: active grant starts two exams', 'authenticated', :U02,
  'SELECT public.start_exam(), public.start_exam()', false);
SELECT pg_temp.expect_value('c1: active grant can still start an exam', 'authenticated', :U02,
  'SELECT public.can_start_exam()::text', 'true');
-- only expired grants (U07) / only a revoked grant (U08)
SELECT pg_temp.expect_value('c1: expired-only gets no class 10 content', 'authenticated', :U07,
  $q$SELECT public.get_class_content('dddddddd-0000-0000-0000-000000000010')$q$, NULL);
SELECT pg_temp.expect_value('c1: revoked-only gets no class 10 content', 'authenticated', :U08,
  $q$SELECT public.get_class_content('dddddddd-0000-0000-0000-000000000010')$q$, NULL);
SELECT pg_temp.expect_value('c1: expired-only sees no class 10 class_questions', 'authenticated', :U07,
  $q$SELECT count(*)::text FROM public.class_questions WHERE class_id = 'dddddddd-0000-0000-0000-000000000010'$q$, '0');
SELECT pg_temp.expect('c1: expired-only first exam of the day', 'authenticated', :U07, 'SELECT public.start_exam()', false);
SELECT pg_temp.expect_value('c1: expired-only second exam -> daily_exam_limit', 'authenticated', :U07,
  'SELECT public.start_exam()::text', 'ERROR: daily_exam_limit');
SELECT pg_temp.expect('c1: revoked-only first exam of the day', 'authenticated', :U08, 'SELECT public.start_exam()', false);
SELECT pg_temp.expect_value('c1: revoked-only second exam -> daily_exam_limit', 'authenticated', :U08,
  'SELECT public.start_exam()::text', 'ERROR: daily_exam_limit');

-- S: source column (level, access_until, source)
SELECT pg_temp.expect_value('S current_access returns level, access_until, source in that order', 'postgres', NULL,
  $q$SELECT pg_get_function_result('public.current_access(uuid)'::regprocedure)$q$,
  'TABLE(level text, access_until timestamp with time zone, source text)');
SELECT pg_temp.expect_value('S get_my_access returns level, access_until, source in that order', 'postgres', NULL,
  $q$SELECT pg_get_function_result('public.get_my_access()'::regprocedure)$q$,
  'TABLE(level text, access_until timestamp with time zone, source text)');
SELECT pg_temp.expect_value('S monthly only -> subscription', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '30 days')::text || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000021')$q$, 'essentiel|true|subscription');
SELECT pg_temp.expect_value('S monthly only via get_my_access -> subscription', 'authenticated', :U21,
  $q$SELECT level || '|' || coalesce(source, 'NULL') FROM public.get_my_access()$q$, 'essentiel|subscription');
SELECT pg_temp.expect_value('S legacy +35d grant -> subscription', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until IS NOT NULL)::text || '|' || coalesce(source, 'NULL') FROM public.current_access('cccccccc-0000-0000-0000-000000000001')$q$, 'essentiel|true|subscription');
SELECT pg_temp.expect_value('S pass_3m only -> pass', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000022')$q$, 'essentiel|pass');
SELECT pg_temp.expect_value('S extension only -> pass', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000023')$q$, 'complet|pass');
SELECT pg_temp.expect_value('S lifetime (no end) -> lifetime', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000024')$q$, 'complet|NULL|lifetime');
SELECT pg_temp.expect_value('S backfilled legacy lifetime (no end) -> lifetime', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') || '|' || coalesce(source, 'NULL') FROM public.current_access('cccccccc-0000-0000-0000-000000000003')$q$, 'complet|NULL|lifetime');
SELECT pg_temp.expect_value('S monthly + open-ended grant later in the chain -> lifetime', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000016')$q$, 'complet|NULL|lifetime');
SELECT pg_temp.expect_value('S active monthly + active pass of the same level -> subscription', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '60 days')::text || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000025')$q$, 'complet|true|subscription');
SELECT pg_temp.expect_value('S monthly + pass via get_my_access -> subscription', 'authenticated', :U25,
  $q$SELECT level || '|' || coalesce(source, 'NULL') FROM public.get_my_access()$q$, 'complet|subscription');
SELECT pg_temp.expect_value('S complet pass + essentiel monthly -> complet, pass (source follows the effective level)', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '20 days')::text || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000026')$q$, 'complet|true|pass');
SELECT pg_temp.expect_value('S no grants -> source NULL (current_access)', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(source, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000001')$q$, 'free|NULL');
SELECT pg_temp.expect_value('S no grants -> source NULL (get_my_access as that user)', 'authenticated', :U01,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') || '|' || coalesce(source, 'NULL') FROM public.get_my_access()$q$, 'free|NULL|NULL');
SELECT pg_temp.expect_value('S expired-only -> source NULL (get_my_access as that user)', 'authenticated', :U07,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') || '|' || coalesce(source, 'NULL') FROM public.get_my_access()$q$, 'free|NULL|NULL');
SELECT pg_temp.expect_value('S revoked-only -> source NULL (get_my_access as that user)', 'authenticated', :U08,
  $q$SELECT level || '|' || coalesce(source, 'NULL') FROM public.get_my_access()$q$, 'free|NULL');
SELECT pg_temp.expect_value('S cache still follows the ledger (refresh_access_cache reads by name)', 'postgres', NULL,
  $q$SELECT plan_level || '|' || (access_until = now() + interval '20 days')::text FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000026'$q$, 'complet|true');
SELECT pg_temp.expect_value('S get_my_access executable by authenticated only (grants re-applied)', 'postgres', NULL,
  $q$SELECT has_function_privilege('authenticated', 'public.get_my_access()', 'EXECUTE')::text
          || '|' || has_function_privilege('anon', 'public.get_my_access()', 'EXECUTE')::text
          || '|' || (SELECT count(*) FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid = 'public.get_my_access()'::regprocedure)) a WHERE a.grantee = 0)::text$q$,
  'true|false|0');
SELECT pg_temp.expect_value('S current_access executable by service_role only (grants re-applied)', 'postgres', NULL,
  $q$SELECT has_function_privilege('service_role', 'public.current_access(uuid)', 'EXECUTE')::text
          || '|' || has_function_privilege('authenticated', 'public.current_access(uuid)', 'EXECUTE')::text
          || '|' || has_function_privilege('anon', 'public.current_access(uuid)', 'EXECUTE')::text
          || '|' || (SELECT count(*) FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid = 'public.current_access(uuid)'::regprocedure)) a WHERE a.grantee = 0)::text$q$,
  'true|false|false|0');

-- G1
SELECT pg_temp.expect_value('G1 no grants -> free', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000001')$q$, 'free|NULL');
SELECT pg_temp.expect_value('G1 has_paid_access() as user without grants', 'authenticated', :U01, 'SELECT public.has_paid_access()::text', 'false');
-- G2
SELECT pg_temp.expect_value('G2 essentiel now..+10d', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '10 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000002')$q$, 'essentiel|true');
SELECT pg_temp.expect_value('G2 has_paid_access() as essentiel user', 'authenticated', :U02, 'SELECT public.has_paid_access()::text', 'true');
-- G3
SELECT pg_temp.expect_value('G3 stacked grants extend to +40d', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '40 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000003')$q$, 'essentiel|true');
SELECT pg_temp.expect_value('G3 gap breaks the chain (stays +10d)', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '10 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000004')$q$, 'essentiel|true');
-- G4
SELECT pg_temp.expect_value('G4 complet wins over longer essentiel', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '30 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000005')$q$, 'complet|true');
-- G5
SELECT pg_temp.expect_value('G5 lifetime + monthly -> complet, no end', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000006')$q$, 'complet|NULL');
-- G6
SELECT pg_temp.expect_value('G6 only expired grants -> free', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000007')$q$, 'free|NULL');
SELECT pg_temp.expect_value('G6 get_my_access as user with only expired grants -> free', 'authenticated', :U07,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.get_my_access()$q$, 'free|NULL');
-- G7
SELECT pg_temp.expect_value('G7 revoked grant alone -> free', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000008')$q$, 'free|NULL');
SELECT pg_temp.expect_value('G7 get_my_access as user with only a revoked grant -> free', 'authenticated', :U08,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.get_my_access()$q$, 'free|NULL');
SELECT pg_temp.expect_value('G7 revoked link breaks the chain (stays +10d)', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = now() + interval '10 days')::text FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000009')$q$, 'essentiel|true');
SELECT pg_temp.expect_value('G7 get_my_access as user with a broken chain', 'authenticated', :U09,
  $q$SELECT level || '|' || (access_until = now() + interval '10 days')::text FROM public.get_my_access()$q$, 'essentiel|true');
SELECT pg_temp.expect_value('future-only grant is not active yet -> free', 'postgres', NULL,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000014')$q$, 'free|NULL');

-- G8: RLS and grants on access_grants
SELECT pg_temp.expect_value('G8 user sees only own grants', 'authenticated', :U02,
  'SELECT string_agg(stripe_ref, $$,$$) FROM public.access_grants', 'g2');
SELECT pg_temp.expect('G8 user inserts a grant', 'authenticated', :U01,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'complet', 'lifetime', now())$q$, true);
SELECT pg_temp.expect('G8 user updates own grant', 'authenticated', :U02,
  $q$UPDATE public.access_grants SET ends_at = NULL$q$, true);
SELECT pg_temp.expect('G8 user deletes own grant', 'authenticated', :U02,
  'DELETE FROM public.access_grants', true);
SELECT pg_temp.expect('G8 anon reads access_grants', 'anon', NULL, 'SELECT * FROM public.access_grants', true);
SELECT pg_temp.expect_value('G8 grants unchanged after rejected writes', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.access_grants WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000002' AND ends_at IS NOT NULL$q$, '1');

-- G9: cache columns locked for API roles
SELECT pg_temp.expect('G9 authenticated sets plan_level', 'authenticated', :U01,
  $q$UPDATE public.profiles SET plan_level = 'complet' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001'$q$, true);
SELECT pg_temp.expect('G9 authenticated sets access_until', 'authenticated', :U01,
  $q$UPDATE public.profiles SET access_until = now() + interval '1 year' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001'$q$, true);
SELECT pg_temp.expect('G9 trigger alone rejects plan_level change (owner + JWT)', 'owner', :U01,
  $q$UPDATE public.profiles SET plan_level = 'complet' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001'$q$, true);
SELECT pg_temp.expect('G9 trigger alone rejects access_until change (owner + JWT)', 'owner', :U01,
  $q$UPDATE public.profiles SET access_until = now() + interval '1 year' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001'$q$, true);
SELECT pg_temp.expect('G9 user still updates a non-billing column', 'authenticated', :U01,
  $q$UPDATE public.profiles SET display_name = 'me' WHERE id = 'bbbbbbbb-0000-0000-0000-000000000001'$q$, false);
DELETE FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000013';
SELECT pg_temp.expect('G9 authenticated inserts profile with plan_level complet', 'authenticated', :U13,
  $q$INSERT INTO public.profiles (id, plan_level) VALUES ('bbbbbbbb-0000-0000-0000-000000000013', 'complet')$q$, true);
SELECT pg_temp.expect('G9 owner + JWT inserts profile with plan_level complet', 'owner', :U13,
  $q$INSERT INTO public.profiles (id, plan_level) VALUES ('bbbbbbbb-0000-0000-0000-000000000013', 'complet')$q$, true);
SELECT pg_temp.expect('G9 owner + JWT inserts profile with access_until', 'owner', :U13,
  $q$INSERT INTO public.profiles (id, access_until) VALUES ('bbbbbbbb-0000-0000-0000-000000000013', now())$q$, true);
SELECT pg_temp.expect('G9 owner + JWT inserts profile with defaults', 'owner', :U13,
  $q$INSERT INTO public.profiles (id) VALUES ('bbbbbbbb-0000-0000-0000-000000000013')$q$, false);

-- G10: cache follows the ledger (service-role writes)
SELECT pg_temp.expect_value('G10 cache starts free', 'postgres', NULL,
  $q$SELECT plan_level || '|' || coalesce(access_until::text, 'NULL') FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000010'$q$, 'free|NULL');
SELECT pg_temp.expect('G10 service_role inserts a grant', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, amount_cents, stripe_ref)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000010', 'complet', 'monthly', now(), now() + interval '30 days', 1099, 'g10')$q$, false);
SELECT pg_temp.expect_value('G10 cache set after insert', 'postgres', NULL,
  $q$SELECT plan_level || '|' || (access_until = now() + interval '30 days')::text FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000010'$q$, 'complet|true');
SELECT pg_temp.expect_value('get_my_access returns own access', 'authenticated', :U10,
  $q$SELECT level || '|' || (access_until = now() + interval '30 days')::text FROM public.get_my_access()$q$, 'complet|true');
SELECT pg_temp.expect('G10 service_role revokes the grant', 'service_role', NULL,
  $q$UPDATE public.access_grants SET revoked_at = now() WHERE stripe_ref = 'g10'$q$, false);
SELECT pg_temp.expect_value('G10 cache back to free after revoke', 'postgres', NULL,
  $q$SELECT plan_level || '|' || coalesce(access_until::text, 'NULL') FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000010'$q$, 'free|NULL');
SELECT pg_temp.expect('G10 service_role un-revokes the grant', 'service_role', NULL,
  $q$UPDATE public.access_grants SET revoked_at = NULL WHERE stripe_ref = 'g10'$q$, false);
SELECT pg_temp.expect_value('G10 cache complet again', 'postgres', NULL,
  $q$SELECT plan_level FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000010'$q$, 'complet');
SELECT pg_temp.expect('G10 service_role deletes the grant', 'service_role', NULL,
  $q$DELETE FROM public.access_grants WHERE stripe_ref = 'g10'$q$, false);
SELECT pg_temp.expect_value('G10 cache back to free after delete', 'postgres', NULL,
  $q$SELECT plan_level || '|' || coalesce(access_until::text, 'NULL') FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000010'$q$, 'free|NULL');
SELECT pg_temp.expect('G10 service_role grants to user 11', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, stripe_ref)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000011', 'essentiel', 'pass_3m', now(), now() + interval '90 days', 'g11')$q$, false);
SELECT pg_temp.expect('G10 service_role moves the grant to user 12', 'service_role', NULL,
  $q$UPDATE public.access_grants SET user_id = 'bbbbbbbb-0000-0000-0000-000000000012' WHERE stripe_ref = 'g11'$q$, false);
SELECT pg_temp.expect_value('G10 move refreshes old and new owner', 'postgres', NULL,
  $q$SELECT string_agg(plan_level, ',' ORDER BY id) FROM public.profiles
     WHERE id IN ('bbbbbbbb-0000-0000-0000-000000000011', 'bbbbbbbb-0000-0000-0000-000000000012')$q$, 'free,essentiel');
SELECT pg_temp.expect_value('cache from a postgres (no JWT) insert too', 'postgres', NULL,
  $q$SELECT plan_level || '|' || (access_until = now() + interval '10 days')::text FROM public.profiles WHERE id = 'bbbbbbbb-0000-0000-0000-000000000002'$q$, 'essentiel|true');

-- G11
SELECT pg_temp.expect_value('G11 duplicate stripe_ref -> unique_violation', 'postgres', NULL,
  $q$SELECT pg_temp.sqlstate_of($s$INSERT INTO public.access_grants (user_id, level, source, starts_at, stripe_ref)
     VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'essentiel', 'monthly', now(), 'g2')$s$)$q$, '23505');
SELECT pg_temp.expect('unknown level rejected', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'gold', 'monthly', now())$q$, true);
SELECT pg_temp.expect('unknown source rejected', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at) VALUES ('bbbbbbbb-0000-0000-0000-000000000001', 'complet', 'gift', now())$q$, true);

-- G12: backfill
SELECT pg_temp.expect_value('G12 grants after two migration runs', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.access_grants WHERE source = 'legacy'$q$, '3');
SELECT pg_temp.expect_value('G12 standard + subscribed -> essentiel 35d legacy', 'postgres', NULL,
  $q$SELECT level || '|' || source || '|' || stripe_ref || '|' || (ends_at = starts_at + interval '35 days')::text
          || '|' || (abs(extract(epoch FROM starts_at - now())) < 600)::text
     FROM public.access_grants WHERE user_id = 'cccccccc-0000-0000-0000-000000000001'$q$,
  'essentiel|legacy|legacy-sub-cccccccc-0000-0000-0000-000000000001|true|true');
SELECT pg_temp.expect_value('G12 premium + subscribed -> complet 35d legacy', 'postgres', NULL,
  $q$SELECT level || '|' || source || '|' || stripe_ref || '|' || (ends_at = starts_at + interval '35 days')::text
     FROM public.access_grants WHERE user_id = 'cccccccc-0000-0000-0000-000000000002'$q$,
  'complet|legacy|legacy-sub-cccccccc-0000-0000-0000-000000000002|true');
SELECT pg_temp.expect_value('G12 lifetime -> complet, no end', 'postgres', NULL,
  $q$SELECT level || '|' || source || '|' || stripe_ref || '|' || coalesce(ends_at::text, 'NULL')
     FROM public.access_grants WHERE user_id = 'cccccccc-0000-0000-0000-000000000003'$q$,
  'complet|legacy|legacy-lifetime-cccccccc-0000-0000-0000-000000000003|NULL');
SELECT pg_temp.expect_value('G12 standard + not subscribed -> no grant', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.access_grants WHERE user_id IN ('cccccccc-0000-0000-0000-000000000004', 'cccccccc-0000-0000-0000-000000000005')$q$, '0');
SELECT pg_temp.expect_value('G12 cache for backfilled users', 'postgres', NULL,
  $q$SELECT string_agg(p.plan_level || ':' || CASE WHEN p.access_until IS NULL THEN 'NULL'
                                                  WHEN p.access_until = g.ends_at THEN 'end' ELSE 'WRONG' END, ',' ORDER BY p.id)
     FROM public.profiles p
     LEFT JOIN public.access_grants g ON g.user_id = p.id
     WHERE p.id::text LIKE 'cccccccc-%'$q$,
  'essentiel:end,complet:end,complet:NULL,free:NULL,free:NULL,free:NULL');
SELECT pg_temp.expect_value('G12 premium + not subscribed -> no grant, free (differs from c1 tier rule)', 'postgres', NULL,
  $q$SELECT (SELECT count(*) FROM public.access_grants WHERE user_id = 'cccccccc-0000-0000-0000-000000000006')::text
          || '|' || (SELECT level FROM public.current_access('cccccccc-0000-0000-0000-000000000006'))
          || '|' || (SELECT plan_level FROM public.profiles WHERE id = 'cccccccc-0000-0000-0000-000000000006')$q$, '0|free|free');
SELECT pg_temp.expect_value('G12 backfilled lifetime keeps paid access', 'authenticated', :C03, 'SELECT public.has_paid_access()::text', 'true');
SELECT pg_temp.expect_value('G12 backfilled standard keeps paid access', 'authenticated', :C01, 'SELECT public.has_paid_access()::text', 'true');
SELECT pg_temp.expect_value('G12 unsubscribed standard has no paid access', 'authenticated', :C04, 'SELECT public.has_paid_access()::text', 'false');

-- has_paid_access() (fast EXISTS) agrees with current_access for every fixture user
SELECT pg_temp.expect_value('has_paid_access = (current_access level <> free) for all users', 'postgres', NULL,
  'SELECT pg_temp.paid_access_mismatches()', 'users=32 mismatches=none');

-- Cascade: deleting the auth user removes the grants
SELECT pg_temp.expect('cascade: delete auth user with grants', 'postgres', NULL,
  $q$DELETE FROM auth.users WHERE id = 'bbbbbbbb-0000-0000-0000-000000000020'$q$, false);
SELECT pg_temp.expect_value('cascade: grants gone', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.access_grants WHERE user_id = 'bbbbbbbb-0000-0000-0000-000000000020'$q$, '0');

-- Function privileges
SELECT pg_temp.expect_value('current_access not executable by authenticated', 'authenticated', :U02,
  $q$SELECT level FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000002')$q$, 'ERROR: permission denied for function current_access');
SELECT pg_temp.expect_value('current_access not executable by anon', 'anon', NULL,
  $q$SELECT level FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000002')$q$, 'ERROR: permission denied for function current_access');
SELECT pg_temp.expect_value('refresh_access_cache not executable by authenticated', 'authenticated', :U02,
  $q$SELECT public.refresh_access_cache('bbbbbbbb-0000-0000-0000-000000000002')::text$q$, 'ERROR: permission denied for function refresh_access_cache');
SELECT pg_temp.expect_value('refresh_access_cache not executable by anon', 'anon', NULL,
  $q$SELECT public.refresh_access_cache('bbbbbbbb-0000-0000-0000-000000000002')::text$q$, 'ERROR: permission denied for function refresh_access_cache');
SELECT pg_temp.expect_value('get_my_access not executable by anon', 'anon', NULL,
  'SELECT level FROM public.get_my_access()', 'ERROR: permission denied for function get_my_access');
SELECT pg_temp.expect('service_role can call current_access', 'service_role', NULL,
  $q$SELECT * FROM public.current_access('bbbbbbbb-0000-0000-0000-000000000002')$q$, false);
SELECT pg_temp.expect_value('has_paid_access still executable by authenticated', 'authenticated', :U01,
  'SELECT public.has_paid_access()::text', 'false');
SELECT pg_temp.expect_value('has_paid_access still takes no arguments', 'postgres', NULL,
  $q$SELECT string_agg(pg_get_function_identity_arguments(oid), ';') FROM pg_proc WHERE proname = 'has_paid_access'$q$, '');
SELECT pg_temp.expect_value('get_my_access as user without grants -> free', 'authenticated', :U01,
  $q$SELECT level || '|' || coalesce(access_until::text, 'NULL') FROM public.get_my_access()$q$, 'free|NULL');
COMMIT;

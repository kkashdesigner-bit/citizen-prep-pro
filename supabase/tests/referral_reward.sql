-- Tests for 20261221000003_referral_reward (archived referrals table, new
-- server-written referrals table, claim_referral(), 'referral' grant source).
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
\ir ../migrations/20261221000001_access_grants.sql
\ir ../migrations/20261221000002_stripe_events_lease.sql

-- Users. The referral code of a user is the first 8 hex digits of their id.
--   A, E      referrers (codes A1A1A1A1, E5E5E5E5)
--   B, D, G   new users who claim a code
--   C         account created 31 days ago
--   F1, F2    two users sharing the prefix F6F6F6F6
--   O         outsider (no referral)
--   Z         holds a referral grant only
INSERT INTO auth.users (id, email, created_at) VALUES
  ('a1a1a1a1-0000-4000-8000-000000000001', 'a@ex.fr', now() - interval '90 days'),
  ('b2b2b2b2-0000-4000-8000-000000000002', 'b@ex.fr', now() - interval '1 day'),
  ('c3c3c3c3-0000-4000-8000-000000000003', 'c@ex.fr', now() - interval '31 days'),
  ('d4d4d4d4-0000-4000-8000-000000000004', 'd@ex.fr', now()),
  ('e5e5e5e5-0000-4000-8000-000000000005', 'e@ex.fr', now() - interval '10 days'),
  ('f6f6f6f6-0000-4000-8000-000000000001', 'f1@ex.fr', now()),
  ('f6f6f6f6-0000-4000-8000-000000000002', 'f2@ex.fr', now()),
  ('07070707-0000-4000-8000-000000000007', 'g@ex.fr', now()),
  ('0f0f0f0f-0000-4000-8000-00000000000f', 'o@ex.fr', now()),
  ('09090909-0000-4000-8000-000000000009', 'z@ex.fr', now());

-- A row in the old table, written before this migration.
INSERT INTO public.referrals (referrer_user_id, referral_code, status)
VALUES ('a1a1a1a1-0000-4000-8000-000000000001', 'OLDCODE1', 'converted');

\ir ../migrations/20261221000003_referral_reward.sql
-- Re-runnable: a second application changes nothing.
\ir ../migrations/20261221000003_referral_reward.sql

\set A '''a1a1a1a1-0000-4000-8000-000000000001'''
\set B '''b2b2b2b2-0000-4000-8000-000000000002'''
\set C '''c3c3c3c3-0000-4000-8000-000000000003'''
\set D '''d4d4d4d4-0000-4000-8000-000000000004'''
\set E '''e5e5e5e5-0000-4000-8000-000000000005'''
\set G '''07070707-0000-4000-8000-000000000007'''
\set O '''0f0f0f0f-0000-4000-8000-00000000000f'''
\set Z '''09090909-0000-4000-8000-000000000009'''

-- Archived table
SELECT pg_temp.expect_value('archive: old rows kept (after two runs)', 'postgres', NULL,
  $q$SELECT count(*)::text || '|' || string_agg(referral_code || ':' || status, ',') FROM public.referrals_archive_2026$q$, '1|OLDCODE1:converted');
SELECT pg_temp.expect_value('archive: RLS still enabled, no policies left', 'postgres', NULL,
  $q$SELECT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.referrals_archive_2026'::regclass)::text
          || '|' || (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'referrals_archive_2026')::text$q$, 'true|0');
SELECT pg_temp.expect('archive: not readable by authenticated (its old referrer)', 'authenticated', :A,
  'SELECT * FROM public.referrals_archive_2026', true);
SELECT pg_temp.expect('archive: not readable by anon', 'anon', NULL,
  'SELECT * FROM public.referrals_archive_2026', true);
SELECT pg_temp.expect('archive: readable by service_role', 'service_role', NULL,
  'SELECT * FROM public.referrals_archive_2026', false);
SELECT pg_temp.expect_value('archive: indexes renamed with the table', 'postgres', NULL,
  $q$SELECT count(*)::text FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'referrals_archive_2026'
       AND indexname NOT LIKE 'referrals_archive_2026%'$q$, '0');

-- New table
SELECT pg_temp.expect_value('referrals: new table starts empty', 'postgres', NULL,
  'SELECT count(*)::text FROM public.referrals', '0');
SELECT pg_temp.expect_value('referrals: RLS enabled', 'postgres', NULL,
  $q$SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.referrals'::regclass$q$, 'true');
SELECT pg_temp.expect_value('referrals: authenticated reads id, status, created_at, converted_at only', 'postgres', NULL,
  $q$SELECT string_agg(column_name, ',' ORDER BY column_name) FROM information_schema.column_privileges
     WHERE table_schema = 'public' AND table_name = 'referrals' AND grantee = 'authenticated' AND privilege_type = 'SELECT'$q$,
  'converted_at,created_at,id,status');
SELECT pg_temp.expect_value('referrals: privileges (no table-wide SELECT for authenticated, anon none)', 'postgres', NULL,
  $q$SELECT has_table_privilege('authenticated', 'public.referrals', 'SELECT')::text
          || '|' || has_table_privilege('authenticated', 'public.referrals', 'INSERT, UPDATE, DELETE')::text
          || '|' || has_table_privilege('anon', 'public.referrals', 'SELECT, INSERT, UPDATE, DELETE')::text
          || '|' || has_table_privilege('service_role', 'public.referrals', 'SELECT, UPDATE')::text$q$, 'false|false|false|true');

-- claim_referral
SELECT pg_temp.expect_value('claim: new account, own code -> self', 'authenticated', :D,
  $q$SELECT public.claim_referral('D4D4D4D4')$q$, 'self');
SELECT pg_temp.expect_value('claim: account created 31 days ago -> too_old', 'authenticated', :C,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'too_old');
SELECT pg_temp.expect_value('claim: old account, own code -> too_old (checked before the code)', 'authenticated', :A,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'too_old');
SELECT pg_temp.expect_value('claim: old account, malformed code -> too_old (checked before the code)', 'authenticated', :C,
  $q$SELECT public.claim_referral('nope')$q$, 'too_old');
SELECT pg_temp.expect_value('claim: old account, unknown code -> too_old (checked before the code)', 'authenticated', :C,
  $q$SELECT public.claim_referral('99999999')$q$, 'too_old');
SELECT pg_temp.expect_value('claim: well-formed code with no user -> unknown_code', 'authenticated', :B,
  $q$SELECT public.claim_referral('99999999')$q$, 'unknown_code');
SELECT pg_temp.expect_value('claim: malformed code (letters) -> unknown_code', 'authenticated', :B,
  $q$SELECT public.claim_referral('XYZ12345')$q$, 'unknown_code');
SELECT pg_temp.expect_value('claim: malformed code (9 chars) -> unknown_code', 'authenticated', :B,
  $q$SELECT public.claim_referral('A1A1A1A1A')$q$, 'unknown_code');
SELECT pg_temp.expect_value('claim: malformed code (pattern characters) -> unknown_code', 'authenticated', :B,
  $q$SELECT public.claim_referral('A1A1A1A%')$q$, 'unknown_code');
SELECT pg_temp.expect_value('claim: NULL code -> unknown_code', 'authenticated', :B,
  'SELECT public.claim_referral(NULL)', 'unknown_code');
SELECT pg_temp.expect_value('claim: code shared by two users -> unknown_code', 'authenticated', :B,
  $q$SELECT public.claim_referral('F6F6F6F6')$q$, 'unknown_code');
SELECT pg_temp.expect_value('claim: nothing written by the rejected claims', 'postgres', NULL,
  'SELECT count(*)::text FROM public.referrals', '0');
SELECT pg_temp.expect_value('claim: lower case and spaces are normalised -> linked', 'authenticated', :B,
  $q$SELECT public.claim_referral('  a1a1a1a1 ')$q$, 'linked');
SELECT pg_temp.expect_value('claim: the row exists (referrer, referred, code, status, no reward yet)', 'postgres', NULL,
  $q$SELECT referrer_user_id::text || '|' || referral_code || '|' || status || '|' || (converted_at IS NULL)::text
          || '|' || (reward_ref IS NULL)::text
     FROM public.referrals WHERE referred_user_id = 'b2b2b2b2-0000-4000-8000-000000000002'$q$,
  'a1a1a1a1-0000-4000-8000-000000000001|A1A1A1A1|linked|true|true');
SELECT pg_temp.expect_value('claim: linked user, malformed code -> already_linked (checked first)', 'authenticated', :B,
  $q$SELECT public.claim_referral('nope')$q$, 'already_linked');
SELECT pg_temp.expect_value('claim: linked user, unknown code -> already_linked (checked first)', 'authenticated', :B,
  $q$SELECT public.claim_referral('99999999')$q$, 'already_linked');
SELECT pg_temp.expect_value('claim: linked user, own code -> already_linked (checked first)', 'authenticated', :B,
  $q$SELECT public.claim_referral('B2B2B2B2')$q$, 'already_linked');
SELECT pg_temp.expect_value('claim: second claim of the same code -> already_linked', 'authenticated', :B,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'already_linked');
SELECT pg_temp.expect_value('claim: second claim of another code -> already_linked', 'authenticated', :B,
  $q$SELECT public.claim_referral('E5E5E5E5')$q$, 'already_linked');
SELECT pg_temp.expect_value('claim: a second claim never changes the link', 'postgres', NULL,
  $q$SELECT count(*)::text || '|' || min(referrer_user_id::text) FROM public.referrals
     WHERE referred_user_id = 'b2b2b2b2-0000-4000-8000-000000000002'$q$,
  '1|a1a1a1a1-0000-4000-8000-000000000001');
SELECT pg_temp.expect_value('claim: a referrer who is a recent account can also be referred', 'authenticated', :E,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'linked');
SELECT pg_temp.expect_value('claim: D -> A linked', 'authenticated', :D,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'linked');
SELECT pg_temp.expect_value('claim: G -> E linked', 'authenticated', :G,
  $q$SELECT public.claim_referral('E5E5E5E5')$q$, 'linked');
SELECT pg_temp.expect_value('claim: authenticated without a user id -> error', 'authenticated', NULL,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'ERROR: not authenticated');
SELECT pg_temp.expect_value('claim: anon cannot execute claim_referral', 'anon', NULL,
  $q$SELECT public.claim_referral('A1A1A1A1')$q$, 'ERROR: permission denied for function claim_referral');
SELECT pg_temp.expect_value('claim: EXECUTE for authenticated only (no PUBLIC grant)', 'postgres', NULL,
  $q$SELECT has_function_privilege('authenticated', 'public.claim_referral(text)', 'EXECUTE')::text
          || '|' || has_function_privilege('anon', 'public.claim_referral(text)', 'EXECUTE')::text
          || '|' || (SELECT count(*) FROM aclexplode((SELECT proacl FROM pg_proc WHERE oid = 'public.claim_referral(text)'::regprocedure)) a WHERE a.grantee = 0)::text
          || '|' || (SELECT prosecdef::text || ':' || array_to_string(proconfig, ',') FROM pg_proc WHERE oid = 'public.claim_referral(text)'::regprocedure)$q$,
  'true|false|0|true:search_path=""');

-- Visibility: only rows where the caller is the referrer or the referred user
SELECT pg_temp.expect_value('read: referrer A sees the users they referred', 'authenticated', :A,
  $q$SELECT count(*)::text FROM public.referrals$q$, '3');
SELECT pg_temp.expect_value('read: referred B sees their own link only', 'authenticated', :B,
  $q$SELECT count(*)::text || '|' || min(status) FROM public.referrals$q$, '1|linked');
SELECT pg_temp.expect_value('read: the granted columns are readable under the policy', 'authenticated', :A,
  $q$SELECT count(id)::text || '|' || count(created_at)::text || '|' || count(*) FILTER (WHERE converted_at IS NULL)::text FROM public.referrals$q$, '3|3|3');
SELECT pg_temp.expect('read: reward_ref not readable', 'authenticated', :B, 'SELECT reward_ref FROM public.referrals', true);
SELECT pg_temp.expect('read: referred user cannot read the referrer id', 'authenticated', :B, 'SELECT referrer_user_id FROM public.referrals', true);
SELECT pg_temp.expect('read: referrer cannot read the referred user ids', 'authenticated', :A, 'SELECT referred_user_id FROM public.referrals', true);
SELECT pg_temp.expect('read: referral_code not readable', 'authenticated', :A, 'SELECT referral_code FROM public.referrals', true);
SELECT pg_temp.expect('read: push columns not readable', 'authenticated', :B,
  'SELECT referrer_push_sub, referrer_push_from, referred_push_sub, referred_push_from FROM public.referrals', true);
SELECT pg_temp.expect('read: push end columns not readable', 'authenticated', :B,
  'SELECT referrer_push_to, referred_push_to FROM public.referrals', true);
SELECT pg_temp.expect_value('push columns exist, nullable, empty after a claim', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.referrals WHERE referrer_push_sub IS NULL AND referrer_push_from IS NULL
       AND referred_push_sub IS NULL AND referred_push_from IS NULL
       AND referrer_push_to IS NULL AND referred_push_to IS NULL$q$, '4');
SELECT pg_temp.expect('read: SELECT * not allowed', 'authenticated', :A, 'SELECT * FROM public.referrals', true);
SELECT pg_temp.expect('read: filtering on a user-id column not allowed', 'authenticated', :A,
  $q$SELECT id FROM public.referrals WHERE referred_user_id = 'b2b2b2b2-0000-4000-8000-000000000002'$q$, true);
SELECT pg_temp.expect_value('read: E sees the row as referred and the row as referrer', 'authenticated', :E,
  $q$SELECT count(*)::text FROM public.referrals$q$, '2');
SELECT pg_temp.expect_value('read: outsider sees nothing', 'authenticated', :O,
  $q$SELECT count(*)::text FROM public.referrals$q$, '0');
SELECT pg_temp.expect('read: anon cannot read referrals', 'anon', NULL, 'SELECT * FROM public.referrals', true);

-- No direct writes from clients
SELECT pg_temp.expect('write: authenticated INSERT rejected', 'authenticated', :O,
  $q$INSERT INTO public.referrals (referrer_user_id, referred_user_id, referral_code)
     VALUES ('a1a1a1a1-0000-4000-8000-000000000001', '0f0f0f0f-0000-4000-8000-00000000000f', 'A1A1A1A1')$q$, true);
SELECT pg_temp.expect('write: authenticated UPDATE of own link rejected', 'authenticated', :B,
  $q$UPDATE public.referrals SET status = 'converted'$q$, true);
SELECT pg_temp.expect('write: referrer UPDATE rejected', 'authenticated', :A,
  $q$UPDATE public.referrals SET referrer_user_id = 'e5e5e5e5-0000-4000-8000-000000000005'$q$, true);
SELECT pg_temp.expect('write: authenticated DELETE rejected', 'authenticated', :B,
  'DELETE FROM public.referrals', true);
SELECT pg_temp.expect('write: anon INSERT rejected', 'anon', NULL,
  $q$INSERT INTO public.referrals (referrer_user_id, referred_user_id, referral_code)
     VALUES ('a1a1a1a1-0000-4000-8000-000000000001', '0f0f0f0f-0000-4000-8000-00000000000f', 'A1A1A1A1')$q$, true);
SELECT pg_temp.expect_value('write: rows unchanged after rejected writes', 'postgres', NULL,
  $q$SELECT count(*)::text || '|' || count(*) FILTER (WHERE status = 'linked')::text FROM public.referrals$q$, '4|4');

-- Constraints (service role writes)
SELECT pg_temp.expect('constraint: referrer = referred rejected', 'service_role', NULL,
  $q$INSERT INTO public.referrals (referrer_user_id, referred_user_id, referral_code)
     VALUES ('0f0f0f0f-0000-4000-8000-00000000000f', '0f0f0f0f-0000-4000-8000-00000000000f', '0F0F0F0F')$q$, true);
SELECT pg_temp.expect('constraint: unknown status rejected', 'service_role', NULL,
  $q$UPDATE public.referrals SET status = 'pending' WHERE referred_user_id = 'b2b2b2b2-0000-4000-8000-000000000002'$q$, true);
SELECT pg_temp.expect('service_role marks a link converted', 'service_role', NULL,
  $q$UPDATE public.referrals SET status = 'converted', converted_at = now(), reward_ref = 'in_1'
     WHERE referred_user_id = 'b2b2b2b2-0000-4000-8000-000000000002' AND status = 'linked'$q$, false);
SELECT pg_temp.expect_value('reward_ref is indexed', 'postgres', NULL,
  $q$SELECT count(*)::text FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'referrals' AND indexdef LIKE '%(reward_ref)%'$q$, '1');

-- access_grants: source 'referral'
SELECT pg_temp.expect('grants: source referral accepted', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, amount_cents, stripe_ref)
     VALUES ('09090909-0000-4000-8000-000000000009', 'complet', 'referral', now(), now() + interval '1 month', 0, 'referral:r1:z')$q$, false);
SELECT pg_temp.expect_value('grants: referral-only user -> complet, pass', 'postgres', NULL,
  $q$SELECT level || '|' || (access_until = (SELECT ends_at FROM public.access_grants WHERE stripe_ref = 'referral:r1:z'))::text
          || '|' || coalesce(source, 'NULL')
     FROM public.current_access('09090909-0000-4000-8000-000000000009')$q$, 'complet|true|pass');
SELECT pg_temp.expect_value('grants: referral grant gives paid access', 'authenticated', :Z,
  'SELECT public.has_paid_access()::text', 'true');
SELECT pg_temp.expect('grants: unknown source still rejected', 'service_role', NULL,
  $q$INSERT INTO public.access_grants (user_id, level, source, starts_at) VALUES ('09090909-0000-4000-8000-000000000009', 'complet', 'gift', now())$q$, true);
SELECT pg_temp.expect_value('grants: one source CHECK left', 'postgres', NULL,
  $q$SELECT count(*)::text FROM pg_constraint WHERE conrelid = 'public.access_grants'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%source%'$q$, '1');

-- Cascade: deleting a user removes their links
SELECT pg_temp.expect('cascade: delete the referred user', 'postgres', NULL,
  $q$DELETE FROM auth.users WHERE id = 'd4d4d4d4-0000-4000-8000-000000000004'$q$, false);
SELECT pg_temp.expect_value('cascade: link gone', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.referrals WHERE referred_user_id = 'd4d4d4d4-0000-4000-8000-000000000004'$q$, '0');

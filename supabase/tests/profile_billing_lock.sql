-- Test for the billing-column lock on public.profiles as it exists in
-- production: the column-level UPDATE grants (20260614230123) plus the
-- protect_profile_billing_columns trigger (20261219000001).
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

INSERT INTO auth.users (id, email) VALUES ('11111111-1111-1111-1111-111111111111', 'alice@ex.fr');

\set A '''11111111-1111-1111-1111-111111111111'''
\set B '''22222222-2222-2222-2222-222222222222'''

BEGIN;
SELECT pg_temp.expect('authenticated sets subscription_tier=lifetime', 'authenticated', :A,
  $q$UPDATE public.profiles SET subscription_tier = 'lifetime' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated sets is_subscribed=true', 'authenticated', :A,
  $q$UPDATE public.profiles SET is_subscribed = true WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated sets credits', 'authenticated', :A,
  $q$UPDATE public.profiles SET credits = 999 WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('trigger alone rejects a tier change (owner + authenticated JWT)', 'owner', :A,
  $q$UPDATE public.profiles SET subscription_tier = 'premium' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('trigger alone rejects a stripe id change', 'owner', :A,
  $q$UPDATE public.profiles SET stripe_customer_id = 'cus_fake' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated inserts own row with a paid tier', 'authenticated', :B,
  $q$INSERT INTO public.profiles (id, subscription_tier) VALUES ('22222222-2222-2222-2222-222222222222', 'premium')$q$, true);
SELECT pg_temp.expect('anon inserts a row with is_subscribed', 'anon', NULL,
  $q$INSERT INTO public.profiles (id, is_subscribed) VALUES ('22222222-2222-2222-2222-222222222222', true)$q$, true);
SELECT pg_temp.expect('anon updates a billing column', 'anon', NULL,
  $q$UPDATE public.profiles SET subscription_tier = 'lifetime'$q$, true);
SELECT pg_temp.expect('authenticated updates display_name', 'authenticated', :A,
  $q$UPDATE public.profiles SET display_name = 'Alice B' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, false);
SELECT pg_temp.expect('authenticated updates exam_history', 'authenticated', :A,
  $q$UPDATE public.profiles SET exam_history = '[]' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, false);
SELECT pg_temp.expect('service_role sets the tier', 'service_role', NULL,
  $q$UPDATE public.profiles SET subscription_tier = 'premium', is_subscribed = true, stripe_customer_id = 'cus_ok' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, false);
SELECT pg_temp.expect('direct DB session (no JWT) maintenance update', 'postgres', NULL,
  $q$UPDATE public.profiles SET credits = 5 WHERE id = '11111111-1111-1111-1111-111111111111'$q$, false);
COMMIT;

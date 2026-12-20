-- Tests for 20261221000002_stripe_events_lease (claim_stripe_event lease).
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

-- An event applied by the c1 webhook before this migration.
INSERT INTO public.stripe_events (event_id, type, received_at) VALUES ('evt_c1', 'invoice.paid', now() - interval '2 days');

\ir ../migrations/20261221000002_stripe_events_lease.sql
-- Re-runnable.
\ir ../migrations/20261221000002_stripe_events_lease.sql

SELECT pg_temp.expect_value('pre-existing row is marked processed', 'postgres', NULL,
  $q$SELECT (processed_at IS NOT NULL)::text FROM public.stripe_events WHERE event_id = 'evt_c1'$q$, 'true');
SELECT pg_temp.expect_value('pre-existing processed row is not claimable', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_c1', 'invoice.paid')$q$, 'processed');

SELECT pg_temp.expect_value('new claim -> claimed', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_1', 'checkout.session.completed')$q$, 'claimed');
SELECT pg_temp.expect_value('fresh unprocessed claim -> in_progress', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_1', 'checkout.session.completed')$q$, 'in_progress');

UPDATE public.stripe_events SET processed_at = now() WHERE event_id = 'evt_1';
SELECT pg_temp.expect_value('duplicate of a processed event -> processed', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_1', 'checkout.session.completed')$q$, 'processed');

-- A failed run releases its claim (DELETE): the retry claims it again.
SELECT public.claim_stripe_event('evt_rel', 'invoice.paid');
DELETE FROM public.stripe_events WHERE event_id = 'evt_rel';
SELECT pg_temp.expect_value('retry after release -> claimed', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_rel', 'invoice.paid')$q$, 'claimed');

INSERT INTO public.stripe_events (event_id, type, claimed_at) VALUES ('evt_stale', 'invoice.paid', now() - interval '11 minutes');
SELECT pg_temp.expect_value('stale unprocessed claim (11 min) -> claimed', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_stale', 'invoice.paid')$q$, 'claimed');
SELECT pg_temp.expect_value('taken-over claim gets a fresh claimed_at', 'postgres', NULL,
  $q$SELECT (claimed_at > now() - interval '1 minute')::text FROM public.stripe_events WHERE event_id = 'evt_stale'$q$, 'true');
SELECT pg_temp.expect_value('right after a take-over -> in_progress', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_stale', 'invoice.paid')$q$, 'in_progress');

INSERT INTO public.stripe_events (event_id, type, claimed_at) VALUES ('evt_recent', 'invoice.paid', now() - interval '9 minutes');
SELECT pg_temp.expect_value('unprocessed claim younger than 10 min -> in_progress', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_recent', 'invoice.paid')$q$, 'in_progress');

INSERT INTO public.stripe_events (event_id, type, claimed_at, processed_at)
VALUES ('evt_old_done', 'invoice.paid', now() - interval '1 day', now() - interval '1 day');
SELECT pg_temp.expect_value('processed event with an old claim -> processed', 'service_role', NULL,
  $q$SELECT public.claim_stripe_event('evt_old_done', 'invoice.paid')$q$, 'processed');
SELECT pg_temp.expect_value('return type is text', 'postgres', NULL,
  $q$SELECT pg_get_function_result('public.claim_stripe_event(text,text)'::regprocedure)$q$, 'text');

SELECT pg_temp.expect('anon cannot execute claim_stripe_event', 'anon', NULL,
  $q$SELECT public.claim_stripe_event('evt_x', 't')$q$, true);
SELECT pg_temp.expect('authenticated cannot execute claim_stripe_event', 'authenticated', NULL,
  $q$SELECT public.claim_stripe_event('evt_y', 't')$q$, true);
SELECT pg_temp.expect_value('rejected callers claimed nothing', 'postgres', NULL,
  $q$SELECT count(*)::text FROM public.stripe_events WHERE event_id IN ('evt_x', 'evt_y')$q$, '0');

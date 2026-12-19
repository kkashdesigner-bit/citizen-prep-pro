-- Local test for migration 20261219000001_lock_profile_billing_columns.sql.
-- Run against a THROWAWAY local Postgres (never production), see
-- supabase/tests/run_profile_billing_lock.sh.
\set ON_ERROR_STOP 1

-- Guard: this file DROPS the auth schema and the profiles table. It only runs
-- when the runner passes -v throwaway=1 (its own temporary cluster).
\if :{?throwaway}
\else
  \echo 'Refusing to run: use supabase/tests/run_profile_billing_lock.sh (throwaway database only).'
  \quit
\endif

-- Minimal stand-ins for the Supabase environment.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

DROP SCHEMA IF EXISTS auth CASCADE;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

DROP TABLE IF EXISTS public.profiles CASCADE;
CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  display_name text,
  is_subscribed boolean NOT NULL DEFAULT false,
  subscription_tier text,
  stripe_customer_id text,
  stripe_subscription_id text,
  credits integer NOT NULL DEFAULT 0
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO anon, authenticated, service_role;

INSERT INTO public.profiles (id, display_name)
VALUES ('11111111-1111-1111-1111-111111111111', 'Alice');

\ir ../migrations/20261219000001_lock_profile_billing_columns.sql

-- Helper: run a statement as a simulated API caller, report PASS/FAIL.
CREATE OR REPLACE FUNCTION pg_temp.expect(label text, api_role text, stmt text, should_fail boolean)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE failed boolean := false; msg text := '';
BEGIN
  PERFORM set_config('request.jwt.claims',
    json_build_object('role', api_role, 'sub', '11111111-1111-1111-1111-111111111111')::text, true);
  EXECUTE format('SET LOCAL ROLE %I', api_role);
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN failed := true; msg := SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN format('%s  %s%s',
    CASE WHEN failed = should_fail THEN 'PASS' ELSE 'FAIL' END,
    label,
    CASE WHEN failed THEN ' -> rejected: ' || msg ELSE ' -> allowed' END);
END $$;

BEGIN;
SELECT pg_temp.expect('authenticated sets subscription_tier=lifetime', 'authenticated',
  $q$UPDATE public.profiles SET subscription_tier = 'lifetime' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated sets is_subscribed=true', 'authenticated',
  $q$UPDATE public.profiles SET is_subscribed = true WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated sets stripe_customer_id', 'authenticated',
  $q$UPDATE public.profiles SET stripe_customer_id = 'cus_fake' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated sets stripe_subscription_id', 'authenticated',
  $q$UPDATE public.profiles SET stripe_subscription_id = 'sub_fake' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated sets credits=999', 'authenticated',
  $q$UPDATE public.profiles SET credits = 999 WHERE id = '11111111-1111-1111-1111-111111111111'$q$, true);
SELECT pg_temp.expect('authenticated inserts own row with tier', 'authenticated',
  $q$INSERT INTO public.profiles (id, subscription_tier) VALUES ('11111111-1111-1111-1111-111111111111', 'premium') ON CONFLICT DO NOTHING$q$, true);
SELECT pg_temp.expect('authenticated updates display_name', 'authenticated',
  $q$UPDATE public.profiles SET display_name = 'Alice B' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, false);
SELECT pg_temp.expect('service_role sets subscription_tier=premium', 'service_role',
  $q$UPDATE public.profiles SET subscription_tier = 'premium', is_subscribed = true, stripe_customer_id = 'cus_ok' WHERE id = '11111111-1111-1111-1111-111111111111'$q$, false);
COMMIT;

-- Direct DB session (no JWT, superuser) is allowed for maintenance.
UPDATE public.profiles SET credits = 5 WHERE id = '11111111-1111-1111-1111-111111111111';
SELECT 'PASS  postgres (no JWT) maintenance update -> allowed' AS result;

SELECT display_name, subscription_tier, is_subscribed, stripe_customer_id, stripe_subscription_id, credits
FROM public.profiles;

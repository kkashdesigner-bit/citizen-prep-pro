-- Minimal stand-in for the production Supabase schema, used only by the SQL
-- tests in this folder on a THROWAWAY local Postgres. Mirrors the parts of
-- production that the billing / access migrations touch (columns, default
-- grants, RLS policies) as read from production on 2026-12-20.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;

DROP SCHEMA IF EXISTS auth CASCADE;
CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, email text, created_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS
  $$ SELECT NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;

DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Supabase default privileges: API roles get everything on new objects.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text,
  is_subscribed boolean NOT NULL DEFAULT false,
  subscription_tier text,
  exam_history jsonb DEFAULT '[]'::jsonb,
  used_questions integer[],
  preferred_language text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  weak_category text,
  total_questions_seen integer,
  email text,
  avatar_url text,
  credits integer NOT NULL DEFAULT 0,
  stripe_customer_id text,
  stripe_subscription_id text,
  email_opt_out boolean NOT NULL DEFAULT false,
  elo_rating integer,
  is_test_account boolean NOT NULL DEFAULT false
);
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT USING ((SELECT auth.uid()) = id);
CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK ((SELECT auth.uid()) = id);
CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE USING ((SELECT auth.uid()) = id);

CREATE TABLE public.classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id uuid,
  class_number integer NOT NULL,
  title text,
  description text,
  estimated_minutes integer,
  created_at timestamptz DEFAULT now(),
  content text
);
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read classes" ON public.classes FOR SELECT USING (true);

CREATE TABLE public.class_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  class_id uuid REFERENCES public.classes(id),
  question_id integer,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.class_questions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can read class_questions" ON public.class_questions FOR SELECT USING (true);

CREATE TABLE public.questions (
  id bigint PRIMARY KEY,
  question_text text, option_a text, option_b text, option_c text, option_d text,
  correct_answer text, explanation text, language text, category text, exam_category text,
  level text, subcategory text, question_translated text, option_a_translated text,
  option_b_translated text, option_c_translated text, option_d_translated text,
  is_free_pool boolean DEFAULT false, elo_rating integer
);
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.question_translations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id bigint, language text, question_text text,
  option_a text, option_b text, option_c text, option_d text, explanation text,
  created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
);
ALTER TABLE public.question_translations ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  referral_code text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'signed_up', 'converted')),
  created_at timestamptz DEFAULT now(),
  converted_at timestamptz
);
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users see own referrals" ON public.referrals FOR ALL USING ((SELECT auth.uid()) = referrer_user_id);

-- Production has_paid_access() before 20261220000002 (reads is_subscribed).
CREATE FUNCTION public.has_paid_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public AS $$
  SELECT COALESCE((SELECT is_subscribed FROM public.profiles WHERE id = auth.uid()), false);
$$;

CREATE POLICY "Free pool readable by everyone" ON public.questions FOR SELECT USING (is_free_pool = true);
CREATE POLICY "Public can read French questions (SEO)" ON public.questions FOR SELECT TO anon USING (language = 'fr');
CREATE POLICY "Subscribers can read all questions" ON public.questions FOR SELECT TO authenticated USING (public.has_paid_access());
CREATE POLICY "Pool translations readable by everyone" ON public.question_translations FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.questions q WHERE q.id = question_translations.question_id AND q.is_free_pool));
CREATE POLICY "Subscribers can read all translations" ON public.question_translations FOR SELECT TO authenticated
  USING (public.has_paid_access());

-- handle_new_user as in production (SECURITY DEFINER, no JWT).
CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name, email) VALUES (NEW.id, NEW.email, NEW.email);
  RETURN NEW;
END $$;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Helper: run a statement as a simulated API caller and report PASS/FAIL.
-- api_role 'owner' runs as the table owner but with an 'authenticated' JWT,
-- which isolates the billing trigger from the column grants.
CREATE OR REPLACE FUNCTION pg_temp.expect(label text, api_role text, sub uuid, stmt text, should_fail boolean)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE failed boolean := false; msg text := '';
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN api_role = 'postgres' THEN ''
         ELSE json_build_object('role', CASE WHEN api_role = 'owner' THEN 'authenticated' ELSE api_role END,
                                'sub', sub)::text END, true);
  IF api_role NOT IN ('owner', 'postgres') THEN EXECUTE format('SET LOCAL ROLE %I', api_role); END IF;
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

-- Helper: evaluate a scalar query as an API caller and compare to expected text.
CREATE OR REPLACE FUNCTION pg_temp.expect_value(label text, api_role text, sub uuid, query text, expected text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE got text;
BEGIN
  PERFORM set_config('request.jwt.claims',
    CASE WHEN api_role = 'postgres' THEN ''
         ELSE json_build_object('role', api_role, 'sub', sub)::text END, true);
  IF api_role <> 'postgres' THEN EXECUTE format('SET LOCAL ROLE %I', api_role); END IF;
  BEGIN
    EXECUTE query INTO got;
  EXCEPTION WHEN OTHERS THEN got := 'ERROR: ' || SQLERRM;
  END;
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  RETURN format('%s  %s -> %s', CASE WHEN got IS NOT DISTINCT FROM expected THEN 'PASS' ELSE 'FAIL (expected ' || coalesce(expected, 'NULL') || ')' END,
    label, coalesce(got, 'NULL'));
END $$;

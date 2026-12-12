-- ============================================================================
-- GoCivique — PRODUCTION SCHEMA BASELINE
-- ============================================================================
-- Generated: 2026-12-12  from live project jblhxpzqbbarpqstcbvq
-- Method:    catalog introspection via Supabase MCP (pg_catalog / information_schema)
-- Purpose:   This file is the NEW SOURCE OF TRUTH for the public schema. The repo's
--            previous migrations were applied by Lovable directly to prod and had
--            drifted ~56 migrations behind. The pre-2026-12-12 migrations are archived
--            under supabase/legacy_migrations_pre_2026-12-12/ for history only.
--
-- CAVEATS (read before any `supabase db reset`):
--   1. The `on_auth_user_created` trigger on auth.users (-> handle_new_user) is managed
--      by Supabase in the `auth` schema and is NOT reproduced here.
--   2. The broad table-level GRANTs to anon/authenticated are Supabase/PostgREST role
--      defaults, backstopped by RLS. The meaningful lock is the column-scoped UPDATE
--      grant on public.profiles (no subscription_tier / is_subscribed / stripe_* / credits).
--   3. This is a generated snapshot. It documents prod faithfully but has NOT yet been
--      validated by applying to a fresh database. Validate on a scratch DB before relying
--      on it for a from-scratch rebuild.
--   4. Schema only — no row data.
-- ============================================================================

-- ====================== ENUMS ======================
CREATE TYPE public.app_role AS ENUM ('admin', 'user');

-- ====================== TABLES ======================
CREATE TABLE public.active_sessions (
  user_id uuid NOT NULL,
  session_id text NOT NULL,
  user_agent text,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.class_lessons (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  class_id uuid NOT NULL,
  content_markdown text DEFAULT '# Contenu à venir...'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.class_questions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  class_id uuid NOT NULL,
  question_id integer NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.classes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  path_id uuid NOT NULL,
  class_number integer NOT NULL,
  title text NOT NULL,
  description text,
  estimated_minutes integer DEFAULT 7 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  content text
);

CREATE TABLE public.daily_question_answers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  daily_question_id uuid NOT NULL,
  selected_answer text NOT NULL,
  is_correct boolean NOT NULL,
  answered_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.daily_questions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  question_id bigint NOT NULL,
  active_date date NOT NULL,
  category text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.learning_paths (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  persona_goal text NOT NULL,
  tier_min_required text DEFAULT 'standard'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.lesson_progress (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  lesson_id uuid NOT NULL,
  status text DEFAULT 'not_started'::text NOT NULL,
  score_last integer,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.lesson_questions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  lesson_id uuid NOT NULL,
  question_id bigint NOT NULL
);

CREATE TABLE public.lessons (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  category text NOT NULL,
  level text DEFAULT 'CSP'::text NOT NULL,
  title text NOT NULL,
  content text NOT NULL,
  estimated_minutes integer DEFAULT 10 NOT NULL,
  order_index integer DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.login_attempts (
  identifier text NOT NULL,
  attempted_at timestamp with time zone DEFAULT now() NOT NULL,
  success boolean DEFAULT false NOT NULL
);

CREATE TABLE public.notifications (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  is_read boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.profiles (
  id uuid NOT NULL,
  display_name text,
  is_subscribed boolean DEFAULT false NOT NULL,
  subscription_tier text,
  exam_history jsonb DEFAULT '[]'::jsonb,
  used_questions uuid[] DEFAULT '{}'::uuid[],
  preferred_language text DEFAULT 'fr'::text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  weak_category text,
  total_questions_seen integer DEFAULT 0 NOT NULL,
  email text,
  avatar_url text,
  credits integer DEFAULT 0 NOT NULL,
  stripe_customer_id text,
  stripe_subscription_id text,
  email_opt_out boolean DEFAULT false NOT NULL,
  elo_rating integer DEFAULT 1200,
  is_test_account boolean DEFAULT false NOT NULL
);

CREATE TABLE public.question_difficulty (
  question_id bigint NOT NULL,
  correct_pct numeric(5,2) DEFAULT 50 NOT NULL,
  attempt_count integer DEFAULT 0 NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.question_reviews (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  question_id integer NOT NULL,
  repetitions integer DEFAULT 0 NOT NULL,
  ease_factor numeric(4,2) DEFAULT 2.50 NOT NULL,
  interval_days integer DEFAULT 1 NOT NULL,
  next_review_date timestamp with time zone DEFAULT (now() + '1 day'::interval) NOT NULL,
  last_quality integer DEFAULT 0,
  updated_at timestamp with time zone DEFAULT now(),
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.question_translations (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  question_id bigint,
  language text NOT NULL,
  question_text text,
  option_a text,
  option_b text,
  option_c text,
  option_d text,
  explanation text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.questions (
  id bigint NOT NULL,
  question_text text,
  option_a text,
  option_b text,
  option_c text,
  option_d text,
  correct_answer text,
  explanation text,
  language text,
  category text,
  exam_category text,
  level text DEFAULT 'CSP'::text,
  subcategory text,
  question_translated text,
  option_a_translated text,
  option_b_translated text,
  option_c_translated text,
  option_d_translated text,
  is_free_pool boolean DEFAULT false NOT NULL,
  elo_rating integer DEFAULT 1200
);

CREATE TABLE public.questions33 (
  id bigint NOT NULL,
  question_text text,
  option_a text,
  option_b text,
  option_c text,
  option_d text,
  correct_answer text,
  category text,
  explanation text,
  language text,
  subcategory text,
  level text DEFAULT 'CSP'::text,
  question_translated text,
  option_a_translated text,
  option_b_translated text,
  option_c_translated text,
  option_d_translated text
);

CREATE TABLE public.rate_limits (
  key text NOT NULL,
  window_start timestamp with time zone NOT NULL,
  count integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.referrals (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  referrer_user_id uuid NOT NULL,
  referred_user_id uuid,
  referral_code text NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  converted_at timestamp with time zone
);

CREATE TABLE public.user_answers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  question_id bigint NOT NULL,
  selected_answer text NOT NULL,
  is_correct boolean NOT NULL,
  category text,
  answered_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_class_progress (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  class_id uuid NOT NULL,
  status text DEFAULT 'not_started'::text NOT NULL,
  score integer DEFAULT 0 NOT NULL,
  attempts_count integer DEFAULT 0 NOT NULL,
  completed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_profile (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  first_name text,
  goal_type text,
  level text DEFAULT 'beginner'::text,
  timeline text,
  onboarding_completed boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  avatar_url text,
  exam_date text
);

CREATE TABLE public.user_roles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  role app_role NOT NULL
);

-- ====================== PRIMARY KEYS & UNIQUE ======================
ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);
ALTER TABLE public.questions33 ADD CONSTRAINT questions__pkey PRIMARY KEY (id);
ALTER TABLE public.classes ADD CONSTRAINT classes_pkey PRIMARY KEY (id);
ALTER TABLE public.profiles ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);
ALTER TABLE public.learning_paths ADD CONSTRAINT learning_paths_pkey PRIMARY KEY (id);
ALTER TABLE public.class_lessons ADD CONSTRAINT class_lessons_pkey PRIMARY KEY (id);
ALTER TABLE public.class_questions ADD CONSTRAINT class_questions_pkey PRIMARY KEY (id);
ALTER TABLE public.user_class_progress ADD CONSTRAINT user_class_progress_pkey PRIMARY KEY (id);
ALTER TABLE public.lesson_questions ADD CONSTRAINT lesson_questions_pkey PRIMARY KEY (id);
ALTER TABLE public.lessons ADD CONSTRAINT lessons_pkey PRIMARY KEY (id);
ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_pkey PRIMARY KEY (id);
ALTER TABLE public.user_answers ADD CONSTRAINT user_answers_pkey PRIMARY KEY (id);
ALTER TABLE public.questions ADD CONSTRAINT questions2_pkey PRIMARY KEY (id);
ALTER TABLE public.question_translations ADD CONSTRAINT question_translations_pkey PRIMARY KEY (id);
ALTER TABLE public.user_profile ADD CONSTRAINT user_profile_pkey PRIMARY KEY (id);
ALTER TABLE public.notifications ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
ALTER TABLE public.daily_questions ADD CONSTRAINT daily_questions_pkey PRIMARY KEY (id);
ALTER TABLE public.daily_question_answers ADD CONSTRAINT daily_question_answers_pkey PRIMARY KEY (id);
ALTER TABLE public.referrals ADD CONSTRAINT referrals_pkey PRIMARY KEY (id);
ALTER TABLE public.question_difficulty ADD CONSTRAINT question_difficulty_pkey PRIMARY KEY (question_id);
ALTER TABLE public.question_reviews ADD CONSTRAINT question_reviews_pkey PRIMARY KEY (id);
ALTER TABLE public.active_sessions ADD CONSTRAINT active_sessions_pkey PRIMARY KEY (user_id);
ALTER TABLE public.rate_limits ADD CONSTRAINT rate_limits_pkey PRIMARY KEY (key, window_start);

ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_id_role_key UNIQUE (user_id, role);
ALTER TABLE public.classes ADD CONSTRAINT classes_path_id_class_number_key UNIQUE (path_id, class_number);
ALTER TABLE public.class_lessons ADD CONSTRAINT class_lessons_class_id_key UNIQUE (class_id);
ALTER TABLE public.class_questions ADD CONSTRAINT class_questions_class_id_question_id_key UNIQUE (class_id, question_id);
ALTER TABLE public.user_class_progress ADD CONSTRAINT user_class_progress_user_id_class_id_key UNIQUE (user_id, class_id);
ALTER TABLE public.lesson_questions ADD CONSTRAINT lesson_questions_lesson_id_question_id_key UNIQUE (lesson_id, question_id);
ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_user_id_lesson_id_key UNIQUE (user_id, lesson_id);
ALTER TABLE public.question_translations ADD CONSTRAINT question_translations_question_id_language_key UNIQUE (question_id, language);
ALTER TABLE public.user_profile ADD CONSTRAINT user_profile_user_id_key UNIQUE (user_id);
ALTER TABLE public.daily_questions ADD CONSTRAINT daily_questions_active_date_key UNIQUE (active_date);
ALTER TABLE public.daily_question_answers ADD CONSTRAINT daily_question_answers_user_id_daily_question_id_key UNIQUE (user_id, daily_question_id);
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referral_code_key UNIQUE (referral_code);
ALTER TABLE public.question_reviews ADD CONSTRAINT question_reviews_user_id_question_id_key UNIQUE (user_id, question_id);

-- ====================== FOREIGN KEYS ======================
ALTER TABLE public.user_roles ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.classes ADD CONSTRAINT classes_path_id_fkey FOREIGN KEY (path_id) REFERENCES learning_paths(id) ON DELETE CASCADE;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.class_lessons ADD CONSTRAINT class_lessons_class_id_fkey FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE;
ALTER TABLE public.class_questions ADD CONSTRAINT class_questions_class_id_fkey FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE;
ALTER TABLE public.user_class_progress ADD CONSTRAINT user_class_progress_class_id_fkey FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE;
ALTER TABLE public.user_class_progress ADD CONSTRAINT user_class_progress_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.lesson_questions ADD CONSTRAINT lesson_questions_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons(id) ON DELETE CASCADE;
ALTER TABLE public.lesson_questions ADD CONSTRAINT lesson_questions_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions33(id) ON DELETE CASCADE;
ALTER TABLE public.lesson_progress ADD CONSTRAINT lesson_progress_lesson_id_fkey FOREIGN KEY (lesson_id) REFERENCES lessons(id) ON DELETE CASCADE;
ALTER TABLE public.user_answers ADD CONSTRAINT user_answers_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
ALTER TABLE public.question_translations ADD CONSTRAINT question_translations_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id);
ALTER TABLE public.notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.daily_question_answers ADD CONSTRAINT daily_question_answers_daily_question_id_fkey FOREIGN KEY (daily_question_id) REFERENCES daily_questions(id) ON DELETE CASCADE;
ALTER TABLE public.daily_question_answers ADD CONSTRAINT daily_question_answers_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referred_user_id_fkey FOREIGN KEY (referred_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.referrals ADD CONSTRAINT referrals_referrer_user_id_fkey FOREIGN KEY (referrer_user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.question_difficulty ADD CONSTRAINT question_difficulty_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
ALTER TABLE public.question_reviews ADD CONSTRAINT question_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.active_sessions ADD CONSTRAINT active_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- ====================== CHECK CONSTRAINTS ======================
ALTER TABLE public.classes ADD CONSTRAINT classes_class_number_check CHECK (((class_number >= 1) AND (class_number <= 100)));
ALTER TABLE public.user_class_progress ADD CONSTRAINT user_class_progress_status_check CHECK ((status = ANY (ARRAY['not_started'::text, 'in_progress'::text, 'completed'::text])));
ALTER TABLE public.referrals ADD CONSTRAINT referrals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'signed_up'::text, 'converted'::text])));

-- ====================== INDEXES ======================
CREATE INDEX idx_notifications_user_unread ON public.notifications USING btree (user_id, is_read, created_at DESC);
CREATE INDEX idx_daily_question_answers_daily_question_id ON public.daily_question_answers USING btree (daily_question_id);
CREATE INDEX idx_user_class_progress_user_id ON public.user_class_progress USING btree (user_id);
CREATE INDEX idx_user_answers_question_id ON public.user_answers USING btree (question_id);
CREATE INDEX idx_questions_elo_rating ON public.questions USING btree (elo_rating);
CREATE INDEX idx_referrals_referrer_user_id ON public.referrals USING btree (referrer_user_id);
CREATE INDEX idx_user_class_progress_class_id ON public.user_class_progress USING btree (class_id);
CREATE INDEX idx_user_answers_category ON public.user_answers USING btree (user_id, category);
CREATE INDEX idx_question_reviews_due ON public.question_reviews USING btree (user_id, next_review_date);
CREATE INDEX idx_classes_path_id ON public.classes USING btree (path_id);
CREATE INDEX idx_referrals_referred_user_id ON public.referrals USING btree (referred_user_id);
CREATE INDEX idx_questions_free_pool ON public.questions USING btree (is_free_pool) WHERE is_free_pool;
CREATE INDEX idx_profiles_stripe_customer_id ON public.profiles USING btree (stripe_customer_id) WHERE (stripe_customer_id IS NOT NULL);
CREATE INDEX idx_notifications_user_created ON public.notifications USING btree (user_id, created_at DESC);
CREATE INDEX idx_question_difficulty_pct ON public.question_difficulty USING btree (correct_pct);
CREATE INDEX idx_lesson_questions_question_id ON public.lesson_questions USING btree (question_id);
CREATE INDEX idx_user_answers_user_id ON public.user_answers USING btree (user_id);
CREATE INDEX idx_daily_answers_user ON public.daily_question_answers USING btree (user_id, answered_at DESC);
CREATE INDEX login_attempts_ident_time_idx ON public.login_attempts USING btree (identifier, attempted_at DESC);
CREATE INDEX idx_profiles_elo_rating ON public.profiles USING btree (elo_rating);
CREATE INDEX idx_daily_questions_date ON public.daily_questions USING btree (active_date DESC);
CREATE INDEX idx_referrals_code ON public.referrals USING btree (referral_code);
CREATE INDEX idx_lesson_progress_lesson_id ON public.lesson_progress USING btree (lesson_id);

-- ====================== FUNCTIONS ======================
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.profiles (id, display_name, email, avatar_url)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    NEW.email,
    NEW.raw_user_meta_data->>'avatar_url'
  );
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role app_role)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  )
$function$;

CREATE OR REPLACE FUNCTION public.has_paid_access()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(
    (SELECT is_subscribed FROM public.profiles WHERE id = auth.uid()),
    false
  );
$function$;

CREATE OR REPLACE FUNCTION public.update_elo_rating(p_question_id integer, p_is_correct boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id UUID;
  v_user_elo INT;
  v_question_elo INT;
  v_expected NUMERIC;
  v_actual INT;
  v_k CONSTANT INT := 32;
  v_new_user_elo INT;
  v_new_question_elo INT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT COALESCE(elo_rating, 1200) INTO v_user_elo
  FROM public.profiles
  WHERE id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User profile not found';
  END IF;

  SELECT COALESCE(elo_rating, 1200) INTO v_question_elo
  FROM public.questions
  WHERE id = p_question_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Question not found';
  END IF;

  v_actual := CASE WHEN p_is_correct THEN 1 ELSE 0 END;
  v_expected := 1.0 / (1.0 + power(10.0, (v_question_elo - v_user_elo)::numeric / 400.0));

  v_new_user_elo := ROUND(v_user_elo + v_k * (v_actual - v_expected));
  v_new_question_elo := ROUND(v_question_elo - v_k * (v_actual - v_expected));

  UPDATE public.profiles SET elo_rating = v_new_user_elo WHERE id = v_user_id;
  UPDATE public.questions SET elo_rating = v_new_question_elo WHERE id = p_question_id;

  RETURN jsonb_build_object(
    'old_user_elo', v_user_elo,
    'new_user_elo', v_new_user_elo,
    'old_question_elo', v_question_elo,
    'new_question_elo', v_new_question_elo
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.consume_rate_limit(p_key text, p_max integer, p_window_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_window_start timestamptz;
  v_count integer;
begin
  if p_key is null or length(p_key) > 200 or p_max < 1 or p_window_seconds < 1 then
    return jsonb_build_object('allowed', false, 'error', 'invalid arguments');
  end if;

  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, v_window_start, 1)
  on conflict (key, window_start)
  do update set count = rl.count + 1
  returning count into v_count;

  delete from public.rate_limits
  where key = p_key and window_start < now() - make_interval(secs => p_window_seconds * 2);

  return jsonb_build_object(
    'allowed', v_count <= p_max,
    'remaining', greatest(p_max - v_count, 0),
    'retry_after_seconds',
      case when v_count <= p_max then 0
           else ceil(extract(epoch from (v_window_start + make_interval(secs => p_window_seconds) - now())))::int
      end
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.check_login_allowed(p_identifier text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ident text := lower(trim(coalesce(p_identifier, '')));
  v_failed integer;
  v_oldest timestamptz;
begin
  if v_ident = '' or length(v_ident) > 320 then
    return jsonb_build_object('allowed', false, 'error', 'invalid identifier');
  end if;

  select count(*), min(attempted_at)
    into v_failed, v_oldest
    from public.login_attempts
   where identifier = v_ident
     and success = false
     and attempted_at > now() - interval '15 minutes';

  if v_failed >= 5 then
    return jsonb_build_object(
      'allowed', false,
      'retry_after_seconds',
        greatest(ceil(extract(epoch from (v_oldest + interval '15 minutes' - now())))::int, 1)
    );
  end if;

  return jsonb_build_object('allowed', true, 'remaining', 5 - v_failed);
end;
$function$;

CREATE OR REPLACE FUNCTION public.record_login_attempt(p_identifier text, p_success boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_ident text := lower(trim(coalesce(p_identifier, '')));
begin
  if v_ident = '' or length(v_ident) > 320 then
    return;
  end if;

  if p_success then
    delete from public.login_attempts where identifier = v_ident;
  else
    insert into public.login_attempts (identifier, success) values (v_ident, false);
  end if;

  delete from public.login_attempts where attempted_at < now() - interval '1 hour';
end;
$function$;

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
    WHERE q.language='fr' AND q.category = v_category
      AND NOT EXISTS (SELECT 1 FROM public.daily_questions dq WHERE dq.question_id = q.id AND dq.active_date > CURRENT_DATE - 60)
    ORDER BY random() LIMIT 1;
  IF v_qid IS NOT NULL THEN
    INSERT INTO public.daily_questions (question_id, active_date, category) VALUES (v_qid, CURRENT_DATE, v_category);
  END IF;
END; $function$;

CREATE OR REPLACE FUNCTION public.refresh_question_difficulty()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  INSERT INTO public.question_difficulty (question_id, correct_pct, attempt_count, updated_at)
  SELECT
    question_id,
    ROUND(AVG(CASE WHEN is_correct THEN 1.0 ELSE 0.0 END) * 100, 2),
    COUNT(*),
    now()
  FROM public.user_answers
  WHERE question_id IS NOT NULL
  GROUP BY question_id
  HAVING COUNT(*) >= 3
  ON CONFLICT (question_id) DO UPDATE
    SET correct_pct = EXCLUDED.correct_pct,
        attempt_count = EXCLUDED.attempt_count,
        updated_at = now();
END;
$function$;

CREATE OR REPLACE FUNCTION public.mask_display_name(p_name text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  nm text := btrim(coalesce(p_name, ''));
  parts text[];
begin
  if nm = '' then
    return 'Étudiant';
  end if;
  parts := regexp_split_to_array(nm, '\s+');
  if array_length(parts, 1) >= 2 then
    return parts[1] || ' ' || upper(left(parts[array_length(parts, 1)], 1)) || '.';
  end if;
  if length(nm) <= 2 then
    return nm;
  end if;
  return left(nm, 1) || repeat('•', least(length(nm) - 1, 4));
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_elo_rank()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select (count(*) + 1)::int
  from public.profiles p
  where coalesce(p.elo_rating, 1200) > coalesce(
    (select elo_rating from public.profiles where id = auth.uid()), 1200
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_leaderboard(p_limit integer DEFAULT 5)
 RETURNS TABLE(id uuid, display_name text, avatar_url text, elo_rating integer, rank bigint, goal_type text)
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select p.id,
         case when p.id = auth.uid()
              then coalesce(nullif(btrim(p.display_name), ''), 'Étudiant')
              else public.mask_display_name(p.display_name)
         end as display_name,
         p.avatar_url,
         coalesce(p.elo_rating, 1200) as elo_rating,
         row_number() over (order by coalesce(p.elo_rating, 1200) desc, p.created_at asc) as rank,
         up.goal_type::text as goal_type
  from public.profiles p
  left join public.user_profile up on up.user_id = p.id
  order by coalesce(p.elo_rating, 1200) desc, p.created_at asc
  limit greatest(p_limit, 1);
$function$;

-- ====================== TRIGGERS (public schema) ======================
-- NOTE: the on_auth_user_created trigger (auth.users -> handle_new_user) lives in the
-- auth schema and is managed by Supabase; it is not reproduced here.
CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_lesson_progress_updated_at BEFORE UPDATE ON public.lesson_progress FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER update_user_profile_updated_at BEFORE UPDATE ON public.user_profile FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ====================== ROW LEVEL SECURITY ======================
ALTER TABLE public.active_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.class_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_question_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_paths ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lesson_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lessons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_difficulty ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.question_translations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions33 ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_class_progress ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profile ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

-- ---------- Policies ----------
-- profiles
CREATE POLICY "Users can view own profile" ON public.profiles AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = id));
CREATE POLICY "Users can insert own profile" ON public.profiles AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = id));
CREATE POLICY "Users can update own profile" ON public.profiles AS PERMISSIVE FOR UPDATE TO public USING (((SELECT auth.uid() AS uid) = id));
-- user_profile
CREATE POLICY "Users can read own profile" ON public.user_profile AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can insert own profile" ON public.user_profile AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can update own profile" ON public.user_profile AS PERMISSIVE FOR UPDATE TO public USING (((SELECT auth.uid() AS uid) = user_id));
-- lesson_progress
CREATE POLICY "Users can read own lesson progress" ON public.lesson_progress AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can insert own lesson progress" ON public.lesson_progress AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can update own lesson progress" ON public.lesson_progress AS PERMISSIVE FOR UPDATE TO public USING (((SELECT auth.uid() AS uid) = user_id));
-- user_answers
CREATE POLICY "Users can read own answers" ON public.user_answers AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can insert own answers" ON public.user_answers AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
-- lessons / lesson_questions
CREATE POLICY "Authenticated users can read lessons" ON public.lessons AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) IS NOT NULL));
CREATE POLICY "Authenticated users can read lesson_questions" ON public.lesson_questions AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) IS NOT NULL));
-- user_roles
CREATE POLICY "Admins can view roles" ON public.user_roles AS PERMISSIVE FOR SELECT TO public USING (has_role((SELECT auth.uid() AS uid), 'admin'::app_role));
CREATE POLICY "Admins can insert roles" ON public.user_roles AS PERMISSIVE FOR INSERT TO public WITH CHECK (has_role((SELECT auth.uid() AS uid), 'admin'::app_role));
CREATE POLICY "Admins can delete roles" ON public.user_roles AS PERMISSIVE FOR DELETE TO public USING (has_role((SELECT auth.uid() AS uid), 'admin'::app_role));
-- learning content (public read)
CREATE POLICY "Anyone can read learning_paths" ON public.learning_paths AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY "Anyone can read classes" ON public.classes AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY "Anyone can read class_lessons" ON public.class_lessons AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY "Anyone can read class_questions" ON public.class_questions AS PERMISSIVE FOR SELECT TO public USING (true);
CREATE POLICY question_difficulty_select_all ON public.question_difficulty AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
-- questions (free pool public, paid gated, admin, SEO anon fr)
CREATE POLICY "Free pool readable by everyone" ON public.questions AS PERMISSIVE FOR SELECT TO public USING ((is_free_pool = true));
CREATE POLICY "Subscribers can read all questions" ON public.questions AS PERMISSIVE FOR SELECT TO authenticated USING (has_paid_access());
CREATE POLICY "Admins can read all questions" ON public.questions AS PERMISSIVE FOR SELECT TO authenticated USING (has_role((SELECT auth.uid() AS uid), 'admin'::app_role));
CREATE POLICY "Public can read French questions (SEO)" ON public.questions AS PERMISSIVE FOR SELECT TO anon USING ((language = 'fr'::text));
-- question_translations
CREATE POLICY "Pool translations readable by everyone" ON public.question_translations AS PERMISSIVE FOR SELECT TO public USING ((EXISTS ( SELECT 1 FROM questions q WHERE ((q.id = question_translations.question_id) AND q.is_free_pool))));
CREATE POLICY "Subscribers can read all translations" ON public.question_translations AS PERMISSIVE FOR SELECT TO authenticated USING (has_paid_access());
-- active_sessions (single-session enforcement)
CREATE POLICY active_sessions_select_own ON public.active_sessions AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY active_sessions_insert_own ON public.active_sessions AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY active_sessions_update_own ON public.active_sessions AS PERMISSIVE FOR UPDATE TO public USING (((SELECT auth.uid() AS uid) = user_id)) WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY active_sessions_delete_own ON public.active_sessions AS PERMISSIVE FOR DELETE TO public USING (((SELECT auth.uid() AS uid) = user_id));
-- daily questions
CREATE POLICY "Users can read own daily answers" ON public.daily_question_answers AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can insert own daily answers" ON public.daily_question_answers AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Authenticated can read daily questions" ON public.daily_questions AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) IS NOT NULL));
-- notifications
CREATE POLICY "Users can read own notifications" ON public.notifications AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can update own notifications" ON public.notifications AS PERMISSIVE FOR UPDATE TO public USING (((SELECT auth.uid() AS uid) = user_id));
-- spaced repetition / referrals (FOR ALL, USING only -> WITH CHECK defaults to USING)
CREATE POLICY "Users see own reviews" ON public.question_reviews AS PERMISSIVE FOR ALL TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users see own referrals" ON public.referrals AS PERMISSIVE FOR ALL TO public USING (((SELECT auth.uid() AS uid) = referrer_user_id));
-- class progress
CREATE POLICY "Users can read own progress" ON public.user_class_progress AS PERMISSIVE FOR SELECT TO public USING (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can insert own progress" ON public.user_class_progress AS PERMISSIVE FOR INSERT TO public WITH CHECK (((SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Users can update own progress" ON public.user_class_progress AS PERMISSIVE FOR UPDATE TO public USING (((SELECT auth.uid() AS uid) = user_id));
-- NOTE: login_attempts, rate_limits, questions33 have RLS enabled with NO policy
--       (deny-all to anon/authenticated; reached only by SECURITY DEFINER functions / service_role).

-- ====================== GRANTS ======================
-- NOTE: the broad table grants below are Supabase/PostgREST role defaults, backstopped by RLS.
-- The security-meaningful line is the COLUMN-scoped UPDATE grant on public.profiles:
-- authenticated may update only the 10 listed columns — NOT subscription_tier, is_subscribed,
-- credits, elo_rating, is_test_account or stripe_* (entitlement is writable only by service_role).

-- profiles: NO table-level UPDATE; UPDATE is column-scoped (the billing-column lock)
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.profiles TO anon;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.profiles TO authenticated;
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.profiles TO service_role;
GRANT UPDATE (avatar_url, display_name, email, email_opt_out, exam_history, preferred_language, total_questions_seen, updated_at, used_questions, weak_category) ON public.profiles TO authenticated;

-- all other tables: standard role defaults (RLS-backstopped)
DO $grants$
DECLARE t text;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'active_sessions','class_lessons','class_questions','classes','daily_question_answers',
    'daily_questions','learning_paths','lesson_progress','lesson_questions','lessons',
    'login_attempts','notifications','question_difficulty','question_reviews','question_translations',
    'questions','questions33','rate_limits','referrals','user_answers','user_class_progress',
    'user_profile','user_roles'])
  LOOP
    EXECUTE format('GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.%I TO anon, authenticated, service_role;', t);
  END LOOP;
END;
$grants$;

-- ============================================================================
-- END OF BASELINE
-- ============================================================================

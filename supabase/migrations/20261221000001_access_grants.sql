-- Grants ledger: server-only source of truth for paid access.
--
-- Every purchase writes one row in public.access_grants (Stripe webhook,
-- service role). Access is computed from the rows by current_access():
-- the highest active level (complet > essentiel, else free), until when
-- (end of the contiguous chain of that level's grants; NULL = never ends)
-- and its source (lifetime / subscription / pass, NULL when free; see 4.).
-- When no grant is active the result is always ('free', NULL): a paid level
-- is never returned with a past access_until, so clients can trust it as-is.
--
-- profiles.plan_level / profiles.access_until are a cache kept in sync by a
-- trigger on access_grants. The cache is only refreshed when a grant row is
-- written: it does not change by itself when a grant expires, so it is for
-- display. Gating uses has_paid_access() / get_my_access(), which compute live.
--
-- has_paid_access() keeps its signature (no arguments) and now reads the
-- ledger. Legacy paid profiles are backfilled as 'legacy' grants (re-runnable).
--
-- Grants are revoked (set revoked_at), never deleted: re-running the backfill
-- below would recreate a deleted legacy-* row (ON CONFLICT only skips rows
-- that still exist).

-- 1. Ledger table -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.access_grants (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  level        text NOT NULL CHECK (level IN ('essentiel', 'complet')),
  source       text NOT NULL CHECK (source IN ('monthly', 'pass_3m', 'pass_exam', 'extension', 'lifetime', 'legacy')),
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz,
  amount_cents integer NOT NULL DEFAULT 0
               CONSTRAINT access_grants_amount_check CHECK (amount_cents >= 0),
  stripe_ref   text UNIQUE,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT access_grants_period_check CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS access_grants_user_ends_idx ON public.access_grants (user_id, ends_at);

ALTER TABLE public.access_grants ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own access grants" ON public.access_grants;
CREATE POLICY "Users read own access grants" ON public.access_grants
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.access_grants FROM anon, authenticated;
GRANT SELECT ON public.access_grants TO authenticated;

-- 2. Cache columns on profiles ---------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS plan_level text NOT NULL DEFAULT 'free'
    CONSTRAINT profiles_plan_level_check CHECK (plan_level IN ('free', 'essentiel', 'complet'));
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS access_until timestamptz;

-- 3. Billing-column lock: same logic as 20261220000002 + the cache columns --
CREATE OR REPLACE FUNCTION public.protect_profile_billing_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text;
BEGIN
  jwt_role := COALESCE(
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    NULLIF(current_setting('request.jwt.claim.role', true), '')
  );

  -- Trusted callers: service-role API key, or a direct DB session without an
  -- API JWT that is not running as an API role.
  IF jwt_role = 'service_role'
     OR (jwt_role IS NULL AND current_user NOT IN ('anon', 'authenticated')) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.subscription_tier, 'free') <> 'free'
       OR NEW.is_subscribed IS DISTINCT FROM false
       OR NEW.stripe_customer_id IS NOT NULL
       OR NEW.stripe_subscription_id IS NOT NULL
       OR NEW.credits IS DISTINCT FROM 0
       OR NEW.plan_level IS DISTINCT FROM 'free'
       OR NEW.access_until IS NOT NULL THEN
      RAISE EXCEPTION 'billing columns on profiles can only be set by the server'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.subscription_tier IS DISTINCT FROM OLD.subscription_tier
       OR NEW.is_subscribed IS DISTINCT FROM OLD.is_subscribed
       OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
       OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
       OR NEW.credits IS DISTINCT FROM OLD.credits
       OR NEW.plan_level IS DISTINCT FROM OLD.plan_level
       OR NEW.access_until IS DISTINCT FROM OLD.access_until THEN
      RAISE EXCEPTION 'billing columns on profiles can only be changed by the server'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 4. current_access(p_user): level + access_until + source from the ledger -
-- source tells the client what kind of access the effective level comes from:
--   NULL           level = 'free'.
--   'lifetime'     access_until IS NULL (a never-ending grant is in the chain).
--   'subscription' any active grant (not revoked, started, not ended) of the
--                  effective level is 'monthly' or 'legacy'.
--   'pass'         otherwise (the active grants of that level are pass_3m /
--                  pass_exam / extension).
-- 'subscription' wins over 'pass' when a monthly and a pass of the same level
-- are both active, so the client still shows the monthly's Cancel button.
-- Only grants of the effective level count: a complet pass with an essentiel
-- monthly is ('complet', ..., 'pass').
--
-- A function's return type cannot change with CREATE OR REPLACE, so both
-- functions are dropped and recreated (get_my_access first: it calls
-- current_access). DROP ... IF EXISTS keeps this re-runnable. Callers read
-- the columns by name (refresh_access_cache, get_my_access), never by position.
DROP FUNCTION IF EXISTS public.get_my_access();
DROP FUNCTION IF EXISTS public.current_access(uuid);
CREATE FUNCTION public.current_access(p_user uuid)
RETURNS TABLE (level text, access_until timestamptz, source text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_now   timestamptz := pg_catalog.now();
  v_level text;
  v_end   timestamptz;
  v_next  timestamptz;
  v_open  boolean;
  v_sub   boolean;
BEGIN
  -- Highest active level (not revoked, started, not ended).
  SELECT g.level INTO v_level
    FROM public.access_grants g
   WHERE g.user_id = p_user
     AND g.revoked_at IS NULL
     AND g.starts_at <= v_now
     AND (g.ends_at IS NULL OR g.ends_at > v_now)
   ORDER BY (g.level = 'complet') DESC
   LIMIT 1;

  IF v_level IS NULL THEN
    level := 'free'; access_until := NULL; source := NULL;
    RETURN NEXT; RETURN;
  END IF;

  -- Start of the chain: the active grants of that level. v_sub: one of them
  -- is a subscription (monthly or legacy).
  SELECT COALESCE(pg_catalog.bool_or(g.ends_at IS NULL), false), pg_catalog.max(g.ends_at),
         COALESCE(pg_catalog.bool_or(g.source IN ('monthly', 'legacy')), false)
    INTO v_open, v_end, v_sub
    FROM public.access_grants g
   WHERE g.user_id = p_user
     AND g.level = v_level
     AND g.revoked_at IS NULL
     AND g.starts_at <= v_now
     AND (g.ends_at IS NULL OR g.ends_at > v_now);

  -- Extend with non-revoked grants of the same level that start at or
  -- before the running end and go past it. A gap ends the loop.
  WHILE NOT v_open LOOP
    SELECT COALESCE(pg_catalog.bool_or(g.ends_at IS NULL), false), pg_catalog.max(g.ends_at)
      INTO v_open, v_next
      FROM public.access_grants g
     WHERE g.user_id = p_user
       AND g.level = v_level
       AND g.revoked_at IS NULL
       AND g.starts_at <= v_end
       AND (g.ends_at IS NULL OR g.ends_at > v_end);
    EXIT WHEN v_open OR v_next IS NULL;
    v_end := v_next;
  END LOOP;

  level := v_level;
  access_until := CASE WHEN v_open THEN NULL ELSE v_end END;
  source := CASE WHEN v_open THEN 'lifetime'
                 WHEN v_sub  THEN 'subscription'
                 ELSE 'pass' END;
  RETURN NEXT;
END;
$$;
REVOKE ALL ON FUNCTION public.current_access(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_access(uuid) TO service_role;

-- 5. get_my_access(): the caller's own access -------------------------------
-- Dropped above, before current_access.
CREATE FUNCTION public.get_my_access()
RETURNS TABLE (level text, access_until timestamptz, source text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.level, c.access_until, c.source FROM public.current_access(auth.uid()) c;
$$;
REVOKE ALL ON FUNCTION public.get_my_access() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_access() TO authenticated;

-- 6. has_paid_access(): same signature and grants, now reads the ledger -----
-- RLS calls it once per row, so it does not walk the chain: "an active grant
-- exists" is exactly current_access().level <> 'free'.
CREATE OR REPLACE FUNCTION public.has_paid_access()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.access_grants g
     WHERE g.user_id = auth.uid()
       AND g.revoked_at IS NULL
       AND g.starts_at <= pg_catalog.now()
       AND (g.ends_at IS NULL OR g.ends_at > pg_catalog.now())
  );
$$;

-- 7. Cache refresh -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refresh_access_cache(p_user uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_level text;
  v_until timestamptz;
BEGIN
  -- Serialise cache refreshes for one user. Without the lock, two concurrent
  -- grant writes each compute from a snapshot that misses the other's row,
  -- and the last committer can leave a stale cache (e.g. +10d instead of
  -- +40d). Once the lock is held, the next statement takes a fresh snapshot
  -- (READ COMMITTED) that sees the other transaction's committed grant.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('access:' || p_user::text));

  SELECT c.level, c.access_until INTO v_level, v_until
    FROM public.current_access(p_user) c;
  UPDATE public.profiles p
     SET plan_level = v_level, access_until = v_until
   WHERE p.id = p_user
     AND (p.plan_level IS DISTINCT FROM v_level OR p.access_until IS DISTINCT FROM v_until);
END;
$$;
REVOKE ALL ON FUNCTION public.refresh_access_cache(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_access_cache(uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.access_grants_refresh_cache()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.refresh_access_cache(COALESCE(NEW.user_id, OLD.user_id));
  IF TG_OP = 'UPDATE' AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    PERFORM public.refresh_access_cache(OLD.user_id);
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.access_grants_refresh_cache() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS access_grants_refresh_cache ON public.access_grants;
CREATE TRIGGER access_grants_refresh_cache
  AFTER INSERT OR UPDATE OR DELETE ON public.access_grants
  FOR EACH ROW EXECUTE FUNCTION public.access_grants_refresh_cache();

-- 8. Backfill legacy paid profiles (re-runnable) ----------------------------
INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, stripe_ref)
SELECT p.id, 'complet', 'legacy', now(), NULL, 'legacy-lifetime-' || p.id
  FROM public.profiles p
 WHERE p.subscription_tier = 'lifetime'
ON CONFLICT (stripe_ref) DO NOTHING;

INSERT INTO public.access_grants (user_id, level, source, starts_at, ends_at, stripe_ref)
SELECT p.id,
       CASE WHEN p.subscription_tier IN ('premium', 'tier_2') THEN 'complet' ELSE 'essentiel' END,
       'legacy', now(), now() + interval '35 days', 'legacy-sub-' || p.id
  FROM public.profiles p
 WHERE p.subscription_tier IN ('standard', 'premium', 'tier_1', 'tier_2', 'yearly')
   AND p.is_subscribed = true
ON CONFLICT (stripe_ref) DO NOTHING;

-- The trigger already refreshed the cache for inserted rows; this also covers
-- re-runs and any row written before the trigger existed.
SELECT public.refresh_access_cache(u.user_id)
  FROM (SELECT DISTINCT g.user_id FROM public.access_grants g) u;

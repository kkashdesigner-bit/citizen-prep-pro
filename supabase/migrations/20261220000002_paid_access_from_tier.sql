-- One source of truth for paid access: profiles.subscription_tier.
--
-- 1. Normalise empty / NULL tiers to 'free' (data-preserving: only those rows).
-- 2. subscription_tier defaults to 'free', is NOT NULL and limited to the known tiers.
-- 3. The billing-column trigger accepts the 'free' default on client inserts.
-- 4. has_paid_access() (used by RLS on questions / question_translations /
--    class content) reads the tier instead of is_subscribed.

UPDATE public.profiles
SET subscription_tier = 'free'
WHERE subscription_tier IS NULL OR btrim(subscription_tier) = '';

ALTER TABLE public.profiles ALTER COLUMN subscription_tier SET DEFAULT 'free';
ALTER TABLE public.profiles ALTER COLUMN subscription_tier SET NOT NULL;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_subscription_tier_check
  CHECK (subscription_tier IN ('free', 'standard', 'premium', 'lifetime')) NOT VALID;
ALTER TABLE public.profiles VALIDATE CONSTRAINT profiles_subscription_tier_check;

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
       OR NEW.credits IS DISTINCT FROM 0 THEN
      RAISE EXCEPTION 'billing columns on profiles can only be set by the server'
        USING ERRCODE = '42501';
    END IF;
  ELSE
    IF NEW.subscription_tier IS DISTINCT FROM OLD.subscription_tier
       OR NEW.is_subscribed IS DISTINCT FROM OLD.is_subscribed
       OR NEW.stripe_customer_id IS DISTINCT FROM OLD.stripe_customer_id
       OR NEW.stripe_subscription_id IS DISTINCT FROM OLD.stripe_subscription_id
       OR NEW.credits IS DISTINCT FROM OLD.credits THEN
      RAISE EXCEPTION 'billing columns on profiles can only be changed by the server'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.has_paid_access()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT subscription_tier IN ('standard', 'premium', 'lifetime')
       FROM public.profiles
      WHERE id = auth.uid()),
    false
  );
$$;

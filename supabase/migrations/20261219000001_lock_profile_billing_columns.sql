-- Lock billing columns on public.profiles (rule 34: the subscription tier is
-- only ever written server-side).
--
-- Problem: the policy "Users can update own profile" (20260208191110) lets a
-- logged-in user UPDATE every column of their own row, including
-- subscription_tier, through the public API.
--
-- Fix: a BEFORE INSERT OR UPDATE trigger that rejects any change to a billing
-- column unless the caller is the service role (Stripe webhook and other edge
-- functions use the service-role client) or a direct database session with no
-- API JWT (postgres / maintenance / auth triggers such as handle_new_user).
-- No RLS policy is changed or loosened.

CREATE OR REPLACE FUNCTION public.protect_profile_billing_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  jwt_role text;
BEGIN
  -- Same source auth.role() reads: PostgREST request claims.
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
    IF NEW.subscription_tier IS NOT NULL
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

DROP TRIGGER IF EXISTS protect_profile_billing_columns ON public.profiles;
CREATE TRIGGER protect_profile_billing_columns
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_billing_columns();

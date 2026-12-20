-- Referral reward: when a referred user makes their first paid charge, both the
-- referred user and their referrer get one calendar month of 'complet'.
--
-- 1. The existing public.referrals table is kept, unchanged, as
--    public.referrals_archive_2026 (service role only). Its rows are not used
--    for rewards.
-- 2. A new public.referrals table records one link per referred user. Rows are
--    written only by claim_referral() (the link) and by the Stripe webhook
--    (service role: status 'converted', converted_at, reward_ref).
-- 3. claim_referral(code): the signed-in user links themself to the referrer
--    whose code they entered.
-- 4. access_grants.source accepts 'referral' (the reward grants, written by the
--    webhook). current_access() reports them as 'pass' (not monthly / legacy,
--    not open-ended).
--
-- Re-runnable: every step is guarded or idempotent.

-- 1. Archive the existing table -------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  -- Rename only the original table: the new table (step 2) has reward_ref.
  IF pg_catalog.to_regclass('public.referrals_archive_2026') IS NULL
     AND pg_catalog.to_regclass('public.referrals') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'referrals' AND column_name = 'reward_ref'
     ) THEN
    ALTER TABLE public.referrals RENAME TO referrals_archive_2026;
  END IF;

  IF pg_catalog.to_regclass('public.referrals_archive_2026') IS NOT NULL THEN
    -- Index names are unique per schema: free the old ones (primary key, unique
    -- code, code index) for the new table. Renaming a constraint's index also
    -- renames the constraint.
    FOR r IN
      SELECT i.relname
        FROM pg_catalog.pg_index x
        JOIN pg_catalog.pg_class i ON i.oid = x.indexrelid
       WHERE x.indrelid = 'public.referrals_archive_2026'::regclass
         AND i.relname NOT LIKE 'referrals_archive_2026%'
    LOOP
      EXECUTE format('ALTER INDEX public.%I RENAME TO %I', r.relname,
                     'referrals_archive_2026_' || regexp_replace(r.relname, '^(idx_)?referrals_', ''));
    END LOOP;

    FOR r IN
      SELECT policyname FROM pg_catalog.pg_policies
       WHERE schemaname = 'public' AND tablename = 'referrals_archive_2026'
    LOOP
      EXECUTE format('DROP POLICY %I ON public.referrals_archive_2026', r.policyname);
    END LOOP;

    ALTER TABLE public.referrals_archive_2026 ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.referrals_archive_2026 FROM anon, authenticated;
    GRANT ALL ON public.referrals_archive_2026 TO service_role;
  END IF;
END $$;

-- 2. New referrals table ----------------------------------------------------
--   referral_code  the code the referred user entered (normalised).
--   status         'linked' when claimed, 'converted' once rewarded.
--   reward_ref     the Stripe payment_intent (one-time checkout) or invoice id
--                  of the charge that triggered the reward; a refund or dispute
--                  of that charge revokes both reward grants.
CREATE TABLE IF NOT EXISTS public.referrals (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  referred_user_id uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  referral_code    text NOT NULL,
  status           text NOT NULL DEFAULT 'linked'
                   CONSTRAINT referrals_status_check CHECK (status IN ('linked', 'converted')),
  created_at       timestamptz NOT NULL DEFAULT now(),
  converted_at     timestamptz,
  reward_ref       text,
  CONSTRAINT referrals_not_self_check CHECK (referrer_user_id <> referred_user_id)
);
-- Reward given as one month added to a running complet monthly subscription
-- (Stripe trial_end pushed back) instead of a grant, per person:
--   *_push_sub   the Stripe subscription id;
--   *_push_from  its period end before the push;
--   *_push_to    the trial_end the push set (from + 1 calendar month).
-- Written by the webhook BEFORE the Stripe call (intent). The subscription's own
-- metadata marker is what proves the push happened; a refund before *_push_from
-- moves the billing date back by the push's length.
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS referrer_push_sub text;
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS referrer_push_from timestamptz;
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS referrer_push_to timestamptz;
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS referred_push_sub text;
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS referred_push_from timestamptz;
ALTER TABLE public.referrals ADD COLUMN IF NOT EXISTS referred_push_to timestamptz;
CREATE INDEX IF NOT EXISTS referrals_referrer_idx ON public.referrals (referrer_user_id);
CREATE INDEX IF NOT EXISTS referrals_reward_ref_idx ON public.referrals (reward_ref);

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own referrals" ON public.referrals;
CREATE POLICY "Users read own referrals" ON public.referrals
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = referrer_user_id OR (SELECT auth.uid()) = referred_user_id);
-- Clients read only id, status, created_at and converted_at of their own rows
-- (the policy above still filters on the user ids: column privileges apply to
-- the columns a query names, not to the policy). The other party's id, the code
-- reward_ref and the push columns stay server-side.
REVOKE ALL ON public.referrals FROM anon, authenticated;
GRANT SELECT (id, status, created_at, converted_at) ON public.referrals TO authenticated;
GRANT ALL ON public.referrals TO service_role;

-- 3. claim_referral(p_code) → text ------------------------------------------
-- The caller (signed-in user) enters a referrer's code. Checks, in this order:
--   'already_linked'  the caller already has a link;
--   'too_old'         the caller's account is more than 30 days old;
--                     (both are checked before the code is looked at, so these
--                     callers learn nothing about codes)
--   'unknown_code'    not 8 hex digits after trimming / upper-casing, or no
--                     user (or more than one) has that code;
--   'self'            the caller's own code (needs the lookup);
--   'linked'          the link was recorded ('already_linked' if a concurrent
--                     claim recorded one first).
-- A user's code is the first 8 hex digits of their id, upper-cased (same as the
-- client's generateReferralCode). A user has at most one link: a second claim
-- never changes the existing link (ON CONFLICT DO NOTHING).
CREATE OR REPLACE FUNCTION public.claim_referral(p_code text)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_code     text;
  v_ids      uuid[];
  v_referrer uuid;
  v_created  timestamptz;
  v_id       uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (SELECT 1 FROM public.referrals r WHERE r.referred_user_id = v_uid) THEN
    RETURN 'already_linked';
  END IF;

  SELECT u.created_at INTO v_created FROM auth.users u WHERE u.id = v_uid;
  IF v_created IS NULL OR v_created < pg_catalog.now() - interval '30 days' THEN
    RETURN 'too_old';
  END IF;

  v_code := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_code, '')));
  IF v_code !~ '^[0-9A-F]{8}$' THEN
    RETURN 'unknown_code';
  END IF;

  SELECT pg_catalog.array_agg(u.id) INTO v_ids
    FROM auth.users u
   WHERE pg_catalog.upper(pg_catalog.left(pg_catalog.replace(u.id::text, '-', ''), 8)) = v_code;
  IF v_ids IS NULL OR pg_catalog.cardinality(v_ids) <> 1 THEN
    RETURN 'unknown_code';
  END IF;
  v_referrer := v_ids[1];

  IF v_referrer = v_uid THEN
    RETURN 'self';
  END IF;

  INSERT INTO public.referrals (referrer_user_id, referred_user_id, referral_code)
  VALUES (v_referrer, v_uid, v_code)
  ON CONFLICT (referred_user_id) DO NOTHING
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    RETURN 'already_linked';
  END IF;
  RETURN 'linked';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_referral(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_referral(text) TO authenticated;

-- 4. access_grants.source accepts 'referral' --------------------------------
-- The source CHECK was declared inline (access_grants_source_check); drop any
-- CHECK on source by definition, then add the new one under that name.
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname FROM pg_catalog.pg_constraint
     WHERE conrelid = 'public.access_grants'::regclass AND contype = 'c'
       AND pg_catalog.pg_get_constraintdef(oid) LIKE '%source%'
  LOOP
    EXECUTE format('ALTER TABLE public.access_grants DROP CONSTRAINT %I', r.conname);
  END LOOP;
END $$;
ALTER TABLE public.access_grants
  ADD CONSTRAINT access_grants_source_check
  CHECK (source IN ('monthly', 'pass_3m', 'pass_exam', 'extension', 'lifetime', 'legacy', 'referral'));

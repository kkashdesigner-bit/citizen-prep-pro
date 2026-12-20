-- Referrals: users may read their own rows only. Rows are written server-side
-- (no client insert / update / delete).

DROP POLICY IF EXISTS "Users see own referrals" ON public.referrals;
DROP POLICY IF EXISTS "Users read own referrals" ON public.referrals;
CREATE POLICY "Users read own referrals" ON public.referrals
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = referrer_user_id);

REVOKE ALL ON public.referrals FROM anon, authenticated;
GRANT SELECT ON public.referrals TO authenticated;

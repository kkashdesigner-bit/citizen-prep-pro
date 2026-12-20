-- Daily mock-exam allowance enforced server-side.
-- exam_attempts rows are written only by start_exam(); users can read their own.
-- Free accounts: 1 exam per calendar day (Europe/Paris). Paid tiers: unlimited.
--
-- Client: call rpc('can_start_exam') to show the gate, and rpc('start_exam')
-- when an exam begins. start_exam raises 'daily_exam_limit' (SQLSTATE P0001)
-- when the allowance is used.

CREATE TABLE IF NOT EXISTS public.exam_attempts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode       text NOT NULL DEFAULT 'exam',
  started_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS exam_attempts_user_started_idx ON public.exam_attempts (user_id, started_at DESC);

ALTER TABLE public.exam_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users read own exam attempts" ON public.exam_attempts;
CREATE POLICY "Users read own exam attempts" ON public.exam_attempts
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);
REVOKE ALL ON public.exam_attempts FROM anon, authenticated;
GRANT SELECT ON public.exam_attempts TO authenticated;

CREATE OR REPLACE FUNCTION public.can_start_exam()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT auth.uid() IS NOT NULL
     AND (
       public.has_paid_access()
       OR NOT EXISTS (
         SELECT 1 FROM public.exam_attempts a
          WHERE a.user_id = auth.uid()
            AND a.started_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Paris') AT TIME ZONE 'Europe/Paris')
       )
     );
$$;

CREATE OR REPLACE FUNCTION public.start_exam(p_mode text DEFAULT 'exam')
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  uid uuid := auth.uid();
  new_id uuid;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'not authenticated' USING ERRCODE = '28000';
  END IF;
  -- Serialise concurrent starts for the same user.
  PERFORM pg_advisory_xact_lock(hashtext('start_exam:' || uid::text));
  IF NOT public.can_start_exam() THEN
    RAISE EXCEPTION 'daily_exam_limit' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO public.exam_attempts (user_id, mode)
  VALUES (uid, left(coalesce(p_mode, 'exam'), 32))
  RETURNING id INTO new_id;
  RETURN new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.can_start_exam() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.start_exam(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_start_exam() TO authenticated;
GRANT EXECUTE ON FUNCTION public.start_exam(text) TO authenticated;

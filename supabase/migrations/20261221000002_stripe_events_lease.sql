-- stripe_events lease: an event claimed by a webhook run that died mid-event
-- (no release, no processed mark) is taken over by a later Stripe retry once the
-- claim is older than 10 minutes, instead of being acknowledged as a duplicate forever.
--
--   claimed_at    when the current run claimed the event (default now()).
--   processed_at  set by the webhook once the event was applied; NULL = in progress.
--
-- claim_stripe_event(p_id, p_type) → text:
--   'claimed'     this caller now owns the event: a new event id (inserted), or an
--                 existing row with processed_at IS NULL and claimed_at older than
--                 10 minutes (taken over atomically: UPDATE ... WHERE re-checks the
--                 row under its lock);
--   'processed'   already applied (webhook answers 200 'duplicate');
--   'in_progress' claimed less than 10 minutes ago and not processed (webhook
--                 answers 409 so Stripe retries later).
-- On failure the webhook still deletes its claim (releaseEvent), as before.
-- Service role only. Re-runnable (the function is dropped and recreated, since a
-- return type cannot change with CREATE OR REPLACE).

ALTER TABLE public.stripe_events
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'stripe_events' AND column_name = 'processed_at'
  ) THEN
    ALTER TABLE public.stripe_events ADD COLUMN processed_at timestamptz;
    -- Rows written before this migration were kept only for applied events
    -- (the c1 webhook deleted its claim on failure): mark them processed. Only on
    -- the first run, so a re-run never marks an in-progress claim as done.
    UPDATE public.stripe_events SET processed_at = received_at WHERE processed_at IS NULL;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.claim_stripe_event(text, text);
CREATE FUNCTION public.claim_stripe_event(p_id text, p_type text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.stripe_events (event_id, type, claimed_at)
  VALUES (p_id, p_type, now())
  ON CONFLICT (event_id) DO NOTHING;
  IF FOUND THEN
    RETURN 'claimed';
  END IF;

  UPDATE public.stripe_events
     SET claimed_at = now()
   WHERE event_id = p_id
     AND processed_at IS NULL
     AND claimed_at < now() - interval '10 minutes';
  IF FOUND THEN
    RETURN 'claimed';
  END IF;

  -- Not ours: report why. A row released (deleted) in between reads as
  -- in_progress, so Stripe simply retries.
  IF EXISTS (SELECT 1 FROM public.stripe_events WHERE event_id = p_id AND processed_at IS NOT NULL) THEN
    RETURN 'processed';
  END IF;
  RETURN 'in_progress';
END;
$$;

REVOKE ALL ON FUNCTION public.claim_stripe_event(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_stripe_event(text, text) TO service_role;

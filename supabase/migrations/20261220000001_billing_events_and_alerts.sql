-- Server-only bookkeeping for the Stripe webhook.
-- stripe_events: one row per processed Stripe event id (idempotency).
-- billing_alerts: problems that need a human (unknown product, lifetime
-- mismatch, unresolved customer, refund/dispute revocations).
-- RLS is on with no policies and no grants for API roles: only the service
-- role (edge functions) reads or writes these tables.

CREATE TABLE IF NOT EXISTS public.stripe_events (
  event_id    text PRIMARY KEY,
  type        text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.stripe_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stripe_events FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.billing_alerts (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id    text NOT NULL,
  kind        text NOT NULL,
  details     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT billing_alerts_event_kind_key UNIQUE (event_id, kind)
);
CREATE INDEX IF NOT EXISTS billing_alerts_open_idx ON public.billing_alerts (created_at DESC) WHERE resolved_at IS NULL;
ALTER TABLE public.billing_alerts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.billing_alerts FROM anon, authenticated;

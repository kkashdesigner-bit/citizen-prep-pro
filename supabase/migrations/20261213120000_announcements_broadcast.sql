-- ============================================================================
-- Feature: "What's New" broadcast notifications
-- ============================================================================
-- Every user gets an in-app notification when a feature or update ships, with a
-- short note on what changed. Connected users receive it live through the
-- existing per-user Realtime channel on public.notifications; offline users see
-- it in the bell on next load.
--
-- Mechanism: an admin publishes an announcement; publish_announcement() records
-- it and inserts one notifications row (type='announcement') per user in
-- public.profiles. The existing notifications UI renders it with no further
-- backend work.
--
-- STATUS: built on branch claude/gocivique-design-ux-review-y7qkau. NOT applied
-- to production. Applying it and sending a real broadcast both wait for the
-- owner's explicit go (the broadcast messages every real user).
--
-- PREREQUISITE: user_roles is empty, so no admin exists yet. Before publishing,
-- grant yourself admin: insert into public.user_roles (user_id, role)
-- values ('<your-auth-uid>', 'admin');
--
-- SCALE NOTE: fan-out writes one row per user (~177 today). Fine at this size.
-- A much larger user base would want a global-announcement + per-user read-state
-- model instead of per-user fan-out.
-- ============================================================================

-- ---------- announcements: the changelog source ----------
CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  body text NOT NULL,
  type text NOT NULL DEFAULT 'new_content',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  published boolean NOT NULL DEFAULT false,
  broadcast_at timestamp with time zone,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;

-- Admins manage every announcement (draft, edit, delete).
CREATE POLICY "Admins manage announcements"
  ON public.announcements FOR ALL TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- Signed-in users may read announcements that have been published.
CREATE POLICY "Authenticated read published announcements"
  ON public.announcements FOR SELECT TO authenticated
  USING (published = true);

CREATE INDEX IF NOT EXISTS idx_announcements_published_at
  ON public.announcements (broadcast_at DESC) WHERE published;

-- ---------- publish_announcement: record + fan out to every user ----------
-- Admin-only. Inserts the announcement, then one notification per user. Returns
-- how many users were notified.
CREATE OR REPLACE FUNCTION public.publish_announcement(
  p_title text,
  p_body text,
  p_type text DEFAULT 'new_content'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_id uuid;
  v_count integer;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF coalesce(btrim(p_title), '') = '' OR coalesce(btrim(p_body), '') = '' THEN
    RAISE EXCEPTION 'Title and body are required';
  END IF;

  -- Idempotency guard: refuse an accidental duplicate (double-click / retry).
  IF EXISTS (
    SELECT 1 FROM public.announcements
    WHERE title = btrim(p_title) AND broadcast_at > now() - interval '5 minutes'
  ) THEN
    RAISE EXCEPTION 'An announcement with this title was broadcast in the last 5 minutes; refusing duplicate';
  END IF;

  INSERT INTO public.announcements (title, body, type, published, broadcast_at, created_by)
  VALUES (btrim(p_title), btrim(p_body), coalesce(nullif(btrim(p_type), ''), 'new_content'), true, now(), auth.uid())
  RETURNING id INTO v_id;

  INSERT INTO public.notifications (user_id, type, title, body, metadata)
  SELECT pr.id, 'announcement', p_title, p_body,
         jsonb_build_object('announcement_id', v_id)
  FROM public.profiles pr;

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.publish_announcement(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.publish_announcement(text, text, text) TO authenticated;

-- Least-privilege grants; RLS governs which rows each role may touch.
-- No anon grant (announcements are for signed-in users only). No TRUNCATE to API
-- roles, since TRUNCATE is privilege-gated, not RLS-gated.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.announcements TO authenticated;
GRANT ALL ON public.announcements TO service_role;

-- ============================================================================
-- Usage (admin, once an admin row exists in user_roles):
--   select public.publish_announcement(
--     'Nouveau : révision intelligente',
--     'Vos erreurs reviennent au bon moment pour mieux mémoriser.',
--     'new_content'
--   );
-- Returns the number of users notified.
-- ============================================================================

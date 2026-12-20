-- Recorded from production (applied there on 2026-06-14, migration
-- 20260614230123 lock_billing_columns_on_profiles) so the repository matches
-- the database. Statements are identical to production; comments reworded.
--
-- Billing columns on public.profiles are written server-side only. The
-- table-wide UPDATE grant is replaced by UPDATE on the non-billing columns the
-- app writes. The service role (edge functions, Stripe webhook) is unaffected.

REVOKE UPDATE ON public.profiles FROM anon;
REVOKE UPDATE ON public.profiles FROM authenticated;

GRANT UPDATE (
  display_name,
  avatar_url,
  exam_history,
  used_questions,
  preferred_language,
  weak_category,
  total_questions_seen,
  email,
  email_opt_out,
  updated_at
) ON public.profiles TO authenticated;

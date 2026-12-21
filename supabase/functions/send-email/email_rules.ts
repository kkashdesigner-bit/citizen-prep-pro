// email_rules.ts — pure rules for send-email: who may send which type, and the
// internal billing_alert message. No network, no Deno APIs: unit-tested by
// email_rules_test.ts (index.ts and shared.ts import remote modules).

// Types a normal authenticated user may trigger for THEIR OWN address.
export const USER_TYPES = new Set(['signup_welcome', 'onboarding_complete', 'password_changed', 'welcome', 'subscription_activated']);
// Types reserved for internal (service-role) callers, e.g. stripe-webhook.
export const INTERNAL_TYPES = new Set(['payment_failed', 'subscription_cancelled', 'billing_alert']);
// Types anyone may trigger (strictly rate-limited, fully validated).
export const PUBLIC_TYPES = new Set(['contact', 'report']);

/** null = allowed; otherwise the error response to return. (Authentication of USER_TYPES is checked by the caller.) */
export function authorizeType(type: string, isInternal: boolean): { status: 400 | 403; error: string } | null {
  if (isInternal) return null;
  if (INTERNAL_TYPES.has(type)) return { status: 403, error: 'Non autorisé' };
  if (!PUBLIC_TYPES.has(type) && !USER_TYPES.has(type)) return { status: 400, error: 'Type inconnu' };
  return null;
}

function escape(value: unknown): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,255}\.[^\s@<>"]{2,}$/;

/** A detail value as one line of text (objects as JSON). */
const asText = (v: unknown): string => (v !== null && typeof v === 'object' ? JSON.stringify(v) : String(v));

/**
 * The internal billing alert (stripe-webhook, service role): a refund or dispute that
 * needs a human. Sent to data.email. data.details.kind names the alert; every detail is
 * rendered as escaped text in a two-column table (no HTML from the payload) and repeated
 * in a plain-text part. null when the recipient or the kind is missing / invalid.
 */
export function billingAlertEmail(data: Record<string, unknown>): { to: string; subject: string; html: string; text: string } | null {
  const to = typeof data.email === 'string' ? data.email.trim() : '';
  if (to.length > 320 || !EMAIL_RE.test(to)) return null;
  const details = data.details && typeof data.details === 'object' ? data.details as Record<string, unknown> : null;
  const kind = details && typeof details.kind === 'string' ? details.kind : '';
  if (!kind) return null;
  const entries = Object.entries(details!).slice(0, 50).map(([k, v]) => [k.slice(0, 100), asText(v).slice(0, 1000)] as const);
  const subject = `[Billing alert] ${kind.replace(/[^\w.-]/g, ' ').slice(0, 100)}`;
  const rows = entries.map(([k, v]) =>
    `<tr><td style="padding:4px 12px 4px 0;font-weight:600;vertical-align:top">${escape(k)}</td><td style="padding:4px 0;font-family:monospace">${escape(v)}</td></tr>`).join('');
  const html = `<div style="font-family:sans-serif;max-width:640px">
<p>A billing event needs a manual check.</p>
<table style="border-collapse:collapse">${rows}</table>
</div>`;
  const text = ['A billing event needs a manual check.', '', ...entries.map(([k, v]) => `${k}: ${v}`)].join('\n');
  return { to, subject, html, text };
}

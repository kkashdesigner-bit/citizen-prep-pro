import { supabase } from '@/integrations/supabase/client';

/**
 * Generates a short, memorable referral code from a user ID.
 * First 8 chars of UUID (hyphens stripped, uppercased).
 */
export function generateReferralCode(userId: string): string {
  return userId.replace(/-/g, '').substring(0, 8).toUpperCase();
}

/**
 * Builds the full referral URL for sharing.
 */
export function buildReferralUrl(referralCode: string): string {
  return `https://gocivique.fr?ref=${referralCode}`;
}

/** localStorage key holding a referral code captured from a `?ref=` link. */
export const REFERRAL_STORAGE_KEY = 'gocivique_ref';

const REFERRAL_CODE = /^[A-Z0-9]{8}$/;

/**
 * Reads `ref` from a location.search string and stores it when it is a valid
 * 8-character code. Anything else stores nothing and keeps any stored code.
 */
export function captureReferralFromUrl(search: string): void {
  try {
    const raw = new URLSearchParams(search).get('ref');
    if (!raw) return;
    const code = raw.toUpperCase();
    if (!REFERRAL_CODE.test(code)) return;
    localStorage.setItem(REFERRAL_STORAGE_KEY, code);
  } catch {
    // storage blocked or unavailable: referral is best effort
  }
}

let claimInFlight: Promise<void> | null = null;

/**
 * Sends the stored referral code to the server once a session exists, then
 * forgets it whatever the outcome — except on an older backend
 * (PGRST202), so no referral is lost. Silent: never toasts, logs or throws.
 * Concurrent calls share one in-flight request.
 */
export function claimStoredReferral(): Promise<void> {
  if (claimInFlight) return claimInFlight;
  claimInFlight = (async () => {
    let code: string | null = null;
    try {
      code = localStorage.getItem(REFERRAL_STORAGE_KEY);
    } catch {
      return;
    }
    if (!code) return;
    let keep = false;
    try {
      // `claim_referral` is server-side and not yet in the generated types.
      const res = await supabase.rpc('claim_referral' as never, { p_code: code } as never);
      // Older backend: keep the code so a later session can claim it.
      keep = (res as { error?: { code?: string } | null } | null)?.error?.code === 'PGRST202';
    } catch {
      // silent by design: the result is never shown to the user
    } finally {
      if (!keep) {
        try {
          localStorage.removeItem(REFERRAL_STORAGE_KEY);
        } catch {
          // ignore
        }
      }
    }
  })().finally(() => {
    claimInFlight = null;
  });
  return claimInFlight;
}

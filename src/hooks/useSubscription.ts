import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { resolveTier } from '@/lib/subscriptionTiers';
import { FREE_QUESTION_LIMIT } from '@/lib/pricing';

/** @deprecated legacy tier names; use `AccessLevel` (+ `isLifetime`). */
export type SubscriptionTier = 'free' | 'standard' | 'premium' | 'lifetime';

/** Access level as returned by the `get_my_access` RPC. */
export type AccessLevel = 'free' | 'essentiel' | 'complet';

/** Retry policy for reading the access (exported for tests). */
export const SUBSCRIPTION_RETRY = { attempts: 3, delayMs: 800 };

/**
 * Where a paid access comes from (get_my_access `source`): a Stripe monthly
 * subscription, a one-time pass, or a lifetime purchase. null when free;
 * undefined when unknown (RPC not upgraded yet, or the legacy fallback).
 */
export type AccessSource = 'subscription' | 'pass' | 'lifetime' | null | undefined;

const SOURCES = new Set(['subscription', 'pass', 'lifetime']);

export type Access = { level: AccessLevel; accessUntil: Date | null; lifetime: boolean; source: AccessSource };

const FREE_ACCESS: Access = { level: 'free', accessUntil: null, lifetime: false, source: undefined };

function sourceFromRow(row: unknown): AccessSource {
  if (!row || typeof row !== 'object' || !('source' in row)) return undefined;
  const s = (row as { source?: unknown }).source;
  if (s === null) return null;
  return typeof s === 'string' && SOURCES.has(s) ? (s as AccessSource) : undefined;
}

/** One row of get_my_access → Access. No row / unknown level → free. */
function accessFromRpc(rows: unknown): Access {
  const row = Array.isArray(rows) ? rows[0] : rows;
  const level = (row as { level?: string } | null | undefined)?.level;
  if (level !== 'essentiel' && level !== 'complet') return { ...FREE_ACCESS, source: sourceFromRow(row) };
  const until = (row as { access_until?: string | null }).access_until ?? null;
  return {
    level,
    accessUntil: until ? new Date(until) : null,
    lifetime: level === 'complet' && until === null,
    source: sourceFromRow(row),
  };
}

/** Legacy profiles.subscription_tier → Access (used only while the RPC is missing). */
function accessFromTier(tier: SubscriptionTier): Access {
  switch (tier) {
    case 'lifetime': return { level: 'complet', accessUntil: null, lifetime: true, source: undefined };
    case 'premium': return { level: 'complet', accessUntil: null, lifetime: false, source: undefined };
    case 'standard': return { level: 'essentiel', accessUntil: null, lifetime: false, source: undefined };
    default: return FREE_ACCESS;
  }
}

/**
 * The account's access, read once. This is the ONLY place that may read the
 * legacy profiles.subscription_tier / is_subscribed columns: the v2 webhook no
 * longer writes them, so they serve only on older backends
 * (PGRST202). Throws on any other error.
 */
export async function readMyAccess(userId: string): Promise<Access> {
  const { data, error } = await supabase.rpc('get_my_access');
  if (!error) return accessFromRpc(data);
  if (error.code !== 'PGRST202') throw error;
  const fb = await supabase
    .from('profiles')
    .select('subscription_tier, is_subscribed')
    .eq('id', userId)
    .maybeSingle();
  if (fb.error) throw fb.error;
  return accessFromTier(resolveTier(fb.data));
}

function tierFromAccess(a: Access): SubscriptionTier {
  if (a.level === 'essentiel') return 'standard';
  if (a.level === 'complet') return a.lifetime ? 'lifetime' : 'premium';
  return 'free';
}

export function useSubscription() {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [state, setState] = useState<{ ownerId: string | null; access: Access }>({ ownerId: null, access: FREE_ACCESS });
  const [uniqueQuestionsAnswered, setUniqueQuestionsAnswered] = useState(0);
  const [fetching, setFetching] = useState(true);
  // refresh(): re-read the access in place (e.g. after a plan change) without
  // flipping the whole app back to a loading state.
  const [nonce, setNonce] = useState(0);
  const silentRef = useRef(false);
  const refresh = useCallback(() => { silentRef.current = true; setNonce(n => n + 1); }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!userId) {
      setState({ ownerId: null, access: FREE_ACCESS });
      setUniqueQuestionsAnswered(0);
      setFetching(false);
      return;
    }

    let cancelled = false;
    if (!silentRef.current) setFetching(true);
    silentRef.current = false;

    const fetchSubscriptionData = async () => {
      // Read the access, retrying on errors. On total failure keep the last
      // known access for this user instead of silently dropping to free.
      let resolved: Access | null = null;
      for (let i = 0; i < SUBSCRIPTION_RETRY.attempts && !cancelled; i++) {
        try {
          resolved = await readMyAccess(userId);
          break;
        } catch (err) {
          console.error('Error fetching subscription data:', err);
        }
        if (i < SUBSCRIPTION_RETRY.attempts - 1) await new Promise(r => setTimeout(r, SUBSCRIPTION_RETRY.delayMs));
      }
      if (cancelled) return;

      if (resolved) {
        setState({ ownerId: userId, access: resolved });
      } else {
        setState(prev => (prev.ownerId === userId ? prev : { ownerId: userId, access: FREE_ACCESS }));
      }

      const effective = resolved?.level ?? 'free';
      if (effective === 'free') {
        const { data: answeredData } = await supabase
          .from('user_answers' as any)
          .select('question_id')
          .eq('user_id', userId);
        if (cancelled) return;
        const uniqueIds = new Set((answeredData || []).map((d: any) => d.question_id).filter(Boolean));
        setUniqueQuestionsAnswered(uniqueIds.size);
      } else {
        setUniqueQuestionsAnswered(0);
      }
      setFetching(false);
    };

    fetchSubscriptionData().catch(err => {
      console.error('Error fetching subscription data:', err);
      if (!cancelled) setFetching(false);
    });
    return () => { cancelled = true; };
  }, [userId, authLoading, nonce]);

  // A different user than the one the access belongs to → still loading,
  // never show the previous account's access.
  const stale = !!userId && state.ownerId !== userId;
  const access: Access = stale ? FREE_ACCESS : state.access;
  const loading = authLoading || fetching || stale;

  const level = access.level;
  const accessUntil = access.accessUntil;
  const isLifetime = access.lifetime;
  const isEssentielOrAbove = level !== 'free';
  const isComplet = level === 'complet';
  const tier = tierFromAccess(access);
  const isQuestionsLimitReached = !loading && level === 'free' && uniqueQuestionsAnswered >= FREE_QUESTION_LIMIT;

  return {
    level,
    accessUntil,
    isLifetime,
    /** get_my_access `source`; undefined until the RPC returns it. */
    accessSource: access.source,
    isEssentielOrAbove,
    isComplet,
    isQuestionsLimitReached,
    uniqueQuestionsAnswered,
    loading,
    refresh,
    /** @deprecated use `level` / `isLifetime` */
    tier,
    // backward-compat aliases
    isStandardOrAbove: isEssentielOrAbove,
    isPremium: isComplet,
    isTier1OrAbove: isEssentielOrAbove,
    isTier2: isComplet,
  };
}

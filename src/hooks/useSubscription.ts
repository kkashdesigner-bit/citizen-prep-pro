import { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/integrations/supabase/client';
import { resolveTier } from '@/lib/subscriptionTiers';
import { FREE_QUESTION_LIMIT } from '@/lib/pricing';

export type SubscriptionTier = 'free' | 'standard' | 'premium' | 'lifetime';

/** Retry policy for reading the tier (exported for tests). */
export const SUBSCRIPTION_RETRY = { attempts: 3, delayMs: 800 };

export function useSubscription() {
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id ?? null;
  const [state, setState] = useState<{ ownerId: string | null; tier: SubscriptionTier }>({ ownerId: null, tier: 'free' });
  const [uniqueQuestionsAnswered, setUniqueQuestionsAnswered] = useState(0);
  const [fetching, setFetching] = useState(true);
  // refresh(): re-read the tier in place (e.g. after a plan change) without
  // flipping the whole app back to a loading state.
  const [nonce, setNonce] = useState(0);
  const silentRef = useRef(false);
  const refresh = useCallback(() => { silentRef.current = true; setNonce(n => n + 1); }, []);

  useEffect(() => {
    if (authLoading) return;
    if (!userId) {
      setState({ ownerId: null, tier: 'free' });
      setUniqueQuestionsAnswered(0);
      setFetching(false);
      return;
    }

    let cancelled = false;
    if (!silentRef.current) setFetching(true);
    silentRef.current = false;

    const fetchSubscriptionData = async () => {
      // Read the tier, retrying on errors. On total failure keep the last
      // known tier for this user instead of silently dropping to free.
      let resolved: SubscriptionTier | null = null;
      for (let i = 0; i < SUBSCRIPTION_RETRY.attempts && !cancelled; i++) {
        const { data, error } = await supabase
          .from('profiles')
          .select('subscription_tier, is_subscribed')
          .eq('id', userId)
          .maybeSingle();
        if (!error) { resolved = resolveTier(data); break; }
        console.error('Error fetching subscription data:', error);
        if (i < SUBSCRIPTION_RETRY.attempts - 1) await new Promise(r => setTimeout(r, SUBSCRIPTION_RETRY.delayMs));
      }
      if (cancelled) return;

      if (resolved) {
        setState({ ownerId: userId, tier: resolved });
      } else {
        setState(prev => (prev.ownerId === userId ? prev : { ownerId: userId, tier: 'free' }));
      }

      const effective = resolved ?? 'free';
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

  // A different user than the one the tier belongs to → still loading, never
  // show the previous account's tier.
  const stale = !!userId && state.ownerId !== userId;
  const tier: SubscriptionTier = stale ? 'free' : state.tier;
  const loading = authLoading || fetching || stale;

  const isLifetime   = tier === 'lifetime';
  const isPremium    = tier === 'premium' || tier === 'lifetime';
  const isStandardOrAbove = tier === 'standard' || tier === 'premium' || tier === 'lifetime';
  const isQuestionsLimitReached = !loading && tier === 'free' && uniqueQuestionsAnswered >= FREE_QUESTION_LIMIT;

  return {
    tier,
    isLifetime,
    isPremium,
    isStandardOrAbove,
    isQuestionsLimitReached,
    uniqueQuestionsAnswered,
    // backward-compat aliases
    isTier1OrAbove: isStandardOrAbove,
    isTier2: isPremium,
    loading,
    refresh,
  };
}

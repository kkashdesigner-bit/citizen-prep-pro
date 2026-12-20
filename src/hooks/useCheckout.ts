import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { startCheckout, type CheckoutTier } from '@/lib/checkout';

type CheckoutUser = { id: string; email?: string | null };
export type CheckoutOutcome = 'leaving' | 'billing' | 'failed';

/**
 * Start Stripe Checkout with the shared rules:
 * - a user who already pays is sent to billing settings (change plan there),
 *   never to a second checkout;
 * - failures show a toast.
 * Resolves 'leaving' (on the way to Stripe), 'billing' (sent to billing
 * settings) or 'failed' (toast shown).
 */
export function useCheckout() {
  const navigate = useNavigate();
  const { t } = useLanguage();

  return useCallback(async (tier: CheckoutTier, user: CheckoutUser): Promise<CheckoutOutcome> => {
    try {
      const result = await startCheckout(tier, user);
      if (result === 'already_paying') {
        toast.info(t('checkout.alreadyPaying'));
        navigate('/settings?tab=billing');
        return 'billing';
      }
      return 'leaving';
    } catch (err) {
      console.error('[checkout]', err);
      toast.error(t('gate.checkoutError'));
      return 'failed';
    }
  }, [navigate, t]);
}

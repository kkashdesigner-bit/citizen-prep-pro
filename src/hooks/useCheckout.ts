import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { startCheckout, type CheckoutSelection } from '@/lib/checkout';

type CheckoutUser = { id: string; email?: string | null };
export type CheckoutOutcome = 'leaving' | 'billing' | 'owned' | 'failed';

/** Settings' change-plan confirmation still speaks in legacy tier names. */
const CHANGE_PARAM = { essentiel: 'standard', complet: 'premium' } as const;

/**
 * Start Stripe Checkout with the shared rules:
 * - a monthly subscriber choosing another monthly plan is sent to billing
 *   settings with the change-plan confirmation (never a second subscription);
 * - the server's refusals (has_pass, lower_level, already_lifetime…) explain
 *   what to do next;
 * - failures show a toast.
 * Resolves 'leaving' (on the way to Stripe), 'billing' (sent to billing
 * settings), 'owned' (lifetime owner: nothing to buy) or 'failed' (toast shown).
 */
export function useCheckout() {
  const navigate = useNavigate();
  const { t } = useLanguage();

  return useCallback(async (selection: CheckoutSelection, user: CheckoutUser): Promise<CheckoutOutcome> => {
    try {
      const result = await startCheckout(selection, user);
      switch (result) {
        case 'redirected':
          return 'leaving';
        case 'already_lifetime':
          toast.info(t('pricing.err.already_lifetime'));
          return 'owned';
        case 'has_subscription':
          if (selection.offer === 'monthly' && selection.level) {
            navigate(`/settings?tab=billing&change=${CHANGE_PARAM[selection.level]}`);
          } else {
            toast.info(t(selection.offer === 'lifetime' ? 'checkout.subscriberLifetime' : 'pricing.err.has_subscription'));
            navigate('/settings?tab=billing');
          }
          return 'billing';
        case 'has_pass':
        case 'lower_level':
          toast.info(t(`pricing.err.${result}`));
          navigate('/settings?tab=billing');
          return 'billing';
        default:
          // nothing_to_upgrade, invalid_offer
          toast.error(t('pricing.err.generic'));
          return 'failed';
      }
    } catch (err) {
      console.error('[checkout]', err);
      toast.error(t('gate.checkoutError'));
      return 'failed';
    }
  }, [navigate, t]);
}

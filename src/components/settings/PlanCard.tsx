import { Button } from '@/components/ui/button';
import { ArrowLeftRight, Check, Clock, Crown, ExternalLink, Infinity, Loader2, Sparkles, XCircle } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import type { SubscriptionTier } from '@/hooks/useSubscription';
import { tierLabel } from '@/lib/subscriptionTiers';
import { PRICE } from '@/lib/pricing';

/** Feature lines per tier (i18n keys). */
const TIER_FEATURES: Record<SubscriptionTier, string[]> = {
  free: ['pricing.feat.classes10', 'pricing.feat.exam1', 'gate.free.sequential'],
  standard: ['settings.feat.fullPath', 'pricing.feat.unlimited', 'pricing.feat.training'],
  premium: ['settings.feat.allStandard', 'pricing.feat.jumpClasses', 'pricing.feat.translation', 'pricing.feat.catTraining'],
  lifetime: ['settings.feat.allPremium', 'settings.feat.oneTime'],
};

const STYLE: Record<SubscriptionTier, { box: string; badge: string; icon: React.ElementType | null; iconClass: string }> = {
  free: { box: 'border-[#1764ac]/30 bg-[#1764ac]/5', badge: 'bg-[#1764ac]/10 text-[#1764ac]', icon: null, iconClass: '' },
  standard: { box: 'border-blue-300 bg-blue-50/50', badge: 'bg-blue-100 text-blue-700', icon: Sparkles, iconClass: 'text-blue-600' },
  premium: { box: 'border-amber-300 bg-amber-50/50', badge: 'bg-amber-100 text-amber-700', icon: Crown, iconClass: 'text-amber-600' },
  lifetime: { box: 'border-violet-300 bg-violet-50/50', badge: 'bg-violet-100 text-violet-700', icon: Infinity, iconClass: 'text-violet-600' },
};

export interface PlanCardProps {
  tier: SubscriptionTier;
  cancelPending: boolean;
  periodEnd: string | null;
  billingLoading: boolean;
  onManage: () => void;
  onCancel: () => void;
  onUpgrade: () => void;
  /** Switch a subscription to the other monthly plan (stripe-portal change_plan). */
  onChangePlan?: (tier: 'standard' | 'premium') => void;
  /** Account never paid through Stripe: no billing portal to open. */
  noCustomer?: boolean;
  /** Formatted trial end date, when the subscription is trialing. */
  trialEnd?: string | null;
}

export default function PlanCard({ tier, cancelPending, periodEnd, billingLoading, onManage, onCancel, onUpgrade, onChangePlan, noCustomer, trialEnd }: PlanCardProps) {
  const { t } = useLanguage();
  const style = STYLE[tier] ?? STYLE.free;
  const Icon = style.icon;
  const isSubscription = tier === 'standard' || tier === 'premium';
  const otherPlan = tier === 'standard' ? 'premium' : 'standard';
  const badge = cancelPending && isSubscription
    ? (periodEnd ? t('settings.plan.status.activeUntil').replace('{date}', periodEnd) : t('settings.plan.status.cancelPending'))
    : t('settings.plan.status.active');

  const priceLine =
    tier === 'free' ? t('settings.plan.price.free')
    : tier === 'lifetime' ? t('settings.plan.price.lifetime').replace('{price}', PRICE.lifetime)
    : t('settings.plan.price.monthly').replace('{price}', PRICE[tier]);

  return (
    <>
      <div className={`rounded-xl border-2 p-5 transition-colors ${style.box}`}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            {Icon && <Icon className={`h-6 w-6 ${style.iconClass}`} />}
            <div>
              <span className="text-lg font-bold text-[var(--dash-text)]">{tierLabel(t, tier)}</span>
              <p className="text-sm text-[var(--dash-text-muted)]">{priceLine}</p>
            </div>
          </div>
          <span className={`text-[10px] font-bold uppercase tracking-widest px-3 py-1 rounded-full ${cancelPending && isSubscription ? 'bg-orange-100 text-orange-700' : style.badge}`}>
            {badge}
          </span>
        </div>

        {cancelPending && isSubscription && (
          <div className="mt-4 flex items-start gap-3 rounded-xl border border-orange-200 bg-orange-50 p-4">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-100">
              <Clock className="h-4 w-4 text-orange-600" />
            </div>
            <div>
              <p className="text-sm font-bold text-orange-800">{t('settings.plan.cancelScheduled')}</p>
              <p className="text-xs text-orange-600 mt-0.5">
                {t('settings.plan.cancelScheduledDesc').replace('{date}', periodEnd || t('settings.plan.periodEndFallback'))}
              </p>
            </div>
          </div>
        )}

        {trialEnd && isSubscription && !cancelPending && (
          <p className="mt-3 text-sm font-semibold text-[var(--dash-text)]">{t('settings.plan.trialUntil').replace('{date}', trialEnd)}</p>
        )}

        <ul className="mt-4 space-y-2">
          {(TIER_FEATURES[tier] ?? TIER_FEATURES.free).map((f) => (
            <li key={f} className="flex items-center gap-2 text-sm text-[var(--dash-text)]">
              <Check className="h-4 w-4 text-green-500 shrink-0" /> {t(f)}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6 flex flex-col sm:flex-row gap-3">
        {tier === 'free' && (
          <Button onClick={onUpgrade}
            className="flex-1 bg-gradient-to-r from-[#0055A4] to-[#1B6ED6] hover:from-[#1B6ED6] hover:to-[#0055A4] text-white font-bold rounded-xl h-11 shadow-[0_4px_14px_rgba(0,85,164,0.25)] transition-all gap-2">
            <Crown className="h-4 w-4" /> {t('settings.plan.upgrade')}
          </Button>
        )}
        {tier === 'lifetime' && (
          <p className="text-sm text-[var(--dash-text-muted)]">{t('settings.plan.lifetimeNote')}</p>
        )}
        {isSubscription && !cancelPending && onChangePlan && (
          <Button onClick={() => onChangePlan(otherPlan)} variant="outline"
            className="flex-1 border-[#0055A4]/30 text-[#0055A4] hover:bg-[#0055A4]/5 font-bold rounded-xl h-11 transition-all gap-2">
            <ArrowLeftRight className="h-4 w-4" /> {t(`settings.plan.changeTo.${otherPlan}`)}
          </Button>
        )}
        {isSubscription && !noCustomer && (
          <Button onClick={onManage} disabled={billingLoading}
            className="flex-1 bg-[#0055A4] hover:bg-[#1B6ED6] text-white font-bold rounded-xl h-11 shadow-[0_4px_14px_rgba(0,85,164,0.25)] transition-all gap-2">
            {billingLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
            {t('settings.plan.manageBilling')}
          </Button>
        )}
        {isSubscription && !cancelPending && (
          <Button onClick={onCancel} variant="outline"
            className="flex-1 border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700 font-bold rounded-xl h-11 transition-all gap-2">
            <XCircle className="h-4 w-4" /> {t('settings.plan.cancel')}
          </Button>
        )}
      </div>
    </>
  );
}

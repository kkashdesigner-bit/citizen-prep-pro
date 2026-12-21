import { Button } from '@/components/ui/button';
import { Check, Clock, Crown, ExternalLink, Infinity as InfinityIcon, Languages, Loader2, Sparkles, XCircle } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import type { AccessLevel } from '@/hooks/useSubscription';
import { levelLabel } from '@/lib/subscriptionTiers';
import { PRICES, SOLD, formatEur, type Level } from '@/lib/pricing';
import type { CheckoutOffer, CheckoutSelection } from '@/lib/checkout';
import AccessChip from '@/components/AccessChip';
import type { AccessKind } from '@/hooks/useAccessKind';
import ConsentNotice from '@/components/pricing/ConsentNotice';

/** How the user pays for their access (decided by useAccessKind, see there). */
export type PlanKind = AccessKind;

type StyleKey = AccessLevel | 'lifetime';

/** What each level includes (display; Essentiel is a legacy level, no longer sold). */
const LEVEL_FEATURES: Record<Level, string[]> = {
  complet: ['pricing.feat.unlimited', 'settings.feat.fullPath', 'pricing.feat.catTraining', 'pricing.feat.translation'],
  essentiel: ['pricing.feat.unlimited', 'settings.feat.fullPath', 'pricing.feat.training', 'pricing.feat.progress'],
};

const FEATURES: Record<StyleKey, string[]> = {
  free: ['pricing.feat.classes10', 'pricing.feat.exam1', 'gate.free.sequential'],
  essentiel: LEVEL_FEATURES.essentiel,
  complet: LEVEL_FEATURES.complet,
  lifetime: [...LEVEL_FEATURES.complet, 'settings.feat.oneTime'],
};

const STYLE: Record<StyleKey, { box: string; badge: string; icon: React.ElementType | null; iconClass: string }> = {
  free: { box: 'border-[#1764ac]/30 bg-[#1764ac]/5', badge: 'bg-[#1764ac]/10 text-[#1764ac]', icon: null, iconClass: '' },
  essentiel: { box: 'border-blue-300 bg-blue-50/50', badge: 'bg-blue-100 text-blue-700', icon: Sparkles, iconClass: 'text-blue-600' },
  complet: { box: 'border-amber-300 bg-amber-50/50', badge: 'bg-amber-100 text-amber-700', icon: Crown, iconClass: 'text-amber-600' },
  lifetime: { box: 'border-violet-300 bg-violet-50/50', badge: 'bg-violet-100 text-violet-700', icon: InfinityIcon, iconClass: 'text-violet-600' },
};

export interface PlanCardProps {
  level: AccessLevel;
  kind: PlanKind;
  /** Exam date (yyyy-mm-dd) for the pass end-vs-exam check. */
  examDate?: string | null;
  cancelPending: boolean;
  /** Formatted subscription period end (renewal date, or end after cancellation). */
  periodEnd: string | null;
  billingLoading: boolean;
  onManage: () => void;
  onCancel: () => void;
  /** Buy through Stripe Checkout (translation add-on, extension, lifetime). Always Complet. */
  onCheckout: (selection: CheckoutSelection) => void;
  /** Offer being processed by onCheckout: its button spins, checkout buttons are disabled. */
  busyOffer?: CheckoutOffer | null;
  /** Account never paid through Stripe: no billing portal to open. */
  noCustomer?: boolean;
  /** Formatted trial end date, when the subscription is trialing. */
  trialEnd?: string | null;
}

const BTN = 'w-full font-bold rounded-xl h-11 transition-all gap-2';

export default function PlanCard({
  level, kind, examDate, cancelPending, periodEnd, billingLoading, onManage, onCancel,
  onCheckout, busyOffer = null, noCustomer, trialEnd,
}: PlanCardProps) {
  const { t, language } = useLanguage();
  const styleKey: StyleKey = kind === 'lifetime' ? 'lifetime' : level;
  const style = STYLE[styleKey] ?? STYLE.free;
  const Icon = style.icon;
  const monthly = kind === 'monthly';
  const paidLevel: Level | null = level === 'free' ? null : level;
  const lifetimePrice = formatEur(SOLD.lifetime, language);
  // Legacy Essentiel (monthly or pass): translation is added by buying the Complet 3-month pass.
  const addTranslation = level === 'essentiel' && (monthly || kind === 'pass');

  const badge = cancelPending && monthly
    ? (periodEnd ? t('settings.plan.status.activeUntil').replace('{date}', periodEnd) : t('settings.plan.status.cancelPending'))
    : t('settings.plan.status.active');

  const priceLine =
    kind === 'free' ? t('settings.plan.price.free')
    : kind === 'lifetime' ? t('settings.plan.price.oneTime').replace('{price}', lifetimePrice)
    // Legacy Essentiel keeps its old price line: read from PRICES, not SOLD.
    : kind === 'monthly' && paidLevel ? t('settings.plan.perMonth').replace('{price}', formatEur(PRICES[paidLevel].monthly, language))
    : kind === 'pass' ? t('settings.plan.passLine')
    : null;

  const spinner = (offer: CheckoutOffer) => busyOffer === offer
    ? <Loader2 className="h-4 w-4 animate-spin" />
    : null;

  return (
    <>
      <div className={`rounded-xl border-2 p-5 transition-colors ${style.box}`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {Icon && <Icon className={`h-6 w-6 shrink-0 ${style.iconClass}`} />}
            <div className="min-w-0">
              <span className="text-lg font-bold text-[var(--dash-text)]">{levelLabel(t, level, kind === 'lifetime')}</span>
              {priceLine && <p className="text-sm text-[var(--dash-text-muted)]">{priceLine}</p>}
            </div>
          </div>
          {kind !== 'free' && kind !== 'unknown' && (
            <span className={`shrink-0 text-[10px] font-bold uppercase tracking-widest px-3 py-1 rounded-full ${cancelPending && monthly ? 'bg-orange-100 text-orange-700' : style.badge}`}>
              {badge}
            </span>
          )}
        </div>

        {kind === 'pass' && (
          // Once, above every purchase on a pass: the extension, the translation add-on, lifetime.
          <ConsentNotice className="mt-4 text-[var(--dash-text-muted)]" />
        )}

        {kind === 'pass' && (
          <AccessChip kind={kind} examDate={examDate} onExtend={onCheckout} busyOffer={busyOffer} showConsent={false} showCancelLink={false} className="mt-4" />
        )}

        {monthly && cancelPending && (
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

        {monthly && !cancelPending && trialEnd && (
          <p className="mt-3 text-sm font-semibold text-[var(--dash-text)]">{t('settings.plan.trialUntil').replace('{date}', trialEnd)}</p>
        )}
        {monthly && !cancelPending && !trialEnd && periodEnd && (
          <p className="mt-3 text-sm font-semibold text-[var(--dash-text)]">{t('settings.plan.renewsOn').replace('{date}', periodEnd)}</p>
        )}

        <ul className="mt-4 space-y-2">
          {(FEATURES[styleKey] ?? FEATURES.free).map((f) => (
            <li key={f} className="flex items-center gap-2 text-sm text-[var(--dash-text)]">
              <Check className="h-4 w-4 text-green-500 shrink-0" /> {t(f)}
            </li>
          ))}
        </ul>
      </div>

      {monthly && (
        // Above the button group: the translation add-on and lifetime purchases.
        <ConsentNotice className="mt-6 text-[var(--dash-text-muted)]" />
      )}

      <div className={`${monthly ? 'mt-3' : 'mt-6'} grid grid-cols-1 sm:grid-cols-2 items-start gap-3`}>
        {kind === 'lifetime' && (
          <p className="text-sm text-[var(--dash-text-muted)] sm:col-span-2">{t('settings.plan.lifetimeNote')}</p>
        )}

        {addTranslation && (
          <Button onClick={() => onCheckout({ level: 'complet', offer: 'pass_3m' })} disabled={!!busyOffer}
            className={`${BTN} bg-[#0055A4] hover:bg-[#1B6ED6] text-white shadow-[0_4px_14px_rgba(0,85,164,0.25)]`}>
            {spinner('pass_3m') ?? <Languages className="h-4 w-4" />}
            {t('settings.plan.addTranslation')}
          </Button>
        )}

        {(monthly || kind === 'pass') && (
          // The note belongs to the lifetime purchase only, so it sits under that button.
          <div className="flex flex-col gap-1.5">
            <Button onClick={() => onCheckout({ level: 'complet', offer: 'lifetime' })} disabled={!!busyOffer} variant="outline"
              className={`${BTN} border-violet-300 text-violet-700 hover:bg-violet-50`}>
              {spinner('lifetime') ?? <InfinityIcon className="h-4 w-4" />}
              {t('settings.plan.buyLifetime').replace('{price}', lifetimePrice)}
            </Button>
            {monthly && (
              <p className="text-xs text-[var(--dash-text-muted)]">{t('settings.plan.lifetimeStopsMonthly')}</p>
            )}
          </div>
        )}

        {monthly && !noCustomer && (
          <Button onClick={onManage} disabled={billingLoading}
            className={`${BTN} bg-[#0055A4] hover:bg-[#1B6ED6] text-white shadow-[0_4px_14px_rgba(0,85,164,0.25)]`}>
            {billingLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
            {t('settings.plan.manageBilling')}
          </Button>
        )}

        {monthly && !cancelPending && (
          <Button onClick={onCancel} variant="outline"
            className={`${BTN} border-red-200 text-red-600 hover:bg-red-50 hover:text-red-700`}>
            <XCircle className="h-4 w-4" /> {t('settings.plan.cancel')}
          </Button>
        )}
      </div>
    </>
  );
}

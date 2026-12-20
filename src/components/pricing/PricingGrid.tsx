import { useId, useState } from 'react';
import { ArrowRight, Check, CreditCard, Gift, Infinity as InfinityIcon, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSubscription } from '@/hooks/useSubscription';
import { PRICES, formatEur, formatLongDate, perMonthCents, type Level, type Offer } from '@/lib/pricing';
import { daysUntilExam, recommendedOffer } from '@/lib/recommend';
import { levelLabel } from '@/lib/subscriptionTiers';
import { track } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import type { CheckoutOffer } from '@/lib/checkout';
import ConsentNotice from '@/components/pricing/ConsentNotice';

export type PlanSelection = { level: Level; offer: Offer };

type CardOffer = 'monthly' | 'pass_3m' | 'pass_exam';
const CARD_OFFERS: CardOffer[] = ['monthly', 'pass_3m', 'pass_exam'];

/** What each level includes (i18n keys of features that exist today). */
export const LEVEL_FEATURES: Record<Level, string[]> = {
  complet: ['pricing.feat.unlimited', 'settings.feat.fullPath', 'pricing.feat.catTraining', 'pricing.feat.translation'],
  essentiel: ['pricing.feat.unlimited', 'settings.feat.fullPath', 'pricing.feat.training', 'pricing.feat.progress'],
};

interface PricingGridProps {
  onSelect: (selection: PlanSelection) => void;
  /** Level shown first (Complet unless said otherwise). */
  defaultLevel?: Level;
  /** Level the blocked feature needs: 'complet' hides the Essentiel switch. */
  requiredLevel?: Level;
  /** Offer currently being processed: its button spins, all are disabled. */
  busyOffer?: CheckoutOffer | null;
  /** 'stack' keeps the cards in one column (narrow containers). */
  layout?: 'row' | 'stack';
  /** Exam date (yyyy-mm-dd): highlights the offer that fits the time left. */
  examDate?: string | null;
  className?: string;
}

/**
 * Pricing v2 offer grid: Mensuel / Pass 3 mois / Jusqu'à l'examen for the
 * chosen level (Complet by default, Essentiel through the switch), plus the
 * lifetime banner. Display prices only — Stripe holds the real ones.
 */
export default function PricingGrid({
  onSelect, defaultLevel = 'complet', requiredLevel, busyOffer = null, layout = 'row', examDate = null, className,
}: PricingGridProps) {
  const { t, language } = useLanguage();
  const { isComplet, isLifetime, loading } = useSubscription();
  const switchId = useId();
  const [level, setLevel] = useState<Level>(requiredLevel === 'complet' ? 'complet' : defaultLevel);

  // Until access is known, show nothing rather than offers a lifetime owner
  // would briefly see.
  if (loading) return null;

  if (isLifetime) {
    return (
      <Card className={cn('flex items-center gap-4 rounded-2xl border-emerald-200 bg-emerald-50 p-5 text-slate-900', className)}>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
          <InfinityIcon className="h-5 w-5" />
        </span>
        <div>
          <p className="font-bold">{t('pricing.lifetime.active')}</p>
          <p className="text-sm text-slate-600">{t('pricing.lifetime.activeDesc')}</p>
        </div>
      </Card>
    );
  }

  // Essentiel is never offered when the feature needs Complet, nor to a Complet user.
  const showSwitch = requiredLevel !== 'complet' && !isComplet;
  const shownLevel: Level = showSwitch ? level : 'complet';
  const busy = busyOffer !== null;

  // One highlighted card: the offer that fits the exam date when there is a
  // future one, otherwise the 3-month pass as "most chosen".
  const today = new Date();
  const days = daysUntilExam(examDate, today);
  const fromExam = days !== null && days >= 0;
  const highlight = recommendedOffer(examDate, today);
  const [ey, em, ed] = fromExam ? examDate.split('-').map(Number) : [];
  const badgeText = fromExam
    ? t('pricing.badge.recommended').replace('{date}', formatLongDate(new Date(ey, em - 1, ed), language))
    : t('pricing.badge.popular');

  const select = (selection: PlanSelection) => {
    const recommended = fromExam && selection.offer === highlight ? 'yes' : 'no';
    track('plan_selected', { level: selection.level, offer: selection.offer, recommended });
    onSelect(selection);
  };

  const price = (cents: number) => formatEur(cents, language);

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-col items-center gap-2 text-center">
        <p className="text-sm font-bold text-slate-900">{levelLabel(t, shownLevel)}</p>
        <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1">
          {LEVEL_FEATURES[shownLevel].map((key) => (
            <li key={key} className="flex items-center gap-1 text-xs text-slate-600">
              <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              {t(key)}
            </li>
          ))}
        </ul>
        {showSwitch && (
          <div className="mt-1 flex items-center gap-2">
            <Switch
              id={switchId}
              checked={level === 'essentiel'}
              onCheckedChange={(on) => setLevel(on ? 'essentiel' : 'complet')}
            />
            <Label htmlFor={switchId} className="cursor-pointer text-xs font-semibold text-slate-600">
              {t('pricing.switch')}
            </Label>
          </div>
        )}
      </div>

      <ConsentNotice className="text-center text-slate-500" />

      <div className={cn('grid gap-4 pt-2', layout === 'stack' ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-3')}>
        {CARD_OFFERS.map((offer) => {
          const highlighted = offer === highlight;
          const perMonth = perMonthCents(offer, shownLevel);
          return (
            <Card
              key={offer}
              data-testid={`plan-${offer}`}
              className={cn(
                'relative flex flex-col rounded-2xl bg-white p-5 text-slate-900 shadow-sm',
                highlighted ? 'border-2 border-[#0055A4] shadow-[0_10px_30px_-12px_rgba(0,85,164,0.45)]' : 'border-slate-200',
              )}
            >
              {highlighted && (
                <Badge className={cn(
                  'absolute -top-3 left-1/2 -translate-x-1/2 border-0 bg-[#0055A4] text-white hover:bg-[#0055A4]',
                  fromExam ? 'w-max max-w-[calc(100%-1.5rem)] justify-center text-center leading-tight' : 'whitespace-nowrap',
                )}>
                  {badgeText}
                </Badge>
              )}
              <p className="text-xs font-extrabold uppercase tracking-wide text-slate-500">{t(`pricing.offer.${offer}`)}</p>
              <div className="mt-2 flex items-baseline gap-1">
                <span data-testid="price" className="text-3xl font-black text-slate-900">{price(PRICES[shownLevel][offer])}</span>
                {offer === 'monthly' && <span className="text-sm font-semibold text-slate-500">{t('pricing.period.month')}</span>}
              </div>
              <div className="mt-2 mb-4 flex-1 space-y-1 text-xs text-slate-600">
                {offer === 'monthly' ? (
                  <>
                    <p>{t('pricing.monthly.note')}</p>
                    <p className="flex items-center gap-1 font-semibold text-emerald-700">
                      <Gift className="h-3.5 w-3.5 shrink-0" />
                      {t('pricing.trial')}
                    </p>
                  </>
                ) : (
                  <>
                    {perMonth !== null && (
                      <p className="font-semibold text-slate-700">{t('pricing.perMonth').replace('{price}', price(perMonth))}</p>
                    )}
                    {offer === 'pass_exam' && <p>{t('pricing.pass_exam.cover')}</p>}
                    <p>{t('pricing.pass.oneTime')}</p>
                  </>
                )}
              </div>
              <Button
                disabled={busy}
                onClick={() => select({ level: shownLevel, offer })}
                className={cn(
                  'h-11 w-full rounded-xl font-bold',
                  highlighted ? 'bg-[#0055A4] text-white hover:bg-[#1B6ED6]' : 'bg-slate-900 text-white hover:bg-slate-800',
                )}
              >
                {busyOffer === offer ? <Loader2 className="h-4 w-4 animate-spin" /> : t('pricing.choose')}
              </Button>
            </Card>
          );
        })}
      </div>

      <button
        type="button"
        data-testid="plan-lifetime"
        disabled={busy}
        onClick={() => select({ level: 'complet', offer: 'lifetime' })}
        className="flex w-full items-center gap-3 rounded-2xl bg-slate-900 px-5 py-4 text-start text-white shadow-lg transition-colors hover:bg-slate-800 disabled:opacity-60"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10">
          {busyOffer === 'lifetime' ? <Loader2 className="h-4 w-4 animate-spin" /> : <InfinityIcon className="h-4 w-4" />}
        </span>
        <span className="flex-1 text-sm font-bold">{t('pricing.lifetime.banner')}</span>
        <ArrowRight className="h-4 w-4 shrink-0 rtl:rotate-180" />
      </button>

      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
        <p className="text-xs text-slate-500">{t('pricing.ttc')}</p>
        <p data-testid="payment-methods" className="flex items-center gap-1.5 text-xs text-slate-500">
          <CreditCard className="h-3.5 w-3.5 shrink-0" aria-hidden />
          {t('pricing.payment.methods')}
        </p>
      </div>
    </div>
  );
}

import { CreditCard, Infinity as InfinityIcon, Loader2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSubscription } from '@/hooks/useSubscription';
import { SOLD, formatEur, formatLongDate } from '@/lib/pricing';
import { daysUntilExam, recommendedOffer } from '@/lib/recommend';
import { normalizeExamDate } from '@/lib/examDateParse';
import { track } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import type { CheckoutOffer } from '@/lib/checkout';
import ConsentNotice from '@/components/pricing/ConsentNotice';

/** The offers sold on the grid. Only Complet is sold. */
export type GridOffer = 'monthly' | 'pass_3m' | 'lifetime';
export type PlanSelection = { level: 'complet'; offer: GridOffer };

const CARDS: { offer: GridOffer; title: string; line: string }[] = [
  { offer: 'monthly', title: 'pricing.monthly.title', line: 'pricing.monthly.line' },
  { offer: 'pass_3m', title: 'pricing.pass3.title', line: 'pricing.pass3.line' },
  { offer: 'lifetime', title: 'pricing.lifetime.title', line: 'pricing.lifetime.line' },
];

interface PricingGridProps {
  onSelect: (selection: PlanSelection) => void;
  /** Offer currently being processed: its button spins, all are disabled. */
  busyOffer?: CheckoutOffer | null;
  /** 'stack' keeps the cards in one column (narrow containers). */
  layout?: 'row' | 'stack';
  /** Exam date (yyyy-mm-dd): highlights the offer that fits the time left. */
  examDate?: string | null;
  className?: string;
}

/**
 * Pricing grid: the three Complet offers (Mensuel, Pass 3 mois, À vie).
 * Display prices come from SOLD — Stripe holds the real ones.
 */
export default function PricingGrid({
  onSelect, busyOffer = null, layout = 'row', examDate = null, className,
}: PricingGridProps) {
  const { t, language } = useLanguage();
  const { isLifetime, loading } = useSubscription();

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

  const busy = busyOffer !== null;

  // One highlighted card: the offer that fits the exam date when there is a
  // future one, otherwise the 3-month pass as "most chosen".
  const today = new Date();
  const days = daysUntilExam(examDate, today);
  const fromExam = days !== null && days >= 0;
  const highlight = recommendedOffer(examDate, today);
  const [ey, em, ed] = fromExam ? normalizeExamDate(examDate)!.split('-').map(Number) : [];
  const badgeText = fromExam
    ? t('pricing.badge.recommended').replace('{date}', formatLongDate(new Date(ey, em - 1, ed), language))
    : t('pricing.badge.popular');

  const select = (offer: GridOffer) => {
    const recommended = fromExam && offer === highlight ? 'yes' : 'no';
    track('plan_selected', { level: 'complet', offer, recommended });
    onSelect({ level: 'complet', offer });
  };

  return (
    <div className={cn('space-y-4', className)}>
      <p className="text-center text-sm font-bold text-slate-900">{t('pricing.allIncluded')}</p>

      <ConsentNotice className="text-center text-slate-500" />

      <div className={cn('grid gap-4', fromExam ? 'pt-5' : 'pt-2', layout === 'stack' ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-3')}>
        {CARDS.map(({ offer, title, line }) => {
          const highlighted = offer === highlight;
          return (
            <Card
              key={offer}
              data-testid={`plan-${offer}`}
              data-highlighted={highlighted ? 'true' : undefined}
              className={cn(
                'relative flex flex-col rounded-2xl border-2 bg-white p-5 text-slate-900 shadow-sm',
                highlighted ? 'border-[#0055A4] shadow-[0_10px_30px_-12px_rgba(0,85,164,0.45)]' : 'border-slate-200',
                // A two-line exam badge sits on the top border: leave room under it.
                highlighted && fromExam && 'pt-8',
              )}
            >
              {highlighted && (
                <Badge className={cn(
                  'absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 border-0 bg-[#0055A4] text-white hover:bg-[#0055A4]',
                  fromExam ? 'w-max max-w-[calc(100%-1.5rem)] justify-center text-center leading-tight' : 'whitespace-nowrap',
                )}>
                  {badgeText}
                </Badge>
              )}
              <p className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-slate-500">
                {offer === 'lifetime' && <InfinityIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />}
                {t(title)}
              </p>
              <div className="mt-2 flex items-baseline gap-1">
                <span data-testid="price" className="text-3xl font-black text-slate-900">{formatEur(SOLD[offer], language)}</span>
                {offer === 'monthly' && <span className="text-sm font-semibold text-slate-500">{t('pricing.period.month')}</span>}
              </div>
              <p className="mt-2 mb-4 flex-1 text-xs text-slate-600">{t(line)}</p>
              <Button
                disabled={busy}
                onClick={() => select(offer)}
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

import { Link } from 'react-router-dom';
import { AlertTriangle, CalendarCheck, Clock, Infinity as InfinityIcon, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSubscription } from '@/hooks/useSubscription';
import { usePlanCheckout } from '@/hooks/usePlanCheckout';
import { SOLD, formatEur, formatLongDate } from '@/lib/pricing';
import { track } from '@/lib/analytics';
import { cn } from '@/lib/utils';
import { SETTINGS_CANCEL_PATH } from '@/lib/settingsTabs';
import type { AccessKind } from '@/hooks/useAccessKind';
import type { CheckoutOffer, CheckoutSelection } from '@/lib/checkout';
import ConsentNotice from '@/components/pricing/ConsentNotice';
import { normalizeExamDate } from '@/lib/examDateParse';

const DAY_MS = 24 * 60 * 60 * 1000;
/** "Ending soon" window: the one-month extension is offered from here on. */
const ENDING_SOON_DAYS = 7;

interface AccessChipProps {
  /** How the access is paid (useAccessKind). Pass messaging only for 'pass'. */
  kind: AccessKind;
  /** Exam date (yyyy-mm-dd) from user_profile.exam_date, if known. */
  examDate?: string | null;
  className?: string;
  /**
   * Shared checkout (Settings): when given, the extension goes through this
   * handler and `busyOffer` (any offer in progress) disables the button, so
   * one click elsewhere on the page blocks this one too. Without it the chip
   * runs its own checkout (dashboard).
   */
  onExtend?: (selection: CheckoutSelection) => void;
  busyOffer?: CheckoutOffer | null;
  /**
   * Show the withdrawal-right consent next to the Prolonger button (default:
   * yes, for the dashboard). Settings passes false: its card shows it once.
   */
  showConsent?: boolean;
  /**
   * Monthly only: the subscription is set to end at the period end (no
   * renewal) → "Actif jusqu'au {date}" and no cancel link.
   */
  cancelPending?: boolean;
  /** Monthly only: the billing period end (stripe-portal); falls back to accessUntil. */
  periodEnd?: Date | null;
  /**
   * Monthly only: a small "Résilier" link to the cancel confirmation in
   * Settings (default: yes, for the dashboard). Settings passes false: its
   * card has the cancel button already.
   */
  showCancelLink?: boolean;
}

/**
 * How long the user's paid access lasts, read from get_my_access:
 * - lifetime → "Accès à vie";
 * - monthly → "Renouvellement le {date}" (next renewal; the subscription
 *   renews every month until cancelled, whatever the exam date) with a
 *   "Résilier" link, or "Actif jusqu'au {date}" once a cancellation is pending;
 * - pass → "Accès jusqu'au {date}", plus, while the pass is running, a
 *   warning when it ends before the exam and an extension button (Stripe
 *   Checkout, Complet 'extension' at every level — only Complet is sold) when
 *   it ends before the exam or within 7 days, with the consent line;
 * - unknown → "Accès jusqu'au {date}" only.
 * Free users see nothing.
 */
export default function AccessChip({
  kind, examDate, className, onExtend, busyOffer: sharedBusy = null, showConsent = true,
  cancelPending = false, periodEnd = null, showCancelLink = true,
}: AccessChipProps) {
  const { t, language } = useLanguage();
  const { level, accessUntil, isLifetime, loading } = useSubscription();
  const own = usePlanCheckout();
  const choose = onExtend ?? own.choose;
  const busyOffer = onExtend ? sharedBusy : own.busyOffer;

  if (loading || level === 'free') return null;

  // rounded-2xl rather than a full pill: the warning chip wraps to two lines on narrow screens.
  const pill = 'inline-flex flex-wrap items-center gap-2 rounded-2xl border px-3 py-1.5 text-xs font-semibold';

  if (isLifetime || kind === 'lifetime') {
    return (
      <span className={cn(pill, 'border-emerald-200 bg-emerald-50 text-emerald-800', className)}>
        <InfinityIcon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {t('access.chip.lifetime')}
      </span>
    );
  }
  if (kind === 'monthly') {
    const end = periodEnd ?? accessUntil;
    if (!end) return null;
    const text = t(cancelPending ? 'access.chip.activeUntil' : 'access.chip.renews')
      .replace('{date}', formatLongDate(end, language));
    return (
      <span className={cn(pill, 'border-slate-200 bg-white text-slate-700', className)}>
        <CalendarCheck className="h-3.5 w-3.5 shrink-0 text-[#0055A4]" aria-hidden />
        <span>{text}</span>
        {!cancelPending && showCancelLink && (
          <Link
            to={SETTINGS_CANCEL_PATH}
            className="font-semibold text-slate-500 underline underline-offset-2 hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0055A4]/40 rounded"
          >
            {t('access.chip.cancel')}
          </Link>
        )}
      </span>
    );
  }
  if (!accessUntil) return null;

  const formatted = formatLongDate(accessUntil, language);
  const dateText = <span>{t('access.chip.until').replace('{date}', formatted)}</span>;
  const plain = (
    <span className={cn(pill, 'border-slate-200 bg-white text-slate-700', className)}>
      <CalendarCheck className="h-3.5 w-3.5 shrink-0 text-[#0055A4]" aria-hidden />
      {dateText}
    </span>
  );

  // Extension and "ends before the exam" are pass-only, and only while it runs.
  if (kind !== 'pass') return plain;
  const now = Date.now();
  const leftMs = accessUntil.getTime() - now;
  if (leftMs <= 0) return plain;

  const endingSoon = leftMs <= ENDING_SOON_DAYS * DAY_MS;
  const readable = normalizeExamDate(examDate);
  const exam = readable ? new Date(`${readable}T00:00:00`) : null;
  const examKnown = !!exam && !Number.isNaN(exam.getTime()) && exam.getTime() > now;
  const endsBeforeExam = examKnown && accessUntil.getTime() < exam.getTime();
  if (!endsBeforeExam && !endingSoon) return plain;

  const extend = () => {
    track('pass_extended', { level });
    void choose({ level: 'complet', offer: 'extension' });
  };
  const extendLabel = endingSoon
    ? t('access.chip.extendMonth').replace('{price}', formatEur(SOLD.extension, language))
    : t('access.chip.extend');
  const extendButton = (
    <Button
      type="button"
      size="sm"
      onClick={extend}
      disabled={!!busyOffer}
      className="h-7 rounded-full bg-[#0055A4] px-3 text-xs font-bold text-white hover:bg-[#1B6ED6]"
    >
      {busyOffer === 'extension' && <Loader2 className="me-1 h-3.5 w-3.5 animate-spin" aria-hidden />}
      {extendLabel}
    </Button>
  );

  const chip = endsBeforeExam ? (
    <span role="status" className={cn(pill, 'border-amber-300 bg-amber-50 text-amber-900', !showConsent && className)}>
      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{t('access.chip.endsBeforeExam')}</span>
      {dateText}
      {extendButton}
    </span>
  ) : (
    <span className={cn(pill, 'border-amber-200 bg-white text-slate-800', !showConsent && className)}>
      <Clock className="h-3.5 w-3.5 shrink-0 text-amber-600" aria-hidden />
      {dateText}
      {extendButton}
    </span>
  );

  if (!showConsent) return chip;
  // Buying the extension waives the withdrawal right: say so next to the button.
  return (
    <div className={cn('flex flex-col items-start gap-1.5', className)}>
      {chip}
      <ConsentNotice className="text-current opacity-80" />
    </div>
  );
}

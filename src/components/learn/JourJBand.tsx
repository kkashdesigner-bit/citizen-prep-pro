import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { CalendarDays, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';
import AccessChip from '@/components/AccessChip';
import { useAccessKind } from '@/hooks/useAccessKind';
import { scheduledEnd } from '@/lib/billing';
import { normalizeExamDate } from '@/lib/examDateParse';

interface JourJBandProps {
  /** ISO date (yyyy-mm-dd) from user_profile.exam_date, or null if not set */
  examDate: string | null;
  /** 0–100 readiness estimate, or null when there is no mock-exam data yet */
  readiness: number | null;
  /** Save the picked date, or clear it with null. */
  onSaveDate: (isoDate: string | null) => Promise<void> | void;
}

const R = 34;
const CIRC = 2 * Math.PI * R;

/**
 * The dashboard hero: everything organized around the user's own exam date.
 * Shows J−n countdown + an animated readiness ring against the 80% pass bar.
 * Falls back to an inline date picker when no date is set (honest urgency —
 * the prefecture's clock, never a manufactured one).
 */
export default function JourJBand({ examDate, readiness, onSaveDate }: JourJBandProps) {
  const { t, language } = useLanguage();
  // Billing details (renewal date, pending cancellation) are only fetched for
  // a monthly subscriber; free, pass and lifetime users make no extra call.
  const { kind: accessKind, billing, billingLoading } = useAccessKind({ billing: true });
  const end = scheduledEnd(billing);
  const periodEnd = end.date ? new Date(end.date * 1000) : null;
  const [dateInput, setDateInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [displayed, setDisplayed] = useState(0);

  // Count-up animation for the readiness number (cubic ease-out, ~0.9s)
  useEffect(() => {
    if (readiness == null) return;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      setDisplayed(Math.round(readiness * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [readiness]);

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const readable = normalizeExamDate(examDate);
  const exam = readable ? new Date(`${readable}T00:00:00`) : null;
  const days = exam ? Math.round((exam.getTime() - today.getTime()) / 86400000) : null;
  const hasFutureDate = days !== null && days >= 0;
  const dateLabel = exam && hasFutureDate
    ? exam.toLocaleDateString(language, { day: 'numeric', month: 'long', year: 'numeric' })
    : null;

  const handleSave = async () => {
    if (!dateInput) return;
    setSaving(true);
    try {
      await onSaveDate(dateInput);
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    try {
      await onSaveDate(null);
      setDateInput('');
    } finally {
      setSaving(false);
    }
  };

  const clearButton = examDate ? (
    <button
      type="button"
      onClick={handleClear}
      disabled={saving}
      className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-white/80 underline-offset-2 hover:text-white hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-50"
    >
      <X className="h-3.5 w-3.5 shrink-0" aria-hidden />
      {t('jourj.clearDate')}
    </button>
  ) : null;

  const pct = Math.min(readiness ?? 0, 100);

  return (
    <div className="relative mb-4 overflow-hidden rounded-2xl bg-[#0055A4] text-white shadow-[0_8px_30px_-12px_rgba(0,85,164,0.45)] sm:mb-6">
      {/* Tricolor hairline — same signature as the dashboard cards */}
      <div aria-hidden className="absolute top-0 inset-x-0 h-[3px] bg-gradient-to-r from-[#0055A4] via-white to-[#EF4135] opacity-80" />
      {/* Concentric-arc motif */}
      <svg aria-hidden className="absolute -right-10 -top-10 h-48 w-48 opacity-10" viewBox="0 0 100 100" fill="none">
        <circle cx="50" cy="50" r="20" stroke="white" strokeWidth="1" />
        <circle cx="50" cy="50" r="32" stroke="white" strokeWidth="1" />
        <circle cx="50" cy="50" r="44" stroke="white" strokeWidth="1" />
      </svg>

      <div className="relative flex items-center gap-4 p-4 sm:gap-6 sm:p-5">
        {/* Readiness ring with the 80% goal notch */}
        <div
          className="relative h-[88px] w-[88px] shrink-0"
          role="img"
          aria-label={`${t('jourj.readiness')} ${readiness ?? 0}%`}
        >
          <svg viewBox="0 0 84 84" className="h-full w-full -rotate-90">
            <circle cx="42" cy="42" r={R} fill="none" stroke="rgba(255,255,255,0.2)" strokeWidth="7" />
            {readiness != null && (
              <motion.circle
                cx="42"
                cy="42"
                r={R}
                fill="none"
                stroke="white"
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={CIRC}
                initial={{ strokeDashoffset: CIRC }}
                animate={{ strokeDashoffset: CIRC * (1 - pct / 100) }}
                transition={{ duration: 0.9, ease: 'easeOut' }}
              />
            )}
            <line
              x1="42" y1="4" x2="42" y2="12"
              stroke="#EF4135" strokeWidth="3" strokeLinecap="round"
              transform="rotate(288 42 42)"
            />
          </svg>
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="text-xl font-extrabold tabular-nums">
              {readiness == null ? '—' : `${displayed}%`}
            </span>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[10px] font-bold uppercase tracking-widest text-white/70 sm:text-xs">
            {t('jourj.title')}
          </p>
          {hasFutureDate ? (
            <>
              <p className="text-2xl font-extrabold tracking-tight tabular-nums sm:text-3xl">
                {days === 0 ? t('jourj.today') : `J−${days}`}
              </p>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2">
                <p className="truncate text-xs text-white/80 sm:text-sm">{dateLabel}</p>
                {clearButton}
              </div>
              <p className="mt-0.5 text-[11px] text-white/70 sm:text-xs">
                {readiness == null
                  ? t('jourj.noData')
                  : `${t('jourj.readiness')} ${readiness}% · ${t('jourj.goal')}`}
              </p>
            </>
          ) : (
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <CalendarDays className="h-4 w-4 shrink-0 text-white/80" aria-hidden />
              <label htmlFor="jourj-date" className="text-sm font-semibold">
                {t('jourj.setDate')}
              </label>
              <input
                id="jourj-date"
                type="date"
                value={dateInput}
                min={new Date().toISOString().split('T')[0]}
                onChange={(e) => setDateInput(e.target.value)}
                className="h-12 rounded-xl border border-white/30 bg-white/10 px-3 text-sm text-white [color-scheme:dark] focus:outline-none focus:ring-2 focus:ring-white/60"
              />
              <Button
                onClick={handleSave}
                disabled={!dateInput || saving}
                className="h-12 rounded-xl bg-white px-5 font-bold text-[#0055A4] hover:bg-white/90"
              >
                {t('jourj.save')}
              </Button>
              {clearButton}
            </div>
          )}
          {/* How long the paid access lasts, and whether it covers the exam */}
          <div className="mt-2 empty:hidden">
            <AccessChip
              kind={accessKind}
              examDate={examDate}
              cancelPending={end.ending}
              periodEnd={periodEnd}
              // Offer the cancel link only once the billing status is known.
              showCancelLink={!billingLoading && !!billing}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

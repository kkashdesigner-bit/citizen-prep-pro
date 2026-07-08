import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { CalendarDays } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';

interface ReadinessDialProps {
  /** 0–100 readiness (avg of last 3 mock scores vs the exam), or null with no mock data */
  readiness: number | null;
  /** ISO date (yyyy-mm-dd) from user_profile.exam_date, or null if not set */
  examDate: string | null;
  onSaveDate: (isoDate: string) => Promise<void> | void;
  /** 'night' = Le Cockpit dark card styling */
  variant?: 'light' | 'night';
}

const R = 110;
const CIRC = 2 * Math.PI * R;        // 691.15
const ARC = CIRC * 0.75;             // 270° horseshoe, gap at the bottom
const TRACK_GAP = CIRC - ARC;
const PASS = 80;                     // the real bar: 80 % (32/40)
const NOTCH_ANGLE = (225 + (PASS / 100) * 270) % 360; // 81°

/**
 * The dashboard hero gauge: readiness % (never framed as an exam score — that
 * belongs to the Results page) against the red 80 % pass bar, with the honest
 * J−n countdown beneath. Verre & Lumière light + Le Cockpit night variants.
 */
export default function ReadinessDial({ readiness, examDate, onSaveDate, variant = 'light' }: ReadinessDialProps) {
  const { t, language } = useLanguage();
  const reduceMotion = useReducedMotion();
  const night = variant === 'night';
  const [dateInput, setDateInput] = useState('');
  const [editingDate, setEditingDate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [displayed, setDisplayed] = useState(reduceMotion ? (readiness ?? 0) : 0);

  useEffect(() => {
    if (readiness == null) return;
    if (reduceMotion) { setDisplayed(readiness); return; }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 900);
      setDisplayed(Math.round(readiness * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [readiness, reduceMotion]);

  const frac = Math.min(1, Math.max(0, (readiness ?? 0) / 100));
  const dash = frac * ARC;
  const knobAngle = (225 + frac * 270) % 360;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const exam = examDate ? new Date(`${examDate}T00:00:00`) : null;
  const days = exam ? Math.round((exam.getTime() - today.getTime()) / 86400000) : null;
  const hasFutureDate = days !== null && days >= 0;
  const datePassed = days !== null && days < 0;
  const dateLabel = exam && hasFutureDate
    ? exam.toLocaleDateString(language, { day: 'numeric', month: 'long' })
    : null;

  const handleSaveDate = async () => {
    if (!dateInput) return;
    setSaving(true);
    try {
      await onSaveDate(dateInput);
      setEditingDate(false);
    } finally {
      setSaving(false);
    }
  };

  const subLine = readiness == null
    ? t('jourj.noData')
    : readiness >= PASS
      ? t('dial.aboveBar')
      : t('jourj.goal');

  const showPicker = editingDate || (!examDate && !hasFutureDate) || datePassed;

  const mut = night ? '#9AA6C8' : '#8A94B3';
  const trackColor = night ? 'rgba(148,170,230,.16)' : '#D7DEF2';
  const tickColor = night ? 'rgba(148,170,230,.3)' : '#B9C4E3';

  return (
    <div className="relative flex flex-col items-center">
      <div
        className="relative h-[248px] w-[248px] sm:h-[264px] sm:w-[264px] rounded-full"
        role="img"
        aria-label={`${t('jourj.readiness')} : ${readiness ?? '—'} % · ${t('jourj.goal')}`}
        style={night
          ? { background: 'radial-gradient(closest-side, rgba(46,99,231,.12), transparent 74%)' }
          : {
              background: 'linear-gradient(150deg, rgba(255,255,255,.95), rgba(232,237,251,.9))',
              boxShadow: '18px 24px 50px -18px rgba(96,115,180,.4), -14px -14px 38px rgba(255,255,255,.9), inset 0 0 0 1px rgba(255,255,255,.8)',
            }}
      >
        <svg viewBox="0 0 272 272" className="absolute inset-0 h-full w-full">
          <defs>
            <linearGradient id="vlDialGrad" x1="0" y1="1" x2="1" y2="0">
              <stop offset="0" stopColor="#7DB8FF" />
              <stop offset=".55" stopColor="#2E63E7" />
              <stop offset="1" stopColor="#0055A4" />
            </linearGradient>
            <filter id="vlDialGlow" x="-40%" y="-40%" width="180%" height="180%">
              <feGaussianBlur stdDeviation="4" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
            </filter>
          </defs>
          <circle cx="136" cy="136" r="92" fill="none" stroke={tickColor} strokeWidth="5"
            strokeDasharray="2 12.45" strokeLinecap="round" opacity=".6" />
          <circle cx="136" cy="136" r={R} fill="none" stroke={trackColor} strokeWidth="10"
            strokeLinecap="round" transform="rotate(135 136 136)"
            strokeDasharray={`${ARC} ${TRACK_GAP}`} />
          <g transform={`rotate(${NOTCH_ANGLE} 136 136)`}>
            <line x1="136" y1="7" x2="136" y2="21" stroke="#EF4444" strokeWidth="4.5" strokeLinecap="round"
              filter={night ? 'url(#vlDialGlow)' : undefined} />
          </g>
          {readiness != null && (
            <motion.circle
              cx="136" cy="136" r={R} fill="none" stroke="url(#vlDialGrad)" strokeWidth="10"
              strokeLinecap="round" transform="rotate(135 136 136)"
              strokeDasharray={`${dash} ${CIRC}`}
              filter={night ? 'url(#vlDialGlow)' : undefined}
              initial={reduceMotion ? false : { strokeDashoffset: dash }}
              animate={{ strokeDashoffset: 0 }}
              transition={{ duration: 1.4, delay: 0.3, ease: [0.22, 0.8, 0.24, 1] }}
            />
          )}
          {readiness != null && (
            <g transform={`rotate(${knobAngle} 136 136)`}>
              <motion.g
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                initial={reduceMotion ? false : { scale: 0, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ delay: reduceMotion ? 0 : 1.6, duration: 0.35, ease: 'easeOut' }}
              >
                <circle cx="136" cy="26" r="11" fill={night ? '#0B1224' : '#fff'} stroke="#2E63E7" strokeWidth="3.5" />
                <circle cx="136" cy="26" r="4" fill={night ? '#7DB8FF' : '#2E63E7'} />
              </motion.g>
            </g>
          )}
        </svg>

        <span aria-hidden className="absolute bottom-[24px] left-[46px] text-[11px] font-bold tabular-nums" style={{ color: mut }}>0</span>
        <span aria-hidden className="absolute bottom-[24px] right-[36px] text-[11px] font-bold tabular-nums" style={{ color: mut }}>100</span>
        <span aria-hidden className="absolute top-[30%] -right-[16px] text-[11px] font-bold tabular-nums text-[#EF4444]">80&nbsp;%</span>

        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <div
            className="flex h-[140px] w-[140px] flex-col items-center justify-center rounded-full text-white"
            style={night
              ? {
                  background: 'radial-gradient(120% 120% at 32% 24%, rgba(125,180,255,.25), rgba(20,32,70,.6) 55%, rgba(8,14,34,.85))',
                  border: '1px solid rgba(140,180,255,.22)',
                  backdropFilter: 'blur(12px)',
                  boxShadow: '0 24px 50px -18px rgba(0,10,40,.8), inset 0 1px 0 rgba(180,210,255,.25), 0 0 40px -12px rgba(46,99,231,.45)',
                }
              : {
                  background: 'radial-gradient(120% 120% at 30% 22%, #6FB4FF 0%, #2E63E7 42%, #0055A4 78%, #003E7A 100%)',
                  boxShadow: '0 18px 40px -12px rgba(46,99,231,.7), inset 0 2px 6px rgba(255,255,255,.5), inset 0 -10px 24px rgba(0,40,100,.45)',
                }}
          >
            <span className="text-[9px] font-extrabold uppercase tracking-[.24em] text-white/75">
              {t('jourj.readiness')}
            </span>
            <span className="font-display text-[48px] font-extrabold leading-none tracking-tight tabular-nums mt-0.5">
              {readiness == null ? '—' : displayed}
              <span className="text-[19px] font-bold text-white/80">%</span>
            </span>
            <span className="mt-1 px-4 text-[9.5px] font-semibold text-white/85 leading-tight">
              {subLine}
            </span>
          </div>

          {hasFutureDate && !editingDate ? (
            <button
              type="button"
              onClick={() => { setEditingDate(true); setDateInput(examDate ?? ''); }}
              className={`mt-3 inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-bold backdrop-blur-md ${night
                ? 'border border-[rgba(140,180,255,.24)] bg-[rgba(16,26,56,.75)] text-[#CFE0FF]'
                : 'border border-white/90 bg-white/70 text-[#1B2A55] shadow-[0_8px_18px_-8px_rgba(45,70,150,.3)]'}`}
            >
              <CalendarDays className={`h-3.5 w-3.5 ${night ? 'text-[#7DB8FF]' : 'text-[#0055A4]'}`} aria-hidden />
              <span className="tabular-nums">
                {days === 0 ? t('jourj.today') : `J−${days} · ${dateLabel}`}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {showPicker && (
        <div className="mt-3 flex w-full max-w-[300px] flex-col items-center gap-2">
          {datePassed && !editingDate && (
            <p className={`text-center text-xs font-semibold ${night ? 'text-[#F5C56A]' : 'text-[#8A6414]'}`}>{t('dial.datePassed')}</p>
          )}
          <div className="flex w-full items-center gap-2">
            <label htmlFor="vl-exam-date" className="sr-only">{t('jourj.setDate')}</label>
            <input
              id="vl-exam-date"
              type="date"
              value={dateInput}
              onChange={(e) => setDateInput(e.target.value)}
              className={`h-10 flex-1 rounded-xl px-3 text-sm backdrop-blur-md focus:outline-none focus:ring-2 focus:ring-[#2E63E7] ${night
                ? 'border border-white/10 bg-[rgba(15,23,42,.6)] text-[#EDF1FF] [color-scheme:dark]'
                : 'border border-white/90 bg-white/70 text-[#101A36] shadow-sm'}`}
            />
            <Button
              size="sm"
              disabled={!dateInput || saving}
              onClick={handleSaveDate}
              className="h-10 rounded-full bg-[#0055A4] px-4 text-white hover:bg-[#00437f]"
            >
              {t('jourj.save')}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

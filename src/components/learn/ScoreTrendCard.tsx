import { useMemo } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useLanguage } from '@/contexts/LanguageContext';

interface ExamPoint {
  date: string;
  score: number;
  totalQuestions: number;
}

interface ScoreTrendCardProps {
  /** Mock exams, any order — the card sorts ascending by date */
  exams: ExamPoint[];
  className?: string;
  /** 'night' = Le Cockpit dark card styling */
  variant?: 'light' | 'night';
}

const W = 560;
const H = 190;
const PAD = { top: 22, right: 26, bottom: 30, left: 34 };
const PASS = 32;
const TOTAL = 40;

/** Catmull-Rom → cubic bezier through all points (the "smooth curved line") */
function smoothPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = p1.y + (p2.y - p0.y) / 6;
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/**
 * Score progression over the last mock exams — smooth bezier gradient line,
 * area fading to transparent, red 32/40 pass line. Verre & Lumière bento card.
 */
export default function ScoreTrendCard({ exams, className, variant = 'light' }: ScoreTrendCardProps) {
  const { t, language } = useLanguage();
  const reduceMotion = useReducedMotion();
  const night = variant === 'night';
  const mut = night ? '#9AA6C8' : 'var(--vl-mut)';
  const grid = night ? 'rgba(255,255,255,.12)' : 'rgba(90,101,128,.12)';

  const data = useMemo(() => {
    const sorted = [...exams]
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
      .slice(-10)
      .map(e => ({ ...e, on40: (e.score / (e.totalQuestions || TOTAL)) * TOTAL }));
    return sorted;
  }, [exams]);

  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const y = (v: number) => PAD.top + innerH * (1 - v / TOTAL);
  const x = (i: number) => PAD.left + (data.length < 2 ? innerW / 2 : (innerW * i) / (data.length - 1));

  const pts = data.map((e, i) => ({ x: x(i), y: y(e.on40) }));
  const line = smoothPath(pts);
  const area = line
    ? `${line} L ${pts[pts.length - 1].x} ${y(0)} L ${pts[0].x} ${y(0)} Z`
    : '';
  const last = data[data.length - 1];
  const lastPt = pts[pts.length - 1];

  return (
    <div
      className={`${night ? 'vl-night' : 'vl-glass'} rounded-2xl p-4 sm:p-5 ${className ?? ''}`}
      style={night ? undefined : { transition: 'all .3s ease-out' }}
    >
      <div className="mb-1 flex items-baseline justify-between gap-2">
        <p className="text-[10.5px] font-extrabold uppercase tracking-[.18em]" style={{ color: mut }}>
          {t('trend.title')}
        </p>
        {last && (
          <p className={`text-xs font-bold tabular-nums ${night ? 'text-[#7DB8FF]' : 'text-[#0055A4]'}`}>
            {Math.round(last.on40)}/40
          </p>
        )}
      </div>

      {data.length < 2 ? (
        <div className="flex h-[150px] flex-col items-center justify-center gap-2 text-center">
          <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#9FB0D4" strokeWidth="1.6" strokeLinecap="round" aria-hidden>
            <path d="M3 17 l5 -5 4 3 6 -7" />
            <path d="M14 8h4v4" />
          </svg>
          <p className="max-w-[26ch] text-xs" style={{ color: mut }}>{t('trend.empty')}</p>
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full"
          role="img"
          aria-label={`${t('trend.title')} : ${data.map(e => Math.round(e.on40)).join(', ')} /40`}
        >
          <defs>
            <linearGradient id="trendStroke" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#38BDF8" />
              <stop offset=".6" stopColor="#2E63E7" />
              <stop offset="1" stopColor="#6366F1" />
            </linearGradient>
            <linearGradient id="trendFade" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#2E63E7" stopOpacity=".2" />
              <stop offset="1" stopColor="#2E63E7" stopOpacity="0" />
            </linearGradient>
          </defs>

          {/* faint grid */}
          {[10, 20, 30, 40].map(v => (
            <g key={v}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke={grid} strokeWidth="1" />
              <text x={PAD.left - 8} y={y(v) + 3.5} textAnchor="end" fontSize="10" fill={mut} style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</text>
            </g>
          ))}

          {/* the sacred red pass line at 32 */}
          <line x1={PAD.left} x2={W - PAD.right} y1={y(PASS)} y2={y(PASS)} stroke="#EF4135" strokeWidth="1.5" strokeDasharray="5 5" opacity=".8" />
          <text x={W - PAD.right} y={y(PASS) - 6} textAnchor="end" fontSize="10" fontWeight="700" fill="#EF4135" style={{ fontVariantNumeric: 'tabular-nums' }}>32</text>

          {/* area + line */}
          <path d={area} fill="url(#trendFade)" />
          <motion.path
            d={line}
            fill="none"
            stroke="url(#trendStroke)"
            strokeWidth="3"
            strokeLinecap="round"
            initial={reduceMotion ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 1.1, delay: 0.3, ease: [0.22, 0.8, 0.24, 1] }}
          />

          {/* points, last one glowing */}
          {pts.map((p, i) => (
            <circle
              key={i}
              cx={p.x}
              cy={p.y}
              r={i === pts.length - 1 ? 5.5 : 3}
              fill={i === pts.length - 1 ? '#2E63E7' : '#fff'}
              stroke="#2E63E7"
              strokeWidth={i === pts.length - 1 ? 3 : 2}
              style={i === pts.length - 1 ? { filter: 'drop-shadow(0 0 6px rgba(46,99,231,.6))' } : undefined}
            />
          ))}

          {/* first / last date labels */}
          <text x={pts[0].x} y={H - 8} textAnchor="start" fontSize="10" fill={mut}>
            {new Date(data[0].date).toLocaleDateString(language, { day: 'numeric', month: 'short' })}
          </text>
          <text x={lastPt.x} y={H - 8} textAnchor="end" fontSize="10" fill={mut}>
            {new Date(last.date).toLocaleDateString(language, { day: 'numeric', month: 'short' })}
          </text>
        </svg>
      )}
    </div>
  );
}

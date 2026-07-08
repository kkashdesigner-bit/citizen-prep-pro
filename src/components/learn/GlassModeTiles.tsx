import { useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'framer-motion';
import { Timer, Route, RefreshCw } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';

interface GlassModeTilesProps {
  /** Gating lives in the dashboard — this fires for the Examen blanc tile */
  onStartExam: () => void;
}

/**
 * The study-mode row — Verre & Lumière glass tiles.
 * Examen blanc carries the gradient "active" treatment; the others are frosted glass.
 */
export default function GlassModeTiles({ onStartExam }: GlassModeTilesProps) {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const reduceMotion = useReducedMotion();

  const tiles = [
    {
      key: 'exam',
      label: t('nav.exam'),
      icon: Timer,
      primary: true,
      onClick: onStartExam,
    },
    {
      key: 'parcours',
      label: 'Parcours',
      icon: Route,
      primary: false,
      onClick: () => navigate('/parcours'),
    },
    {
      key: 'revision',
      label: t('tiles.revision'),
      icon: RefreshCw,
      primary: false,
      onClick: () => navigate('/revision'),
    },
  ];

  return (
    <div className="mb-4 grid grid-cols-3 gap-2.5 sm:gap-3">
      {tiles.map((tile, i) => {
        const Icon = tile.icon;
        return (
          <motion.button
            key={tile.key}
            type="button"
            onClick={tile.onClick}
            initial={reduceMotion ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: reduceMotion ? 0 : i * 0.05, duration: 0.45, ease: [0.22, 0.8, 0.24, 1] }}
            whileTap={reduceMotion ? undefined : { scale: 0.96 }}
            className={
              tile.primary
                ? 'relative flex min-h-[84px] flex-col items-center justify-center gap-1.5 overflow-hidden rounded-[20px] px-2 py-3.5 text-white shadow-[0_16px_34px_-12px_rgba(46,99,231,.65)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0055A4] focus-visible:ring-offset-2'
                : 'vl-glass flex min-h-[84px] flex-col items-center justify-center gap-1.5 rounded-[20px] px-2 py-3.5 text-[#3A4560] dark:text-[var(--vl-ink)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0055A4] focus-visible:ring-offset-2'
            }
            style={tile.primary ? { background: 'linear-gradient(145deg,#2E63E7 0%,#0055A4 45%,#6366F1 100%)' } : undefined}
          >
            {tile.primary && (
              <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[20px] bg-gradient-to-b from-white/25 to-transparent" style={{ backgroundSize: '100% 45%', backgroundRepeat: 'no-repeat' }} />
            )}
            <Icon className={tile.primary ? 'h-6 w-6 text-white' : 'h-6 w-6 text-[#41507A] dark:text-[var(--vl-mut)]'} strokeWidth={1.9} aria-hidden />
            <span className="text-[12.5px] font-bold leading-tight">{tile.label}</span>
          </motion.button>
        );
      })}
    </div>
  );
}

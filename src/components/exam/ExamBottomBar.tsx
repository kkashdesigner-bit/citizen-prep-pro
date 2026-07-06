import { ChevronLeft, ChevronRight, CheckCircle, Zap, ZapOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';
import { motion } from 'framer-motion';

interface ExamBottomBarProps {
  current: number;
  total: number;
  answered: number;
  isLast: boolean;
  autoAdvance: boolean;
  onPrev: () => void;
  onNext: () => void;
  onFinish: () => void;
  onToggleAuto: () => void;
}

/**
 * Fixed thumb-zone action bar for the exam — mobile only (sm:hidden).
 * The "Suivant" button never has to be scrolled to again.
 */
export default function ExamBottomBar({
  current,
  total,
  answered,
  isLast,
  autoAdvance,
  onPrev,
  onNext,
  onFinish,
  onToggleAuto,
}: ExamBottomBarProps) {
  const { t } = useLanguage();
  const pct = total > 0 ? Math.round(((current + 1) / total) * 100) : 0;

  return (
    <div
      className="fixed bottom-0 inset-x-0 z-50 sm:hidden border-t border-[#E6EAF0] bg-white/95 backdrop-blur"
      style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 0.5rem)' }}
    >
      <div className="h-1 bg-muted" aria-hidden>
        <motion.div
          className="h-1 bg-primary"
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.3, ease: 'easeOut' }}
        />
      </div>
      <div className="flex items-center gap-2 px-3 pt-2">
        <Button
          variant="outline"
          size="icon"
          className="h-12 w-12 rounded-xl shrink-0"
          onClick={onPrev}
          disabled={current === 0}
          aria-label={t('quiz.prev')}
        >
          <ChevronLeft className="h-5 w-5" />
        </Button>

        <button
          onClick={onToggleAuto}
          aria-pressed={autoAdvance}
          aria-label={t('quiz.autoAdvance')}
          className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border transition-colors ${
            autoAdvance
              ? 'border-primary/40 bg-primary/5 text-primary'
              : 'border-border/60 text-muted-foreground'
          }`}
        >
          {autoAdvance ? <Zap className="h-5 w-5" /> : <ZapOff className="h-5 w-5" />}
        </button>

        <div className="min-w-0 flex-1 text-center">
          <p className="text-sm font-extrabold tabular-nums text-foreground">
            {current + 1}
            <span className="font-semibold text-muted-foreground"> / {total}</span>
          </p>
          <p className="text-[10px] font-semibold tabular-nums text-muted-foreground">{answered} ✓</p>
        </div>

        {isLast ? (
          <Button onClick={onFinish} className="h-12 shrink-0 gap-1.5 rounded-xl px-5 btn-glow">
            {t('quiz.finish')}
            <CheckCircle className="h-4 w-4" />
          </Button>
        ) : (
          <Button onClick={onNext} className="h-12 shrink-0 gap-1.5 rounded-xl px-6 btn-glow">
            {t('quiz.next')}
            <ChevronRight className="h-4 w-4" />
          </Button>
        )}
      </div>
    </div>
  );
}

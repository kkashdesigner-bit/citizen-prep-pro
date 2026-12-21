import { useEffect, forwardRef } from 'react';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { X, CheckCircle2, Lock, CalendarDays } from 'lucide-react';
import { useSubscription } from '@/hooks/useSubscription';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useLanguage } from '@/contexts/LanguageContext';
import { usePlanCheckout } from '@/hooks/usePlanCheckout';
import PricingGrid from '@/components/pricing/PricingGrid';
import { track } from '@/lib/analytics';
import { normalizeExamDate } from '@/lib/examDateParse';

/** Which blocked feature opened the gate — drives a benefit-specific pitch. */
export type GateContext = 'exam_limit' | 'category_training' | 'revision' | 'classes';

const CONTEXT_KEY: Record<GateContext, string> = {
  exam_limit: 'gate.ctx.examLimit',
  category_training: 'gate.ctx.categoryTraining',
  revision: 'gate.ctx.revision',
  classes: 'gate.ctx.classes',
};

interface SubscriptionGateProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Legacy tier names: 'standard' → Essentiel or above, 'premium' → Complet. */
  requiredTier?: 'standard' | 'premium';
  featureLabel?: string;
  context?: GateContext;
}

const SubscriptionGate = forwardRef<HTMLDivElement, SubscriptionGateProps>(
  function SubscriptionGate({ open, onOpenChange, requiredTier = 'standard', featureLabel, context }, ref) {
    const { t } = useLanguage();
    const { isComplet, isEssentielOrAbove } = useSubscription();
    const { profile } = useUserProfile();
    const { busyOffer, choose } = usePlanCheckout(() => onOpenChange(false));

    // Never show a wall to someone who already has what they're reaching for.
    // A legacy Essentiel user reaching a Complet feature sees the grid (Complet only).
    const hidden = requiredTier === 'premium' ? isComplet : isEssentielOrAbove;

    useEffect(() => {
      if (open && !hidden) track('paywall_seen', { context: context ?? null });
    }, [open, hidden, context]);

    // Honest urgency: the user's own prefecture date, never a manufactured clock.
    const examDays = (() => {
      const readable = normalizeExamDate(profile?.exam_date);
      if (!readable) return null;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const exam = new Date(`${readable}T00:00:00`);
      const d = Math.round((exam.getTime() - today.getTime()) / 86400000);
      return d > 0 ? d : null;
    })();
    const contextText = context ? t(CONTEXT_KEY[context]) : null;

    if (hidden) return null;

    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent ref={ref} className="p-0 sm:max-w-[580px] md:max-w-[820px] lg:max-w-[900px] bg-white border-0 rounded-3xl shadow-2xl overflow-hidden [&>button]:hidden">

          {/* ─── Top banner ─── */}
          <div className="relative bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 px-6 py-6 text-center overflow-hidden border-b border-slate-800">
            <div className="absolute top-0 left-0 right-0 h-1.5 flex">
              <div className="w-1/3 bg-[#0055A4]" />
              <div className="w-1/3 bg-white" />
              <div className="w-1/3 bg-[#EF4135]" />
            </div>
            <button
              onClick={() => onOpenChange(false)}
              className="absolute top-4 right-4 z-20 h-7 w-7 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white/70 hover:text-white transition-all cursor-pointer"
              aria-label="Fermer"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="mx-auto mb-2 w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center border border-white/10">
              <Lock className="w-5 h-5 text-white" />
            </div>
            <h2 className="text-lg font-bold text-white mb-0.5">{t('gate.title')}</h2>
            {featureLabel && (
              <div className="inline-flex items-center gap-1.5 mt-1.5 bg-white/10 px-3 py-1 rounded-full text-white/90 text-[11px] font-medium border border-white/5">
                <Lock className="w-3 h-3" />
                {featureLabel}
              </div>
            )}
            {contextText ? (
              <p className="text-xs text-white/70 mt-1.5 max-w-md mx-auto leading-relaxed">{contextText}</p>
            ) : !featureLabel && (
              <p className="text-xs text-white/60">{t('gate.subtitle')}</p>
            )}
            {examDays !== null && (
              <div className="inline-flex items-center gap-1.5 mt-2.5 bg-amber-500/15 px-3 py-1 rounded-full text-amber-300 text-[11px] font-bold border border-amber-500/25">
                <CalendarDays className="w-3 h-3" />
                {t('gate.countdown').replace('{n}', String(examDays))}
              </div>
            )}
          </div>

          {/* ─── Body ─── */}
          <div className="p-5 md:p-6 bg-slate-50 max-h-[70vh] overflow-y-auto">
            <PricingGrid
              onSelect={choose}
              busyOffer={busyOffer}
              examDate={profile?.exam_date ?? null}
            />

            {/* Free plan comparison + secure payment */}
            <div className="mt-5 rounded-2xl bg-white border border-slate-200/80 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-sm">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wide">{t('gate.freeCurrent')}</p>
                <div className="flex flex-wrap gap-x-3.5 gap-y-1 mt-1">
                  {[t('gate.free.exam1'), t('gate.free.classes'), t('gate.free.sequential')].map((f) => (
                    <span key={f} className="text-[11px] text-slate-500 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />{f}
                    </span>
                  ))}
                </div>
              </div>
              <div className="text-left md:text-right border-t md:border-t-0 md:border-l border-slate-100 pt-2.5 md:pt-0 md:pl-4 flex-shrink-0 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                <span className="text-[11px] font-semibold text-slate-500">{t('gate.securePayment')}</span>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    );
  }
);
SubscriptionGate.displayName = 'SubscriptionGate';
export default SubscriptionGate;

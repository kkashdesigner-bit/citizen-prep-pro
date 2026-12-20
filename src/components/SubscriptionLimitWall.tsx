import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSubscription } from '@/hooks/useSubscription';
import { startCheckout } from '@/lib/checkout';
import { PLANS, type PlanKey } from '@/lib/plans';
import { FREE_QUESTION_LIMIT } from '@/lib/pricing';
import { Button } from '@/components/ui/button';
import { toast } from 'sonner';
import { Lock, Crown, Sparkles, Infinity, Check, ArrowRight, Loader2, LogOut, CheckCircle2, Settings } from 'lucide-react';

const PLAN_ICON: Record<PlanKey, JSX.Element> = {
  standard: <Sparkles className="w-4 h-4" />,
  premium: <Crown className="w-4 h-4" />,
  lifetime: <Infinity className="w-4 h-4" />,
};
const PLAN_ORDER: PlanKey[] = ['standard', 'premium', 'lifetime'];

/**
 * Full-screen wall shown to free users once they have answered
 * FREE_QUESTION_LIMIT unique questions. Settings stays reachable from here
 * (account, language, deletion), and so does logging out.
 */
export default function SubscriptionLimitWall() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const { language, t } = useLanguage();
  const { uniqueQuestionsAnswered } = useSubscription();
  const [selectedPlan, setSelectedPlan] = useState<PlanKey>('lifetime');
  const [isProcessing, setIsProcessing] = useState(false);

  const plan = PLANS[selectedPlan];
  const limit = String(FREE_QUESTION_LIMIT);
  const priceLabel = `${plan.price} €`;

  const handleSubscribe = async () => {
    if (!user) return;
    setIsProcessing(true);
    try {
      await startCheckout(selectedPlan, { id: user.id, email: user.email });
    } catch (err) {
      toast.error(t('gate.checkoutError'));
      console.error(err);
      setIsProcessing(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut();
    } catch (err) {
      toast.error(t('wall.logoutError'));
      console.error(err);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[9999] bg-slate-950 flex flex-col items-center justify-center p-4 md:p-6 text-slate-100 font-sans overflow-y-auto animate-fade-in"
      dir={language === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className="absolute top-0 left-0 w-[300px] md:w-[500px] h-[300px] md:h-[500px] bg-blue-900/10 rounded-full blur-[100px] md:blur-[150px] pointer-events-none" />
      <div className="absolute bottom-0 right-0 w-[300px] md:w-[500px] h-[300px] md:h-[500px] bg-red-900/10 rounded-full blur-[100px] md:blur-[150px] pointer-events-none" />

      <div className="w-full max-w-[520px] bg-slate-900/80 border border-slate-800 rounded-[2rem] shadow-2xl overflow-hidden backdrop-blur-xl relative my-auto">
        <div className="relative bg-gradient-to-br from-[#0055A4] via-[#1B6ED6] to-[#7C3AED] px-6 py-8 text-center overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-1.5 flex">
            <div className="w-1/3 bg-[#0055A4]" />
            <div className="w-1/3 bg-white" />
            <div className="w-1/3 bg-[#EF4135]" />
          </div>
          <div className="mx-auto mb-3.5 w-14 h-14 rounded-2xl bg-white/10 backdrop-blur-sm flex items-center justify-center border border-white/20 shadow-inner">
            <Lock className="w-6 h-6 text-white animate-pulse" />
          </div>
          <h2 className="text-xl md:text-2xl font-black tracking-tight text-white mb-2">{t('wall.title')}</h2>
          <p className="text-white/80 text-xs md:text-sm font-medium max-w-sm mx-auto">{t('wall.subDesc')}</p>
        </div>

        <div className="p-6 md:p-8">
          <div className="bg-slate-950/50 border border-slate-800/80 rounded-2xl p-4 mb-6">
            <div className="flex justify-between items-center mb-2 font-display">
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider">{t('tier.name.free')}</span>
              <span className="text-xs font-bold text-red-400">{`${uniqueQuestionsAnswered} / ${limit}`}</span>
            </div>
            <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
              <div
                className="bg-gradient-to-r from-red-500 to-red-600 h-full rounded-full transition-all duration-500"
                style={{ width: `${Math.min((uniqueQuestionsAnswered / FREE_QUESTION_LIMIT) * 100, 100)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-400 mt-2.5 leading-relaxed">{t('wall.desc').replace(/\{n\}/g, limit)}</p>
          </div>

          <div className="flex gap-2 p-1 bg-slate-950/80 border border-slate-800/60 rounded-xl mb-6">
            {PLAN_ORDER.map((id) => {
              const p = PLANS[id];
              const isActive = selectedPlan === id;
              return (
                <button
                  key={id}
                  onClick={() => setSelectedPlan(id)}
                  className={`relative flex-1 flex flex-col items-center justify-center py-2.5 rounded-lg text-xs font-bold transition-all duration-200 cursor-pointer ${isActive ? 'bg-slate-800 text-white shadow-lg border border-slate-700/50' : 'text-slate-400 hover:text-slate-300'}`}
                >
                  {id === 'lifetime' && (
                    <span className="absolute -top-2 bg-violet-600 text-white text-[8px] font-black px-1.5 py-0.5 rounded-full uppercase tracking-wide border border-violet-500">
                      {t('gate.badge.bestValue')}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <span className={isActive ? 'text-white' : 'opacity-60'}>{PLAN_ICON[id]}</span>
                    {t(p.nameKey)}
                  </span>
                  <span className="text-[10px] opacity-70 mt-0.5">{`${p.price} € ${t(p.periodKey)}`}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-3 mb-6 bg-slate-900/40 p-4 border border-slate-800/40 rounded-2xl">
            {plan.featureKeys.map((feat) => (
              <div key={feat} className="flex items-start gap-3">
                <div className="flex-shrink-0 w-4.5 h-4.5 rounded-full flex items-center justify-center mt-0.5" style={{ backgroundColor: `${plan.color}25` }}>
                  <Check className="w-3 h-3" style={{ color: plan.color }} />
                </div>
                <span className="text-xs text-slate-300 leading-snug">{t(feat)}</span>
              </div>
            ))}
          </div>

          <div className="flex items-center gap-3 rounded-xl bg-emerald-950/20 border border-emerald-900/30 px-4 py-3 mb-6">
            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-emerald-900/30 flex items-center justify-center">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="text-[11px] text-emerald-300/95 leading-normal">{t(plan.periodLabelKey)}</p>
          </div>

          <Button
            disabled={isProcessing}
            onClick={handleSubscribe}
            className="w-full text-white rounded-xl font-bold text-sm h-12 shadow-xl hover:scale-[1.01] active:scale-[0.99] transition-all cursor-pointer"
            style={{
              background: selectedPlan === 'lifetime'
                ? 'linear-gradient(135deg, #7C3AED, #4F46E5)'
                : `linear-gradient(135deg, ${plan.color}, #3a7cc7)`,
            }}
          >
            {isProcessing ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>
                {selectedPlan === 'lifetime' && <Infinity className="w-4 h-4 mr-2" />}
                {`${t(plan.ctaKey)} — ${priceLabel}`}
                <ArrowRight className="w-4 h-4 ml-2" />
              </>
            )}
          </Button>

          <div className="flex items-center my-5">
            <div className="flex-grow border-t border-slate-800" />
            <span className="px-3 text-[10px] text-slate-500 uppercase tracking-widest font-semibold">Stripe</span>
            <div className="flex-grow border-t border-slate-800" />
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => navigate('/settings')}
              className="flex-1 py-2.5 flex items-center justify-center gap-2 text-slate-400 hover:text-slate-200 text-xs font-bold transition-all border border-slate-800 hover:border-slate-700 bg-slate-950/20 hover:bg-slate-900 rounded-xl cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              {t('wall.settings')}
            </button>
            <button
              onClick={handleLogout}
              className="flex-1 py-2.5 flex items-center justify-center gap-2 text-slate-400 hover:text-slate-200 text-xs font-bold transition-all border border-slate-800 hover:border-slate-700 bg-slate-950/20 hover:bg-slate-900 rounded-xl cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              {t('wall.logout')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

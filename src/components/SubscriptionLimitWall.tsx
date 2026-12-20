import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useLanguage } from '@/contexts/LanguageContext';
import { useSubscription } from '@/hooks/useSubscription';
import { useUserProfile } from '@/hooks/useUserProfile';
import { usePlanCheckout } from '@/hooks/usePlanCheckout';
import PricingGrid from '@/components/pricing/PricingGrid';
import { FREE_QUESTION_LIMIT } from '@/lib/pricing';
import { track } from '@/lib/analytics';
import { toast } from 'sonner';
import { Lock, LogOut, Settings } from 'lucide-react';

/**
 * Full-screen wall shown to free users once they have answered
 * FREE_QUESTION_LIMIT unique questions. Settings stays reachable from here
 * (account, language, deletion), and so does logging out.
 */
export default function SubscriptionLimitWall() {
  const navigate = useNavigate();
  const { signOut } = useAuth();
  const { language, t } = useLanguage();
  const { uniqueQuestionsAnswered } = useSubscription();
  const { busyOffer, choose } = usePlanCheckout();
  const { profile } = useUserProfile();
  const limit = String(FREE_QUESTION_LIMIT);

  useEffect(() => { track('paywall_seen', { context: 'question_limit' }); }, []);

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

          <div className="mb-2 rounded-2xl bg-slate-50 p-3 md:p-4">
            <PricingGrid onSelect={choose} busyOffer={busyOffer} layout="stack" examDate={profile?.exam_date ?? null} />
          </div>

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

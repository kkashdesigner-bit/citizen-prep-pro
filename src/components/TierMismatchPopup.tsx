import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { SubscriptionTier } from '@/hooks/useSubscription';
import {
  AlertTriangle, ArrowRight, Crown, X as XIcon,
  Loader2, Lock, Sparkles
} from 'lucide-react';
import { useCheckout } from '@/hooks/useCheckout';
import { useState } from 'react';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { PRICES, formatEur } from '@/lib/pricing';
import { levelLabel } from '@/lib/subscriptionTiers';

interface TierMismatchPopupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userTier: SubscriptionTier;
  requiredTier: 'standard' | 'premium';
  /** A short description of why they're blocked */
  featureLabel?: string;
}

/* ─── Messaging per scenario (i18n) ─── */

interface MismatchContent {
  emoji: string;
  title: string;
  explanation: string;
  benefit: string;
  ctaLabel: string;
}

function getContent(t: (k: string) => string, language: string, userTier: SubscriptionTier, requiredTier: 'standard' | 'premium', featureLabel?: string): MismatchContent {
  // Monthly display price of the level that unlocks the feature (pricing v2).
  const price = formatEur(PRICES[requiredTier === 'premium' ? 'complet' : 'essentiel'].monthly, language);
  const ctaLabel = t(`mismatch.cta.${requiredTier}`).replace('{price}', price);
  if (userTier === 'standard' && requiredTier === 'premium') {
    return {
      emoji: '⚡',
      title: t('mismatch.standard.title'),
      explanation: featureLabel
        ? t('mismatch.standard.explainFeature').replace('{feature}', featureLabel)
        : t('mismatch.standard.explain'),
      benefit: t('mismatch.standard.benefit'),
      ctaLabel,
    };
  }
  const tierName = t(`tier.name.${requiredTier}`);
  return {
    emoji: '🔒',
    title: t('mismatch.locked.title'),
    explanation: (featureLabel
      ? t('mismatch.locked.explainFeature').replace('{feature}', featureLabel)
      : t('mismatch.locked.explain')).replace('{tier}', tierName),
    benefit: t('mismatch.locked.benefit'),
    ctaLabel,
  };
}

export default function TierMismatchPopup({
  open,
  onOpenChange,
  userTier,
  requiredTier,
  featureLabel,
}: TierMismatchPopupProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, language } = useLanguage();
  const [isProcessing, setIsProcessing] = useState(false);
  const checkout = useCheckout();

  const content = getContent(t, language, userTier, requiredTier, featureLabel);
  // Anyone with paid access sees "change plan". Whether that is a monthly plan
  // change or a pass upgrade is decided by the server (409 has_subscription /
  // has_pass), which useCheckout turns into the right Settings route.
  const isPaying = userTier === 'standard' || userTier === 'premium' || userTier === 'lifetime';

  const handleUpgrade = async () => {
    if (!user) {
      onOpenChange(false);
      navigate('/auth');
      return;
    }

    if (userTier === 'lifetime') {
      onOpenChange(false);
      navigate('/settings?tab=billing');
      return;
    }

    setIsProcessing(true);
    if ((await checkout({ level: requiredTier === 'premium' ? 'complet' : 'essentiel', offer: 'monthly' }, { id: user.id, email: user.email })) !== 'leaving') setIsProcessing(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 sm:max-w-[420px] bg-white border-0 rounded-2xl shadow-2xl overflow-hidden">
        {/* Close button */}
        <button
          onClick={() => onOpenChange(false)}
          className="absolute top-3 right-3 z-50 h-7 w-7 rounded-full bg-slate-100/80 hover:bg-slate-200 flex items-center justify-center text-slate-400 transition-colors"
          aria-label={t('common.close')}
        >
          <XIcon className="w-3.5 h-3.5" />
        </button>

        {/* Accent top bar */}
        <div className="h-1 w-full bg-gradient-to-r from-amber-400 via-orange-400 to-red-400" />

        {/* Content */}
        <div className="px-6 pt-6 pb-2">
          {/* Emoji + title */}
          <div className="flex items-start gap-3 mb-4">
            <div className="h-12 w-12 rounded-2xl bg-amber-50 flex items-center justify-center flex-shrink-0">
              <span className="text-2xl">{content.emoji}</span>
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900 leading-tight">{content.title}</h3>
              <p className="text-sm text-slate-500 mt-1 leading-relaxed">{content.explanation}</p>
            </div>
          </div>

          {/* Benefit box */}
          <div className="bg-gradient-to-br from-amber-50 to-orange-50 border border-amber-100 rounded-xl p-4 mb-1">
            <div className="flex items-center gap-2 mb-2">
              <Crown className="w-4 h-4 text-amber-500" />
              <span className="text-xs font-bold text-amber-700 uppercase tracking-wider">{levelLabel(t, requiredTier === 'premium' ? 'complet' : 'essentiel', false)}</span>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">{content.benefit}</p>
          </div>
        </div>

        {/* Actions */}
        <div className="px-6 pb-5 pt-3 space-y-2">
          <Button
            disabled={isProcessing}
            onClick={handleUpgrade}
            className="w-full text-white rounded-xl font-bold text-sm py-5 shadow-md transition-all hover:scale-[1.01] active:scale-[0.99] bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600"
          >
            {isProcessing ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <>
                <Sparkles className="w-4 h-4 mr-2" />
                {isPaying ? t('mismatch.changePlan') : content.ctaLabel}
                <ArrowRight className="w-4 h-4 ml-2" />
              </>
            )}
          </Button>
          <button
            onClick={() => onOpenChange(false)}
            className="w-full text-center text-xs text-slate-400 hover:text-slate-600 transition-colors py-1.5"
          >
            {t('mismatch.stay')}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

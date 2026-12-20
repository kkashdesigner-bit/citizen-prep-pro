import { useNavigate } from 'react-router-dom';
import { Dialog, DialogContent } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { SubscriptionTier } from '@/hooks/useSubscription';
import { ArrowRight, Crown, X as XIcon, Sparkles } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import { levelLabel } from '@/lib/subscriptionTiers';

interface TierMismatchPopupProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userTier: SubscriptionTier;
  /** Legacy tier name of the blocked feature. Only Complet is sold either way. */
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
}

function getContent(t: (k: string) => string, userTier: SubscriptionTier, requiredTier: 'standard' | 'premium', featureLabel?: string): MismatchContent {
  if (userTier === 'standard' && requiredTier === 'premium') {
    return {
      emoji: '⚡',
      title: t('mismatch.standard.title'),
      explanation: featureLabel
        ? t('mismatch.standard.explainFeature').replace('{feature}', featureLabel)
        : t('mismatch.standard.explain'),
      benefit: t('mismatch.standard.benefit'),
    };
  }
  return {
    emoji: '🔒',
    title: t('mismatch.locked.title'),
    explanation: (featureLabel
      ? t('mismatch.locked.explainFeature').replace('{feature}', featureLabel)
      : t('mismatch.locked.explain')).replace('{tier}', levelLabel(t, 'complet')),
    benefit: t('mismatch.locked.benefit'),
  };
}

/**
 * A user whose access does not cover a feature. The CTA opens the offers in
 * billing settings and never buys anything itself: there a free user sees the
 * three Complet cards (with the consent line and the exam-date
 * recommendation), and a legacy Essentiel user sees "Ajouter la traduction"
 * and lifetime. So this popup never sells Essentiel and never reaches the
 * (disabled) plan change.
 */
export default function TierMismatchPopup({
  open,
  onOpenChange,
  userTier,
  requiredTier,
  featureLabel,
}: TierMismatchPopupProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useLanguage();

  const content = getContent(t, userTier, requiredTier, featureLabel);

  const seeOffers = () => {
    onOpenChange(false);
    navigate(user ? '/settings?tab=billing' : '/auth');
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="p-0 sm:max-w-[420px] bg-white border-0 rounded-2xl shadow-2xl overflow-hidden">
        {/* Close button */}
        <button
          onClick={() => onOpenChange(false)}
          className="absolute top-3 end-3 z-50 h-7 w-7 rounded-full bg-slate-100/80 hover:bg-slate-200 flex items-center justify-center text-slate-400 transition-colors"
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
              <span className="text-xs font-bold text-amber-700 uppercase tracking-wider">{levelLabel(t, 'complet', false)}</span>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">{content.benefit}</p>
          </div>
        </div>

        {/* Actions */}
        <div className="px-6 pb-5 pt-3 space-y-2">
          <Button
            onClick={seeOffers}
            className="w-full text-white rounded-xl font-bold text-sm py-5 shadow-md transition-all hover:scale-[1.01] active:scale-[0.99] bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600"
          >
            <Sparkles className="w-4 h-4 me-2" />
            {t('mismatch.seeOffers')}
            <ArrowRight className="w-4 h-4 ms-2 rtl:rotate-180" />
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

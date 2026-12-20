import { Button } from '@/components/ui/button';
import { useLanguage } from '@/contexts/LanguageContext';
import { Shield } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import AnimatedSection from '@/components/AnimatedSection';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile } from '@/hooks/useUserProfile';
import { usePlanCheckout } from '@/hooks/usePlanCheckout';
import PricingGrid from '@/components/pricing/PricingGrid';

/** Landing pricing: the pricing-v2 offer grid (prices from lib/pricing). */
export default function PricingSection() {
  const { t } = useLanguage();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { busyOffer, choose } = usePlanCheckout();
  // useUserProfile only queries for a signed-in user; visitors get no fetch.
  const { profile } = useUserProfile();
  const examDate = user ? profile?.exam_date ?? null : null;

  return (
    <section id="pricing" className="relative bg-background py-12 md:py-24 section-glow">
      <div className="container relative z-10 px-4">
        <AnimatedSection>
          <div className="mx-auto max-w-2xl text-center mb-10 md:mb-14">
            <h2 className="font-serif text-2xl font-bold sm:text-3xl md:text-4xl">
              <span className="gradient-text">{t('pricing.title')}</span>
            </h2>
            <p className="mt-3 text-sm text-muted-foreground">
              {t('pricing.subtitle2')}
            </p>
          </div>
        </AnimatedSection>

        <AnimatedSection delay={100}>
          <div className="mx-auto max-w-4xl">
            <PricingGrid onSelect={choose} busyOffer={busyOffer} examDate={examDate} />
          </div>
        </AnimatedSection>

        {!user && (
          <AnimatedSection delay={200}>
            <div className="mx-auto mt-6 flex max-w-4xl justify-center">
              <Button variant="outline" onClick={() => navigate('/auth')}>
                {t('pricing.ctaFree')}
              </Button>
            </div>
          </AnimatedSection>
        )}

        {/* Reassurance strip */}
        <AnimatedSection delay={300}>
          <div className="mx-auto mt-8 max-w-4xl flex items-center justify-center gap-2.5 rounded-full border border-emerald-200 bg-emerald-50 px-5 py-2.5 text-sm font-semibold text-emerald-800 shadow-sm">
            <Shield className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>{t('pricing.reassurance')}</span>
          </div>
          <div className="mx-auto mt-3 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
            <Shield className="h-3 w-3 text-emerald-600" />
            {t('pricing.securePaymentStripe')}
          </div>
        </AnimatedSection>
      </div>
    </section>
  );
}

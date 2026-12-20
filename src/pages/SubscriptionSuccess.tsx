import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { CheckCircle, GraduationCap, PartyPopper, Star, ShieldCheck, Loader2 } from 'lucide-react';
import Logo from '@/components/Logo';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { PENDING_SUBSCRIPTION_KEY } from '@/lib/checkout';

/** How long we wait for the Stripe webhook to mark the account as paid. */
export const CONFIRM_POLL = { intervalMs: 2000, attempts: 6 };

const PAID = new Set(['standard', 'premium', 'lifetime', 'tier_1', 'tier_2']);

type Status = 'checking' | 'confirmed' | 'pending';

/**
 * Return page after Stripe Checkout.
 * Access is granted server-side by the Stripe webhook. This page only reads
 * the account's tier (polling a few seconds) and celebrates once it is paid;
 * until then it shows a neutral "being confirmed" message. Nothing here is
 * based on localStorage alone.
 */
export default function SubscriptionSuccess() {
    const navigate = useNavigate();
    const { user, loading: authLoading } = useAuth();
    const { t } = useLanguage();
    const [status, setStatus] = useState<Status>('checking');
    const [firstName, setFirstName] = useState('');

    useEffect(() => {
        if (!user) return;
        let cancelled = false;

        const run = async () => {
            setStatus('checking');
            for (let i = 0; i < CONFIRM_POLL.attempts && !cancelled; i++) {
                const { data } = await supabase
                    .from('profiles')
                    .select('subscription_tier, display_name')
                    .eq('id', user.id)
                    .maybeSingle();
                if (cancelled) return;
                if (data?.display_name) setFirstName(String(data.display_name));
                const tier = String(data?.subscription_tier ?? '');
                if (PAID.has(tier)) {
                    setStatus('confirmed');
                    // Celebrate + welcome email once, only for a purchase made from this browser.
                    const pendingTier = localStorage.getItem(PENDING_SUBSCRIPTION_KEY);
                    if (pendingTier) {
                        localStorage.removeItem(PENDING_SUBSCRIPTION_KEY);
                        toast.success(t('subsuccess.paymentReceived'));
                        supabase.functions.invoke('send-email', {
                            body: { type: 'welcome', data: { email: user.email, firstName: data?.display_name || '', tier } },
                        }).catch((err) => console.error('Welcome email error:', err));
                    }
                    return;
                }
                if (i < CONFIRM_POLL.attempts - 1) {
                    await new Promise((r) => setTimeout(r, CONFIRM_POLL.intervalMs));
                }
            }
            if (!cancelled) setStatus('pending');
        };

        run();
        return () => { cancelled = true; };
    }, [user, t]);

    const initial = (firstName || '?').trim().charAt(0).toUpperCase();

    if (!authLoading && !user) {
        return (
            <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4 text-center">
                <div className="absolute top-6 left-6"><Logo /></div>
                <h1 className="text-3xl font-bold font-serif text-foreground mb-3">{t('subsuccess.loginTitle')}</h1>
                <p className="text-muted-foreground max-w-md mb-8">{t('subsuccess.loginDesc')}</p>
                <Button size="lg" className="rounded-full px-8" onClick={() => navigate('/auth?redirect=/success')}>
                    {t('subsuccess.loginCta')}
                </Button>
            </div>
        );
    }

    if (status !== 'confirmed') {
        return (
            <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4 text-center">
                <div className="absolute top-6 left-6"><Logo /></div>
                <Loader2 className={`h-10 w-10 text-primary mb-6 ${status === 'checking' ? 'animate-spin' : ''}`} />
                <h1 className="text-3xl font-bold font-serif text-foreground mb-3">{t('subsuccess.pendingTitle')}</h1>
                <p className="text-muted-foreground max-w-md mb-8">{t('subsuccess.pendingDesc')}</p>
                {status === 'pending' && (
                    <Button variant="outline" className="rounded-full px-8" onClick={() => navigate('/learn')}>
                        {t('subsuccess.pendingCta')}
                    </Button>
                )}
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
            <div className="absolute top-6 left-6">
                <Logo />
            </div>

            <div className="w-full max-w-4xl mx-auto flex flex-col items-center text-center">
                <div className="relative w-48 h-48 mb-8">
                    <PartyPopper className="absolute -top-4 -right-12 h-8 w-8 text-destructive animate-bounce" style={{ animationDelay: '0.2s' }} />
                    <Star className="absolute top-12 -left-16 h-6 w-6 text-secondary animate-bounce" style={{ animationDelay: '0.4s' }} />
                    <div className="absolute -bottom-4 right-0 h-4 w-4 bg-primary/20 rounded-full animate-ping" />

                    <div className="w-48 h-48 rounded-full bg-secondary/20 p-2 relative overflow-visible flex items-center justify-center shadow-xl">
                        <div className="w-full h-full rounded-full bg-primary/10 flex items-center justify-center text-6xl font-black text-primary" aria-hidden="true">
                            {initial}
                        </div>
                        <div className="absolute -bottom-2 -right-2 h-12 w-12 bg-white rounded-xl shadow-lg flex items-center justify-center border border-border">
                            <ShieldCheck className="h-6 w-6 text-[hsl(var(--success))]" />
                        </div>
                    </div>
                </div>

                <h1 className="text-4xl md:text-5xl font-bold font-serif text-foreground mb-4">
                    {t('subsuccess.welcomeAboard')}
                </h1>
                <p className="text-muted-foreground text-lg md:text-xl max-w-lg mb-10">
                    {t('subsuccess.journey')}
                </p>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-4 mb-16">
                    <Button
                        size="lg"
                        className="rounded-full px-8 py-6 text-base shadow-[0_8px_30px_hsl(var(--primary)/0.3)] hover:-translate-y-1 transition-all gap-2"
                        onClick={() => navigate('/learn')}
                    >
                        {t('onboard.startTraining')} →
                    </Button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full max-w-2xl">
                    <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-col items-center">
                        <div className="h-10 w-10 bg-primary/10 rounded-full flex items-center justify-center mb-4">
                            <GraduationCap className="h-5 w-5 text-primary" />
                        </div>
                        <h3 className="font-bold text-foreground">{t('subsuccess.fullAccess')}</h3>
                        <p className="text-sm text-muted-foreground mt-2">{t('subsuccess.fullAccessDesc')}</p>
                    </div>

                    <div className="bg-card border border-border/40 rounded-2xl p-6 shadow-sm flex flex-col items-center">
                        <div className="h-10 w-10 bg-secondary/10 rounded-full flex items-center justify-center mb-4">
                            <CheckCircle className="h-5 w-5 text-secondary" />
                        </div>
                        <h3 className="font-bold text-foreground">{t('subsuccess.mockExams')}</h3>
                        <p className="text-sm text-muted-foreground mt-2">{t('subsuccess.mockExamsDesc')}</p>
                    </div>
                </div>
            </div>
        </div>
    );
}

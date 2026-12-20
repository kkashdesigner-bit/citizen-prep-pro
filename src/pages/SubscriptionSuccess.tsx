import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { CheckCircle, GraduationCap, PartyPopper, Star, ShieldCheck, Loader2 } from 'lucide-react';
import Logo from '@/components/Logo';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { useLanguage } from '@/contexts/LanguageContext';
import { PENDING_SUBSCRIPTION_KEY, readPendingPurchase, type PendingPurchase } from '@/lib/checkout';
import { useSubscription, type AccessLevel } from '@/hooks/useSubscription';
import { levelLabel, resolveTier } from '@/lib/subscriptionTiers';
import { track } from '@/lib/analytics';

/** How long we wait for the Stripe webhook to grant the access: every second, 10 s max. */
export const CONFIRM_POLL = { intervalMs: 1000, attempts: 10 };

type Status = 'checking' | 'confirmed' | 'pending';
type Granted = { level: Exclude<AccessLevel, 'free'>; lifetime: boolean; accessUntil: string | null };

/** Legacy tier name, still expected by the welcome email. */
const legacyTier = (g: Granted) => (g.level === 'essentiel' ? 'standard' : g.lifetime ? 'lifetime' : 'premium');

const RANK: Record<AccessLevel, number> = { free: 0, essentiel: 1, complet: 2 };

const sameInstant = (a: string | null, b: string | null) =>
    a === b || (a !== null && b !== null && new Date(a).getTime() === new Date(b).getTime());

/**
 * Does the access read now reflect the purchase this browser started?
 * - lifetime → complet with no end date;
 * - upgrade_pass → complet;
 * - anything else → at or above the bought level AND a new end date
 *   (when there was none before, or it is unknown — older markers — the
 *   level alone decides).
 */
function reflectsPurchase(pending: PendingPurchase, access: Granted): boolean {
    if (pending.offer === 'lifetime') return access.lifetime;
    if (pending.offer === 'upgrade_pass') return access.level === 'complet';
    if (RANK[access.level] < RANK[pending.level ?? 'essentiel']) return false;
    if (pending.before === undefined || pending.before === null) return true;
    return !sameInstant(access.accessUntil, pending.before);
}

/**
 * One read of the access. get_my_access first; on older backends
 * (PGRST202) the legacy profiles.subscription_tier. null = not paid (yet).
 */
async function readAccess(userId: string, useLegacy: { current: boolean }): Promise<Granted | null> {
    if (!useLegacy.current) {
        const { data, error } = await supabase.rpc('get_my_access');
        if (!error) {
            const row = (Array.isArray(data) ? data[0] : data) as { level?: string; access_until?: string | null } | null | undefined;
            if (row?.level === 'essentiel' || row?.level === 'complet') {
                const accessUntil = row.access_until ?? null;
                return { level: row.level, lifetime: row.level === 'complet' && accessUntil === null, accessUntil };
            }
            return null;
        }
        if (error.code !== 'PGRST202') return null;
        useLegacy.current = true;
    }
    const { data } = await supabase
        .from('profiles')
        .select('subscription_tier')
        .eq('id', userId)
        .maybeSingle();
    switch (resolveTier(data as { subscription_tier?: string | null } | null)) {
        case 'lifetime': return { level: 'complet', lifetime: true, accessUntil: null };
        case 'premium': return { level: 'complet', lifetime: false, accessUntil: null };
        case 'standard': return { level: 'essentiel', lifetime: false, accessUntil: null };
        default: return null;
    }
}

/**
 * Return page after Stripe Checkout.
 * Access is granted server-side by the Stripe webhook. This page only reads
 * the account's access (polling a few seconds). With a purchase marker from
 * this browser it waits until the access reflects THAT purchase (see
 * reflectsPurchase), then celebrates, tracks purchase_completed once and
 * clears the marker (a reload never re-tracks). Without a marker it just
 * shows the current paid access, untracked. Until then: a neutral "being
 * confirmed" message. Nothing here is based on localStorage alone.
 */
export default function SubscriptionSuccess() {
    const navigate = useNavigate();
    const { user, loading: authLoading } = useAuth();
    const { t } = useLanguage();
    const { refresh } = useSubscription();
    const [status, setStatus] = useState<Status>('checking');
    const [granted, setGranted] = useState<Granted | null>(null);
    const [firstName, setFirstName] = useState('');
    // Kept in refs so a re-render never restarts the poll or re-sends events.
    const refreshRef = useRef(refresh);
    refreshRef.current = refresh;
    const tRef = useRef(t);
    tRef.current = t;
    const trackedRef = useRef(false);

    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        const useLegacy = { current: false };

        let timer: ReturnType<typeof setTimeout> | undefined;
        let wake: (() => void) | undefined;
        const sleep = (ms: number) => new Promise<void>((resolve) => {
            wake = resolve;
            timer = setTimeout(resolve, ms);
        });

        const run = async () => {
            setStatus('checking');
            const pending = readPendingPurchase();
            const { data: profile } = await supabase
                .from('profiles')
                .select('display_name')
                .eq('id', user.id)
                .maybeSingle();
            if (cancelled) return;
            const displayName = (profile as { display_name?: string | null } | null)?.display_name || '';
            if (displayName) setFirstName(String(displayName));

            for (let i = 0; i < CONFIRM_POLL.attempts && !cancelled; i++) {
                const access = await readAccess(user.id, useLegacy);
                if (cancelled) return;
                if (access && (!pending || reflectsPurchase(pending, access))) {
                    setGranted(access);
                    setStatus('confirmed');
                    refreshRef.current?.();
                    // Track, celebrate + welcome email once, only for a purchase made from this browser.
                    if (pending && !trackedRef.current) {
                        trackedRef.current = true;
                        const level = pending.level ?? access.level;
                        track('purchase_completed', pending.offer ? { level, offer: pending.offer } : { level });
                        localStorage.removeItem(PENDING_SUBSCRIPTION_KEY);
                        toast.success(tRef.current('subsuccess.paymentReceived'));
                        supabase.functions.invoke('send-email', {
                            body: { type: 'welcome', data: { email: user.email, firstName: displayName, tier: legacyTier(access) } },
                        }).catch((err) => console.error('Welcome email error:', err));
                    }
                    return;
                }
                if (i < CONFIRM_POLL.attempts - 1) await sleep(CONFIRM_POLL.intervalMs);
            }
            if (!cancelled) setStatus('pending');
        };

        run();
        return () => {
            cancelled = true;
            if (timer !== undefined) clearTimeout(timer);
            wake?.();
        };
    }, [user]);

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
                {granted && (
                    <p className="inline-flex items-center gap-2 rounded-full bg-primary/10 px-4 py-1.5 text-sm font-semibold text-primary mb-4">
                        <ShieldCheck className="h-4 w-4" aria-hidden />
                        {t('subsuccess.levelActive').replace('{plan}', levelLabel(t, granted.level, granted.lifetime))}
                    </p>
                )}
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

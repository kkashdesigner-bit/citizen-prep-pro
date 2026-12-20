import { useLanguage } from '@/contexts/LanguageContext';
import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile, GOAL_LABELS, type GoalType } from '@/hooks/useUserProfile';
import { useSubscription } from '@/hooks/useSubscription';
import { supabase } from '@/integrations/supabase/client';
import LearnSidebar from '@/components/learn/LearnSidebar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    AlertDialog, AlertDialogAction, AlertDialogCancel,
    AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
    AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import { motion } from 'framer-motion';
import {
    User, Shield, CreditCard, Loader2, Save, Crown, Sparkles, Eye, EyeOff,
    ExternalLink, XCircle, Check, ChevronRight, Clock
} from 'lucide-react';
import PlanCard from '@/components/settings/PlanCard';
import { settingsTab } from '@/lib/settingsTabs';
import { useAccessKind } from '@/hooks/useAccessKind';
import PricingGrid from '@/components/pricing/PricingGrid';
import { usePlanCheckout } from '@/hooks/usePlanCheckout';
import { changePlan, openPortal, cancelSubscription, formatPeriodEnd, type PlanTier } from '@/lib/billing';
import { levelLabel } from '@/lib/subscriptionTiers';
import { PRICES, formatEur, type Level } from '@/lib/pricing';

/** change_plan (stripe-portal) still speaks in legacy tier names. */
const TIER_OF_LEVEL: Record<Level, PlanTier> = { essentiel: 'standard', complet: 'premium' };
const LEVEL_OF_TIER: Record<PlanTier, Level> = { standard: 'essentiel', premium: 'complet' };

export default function SettingsPage() {
    const navigate = useNavigate();
    const { user, displayName, avatarUrl } = useAuth();
    const { profile, loading: profileLoading, saveProfile } = useUserProfile();
    const { level, isPremium, loading: subLoading, refresh: refreshTier } = useSubscription();
    const { busyOffer, choose } = usePlanCheckout();
    const { t, language } = useLanguage();
    const [searchParams, setSearchParams] = useSearchParams();
    // The tab follows ?tab=, so the menu's "Paramètres" link (?tab=billing)
    // switches to the subscription tab even when Settings is already open.
    const tab = settingsTab(searchParams.get('tab'));
    const selectTab = (value: string) => setSearchParams({ tab: settingsTab(value) }, { replace: true });

    /* ── Profile state ── */
    const [firstName, setFirstName] = useState('');
    const [goal, setGoal] = useState<GoalType | ''>('');
    const [emailOptOut, setEmailOptOut] = useState(false);
    const [profileDirty, setProfileDirty] = useState(false);
    const [savingProfile, setSavingProfile] = useState(false);
    const [profileInitialized, setProfileInitialized] = useState(false);

    // Initialize form state once profile loads
    if (profile && !profileInitialized) {
        setFirstName(profile.first_name || '');
        setGoal(profile.goal_type || '');
        // Fetch email_opt_out from profiles table
        if (user) {
            supabase.from('profiles').select('email_opt_out').eq('id', user.id).maybeSingle()
                .then(({ data }) => { if (data) setEmailOptOut(data.email_opt_out ?? false); });
        }
        setProfileInitialized(true);
    }

    /* ── Security state ── */
    const [currentPw, setCurrentPw] = useState('');
    const [newPw, setNewPw] = useState('');
    const [confirmPw, setConfirmPw] = useState('');
    const [showCurrent, setShowCurrent] = useState(false);
    const [showNew, setShowNew] = useState(false);
    const [showConfirm, setShowConfirm] = useState(false);
    const [savingPw, setSavingPw] = useState(false);
    const isGoogleUser = user?.app_metadata?.provider === 'google';

    /* ── Billing state ── */
    const [billingLoading, setBillingLoading] = useState(false);
    const [showCancelDialog, setShowCancelDialog] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [cancelPending, setCancelPending] = useState(false);
    const [periodEnd, setPeriodEnd] = useState<string | null>(null);
    const [trialEnd, setTrialEnd] = useState<string | null>(null);
    const [noCustomer, setNoCustomer] = useState(false);
    const [changeTarget, setChangeTarget] = useState<PlanTier | null>(null);
    const [changing, setChanging] = useState(false);
    /* ── Monthly vs pass (one shared rule) + stripe-portal billing details for a subscriber ── */
    const { kind, billing } = useAccessKind({ billing: true });

    // The cancel flag comes from billing only (a cancel in this session updates
    // it locally and must survive a language change); dates re-format per language.
    useEffect(() => {
        if (billing) setCancelPending(billing.cancel_at_period_end);
    }, [billing]);
    useEffect(() => {
        if (!billing) return;
        setPeriodEnd(formatPeriodEnd(billing.current_period_end, language));
        setTrialEnd(billing.status === 'trialing' ? formatPeriodEnd(billing.trial_end, language) : null);
    }, [billing, language]);

    /* ── ?change=standard|premium (from a paywall) opens the change-plan confirmation (monthly only) ── */
    useEffect(() => {
        const wanted = searchParams.get('change');
        if ((wanted === 'standard' || wanted === 'premium') && kind === 'monthly' && LEVEL_OF_TIER[wanted] !== level) {
            setChangeTarget(wanted);
        }
    }, [searchParams, kind, level]);

    /* ═══════ Handlers ═══════ */

    const handleSaveProfile = async () => {
        setSavingProfile(true);
        try {
            await saveProfile({
                first_name: firstName || null,
                goal_type: (goal as GoalType) || null,
            });
            // Also update email_opt_out on profiles table
            if (user) {
                await supabase.from('profiles').update({ email_opt_out: emailOptOut }).eq('id', user.id);
            }
            setProfileDirty(false);
            toast.success('Profil mis à jour !');
        } catch {
            toast.error('Erreur lors de la sauvegarde');
        } finally {
            setSavingProfile(false);
        }
    };

    const handleChangePassword = async () => {
        if (!currentPw) {
            toast.error('Veuillez entrer votre mot de passe actuel');
            return;
        }
        if (newPw.length < 6) {
            toast.error('Le nouveau mot de passe doit contenir au moins 6 caractères');
            return;
        }
        if (newPw !== confirmPw) {
            toast.error('Les nouveaux mots de passe ne correspondent pas');
            return;
        }
        setSavingPw(true);
        try {
            // Verify current password first
            const { error: signInError } = await supabase.auth.signInWithPassword({
                email: user?.email || '',
                password: currentPw,
            });
            if (signInError) {
                toast.error('Mot de passe actuel incorrect');
                setSavingPw(false);
                return;
            }
            const { error } = await supabase.auth.updateUser({ password: newPw });
            if (error) throw error;
            toast.success('Mot de passe modifié avec succès !');
            // Send password changed confirmation email (fire-and-forget)
            if (user?.email) {
              supabase.functions.invoke('send-email', {
                body: { type: 'password_changed', data: { email: user.email, firstName: '' } }
              }).catch(console.error);
            }
            setCurrentPw('');
            setNewPw('');
            setConfirmPw('');
        } catch (err: any) {
            toast.error(err.message || 'Erreur lors du changement de mot de passe');
        } finally {
            setSavingPw(false);
        }
    };

    const handleManageBilling = async () => {
        setBillingLoading(true);
        const res = await openPortal(window.location.href);
        if ('url' in res) {
            window.location.href = res.url;
            return;
        }
        setBillingLoading(false);
        if ('code' in res && res.code === 'no_customer') {
            setNoCustomer(true);
            toast.info(t('settings.billing.noCustomer'));
        } else {
            toast.error(t('settings.billing.portalError'));
        }
    };

    /** Switch Standard <-> Premium on the existing subscription, then wait for the webhook. */
    const handleChangePlan = async () => {
        if (!changeTarget) return;
        setChanging(true);
        const res = await changePlan(changeTarget);
        if (res.ok) {
            toast.success(t('settings.change.success').replace('{plan}', levelLabel(t, LEVEL_OF_TIER[changeTarget])));
            setChangeTarget(null);
            // The webhook writes the new tier: re-read it a few times.
            for (let i = 0; i < 5; i++) {
                await new Promise(r => setTimeout(r, 2000));
                refreshTier();
            }
        } else {
            toast.error(t(`settings.change.error.${'code' in res ? res.code : 'error'}`));
        }
        setChanging(false);
    };

    const handleCancelSubscription = async () => {
        // Only monthly subscriptions can be cancelled (never a pass or lifetime).
        if (kind !== 'monthly') return;
        setCancelling(true);
        const res = await cancelSubscription();
        if ('cancel_at_period_end' in res) {
            const until = formatPeriodEnd(res.current_period_end, language);
            setCancelPending(res.cancel_at_period_end);
            setPeriodEnd(until);
            setShowCancelDialog(false);
            toast.success(until ? t('settings.cancel.successUntil').replace('{date}', until) : t('settings.cancel.success'));
        } else {
            toast.error(t('settings.cancel.error'));
        }
        setCancelling(false);
    };

    /* ── Redirect if not authenticated ── */
    if (!user && !profileLoading && !subLoading) {
        navigate('/auth');
        return null;
    }

    const userInitial = (profile?.first_name || displayName || user?.email || 'U').charAt(0).toUpperCase();

    return (
        <div className="flex min-h-screen bg-[var(--dash-bg)] transition-colors duration-300 overflow-x-hidden">
            <LearnSidebar />

            <main className="flex-1 md:ml-[260px] pb-24 md:pb-8 flex justify-center overflow-x-hidden">
                <div className="w-full max-w-[800px] px-4 md:px-6 lg:px-8 py-6 md:py-8 overflow-x-hidden">

                    {/* Header */}
                    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
                        className="mb-6"
                    >
                        <h1 className="text-2xl md:text-3xl font-bold text-[var(--dash-text)] tracking-tight">
                            Paramètres
                        </h1>
                        <p className="text-sm text-[var(--dash-text-muted)] mt-1">
                            Gérez votre profil, sécurité et abonnement
                        </p>
                    </motion.div>

                    {/* Tabs */}
                    <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.05 }}>
                        <Tabs value={tab} onValueChange={selectTab} className="w-full">
                            <TabsList className="w-full grid grid-cols-3 bg-[var(--dash-surface)] border border-[var(--dash-card-border)] rounded-xl h-11 p-1">
                                <TabsTrigger value="profile" className="rounded-lg text-xs sm:text-sm font-bold gap-1.5 data-[state=active]:bg-[var(--dash-card)] data-[state=active]:text-[#0055A4] data-[state=active]:shadow-sm">
                                    <User className="h-4 w-4 hidden sm:block" /> Profil
                                </TabsTrigger>
                                <TabsTrigger value="security" className="rounded-lg text-xs sm:text-sm font-bold gap-1.5 data-[state=active]:bg-[var(--dash-card)] data-[state=active]:text-[#0055A4] data-[state=active]:shadow-sm">
                                    <Shield className="h-4 w-4 hidden sm:block" /> Sécurité
                                </TabsTrigger>
                                <TabsTrigger value="billing" className="rounded-lg text-xs sm:text-sm font-bold gap-1.5 data-[state=active]:bg-[var(--dash-card)] data-[state=active]:text-[#0055A4] data-[state=active]:shadow-sm">
                                    <CreditCard className="h-4 w-4 hidden sm:block" /> Abonnement
                                </TabsTrigger>
                            </TabsList>

                            {/* ═══════════════ PROFILE TAB ═══════════════ */}
                            <TabsContent value="profile" className="mt-6 space-y-6">
                                {/* Avatar + Name Card */}
                                <div className="bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] p-5 md:p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                                    <h2 className="text-lg font-bold text-[var(--dash-text)] mb-5">Informations personnelles</h2>

                                    {/* Avatar */}
                                    <div className="flex items-center gap-4 mb-6">
                                        {avatarUrl || profile?.avatar_url ? (
                                            <img src={avatarUrl || profile?.avatar_url || ''} alt="Avatar"
                                                className="w-16 h-16 rounded-full border-4 border-white shadow-lg object-cover" />
                                        ) : (
                                            <div className="w-16 h-16 rounded-full border-4 border-white bg-[#0055A4] text-white flex items-center justify-center font-bold text-2xl shadow-lg">
                                                {userInitial}
                                            </div>
                                        )}
                                        <div>
                                            <p className="text-sm font-bold text-[var(--dash-text)]">{profile?.first_name || displayName || 'Utilisateur'}</p>
                                            <p className="text-xs text-[var(--dash-text-muted)]">{user?.email}</p>
                                        </div>
                                    </div>

                                    {/* Form Fields */}
                                    <div className="space-y-4">
                                        <div>
                                            <Label htmlFor="firstName" className="text-xs font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">Prénom</Label>
                                            <Input id="firstName" maxLength={100} value={firstName} onChange={(e) => { setFirstName(e.target.value); setProfileDirty(true); }}
                                                placeholder="Votre prénom"
                                                className="mt-1.5 bg-[var(--dash-surface)] border-[var(--dash-card-border)] text-[var(--dash-text)] focus:border-[#0055A4] focus:ring-[#0055A4]/20 rounded-xl h-11" />
                                        </div>

                                        <div>
                                            <Label htmlFor="email" className="text-xs font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">Email</Label>
                                            <Input id="email" value={user?.email || ''} disabled
                                                className="mt-1.5 bg-[var(--dash-surface)] border-[var(--dash-card-border)] text-[var(--dash-text-muted)] rounded-xl h-11 cursor-not-allowed opacity-60" />
                                        </div>

                                        <div>
                                            <Label className="text-xs font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">Objectif d'examen</Label>
                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-1.5">
                                                {(Object.entries(GOAL_LABELS) as [GoalType, string][]).map(([key, label]) => (
                                                    <button key={key} onClick={() => { setGoal(key); setProfileDirty(true); }}
                                                        className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-medium transition-all ${goal === key
                                                            ? 'border-[#0055A4] bg-blue-500/10 text-[#0055A4]'
                                                            : 'border-[var(--dash-card-border)] bg-[var(--dash-surface)] text-[var(--dash-text-muted)] hover:border-[#0055A4]/40'
                                                            }`}
                                                    >
                                                        {goal === key && <Check className="h-4 w-4 text-[#0055A4] shrink-0" />}
                                                        <span className="truncate">{label}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Email notifications opt-out */}
                                    <div className="flex items-center justify-between pt-4 mt-4 border-t border-[var(--dash-card-border)]">
                                        <div>
                                            <p className="text-sm font-medium text-[var(--dash-text)]">Emails de suivi</p>
                                            <p className="text-xs text-[var(--dash-text-muted)]">Bilan hebdomadaire, rappels d'examen, relance</p>
                                        </div>
                                        <button
                                            onClick={() => { setEmailOptOut(!emailOptOut); setProfileDirty(true); }}
                                            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${!emailOptOut ? 'bg-[#0055A4]' : 'bg-slate-300'}`}
                                        >
                                            <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${!emailOptOut ? 'translate-x-6' : 'translate-x-1'}`} />
                                        </button>
                                    </div>

                                    {/* Save Button */}
                                    <Button disabled={!profileDirty || savingProfile} onClick={handleSaveProfile}
                                        className="mt-6 w-full sm:w-auto bg-[#0055A4] hover:bg-[#1B6ED6] text-white font-bold rounded-xl h-11 px-8 shadow-[0_4px_14px_rgba(0,85,164,0.25)] hover:-translate-y-0.5 transition-all"
                                    >
                                        {savingProfile ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Save className="h-4 w-4 mr-2" />}
                                        Enregistrer
                                    </Button>
                                </div>
                            </TabsContent>

                            {/* ═══════════════ SECURITY TAB ═══════════════ */}
                            <TabsContent value="security" className="mt-6 space-y-6">
                                <div className="bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] p-5 md:p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                                    <h2 className="text-lg font-bold text-[var(--dash-text)] mb-2">Changer le mot de passe</h2>

                                    {isGoogleUser ? (
                                        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mt-4">
                                            <p className="text-sm text-blue-800 font-medium">
                                                🔒 Votre compte utilise la connexion Google. Le mot de passe est géré par Google.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="space-y-4 mt-4">

                                            <div>
                                                <Label htmlFor="currentPw" className="text-xs font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">Mot de passe actuel</Label>
                                                <div className="relative mt-1.5">
                                                    <Input id="currentPw" maxLength={128} type={showCurrent ? 'text' : 'password'} value={currentPw}
                                                        onChange={(e) => setCurrentPw(e.target.value)} placeholder="Votre mot de passe actuel"
                                                        className="bg-[var(--dash-surface)] border-[var(--dash-card-border)] text-[var(--dash-text)] focus:border-[#0055A4] focus:ring-[#0055A4]/20 rounded-xl h-11 pr-10" />
                                                    <button type="button" onClick={() => setShowCurrent(!showCurrent)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--dash-text-muted)] hover:text-[var(--dash-text)]">
                                                        {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                                    </button>
                                                </div>
                                            </div>

                                            <div>
                                                <Label htmlFor="newPw" className="text-xs font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">Nouveau mot de passe</Label>
                                                <div className="relative mt-1.5">
                                                    <Input id="newPw" maxLength={128} type={showNew ? 'text' : 'password'} value={newPw}
                                                        onChange={(e) => setNewPw(e.target.value)} placeholder="Min. 6 caractères"
                                                        className="bg-[var(--dash-surface)] border-[var(--dash-card-border)] text-[var(--dash-text)] focus:border-[#0055A4] focus:ring-[#0055A4]/20 rounded-xl h-11 pr-10" />
                                                    <button type="button" onClick={() => setShowNew(!showNew)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--dash-text-muted)] hover:text-[var(--dash-text)]">
                                                        {showNew ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                                    </button>
                                                </div>
                                            </div>

                                            <div>
                                                <Label htmlFor="confirmPw" className="text-xs font-bold text-[var(--dash-text-muted)] uppercase tracking-wider">Confirmer le nouveau mot de passe</Label>
                                                <div className="relative mt-1.5">
                                                    <Input id="confirmPw" maxLength={128} type={showConfirm ? 'text' : 'password'} value={confirmPw}
                                                        onChange={(e) => setConfirmPw(e.target.value)} placeholder="Retapez le nouveau mot de passe"
                                                        className="bg-[var(--dash-surface)] border-[var(--dash-card-border)] text-[var(--dash-text)] focus:border-[#0055A4] focus:ring-[#0055A4]/20 rounded-xl h-11 pr-10" />
                                                    <button type="button" onClick={() => setShowConfirm(!showConfirm)}
                                                        className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--dash-text-muted)] hover:text-[var(--dash-text)]">
                                                        {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                                    </button>
                                                </div>
                                                {confirmPw && confirmPw !== newPw && (
                                                    <p className="text-xs text-red-500 mt-1">Les mots de passe ne correspondent pas</p>
                                                )}
                                            </div>

                                            <Button disabled={!currentPw || !newPw || newPw !== confirmPw || savingPw} onClick={handleChangePassword}
                                                className="w-full sm:w-auto bg-[#0055A4] hover:bg-[#1B6ED6] text-white font-bold rounded-xl h-11 px-8 shadow-[0_4px_14px_rgba(0,85,164,0.25)] hover:-translate-y-0.5 transition-all"
                                            >
                                                {savingPw ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Shield className="h-4 w-4 mr-2" />}
                                                Modifier le mot de passe
                                            </Button>
                                        </div>
                                    )}
                                </div>
                            </TabsContent>

                            {/* ═══════════════ BILLING TAB ═══════════════ */}
                            <TabsContent value="billing" className="mt-6 space-y-6">
                                {/* Current Plan Card */}
                                <div className="bg-[var(--dash-card)] rounded-2xl border border-[var(--dash-card-border)] p-5 md:p-6 shadow-[0_2px_10px_rgba(0,0,0,0.03)]">
                                    <h2 className="text-lg font-bold text-[var(--dash-text)] mb-5">{t('settings.plan.title')}</h2>

                                    <PlanCard
                                        level={level}
                                        kind={kind}
                                        examDate={profile?.exam_date ?? null}
                                        cancelPending={cancelPending}
                                        periodEnd={periodEnd}
                                        billingLoading={billingLoading}
                                        onManage={handleManageBilling}
                                        onCancel={() => setShowCancelDialog(true)}
                                        onChangePlan={(target) => setChangeTarget(TIER_OF_LEVEL[target])}
                                        onCheckout={choose}
                                        busyOffer={busyOffer}
                                        noCustomer={noCustomer}
                                        trialEnd={trialEnd}
                                    />
                                </div>

                                {/* Free: the offers, right here */}
                                {kind === 'free' && !subLoading && (
                                    <PricingGrid onSelect={choose} busyOffer={busyOffer} examDate={profile?.exam_date ?? null} />
                                )}
                            </TabsContent>
                        </Tabs>

                    </motion.div>
                </div>
            </main>

            {/* Change Plan Confirmation Dialog */}
            <AlertDialog open={!!changeTarget} onOpenChange={(open) => { if (!open && !changing) setChangeTarget(null); }}>
                <AlertDialogContent className="bg-[var(--dash-card)] border-[var(--dash-card-border)] rounded-2xl max-w-md">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-[var(--dash-text)] text-lg">
                            {changeTarget ? t('settings.change.title').replace('{plan}', levelLabel(t, LEVEL_OF_TIER[changeTarget])) : ''}
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-[var(--dash-text-muted)] text-sm space-y-2">
                            {changeTarget && (
                                <span className="block font-semibold text-[var(--dash-text)]">
                                    {t('settings.change.newPrice').replace('{price}', formatEur(PRICES[LEVEL_OF_TIER[changeTarget]].monthly, language))}
                                </span>
                            )}
                            <span className="block">{t('settings.change.prorata')}</span>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2">
                        <AlertDialogCancel disabled={changing} className="border-[var(--dash-card-border)] text-[var(--dash-text)] rounded-xl font-bold">
                            {t('settings.change.keep')}
                        </AlertDialogCancel>
                        <AlertDialogAction onClick={(e) => { e.preventDefault(); handleChangePlan(); }} disabled={changing}
                            className="bg-[#0055A4] hover:bg-[#1B6ED6] text-white rounded-xl font-bold gap-2"
                        >
                            {changing && <Loader2 className="h-4 w-4 animate-spin" />}
                            {t('settings.change.confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Cancel Subscription Confirmation Dialog */}
            <AlertDialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
                <AlertDialogContent className="bg-[var(--dash-card)] border-[var(--dash-card-border)] rounded-2xl max-w-md">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-[var(--dash-text)] text-lg">
                            {t('settings.cancel.title')}
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-[var(--dash-text-muted)] text-sm space-y-2">
                            <p>{t('settings.cancel.lose')}</p>
                            <ul className="list-disc pl-5 space-y-1">
                                <li>{t('settings.feat.fullPath')}</li>
                                <li>{t('pricing.feat.unlimited')}</li>
                                {isPremium && <li>{t('pricing.feat.translation')}</li>}
                                {isPremium && <li>{t('pricing.feat.catTraining')}</li>}
                            </ul>
                            <p className="font-medium pt-2">
                                {t('settings.cancel.keepUntil')}
                            </p>
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter className="gap-2">
                        <AlertDialogCancel className="border-[var(--dash-card-border)] text-[var(--dash-text)] rounded-xl font-bold">
                            {t('settings.cancel.keep')}
                        </AlertDialogCancel>
                        <AlertDialogAction onClick={handleCancelSubscription} disabled={cancelling}
                            className="bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold gap-2"
                        >
                            {cancelling && <Loader2 className="h-4 w-4 animate-spin" />}
                            {t('settings.cancel.confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

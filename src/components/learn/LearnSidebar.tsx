import { useLocation, useNavigate, Link } from 'react-router-dom';
import { useAuth } from '@/hooks/useAuth';
import { useUserProfile } from '@/hooks/useUserProfile';
import { useSubscription } from '@/hooks/useSubscription';
import { useDashboardStats } from '@/hooks/useDashboardStats';
import Logo from '@/components/Logo';
import {
  LayoutDashboard, FileText, Route, GraduationCap,
  Settings, HelpCircle, UserCircle, LogOut, TrendingUp, Globe, Check
} from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { supabase } from '@/integrations/supabase/client';
import { motion } from 'framer-motion';
import NotificationBell from '@/components/notifications/NotificationBell';
import { useLanguage } from '@/contexts/LanguageContext';
import { LANGUAGES, Language } from '@/lib/types';


const NAV_ITEMS = [
  { key: 'dashboard', icon: LayoutDashboard, path: '/learn', label: 'Tableau de bord' },
  { key: 'exams', icon: FileText, path: '/exams', label: 'Examens' },
  { key: 'path', icon: Route, path: '/parcours', label: 'Parcours 1→100' },
  { key: 'mastery', icon: TrendingUp, path: '/mastery', label: 'Maîtrise' },
  { key: 'courses', icon: GraduationCap, path: '/courses', label: 'Cours' },
];

const SECONDARY_ITEMS = [
  { key: 'settings', icon: Settings, path: '/settings', label: 'Paramètres' },
  { key: 'help', icon: HelpCircle, path: '/about', label: 'Aide' },
];

const MOBILE_NAV = [
  { key: 'dashboard', icon: LayoutDashboard, path: '/learn', label: 'Accueil' },
  { key: 'exams', icon: FileText, path: '/exams', label: 'Examens' },
  { key: 'path', icon: Route, path: '/parcours', label: 'Parcours' },
  { key: 'courses', icon: GraduationCap, path: '/courses', label: 'Cours' },
  { key: 'profile', icon: UserCircle, path: '/settings', label: 'Profil' },
];

export default function LearnSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, displayName: authDisplayName, avatarUrl } = useAuth();
  const { profile } = useUserProfile();
  const { tier } = useSubscription();
  const { language, setLanguage } = useLanguage();

  const isActive = (item: { path: string; key: string }) => {
    if (item.path === '/learn' && item.key === 'dashboard') {
      return location.pathname === '/learn' && !location.search;
    }
    return location.pathname === item.path;
  };

  const { domainMastery, successRate } = useDashboardStats();

  const displayName = authDisplayName || profile?.first_name || user?.email?.split('@')[0] || 'Étudiant';
  const finalAvatarUrl = profile?.avatar_url || avatarUrl;
  const tierLabels: Record<string, string> = { free: 'Gratuit', standard: 'Standard', premium: 'Premium' };

  // Combined progression: average of category mastery (weighted 70%) + exam pass rate (30%)
  const activeDomains = domainMastery.filter(d => d.total > 0);
  const avgMastery = activeDomains.length > 0
    ? Math.round(activeDomains.reduce((sum, d) => sum + d.percent, 0) / activeDomains.length)
    : 0;
  const progressPercent = activeDomains.length > 0
    ? Math.round(avgMastery * 0.7 + successRate * 0.3)
    : 0;

  return (
    <>
      {/* Desktop sidebar */}
      <motion.aside
        initial={{ x: -100, opacity: 0 }}
        animate={{ x: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 100, damping: 20 }}
        className="hidden md:flex md:w-[260px] md:flex-col md:fixed md:inset-y-0 z-50 bg-[var(--dash-card)] border-r border-[var(--dash-card-border)]"
      >
        {/* Logo */}
        <div className="flex h-16 items-center justify-between px-5 border-b border-[var(--dash-card-border)]">
          <Link to="/" className="flex items-center gap-2">
            <Logo size="sm" />
          </Link>
          <div className="flex items-center gap-1">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-[var(--dash-text-muted)] hover:text-[var(--dash-text)] hover:bg-[var(--dash-surface)] transition-colors focus:outline-none"
                  aria-label="Changer de langue"
                >
                  <Globe className="h-4 w-4" />
                  <span className="text-xs font-semibold uppercase">{language}</span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44 bg-white border shadow-lg rounded-xl">
                {(Object.entries(LANGUAGES) as [Language, string][]).map(([code, name]) => (
                  <DropdownMenuItem
                    key={code}
                    onClick={() => setLanguage(code)}
                    className={language === code ? 'font-semibold text-[#0055A4]' : ''}
                  >
                    {name}
                    {language === code && <Check className="ml-auto h-4 w-4" />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <NotificationBell align="left" />
          </div>
        </div>

        {/* Nav */}
        <motion.nav
          initial="hidden" animate="visible"
          variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.04, delayChildren: 0.1 } } }}
          className="flex-1 space-y-1 px-3 py-5 overflow-y-auto"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item);
            return (
              <motion.button
                variants={{ hidden: { x: -16, opacity: 0 }, visible: { x: 0, opacity: 1 } }}
                key={item.key}
                onClick={() => navigate(item.path)}
                className={`group relative flex w-full items-center gap-3 rounded-full px-4 py-2.5 text-sm font-medium transition-all duration-300 ease-out ${active
                  ? 'text-[#0055A4] font-semibold'
                  : 'text-[var(--dash-text-muted)] hover:text-[var(--dash-text)]'
                  }`}
              >
                {active && (
                  <motion.span
                    layoutId="learn-nav-pill"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    className="absolute inset-0 rounded-full bg-gradient-to-r from-[#0055A4]/10 via-[#2E63E7]/10 to-[#6366F1]/10 border border-[#0055A4]/15 shadow-[0_4px_18px_-6px_rgba(0,85,164,0.3)]"
                    aria-hidden
                  />
                )}
                <Icon
                  className={`relative z-10 h-5 w-5 transition-all duration-300 ease-out ${active ? 'text-[#0055A4]' : 'text-[var(--dash-text-muted)] group-hover:text-[var(--dash-text)]'}`}
                  style={active ? { filter: 'drop-shadow(0 0 6px rgba(0,85,164,.45))' } : undefined}
                />
                <span className="relative z-10">{item.label}</span>
              </motion.button>
            );
          })}
        </motion.nav>

        {/* Secondary links — sit just above the profile card */}
        <div className="px-3 pb-1 space-y-1">
          {SECONDARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isActive(item);
            return (
              <button
                key={item.key}
                onClick={() => navigate(item.path)}
                className={`group relative flex w-full items-center gap-3 rounded-full px-4 py-2 text-sm font-medium transition-all duration-300 ease-out ${active
                  ? 'text-[#0055A4] font-semibold'
                  : 'text-[var(--dash-text-muted)] hover:text-[var(--dash-text)]'
                  }`}
              >
                {active && (
                  <motion.span
                    layoutId="learn-nav-pill"
                    transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                    className="absolute inset-0 rounded-full bg-gradient-to-r from-[#0055A4]/10 via-[#2E63E7]/10 to-[#6366F1]/10 border border-[#0055A4]/15 shadow-[0_4px_18px_-6px_rgba(0,85,164,0.3)]"
                    aria-hidden
                  />
                )}
                <Icon
                  className={`relative z-10 h-5 w-5 transition-all duration-300 ease-out ${active ? 'text-[#0055A4]' : 'text-[var(--dash-text-muted)] group-hover:text-[var(--dash-text)]'}`}
                  style={active ? { filter: 'drop-shadow(0 0 6px rgba(0,85,164,.45))' } : undefined}
                />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* User snippet */}
        <motion.div
          initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.4 }}
          className="p-3 border-t border-[var(--dash-card-border)]"
        >
          <div className="bg-[var(--dash-surface)] rounded-2xl p-4 flex flex-col gap-3 border border-[var(--dash-card-border)] shadow-sm">
            <div className="flex items-center gap-3">
              <Avatar className="h-9 w-9">
                {finalAvatarUrl && <AvatarImage src={finalAvatarUrl} alt={displayName} />}
                <AvatarFallback className="bg-[#0055A4] text-white font-bold text-sm">
                  {displayName.charAt(0).toUpperCase()}
                </AvatarFallback>
              </Avatar>
              <div className="flex flex-col text-left">
                <span className="text-sm font-bold text-[var(--dash-text)] truncate max-w-[120px]">{displayName}</span>
                <span className="text-[10px] font-semibold text-[#EF4135] uppercase tracking-wider">{tierLabels[tier] || 'Gratuit'}</span>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-[10px] font-medium text-[var(--dash-text-muted)] mb-1 uppercase tracking-wide">
                <span>Progression</span>
                <span className="text-[#0055A4] font-bold">{progressPercent}%</span>
              </div>
              <div className="h-1.5 w-full bg-[var(--dash-card-border)] rounded-full overflow-hidden">
                <motion.div
                  initial={{ width: 0 }}
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 1, delay: 0.5, ease: "easeOut" }}
                  className="h-full bg-gradient-to-r from-[#0055A4] to-[#3B82F6] rounded-full"
                />
              </div>
            </div>

            <button
              onClick={async () => { await supabase.auth.signOut(); navigate('/'); }}
              className="mt-1 flex items-center justify-center gap-2 w-full py-1.5 rounded-lg text-[11px] font-bold text-[var(--dash-text-muted)] hover:text-white hover:bg-[#EF4135] transition-all"
            >
              <LogOut className="h-3.5 w-3.5" />
              Déconnexion
            </button>
          </div>
        </motion.div>
      </motion.aside>

      {/* Mobile bottom navigation */}
      <motion.nav
        initial={{ y: 100 }} animate={{ y: 0 }}
        transition={{ type: "spring", damping: 25, stiffness: 200 }}
        className="fixed bottom-0 inset-x-0 z-50 md:hidden border-t border-[var(--dash-card-border)] bg-[var(--dash-card)] safe-area-bottom shadow-[0_-4px_24px_rgba(0,0,0,0.08)]"
      >
        <div className="flex items-center justify-around px-2 py-2">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active = isActive(item);
            return (
              <button
                key={item.key}
                onClick={() => navigate(item.path)}
                className={`relative flex flex-col items-center gap-1 rounded-xl px-3 py-2 text-[10px] font-bold transition-all ${active
                  ? 'text-[#0055A4]'
                  : 'text-[var(--dash-text-muted)] hover:text-[var(--dash-text)]'
                  }`}
              >
                {active && (
                  <div className="absolute inset-0 bg-blue-500/10 rounded-xl" />
                )}
                <Icon className={`h-5 w-5 relative z-10 transition-transform ${active ? 'scale-110' : ''}`} />
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>
      </motion.nav>
    </>
  );
}

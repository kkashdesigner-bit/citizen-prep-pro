import { motion, useReducedMotion } from 'framer-motion';
import { Scale, Landmark, ShieldCheck, ScrollText, Home, Lock, type LucideIcon } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import type { DomainMastery } from '@/hooks/useDashboardStats';

export interface ThemeInfo {
  key: string;
  icon: LucideIcon;
  labelKey: string;
  descKey: string;
  dbCategory: string;
  image: string;
}

export const THEMES: ThemeInfo[] = [
  { key: 'Principles', icon: Scale, labelKey: 'theme.valeurs.label', descKey: 'cat.Principles.desc', dbCategory: 'Principles and values of the Republic', image: '/examen-civique-qcm-valeurs-republique-francaise.jpg' },
  { key: 'Institutions', icon: Landmark, labelKey: 'theme.institutions.label', descKey: 'cat.Institutions.desc', dbCategory: 'Institutional and political system', image: '/examen-civique-qcm-institutions-systeme-politique.jpg' },
  { key: 'Rights', icon: ShieldCheck, labelKey: 'theme.droits.label', descKey: 'cat.Rights.desc', dbCategory: 'Rights and duties', image: '/examen-civique-qcm-droits-devoirs-citoyen.jpg' },
  { key: 'History', icon: ScrollText, labelKey: 'theme.histoire.label', descKey: 'cat.History.desc', dbCategory: 'History, geography and culture', image: '/examen-civique-qcm-histoire-geographie-culture.jpg' },
  { key: 'Living', icon: Home, labelKey: 'theme.societe.label', descKey: 'cat.Living.desc', dbCategory: 'Living in French society', image: '/examen-civique-qcm-vivre-societe-integration.jpg' },
];

interface ThemesGridProps {
  domainMastery: DomainMastery[];
  isPremium: boolean;
  onPractice: (themeKey: string) => void;
}

/** All 5 exam themes, always visible — no carousel. Existing brand images kept. */
export default function ThemesGrid({ domainMastery, isPremium, onPractice }: ThemesGridProps) {
  const { t } = useLanguage();
  const reduced = useReducedMotion();

  const masteryFor = (dbCategory: string) =>
    domainMastery.find(d => d.dbCategory === dbCategory)?.percent ?? 0;

  return (
    <section data-tour="categories">
      <div className="flex items-baseline justify-between mb-4 px-0.5">
        <h2 className="text-base sm:text-lg font-extrabold text-[var(--dash-text)] tracking-tight">
          {t('dashboard.categories.title')}
        </h2>
      </div>

      <motion.div
        initial="hidden"
        animate="visible"
        variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.07, delayChildren: 0.25 } } }}
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4"
      >
        {THEMES.map(theme => {
          const percent = masteryFor(theme.dbCategory);
          const Icon = theme.icon;
          return (
            <motion.article
              key={theme.key}
              variants={{ hidden: { opacity: 0, y: 22 }, visible: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] } } }}
              whileHover={reduced ? undefined : { y: -6 }}
              transition={{ type: 'spring', stiffness: 300, damping: 24 }}
              className="group relative bg-[var(--dash-card)] rounded-[22px] border border-[var(--dash-card-border)] overflow-hidden shadow-[0_2px_12px_rgba(0,0,0,0.04)] hover:shadow-[0_20px_44px_-18px_rgba(0,42,92,0.35)] hover:border-[#0055A4]/30 transition-[box-shadow,border-color] duration-300 flex flex-col"
            >
              {/* Image banner */}
              <div className="relative h-[120px] overflow-hidden">
                <img
                  src={theme.image}
                  alt={t(theme.labelKey)}
                  loading="lazy"
                  className="w-full h-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.06]"
                />
                <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-black/25 to-transparent" />
                {!isPremium && (
                  <span className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 bg-white/85 backdrop-blur-sm text-[#0055A4] text-[9px] font-black px-2.5 py-1 rounded-full uppercase tracking-wider shadow">
                    <Lock className="h-2.5 w-2.5" /> {t('plan.complet')}
                  </span>
                )}
                {/* Floating icon chip */}
                <span className="absolute -bottom-4 left-4 w-9 h-9 rounded-xl bg-[var(--dash-card)] border border-[var(--dash-card-border)] shadow-md flex items-center justify-center text-[#0055A4]">
                  <Icon className="h-[18px] w-[18px]" />
                </span>
              </div>

              <div className="p-4 pt-6 flex flex-col flex-1">
                <h3 className="text-sm font-extrabold text-[var(--dash-text)]">{t(theme.labelKey)}</h3>
                <p className="text-xs text-[var(--dash-text-muted)] mt-1 line-clamp-2 flex-1">{t(theme.descKey)}</p>

                <div className="mt-3.5 space-y-2">
                  <div className="flex justify-between items-center text-[10px] font-bold uppercase tracking-widest text-[var(--dash-text-muted)]">
                    <span>{t('dashboard.categories.progression')}</span>
                    <span className="text-[#0055A4] tabular-nums">{percent}%</span>
                  </div>
                  <div className="h-1.5 w-full bg-[var(--dash-surface)] rounded-full overflow-hidden">
                    <motion.div
                      initial={reduced ? false : { width: 0 }}
                      animate={{ width: `${percent}%` }}
                      transition={{ duration: 0.9, delay: 0.5, ease: 'easeOut' }}
                      className="h-full rounded-full bg-gradient-to-r from-[#0055A4] to-[#1B6ED6]"
                    />
                  </div>
                  <button
                    onClick={() => onPractice(theme.key)}
                    className="w-full inline-flex items-center justify-center gap-1.5 h-9 rounded-xl border border-[var(--dash-card-border)] text-sm font-bold text-[var(--dash-text)] hover:border-[#0055A4] hover:text-[#0055A4] hover:bg-blue-500/5 transition-colors"
                  >
                    {!isPremium && <Lock className="h-3.5 w-3.5 text-[var(--dash-text-muted)]" />}
                    {t('dashboard.categories.practice')}
                  </button>
                </div>
              </div>
            </motion.article>
          );
        })}
      </motion.div>
    </section>
  );
}

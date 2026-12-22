import { Play, RotateCcw, AlertTriangle, CheckSquare, BookOpen, type LucideIcon } from 'lucide-react';
import { useParcours } from '@/hooks/useParcours';
import { useLanguage } from '@/contexts/LanguageContext';
import type { DashboardStats } from '@/hooks/useDashboardStats';
import { latestEntry } from '@/lib/examHistory';

export interface NextAction {
  id: 'fresh' | 'errors' | 'revenge' | 'weak' | 'lesson' | 'exam';
  title: string;
  description: string;
  cta: string;
  icon: LucideIcon;
  route: string;
}

/**
 * The single "next best action" recommendation, shared by the dashboard hero
 * (and reusable by notifications/emails). Priority order: fresh user →
 * pending mistakes → failed last exam → weakest theme → next parcours lesson
 * → mock exam.
 */
export function useNextAction(stats: DashboardStats): NextAction {
  const { t } = useLanguage();
  const { classes: parcoursClasses, progress: parcoursProgress } = useParcours();

  const nextClass = parcoursClasses.find(c => parcoursProgress[c.id]?.status !== 'completed');

  if (stats.totalXP === 0) {
    return {
      id: 'fresh',
      title: t('next.fresh.title'),
      description: t('next.fresh.desc'),
      cta: t('next.fresh.cta'),
      icon: Play,
      route: '/quiz?category=Principles and values of the Republic',
    };
  }

  if (stats.wrongQuestionsCount > 0) {
    return {
      id: 'errors',
      title: t('next.errors.title'),
      description: t('next.errors.desc').replace('{count}', String(stats.wrongQuestionsCount)),
      cta: t('next.errors.cta'),
      icon: AlertTriangle,
      route: '/revision',
    };
  }

  const lastExam = latestEntry(stats.examHistory);
  if (lastExam && !lastExam.passed) {
    return {
      id: 'revenge',
      title: t('next.revenge.title'),
      description: t('next.revenge.desc'),
      cta: t('next.revenge.cta'),
      icon: RotateCcw,
      route: '/exams',
    };
  }

  if (stats.weaknessAlerts.length > 0) {
    const weakness = stats.weaknessAlerts[0];
    return {
      id: 'weak',
      title: t('next.weak.title').replace('{domain}', weakness.domain),
      description: t('next.weak.desc'),
      cta: t('next.weak.cta'),
      icon: BookOpen,
      route: `/quiz?category=${encodeURIComponent(weakness.category)}`,
    };
  }

  if (nextClass) {
    return {
      id: 'lesson',
      title: t('next.lesson.title'),
      description: t('next.lesson.desc')
        .replace('{num}', String(nextClass.class_number))
        .replace('{total}', String(parcoursClasses.length))
        .replace('{title}', nextClass.title),
      cta: t('next.lesson.cta'),
      icon: Play,
      route: `/parcours/classe/${nextClass.id}`,
    };
  }

  return {
    id: 'exam',
    title: t('next.exam.title'),
    description: t('next.exam.desc'),
    cta: t('next.exam.cta'),
    icon: CheckSquare,
    route: '/quiz?mode=exam&limit=40',
  };
}

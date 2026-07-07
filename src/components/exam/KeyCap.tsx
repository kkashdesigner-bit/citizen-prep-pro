import type { ReactNode } from 'react';

/**
 * A small visual "keyboard key" used across the exam UI so learners can see
 * at a glance which physical key triggers each action.
 */
export default function KeyCap({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <kbd
      className={`inline-flex items-center justify-center min-w-[1.5rem] h-6 px-1.5 rounded-md
        border border-slate-300 border-b-[3px] bg-white text-slate-700
        text-[11px] font-bold leading-none shadow-[0_1px_0_rgba(0,0,0,0.04)]
        dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 ${className}`}
    >
      {children}
    </kbd>
  );
}

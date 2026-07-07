import { useEffect } from 'react';

interface ExamShortcutOptions {
  enabled: boolean;
  optionCount: number;
  onSelect: (optionIndex: number) => void;
  onNext: () => void;
  onPrev: () => void;
  onFlag: () => void;
}

/**
 * Keyboard navigation for the exam screen:
 *   1–4 / A–D  select an answer
 *   Enter / →  next question
 *   ←          previous question
 *   F          flag the question for review
 * Ignored while typing in inputs/textareas/selects (e.g. the report form).
 */
export function useExamShortcuts({
  enabled,
  optionCount,
  onSelect,
  onNext,
  onPrev,
  onFlag,
}: ExamShortcutOptions) {
  useEffect(() => {
    if (!enabled) return;

    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key;

      const num = Number(key);
      if (Number.isInteger(num) && num >= 1 && num <= Math.min(optionCount, 9)) {
        e.preventDefault();
        onSelect(num - 1);
        return;
      }

      const letterIndex = ['a', 'b', 'c', 'd'].indexOf(key.toLowerCase());
      if (letterIndex >= 0 && letterIndex < optionCount) {
        e.preventDefault();
        onSelect(letterIndex);
        return;
      }

      if (key === 'ArrowRight' || key === 'Enter') {
        e.preventDefault();
        onNext();
        return;
      }
      if (key === 'ArrowLeft') {
        e.preventDefault();
        onPrev();
        return;
      }
      if (key.toLowerCase() === 'f') {
        e.preventDefault();
        onFlag();
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [enabled, optionCount, onSelect, onNext, onPrev, onFlag]);
}

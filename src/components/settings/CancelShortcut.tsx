import { useEffect, useRef } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { XCircle } from 'lucide-react';
import { useLanguage } from '@/contexts/LanguageContext';
import type { AccessKind } from '@/hooks/useAccessKind';
import {
  SETTINGS_CANCEL_PATH, canCancelSubscription, cancelRequested, withoutCancel,
} from '@/lib/settingsTabs';

interface CancelShortcutProps {
  kind: AccessKind;
  cancelPending: boolean;
}

/**
 * On the Profil tab (what the mobile bottom bar's "Profil" opens): a direct
 * "Résilier mon abonnement" link for a monthly subscriber, which lands on the
 * subscription tab with the confirmation already open — 3 taps in all.
 * Never shown for a pass, lifetime, free or unknown access, nor once a
 * cancellation is pending.
 */
export default function CancelShortcut({ kind, cancelPending }: CancelShortcutProps) {
  const { t } = useLanguage();
  if (!canCancelSubscription(kind, cancelPending)) return null;
  return (
    <div className="flex justify-center">
      <Link
        to={SETTINGS_CANCEL_PATH}
        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-red-600 underline-offset-4 hover:underline hover:text-red-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
      >
        <XCircle className="h-4 w-4 shrink-0" aria-hidden />
        {t('settings.plan.cancel')}
      </Link>
    </div>
  );
}

interface CancelFromUrlOptions {
  kind: AccessKind;
  cancelPending: boolean;
  /** Access and billing are loaded (the decision can be made). */
  ready: boolean;
  onOpen: () => void;
}

/**
 * ?cancel=1 opens the cancel confirmation directly — for a monthly subscriber
 * only. Once decided (opened, or ignored for anyone else), cancel=1 is removed
 * from the URL so a reload doesn't reopen it.
 */
export function useCancelFromUrl({ kind, cancelPending, ready, onOpen }: CancelFromUrlOptions) {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = cancelRequested(searchParams);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    if (!requested || !ready) return;
    if (canCancelSubscription(kind, cancelPending)) onOpenRef.current();
    setSearchParams((prev) => withoutCancel(prev), { replace: true });
  }, [requested, ready, kind, cancelPending, setSearchParams]);
}

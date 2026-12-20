import type { AccessKind } from '@/hooks/useAccessKind';

export type SettingsTab = 'profile' | 'security' | 'billing';

/**
 * Where the menus' "Paramètres" entry goes: Settings on the subscription tab,
 * so cancelling is menu → Paramètres → Résilier mon abonnement → confirm.
 */
export const SETTINGS_BILLING_PATH = '/settings?tab=billing';

/**
 * The mobile shortcut on the Profil tab: the subscription tab with the cancel
 * confirmation already open, so cancelling is Profil → Résilier → confirm.
 */
export const SETTINGS_CANCEL_PATH = '/settings?tab=subscription&cancel=1';

/** The Settings tab named by ?tab= (profile when missing or unknown). */
export function settingsTab(param: string | null): SettingsTab {
  if (param === 'subscription' || param === 'billing') return 'billing';
  return param === 'security' ? 'security' : 'profile';
}

/** Only a monthly subscription can be cancelled, and only once. */
export function canCancelSubscription(kind: AccessKind, cancelPending: boolean): boolean {
  return kind === 'monthly' && !cancelPending;
}

/** The URL asks to open the cancel confirmation (?cancel=1). */
export function cancelRequested(params: URLSearchParams): boolean {
  return params.get('cancel') === '1';
}

/** The same params without the cancel flag, so a reload doesn't reopen it. */
export function withoutCancel(params: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams(params);
  next.delete('cancel');
  return next;
}

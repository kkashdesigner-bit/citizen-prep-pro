export type SettingsTab = 'profile' | 'security' | 'billing';

/**
 * Where the menus' "Paramètres" entry goes: Settings on the subscription tab,
 * so cancelling is menu → Paramètres → Résilier mon abonnement → confirm.
 */
export const SETTINGS_BILLING_PATH = '/settings?tab=billing';

/** The Settings tab named by ?tab= (profile when missing or unknown). */
export function settingsTab(param: string | null): SettingsTab {
  return param === 'billing' || param === 'security' ? param : 'profile';
}

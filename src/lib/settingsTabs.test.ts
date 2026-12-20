import { describe, it, expect } from 'vitest';
import { SETTINGS_BILLING_PATH, settingsTab } from './settingsTabs';

describe('settings tabs', () => {
  it('the menu "Paramètres" entry lands on the subscription tab', () => {
    expect(SETTINGS_BILLING_PATH).toBe('/settings?tab=billing');
  });

  it('reads the tab from ?tab=, profile by default', () => {
    expect(settingsTab('billing')).toBe('billing');
    expect(settingsTab('security')).toBe('security');
    expect(settingsTab('profile')).toBe('profile');
    expect(settingsTab(null)).toBe('profile');
    expect(settingsTab('nope')).toBe('profile');
  });
});

import { describe, it, expect } from 'vitest';
import {
  SETTINGS_BILLING_PATH, SETTINGS_CANCEL_PATH, settingsTab, canCancelSubscription, cancelRequested, withoutCancel,
} from './settingsTabs';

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

describe('mobile cancel shortcut (Profil → Résilier → confirm)', () => {
  it('?tab=subscription selects the subscription tab (billing still works)', () => {
    expect(settingsTab('subscription')).toBe('billing');
    expect(settingsTab('billing')).toBe('billing');
  });

  it('the shortcut goes to the subscription tab with the confirmation open', () => {
    expect(SETTINGS_CANCEL_PATH).toBe('/settings?tab=subscription&cancel=1');
  });

  it('only a monthly subscriber without a pending cancellation can use it', () => {
    expect(canCancelSubscription('monthly', false)).toBe(true);
    expect(canCancelSubscription('monthly', true)).toBe(false);
    for (const k of ['pass', 'lifetime', 'free', 'unknown'] as const) {
      expect(canCancelSubscription(k, false)).toBe(false);
    }
  });

  it('cancelRequested reads cancel=1; withoutCancel drops only that flag', () => {
    expect(cancelRequested(new URLSearchParams('tab=subscription&cancel=1'))).toBe(true);
    expect(cancelRequested(new URLSearchParams('tab=subscription'))).toBe(false);
    expect(withoutCancel(new URLSearchParams('tab=subscription&cancel=1')).toString()).toBe('tab=subscription');
  });
});

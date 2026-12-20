// Product analytics events (funnel). Today they go to Microsoft Clarity as
// custom events; Clarity ignores the properties, which are kept for a future
// analytics tool. Never throws: tracking must not break the product.

export type AnalyticsEvent =
  | 'paywall_seen'
  | 'plan_selected'
  | 'checkout_started'
  | 'purchase_completed'
  | 'pass_extended';

export function track(name: AnalyticsEvent, props?: Record<string, unknown>): void {
  void props;
  try {
    if (typeof window === 'undefined') return;
    if (typeof window.clarity === 'function') window.clarity('event', name);
  } catch {
    /* analytics must never break the app */
  }
}

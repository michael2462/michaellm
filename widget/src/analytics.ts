// ─── Analytics ────────────────────────────────────────────────────────────────
// Fires console events now; replace body of `track` to plug in any analytics SDK.

type AnalyticsEvent =
  | 'widget_open'
  | 'tab_switch'
  | 'onboarding_step_completed'
  | 'onboarding_complete'
  | 'recommendation_click_project'
  | 'recommendation_click_anchor'
  | 'ask_submit'
  | 'ask_category_returned'
  | 'ask_locked'
  | 'contact_click_linkedin'
  | 'contact_click_email'
  | 'contact_click_phone'
  | 'api_error';

export function track(event: AnalyticsEvent, props?: Record<string, unknown>): void {
  try {
    console.log('[analytics]', event, props ?? '');
  } catch {
    // never throw from analytics
  }
}

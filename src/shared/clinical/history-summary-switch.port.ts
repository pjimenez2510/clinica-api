/**
 * AS-537 (D-313 §6). Whether the history summary goes with the assistant at
 * a site. The switch is a site parameter (`configuration`'s); the assistant
 * reads it through here because no module imports another. Read on every
 * request: switched off, the next request already goes without it.
 */
export const HISTORY_SUMMARY_SWITCH = Symbol('HISTORY_SUMMARY_SWITCH');

export interface HistorySummarySwitch {
  /** `site_parameter.assistant_history_summary_enabled` of the site. */
  isOnAt(siteId: string): Promise<boolean>;
}

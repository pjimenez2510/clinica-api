import { AsyncLocalStorage } from 'node:async_hooks';

import { ALL_SITES, type Principal } from './principal';

/**
 * D-361 §8, AU-100. Which sites the DATABASE lets the current work see in the
 * five operational tables (row level security, `SiteScopedPool`).
 *
 * THE BOUND, NOT THE FILTER. A request is bounded by the sites where its
 * account works — any grant with permissions there (`sitesHeld`) — and every
 * site when one grant is clinic-wide. What each route may list is still
 * narrowed by its own permission in the query (`siteWhere`, AU-069 to
 * AU-073): row level security is the wall behind that filter, for the day a
 * query forgets it.
 *
 * WITHOUT A PRINCIPAL AND WITHOUT AN EXCEPTION, NO SCOPE: a public route, the
 * start-up, a timer nobody wrapped — they read no row of the five tables.
 */

/** Every site that exists, now or later (D-023): resolved by the database. */
export const EVERY_SITE = '*';

/**
 * Why some work reads the five tables of every site. A closed list, like the
 * public routes: `database-site-scope.spec.ts` fails when a call names a
 * reason that is not here, or when a reason here is no longer used.
 */
export const EVERY_SITE_REASONS = {
  /** pg-boss: the SRI's vouchers and whatever is queued later. No person. */
  'background-job': 'trabajo en segundo plano, sin persona',
  /** Timers of a module (sweeps, retries): the clinic's work, no person. */
  'background-timer': 'barrido periódico, sin persona',
  /**
   * AG-144. The practitioner's time taken AT ANY SITE: what the `EXCLUDE`
   * refuses. Only the hours leave the query; the domain keeps the rest of
   * another site's entry out of what is shown.
   */
  'practitioner-occupancy': 'ocupación del profesional en cualquier sede',
} as const;

export type EverySiteReason = keyof typeof EVERY_SITE_REASONS;

const everySite = new AsyncLocalStorage<EverySiteReason>();

/**
 * Runs `work` reading the five tables of every site, for one of the listed
 * reasons. Only what `work` awaits is widened: the caller's context is left
 * as it was.
 */
export function asEverySite<T>(
  reason: EverySiteReason,
  work: () => Promise<T>,
): Promise<T> {
  return everySite.run(reason, work);
}

/**
 * The value of `app.site_ids` for the work running now: `*`, a list of site
 * ids, `''` (an account that works nowhere), or `undefined` — no scope, no
 * row.
 */
export function databaseSiteScopeOf(
  principal: Principal | undefined,
): string | undefined {
  if (everySite.getStore() !== undefined) return EVERY_SITE;
  if (!principal) return undefined;
  const held = principal.sitesHeld();
  return held === ALL_SITES ? EVERY_SITE : held.join(',');
}

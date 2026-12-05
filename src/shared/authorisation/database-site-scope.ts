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
   * AG-144, AG-151, AG-152. The practitioner's time taken AT ANY SITE: what
   * the `EXCLUDE` refuses, where they are when an overbooking is asked for,
   * the appointments a week of leave would land on. Only the hours (and the
   * site's id) leave the query; the domain keeps the rest of another site's
   * entry out of what is shown.
   */
  'practitioner-occupancy': 'ocupación del profesional en cualquier sede',
  /**
   * ST-060, ST-061 (D-380 §3). Before a practitioner stops taking
   * appointments: how many patients are waiting at EVERY site, each marked
   * by whether the caller reads it. Counts, never a row.
   */
  'practitioner-pending-elsewhere':
    'citas pendientes del profesional en otras sedes',
  /**
   * EN-185. «First time» in a service is true only if the patient was never
   * attended in it at ANY site — it is what is charged. A yes or no.
   */
  'first-visit-anywhere': 'primera vez en el servicio, en cualquier sede',
  /**
   * EN-285, EN-286. The sites where the person has an appointment today,
   * so a change to the chart refreshes the screens of every one of them.
   * Site ids only.
   */
  'clinical-change-sites': 'sedes donde la persona tiene cita hoy',
  /**
   * AG-175. An emergency notice is addressed to the ACCOUNT, at whatever
   * site the patient is: the recipient's own notices, never a list.
   */
  'emergency-alert-recipient': 'aviso de emergencia dirigido a la cuenta',
  /**
   * PD-076 (LOPDP, derecho de acceso). The subject's export is the whole
   * chart, of every site: the board's notes of all their appointments.
   */
  'data-subject-export': 'exportación de los datos del interesado',
  /**
   * PA-049. How many rows of the absorbed chart stayed where they were:
   * a count over the whole chart, which belongs to no site (ADR-007).
   */
  'patient-merge-counts': 'conteo de la fusión de fichas',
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

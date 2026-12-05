import {
  isPrismaError,
  refusedBy,
} from '../../../shared/infrastructure/prisma/prisma-error';

/**
 * The two ways PostgreSQL refuses a privacy notice publication that lost a
 * race (PD-005), translated to the code the SPEC fixes.
 *
 *   - `privacy_notice_version_number_unique` (23505): both transactions
 *     computed the same next number and the second one waited for the first.
 *   - `privacy_notice_version_is_next` (23514): the first one committed BEFORE
 *     the second one's trigger read the maximum, so the number it carries is
 *     no longer the next.
 *
 * The reading of the driver adapter's error is the shared one
 * (`prisma-error.ts`, audit M17): the SQLSTATE and the constraint name, never
 * the message text alone.
 */

const LOST_RACE = new Map([
  ['23505', 'privacy_notice_version_number_unique'],
  ['23514', 'privacy_notice_version_is_next'],
]);

/** Whether `error` is PostgreSQL refusing a publication that lost PD-005's race. */
export function isPrivacyNoticeRace(error: unknown): boolean {
  return [...LOST_RACE].some(([sqlState, constraint]) =>
    refusedByRule(error, sqlState, constraint),
  );
}

/** One SQLSTATE and one constraint, from a Prisma error only. */
function refusedByRule(
  error: unknown,
  sqlState: string,
  constraint: string,
): boolean {
  return isPrismaError(error) && refusedBy(error, sqlState, constraint);
}

/**
 * PD-071. The base refusing a second standing authorization with the same
 * purpose and channel (`patient_authorization_one_standing`, 23505).
 */
export function isSecondStandingAuthorization(error: unknown): boolean {
  return refusedByRule(error, '23505', 'patient_authorization_one_standing');
}

/**
 * PD-072. Two revocations of the same authorization at once: its key lets
 * one through (`patient_authorization_revocation_pkey`, 23505).
 */
export function isAuthorizationRevocationRace(error: unknown): boolean {
  return refusedByRule(error, '23505', 'patient_authorization_revocation_pkey');
}

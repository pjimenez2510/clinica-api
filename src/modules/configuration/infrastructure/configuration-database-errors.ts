import type { DomainError } from '../../../shared/domain/errors/domain-error';
import { HolidayDuplicateError } from '../domain/configuration.errors';
import {
  constraintNameOf,
  isPrismaError,
  sqlStateOf,
} from '../../../shared/infrastructure/prisma/prisma-error';

/**
 * Reads which configuration constraint PostgreSQL raised, so the repository
 * can throw the domain error whose code the SPEC fixes.
 *
 * THE READING IS SHARED, THE MEANING IS NOT. How Prisma's error is read lives
 * in `shared/infrastructure/prisma/prisma-error.ts` (audit M17): it is the same
 * for every module and it is what a Prisma upgrade changes. Which refusal means
 * what HERE — the list below — stays in this file. See
 * `organization-database-errors.ts` for why the shared `constraint-meanings` registry cannot do this
 * job on its own: it upgrades the CODE of a response, but the STATUS still
 * comes from the SQLSTATE.
 *
 * PHI WARNING, same as `database-problem.ts`: the offending row rides in the
 * driver's `detail`. Only the CONSTRAINT NAME is read here, and every message
 * thrown is written by hand in the domain error classes.
 */

/**
 * The unique index of this module, mapped to the domain error whose code the
 * SPEC fixes (CF-061).
 *
 * ONE ENTRY, and it covers BOTH scopes: `holiday_date_scope_unique` is
 * `NULLS NOT DISTINCT`, so the same index refuses «1 de enero en la sede X»
 * twice and «1 de enero en todas las sedes» twice. Two partial indexes would
 * have meant two names here and a client that has to tell them apart for no
 * reason.
 */
const DUPLICATE_BY_CONSTRAINT: Record<string, () => DomainError> = {
  holiday_date_scope_unique: () => new HolidayDuplicateError(),
};

/**
 * The domain error for a unique violation of THIS module, or `undefined` when
 * the failure is somebody else's and must keep travelling untouched.
 */
export function duplicateErrorFrom(error: unknown): DomainError | undefined {
  if (!isPrismaError(error)) return undefined;
  if (sqlStateOf(error) !== '23505') return undefined;

  const constraint = constraintNameOf(error);
  return constraint ? DUPLICATE_BY_CONSTRAINT[constraint]?.() : undefined;
}

/**
 * `true` when PostgreSQL refused the write because of THAT foreign key.
 *
 * By name and not by SQLSTATE alone: `holiday_site_exception` has two foreign
 * keys and they mean opposite things to the caller. A missing HOLIDAY is this
 * module's own 404; a missing SITE belongs to `organization`, so that one is
 * left to travel and `configuration.constraints.ts` gives it its message.
 */
export function isForeignKeyViolationOf(
  error: unknown,
  constraint: string,
): boolean {
  if (!isPrismaError(error)) return false;
  if (sqlStateOf(error) !== '23503') return false;

  return constraintNameOf(error) === constraint;
}

/** Prisma's "the row this operation depended on is gone" (update/delete by id). */
export function isRecordNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2025'
  );
}

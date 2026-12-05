import type { TransactionScope } from './transaction-scope';

/**
 * Audit A1 (ADR-011). How `staff` changes the identity a practitioner's
 * account carries —cédula, ACESS registration and its expiry (ST-005)—
 * without writing `app_user`, which is `auth`'s.
 *
 * The administrator fills in ONE form for the practitioner and their
 * account, so the change RUNS INSIDE THE CALLER'S TRANSACTION (`scope`): a
 * new MSP code with the old ACESS must not exist. Only the fields present
 * are written; `null` clears one.
 */
export interface PractitionerIdentityPatch {
  cedula?: string | null;
  acessRegistration?: string | null;
  /** The calendar date at UTC midnight, as the `date` column takes it. */
  acessExpiresOn?: Date | null;
}

export interface PractitionerAccount {
  updateIdentity(
    scope: TransactionScope,
    userId: string,
    patch: PractitionerIdentityPatch,
  ): Promise<void>;
}

export const PRACTITIONER_ACCOUNT = Symbol('PractitionerAccount');

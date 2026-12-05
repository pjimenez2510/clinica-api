/**
 * Audit M16 (BB-10). What may be written to a prescription, decided on the
 * snapshot of its LOCKED row.
 *
 * The adapter still does what only it can: it locks the attention, then the
 * prescription — always in that order, so writers queue instead of
 * deadlocking — and reads the row back. What it then refused, repeated in five
 * methods, is decided here, with no database: the rule is the same whichever
 * write asks, and it is tested in milliseconds (ADR-001 §10). The pattern is
 * the one `issue` already had: the service passes a pure decision, the
 * repository runs it on the locked row.
 */

import { assertRevision } from '../../../shared/domain/errors/record-changed.error';
import { admitsPrescribing, type PrescriptionStatus } from './prescription';
import {
  ControlledSubstanceNotPrescribableError,
  PrescriptionDraftOfAnotherPrescriberError,
  PrescriptionEncounterNotOpenError,
  PrescriptionNotEditableError,
  PrescriptionOfAnotherPrescriberError,
} from './prescription.errors';

/** What a write needs to know about the prescription it locked. */
export interface LockedPrescription {
  status: PrescriptionStatus;
  prescriberId: string;
  /** The attention's status, read after locking it. */
  encounterStatus: string;
}

/**
 * PR-005, PR-100, PR-121, PR-002. A draft is rewritten only as a draft, only
 * by its prescriber, only from the revision the screen read — another tab's
 * rewrite is not overwritten — and only while its attention admits
 * prescribing. In this order: the answer names the state first, as it always
 * did.
 */
export function assertDraftRewritable(
  row: LockedPrescription & { revision: number },
  rewrite: { prescriberId: string; revision: number },
): void {
  if (row.status !== 'DRAFT') {
    throw new PrescriptionNotEditableError(row.status);
  }
  assertDraftOfPrescriber(row.prescriberId, rewrite.prescriberId);
  assertRevision(row.revision, rewrite.revision);
  assertAttentionAdmitsPrescribing(row.encounterStatus);
}

/**
 * PR-109, PR-100, PR-002. Only what is in force is corrected — a draft is
 * rewritten, what is annulled stays annulled —, the new draft is in the name
 * of whoever corrects, and it is born in the same attention.
 */
export function assertCorrectable(
  row: LockedPrescription,
  prescriberId: string,
): void {
  if (row.status !== 'ACTIVE') {
    throw new PrescriptionNotEditableError(row.status);
  }
  if (row.prescriberId !== prescriberId) {
    throw new PrescriptionOfAnotherPrescriberError();
  }
  assertAttentionAdmitsPrescribing(row.encounterStatus);
}

/**
 * PR-107, PR-100, PR-002. Only what was discarded comes back, to its
 * prescriber, into a live attention.
 */
export function assertRestorable(
  row: LockedPrescription,
  prescriberId: string,
): void {
  if (row.status !== 'DISCARDED') {
    throw new PrescriptionNotEditableError(row.status);
  }
  assertDraftOfPrescriber(row.prescriberId, prescriberId);
  assertAttentionAdmitsPrescribing(row.encounterStatus);
}

/** PR-100, PR-107. A draft is its prescriber's, discarded or not. */
export function assertDraftOfPrescriber(
  draftPrescriberId: string,
  prescriberId: string,
): void {
  if (draftPrescriberId !== prescriberId) {
    throw new PrescriptionDraftOfAnotherPrescriberError();
  }
}

/** PR-002. On the locked attention. */
export function assertAttentionAdmitsPrescribing(
  encounterStatus: string,
): void {
  if (!admitsPrescribing(encounterStatus)) {
    throw new PrescriptionEncounterNotOpenError(encounterStatus);
  }
}

/**
 * PR-070 at the issue: «no generar, imprimir NI NUMERAR». The first line whose
 * concept carries the controlled mark refuses the issue, numbered from 1 as
 * the screen shows it.
 */
export function assertNoControlledLine(
  items: readonly { conceptId: string | null }[],
  controlled: ReadonlySet<string>,
): void {
  const line = items.findIndex(
    (item) => item.conceptId !== null && controlled.has(item.conceptId),
  );
  if (line >= 0) throw new ControlledSubstanceNotPrescribableError(line + 1);
}

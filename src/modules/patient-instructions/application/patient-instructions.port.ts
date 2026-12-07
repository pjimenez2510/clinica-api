import type {
  SheetMedication,
  SheetText,
} from '../domain/patient-instructions';
import type { Readability } from '../domain/patient-instructions-readability';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import type {
  PatientSheetSource,
  SheetContact,
} from '../../../shared/clinical/patient-sheet.port';

// What the proposal reads too lives in `shared/clinical/patient-sheet.port.ts`
// (A11, second cut); re-exported for this module's own files.
export type {
  PatientSheetSource,
  SheetContact,
  SheetFacts,
  SheetSites,
  SheetSource,
} from '../../../shared/clinical/patient-sheet.port';

/**
 * E22 (AS-405 to AS-410). What the patient's sheet reads and keeps. The sheet
 * is not the assistant's: it is read, edited and delivered with the assistant
 * off, so nothing here asks for the site switch.
 */

/** AS-410. The sheet exactly as it was handed over. */
export interface DeliveredSheet {
  text: SheetText;
  medications: SheetMedication[];
  readability: Readability | null;
  /** AS-418. The issued recetas it was composed from. */
  prescriptionIds: string[];
  /** AS-446. Who to turn to, as handed over; absent before D-290. */
  contact?: SheetContact;
}

export interface StoredSheet {
  text: SheetText;
  revision: number;
  delivered: DeliveredSheet | null;
  deliveredAt: Date | null;
}

/**
 * One write. `revision` is the one the caller read: 0 when nothing was saved
 * yet. `delivered` only when handing it over; a save keeps the last delivery.
 */
export interface SheetWrite {
  encounterId: string;
  revision: number;
  text: SheetText;
  delivered: DeliveredSheet | null;
  by: string;
  at: Date;
  /** AS-620 (EN-319). The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/**
 * The sheet's store: the reads the assistant's proposal makes too
 * (`PatientSheetSource`, in `shared/clinical`, lent to it by token) and what
 * only this module does — read the kept sheet and write it.
 */
export interface PatientInstructionsStore extends PatientSheetSource {
  stored(encounterId: string): Promise<StoredSheet | null>;
  /** AS-408. `null` when `revision` is not the stored one: nothing written. */
  save(write: SheetWrite): Promise<StoredSheet | null>;
}

export const PATIENT_INSTRUCTIONS_STORE = Symbol('PATIENT_INSTRUCTIONS_STORE');

/** Read in the access trail as what was read or printed. */
export const PATIENT_INSTRUCTIONS_RESOURCE_TYPE = 'patient_instructions';

import type {
  IssuedLine,
  SheetMedication,
  SheetText,
} from '../domain/patient-instructions';
import type { Readability } from '../domain/patient-instructions-readability';

/**
 * E22 (AS-405 to AS-410). What the patient's sheet reads and keeps. The sheet
 * is not the assistant's: it is read, edited and delivered with the assistant
 * off, so nothing here asks for the site switch.
 */

/** The caller's site scope for one permission, as `Principal.sitesFor` says it. */
export type SheetSites = 'all' | readonly string[];

/** What the attention gives the sheet, read when it is shown (AS-405, AS-406). */
export interface SheetFacts {
  encounterId: string;
  siteId: string;
  practitionerUserId: string;
  /** AS-405. The 002 of the attention is signed. */
  noteSigned: boolean;
  /** The day of the attention in `America/Guayaquil`, `YYYY-MM-DD`. */
  clinicalDate: string;
  patientName: string;
  practitionerName: string;
  /** AS-406. Every line of the issued recetas, in their order. */
  lines: IssuedLine[];
  /** AS-407. The warning signs written in each issued receta. */
  warningSigns: (string | null)[];
}

/** AS-410. The sheet exactly as it was handed over. */
export interface DeliveredSheet {
  text: SheetText;
  medications: SheetMedication[];
  readability: Readability | null;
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
}

export interface PatientInstructionsStore {
  /** `null` when the attention does not exist or is outside `sites` (EN-121). */
  facts(encounterId: string, sites: SheetSites): Promise<SheetFacts | null>;
  stored(encounterId: string): Promise<StoredSheet | null>;
  /** AS-408. `null` when `revision` is not the stored one: nothing written. */
  save(write: SheetWrite): Promise<StoredSheet | null>;
}

export const PATIENT_INSTRUCTIONS_STORE = Symbol('PATIENT_INSTRUCTIONS_STORE');

/** Read in the access trail as what was read or printed. */
export const PATIENT_INSTRUCTIONS_RESOURCE_TYPE = 'patient_instructions';

import type {
  IssuedLine,
  SheetMedication,
  SheetText,
} from '../domain/patient-instructions';
import type { Readability } from '../domain/patient-instructions-readability';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

/**
 * E22 (AS-405 to AS-410). What the patient's sheet reads and keeps. The sheet
 * is not the assistant's: it is read, edited and delivered with the assistant
 * off, so nothing here asks for the site switch.
 */

/** The caller's site scope for one permission, as `Principal.sitesFor` says it. */
export type SheetSites = 'all' | readonly string[];

/** AS-446. The telephone and address of the attention's site, as Identidad has them. */
export interface SheetContact {
  phone: string | null;
  address: string | null;
}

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
  /** AS-418. The issued recetas the medicines come from, by id. */
  prescriptionIds: string[];
  /** AS-407. The warning signs written in each issued receta. */
  warningSigns: (string | null)[];
  /** AS-407. The non-pharmacological advice written in each issued receta. */
  advice: (string | null)[];
  /** AS-446. Of the attention's site, never of the menu's. */
  contact: SheetContact;
}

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

/** AS-411. What the model may read: the signed Plan, diagnoses and the receta's advice. */
export interface SheetSource {
  plan: string;
  diagnoses: string[];
  warningSigns: string[];
  advice: string[];
}

export interface PatientInstructionsStore {
  /** AS-411. `null` while the 002 is not signed. */
  source(encounterId: string): Promise<SheetSource | null>;
  /**
   * AS-414. Which of `words` (folded: lowercase, no accents) begin the name of
   * a medicine of the CNMB.
   */
  medicinesAmong(words: readonly string[]): Promise<Set<string>>;
  /**
   * AS-574 (D-334). When the patient's next appointment starts: the first
   * booked or confirmed one, not released, after `after`, at the site and
   * with the practitioner of the attention, other than its own, and booked
   * once the attention had started; `null` when there is none.
   */
  nextControlAt(encounterId: string, after: Date): Promise<Date | null>;
  /** `null` when the attention does not exist or is outside `sites` (EN-121). */
  facts(encounterId: string, sites: SheetSites): Promise<SheetFacts | null>;
  stored(encounterId: string): Promise<StoredSheet | null>;
  /** AS-408. `null` when `revision` is not the stored one: nothing written. */
  save(write: SheetWrite): Promise<StoredSheet | null>;
}

export const PATIENT_INSTRUCTIONS_STORE = Symbol('PATIENT_INSTRUCTIONS_STORE');

/** Read in the access trail as what was read or printed. */
export const PATIENT_INSTRUCTIONS_RESOURCE_TYPE = 'patient_instructions';

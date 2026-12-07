import type { IssuedLine } from './patient-sheet';

/**
 * E22 (AS-411, AS-414, AS-574). What the assistant's proposal of the patient's
 * sheet reads of the attention, and nothing it could write: the sheet is
 * `patient-instructions`' (AS-405 to AS-410), whose store implements this
 * reader and lends only these reads by `PATIENT_SHEET_SOURCE` (audit A11,
 * second cut). Split out of `PatientInstructionsStore`
 * (`modules/assistant/application/patient-instructions.port.ts` until then):
 * the four reads and their types moved unchanged; `stored`, `save` and what
 * they carry stayed with the module.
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

/** AS-411. What the model may read: the signed Plan, diagnoses and the receta's advice. */
export interface SheetSource {
  plan: string;
  diagnoses: string[];
  warningSigns: string[];
  advice: string[];
}

export interface PatientSheetSource {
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
}

export const PATIENT_SHEET_SOURCE = Symbol('PATIENT_SHEET_SOURCE');

/** The sheet's clock and its proposal's: the app's, never PostgreSQL's now(). */
export const PATIENT_INSTRUCTIONS_CLOCK = Symbol('PATIENT_INSTRUCTIONS_CLOCK');
export type PatientInstructionsClock = () => Date;

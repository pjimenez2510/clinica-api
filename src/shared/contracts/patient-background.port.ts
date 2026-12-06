import type { AllergyVerification } from '../clinical/patient-allergy.port';

/**
 * EN-087, EN-085, EN-206. What `encounter` reads of the patient's background
 * — «sin alergias conocidas» and the active history — without knowing where
 * `clinical-record` keeps it (audit BA-3, ADR-008 amendment of 23-11, rule 6).
 *
 * `clinical-record` owns `patient_allergy`, `patient_allergy_absence` and
 * `patient_history` and answers this with its own repositories; the chart
 * summary and the background a signed note freezes ask through here. The
 * active allergies are NOT here: two modules already ask that one through
 * `SURVIVING_CHART_ALLERGY_READER` (`shared/clinical/patient-allergy.port.ts`).
 *
 * ⚠️ BOTH ARE READS AND NEITHER IS AUDITED. Whoever composes them into an
 * accountable read (the chart summary, EN-159) writes the trail entry; a
 * second one here would bury it (EN-123).
 */

/** EN-085. Whose history it is: the patient's own or a relative's. */
export type PatientHistoryKind = 'PERSONAL' | 'FAMILY';

/** EN-086. The account behind an entry, or behind ruling it out. */
export interface HistoryAuthor {
  id: string;
  name: string;
}

/** EN-085. One history entry as it is read. */
export interface HistoryView {
  id: string;
  /** The chart it was WRITTEN ON, which after a merge may be an absorbed one. */
  patientId: string;
  kind: PatientHistoryKind;
  description: string;
  /** Present exactly for `FAMILY` (`patient_history_family_names_relative`). */
  relative: string | null;
  recordedAt: Date;
  recordedBy: HistoryAuthor;
  /** `null` while the entry still counts. Never a deletion. */
  refutedAt: Date | null;
  /** EN-224. Optional: from the screen's list, when somebody said. */
  refutedNotes: string | null;
  refutedBy: HistoryAuthor | null;
  /** EN-225. The last change, or `null`: a date means earlier versions. */
  changedAt: Date | null;
}

/**
 * EN-087. «Sin alergias conocidas», as a clinician asserted it.
 *
 * ⚠️ THE AUTHOR AND THE INSTANT ARE THE SHAPE, not decoration on it. HL7's
 * International Patient Summary defines `nilknown` as «una afirmación positiva
 * por parte de un usuario clínico, **y no una posición por defecto afirmada por
 * un sistema informático a falta de otra información**», and a shape without a
 * name and a date could only ever express the second one.
 *
 * THE NAME TRAVELS BESIDE THE IDENTIFIER, unlike `authorId` on a note. This is
 * read on the permanent band of the consultation — «Sin alergias conocidas
 * (Dra. Villacís, 14-03-2026)» — and a screen that had to resolve the id would
 * either print a UUID or need a second call for one line of text. The
 * identifier travels too, because it is the identifier that a trail joins on.
 */
export interface AllergyAbsenceAssertion {
  id: string;
  /** The chart it was WRITTEN ON, which after a merge may be an absorbed one. */
  patientId: string;
  assertedById: string;
  /** The clinician's name, because it is what a person reads on the band. */
  assertedByName: string;
  assertedAt: Date;
  /** EN-323, EN-324. */
  verification: AllergyVerification;
}

export interface PatientBackgroundReader {
  /**
   * EN-087, PR-117. The standing assertion written on THIS chart, or `null`
   * («no registradas», the safe side). An absorbed chart answers `null`.
   */
  standingAbsenceFor(chartId: string): Promise<AllergyAbsenceAssertion | null>;

  /** EN-085, PA-055. The live entries of the chart and the charts it absorbed. */
  activeHistoryFor(chartId: string): Promise<HistoryView[]>;
}

/** Injection token. No caller ever names the adapter. */
export const PATIENT_BACKGROUND_READER = Symbol('PatientBackgroundReader');

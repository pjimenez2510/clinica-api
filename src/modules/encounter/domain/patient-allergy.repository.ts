/**
 * EN-080 to EN-083. What an allergy needs from storage, without naming a
 * database.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY THE ACTIVE LIST IS *NOT* HERE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * «Las alergias activas de una ficha» is the one question two modules ask, so
 * it lives in `shared/clinical/patient-allergy.port.ts` and is answered by one
 * statement for both (EN-084). Restating it here would create the second copy
 * that port exists to prevent — and the copy that forgets `chartScope` is the
 * one that hides the penicillin allergy of an absorbed chart.
 *
 * What IS here is everything only this module does: writing an allergy,
 * refuting one, and listing a chart's allergies INCLUDING the refuted ones,
 * which is a different question with a different answer (EN-082).
 */

import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import type {
  ActiveAllergy,
  AllergyAuthor,
  AllergyInformant,
  AllergyVerification,
} from '../../../shared/clinical/patient-allergy.port';
import type { AllergyCriticality } from '../../../shared/clinical/patient-allergy.port';

/**
 * One allergy as this module serves it: the active view plus the two columns
 * that say it was ruled out.
 *
 * ⚠️ THE REFUTED ROWS TRAVEL IN THE LISTING AND NOT IN THE READER, and the
 * split is EN-082 made into two shapes. «Saber que una alergia se descartó es
 * información clínica por derecho propio» — the patient who was told they were
 * allergic to penicillin and turned out not to be needs that on the record, or
 * in two years somebody writes it again and again withholds the right
 * antibiotic. What a prescription check needs is the opposite: only what is
 * still believed true.
 */
/**
 * EN-323. How a new allergy or assertion is born: confirmed when whoever
 * records it prescribes (`record:write`), unconfirmed otherwise, and then
 * with who said it.
 */
export type NewVerification =
  | { status: 'CONFIRMED'; informant: AllergyInformant | null }
  | { status: 'UNCONFIRMED'; informant: AllergyInformant };

export interface AllergyView extends ActiveAllergy {
  /** EN-082. `null` while the allergy still counts. Never a deletion. */
  refutedAt: Date | null;
  /** EN-082, EN-224. Why it was ruled out, when somebody said; optional. */
  refutedNotes: string | null;
  /** EN-086. `null` only for rows older than the column: nobody invents one. */
  recordedBy: AllergyAuthor | null;
  refutedBy: AllergyAuthor | null;
  /**
   * EN-225. When it was last changed —edited, refuted or reactivated—, or
   * `null` if never: a date means there are earlier versions to read.
   */
  changedAt: Date | null;
  /** EN-225. Who made that last change; `null` exactly when `changedAt` is. */
  changedBy: AllergyAuthor | null;
}

/** EN-086. Who stands behind an allergy, or ruled it out. */
export type { AllergyAuthor } from '../../../shared/clinical/patient-allergy.port';

/** EN-080, EN-083. Everything an allergy is born with. */
export interface NewAllergy {
  patientId: string;
  /**
   * EN-080. The CNMB concept when the allergen is a drug, absent otherwise.
   *
   * OPTIONAL BECAUSE HALF THE ALLERGIES OF A CLINIC ARE NOT DRUGS — foods,
   * latex, insect stings — and forcing a concept would make them unrecordable
   * or, worse, recordable as the wrong concept. The adapter still refuses a
   * concept from another catalogue (`CONCEPT_WRONG_CATALOGUE`).
   */
  substanceConceptId?: string;
  /** EN-080. The label, always: it is what a person reads on the screen. */
  substanceText: string;
  reaction?: string;
  /**
   * EN-083. Asked for and never defaulted by this module.
   *
   * The COLUMN defaults to `UNABLE_TO_ASSESS`, which is the honest value for a
   * row written by an import. What the caller must not be able to do is skip
   * the question and have the system assert `LOW` on their behalf, so the DTO
   * requires it explicitly.
   */
  criticality: AllergyCriticality;
  /** EN-086. The session's account; never a field of the request body. */
  recordedById: string;
  /**
   * EN-323. Confirmed or not, and who said it. Always said (review,
   * 03-12-2026): a path that forgot it would record a confirmed one without
   * anybody deciding so. Confirmed with no confirmer = by whoever records it.
   */
  verification: NewVerification;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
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

/** EN-087. Asserting it: the chart and whoever is asserting. */
export interface NewAllergyAbsence {
  /** The live chart. The service refuses an absorbed one, as `record` does. */
  patientId: string;
  /** The clinician. Never the system, which is the whole of the requirement. */
  assertedById: string;
  /**
   * EN-323. Confirmed or not, and who said it. Always said (review,
   * 03-12-2026): a path that forgot it would record a confirmed one without
   * anybody deciding so. Confirmed with no confirmer = by whoever records it.
   */
  verification: NewVerification;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/** EN-082. Ruling one out: the instant and the reason, never a deletion. */
export interface RefuteAllergy {
  /**
   * The chart the caller is looking at. The adapter resolves it AND the charts
   * it absorbed: an allergy written on an absorbed chart is refutable from the
   * survivor, because to the doctor it is one person.
   */
  patientId: string;
  allergyId: string;
  /** EN-224. Why it was ruled out, from the screen's list; optional. */
  notes: string | null;
  /** Taken once by the caller: the domain owns no clock. */
  now: Date;
  /** EN-086. The session's account. */
  refutedById: string;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/**
 * EN-225. What an edit may change: what the allergy SAYS. Never the chart,
 * never who recorded it or when (`patient_allergy_guard`). A key that is
 * absent is left as it is; `null` clears an optional column.
 */
export interface AllergyChanges {
  /**
   * The CNMB concept. ABSENT KEEPS IT, even when the text changes: a typo
   * fixed in the name must not silently stop the prescription check
   * (EN-084). Only an explicit `null` clears it, and the screen asks first.
   */
  substanceConceptId?: string | null;
  substanceText?: string;
  reaction?: string | null;
  criticality?: AllergyCriticality;
}

/** EN-225. Editing one allergy in place. */
export interface EditAllergy {
  /** The chart the caller is looking at, and the charts it absorbed. */
  patientId: string;
  allergyId: string;
  changes: AllergyChanges;
  /** EN-086. The session's account, the stamp's «quién». */
  editedById: string;
  /** Taken once by the caller: the domain owns no clock. */
  now: Date;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/** EN-224. Bringing back an allergy refuted by mistake. */
export interface ReactivateAllergy {
  patientId: string;
  allergyId: string;
  reactivatedById: string;
  /**
   * EN-330 (D-397). The session holds `record:write`: the allergy comes back
   * as it was. Without it, a confirmed one comes back unconfirmed.
   */
  prescribes: boolean;
  /** EN-330. Who said it now; the allergy's own when not sent. */
  informant?: AllergyInformant;
  now: Date;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/**
 * EN-225. One earlier version: the allergy as it was, read with the same
 * mapping as the current one, and who replaced it and when.
 */
export interface AllergyVersionView {
  version: number;
  replacedBy: AllergyAuthor;
  replacedAt: Date;
  allergy: AllergyView;
}

/**
 * EN-226. «Descartar estas y afirmar»: the allergies the screen listed are
 * refuted, with the bulk step's reason, and the assertion written, in one
 * transaction.
 */
export interface RefuteAndAssertNoKnownAllergies {
  patientId: string;
  allergyIds: readonly string[];
  /** D-140.3. `BULK_REFUTATION_NOTE`: where the refutation came from. */
  notes: string;
  /** Who refutes and who asserts: the same person, in the same act. */
  actorId: string;
  now: Date;
  /**
   * EN-319. The trail rows, written in the same transaction: one `refutation`
   * row per allergy THIS step ruled out, with its id, and one `assertion` row
   * for the assertion written.
   */
  audit: { refutation: WriteAudit; assertion: WriteAudit };
}

/**
 * EN-226. What the bulk step left: the assertion, and the allergies IT ruled
 * out — not the ones a colleague had ruled out already, which it skipped. It
 * is what «Deshacer» brings back, and what the trail records.
 */
export interface RefutedAndAsserted {
  assertion: AllergyAbsenceAssertion;
  refutedAllergyIds: string[];
}

/** EN-226. Withdrawing one assertion made by mistake. */
export interface RetractNoKnownAllergies {
  assertionId: string;
  /** The chart the caller is looking at, and the charts it absorbed. */
  patientId: string;
  retractedById: string;
  now: Date;
  /** EN-319. The trail row, written in the same transaction, when it moved. */
  audit: WriteAudit;
}

/**
 * EN-080 to EN-083. Writing, refuting and the full list including refuted
 * allergies; the active list is the shared reader's (EN-084), not this port's.
 */
/** EN-325. Confirming what someone who does not prescribe recorded. */
export interface ConfirmAllergy {
  /** The chart the caller is looking at; its absorbed charts included. */
  patientId: string;
  allergyId: string;
  /** Taken once by the caller: the domain owns no clock. */
  now: Date;
  confirmedById: string;
  /** EN-319. The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/** EN-325. Confirming the chart's standing «sin alergias conocidas». */
export interface ConfirmNoKnownAllergies {
  patientId: string;
  now: Date;
  confirmedById: string;
  audit: WriteAudit;
}

export interface PatientAllergyRepository {
  /**
   * EN-080, EN-083. Writes one allergy.
   *
   * ⚠️ IT REFUSES A CONCEPT FROM ANOTHER CATALOGUE, inside the same statement
   * that writes the row. `substance_concept_id` is a foreign key to
   * `catalog_concept`, which holds EVERY catalogue there is, so nothing in the
   * schema stops a CIE-10 disease or a DPA parish from being filed as the
   * substance somebody is allergic to — and it would then never match anything
   * a prescription checks, which is a check that silently passes.
   */
  record(allergy: NewAllergy): Promise<AllergyView>;

  /**
   * EN-082. Marks one allergy as ruled out. NEVER deletes it.
   *
   * `null` when the allergy is not on this chart or on any chart it absorbed —
   * the service turns that into `PATIENT_ALLERGY_NOT_FOUND`, one answer for
   * «no existe» and for «es de otra ficha», the line `ENCOUNTER_NOT_FOUND`
   * already took.
   *
   * ⚠️ AN ALLERGY OF HIGH CRITICALITY NEEDS A REASON (D-140.1), decided
   * under the row lock: `REFUTATION_REASON_REQUIRED`.
   *
   * ⚠️ IT REFUSES A SECOND REFUTATION, and that is not pedantry: the second
   * one would overwrite the instant and the reason of the first, and «quién la
   * descartó y por qué» is the information the requirement exists to keep.
   */
  refute(refutation: RefuteAllergy): Promise<AllergyView | null>;

  /**
   * EN-082. Every allergy of the chart, refuted ones included, worst first.
   *
   * THE CHART AND THE CHARTS IT ABSORBED (PA-055). A read by the bare
   * identifier hides half the list the day admissions repairs a duplicate, and
   * `patient-chart-scope.spec.ts` fails the build over it.
   */
  listFor(chartId: string): Promise<AllergyView[]>;

  /**
   * EN-087. Writes one «sin alergias conocidas», with its author and instant.
   *
   * ⚠️ IT IS AN INSERT AND NEVER AN UPDATE, and the table refuses the other
   * one. Asserting it again in June is a SECOND row, not the first one moved:
   * what a court asks is what the doctor who prescribed in March had in front
   * of them, and a row that keeps being overwritten cannot answer that.
   *
   * ⚠️ IT CAN STILL BE REFUSED BY THE DATABASE. `trg_patient_allergy_absence_
   * empty_chart` rejects an assertion over a chart — or a chart it absorbed —
   * that still has an unrefuted allergy. The service asks the same question
   * first so the caller gets a sentence instead of `INTEGRITY_RULE_FAILED`;
   * the trigger is what arbitrates the two simultaneous requests the service
   * cannot see, exactly as `NOTE_ALREADY_SIGNED` is arranged.
   */
  assertNoKnownAllergies(
    assertion: NewAllergyAbsence,
  ): Promise<AllergyAbsenceAssertion>;

  /**
   * EN-087. The chart's STANDING «sin alergias conocidas», or `null`.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * `null` MEANS «NO SE PREGUNTÓ», AND IT IS THE SAFE DIRECTION ON PURPOSE
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * An assertion stops standing the moment an allergy is recorded after it. It
   * was not wrong — it was true until that day — but it is no longer the last
   * word about the chart, and serving it would let a screen say «sin alergias
   * conocidas» about a person somebody has since found an allergy in. The case
   * that makes this concrete: asserted in March, penicillin recorded in April,
   * refuted in May. The chart is empty again and NOBODY HAS ASKED SINCE, so the
   * answer is «no se preguntó» until a clinician says otherwise.
   *
   * Going the other way — keeping March's assertion alive across everything
   * learned since — is precisely «una posición por defecto afirmada por un
   * sistema informático», which is the sentence the requirement exists to obey.
   *
   * THE CHART AND THE CHARTS IT ABSORBED (PA-055), on both halves of that
   * question: the assertion and the allergies that supersede it.
   */
  standingAbsenceFor(chartId: string): Promise<AllergyAbsenceAssertion | null>;

  /**
   * EN-225. Edits what one ACTIVE allergy says, under a row lock, with a new
   * stamp; the database archives the row it replaces. `null` when it is not
   * on this chart or one it absorbed; `ALLERGY_ALREADY_REFUTED` when it is
   * ruled out (it is reactivated first). Nothing to change is not an edit.
   */
  edit(edit: EditAllergy): Promise<AllergyView | null>;

  /**
   * EN-224. Brings a refuted allergy back to active, as one more version: the
   * refutation —who, when, why— stays in the version it leaves behind.
   * `null` when not found; `ALLERGY_NOT_REFUTED` when it is active.
   */
  reactivate(reactivation: ReactivateAllergy): Promise<AllergyView | null>;

  /**
   * EN-225. The versions the changes replaced, newest first; `null` when the
   * allergy is not on this chart or one it absorbed.
   */
  versionsOf(
    chartId: string,
    allergyId: string,
  ): Promise<AllergyVersionView[] | null>;

  /**
   * EN-226. Refutes the named allergies and asserts «sin alergias
   * conocidas», all or nothing, locking them IN ID ORDER so two steps over
   * the same chart cannot deadlock. `PATIENT_ALLERGY_NOT_FOUND` when one is
   * not on this chart; `ALLERGY_REFUTED_ALONE` when an active one is of HIGH
   * criticality (D-140.3); `CHART_HAS_ALLERGIES` when an active one was not
   * named (the database's `trg_patient_allergy_absence_empty_chart` decides).
   */
  refuteAndAssertNoKnownAllergies(
    request: RefuteAndAssertNoKnownAllergies,
  ): Promise<RefutedAndAsserted>;

  /**
   * EN-226. Withdraws one assertion, once. `false` when it is not on this
   * chart or was already withdrawn.
   */
  retractNoKnownAllergies(request: RetractNoKnownAllergies): Promise<boolean>;

  /**
   * EN-325. Confirms one unconfirmed active allergy, under its row lock;
   * `null` when it is not on this chart nor on one it absorbed. Throws
   * `AllergyAlreadyConfirmedError` or `AllergyAlreadyRefutedError`.
   */
  confirm(request: ConfirmAllergy): Promise<AllergyView | null>;

  /**
   * EN-325. Confirms the standing assertion; `null` when none stands. Throws
   * `AllergyAlreadyConfirmedError` when it already is.
   */
  confirmNoKnownAllergies(
    request: ConfirmNoKnownAllergies,
  ): Promise<AllergyAbsenceAssertion | null>;
}

/** Injection token. The application never names the adapter. */
export const PATIENT_ALLERGY_REPOSITORY = Symbol('PatientAllergyRepository');

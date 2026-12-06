/**
 * What the attention needs from storage, stated without naming a database.
 *
 * A PORT: the application depends on this and the Prisma adapter implements
 * it. `dependency-cruiser` enforces the direction.
 *
 * WHY THERE ARE QUESTIONS ABOUT PATIENTS, PRACTITIONERS AND APPOINTMENTS HERE.
 * EN-001 has to refuse a chart that does not exist or was absorbed by a merge,
 * EN-005 has to refuse an appointment that was annulled, and EN-029 has to
 * refuse a signature from a practitioner whose ACESS registration lapsed. NONE
 * of that is done by importing `patients`, `agenda` or `staff`: no module
 * imports another, and the day that rule is bent «for just one lookup» the
 * modules stop being modules. This module declares the fields it needs and its
 * own adapter answers them — the route `agenda` already took for AG-027 and
 * AG-090.
 *
 * WHAT IS DELIBERATELY ABSENT: anything that asks whether an appointment is
 * still attendable BEFORE creating the attention. EN-005 demands the check
 * happen «dentro de la misma transacción y con la fila de agenda bloqueada»,
 * so it is part of `open` and never a question a caller can ask first and act
 * on later — which is precisely the race AG-045 was left open by.
 */

import type { PatientChartStatus } from '../../../shared/contracts/patient-chart.port';
import type { SiteScopeFilter as SharedSiteScopeFilter } from '../../../shared/kernel/requester';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';
import type { AfterDischargeRefusal } from './practitioner-licence';
import type {
  CareModality,
  CarePlace,
  CareSetting,
  DischargeCondition,
  DiscontinuedOrigin,
  EncounterStatus,
  EncounterStatusFact,
  VisitSequence,
} from './encounter';
import type { StateChange } from './encounter-state';
import type { AnthropometryField, VitalSigns } from './vital-signs';
import type { TriggeringFact } from './patient-flow';

/**
 * An attention as this module serves it.
 *
 * ⚠️ NO CLINICAL CONTENT AND NO PATIENT NAME. The identifiers, the instants,
 * the state and the frozen age — nothing that says what the person has
 * (EN-124, SC-016). A listing is read by everybody holding `record:read` over
 * the site and leaves no row in `access_audit` (EN-123), so a value that is
 * never loaded cannot leak into a response, a log or a support screenshot.
 */
export interface EncounterView {
  /**
   * EN-220. Its 002 stands signed and it is not annulled: the summary of the
   * attention (DOC-111) can be downloaded. Absent where it was not read.
   */
  summaryAvailable?: boolean;
  id: string;
  siteId: string;
  practitionerId: string;
  patientId: string;
  /** `null` on a walk-in: EN-003 refuses to invent a cita to make one fit. */
  agendaEntryId: string | null;
  startedAt: Date;
  /** EN-010, EN-126. Present exactly on the four states that ended the act. */
  endedAt: Date | null;
  status: EncounterStatus;
  /**
   * EN-313. `null` until the doctor confirms it — at the signature that
   * discharges, or before with EN-215. Never `null` once DISCHARGED or
   * COMPLETED (`encounter_discharge_is_classified`).
   */
  careModality: CareModality | null;
  /** Derived by the database from `carePlace`. */
  careSetting: CareSetting;
  /** EN-012. The RDACAA «lugar de atención» code. */
  carePlace: CarePlace;
  /** EN-013. The MSP «Médico del Barrio» strategy. */
  medicoDelBarrio: boolean;
  /** EN-007, EN-313. `null` until confirmed, like `careModality`. */
  visitSequence: VisitSequence | null;
  /**
   * EN-008. The age the patient HAD that day, written by
   * `trg_encounter_freeze_age` and never recomputed.
   */
  ageYears: number | null;
  ageMonths: number | null;
  ageDays: number | null;
  /**
   * EN-312. The altitude its site has today, in metres; `null` while the site
   * has none (OR-058). The saturation of its taking is read with it (EN-310).
   */
  siteAltitudeMeters: number | null;
  dischargeCondition: DischargeCondition | null;
  /** EN-131, EN-147. Who settled the account, and why it was not the author. */
  closedById: string | null;
  closedAt: Date | null;
  closedBySubstituteReason: string | null;
  /** EN-166. Why and when it was annulled; `null` unless `ENTERED_IN_ERROR`. */
  /** EN-166, EN-218. Who and when always; the reason only if one was given. */
  annulment: { reason: string | null; at: Date } | null;
  /** EN-167. Why, from where and when it was interrupted; `null` unless `DISCONTINUED`. */
  interruption: { reason: string; origin: DiscontinuedOrigin; at: Date } | null;
  /** EN-128. Why the patient stepped out and since when; `null` unless `ON_HOLD`. */
  hold: { reason: string; at: Date } | null;
}

/**
 * EN-001. The two facts this module needs about a chart, and no more.
 *
 * NOT THE NAME, NOT THE DOCUMENT, NOT THE BIRTH DATE. The age is frozen by a
 * trigger that reads `patient` itself (EN-008), so nothing here needs to carry
 * a birth date across the boundary — and a field that is never loaded is a
 * field that cannot end up in a log.
 */
// Defined in the contract `clinical-record` asks `patients` through (BA-3).
export type { PatientChartStatus };

/**
 * EN-237. The chart that absorbed another: what an attention opened on the
 * absorbed one reads from, and what its screen names and links to.
 */
export interface SurvivingChart {
  id: string;
  /** PA-002. The number people quote; the screen says it, never the id. */
  mrn: string;
}

/** EN-011, EN-029. Who the caller is, clinically, and whether they may sign. */
export interface PractitionerIdentity {
  practitionerId: string;
  /**
   * EN-029, ST-002. The ACESS registration number, `null` when none is on
   * file — and then the practitioner may not sign.
   */
  acessRegistration: string | null;
  /**
   * EN-029, ST-002. `null` when no expiry date is on file — and then the
   * practitioner may not sign either.
   *
   * A CALENDAR DATE AND NOT AN INSTANT (`acess_expires_on` is a `date`): a
   * registration lapses on a day, not at a moment, and turning it into an
   * instant is where the time-zone bugs come from.
   */
  acessExpiresOn: Date | null;
}

/** EN-003, EN-127. Everything an attention is born with. Nothing is optional by accident. */
export interface NewEncounter {
  siteId: string;
  practitionerId: string;
  patientId: string;
  /**
   * EN-003. Absent on a walk-in, and that is half the consultation: forcing a
   * cita to exist produces fictitious appointments with falsified hours, which
   * is what destroys the inasistencia metric of AG-080.
   */
  agendaEntryId?: string;
  /**
   * EN-034. A DATUM and not `now()`. Art. 5 asks the history to be filled «de
   * forma simultánea a la atención, CUANDO SEA POSIBLE», and that clause is a
   * permission: the home visit and the network outage exist. What the
   * requirement forbids is the opposite — recording a 10:00 consultation at
   * 20:00 and having it stored as 20:00, which moves the neonate's frozen age
   * by a whole day.
   */
  startedAt: Date;
  /**
   * EN-313 (D-306 §3, D-307 §10). The service never passes it: the attention
   * is born unclassified and the signature that discharges says it. Only a
   * fixture writing straight to storage sets it.
   */
  careModality?: CareModality;
  /** EN-012. Absent: the column's «1 Establecimiento de salud». */
  carePlace?: CarePlace;
  /** EN-013. Absent: outside the strategy. */
  medicoDelBarrio?: boolean;
  /** EN-007, EN-313. Like `careModality`: never from the service. */
  visitSequence?: VisitSequence;
  /**
   * EN-133. The account that opened it: the actor of its first state row.
   * The service always names it; only a fixture writing straight to storage
   * leaves it out, and its trail then says nobody.
   */
  openedById?: string;
  /** EN-319. The opening's trail row, written in the same transaction. */
  audit: WriteAudit;
}

/**
 * EN-133. One change of state of an attention, as the database recorded it:
 * the act that produced it, who and when. `from` is `null` on the opening.
 */
export interface EncounterStatusChange {
  from: EncounterStatus | null;
  to: EncounterStatus;
  fact: EncounterStatusFact;
  /** The user's display name; `null` when no stamp names one (D-177.4). */
  byName: string | null;
  at: Date;
  /** EN-128. Why the patient stepped out; only on `PUT_ON_HOLD`. */
  reason: string | null;
}

/** EN-015, EN-162. One page of a chart's attentions, in chronological order. */
export interface ChartHistoryQuery {
  /**
   * The chart asked about. The adapter resolves it AND the charts it absorbed
   * (PA-055): a read by the bare id makes half a history disappear the day
   * admissions repairs a duplicate, and `patient-chart-scope.spec.ts` fails
   * the build over exactly that.
   */
  patientId: string;
  /** EN-121. The caller's own resolved scope, never a site they named. */
  sites: SiteScopeFilter;
  /**
   * EN-208. Only the attentions born of this appointment, in any state but
   * annulled in error — the closed ones included, so they can be READ.
   */
  agendaEntryId?: string;
  /**
   * EN-162. Which page, 1-based, and how many rows it holds.
   *
   * ⚠️ THE WINDOW IS NOT OPTIONAL AND HAS NO DEFAULT HERE. A port with an
   * optional page is a port that answers «todas» to whoever forgets it, which
   * is the whole of the defect: the chronic patient of ten years is the case
   * that breaks it, and the caller who forgets is never the one who tests it.
   * The DTO is where the default lives, because that is where a caller who
   * said nothing can be answered with something.
   */
  page: number;
  pageSize: number;
}

/**
 * EN-162. One page of a chart's history, with how many there are in all.
 *
 * ⚠️ THE `total` IS THE HALF THAT MAKES A PAGE READABLE. Without it a screen
 * showing twenty cannot tell «son veinte» from «son las veinte primeras de
 * ciento treinta y siete», and the only way to find out is to ask for
 * everything — which is what the pagination exists to stop. Same shape as the
 * patient register (PA-006) and the catalogue tree; a third form of the same
 * answer is a third thing every client has to learn.
 */
export interface EncounterPage {
  items: readonly EncounterView[];
  total: number;
}

/**
 * The caller's site scope, as `Principal.sitesFor` states it: every site, or
 * an explicit list. Declared here so the port does not import authorisation
 * machinery — the DOMAIN only needs to know which of the two shapes it got.
 */
export type SiteScopeFilter = SharedSiteScopeFilter;

/** EN-146. The attentions one practitioner has not closed. */
/**
 * EN-146. An attention nobody closed, with who it is for: by name and chart
 * number, which is what lets the practitioner find it. Nothing clinical.
 */
export interface StillOpenEncounter extends EncounterView {
  patient: { name: string; mrn: string };
}

export interface OpenEncountersQuery {
  /** Absent means «everyone in my scope», which is what a supervisor reads. */
  practitionerId?: string;
  sites: SiteScopeFilter;
}

/** EN-121. One attention, by id, within the caller's scope. */
export interface EncounterQuery {
  encounterId: string;
  sites: SiteScopeFilter;
}

/**
 * EN-060, EN-067. The vital signs of one attention, as they come back.
 *
 * THE BMI IS HERE AND IS NEVER AN INPUT (EN-061): `trg_encounter_vitals_bmi`
 * writes it, and this is the field that carries it back so the screen can show
 * the number that is actually stored rather than one it computed itself.
 */
export interface VitalSignsView extends VitalSigns {
  encounterId: string;
  /** `null` while either the weight or the height is missing. */
  bmi: number | null;
  measuredAt: Date;
  /**
   * EN-143. Who took the current reading, IN the datum (D-048). `null` only
   * for takings older than the column, which nobody can give an author to.
   */
  recordedBy: { id: string; name: string } | null;
  /** EN-143. Who corrected the taking last, and when; `null` if nobody did. */
  correctedBy: { id: string; name: string } | null;
  correctedAt: Date | null;
}

/**
 * EN-211, D-127. A taking that a correction REPLACED, as it was, with who
 * replaced it and when. The database wrote it (EN-210); nobody chose to.
 */
export interface VitalsVersionView {
  /** 1 is the first taking replaced; the current one is not a version. */
  version: number;
  replacedBy: { id: string; name: string };
  replacedAt: Date;
  taking: VitalSignsView;
  /**
   * EN-305, EN-306. The correction that replaced this taking was a test, and
   * counts in no figure. `null` for every real correction.
   */
  testMark: {
    by: { id: string; name: string };
    at: Date;
    reason: string;
  } | null;
  /**
   * EN-315. The test mark this correction had was annulled: it counts again,
   * `testMark` is `null`, and this says who annulled it, when and why.
   */
  annulledTestMark: {
    by: { id: string; name: string };
    at: Date;
    reason: string;
  } | null;
}

/**
 * EN-135 to EN-139. What the board is told, and by which documented fact.
 *
 * ⚠️ IT WRITES A COLUMN OF `agenda_entry`, WHICH IS ANOTHER MODULE'S TABLE,
 * AND THAT IS WHY IT IS A PORT. EN-134 puts the subject status there on
 * purpose — the patient is in the waiting room before any attention exists —
 * so this module owns the VERBS and `agenda` owns the ROW. The boundary the
 * architecture protects is the import graph, and nothing here imports
 * `modules/agenda`: the adapter of THIS module writes the column, inside the
 * same transaction as the fact that justifies it.
 *
 * WHY IN THE SAME TRANSACTION: a board updated after the fact commits is a
 * board that can disagree with the record when the second statement fails, and
 * D-A-008's whole argument is that a board which can be wrong stops being
 * believed.
 */
export interface SubjectStatusStamp {
  encounterId: string;
  fact: TriggeringFact;
  now: Date;
}

/**
 * EN-228, D-134.3, D-140.4. What the service decided about correcting the
 * taking after the discharge: `record:sign` at the attention's site, a
 * practitioner profile and an ACESS registration in force — the same rule as
 * the coding (D-117.13). Decided whatever the state the service read; the
 * refusal is the sentence the adapter gives if it finds the discharge under
 * the lock.
 */
export interface VitalsCorrectionAuthority {
  mayCorrectAfterDischarge: boolean;
  afterDischargeRefusal?: AfterDischargeRefusal;
}

/** The attention's port, described at the top of this file. */
export interface EncounterRepository {
  /**
   * EN-001. The chart's merge state, or `null` when no such chart exists.
   *
   * BOTH ANSWER THE SAME REFUSAL (`PATIENT_CHART_NOT_OPEN`) and the port still
   * distinguishes them, because the port describes storage and the policy is
   * the service's: a port that returned a boolean would have decided, here,
   * that «no existe» and «la absorbieron» are the same thing — and they are
   * only the same thing on THIS route.
   */
  findPatientChart(patientId: string): Promise<PatientChartStatus | null>;

  /**
   * EN-237 (D-169.2). The chart that absorbed `patientId`, or `null` when no
   * merge did — including when `patientId` is itself a survivor, or does not
   * exist. One level up is all there is (PA-046).
   */
  findSurvivingChart(patientId: string): Promise<SurvivingChart | null>;

  /** EN-011, EN-029. The caller's clinical identity, or `null` if they have none. */
  findPractitionerByUser(userId: string): Promise<PractitionerIdentity | null>;

  /**
   * EN-003 to EN-006, EN-017, EN-127. Writes the attention.
   *
   * ⚠️ EN-005 IS PART OF THIS METHOD AND CANNOT BE ANYTHING ELSE. When the
   * attention names a cita, the adapter LOCKS that agenda row inside the same
   * transaction and refuses an annulled or absent one. Exposing «¿se puede
   * atender esta cita?» as a separate question would let a caller check first
   * and insert afterwards, which is the race that leaves a cancelled
   * appointment holding a registered attention — two facts, both true, that
   * contradict each other.
   *
   * ⚠️ AND IT DOES NOT CHECK FOR A SECOND ATTENTION THAT DAY (EN-006). The
   * ministry demands «tantas consultas como atenciones médicas recibidas», so
   * there is no uniqueness by patient and date to enforce and no method here
   * that could be mistaken for one. The real duplicate — two rows for one
   * consultation — is prevented by `encounter_one_live_per_agenda_entry`: one
   * LIVE attention per appointment (EN-168); an annulled one stays as trail.
   */
  open(encounter: NewEncounter): Promise<EncounterView>;

  /** EN-121, EN-122. One attention within the caller's scope, or `null`. */
  findById(query: EncounterQuery): Promise<EncounterView | null>;

  /**
   * EN-133. The state trail of one attention within the caller's scope,
   * oldest first, or `null` when the attention is not there to read.
   */
  statusHistoryOf(
    query: EncounterQuery,
  ): Promise<EncounterStatusChange[] | null>;

  /**
   * EN-015. One chart's attentions — and its absorbed charts' — newest first.
   *
   * CHRONOLOGICAL IS ART. 5 OF THE A.M. 00115-2021, and «incluidas las
   * absorbidas» is D-038 applied here: a merge re-points nothing (D-031), so
   * the attentions of the absorbed chart keep their `patient_id` and are only
   * reachable through the link.
   *
   * EN-162. ONE PAGE AND THE TOTAL, never the whole history. The count is over
   * the SAME predicate as the page — chart scope and site scope included — or
   * the screen would offer pages of attentions it is not allowed to read.
   */
  historyOf(query: ChartHistoryQuery): Promise<EncounterPage>;

  /**
   * EN-146. What nobody has closed, oldest first.
   *
   * ⚠️ THIS IS WHAT REPLACES THE AUTOMATIC CLOSURE, and there is no other half
   * (EN-145, D-A-010). It is served by the partial index
   * `encounter_still_open_by_practitioner`, partial so it stays small BY
   * CONSTRUCTION: rows leave the index when they close, exactly like
   * `encounter_pending_report`.
   *
   * OLDEST FIRST because the list is read to find what is being forgotten, and
   * the thing being forgotten is the oldest one.
   */
  listStillOpen(query: OpenEncountersQuery): Promise<StillOpenEncounter[]>;

  /**
   * EN-130, EN-138. Moves the attention to `DISCHARGED` because a note was
   * signed, in the SAME transaction as the signature.
   *
   * ⚠️ IT IS ON THE NOTE'S PORT AND NOT ON THIS ONE — see
   * `clinical-note.repository.ts`. Stated here so the absence is a decision
   * that was written down: a discharge that could commit without its signature
   * would be an attention declared clinically finished with nothing signed,
   * which is the record art. 5 calls «estadística y no historia».
   */

  /**
   * EN-060 to EN-063, EN-067, EN-136. Writes the ONE set of vital signs an
   * attention has, creating it or replacing it.
   *
   * AN UPSERT AND NOT AN INSERT, because `encounter_vitals.encounter_id` is
   * the primary key: there is at most one taking per attention (EN-067), the
   * route is a `PUT`, and asking twice must not create a second row. The
   * consequence is stated in the requirement and worth repeating: a second
   * taking OVERWRITES the first and there is no history of the two. For
   * outpatient care that is right; the day the clinic monitors blood pressure
   * for an hour it needs another table.
   *
   * EN-143. `authorId` is the session's account: the AUTHOR of a first
   * taking, the CORRECTOR of a later one. A correction never replaces who
   * took the reading, nor when (unless the caller names a new instant).
   */
  saveVitals(
    query: EncounterQuery,
    vitals: VitalSigns,
    authorId: string,
    /**
     * EN-228, D-134.3, D-140.4. Whether the author may correct the taking of
     * a discharged attention, and why not. Asked again under the attention's
     * lock: a discharged attention is corrected only when it may.
     */
    authority: VitalsCorrectionAuthority,
    /**
     * EN-319. The trail row, written in the same transaction with the
     * attention's id — the taking's key.
     */
    audit: WriteAudit,
  ): Promise<VitalSignsView>;

  /** EN-068. The vital signs of one attention, or `null` when none were taken. */
  findVitals(query: EncounterQuery): Promise<VitalSignsView | null>;

  /**
   * EN-063, EN-217. The mandatory anthropometry still missing on the
   * attention, by API field name — `encounter_anthropometry_pending`, the
   * same function the signature and its deferred trigger ask: the frozen age,
   * and the chart's PREGNANT record (PA-034, absorbed charts included) in
   * force on the clinical date.
   */
  anthropometryPending(encounterId: string): Promise<AnthropometryField[]>;

  /**
   * EN-063. The anthropometry the attention demands, whatever was measured —
   * `encounter_anthropometry_required`, the rule `anthropometryPending` reads
   * too. It lets the screen mark the mandatory boxes before the first taking.
   */
  anthropometryRequired(encounterId: string): Promise<AnthropometryField[]>;

  /**
   * EN-211. The takings corrections replaced, newest first; empty when the
   * taking was never corrected or the attention is not in the requester's
   * sites.
   */
  findVitalsVersions(query: EncounterQuery): Promise<VitalsVersionView[]>;

  /**
   * EN-135. Records that the vital-signs form was OPENED — nothing clinical is
   * written, only the board moves.
   *
   * A METHOD OF ITS OWN AND NOT A FLAG ON `saveVitals`: opening the form and
   * saving it are two facts that prove two different things (EN-135, EN-136),
   * and half an hour can pass between them. That gap is precisely what the
   * board is for — it is how «la están preparando» is told apart from «lista
   * para pasar».
   */
  stampSubjectStatus(stamp: SubjectStatusStamp): Promise<void>;
}

/**
 * What a state change writes, shared with the pure machine.
 *
 * Re-exported from the port so an adapter or a double does not have to know
 * which domain file the machine happens to live in — the same courtesy
 * `agenda.repository.ts` extends for `AgendaEntryStatus`.
 */
export type { StateChange };

/** Injection token. The application never names the adapter. */
export const ENCOUNTER_REPOSITORY = Symbol('EncounterRepository');

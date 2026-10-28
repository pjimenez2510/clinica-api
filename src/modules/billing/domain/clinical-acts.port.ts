import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { PatientIdentity } from './patient-identity';

/**
 * WHAT WAS DONE, as the money side needs to read it — and nothing more.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ⚠️ WHY THIS PORT EXISTS INSTEAD OF AN IMPORT FROM `modules/encounter`
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * No module imports another (ADR-008 §3), and «just for one lookup» is how
 * modules stop being modules. Billing declares here the facts it needs about a
 * visit and ITS OWN adapter answers them, exactly as it already does for the
 * patient's identification (BI-082) and as `agenda` does for the merge state
 * of a chart.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ⚠️ AND EVERY METHOD HERE IS A READ. THERE IS NO WRITE AND THERE NEVER WILL BE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * BI-004: «what was done» and «what is charged» are two records that must
 * never become one. Voiding a charge cannot delete the procedure, and
 * amending a note cannot move money by itself. A port that cannot write
 * cannot break that rule by accident — and a port with no
 * `mayThisEncounterBeClosed` cannot grow into the payment gate that Ley 77
 * art. 9 forbids (BI-003, BI-120, BI-156).
 *
 * ⚠️ NOTHING HERE CARRIES A DIAGNOSIS OR A REASON FOR THE VISIT (BI-007).
 * What travels is what has to appear on an invoice — the name of a service —
 * plus the identifiers needed to tie a charge to the act it came from.
 */

/** `visit_sequence`, the two values the clinical side records. */
export const VISIT_SEQUENCES = ['FIRST_TIME', 'SUBSEQUENT'] as const;
export type VisitSequence = (typeof VISIT_SEQUENCES)[number];

/**
 * A procedure recorded during the visit.
 *
 * `serviceDate` is the date the procedure was PERFORMED, resolved in
 * `America/Guayaquil` by the adapter (BI-002, BI-052) — not the date the
 * cashier is looking at the screen. On almost every day the two coincide,
 * which is exactly why the difference has to be carried explicitly.
 */
export interface PerformedProcedure {
  encounterProcedureId: string;
  /**
   * BI-286. `encounter_procedure.procedure_code`, the tariff code frozen when
   * it was recorded: the procedure service with that code charges it, of any
   * edition of the tariff.
   */
  procedureCode: string;
  serviceDate: ClinicalDate;
  /** `encounter_procedure.quantity`, a whole number of times it was done. */
  quantity: number;
  /**
   * EN-246, BI-242. The ids of the removed rows this one was restored from,
   * newest first: a charge that still names one of them charges THIS act.
   */
  restoredFrom?: string[];
}

/**
 * A test asked for during the visit — ONE LINE of a service order.
 *
 * The tie to what it costs is the CODE `service_order_item.test_code` froze:
 * the exam IS its service (ADR-013, BI-284). Reading it back through the
 * order's catalogue concept would ask a different question.
 */
export interface OrderedExam {
  serviceOrderItemId: string;
  /** The service's `code`, frozen on the order line as `test_code`. */
  testCode: string;
  serviceDate: ClinicalDate;
  /** `CANCELLED` lines are not proposed: nobody did them. */
  cancelled: boolean;
}

/**
 * A visit, seen from the money side: what decides WHAT to propose, and never
 * whether care may proceed.
 *
 * `serviceId` is `null` more often than it looks — a walk-in has no
 * appointment to read it from — and that is a proposal with one line
 * missing, never an error: BI-155.
 */
export interface EncounterActs {
  encounterId: string;
  siteId: string;
  patientId: string;
  /** `encounter_status`. Only `ENTERED_IN_ERROR` changes what is proposed. */
  status: string;
  /** The date of the visit itself, in Ecuador. Prices the consultation line. */
  serviceDate: ClinicalDate;
  /**
   * RDACAA's first-time or subsequent: recorded, and no longer priced
   * (BI-158). EN-313: `null` while the attention is open and the doctor has
   * not confirmed it yet.
   */
  visitSequence: VisitSequence | null;
  /** BI-287. The service the appointment booked, what is charged. `null` for a walk-in. */
  serviceId: string | null;
  procedures: PerformedProcedure[];
  exams: OrderedExam[];
  /**
   * BI-180 (D-085 §3, §4). Whether any practitioner documented anything — a
   * note, a diagnosis, a procedure, a prescription or an order. An attention
   * interrupted without one is a patient who left before being seen.
   */
  clinicallyAttended: boolean;
}

/** BI-192. An exam order of the visit that nobody issued yet. */
export interface DraftOrderNotice {
  orderId: string;
  /** The practitioner who signs it, as the cashier calls them. */
  orderedByName: string;
  savedAt: Date;
}

/** BI-181. The states of a visit that has ended and can be charged. */
export const ENDED_ENCOUNTER_STATUSES = [
  'DISCHARGED',
  'DISCONTINUED',
  'COMPLETED',
] as const;
export type EndedEncounterStatus = (typeof ENDED_ENCOUNTER_STATUSES)[number];

/** BI-181 to BI-183. One ended visit still owed something, as caja lists it. */
export interface AwaitingCheckout {
  encounterId: string;
  status: EndedEncounterStatus;
  endedAt: Date;
  /** BI-182. `false` is a visit nothing was done in: nothing will be proposed. */
  clinicallyAttended: boolean;
  patient: PatientIdentity;
  /** The visit's open account, or `null` when it never went to caja. */
  account: { id: string; status: 'OPEN' } | null;
  /**
   * BI-194. Exams issued after the last settled account of this visit was
   * opened, chargeable and not charged anywhere: why a settled visit is
   * listed again. `0` when the visit has no settled account.
   */
  unchargedExams: number;
}

/**
 * The read port billing's own adapter implements over the clinical tables.
 * Reads only: see the file header for why it can never grow a write.
 */
export interface ClinicalActsRepository {
  /**
   * BI-150. Everything one visit did, in a single question.
   *
   * Scoped by site for the same reason every read in this module is: a visit
   * of another site answers `null`, indistinguishable from one that does not
   * exist (BI-135).
   */
  findEncounterActs(query: {
    encounterId: string;
    siteId: string;
  }): Promise<EncounterActs | null>;

  /**
   * BI-181. The site's visits that ended from `endedFrom` on and have no
   * settled account, most recent first. `ENTERED_IN_ERROR` never: it was not a
   * visit.
   */
  listAwaitingCheckout(query: {
    siteId: string;
    endedFrom: Date;
    /** BI-190. Before this edge, the never-charged ones are left out. */
    neverChargedBefore: Date;
  }): Promise<AwaitingCheckout[]>;

  /**
   * BI-192. The visit's exam orders still in draft: they propose no charge
   * (ORD-100), so caja has to be told before closing the account. Who wrote
   * each and since when — never which exams: a draft is not charged.
   */
  draftOrdersOf(query: {
    encounterId: string;
    siteId: string;
  }): Promise<DraftOrderNotice[]>;

  /**
   * BI-236. The state of the account's attention, and whether an exam order
   * is still in draft in it, so caja is told before closing whether the
   * attention closes with it (only a `DISCHARGED` one with no draft order
   * does; with one, it closes when the last draft is issued or discarded,
   * D-189). `null` when it is not at that site.
   */
  encounterStatusOf(query: {
    encounterId: string;
    siteId: string;
  }): Promise<{ status: string; hasDrafts: boolean } | null>;

  /**
   * D-119, BI-190. The unsettled ended visits older than the window, counted,
   * without the ones that are never charged.
   */
  countAwaitingBefore(query: {
    siteId: string;
    endedBefore: Date;
  }): Promise<number>;
}

export const CLINICAL_ACTS_REPOSITORY = Symbol('ClinicalActsRepository');

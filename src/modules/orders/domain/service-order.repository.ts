import type { SiteScopeFilter as SharedSiteScopeFilter } from '../../../shared/kernel/requester';
import type {
  EncounterStatus,
  ServiceOrderCategory,
  ServiceOrderItemStatus,
  ServiceOrderPriority,
  ServiceOrderStatus,
} from './service-order';
import type { PatientSex } from './analyte';
import type { Ageing } from './order-ageing';
import type { WriteAudit } from '../../../shared/audit/access-audit.port';

/**
 * What the ORDER needs from storage, stated without naming a database.
 *
 * A PORT: the application depends on this and the Prisma adapter implements
 * it. `dependency-cruiser` enforces the direction.
 *
 * ⚠️ IT ASKS ABOUT ATTENTIONS, PATIENTS AND CATALOGUE CONCEPTS AND IMPORTS
 * NONE OF THOSE MODULES. ORD-005 has to refuse an attention that no longer
 * admits content, ORD-004 has to refuse a concept from the wrong catalogue,
 * ORD-081 has to find a chart by its cedula — and no module imports another.
 * This module declares the facts it needs and its own adapter answers them,
 * the route `encounter` took for the chart and the practitioner.
 */

/**
 * The caller's site scope, as `Principal.sitesFor` states it.
 *
 * Declared here so the port does not import authorisation machinery: the
 * DOMAIN only needs to know which of the two shapes it got.
 */
export type SiteScopeFilter = SharedSiteScopeFilter;

/**
 * One order as this module serves it.
 *
 * ⚠️ NO PATIENT NAME, NO DIAGNOSIS, NO AMOUNT (ORD-002, ORD-024). The chart id
 * travels because the screen has to link to it; what the person HAS never
 * does, and neither does what the line costs — that is `charge_item`, in
 * `billing`.
 *
 * `number` is the legal number of ORD-006 (A.M. 00002393 art. 43): per site,
 * consecutive, without gaps, assigned by the database. The uuid addresses the
 * row; the number is what is printed and dictated over the phone.
 */
export interface ServiceOrderView {
  id: string;
  encounterId: string;
  siteId: string;
  patientId: string;
  orderedById: string;
  /** D-123. The signer's account: only it corrects, issues or discards a draft. */
  orderedByUserId: string;
  /** ORD-181, ORD-182. Raised by the database on every write of the draft. */
  revision: number;
  /**
   * ORD-006, ORD-098. Assigned by `service_order_number_assigned` when the
   * order is ISSUED, never by the code; `null` while it is a draft.
   */
  number: number | null;
  /** ORD-095 to ORD-099. */
  status: ServiceOrderStatus;
  /** ORD-099. When the draft was discarded; `null` otherwise. */
  discardedAt: Date | null;
  category: ServiceOrderCategory;
  priority: ServiceOrderPriority;
  clinicalNoteText: string | null;
  /**
   * ORD-158, ORD-159. The chart's sex frozen by the database when the order
   * was issued: what its header says. `null` while a draft or discarded.
   */
  patientSex: PatientSex | null;
  /** Maintained by `trg_service_order_item_pending`, never written by hand. */
  pendingItems: number;
  requestedAt: Date;
  items: readonly ServiceOrderItemView[];
}

/** ORD-002. One orderable asked for: the unit that ages and that is invoiced. */
export interface ServiceOrderItemView {
  id: string;
  /** ORD-002. Frozen at the moment of ordering, like the CIE-10 of a diagnosis. */
  testCode: string;
  testDisplay: string;
  /**
   * ORD-004 (D-218 §1). The TARIFF concept of the service's MSP code in force
   * on the clinical date; `null` when it had none.
   */
  conceptId: string | null;
  status: ServiceOrderItemStatus;
  /** `null` means pending. It is what the partial index is built on. */
  completedAt: Date | null;
  createdAt: Date;
  /** ORD-131. Some result already hangs from it, so it is not cancelled. */
  hasResults: boolean;
}

/** ORD-001, ORD-095. What composing an order needs to be told. */
export interface NewServiceOrder {
  encounterId: string;
  /**
   * ⚠️ NO `orderedById`, AND THE ABSENCE IS THE DECISION (ORD-001). The order
   * is signed by the PROFESSIONAL OF THE ATTENTION, read from `encounter`
   * inside the write, and never by an id the caller supplies. Two reasons, and
   * either is enough: an id in the request is an order somebody can file under
   * a colleague's name, and the treating professional is who the A.M. 00115-2021
   * makes responsible for what is written into that attention.
   */
  category: ServiceOrderCategory;
  priority: ServiceOrderPriority;
  clinicalNoteText?: string;
  lines: readonly NewOrderLine[];
  /** ORD-090. The caller's own resolved scope, never a site they named. */
  sites: SiteScopeFilter;
  /** ORD-191 (EN-319). The trail row, written in the same transaction. */
  audit: WriteAudit;
}

/**
 * ORD-002, ORD-004. One line of the request: THE SERVICE, and nothing else.
 *
 * Its TARIFF concept, when it has one, comes from the service's MSP code
 * (`service.msp_code`) resolved in force on the attention's clinical date
 * inside the transaction. A client that could send it could pair a blood
 * count with the code of a glucose.
 */
export interface NewOrderLine {
  /** ORD-010 (BI-284). An active service with an order extension. */
  serviceId: string;
}

/** ORD-009. One order, by id, within the caller's scope. */
export interface OrderQuery {
  orderId: string;
  sites: SiteScopeFilter;
}

/**
 * ORD-096. The draft rewritten whole: its category, priority, note and lines.
 * Same fields as composing, addressed by the order instead of the attention.
 */
export interface DraftRewrite extends Omit<NewServiceOrder, 'encounterId'> {
  orderId: string;
  /** ORD-181. The revision the writer read (`If-Match`). */
  revision: number;
}

/** ORD-098, ORD-181. Issuing the draft whose revision the issuer saw. */
export interface DraftIssue extends AuditedOrderQuery {
  revision: number;
}

/** ORD-099. Discarding a draft, and who does it. */
export interface DraftDiscard extends AuditedOrderQuery {
  userId: string;
}

/**
 * ORD-191 (EN-319). A write on one order by id: the query and the trail row
 * that goes in the write's transaction.
 */
export interface AuditedOrderQuery extends OrderQuery {
  audit: WriteAudit;
}

/**
 * ORD-020 to ORD-025. One entry of the worklist of orders with no result.
 *
 * ⚠️ WHAT IT CARRIES IS DELIBERATELY THIN (ORD-024). The list is opened by
 * everybody holding `record:read` over the site, refreshes on a screen people
 * leave open, and leaves NO audit row per entry (ORD-092) — so a diagnosis or
 * a reason for the visit travelling in it would be a disclosure nobody could
 * reconstruct afterwards. What is here is what the work needs: what was asked
 * for, for whom, when, and how long it has been.
 */
export interface PendingOrderEntry {
  orderId: string;
  /** ORD-006. What a paper report quotes back. Only issued orders are listed. */
  orderNumber: number;
  itemId: string;
  siteId: string;
  patientId: string;
  encounterId: string;
  orderedById: string;
  category: ServiceOrderCategory;
  priority: ServiceOrderPriority;
  testCode: string;
  testDisplay: string;
  requestedAt: Date;
  ageing: Ageing;
  /**
   * ORD-026, D-068 C. Whose order this is — ONLY when the listing was asked
   * for by cedula, by somebody who already holds that person's document.
   * `null` otherwise: the plain worklist carries no identity (ORD-024).
   */
  patientName: string | null;
}

/**
 * ORD-020, ORD-025, ORD-081. What the worklist is asked for.
 *
 * `chartId` is the CHART, and the adapter resolves it through `chartScope` so
 * an order placed on a chart that a merge later absorbed still appears
 * (ORD-093). `cedula` is ORD-081's paper-report path, resolved to a chart
 * first — and refused, never created, when no chart holds it.
 */
export interface PendingOrdersQuery {
  sites: SiteScopeFilter;
  category?: ServiceOrderCategory;
  examCode?: string;
  chartId?: string;
  /**
   * ORD-189. The chart the patient search picked, read as the PERSON's whole
   * scope in the same statement (`chartScopeOfSurvivor`): a merge landing
   * between resolving its survivor and listing would leave a stale id.
   * Never together with `chartId`.
   */
  personChartId?: string;
  /** ORD-026. Whether each entry carries the patient's name. */
  includePatientName?: boolean;
  /** ORD-021. Injected so the ageing of a listing is one consistent instant. */
  now: Date;
  limit: number;
}

/**
 * ORD-118. An issued order corrected in one step: its live lines cancelled and
 * a new draft written with them, in the same transaction.
 */
export interface CorrectedOrder {
  /** The same order, ISSUED, with its live lines now `CANCELLED`. */
  cancelled: ServiceOrderView;
  /** The new DRAFT, in the same attention, with the exams that were live. */
  draft: ServiceOrderView;
}

/** ORD-007. Cancelling one line that was asked for by mistake. */
export interface CancelOrderItem {
  orderId: string;
  itemId: string;
  sites: SiteScopeFilter;
  /** ORD-007. The session's account: who cancelled the line. */
  cancelledById: string;
  /**
   * EN-319. The trail row, written in the same transaction. It names the
   * LINE (`service_order_item`), so the stamp carries the item's id.
   */
  audit: WriteAudit;
}

/** ORD-118. Correcting an order: whose session cancels its live lines. */
export interface OrderCorrection extends OrderQuery {
  cancelledById: string;
  /**
   * EN-319. The two trail rows, written in the same transaction: the order
   * whose exams were cancelled and the draft that was born. The adapter fills
   * in each row's id.
   */
  audit: { cancelled: WriteAudit; draft: WriteAudit };
}

/**
 * The port for orders and their lines. Every read and write takes the caller's
 * site scope (ORD-090).
 */
export interface ServiceOrderRepository {
  /**
   * ORD-001 to ORD-005, ORD-095, ORD-097. Writes one DRAFT order and its lines.
   *
   * ═══════════════════════════════════════════════════════════════════════════
   * EVERY CHECK LIVES INSIDE THIS METHOD'S TRANSACTION
   * ═══════════════════════════════════════════════════════════════════════════
   *
   * The attention's state, the orderable still being active and the tariff
   * concept still being in force are three questions whose answer can change
   * between a read and a write: a catalogue release lands, the attention gets
   * closed by whoever is settling the account. Exposing any of them as a
   * question a caller can ask first and act on later is the race AG-045 was
   * left open by.
   *
   * ⚠️ ALL LINES OR NONE (ORD-003). A request for five exams that stores four
   * is a request in which nobody notices which one is missing.
   */
  compose(order: NewServiceOrder): Promise<ServiceOrderView>;

  /**
   * ORD-096, ORD-097. Replaces a draft's category, priority, note and lines,
   * with every check of `compose` made again inside the transaction. Refuses
   * with `ORDER_NOT_DRAFT` what is no longer a draft.
   */
  rewrite(request: DraftRewrite): Promise<ServiceOrderView>;

  /**
   * ORD-098. Issues a draft: the database gives it its number and the request
   * instant is the issue's. ORD-003 and ORD-005 are checked again, inside the
   * transaction, and so is the issuer's ACESS registration on the clinical
   * day of that instant (ORD-192): `ORDER_ISSUER_NOT_LICENSED`, with nothing
   * written and no number taken.
   */
  issue(query: DraftIssue): Promise<ServiceOrderView>;

  /** ORD-099. Discards a draft, keeping the row with who and when. */
  discard(request: DraftDiscard): Promise<ServiceOrderView>;
  /**
   * ORD-116. DISCARDED back to DRAFT, as it was: same id, same lines, who and
   * when cleared. `OrderNotDiscardedError` when it is not discarded.
   */
  restore(query: AuditedOrderQuery): Promise<ServiceOrderView>;

  /**
   * ORD-118. In ONE transaction: cancels every live line of an ISSUED order
   * (ORD-007) and writes a DRAFT in the same attention with the same category,
   * priority, clinical note and those exams, copied as they were frozen. If
   * anything fails, no line is cancelled. `OrderNotIssuedError` for an order
   * that is not issued, `OrderEncounterNotOpenError` when the attention no
   * longer admits orders, `OrderItemNotPendingError` when no line is live.
   * `OrderIssuerNotLicensedError` when the signer's ACESS registration is not
   * in force on the clinical day of the correction (ORD-193), before any line
   * is cancelled.
   */
  correct(request: OrderCorrection): Promise<CorrectedOrder>;

  /** ORD-009. One order with its lines, within the caller's scope. */
  byId(query: OrderQuery): Promise<ServiceOrderView | undefined>;

  /**
   * ORD-002, ORD-009. The orders of one attention, newest first. AU-072: an
   * attention outside `sites` throws `OrderEncounterNotFoundError`.
   */
  ofEncounter(
    encounterId: string,
    sites: SiteScopeFilter,
  ): Promise<ServiceOrderView[]>;

  /**
   * ORD-020 to ORD-025. The worklist of what was asked for and has not come
   * back, oldest first.
   *
   * ⚠️ IT COVERS EVERY CHANNEL (ORD-023), and that is the requirement this
   * whole module exists for: it is built on the ORDER, which always exists,
   * and never on how the result comes back. A hybrid paper-electronic worklist
   * that only shows the integrated laboratory improves ergonomics and makes
   * patients less safe — it is measured, and the number is 7,1 % of abnormal
   * results never communicated.
   */
  pending(query: PendingOrdersQuery): Promise<PendingOrderEntry[]>;

  /**
   * ORD-007, ORD-008. Cancels one line.
   *
   * SETS `completed_at` AS WELL AS THE STATUS, and both are needed: the status
   * is what a human reads, and `completed_at` is what takes the row out of the
   * partial index `service_order_item_pending` and makes
   * `trg_service_order_item_pending` lower `pending_items`. Setting only one of
   * the two leaves the worklist and the record disagreeing.
   */
  cancelItem(request: CancelOrderItem): Promise<ServiceOrderView>;

  /**
   * ORD-081. The live chart that holds this cedula, or `undefined`.
   *
   * ⚠️ IT ONLY READS. There is no counterpart that creates a chart, in this
   * port or anywhere in this module, and the absence IS ORD-080.
   */
  chartByCedula(cedula: string): Promise<string | undefined>;

  /**
   * ORD-189. The chart the patient search picked, as the chart its orders are
   * read through: itself when live, its survivor when a merge absorbed it, or
   * `undefined` when it does not exist. Reads only, like `chartByCedula`.
   */
  liveChartOf(patientId: string): Promise<string | undefined>;

  /**
   * ORD-115. The caller's drafts left behind: still `DRAFT`, signed by them,
   * in attentions that are neither open nor on hold — or saved more than
   * `STALE_DRAFT_AFTER_MS` before `now` in one that still is (D-130.3) —
   * oldest first.
   */
  staleDrafts(query: {
    userId: string;
    sites: SiteScopeFilter;
    now: Date;
  }): Promise<StaleDraftEntry[]>;
}

/** ORD-115. A draft nobody issued, as the practitioner's list shows it. */
export interface StaleDraftEntry {
  orderId: string;
  /** ORD-181. Issuing it from the list sends the revision listed. */
  revision: number;
  encounterId: string;
  encounterStatus: EncounterStatus;
  /** When the attention started; the screen prints its date in Ecuador. */
  encounterStartedAt: Date;
  patientName: string;
  category: ServiceOrderCategory;
  items: { testCode: string; testDisplay: string }[];
  savedAt: Date;
  /** ORD-005: `false` once the attention is terminal — it is only discarded. */
  canIssue: boolean;
}

/** Injection token. The application never names the adapter. */
export const SERVICE_ORDER_REPOSITORY = Symbol('ServiceOrderRepository');

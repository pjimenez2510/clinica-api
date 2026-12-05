import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  recordInTransaction,
  recordManyInTransaction,
} from '../../../shared/infrastructure/audit/access-audit-in-transaction';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import { assertRevision } from '../../../shared/domain/errors/record-changed.error';
import { CLINIC_TIME_ZONE } from '../../../shared/domain/clinic-time';
import {
  chartScope,
  chartScopeOfSurvivor,
  personCharts,
} from '../../../shared/infrastructure/prisma/patient-chart-scope';
import {
  ExamCategoryMismatchError,
  ExamNotOrderableError,
  OrderEncounterNotFoundError,
  OrderEncounterNotOpenError,
  OrderItemHasResultsError,
  OrderItemNotPendingError,
  OrderNotDiscardedError,
  OrderNotDraftError,
  OrderNotFoundError,
  OrderNotIssuedError,
} from '../domain/orders.errors';
import {
  admitsNewOrders,
  isPending,
  STALE_DRAFT_AFTER_MS,
} from '../domain/service-order';
import { ageingOf } from '../domain/order-ageing';
import { assertIssuerLicensed } from '../domain/issuer-licence';
import { orderCategoryOf } from '../domain/exam-catalogue.repository';
import { ORDERABLE } from './prisma-exam-catalogue.repository';
import type {
  CancelOrderItem,
  CorrectedOrder,
  DraftDiscard,
  DraftRewrite,
  NewOrderLine,
  NewServiceOrder,
  DraftIssue,
  OrderCorrection,
  AuditedOrderQuery,
  OrderQuery,
  PendingOrderEntry,
  PendingOrdersQuery,
  ServiceOrderRepository,
  ServiceOrderView,
  SiteScopeFilter,
  StaleDraftEntry,
} from '../domain/service-order.repository';
import { siteWhere } from '../../../shared/authorisation/site-scope';

/**
 * Order rows in, domain shapes out.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY EVERY CHECK IS INSIDE THE TRANSACTION THAT WRITES
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Three things can change between a read and a write here: the attention gets
 * closed by whoever is settling the account, a catalogue release retires the
 * tariff concept, the clinic disables the exam. A caller who could ask any of
 * them first and act later is the race AG-045 was left open by. So the state,
 * the catalogue and the validity are all resolved in the same transaction that
 * inserts the rows, and either everything lands or nothing does (ORD-003).
 *
 * ⚠️ NOTHING HERE READS OR WRITES AN AMOUNT (ORD-002). What the line costs is a
 * `charge_item` of `billing`, resolved from the price list of the payer on the
 * service date. A value that is never loaded cannot leak onto a clinical
 * screen.
 */

/** The catalogue an order line's MSP code is resolved in, when it has one (ORD-004). */
const TARIFF = 'TARIFF';

/** One order line with its frozen code and display (ORD-002). */
const ITEM_SELECT = {
  id: true,
  testCode: true,
  testDisplay: true,
  conceptId: true,
  status: true,
  completedAt: true,
  createdAt: true,
  // ORD-131. Whether any result hangs from it: such a line is not cancelled.
  _count: { select: { results: true } },
} satisfies Prisma.ServiceOrderItemSelect;

/** An order with its lines in the order they were created. */
const ORDER_SELECT = {
  id: true,
  encounterId: true,
  siteId: true,
  orderedById: true,
  // D-123. Who may correct, issue or discard the draft: the signer's account.
  orderedBy: { select: { userId: true } },
  revision: true,
  number: true,
  status: true,
  discardedAt: true,
  category: true,
  priority: true,
  clinicalNoteText: true,
  // ORD-158. Frozen at the issue: the header's sex, not the chart's today.
  patientSex: true,
  pendingItems: true,
  requestedAt: true,
  // The chart id travels because the screen links to it. NOTHING about what
  // the person HAS comes with it (ORD-024).
  encounter: { select: { patientId: true } },
  items: { orderBy: { createdAt: 'asc' }, select: ITEM_SELECT },
} satisfies Prisma.ServiceOrderSelect;

/** The shape `ORDER_SELECT` produces. */
type OrderRow = Prisma.ServiceOrderGetPayload<{ select: typeof ORDER_SELECT }>;

/** What one statement can say about a tariff concept, in an attention's date. */
interface ConceptRow {
  id: string;
  concept_code: string;
  system_code: string;
  in_force: boolean;
}

/** The `ServiceOrderRepository` adapter. */
@Injectable()
export class PrismaServiceOrderRepository implements ServiceOrderRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** ORD-001 to ORD-005, ORD-095. Writes one DRAFT order and its lines. */
  async compose(order: NewServiceOrder): Promise<ServiceOrderView> {
    const row = await this.prisma.$transaction(async (tx) => {
      /**
       * THE ATTENTION'S ROW, LOCKED FIRST. Agenda locks it FOR UPDATE when
       * reception marks «se fue sin ser atendido» or the doctor annuls the
       * attention; locking it here serialises the two, and every read below
       * —this transaction is READ COMMITTED— sees the attention as it ended
       * up. Without it, a write that read «open» an instant before the
       * annulment committed lands in an annulled attention.
       */
      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${order.encounterId}::uuid FOR UPDATE`;

      /**
       * ORD-005, ORD-090. The attention, inside the caller's scope, WITH ITS
       * STATE — and the site comes from here rather than from the request. An
       * order emitted at one site and stored under another breaks the scope of
       * everything that later hangs off it, and the caller has no business
       * choosing.
       */
      const encounter = await tx.encounter.findFirst({
        where: { id: order.encounterId, ...siteWhere(order.sites) },
        select: {
          id: true,
          siteId: true,
          status: true,
          // ORD-001. WHO SIGNS THE ORDER, taken from the attention and never
          // from the request. See the note on `NewServiceOrder`.
          practitionerId: true,
        },
      });
      if (!encounter) throw new OrderEncounterNotFoundError();
      if (!admitsNewOrders(encounter.status)) {
        throw new OrderEncounterNotOpenError(encounter.status);
      }

      const lines = await linesOf(tx, encounter.id, order.category, order.lines); // prettier-ignore

      // ORD-095. `status` is left to its default: the order is born a DRAFT,
      // and the database gives it no number until it is issued.
      const created = await tx.serviceOrder.create({
        data: {
          encounterId: encounter.id,
          siteId: encounter.siteId,
          orderedById: encounter.practitionerId,
          category: order.category,
          priority: order.priority,
          clinicalNoteText: order.clinicalNoteText ?? null,
          items: { create: lines },
        },
        select: ORDER_SELECT,
      });
      // ORD-191 (EN-319). The composition's row, in its transaction.
      await recordInTransaction(tx, order.audit, created.id);
      return created;
    });

    return toOrderView(row);
  }

  /**
   * ORD-096. The draft rewritten whole. Its lines are REPLACED: they never
   * left the consultation, so there is nothing to audit in removing them —
   * what is audited starts with the issue (ORD-007).
   */
  async rewrite(request: DraftRewrite): Promise<ServiceOrderView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const draft = await lockDraft(tx, request, {
        revision: request.revision,
      });
      const lines = await linesOf(tx, draft.encounterId, request.category, request.lines); // prettier-ignore

      await tx.serviceOrderItem.deleteMany({
        where: { serviceOrderId: draft.id },
      });
      const rewritten = await tx.serviceOrder.update({
        where: { id: draft.id },
        data: {
          category: request.category,
          priority: request.priority,
          clinicalNoteText: request.clinicalNoteText ?? null,
          items: { create: lines },
        },
        select: ORDER_SELECT,
      });
      await recordInTransaction(tx, request.audit, draft.id);
      return rewritten;
    });

    return toOrderView(row);
  }

  /**
   * ORD-098. DRAFT to ISSUED. The number is the database's
   * (`service_order_number_assigned` on the transition), and the request
   * instant is the issue's own, because the worklist ages from it (ORD-021)
   * and the cashier charges on its date.
   */
  async issue(query: DraftIssue): Promise<ServiceOrderView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const draft = await lockDraft(tx, query, { revision: query.revision });

      /**
       * ORD-003 and ORD-097, AGAIN. The draft may have waited an hour, and the clinic may
       * have disabled one of its services meanwhile: a retired one is not
       * issued. By the frozen code, which is the service's (ORD-002, BI-284).
       */
      const codes = [...new Set(draft.items.map((item) => item.testCode))];
      const exams = await tx.service.findMany({
        where: { ...ORDERABLE, code: { in: codes }, active: true },
        select: { kind: true },
      });
      if (codes.length === 0 || exams.length !== codes.length) {
        throw new ExamNotOrderableError();
      }
      // The kind is fixed once created (`trg_service_kind_is_fixed`); the
      // check stays because a different category would sit in the worklist
      // under the wrong filter.
      if (exams.some((exam) => orderCategoryOf(exam.kind) !== draft.category)) {
        throw new ExamCategoryMismatchError();
      }

      // The issue instant from the application's clock, like every other
      // instant this module writes (a cancellation, a discard): PostgreSQL's
      // own `now()` is a second clock, and the order was born «yesterday»
      // wherever the two disagreed (seen in the walks, which move the first).
      const issuedAt = new Date();

      // ORD-192, D-437 §1. The issuer's ACESS registration in force on the
      // clinical day of THIS instant, read inside the transaction like the
      // other checks of the issue: a registration lapses without anybody
      // writing, and the order goes out under the signer's name.
      const { orderedBy } = await tx.serviceOrder.findUniqueOrThrow({
        where: { id: draft.id },
        select: {
          orderedBy: {
            select: {
              user: {
                select: { acessRegistration: true, acessExpiresOn: true },
              },
            },
          },
        },
      });
      assertIssuerLicensed(orderedBy.user, issuedAt);

      await tx.serviceOrder.update({
        where: { id: draft.id },
        data: { status: 'ISSUED', requestedAt: issuedAt },
      });
      await recordInTransaction(tx, query.audit, draft.id);

      return tx.serviceOrder.findUniqueOrThrow({
        where: { id: draft.id },
        select: ORDER_SELECT,
      });
    });

    return toOrderView(row);
  }

  /** ORD-099. DRAFT to DISCARDED, with who and when; no row is deleted. */
  async discard(request: DraftDiscard): Promise<ServiceOrderView> {
    const row = await this.prisma.$transaction(async (tx) => {
      // ORD-099. Discarding adds nothing to the chart, so it is allowed even
      // once the attention closed: otherwise a draft left at the close stays
      // a draft forever, with nobody able to tidy it.
      const draft = await lockDraft(tx, request, { evenIfClosed: true });
      const discarded = await tx.serviceOrder.update({
        where: { id: draft.id },
        data: {
          status: 'DISCARDED',
          discardedAt: new Date(),
          discardedById: request.userId,
        },
        select: ORDER_SELECT,
      });
      await recordInTransaction(tx, request.audit, draft.id);
      return discarded;
    });

    return toOrderView(row);
  }

  /**
   * ORD-116. DISCARDED back to DRAFT, as it was a moment ago.
   *
   * Locked in the order every writer of the draft uses —attention first,
   * order second—, and judged on the locked row, so a second «Deshacer» finds
   * it already a draft. Who and when are cleared with the state:
   * `service_order_discard_states_who_and_when` refuses a draft that still
   * says it was discarded, and `service_order_guard_status` lets this one
   * transition through and nothing else with it.
   *
   * ⚠️ THE ATTENTION HAS TO ADMIT ORDERS (ORD-005), judged on the locked
   * row: annulling an attention discards its drafts (EN-218), and undoing
   * that afterwards would put a draft back into an attention that says it
   * never existed (revisión del 06-10-2026, M2). Discarding is still allowed
   * in a closed attention (ORD-099): it adds nothing.
   */
  async restore(query: AuditedOrderQuery): Promise<ServiceOrderView> {
    const row = await this.prisma.$transaction(async (tx) => {
      const found = await tx.serviceOrder.findFirst({
        where: { id: query.orderId, ...siteWhere(query.sites) },
        select: { encounterId: true },
      });
      if (!found) throw new OrderNotFoundError();

      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${found.encounterId}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "service_order" WHERE id = ${query.orderId}::uuid FOR UPDATE`;

      const current = await tx.serviceOrder.findUniqueOrThrow({
        where: { id: query.orderId },
        select: { status: true, encounter: { select: { status: true } } },
      });
      if (current.status !== 'DISCARDED') throw new OrderNotDiscardedError();
      if (!admitsNewOrders(current.encounter.status)) {
        throw new OrderEncounterNotOpenError(current.encounter.status);
      }

      const restored = await tx.serviceOrder.update({
        where: { id: query.orderId },
        data: { status: 'DRAFT', discardedAt: null, discardedById: null },
        select: ORDER_SELECT,
      });
      await recordInTransaction(tx, query.audit, query.orderId);
      return restored;
    });

    return toOrderView(row);
  }

  /**
   * ORD-118. «Corregir» an issued order: its live lines cancelled and a new
   * draft written with them, IN ONE TRANSACTION, so a failure writing the
   * draft leaves every line live.
   *
   * Locked in the order every writer uses —attention first, order second—,
   * and judged on the locked rows. The attention has to admit a new order
   * (ORD-005), because the draft is born in it; refused here, nothing has
   * been cancelled.
   *
   * ⚠️ ONLY THE LIVE LINES. A line with its result in (`COMPLETED`) is not
   * cancelled, as ORD-008 refuses, and is not asked for again: it was
   * answered. Nor one with SOME result (ORD-131): its report is edited. A
   * cancelled one stays as it was.
   *
   * ⚠️ THE LINES ARE COPIED AS THEY WERE FROZEN —code, name and tariff
   * concept— and not resolved again against the catalogue: what is corrected
   * is what the paper asked for. What has to be true to issue again (the exam
   * still active and of its type, ORD-003, ORD-097) is judged by the issue of
   * the new draft, as for any draft.
   */
  async correct(query: OrderCorrection): Promise<CorrectedOrder> {
    return this.prisma.$transaction(async (tx) => {
      const found = await tx.serviceOrder.findFirst({
        where: { id: query.orderId, ...siteWhere(query.sites) },
        select: { encounterId: true },
      });
      if (!found) throw new OrderNotFoundError();

      await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${found.encounterId}::uuid FOR UPDATE`;
      /**
       * ORD-131. The lines BEFORE the order, the order a report takes them
       * (lines `FOR UPDATE`, then the order through the `pending_items`
       * trigger): their results are read under this lock, so a report writing
       * under them has committed or waits, and the two cannot deadlock.
       */
      await tx.$queryRaw`SELECT id FROM "service_order_item" WHERE "service_order_id" = ${query.orderId}::uuid ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "service_order" WHERE id = ${query.orderId}::uuid FOR UPDATE`;

      const current = await tx.serviceOrder.findUniqueOrThrow({
        where: { id: query.orderId },
        select: {
          status: true,
          siteId: true,
          orderedById: true,
          // ORD-193. The signer's registration, read on the locked order.
          orderedBy: {
            select: {
              user: {
                select: { acessRegistration: true, acessExpiresOn: true },
              },
            },
          },
          category: true,
          priority: true,
          clinicalNoteText: true,
          encounter: { select: { status: true } },
          items: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              status: true,
              testCode: true,
              testDisplay: true,
              conceptId: true,
            },
          },
        },
      });
      // ORD-100. A draft is rewritten (ORD-096), not corrected.
      if (current.status !== 'ISSUED') throw new OrderNotIssuedError();
      if (!admitsNewOrders(current.encounter.status)) {
        throw new OrderEncounterNotOpenError(current.encounter.status);
      }
      // ORD-193, D-440. Correcting only serves to issue again, and the draft
      // could not be issued (ORD-192): refused BEFORE a line is cancelled, by
      // the issue's own rule on the clinical day of the application's clock.
      const correctedAt = new Date();
      assertIssuerLicensed(current.orderedBy.user, correctedAt);
      const pending = current.items.filter((item) => isPending(item.status));
      if (pending.length === 0) throw new OrderItemNotPendingError();
      // ORD-131 (D-139.1). A pending line with some result stays as it was,
      // like a completed one: its report is edited, not asked for again.
      const answered = await linesWithResults(tx, pending.map((item) => item.id)); // prettier-ignore
      const live = pending.filter((item) => !answered.has(item.id));
      if (live.length === 0) throw new OrderItemHasResultsError();

      // ORD-007. The three columns, as `cancelItem` writes them.
      await tx.serviceOrderItem.updateMany({
        where: { id: { in: live.map((item) => item.id) } },
        data: {
          status: 'CANCELLED',
          completedAt: correctedAt,
          cancelledById: query.cancelledById,
        },
      });
      const cancelled = await tx.serviceOrder.findUniqueOrThrow({
        where: { id: query.orderId },
        select: ORDER_SELECT,
      });

      const draft = await tx.serviceOrder.create({
        data: {
          encounterId: found.encounterId,
          siteId: current.siteId,
          orderedById: current.orderedById,
          category: current.category,
          priority: current.priority,
          clinicalNoteText: current.clinicalNoteText,
          items: {
            create: live.map((item) => ({
              testCode: item.testCode,
              testDisplay: item.testDisplay,
              conceptId: item.conceptId,
            })),
          },
        },
        select: ORDER_SELECT,
      });

      // EN-319. Two facts, two rows, in the transaction that wrote both.
      await recordManyInTransaction(tx, [
        {
          ...query.audit.cancelled,
          resourceId: query.audit.cancelled.resourceId ?? cancelled.id,
        },
        {
          ...query.audit.draft,
          resourceId: query.audit.draft.resourceId ?? draft.id,
        },
      ]);

      return { cancelled: toOrderView(cancelled), draft: toOrderView(draft) };
    });
  }

  /** ORD-009. One order, within the caller's scope. */
  async byId(query: OrderQuery): Promise<ServiceOrderView | undefined> {
    const row = await this.prisma.serviceOrder.findFirst({
      where: { id: query.orderId, ...siteWhere(query.sites) },
      select: ORDER_SELECT,
    });
    return row ? toOrderView(row) : undefined;
  }

  /** ORD-002, ORD-009. The orders of one attention, newest first. */
  async ofEncounter(
    encounterId: string,
    sites: SiteScopeFilter,
  ): Promise<ServiceOrderView[]> {
    // AU-071, AU-072. The attention itself within the caller's sites: an
    // empty list would answer «it exists and has no orders».
    const encounter = await this.prisma.encounter.findFirst({
      where: { id: encounterId, ...siteWhere(sites) },
      select: { id: true },
    });
    if (!encounter) throw new OrderEncounterNotFoundError();
    const rows = await this.prisma.serviceOrder.findMany({
      where: { encounterId, ...siteWhere(sites) },
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      select: ORDER_SELECT,
    });
    return rows.map(toOrderView);
  }

  /**
   * ORD-020 to ORD-025. What was asked for and has not come back, oldest
   * first.
   *
   * ⚠️ IT FILTERS ON `pending_items > 0` AND NOT ON A SUBQUERY, which is the
   * whole reason that denormalised counter exists: index predicates cannot
   * contain subqueries, so `service_order_pending_by_site` could not otherwise
   * be partial — and a partial index is what keeps this list answerable from
   * cache no matter how many orders the clinic has ever placed. The counter is
   * maintained by `trg_service_order_item_pending`, never by this file.
   *
   * ⚠️ AND THE CHART FILTER GOES THROUGH `chartScope` (ORD-093, PA-055). If the
   * patient had two charts and a merge absorbed one, an order placed on the
   * absorbed chart is STILL hers. Reading by a bare `patient_id` would return
   * half her history WITHOUT FAILING, which is the worst way to be wrong.
   */
  async pending(query: PendingOrdersQuery): Promise<PendingOrderEntry[]> {
    const person = query.personChartId
      ? await personCharts(this.prisma, query.personChartId)
      : null;
    const rows = await this.prisma.serviceOrder.findMany({
      where: {
        pendingItems: { gt: 0 },
        // ORD-100. A draft has lines without a result too, and nobody is
        // waiting for them: only what was issued is pending.
        status: 'ISSUED',
        ...siteWhere(query.sites),
        ...(query.category ? { category: query.category } : {}),
        ...(query.chartId ? { encounter: chartScope(query.chartId) } : {}),
        ...(person ? { encounter: chartScopeOfSurvivor(person) } : {}),
        items: {
          some: {
            completedAt: null,
            ...(query.examCode ? { testCode: query.examCode } : {}),
          },
        },
      },
      orderBy: [{ requestedAt: 'asc' }, { id: 'asc' }],
      take: query.limit,
      select: {
        id: true,
        siteId: true,
        encounterId: true,
        orderedById: true,
        number: true,
        category: true,
        priority: true,
        requestedAt: true,
        encounter: {
          select: {
            patientId: true,
          },
        },
        // ORD-026, ORD-161. Read only when asked: the plain worklist never
        // sees it. The chart the PAPER names (frozen at the issue): what the
        // laboratory checks the specimen against has to read the same.
        chartOfRecord: query.includePatientName
          ? {
              select: {
                givenName: true,
                secondGivenName: true,
                familyName: true,
                secondFamilyName: true,
              },
            }
          : false,
        items: {
          where: {
            completedAt: null,
            ...(query.examCode ? { testCode: query.examCode } : {}),
          },
          orderBy: { createdAt: 'asc' },
          select: { id: true, testCode: true, testDisplay: true },
        },
      },
    });

    /**
     * ORD-022. The promised turnaround belongs to the SERVICE's order
     * extension (BI-284), not to the line, so it is read once for every code
     * on the page rather than per row. A service retired since is still
     * resolved — `test_code` was frozen for exactly this.
     */
    const codes = [...new Set(rows.flatMap((r) => r.items.map((i) => i.testCode)))]; // prettier-ignore
    const turnaround = new Map<string, number | null>(
      (
        await this.prisma.service.findMany({
          where: { code: { in: codes } },
          select: { code: true, exam: { select: { turnaroundHours: true } } },
        })
      ).map((service) => [service.code, service.exam?.turnaroundHours ?? null]),
    );

    return rows.flatMap((order) =>
      order.items.map((item) => ({
        orderId: order.id,
        // ORD-100. Only issued orders are listed, and an issued one has its
        // number (`service_order_number_iff_issued`): a missing one is a
        // broken invariant, said aloud rather than printed as «N.º 0».
        orderNumber: issuedNumber(order.number),
        itemId: item.id,
        siteId: order.siteId,
        patientId: order.encounter.patientId,
        encounterId: order.encounterId,
        orderedById: order.orderedById,
        category: order.category,
        priority: order.priority,
        testCode: item.testCode,
        testDisplay: item.testDisplay,
        requestedAt: order.requestedAt,
        // ORD-026. The whole name: two surnames are what tell namesakes apart.
        patientName: order.chartOfRecord
          ? [
              order.chartOfRecord.givenName,
              order.chartOfRecord.secondGivenName,
              order.chartOfRecord.familyName,
              order.chartOfRecord.secondFamilyName,
            ]
              .filter(Boolean)
              .join(' ')
          : null,
        /**
         * ORD-022. `undefined` from the map — a code with no definition at all
         * — becomes `null`, «no hay plazo comprometido». It must not become a
         * default number: a made-up deadline says «va bien» or «lleva retraso»
         * about an exam nobody promised anything for, and both are lies.
         */
        ageing: ageingOf(
          order.requestedAt,
          query.now,
          turnaround.get(item.testCode) ?? null,
        ),
      })),
    );
  }

  /**
   * ORD-115. Not audited per entry (ORD-092): what travels is the patient's
   * name and what was asked for, never a diagnosis or the indication.
   */
  async staleDrafts(query: {
    userId: string;
    sites: SiteScopeFilter;
    now: Date;
  }): Promise<StaleDraftEntry[]> {
    const rows = await this.prisma.serviceOrder.findMany({
      where: {
        status: 'DRAFT',
        orderedBy: { userId: query.userId },
        OR: [
          { encounter: { status: { notIn: ['OPEN', 'ON_HOLD'] } } },
          // D-130.3, ORD-128. Still open, but forgotten: not touched for more
          // than a day. From the LAST EDIT (`updated_at`, the application's
          // clock through Prisma), not from its creation.
          {
            updatedAt: {
              lt: new Date(query.now.getTime() - STALE_DRAFT_AFTER_MS),
            },
          },
        ],
        ...siteWhere(query.sites),
      },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      // A ceiling, not a page: one practitioner's forgotten drafts, oldest
      // first — the ones most worth issuing or discarding.
      take: STALE_DRAFTS_LIMIT,
      select: {
        id: true,
        revision: true,
        encounterId: true,
        category: true,
        updatedAt: true,
        encounter: {
          select: {
            status: true,
            startedAt: true,
            patient: {
              select: {
                givenName: true,
                secondGivenName: true,
                familyName: true,
                secondFamilyName: true,
                // ORD-161. A draft names no chart yet: the one in force, as
                // its order will name it when issued. One level (PA-046).
                mergedInto: {
                  select: {
                    givenName: true,
                    secondGivenName: true,
                    familyName: true,
                    secondFamilyName: true,
                  },
                },
              },
            },
          },
        },
        items: {
          orderBy: { createdAt: 'asc' },
          select: { testCode: true, testDisplay: true },
        },
      },
    });

    return rows.map((order) => {
      const patient =
        order.encounter.patient.mergedInto ?? order.encounter.patient;
      return {
        orderId: order.id,
        revision: order.revision,
        encounterId: order.encounterId,
        encounterStatus: order.encounter.status,
        encounterStartedAt: order.encounter.startedAt,
        // ORD-026. The whole name: two surnames tell namesakes apart.
        patientName: [
          patient.givenName,
          patient.secondGivenName,
          patient.familyName,
          patient.secondFamilyName,
        ]
          .filter(Boolean)
          .join(' '),
        category: order.category,
        items: order.items,
        // ORD-128. «Guardado» is the last edit.
        savedAt: order.updatedAt,
        canIssue: admitsNewOrders(order.encounter.status),
      };
    });
  }

  /** ORD-007, ORD-008. Cancels one line, leaving the row where it is. */
  async cancelItem(request: CancelOrderItem): Promise<ServiceOrderView> {
    const row = await this.prisma.$transaction(async (tx) => {
      /**
       * ORD-008, ORD-124. The line is LOCKED before its status is read: a
       * report closing it at the same instant holds the same lock, and this
       * waits and then reads «COMPLETED» instead of writing «CANCELLED» over a
       * line with its results.
       */
      await tx.$queryRaw`
        SELECT 1 FROM "service_order_item"
         WHERE "id" = ${request.itemId}::uuid
           AND "service_order_id" = ${request.orderId}::uuid
           FOR UPDATE`;
      const item = await tx.serviceOrderItem.findFirst({
        where: {
          id: request.itemId,
          serviceOrderId: request.orderId,
          serviceOrder: siteWhere(request.sites),
        },
        select: {
          id: true,
          status: true,
          serviceOrder: { select: { status: true } },
        },
      });
      if (!item) throw new OrderNotFoundError();
      // ORD-100. A draft line is removed in the editor, not cancelled.
      if (item.serviceOrder.status !== 'ISSUED')
        throw new OrderNotIssuedError();
      if (!isPending(item.status)) throw new OrderItemNotPendingError();
      // ORD-131 (D-139.1). Read under the line's lock, so a report writing
      // under it at this instant has either committed or waits.
      if ((await linesWithResults(tx, [item.id])).size > 0) {
        throw new OrderItemHasResultsError();
      }

      /**
       * ORD-007. BOTH COLUMNS, and neither alone is enough: the status is what
       * a human reads, and `completed_at` is what takes the row out of
       * `service_order_item_pending` and makes the trigger lower
       * `pending_items`. Setting one and not the other leaves the record and
       * the worklist disagreeing about the same line. And WHO, which
       * `service_order_item_cancel_states_who` demands.
       */
      await tx.serviceOrderItem.update({
        where: { id: item.id },
        data: {
          status: 'CANCELLED',
          completedAt: new Date(),
          cancelledById: request.cancelledById,
        },
      });
      // EN-319. The line's row, in the cancellation's transaction.
      await recordInTransaction(tx, request.audit, item.id);

      return tx.serviceOrder.findFirstOrThrow({
        where: { id: request.orderId },
        select: ORDER_SELECT,
      });
    });

    return toOrderView(row);
  }

  /**
   * ORD-080, ORD-081. The LIVE chart that holds this cedula.
   *
   * ⚠️ `patient_merged: false` IS WHAT KEEPS THE ABSORBED CHART OUT.
   * `patient_identifier` is the one child table a merge re-points (PA-043),
   * and the denormalised flag is
   * what lets the surviving chart keep the cedula while the absorbed one
   * releases it. Asking without it would return the absorbed chart and send a
   * paper report to a record nobody opens.
   *
   * ⚠️ AND THE WHERE IS THE KEY AND PREDICATE OF
   * `patient_identifier_active_unique` (its `type <> 'PROVISIONAL'` is implied
   * by `type = 'CEDULA'`). The index is unique on (type, issuing_country,
   * value) and only for `OFFICIAL` rows, so the bare number may sit on two
   * charts: a `COL` cedula and an `ECU` one, or an `OLD` row and the
   * `OFFICIAL` one. Asking for less than the index lets the scan pick the
   * chart, and the paper report lands on somebody else. The cedula of this
   * path is the Ecuadorian one (ORD-081); a chart holding the number only as
   * a foreign document is not found here (D-066).
   *
   * It follows the INDEX, not `valid_to`: nothing writes `valid_to` yet, and
   * whether a closed cedula still resolves is PA-014's decision, to be taken
   * with document replacement.
   *
   * ⚠️ AND THERE IS NO `create` ANYWHERE NEAR THIS METHOD (ORD-080).
   */
  async chartByCedula(cedula: string): Promise<string | undefined> {
    const row = await this.prisma.patientIdentifier.findFirst({
      where: {
        type: 'CEDULA',
        issuingCountry: 'ECU',
        value: cedula,
        use: 'OFFICIAL',
        patientMerged: false,
      },
      select: { patientId: true },
    });
    return row?.patientId;
  }

  async liveChartOf(patientId: string): Promise<string | undefined> {
    const row = await this.prisma.patient.findUnique({
      where: { id: patientId },
      select: { id: true, mergedIntoId: true },
    });
    // ONE LEVEL: `trg_patient_merge_not_chained` forbids A→B→C (PA-046).
    return row ? (row.mergedIntoId ?? row.id) : undefined;
  }
}

/**
 * ORD-096, ORD-098, ORD-099. The draft, locked, within the caller's scope.
 *
 * THE ATTENTION FIRST AND THE ORDER SECOND, the order `compose` and agenda
 * take too: two writers that lock the same rows in different orders are a
 * deadlock waiting for a busy morning. Its state is read under the lock, so
 * an issue and a discard of the same draft cannot both win.
 */
async function lockDraft(
  tx: Prisma.TransactionClient,
  query: OrderQuery,
  options: {
    evenIfClosed?: boolean;
    /** ORD-181. Compared on the locked row when the act seals what was read. */
    revision?: number;
  } = {},
) {
  const found = await tx.serviceOrder.findFirst({
    where: { id: query.orderId, ...siteWhere(query.sites) },
    select: { encounterId: true },
  });
  if (!found) throw new OrderNotFoundError();

  await tx.$queryRaw`SELECT id FROM "encounter" WHERE id = ${found.encounterId}::uuid FOR UPDATE`;
  await tx.$queryRaw`SELECT id FROM "service_order" WHERE id = ${query.orderId}::uuid FOR UPDATE`;

  const order = await tx.serviceOrder.findUniqueOrThrow({
    where: { id: query.orderId },
    select: {
      id: true,
      encounterId: true,
      status: true,
      revision: true,
      category: true,
      encounter: { select: { status: true } },
      items: { select: { testCode: true } },
    },
  });
  if (order.status !== 'DRAFT') throw new OrderNotDraftError();
  // ORD-181. Another tab's correction is neither overwritten nor issued blind.
  if (options.revision !== undefined) {
    assertRevision(order.revision, options.revision);
  }
  // ORD-005. A draft in an attention that was closed meanwhile stays a draft.
  if (!options.evenIfClosed && !admitsNewOrders(order.encounter.status)) {
    throw new OrderEncounterNotOpenError(order.encounter.status);
  }
  return order;
}

/**
 * ORD-002 to ORD-004, ORD-097. The lines to write, from the services named.
 *
 * The orderables are read again INSIDE the transaction: the service already
 * refused a retired one and this is not ceremony — a catalogue edit can land
 * between the two, and the row that lands is the one that matters.
 */
async function linesOf(
  tx: Prisma.TransactionClient,
  encounterId: string,
  category: NewServiceOrder['category'],
  wanted: readonly NewOrderLine[],
) {
  const serviceIds = [...new Set(wanted.map((line) => line.serviceId))];
  // BI-288. Held until this order commits: a delete of the same service waits
  // and then finds the line (`trg_service_not_deleted_once_ordered`); one that
  // got there first leaves nothing to read below, and the order is refused.
  await tx.$queryRaw`
    SELECT 1 FROM "service" WHERE "id" = ANY(${serviceIds}::uuid[]) FOR SHARE`;
  // BI-284. An orderable is an active service with an order extension.
  const services = await tx.service.findMany({
    where: { ...ORDERABLE, id: { in: serviceIds }, active: true },
    select: { id: true, code: true, name: true, kind: true, mspCode: true },
  });
  if (services.length !== serviceIds.length) throw new ExamNotOrderableError();
  // ORD-097. A blood count is not an imaging order, whatever the screen sent.
  if (services.some((service) => orderCategoryOf(service.kind) !== category)) {
    throw new ExamCategoryMismatchError();
  }
  const serviceById = new Map(services.map((service) => [service.id, service]));
  const conceptByService = await tariffConceptsInForce(tx, encounterId, services); // prettier-ignore

  return wanted.map((line) => ({
    // ORD-004 (D-218 §1). The TARIFF concept when there is one in force;
    // none is no refusal.
    conceptId: conceptByService.get(line.serviceId) ?? null,
    /**
     * ORD-002. FROZEN HERE, from the service read in this same transaction.
     * In fifteen years the catalogue may have been migrated, pruned or
     * reloaded and the order still has to say what was asked for — the same
     * reason an invoice stores the price and not only the product id.
     */
    testCode: serviceById.get(line.serviceId)?.code ?? '',
    testDisplay: serviceById.get(line.serviceId)?.name ?? '',
  }));
}

/**
 * ORD-004 (D-218 §1, BI-285). The TARIFF concept of each service's MSP code
 * in force on the CLINICAL DATE of the attention, WHEN THERE IS ONE. A
 * service without MSP code, or whose code is absent from the tariff or not
 * in force that day, has none — and its line is accepted without one: the
 * MSP code is nomenclature for billing the public network, never a condition
 * to order.
 *
 * ⚠️ RAW SQL BECAUSE OF ONE COLUMN. `catalog_concept.valid_period` is a
 * `daterange` generated by a manual migration, which Prisma models as
 * `Unsupported`, so `@>` cannot be expressed through the client. Writing the
 * containment here rather than reading the two dates and comparing them in
 * TypeScript is deliberate: `trg_diagnosis_concept_in_force` uses `@>` on the
 * same generated column, and two statements of one predicate is how they end
 * up disagreeing about the last day a code was valid.
 *
 * ⚠️ AND THE DATE IS RESOLVED IN `America/Guayaquil`. A bare `::date` over a
 * `timestamptz` uses the SESSION's zone, so an order placed at 20:00 on the
 * last day a tariff code was in force would be checked against the following
 * day — the defect `20260806040611_clinical_date_in_ecuador_timezone` exists
 * to have fixed.
 */
async function tariffConceptsInForce(
  tx: Prisma.TransactionClient,
  encounterId: string,
  services: readonly { id: string; mspCode: string | null }[],
): Promise<Map<string, string>> {
  const codes = [
    ...new Set(
      services.flatMap((service) => (service.mspCode ? [service.mspCode] : [])),
    ),
  ];
  const conceptByService = new Map<string, string>();
  if (codes.length === 0) return conceptByService;

  const rows = await tx.$queryRaw<ConceptRow[]>`
    SELECT cc."id"::text        AS id,
           cc."code"::text      AS concept_code,
           cs."code"::text      AS system_code,
           (cc."valid_period" @> (e."started_at" AT TIME ZONE ${CLINIC_TIME_ZONE})::date)
                                AS in_force
      FROM "encounter" AS e
      JOIN "catalog_system"  AS cs ON cs."code" = ${TARIFF}
      JOIN "catalog_concept" AS cc
        ON cc."system_id" = cs."id"
       AND cc."code" IN (${Prisma.join(codes)})
     WHERE e."id" = ${encounterId}::uuid
  `;

  for (const service of services) {
    // Only the TARIFF system is read, so a CIE-10 code that happens to match
    // is not taken for it.
    const inForce = rows.find(
      (row) => row.concept_code === service.mspCode && row.in_force,
    );
    if (inForce) conceptByService.set(service.id, inForce.id);
  }
  return conceptByService;
}

/** ORD-115. How many of one practitioner's left-behind drafts are listed. */
const STALE_DRAFTS_LIMIT = 100;

/** The number of an issued order, which the database guarantees is there. */
function issuedNumber(number: number | null): number {
  if (number === null) {
    throw new Error('Issued service order without a number (service_order_number_iff_issued)'); // prettier-ignore
  }
  return number;
}

/** A `service_order` row with its lines, as the domain reads it. */
function toOrderView(row: OrderRow): ServiceOrderView {
  return {
    id: row.id,
    encounterId: row.encounterId,
    siteId: row.siteId,
    patientId: row.encounter.patientId,
    orderedById: row.orderedById,
    orderedByUserId: row.orderedBy.userId,
    revision: row.revision,
    number: row.number,
    status: row.status,
    discardedAt: row.discardedAt,
    category: row.category,
    priority: row.priority,
    clinicalNoteText: row.clinicalNoteText,
    patientSex: row.patientSex,
    pendingItems: row.pendingItems,
    requestedAt: row.requestedAt,
    items: row.items.map((item) => ({
      id: item.id,
      testCode: item.testCode,
      testDisplay: item.testDisplay,
      conceptId: item.conceptId,
      status: item.status,
      completedAt: item.completedAt,
      createdAt: item.createdAt,
      hasResults: item._count.results > 0,
    })),
  };
}

/** ORD-131. Which of these lines already have some result hanging from them. */
async function linesWithResults(
  tx: Prisma.TransactionClient,
  itemIds: readonly string[],
): Promise<Set<string>> {
  const rows = await tx.observationResult.findMany({
    where: { orderItemId: { in: [...itemIds] } },
    select: { orderItemId: true },
    distinct: ['orderItemId'],
  });
  return new Set(
    rows.flatMap((row) => (row.orderItemId ? [row.orderItemId] : [])),
  );
}

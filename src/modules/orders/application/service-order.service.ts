import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import {
  ANNULLED_DOCUMENT_ARCHIVER,
  type AnnulledDocumentArchiver,
  type DocumentArchived,
} from '../../../shared/documents/annulled-document.port';
import {
  ACCESS_AUDIT_BATCH_RECORDER,
  ACCESS_AUDIT_RECORDER,
  type AccessAuditBatchRecorder,
  type AccessAuditRecorder,
  writeAudit,
} from '../../../shared/audit/access-audit.port';

import {
  SERVICE_ORDER_REPOSITORY,
  type CorrectedOrder,
  type PendingOrderEntry,
  type ServiceOrderRepository,
  type ServiceOrderView,
  type StaleDraftEntry,
} from '../domain/service-order.repository';
import {
  EXAM_CATALOGUE_REPOSITORY,
  type ExamCatalogueRepository,
} from '../domain/exam-catalogue.repository';
import {
  ExamCategoryMismatchError,
  ExamNotOrderableError,
  OrderDraftOfAnotherPractitionerError,
  OrderNotFoundError,
  OrderOfAnotherPractitionerError,
  OrderPatientNotFoundError,
  ResultChartUnmatchedError,
} from '../domain/orders.errors';
import type {
  ServiceOrderCategory,
  ServiceOrderPriority,
} from '../domain/service-order';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/** ORD-191. The trail's name for an order. */
const RESOURCE_TYPE = 'service_order';

/** ORD-001, ORD-095. What composing an order needs to be told. */
export interface PlaceOrderRequest {
  encounterId: string;
  category: ServiceOrderCategory;
  priority: ServiceOrderPriority;
  clinicalNoteText?: string;
  lines: readonly { serviceId: string }[];
}

/** ORD-096. The draft's new content, addressed by the order. */
export type RewriteOrderRequest = Omit<PlaceOrderRequest, 'encounterId'> & {
  orderId: string;
  /** ORD-181. The revision the writer read (`If-Match`). */
  revision: number;
};

/** ORD-020 to ORD-025, ORD-081. What the pending worklist is asked for. */
export interface PendingOrdersRequest {
  category?: ServiceOrderCategory;
  examCode?: string;
  /** ORD-081. The cedula the paper report carries. Resolved to a chart first. */
  cedula?: string;
  /** ORD-189. The chart picked in the patient search. Never with `cedula`. */
  patientId?: string;
  limit: number;
}

/**
 * The order: asking for an exam, and knowing what has not come back.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THE WORKLIST IS THE POINT OF THIS SERVICE, NOT A REPORT ON TOP OF IT
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * «Órdenes sin resultado, que envejecen» is the piece almost nobody builds,
 * and its absence is measured: reviews of nineteen studies put the failure to
 * follow up a result between 6,8 % and 62 %, with missed cancers among the
 * consequences. An order from ten days ago with no answer is as dangerous as
 * an orphan result and MUCH more invisible, because nobody is looking for it.
 *
 * ⚠️ AND IT COVERS EVERY CHANNEL (ORD-023). There is no «integrated» mode and
 * no «manual» mode here: there is one worklist, fed by the order, which always
 * exists. A hybrid paper-electronic worklist that shows only the integrated
 * laboratory improves ergonomics and makes patients LESS safe — that is
 * measured too, and the number is 7,1 % of abnormal results never
 * communicated.
 *
 * ⚠️ WHAT THIS SERVICE DOES NOT DO, AND EACH ABSENCE IS A REQUIREMENT:
 *
 *  - IT DOES NOT PRICE ANYTHING (ORD-002). No amount is read, written or
 *    served. One line of the order is one line of the invoice, and what it
 *    costs is a `charge_item` of `billing`, resolved from the price list of
 *    the payer on the service date.
 *  - IT DOES NOT CREATE A PATIENT (ORD-080). `chartByCedula` reads and there
 *    is no counterpart that writes, in this file or anywhere in this module.
 *    Creating a chart from an incoming result is the main cause of duplicate
 *    records in the systems that do it the other way round.
 *  - IT DOES NOT EDIT AN ISSUED ORDER. A draft is rewritten whole until it is
 *    issued (ORD-096); from then on a line asked for by mistake is CANCELLED,
 *    with its row intact (ORD-007): deleting it would erase that somebody
 *    asked for something and changed their mind, which is precisely what has
 *    to stay auditable.
 */
@Injectable()
export class ServiceOrderService {
  constructor(
    @Inject(SERVICE_ORDER_REPOSITORY)
    private readonly orders: ServiceOrderRepository,
    @Inject(EXAM_CATALOGUE_REPOSITORY)
    private readonly exams: ExamCatalogueRepository,
    private readonly logger: PinoLogger,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
    /** DOC-109. The PDF up to date, archived once the annulment is committed. */
    @Inject(ANNULLED_DOCUMENT_ARCHIVER)
    private readonly documents: AnnulledDocumentArchiver,
    /** ORD-191. The reads' rows, one insert per answer; fail open. */
    @Inject(ACCESS_AUDIT_BATCH_RECORDER)
    private readonly auditBatch: AccessAuditBatchRecorder,
  ) {
    this.logger.setContext(ServiceOrderService.name);
  }

  /**
   * ORD-001 to ORD-005, ORD-095, ORD-097. Composes one DRAFT order with its
   * lines; it takes no number until it is issued (ORD-098).
   *
   * WHAT IS CHECKED HERE is what no constraint can see: that every orderable
   * named exists, is active and is of the order's category. Everything else —
   * the attention's state, the tariff concept's validity on the clinical date
   * — is arbitrated INSIDE the write, because each is a race and a read taken
   * first can be stale by the time the row lands.
   */
  async compose(
    request: PlaceOrderRequest,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    await this.checkOrderable(request);

    const order = await this.orders.compose({
      encounterId: request.encounterId,
      category: request.category,
      priority: request.priority,
      clinicalNoteText: request.clinicalNoteText,
      lines: request.lines,
      sites: requester.sites,
      // ORD-191 (EN-319). The composition's row, in its transaction.
      audit: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
    });

    /**
     * ORD-024. THE SITE, THE FACT AND THE COUNT — never what was ordered. The
     * name of an exam in a log line is a clinical fact about an identifiable
     * person sitting in a file nobody treats as clinical, and nothing is
     * interpolated: the logger prunes by allowlist and a template string walks
     * straight past it.
     */
    this.logger.info(
      {
        site_id: order.siteId,
        action: 'SERVICE_ORDER_COMPOSED',
        item_count: order.items.length,
      },
      'service order composed',
    );

    return order;
  }

  /** ORD-096, ORD-097. Rewrites a draft whole, with the checks of `compose`. */
  async rewrite(
    request: RewriteOrderRequest,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    await this.checkOrderable(request);
    await this.assertSigner(request.orderId, requester);

    const order = await this.orders.rewrite({
      orderId: request.orderId,
      revision: request.revision,
      category: request.category,
      priority: request.priority,
      clinicalNoteText: request.clinicalNoteText,
      lines: request.lines,
      sites: requester.sites,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });

    this.logger.info(
      {
        site_id: order.siteId,
        action: 'SERVICE_ORDER_REWRITTEN',
        item_count: order.items.length,
      },
      'service order rewritten',
    );

    return order;
  }

  /** ORD-098. Issues a draft: from here it has its number and is frozen. */
  async issue(
    orderId: string,
    /** ORD-181. The revision the issuer saw (`If-Match`). */
    revision: number,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    await this.assertSigner(orderId, requester);
    const order = await this.orders.issue({
      orderId,
      revision,
      sites: requester.sites,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });

    this.logger.info(
      {
        site_id: order.siteId,
        action: 'SERVICE_ORDER_PLACED',
        item_count: order.items.length,
      },
      'service order placed',
    );

    return order;
  }

  /** ORD-099. Discards a draft; the row stays, with who and when. */
  async discard(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    await this.assertSigner(orderId, requester);
    const order = await this.orders.discard({
      orderId,
      sites: requester.sites,
      userId: requester.userId,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });

    this.logger.info(
      { site_id: order.siteId, action: 'SERVICE_ORDER_DISCARDED' },
      'service order discarded',
    );

    return order;
  }

  /**
   * ORD-116. Undoes a discard: the same draft comes back, with its lines.
   * Only the signer, by the same rule as the discard it undoes (D-123.1).
   */
  async restore(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    await this.assertSigner(orderId, requester);
    const order = await this.orders.restore({
      orderId,
      sites: requester.sites,
      audit: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
    });

    this.logger.info(
      { site_id: order.siteId, action: 'SERVICE_ORDER_RESTORED' },
      'service order restored',
    );

    return order;
  }

  /**
   * ORD-118. «Corregir» an issued order in one step: its live lines are
   * cancelled and a new draft, with the same exams, type, priority and note,
   * is opened in the same attention. Only the signer: the draft goes out
   * under their name (D-123.1, the line PR-109 draws for a receta).
   */
  async correct(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<CorrectedOrder & { documentArchived: DocumentArchived }> {
    const order = await this.found(orderId, requester);
    if (order.orderedByUserId !== requester.userId) {
      throw new OrderOfAnotherPractitionerError();
    }
    const corrected = await this.orders.correct({
      orderId,
      sites: requester.sites,
      cancelledById: requester.userId,
      // Two facts, two rows, as the receta's «Corregir» (PR-109): the order
      // whose exams were cancelled, and the draft that was born — both in
      // the correction's transaction (EN-319).
      audit: {
        cancelled: writeAudit(requester, RESOURCE_TYPE, 'UPDATE'),
        draft: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
      },
    });

    this.logger.info(
      {
        site_id: corrected.draft.siteId,
        action: 'SERVICE_ORDER_CORRECTED',
        item_count: corrected.draft.items.length,
      },
      'service order corrected',
    );

    // DOC-109. The corrected order's PDF, without its annulled exams.
    const documentArchived = await this.documents.archiveAnnulled({
      kind: 'SERVICE_ORDER',
      subjectId: orderId,
      userId: requester.userId,
      cause: 'CORRECTION',
    });

    return { ...corrected, documentArchived };
  }

  /**
   * D-123. The draft is the signer's: a colleague's issue would put an order
   * under somebody else's name (the line PR-100 draws for a receta). The
   * signer never changes before the issue and is frozen after it, so reading
   * it first is no race.
   */
  private async assertSigner(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<void> {
    // ORD-191. No `READ` here: the act that follows writes its own row.
    const order = await this.found(orderId, requester);
    if (order.orderedByUserId !== requester.userId) {
      throw new OrderDraftOfAnotherPractitionerError();
    }
  }

  /**
   * ORD-003, ORD-097. THE WHOLE ORDER OR NOTHING. Comparing counts rather than
   * looking each one up in turn is deliberate: `activeByIds` returns only
   * what is orderable, so a short answer means at least one line names
   * something retired or invented — and which one it is does not change what
   * the caller does next, which is pick from the list.
   */
  private async checkOrderable(
    request: Pick<PlaceOrderRequest, 'category' | 'lines'>,
  ): Promise<void> {
    const wanted = [...new Set(request.lines.map((line) => line.serviceId))];
    const orderable = await this.exams.activeByIds(wanted);
    if (orderable.length !== wanted.length) throw new ExamNotOrderableError();
    if (orderable.some((exam) => exam.category !== request.category)) {
      throw new ExamCategoryMismatchError();
    }
  }

  /**
   * ORD-009. One order with its lines, within the caller's scope. ORD-191:
   * opening it leaves its `READ`, fail open.
   */
  async byId(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    const order = await this.found(orderId, requester);
    await this.recordReads([order], requester);
    return order;
  }

  /** ORD-009. The order, without a trail row: for the acts that write one. */
  private async found(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView> {
    const order = await this.orders.byId({ orderId, sites: requester.sites });
    if (!order) throw new OrderNotFoundError();
    return order;
  }

  /**
   * ORD-191 (EN-319). One `READ` per order shown, in a single insert, and
   * never in the way of the read: the batch recorder logs a failure and
   * swallows it.
   */
  private async recordReads(
    orders: readonly ServiceOrderView[],
    requester: ScopedRequester,
  ): Promise<void> {
    await this.auditBatch.recordMany(
      orders.map((order) => ({
        userId: requester.userId,
        resourceType: RESOURCE_TYPE,
        resourceId: order.id,
        action: 'READ' as const,
        ip: requester.ip,
        userAgent: requester.userAgent,
      })),
    );
  }

  /** ORD-115. The caller's drafts left behind, within their scope. */
  staleDrafts(
    requester: ScopedRequester,
    now: Date,
  ): Promise<StaleDraftEntry[]> {
    return this.orders.staleDrafts({
      userId: requester.userId,
      sites: requester.sites,
      now,
    });
  }

  /** ORD-002, ORD-009, ORD-191. The orders of one attention, newest first. */
  async ofEncounter(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView[]> {
    const orders = await this.orders.ofEncounter(encounterId, requester.sites);
    await this.recordReads(orders, requester);
    return orders;
  }

  /**
   * ORD-020 to ORD-025, ORD-081. The worklist of what has not come back.
   *
   * ⚠️ NOT AUDITED PER ENTRY (ORD-092). A list that refreshes on a screen
   * somebody leaves open would produce thousands of rows a day and turn the
   * trail into noise, which is how the rows that matter get lost. It is the
   * same decision EN-123 took for the listing of attentions, and it is
   * affordable for the same reason: what travels is thin (ORD-024).
   *
   * ⚠️ THE INSTANT IS TAKEN ONCE, HERE. Letting each row read the clock would
   * make two entries of one listing age against two different «now», and the
   * first symptom would be a list whose order changes while nobody touches it.
   */
  async pending(
    request: PendingOrdersRequest,
    requester: ScopedRequester,
    now: Date,
  ): Promise<PendingOrderEntry[]> {
    /**
     * ORD-081. The cedula path, and the one place the answer «no» matters: no
     * chart, no worklist, AND NO CHART CREATED. It is refused before the
     * listing rather than folded into it, so that «esa cédula no está en el
     * fichero» reaches the person holding the paper instead of an empty list
     * they would read as «ya llegó todo».
     */
    let chartId: string | undefined;
    let personChartId: string | undefined;
    if (request.cedula !== undefined) {
      chartId = await this.orders.chartByCedula(request.cedula);
      if (chartId === undefined) throw new ResultChartUnmatchedError();
    }
    /**
     * ORD-189. The chart picked in the patient search: the same as typing its
     * cedula, so the same name and the same ONE audit row, on its survivor.
     * The listing reads the PERSON's scope from the picked id in one
     * statement, so a merge landing in between cannot hide her orders.
     */
    // The DTO refuses both at once; here the cedula wins and the id is ignored.
    let audited = chartId;
    if (request.cedula === undefined && request.patientId !== undefined) {
      audited = await this.orders.liveChartOf(request.patientId);
      if (audited === undefined) throw new OrderPatientNotFoundError();
      personChartId = request.patientId;
    }

    /**
     * ORD-026 (revisión clínica de F-07). The cedula path shows a NAME and
     * what is pending for that person: an access to identified health data,
     * so it leaves ONE row per search — not per refresh of the plain worklist,
     * which ORD-092 keeps out of the trail.
     */
    if (audited !== undefined) {
      await this.audit.record({
        userId: requester.userId,
        resourceType: 'patient',
        resourceId: audited,
        action: 'READ',
        ip: requester.ip,
        userAgent: requester.userAgent,
      });
    }

    return this.orders.pending({
      sites: requester.sites,
      category: request.category,
      examCode: request.examCode,
      chartId,
      personChartId,
      /**
       * ORD-026, D-068 C. The name travels ONLY on the cedula path: whoever
       * searches by it holds the person's document already, so the name tells
       * them nothing new — and it is what lets them see that «RN de …» with
       * the mother's cedula is not the mother's own pending blood count.
       */
      includePatientName: audited !== undefined,
      now,
      limit: request.limit,
    });
  }

  /**
   * ORD-007, ORD-008. Cancels one line asked for by mistake.
   *
   * The row stays. What changes is its status and its `completed_at`, which is
   * what takes it out of the partial index and lowers `pending_items` through
   * `trg_service_order_item_pending`.
   */
  async cancelItem(
    orderId: string,
    itemId: string,
    requester: ScopedRequester,
  ): Promise<ServiceOrderView & { documentArchived: DocumentArchived }> {
    const order = await this.orders.cancelItem({
      orderId,
      itemId,
      sites: requester.sites,
      cancelledById: requester.userId,
      // ORD-007. The exam left the laboratory's worklist with the paper
      // already handed over: who did it is in the line and in the trail, and
      // the trail row goes in the cancellation's transaction (EN-319).
      audit: writeAudit(requester, 'service_order_item', 'UPDATE', itemId),
    });

    this.logger.info(
      { site_id: order.siteId, action: 'SERVICE_ORDER_ITEM_CANCELLED' },
      'service order item cancelled',
    );

    // DOC-109. The PDF up to date, without the cancelled exam; never fails this.
    const documentArchived = await this.documents.archiveAnnulled({
      kind: 'SERVICE_ORDER',
      subjectId: orderId,
      userId: requester.userId,
      cause: 'ANNULMENT',
    });

    return { ...order, documentArchived };
  }
}

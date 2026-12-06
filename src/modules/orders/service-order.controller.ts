import { toSiteScope } from '../../shared/authorisation/site-scope';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { RequirePermission } from '../../shared/http/auth.decorators';
import { ApiIfMatch, revisionFrom } from '../../shared/http/if-match';
import type { Permission } from '../../shared/authorisation/permission.catalogue';

import { ServiceOrderService } from './application/service-order.service';
import type { PendingOrderEntry } from './domain/service-order.repository';
import {
  CorrectedOrderDto,
  OrderWithCancelledItemDto,
  PlaceOrderDto,
  PendingOrderListDto,
  PendingOrdersByCedulaDto,
  PendingOrdersQueryDto,
  ServiceOrderDto,
  StaleDraftListDto,
  type CorrectedOrderResponse,
  type OrderWithCancelledItemResponse,
  type PendingOrderListResponse,
  type StaleDraftListResponse,
  type ServiceOrderResponse,
} from './dto/service-order.dto';
import { AnnouncesClinicalChange } from '../../shared/events/announces-clinical-change';
import type { ScopedRequester } from '../../shared/kernel/requester';
import { toOrderResponse } from './http/mappers/service-order.mapper';

/**
 * The order, addressed by its own identifier — and the worklist that is the
 * reason this module exists.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY `record:read` AND `record:write`, AND NOT A PERMISSION OF THEIR OWN
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Ordering an exam IS writing in the history: it is a clinical decision, taken
 * by whoever may diagnose, and art. 198 of the Ley Orgánica de Salud puts that
 * with the professional whose title covers it. Reading the worklist is reading
 * what the chart is waiting for. Inventing `order:read` and `order:write`
 * would have added two boxes to the roles screen that mean exactly what two
 * existing ones already mean — and a permission nobody can distinguish from
 * another is a permission that gets ticked by accident.
 *
 * ⚠️ THE ONE PLACE THAT DOES GET ITS OWN PERMISSION IS TRANSCRIBING A RESULT
 * (`result:write`, ORD-094), and the reason is the opposite one: whoever types
 * a laboratory report may be a technician or an admissions clerk, and
 * `record:write` is what lets somebody DIAGNOSE. See
 * `diagnostic-report.controller.ts`.
 *
 * ⚠️ EVERY ROUTE DECLARES `'query'` SITE SCOPE. The site of an order is the
 * site of its attention, it is not in the URL, and the guard cannot check what
 * it cannot see. The HANDLER narrows with the caller's own resolved scope
 * (ORD-090), and an order outside it answers exactly what a non-existent one
 * answers (ORD-009).
 */
@ApiTags('orders')
// EN-285. A write here changes what the open attention shows.
@AnnouncesClinicalChange('order', 'orderId')
@Controller({ path: 'orders', version: '1' })
export class ServiceOrderController {
  constructor(
    private readonly orders: ServiceOrderService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /**
   * ORD-020 to ORD-025, ORD-081. What was asked for and has not come back.
   *
   * ⚠️ DECLARED BEFORE `:orderId` ON PURPOSE. Express matches in registration
   * order, and a literal segment after a parameter of the same depth is a
   * route that never runs.
   *
   * ⚠️ NOT AUDITED PER ENTRY (ORD-092): a list that refreshes on a screen
   * somebody leaves open would bury the audit rows that matter. What travels
   * is thin enough to afford it (ORD-024).
   */
  @Get('pending')
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary:
      'Listar las órdenes cuyo resultado no ha vuelto, más antiguas primero',
  })
  @ApiOkResponse({ type: PendingOrderListDto })
  async pending(
    @Query() query: PendingOrdersQueryDto,
    @Req() req: Request,
  ): Promise<PendingOrderListResponse> {
    const items = await this.orders.pending(
      {
        category: query.category,
        examCode: query.examCode,
        patientId: query.patientId,
        limit: query.limit,
      },
      this.requester(req, 'record:read'),
      // ORD-021. ONE instant for the whole listing: two entries aged against
      // two different «now» is a list whose order changes untouched.
      new Date(),
    );
    return { items: items.map(toPendingResponse) };
  }

  /**
   * ORD-081, ORD-026, ORD-195. The same worklist, asked for by the cedula of
   * the paper report. A `POST` that writes nothing but its audit row: the
   * cedula goes in the body, never in an address that proxies and browser
   * history keep (D-113 e). Before `:orderId` for the same reason as
   * `pending`.
   */
  @Post('pending/by-cedula')
  // A read through a POST: nothing clinical changed, nothing to announce
  // (EN-285), and there is no `:orderId` to read.
  @AnnouncesClinicalChange(null)
  @HttpCode(HttpStatus.OK)
  @RequirePermission('record:read', 'query')
  @ApiOperation({
    summary:
      'Listar las órdenes pendientes de la ficha que lleva una cédula ecuatoriana',
  })
  @ApiOkResponse({ type: PendingOrderListDto })
  async pendingByCedula(
    @Body() body: PendingOrdersByCedulaDto,
    @Req() req: Request,
  ): Promise<PendingOrderListResponse> {
    const items = await this.orders.pending(
      {
        category: body.category,
        examCode: body.examCode,
        cedula: body.cedula,
        limit: body.limit,
      },
      this.requester(req, 'record:read'),
      new Date(),
    );
    return { items: items.map(toPendingResponse) };
  }

  /**
   * ORD-115. The caller's own drafts left in attentions no longer open, or
   * older than a day in one still open (D-130.3).
   * Before `:orderId` for the same reason as `pending`; not audited per entry
   * (ORD-092).
   */
  @Get('drafts/stale')
  @RequirePermission('record:read', 'query')
  @ApiOperation({ summary: 'Listar mis órdenes en borrador que quedaron sin emitir' }) // prettier-ignore
  @ApiOkResponse({ type: StaleDraftListDto })
  async staleDrafts(@Req() req: Request): Promise<StaleDraftListResponse> {
    const items = await this.orders.staleDrafts(
      this.requester(req, 'record:read'),
      new Date(),
    );
    return {
      items: items.map((entry) => ({
        ...entry,
        encounterStartedAt: entry.encounterStartedAt.toISOString(),
        savedAt: entry.savedAt.toISOString(),
      })),
    };
  }

  /** ORD-009. One order with its lines. */
  @Get(':orderId')
  @RequirePermission('record:read', 'query')
  @ApiOperation({ summary: 'Ver una orden y sus líneas' })
  @ApiOkResponse({ type: ServiceOrderDto })
  async byId(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ): Promise<ServiceOrderResponse> {
    const order = await this.orders.byId(
      orderId,
      this.requester(req, 'record:read'),
    );
    return toOrderResponse(order);
  }

  /**
   * ORD-096, ORD-097. Rewrites a draft whole — category, priority, note and
   * lines — keeping its id. `PUT` because the body IS the new draft.
   */
  @Put(':orderId')
  @RequirePermission('record:write', 'query')
  @ApiOperation({ summary: 'Corregir una orden en borrador' })
  @ApiIfMatch()
  @ApiOkResponse({ type: ServiceOrderDto })
  async rewrite(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Body() dto: PlaceOrderDto,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() req: Request,
  ): Promise<ServiceOrderResponse> {
    // ORD-181. Read before anything else: a write without it is refused whole.
    const revision = revisionFrom(ifMatch);
    const order = await this.orders.rewrite(
      {
        orderId,
        revision,
        category: dto.category,
        priority: dto.priority,
        clinicalNoteText: dto.clinicalNoteText,
        lines: dto.items,
      },
      this.requester(req, 'record:write'),
    );
    return toOrderResponse(order);
  }

  /** ORD-098. Issues a draft: it takes its number and is frozen. */
  @Post(':orderId/issue')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Emitir una orden en borrador' })
  @ApiIfMatch()
  @ApiOkResponse({ type: ServiceOrderDto })
  async issue(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Headers('if-match') ifMatch: string | undefined,
    @Req() req: Request,
  ): Promise<ServiceOrderResponse> {
    // ORD-181. Issuing seals the server's draft: the issuer says which one.
    const revision = revisionFrom(ifMatch);
    const order = await this.orders.issue(
      orderId,
      revision,
      this.requester(req, 'record:write'),
    );
    return toOrderResponse(order);
  }

  /** ORD-099. Discards a draft; the row stays with who and when. */
  @Post(':orderId/discard')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Descartar una orden en borrador' })
  @ApiOkResponse({ type: ServiceOrderDto })
  async discard(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ): Promise<ServiceOrderResponse> {
    const order = await this.orders.discard(
      orderId,
      this.requester(req, 'record:write'),
    );
    return toOrderResponse(order);
  }

  /** ORD-116. Undoes a discard: the same draft comes back, with its lines. */
  @Post(':orderId/restore')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Recuperar una orden en borrador descartada' })
  @ApiOkResponse({ type: ServiceOrderDto })
  async restore(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ): Promise<ServiceOrderResponse> {
    const order = await this.orders.restore(
      orderId,
      this.requester(req, 'record:write'),
    );
    return toOrderResponse(order);
  }

  /**
   * ORD-118. «Corregir» an issued order: its live lines cancelled and a new
   * draft with them, in one transaction. Only its signer.
   */
  @Post(':orderId/correct')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Corregir una orden emitida: anula sus exámenes pendientes y abre un borrador con ellos',
  })
  @ApiOkResponse({ type: CorrectedOrderDto })
  async correct(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Req() req: Request,
  ): Promise<CorrectedOrderResponse> {
    const { cancelled, draft, documentArchived } = await this.orders.correct(
      orderId,
      this.requester(req, 'record:write'),
    );
    return {
      cancelled: toOrderResponse(cancelled),
      draft: toOrderResponse(draft),
      documentArchived,
    };
  }

  /**
   * ORD-007, ORD-008. Anula una línea pedida por error.
   *
   * A `POST` AND NOT A `DELETE`, and the verb is the requirement: the row
   * stays. What changes is its status and its `completed_at`, which is what
   * takes it out of the worklist. Deleting it would erase that somebody asked
   * for something and changed their mind — precisely what has to stay
   * auditable.
   */
  @Post(':orderId/items/:itemId/cancel')
  @RequirePermission('record:write', 'query')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Anular una línea de la orden pedida por error' })
  @ApiOkResponse({ type: OrderWithCancelledItemDto })
  async cancelItem(
    @Param('orderId', ParseUUIDPipe) orderId: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Req() req: Request,
  ): Promise<OrderWithCancelledItemResponse> {
    const order = await this.orders.cancelItem(
      orderId,
      itemId,
      this.requester(req, 'record:write'),
    );
    return {
      ...toOrderResponse(order),
      documentArchived: order.documentArchived,
    };
  }

  /** Who is asking, for the site scope and for the access trail. */
  private requester(req: Request, permission: Permission): ScopedRequester {
    const scope = this.currentUser.requirePrincipal().sitesFor(permission);

    return {
      userId: this.currentUser.requireUserId(),
      sites: toSiteScope(scope),
      ip: req.ip,
      userAgent: req.get('user-agent'),
    };
  }
}
/** ORD-024. The worklist entry, flattened. No clinical content travels. */
function toPendingResponse(
  entry: PendingOrderEntry,
): PendingOrderListResponse['items'][number] {
  return {
    orderId: entry.orderId,
    orderNumber: entry.orderNumber,
    itemId: entry.itemId,
    siteId: entry.siteId,
    patientId: entry.patientId,
    encounterId: entry.encounterId,
    orderedById: entry.orderedById,
    category: entry.category,
    priority: entry.priority,
    testCode: entry.testCode,
    testDisplay: entry.testDisplay,
    requestedAt: entry.requestedAt.toISOString(),
    waitingDays: entry.ageing.waitingDays,
    overdue: entry.ageing.overdue,
    dueAt: entry.ageing.dueAt?.toISOString() ?? null,
    patientName: entry.patientName,
  };
}

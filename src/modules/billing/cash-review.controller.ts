import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { AnnouncesChange } from '../../shared/events/announces-change';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { CashReviewService } from './application/cash-review.service';
import {
  toLineResponse,
  toPaymentResponse,
  toSessionResponse,
} from './http/mappers/cash-session.mapper';
import {
  CashReviewSessionDetailDto,
  CashReviewSessionsDto,
  CashReviewSessionsQueryDto,
  DaySummaryDto,
  DaySummaryQueryDto,
  ReviewCashSessionDto,
  type CashReviewSessionDetailResponse,
  type CashReviewSessionsResponse,
  type DaySummaryResponse,
} from './dto/cash-review.dto';
import { CashSessionDto, type CashSessionResponse } from './dto/cash.dto';

/**
 * B26 (D-360 §3, §5.1, §5.2). WHOEVER SUPERVISES THE CASH DESK, by default
 * administration: every cashier's closes, the sign-off, the day's summary.
 *
 * Its own routes, all under `billing:cash-review` (BI-334): a cashier's own
 * closes stay on `…/cash-sessions/history` and `…/cash-sessions/:id` with
 * `billing:read`, and nothing here takes an extra permission check inside a
 * handler — closed by default, as every route.
 */
@ApiTags('billing')
@Controller({ path: 'billing/sites/:siteId/cash-review', version: '1' })
export class CashReviewController {
  constructor(
    private readonly review: CashReviewService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** BI-328. */
  @Get('sessions')
  @RequirePermission('billing:cash-review', 'param:siteId')
  @ApiOperation({ summary: 'Consultar los cierres de caja de todos los cajeros de la sede' }) // prettier-ignore
  @ApiOkResponse({ type: CashReviewSessionsDto })
  async sessions(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: CashReviewSessionsQueryDto,
  ): Promise<CashReviewSessionsResponse> {
    const { items, total, cashiers } = await this.review.sessions({
      siteId,
      cashierId: query.cashierId,
      review: query.review,
      from: query.from,
      to: query.to,
      page: query.page,
      pageSize: query.pageSize,
    });
    return {
      items: items.map(toSessionResponse),
      total,
      page: query.page,
      pageSize: query.pageSize,
      cashiers,
    };
  }

  /** BI-333. */
  @Get('day-summary')
  @RequirePermission('billing:cash-review', 'param:siteId')
  @ApiOperation({ summary: 'Consultar el resumen del día de caja de la sede' })
  @ApiOkResponse({ type: DaySummaryDto })
  async daySummary(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Query() query: DaySummaryQueryDto,
  ): Promise<DaySummaryResponse> {
    const summary = await this.review.daySummary(
      { siteId, day: query.date },
      { userId: this.currentUser.requireUserId() },
    );
    return {
      date: summary.day,
      byMethod: summary.byMethod.map(toLineResponse),
      byCashier: summary.byCashier.map((row) => ({
        ...row,
        amount: row.amount.toString(),
      })),
      collectedTotal: summary.collectedTotal.toString(),
      closes: summary.closes.map(toSessionResponse),
      differenceTotal: summary.differenceTotal.toString(),
      openTurns: summary.openTurns.map((row) => ({
        ...row,
        since: row.since.toISOString(),
        amount: row.amount.toString(),
      })),
    };
  }

  /** BI-329. */
  @Get('sessions/:sessionId')
  @RequirePermission('billing:cash-review', 'param:siteId')
  @ApiOperation({ summary: 'Consultar un cierre de caja de la sede con sus cobros' }) // prettier-ignore
  @ApiOkResponse({ type: CashReviewSessionDetailDto })
  async session(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
  ): Promise<CashReviewSessionDetailResponse> {
    const { session, payments } = await this.review.session({
      siteId,
      sessionId,
    });
    return {
      ...toSessionResponse(session),
      payments: payments.map(toPaymentResponse),
    };
  }

  /** BI-330, BI-331. «Dar visto bueno». */
  @Post('sessions/:sessionId/review')
  @AnnouncesChange('billing')
  @RequirePermission('billing:cash-review', 'param:siteId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Dar el visto bueno a un cierre de caja' })
  @ApiOkResponse({ type: CashSessionDto })
  async signOff(
    @Param('siteId', ParseUUIDPipe) siteId: string,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body() dto: ReviewCashSessionDto,
  ): Promise<CashSessionResponse> {
    return toSessionResponse(
      await this.review.signOff(
        { siteId, sessionId, note: dto.note },
        { userId: this.currentUser.requireUserId() },
      ),
    );
  }
}

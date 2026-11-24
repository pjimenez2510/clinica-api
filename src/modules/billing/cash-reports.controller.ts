import { Controller, Get, Header, Query, Req, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';

import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ALL_SITES } from '../../shared/authorisation/principal';
import type { Permission } from '../../shared/authorisation/permission.catalogue';
import { RequirePermission } from '../../shared/http/auth.decorators';

import { CashReportsService } from './application/cash-reports.service';
import type { ReportSites } from './domain/cash-reports.repository';
import {
  CollectionsDto,
  CollectionsQueryDto,
  ReceivablesDto,
  ReceivablesQueryDto,
  type CollectionsResponse,
  type ReceivablesResponse,
} from './dto/cash-reports.dto';
import {
  toCollectionsResponse,
  toReceivablesResponse,
} from './http/mappers/cash-reports.mapper';

/**
 * B28 (D-360 §5.4). The two cash reports of the Reportes group.
 *
 * `query`-scoped: a report covers one site or every site of the caller, so
 * the site is not in the URL and the service narrows to where the caller
 * holds the permission (`sitesFor`). Collections are `billing:cash-review`
 * —today's figures would give a cashier the expected cash before counting
 * (BI-105, BI-340)—; balances are `billing:read`, what Cuentas already shows.
 */
@ApiTags('billing')
@Controller({ path: 'billing/reports', version: '1' })
export class CashReportsController {
  constructor(
    private readonly reports: CashReportsService,
    private readonly currentUser: CurrentUserService,
  ) {}

  /** BI-339 to BI-342. */
  @Get('collections')
  @RequirePermission('billing:cash-review', 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Recaudación por día y medio de pago' })
  @ApiOkResponse({ type: CollectionsDto })
  async collections(
    @Query() query: CollectionsQueryDto,
  ): Promise<CollectionsResponse> {
    const { report, cashiers } = await this.reports.collections(
      { ...query, scope: this.scope('billing:cash-review') },
      { userId: this.currentUser.requireUserId() },
    );
    return toCollectionsResponse(report, cashiers);
  }

  /** BI-343. */
  @Get('collections.csv')
  @RequirePermission('billing:cash-review', 'query')
  @ApiOperation({ summary: 'Recaudación por día y medio de pago (CSV)' })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'Una fila por día', type: String })
  async collectionsCsv(
    @Query() query: CollectionsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const csv = await this.reports.collectionsCsv(
      { ...query, scope: this.scope('billing:cash-review') },
      { userId: this.currentUser.requireUserId() },
    );
    sendCsv(res, `recaudacion-${query.from}-${query.to}.csv`);
    return BOM + csv;
  }

  /** BI-344 to BI-346. */
  @Get('receivables')
  @RequirePermission('billing:read', 'query')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Saldos pendientes por antigüedad' })
  @ApiOkResponse({ type: ReceivablesDto })
  async receivables(
    @Query() query: ReceivablesQueryDto,
  ): Promise<ReceivablesResponse> {
    return toReceivablesResponse(
      await this.reports.receivables({
        ...query,
        scope: this.scope('billing:read'),
      }),
    );
  }

  /** BI-347. */
  @Get('receivables.csv')
  @RequirePermission('billing:read', 'query')
  @ApiOperation({ summary: 'Saldos pendientes por antigüedad (CSV)' })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'Una fila por sede y deudor', type: String })
  async receivablesCsv(
    @Query() query: ReceivablesQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    // BI-355. Who and from where: the export's row in the trail.
    const csv = await this.reports.receivablesCsv(
      { ...query, scope: this.scope('billing:read') },
      {
        userId: this.currentUser.requireUserId(),
        ip: req.ip,
        userAgent: req.get('user-agent'),
      },
    );
    sendCsv(res, 'saldos-pendientes.csv');
    return BOM + csv;
  }

  /** Where the caller holds the report's permission. */
  private scope(permission: Permission): ReportSites {
    const sites = this.currentUser.requirePrincipal().sitesFor(permission);
    return sites === ALL_SITES ? 'all' : sites;
  }
}

/**
 * BI-343, BI-347. With a UTF-8 byte order mark: without it a spreadsheet on a
 * Spanish-language computer reads «Pérez» as «PÃ©rez».
 */
const BOM = '\uFEFF';

function sendCsv(res: Response, filename: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
}

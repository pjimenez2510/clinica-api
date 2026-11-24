import { Inject, Injectable } from '@nestjs/common';

import { clinicalDateOf } from '../../../shared/domain/clinic-time';

import type { Cashier } from '../domain/cash-review.repository';
import {
  buildCollections,
  buildReceivables,
  collectionsCsv,
  receivablesCsv,
  type Collections,
  type Receivables,
} from '../domain/cash-reports';
import {
  CASH_REPORTS_REPOSITORY,
  type CashReportsRepository,
  type ReportSites,
} from '../domain/cash-reports.repository';
import type {
  CollectionsRequest,
  ReceivablesRequest,
} from './cash-reports.types';
import type { Requester } from '../../../shared/kernel/requester';

/**
 * B28 (D-360 §5.4). «Recaudación por día y medio de pago» and «Saldos
 * pendientes por antigüedad», for the Reportes group. Read-only: nothing here
 * collects, closes or records an access per row (REQ-111).
 */
@Injectable()
export class CashReportsService {
  constructor(
    @Inject(CASH_REPORTS_REPOSITORY)
    private readonly reports: CashReportsRepository,
  ) {}

  /** BI-339 to BI-341. */
  async collections(
    request: CollectionsRequest,
    requester: Requester,
  ): Promise<{ report: Collections; cashiers: Cashier[] }> {
    const today = clinicalDateOf(new Date());
    const facts = await this.reports.collectionFacts({
      sites: narrowed(request),
      from: request.from,
      to: request.to,
      cashierId: request.cashierId,
      requesterId: requester.userId,
      today,
    });
    return {
      report: buildCollections(facts, today),
      cashiers: [...facts.cashiers],
    };
  }

  /** BI-343. */
  async collectionsCsv(
    request: CollectionsRequest,
    requester: Requester,
  ): Promise<string> {
    return collectionsCsv((await this.collections(request, requester)).report);
  }

  /** BI-344, BI-345, with the application's clock. */
  async receivables(request: ReceivablesRequest): Promise<Receivables> {
    const accounts = await this.reports.pendingAccounts({
      sites: narrowed(request),
      payerKind: request.payerKind,
    });
    return buildReceivables(accounts, new Date());
  }

  /**
   * BI-347, BI-355. The row in the access trail goes BEFORE the CSV leaves,
   * and if it cannot be written the CSV does not leave at all.
   */
  async receivablesCsv(
    request: ReceivablesRequest,
    requester: Requester,
  ): Promise<string> {
    const report = await this.receivables(request);
    await this.reports.recordReceivablesExport({
      userId: requester.userId,
      siteId: request.siteId ?? 'all',
      sites: narrowed(request),
      payerKind: request.payerKind ?? null,
      rows: report.rows.length,
      ip: requester.ip,
      userAgent: requester.userAgent,
    });
    return receivablesCsv(report);
  }
}

/**
 * The sites a report covers: the one asked for if it is in scope —nothing if
 * it is not, as if it had no movement (AS-351)—, or all of the scope.
 */
function narrowed(request: {
  scope: ReportSites;
  siteId?: string;
}): ReportSites {
  if (!request.siteId) return request.scope;
  if (request.scope === 'all' || request.scope.includes(request.siteId)) {
    return [request.siteId];
  }
  return [];
}

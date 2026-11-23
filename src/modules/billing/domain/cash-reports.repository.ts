import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { PayerKind } from './billing.repository';
import type { Cashier } from './cash-review.repository';
import type { CollectionFacts, PendingAccount } from './cash-reports';

/**
 * B28 (D-360 §5.4). The facts of the two cash reports. Read-only and
 * aggregated: nothing here writes, and nothing records an access per row
 * (BI-133, REQ-111).
 */

/** The sites a report covers, already narrowed to the caller's scope. */
export type ReportSites = 'all' | readonly string[];

export interface CollectionsQuery {
  sites: ReportSites;
  from: ClinicalDate;
  to: ClinicalDate;
  cashierId?: string;
  /** BI-340. Whose payments in no close are left out. */
  requesterId: string;
}

export interface CashReportsRepository {
  /** BI-339 to BI-341. */
  collectionFacts(
    query: CollectionsQuery,
  ): Promise<CollectionFacts & { cashiers: Cashier[] }>;

  /** BI-344, BI-345. The accounts that owe, each with its debtor. */
  pendingAccounts(query: {
    sites: ReportSites;
    payerKind?: PayerKind;
  }): Promise<PendingAccount[]>;
}

export const CASH_REPORTS_REPOSITORY = Symbol('CashReportsRepository');

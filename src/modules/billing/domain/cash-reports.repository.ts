import type { SiteScopeFilter } from '../../../shared/kernel/requester';
import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { PayerKind } from './billing.repository';
import type { CollectionFacts, PendingAccount } from './cash-reports';

/**
 * B28 (D-360 §5.4). The facts of the two cash reports. Read-only and
 * aggregated: nothing here writes, and nothing records an access per row
 * (BI-133, REQ-111).
 */

/** The sites a report covers, already narrowed to the caller's scope. */
export type ReportSites = SiteScopeFilter;

export interface CollectionsQuery {
  sites: ReportSites;
  from: ClinicalDate;
  to: ClinicalDate;
  cashierId?: string;
  /** BI-340. Whose payments in no close are left out. */
  requesterId: string;
  /** BI-357. The application's today: it and later days are not days of attention. */
  today: ClinicalDate;
}

/** BI-355. One download of the balances' CSV: no patient, no payer. */
export interface ReceivablesExport {
  userId: string;
  /** The site asked for, or `'all'`. */
  siteId: string;
  /** The sites the export really covered, after narrowing to the scope. */
  sites: ReportSites;
  payerKind: PayerKind | null;
  rows: number;
  /** From where (the investigation of a leak asks it). */
  ip?: string;
  userAgent?: string;
}

export interface CashReportsRepository {
  /** BI-339 to BI-341. */
  collectionFacts(query: CollectionsQuery): Promise<CollectionFacts>;

  /** BI-344, BI-345. The accounts that owe, each with its debtor. */
  pendingAccounts(query: {
    sites: ReportSites;
    payerKind?: PayerKind;
  }): Promise<PendingAccount[]>;

  /**
   * BI-355. Writes the download's row in `access_audit`, or throws
   * `ExportNotRecordedError`: unlike a read, an export fails closed
   * (`access-audit.port.ts`), so it does NOT go through that port.
   */
  recordReceivablesExport(entry: ReceivablesExport): Promise<void>;
}

export const CASH_REPORTS_REPOSITORY = Symbol('CashReportsRepository');

import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import type { PayerKind } from '../domain/billing.repository';
import type { ReportSites } from '../domain/cash-reports.repository';

/**
 * B28. The two reports' requests. `scope` is where the caller holds the
 * report's permission; `siteId`, the site asked for, if any (the guard does
 * not check it: the routes are `query`-scoped and the service narrows).
 */
interface ReportScope {
  scope: ReportSites;
  siteId?: string;
}

/** BI-339 to BI-343. */
export interface CollectionsRequest extends ReportScope {
  from: ClinicalDate;
  to: ClinicalDate;
  cashierId?: string;
}

/** BI-344 to BI-347. */
export interface ReceivablesRequest extends ReportScope {
  payerKind?: PayerKind;
}

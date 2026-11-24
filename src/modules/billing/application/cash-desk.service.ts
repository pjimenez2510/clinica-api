import { Inject, Injectable } from '@nestjs/common';

import {
  ELECTRONIC_VOUCHER_STATUS,
  type ElectronicVoucherStatusReader,
  type ElectronicVoucherSummary,
} from '../../../shared/billing/electronic-voucher.port';
import { ageDaysSince, pendingAgeDays } from '../domain/account-age';
import { awaitingCheckoutSince } from '../domain/awaiting-checkout';
import {
  CASH_DESK_REPOSITORY,
  type CashDeskAccountPage,
  type CashDeskAccountQuery,
  type CashDeskRepository,
  type IssuedDocumentPage,
  type IssuedDocumentQuery,
  type IssuedDocumentRow,
  type OwedInvoice,
} from '../domain/cash-desk.repository';
import { totalsOf } from '../domain/charge';

/** BI-315. An account row with what it would invoice now, totalled. */
export type CashDeskAccountRowView = CashDeskAccountPage['items'][number] & {
  invoiceableTotal: string | null;
  /** BI-327. Days of the clinic waiting at caja; `null` when nothing is pending. */
  ageDays: number | null;
  /** BI-356. Each invoice that still owes, aged from its issue (BI-345). */
  owedInvoices: (OwedInvoice & { ageDays: number })[];
};

export type IssuedDocumentView = IssuedDocumentRow & {
  electronic: ElectronicVoucherSummary | null;
};

/**
 * B25 (D-360 §1). Caja's lists of what reached the counter and what it
 * issued. Reads only; nothing here opens, closes or records an access
 * (BI-133).
 */
@Injectable()
export class CashDeskService {
  constructor(
    @Inject(CASH_DESK_REPOSITORY)
    private readonly desk: CashDeskRepository,
    @Inject(ELECTRONIC_VOUCHER_STATUS)
    private readonly voucherStatus: ElectronicVoucherStatusReader,
  ) {}

  /** BI-314 to BI-319. */
  async listAccounts(
    query: Omit<CashDeskAccountQuery, 'awaitingWindowStartsAt'>,
    now: Date,
  ): Promise<
    Omit<CashDeskAccountPage, 'items'> & { items: CashDeskAccountRowView[] }
  > {
    const page = await this.desk.listAccountRows({
      ...query,
      // BI-319. The window of BI-181, in Ecuador, from the application's clock.
      awaitingWindowStartsAt: awaitingCheckoutSince(now),
    });
    return {
      ...page,
      items: page.items.map((row) => ({
        ...row,
        // BI-315, BI-184. What an invoice issued now would carry.
        invoiceableTotal: row.account
          ? totalsOf(row.account.invoiceableLines).total.toString()
          : null,
        ageDays: pendingAgeDays(row.state, row.reachedAt, now),
        owedInvoices: (row.account?.owedInvoices ?? []).map((invoice) => ({
          ...invoice,
          ageDays: ageDaysSince(invoice.issuedAt, now),
        })),
      })),
    };
  }

  /** BI-320 to BI-322. The page's electronic state in one read each (SRI-060). */
  async listIssuedDocuments(
    query: IssuedDocumentQuery,
  ): Promise<
    Omit<IssuedDocumentPage, 'items'> & { items: IssuedDocumentView[] }
  > {
    const page = await this.desk.listIssuedDocuments(query);
    const idsOf = (type: IssuedDocumentRow['type']) =>
      page.items.filter((row) => row.type === type).map((row) => row.id);
    const [invoices, creditNotes] = await Promise.all([
      this.voucherStatus.summariesOf(idsOf('INVOICE')),
      this.voucherStatus.summariesOfCreditNotes(idsOf('CREDIT_NOTE')),
    ]);
    return {
      ...page,
      items: page.items.map((row) => ({
        ...row,
        electronic:
          (row.type === 'INVOICE' ? invoices : creditNotes).get(row.id) ?? null,
      })),
    };
  }
}

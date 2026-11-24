import type { ClinicalDate } from '../../../shared/domain/clinic-time';

import type { AccountStatus, PayerKind } from './billing.repository';
import type { ChargeLine } from './charge';
import type { Money } from './money';
import type { PatientIdentity } from './patient-identity';

/**
 * B25 (D-360 §1). The cash desk's lists: what reached caja, and what caja
 * issued. Each one filters, counts, orders and pages IN THE DATABASE (BI-314,
 * BI-320): a screen that joined two lists or paged in memory is the patch the
 * author refused.
 */

/** ESTANDAR-UI §12.7. */
export interface PageRequest {
  page: number;
  pageSize: number;
}

/**
 * BI-314. ONE state per row. `AWAITING` is the ended visit WITHOUT an open
 * account; the visit with one is the `OPEN` account, once.
 */
export const CASH_DESK_ROW_STATES = [
  'AWAITING',
  'OPEN',
  'SETTLED',
  'CANCELLED',
] as const;
export type CashDeskRowState = (typeof CASH_DESK_ROW_STATES)[number];

export interface CashDeskAccountQuery extends PageRequest {
  siteId: string;
  state?: CashDeskRowState;
  /** BI-317. Words of the name, or the start of a document or an HC. */
  search?: string;
  /** BI-317. Days of the clinic, both ends included, on `reachedAt`. */
  from?: ClinicalDate;
  to?: ClinicalDate;
  /** BI-326. Only accounts whose payer is of this kind; no AWAITING row. */
  payerKind?: PayerKind;
  /** BI-348. The rows of this chart and of the charts it absorbed (PA-055). */
  patientId?: string;
  /** BI-348. Only accounts of this payer; no AWAITING row. */
  payerId?: string;
  /** BI-348. Only accounts that owe something (BI-345); no AWAITING row. */
  owed?: boolean;
  /** BI-319. Older AWAITING visits that are never charged are left out. */
  awaitingWindowStartsAt: Date;
}

export interface CashDeskAccountRow {
  /** The account's id, or the visit's for an AWAITING row. */
  rowId: string;
  state: CashDeskRowState;
  /** BI-316. The visit's end (AWAITING) or the account's opening. */
  reachedAt: Date;
  patient: PatientIdentity;
  encounter: {
    id: string;
    /** Ended for AWAITING; an OPEN account's visit may still be open. */
    status: string;
    endedAt: Date | null;
    /** BI-182. */
    clinicallyAttended: boolean;
    /** BI-194. */
    unchargedExams: number;
  } | null;
  account: {
    id: string;
    status: AccountStatus;
    payer: { id: string; name: string; kind: PayerKind };
    openedAt: Date;
    closedAt: Date | null;
    /** BI-315. The BILLABLE lines not invoiced yet, to total as BI-184 does. */
    invoiceableLines: ChargeLine[];
    /** BI-315, BI-103. The balance of its invoices, together. */
    invoicedBalance: Money;
    /** BI-356. Its invoices that still owe, oldest issue first. */
    owedInvoices: OwedInvoice[];
  } | null;
}

/** BI-356 (BI-103). An invoice with a positive balance, and when it was issued. */
export interface OwedInvoice {
  id: string;
  documentNumber: string;
  issuedAt: Date;
  balance: Money;
}

export interface CashDeskAccountPage {
  items: CashDeskAccountRow[];
  /** The rows of the asked state (all of them without one). */
  total: number;
  /** BI-318. Per state, with the search and the days, without the state. */
  counts: Record<CashDeskRowState, number>;
}

/** BI-320. */
export const ISSUED_DOCUMENT_TYPES = ['INVOICE', 'CREDIT_NOTE'] as const;
export type IssuedDocumentType = (typeof ISSUED_DOCUMENT_TYPES)[number];

/** BI-321. The document's own status, which follows its voucher (SRI-087). */
export const ISSUED_DOCUMENT_STATUSES = [
  'ISSUED',
  'AUTHORISED',
  'REJECTED',
  'VOIDED',
  'WITHDRAWN',
] as const;
export type IssuedDocumentStatus = (typeof ISSUED_DOCUMENT_STATUSES)[number];

export interface IssuedDocumentQuery extends PageRequest {
  siteId: string;
  type?: IssuedDocumentType;
  status?: IssuedDocumentStatus;
  /** BI-321. A number, a buyer (BI-233) or a patient (BI-317). */
  search?: string;
  from?: ClinicalDate;
  to?: ClinicalDate;
  /** BI-259. Invoices still owed. */
  owed?: boolean;
  /** PA-055. The accounts of this chart and of those it absorbed. */
  patientId?: string;
  /** BI-322, SRI-116. */
  attention?: boolean;
}

export interface IssuedDocumentRow {
  type: IssuedDocumentType;
  id: string;
  siteId: string;
  documentNumber: string;
  accessKey: string | null;
  status: IssuedDocumentStatus;
  issuedAt: Date;
  buyer: { identificationType: string; identification: string; name: string };
  patient: PatientIdentity;
  accountId: string;
  total: Money;
  /** BI-103, an invoice's only; `null` for a credit note. */
  balance: Money | null;
  /** The invoice a credit note credits; `null` for an invoice. */
  creditedInvoice: { id: string; documentNumber: string } | null;
  /** SRI-116. */
  needsAttention: boolean;
}

export interface IssuedDocumentPage {
  items: IssuedDocumentRow[];
  total: number;
  /** BI-322. With the other filters applied. */
  counts: {
    byType: Record<IssuedDocumentType, number>;
    needsAttention: number;
  };
}

/** The port for the cash desk's lists; implemented by `PrismaCashDeskRepository`. */
export interface CashDeskRepository {
  listAccountRows(query: CashDeskAccountQuery): Promise<CashDeskAccountPage>;
  listIssuedDocuments(query: IssuedDocumentQuery): Promise<IssuedDocumentPage>;
}

export const CASH_DESK_REPOSITORY = Symbol('CashDeskRepository');

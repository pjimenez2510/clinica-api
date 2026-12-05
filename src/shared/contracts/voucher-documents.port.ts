import type { TransactionScope } from './transaction-scope';

/**
 * Audit A1 (ADR-011). How `sri` moves the invoice or credit note its voucher
 * stands for, without writing `invoice` or `credit_note`: both are
 * `billing`'s.
 *
 * The voucher and its document change TOGETHER —the key on the RIDE the
 * moment the voucher exists (SRI-071), the status the SRI's answer gives
 * (SRI-058, SRI-087), the number a renumbering hands out (SRI-111)— so every
 * method RUNS INSIDE THE CALLER'S TRANSACTION (`scope`), opened and locked by
 * the voucher's adapter. `sri` decides WHEN; `billing` applies its own table.
 */
export type VoucherDocumentRef =
  | { kind: 'INVOICE'; invoiceId: string }
  | { kind: 'CREDIT_NOTE'; creditNoteId: string };

export interface VoucherDocuments {
  /** SRI-007, SRI-086. The voucher's access key, on its document. */
  stampAccessKey(
    scope: TransactionScope,
    document: VoucherDocumentRef,
    accessKey: string,
  ): Promise<void>;
  /** SRI-058. A rejected document is ISSUED again while it is re-sent. */
  reopenRejected(
    scope: TransactionScope,
    document: VoucherDocumentRef,
  ): Promise<void>;
  /**
   * SRI-111. The new number, the old key let go, back to ISSUED: the
   * document stops naming the superseded voucher.
   */
  renumber(
    scope: TransactionScope,
    document: VoucherDocumentRef,
    sequential: string,
  ): Promise<void>;
  /**
   * SRI-087. The document follows its voucher's answer, only while it is
   * still in the SRI's hands (ISSUED or REJECTED): a voided invoice keeps its
   * status whatever answer arrives late. The invoice also keeps the instant
   * of its authorisation.
   */
  followAnswer(
    scope: TransactionScope,
    document: VoucherDocumentRef,
    status: 'AUTHORISED' | 'REJECTED',
    authorisedAt: Date | null,
  ): Promise<void>;
}

export const VOUCHER_DOCUMENTS = Symbol('VoucherDocuments');

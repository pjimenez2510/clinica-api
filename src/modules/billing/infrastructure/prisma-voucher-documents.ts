import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import type { TransactionScope } from '../../../shared/contracts/transaction-scope';
import type {
  VoucherDocumentRef,
  VoucherDocuments,
} from '../../../shared/contracts/voucher-documents.port';

/** The scope the voucher's adapter opened, back as the ORM's handle. */
const txOf = (scope: TransactionScope): Prisma.TransactionClient =>
  scope as unknown as Prisma.TransactionClient;

/**
 * Audit A1 (ADR-011). `billing`'s side of `VoucherDocuments`: the invoice and
 * the credit note are written here, in the transaction `sri` hands in. The
 * statements are the ones `sri` wrote before this port, unchanged.
 */
@Injectable()
export class PrismaVoucherDocuments implements VoucherDocuments {
  async stampAccessKey(
    scope: TransactionScope,
    document: VoucherDocumentRef,
    accessKey: string,
  ): Promise<void> {
    const tx = txOf(scope);
    if (document.kind === 'INVOICE') {
      await tx.invoice.update({
        where: { id: document.invoiceId },
        data: { accessKey },
      });
    } else {
      await tx.creditNote.update({
        where: { id: document.creditNoteId },
        data: { accessKey },
      });
    }
  }

  async reopenRejected(
    scope: TransactionScope,
    document: VoucherDocumentRef,
  ): Promise<void> {
    const tx = txOf(scope);
    if (document.kind === 'INVOICE') {
      await tx.invoice.updateMany({
        where: { id: document.invoiceId, status: 'REJECTED' },
        data: { status: 'ISSUED' },
      });
    } else {
      await tx.creditNote.updateMany({
        where: { id: document.creditNoteId, status: 'REJECTED' },
        data: { status: 'ISSUED' },
      });
    }
  }

  async renumber(
    scope: TransactionScope,
    document: VoucherDocumentRef,
    sequential: string,
  ): Promise<void> {
    const tx = txOf(scope);
    const data = { sequential, accessKey: null, status: 'ISSUED' } as const;
    if (document.kind === 'INVOICE') {
      await tx.invoice.update({ where: { id: document.invoiceId }, data });
    } else {
      await tx.creditNote.update({ where: { id: document.creditNoteId }, data }); // prettier-ignore
    }
  }

  async followAnswer(
    scope: TransactionScope,
    document: VoucherDocumentRef,
    status: 'AUTHORISED' | 'REJECTED',
    authorisedAt: Date | null,
  ): Promise<void> {
    const tx = txOf(scope);
    if (document.kind === 'CREDIT_NOTE') {
      await tx.creditNote.updateMany({
        where: {
          id: document.creditNoteId,
          status: { in: ['ISSUED', 'REJECTED'] },
        },
        data: { status },
      });
    } else {
      await tx.invoice.updateMany({
        where: {
          id: document.invoiceId,
          status: { in: ['ISSUED', 'REJECTED'] },
        },
        data: { status, ...(authorisedAt ? { authorisedAt } : {}) },
      });
    }
  }
}

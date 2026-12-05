import { describe, expect, it } from 'vitest';

import type { TransactionScope } from '../../../shared/contracts/transaction-scope';

import { PrismaVoucherDocuments } from './prisma-voucher-documents';

/**
 * Audit A1. The statements `sri` used to write on `invoice` and
 * `credit_note`, now `billing`'s, exactly as they were: same table, same
 * `where`, same `data`, in the transaction handed in. The database side is
 * `test/integration/sri-voucher-flow.spec.ts`.
 */
function recordingScope() {
  const calls: unknown[][] = [];
  const delegate = (table: string) =>
    new Proxy(
      {},
      {
        get:
          (_, op: string) =>
          (args: unknown): Promise<unknown> => {
            calls.push([table, op, args]);
            return Promise.resolve({ count: 1 });
          },
      },
    );
  const scope = {
    invoice: delegate('invoice'),
    creditNote: delegate('creditNote'),
  } as unknown as TransactionScope;
  return { scope, calls };
}

const INVOICE = { kind: 'INVOICE', invoiceId: 'i-1' } as const;
const NOTE = { kind: 'CREDIT_NOTE', creditNoteId: 'n-1' } as const;

describe('auditoría A1 — billing escribe la factura y la nota de crédito por el comprobante (VoucherDocuments)', () => {
  const documents = new PrismaVoucherDocuments();

  it('SRI-007: la clave de acceso, en su documento', async () => {
    const { scope, calls } = recordingScope();
    await documents.stampAccessKey(scope, INVOICE, 'K');
    await documents.stampAccessKey(scope, NOTE, 'K');
    expect(calls).toEqual([
      ['invoice', 'update', { where: { id: 'i-1' }, data: { accessKey: 'K' } }],
      [
        'creditNote',
        'update',
        { where: { id: 'n-1' }, data: { accessKey: 'K' } },
      ],
    ]);
  });

  it('SRI-058: sólo un documento rechazado vuelve a emitido', async () => {
    const { scope, calls } = recordingScope();
    await documents.reopenRejected(scope, INVOICE);
    await documents.reopenRejected(scope, NOTE);
    expect(calls).toEqual([
      [
        'invoice',
        'updateMany',
        {
          where: { id: 'i-1', status: 'REJECTED' },
          data: { status: 'ISSUED' },
        },
      ],
      [
        'creditNote',
        'updateMany',
        {
          where: { id: 'n-1', status: 'REJECTED' },
          data: { status: 'ISSUED' },
        },
      ],
    ]);
  });

  it('SRI-111: el número nuevo suelta la clave vieja y vuelve a emitido', async () => {
    const { scope, calls } = recordingScope();
    await documents.renumber(scope, INVOICE, '000000042');
    await documents.renumber(scope, NOTE, '000000043');
    expect(calls).toEqual([
      [
        'invoice',
        'update',
        {
          where: { id: 'i-1' },
          data: { sequential: '000000042', accessKey: null, status: 'ISSUED' },
        },
      ],
      [
        'creditNote',
        'update',
        {
          where: { id: 'n-1' },
          data: { sequential: '000000043', accessKey: null, status: 'ISSUED' },
        },
      ],
    ]);
  });

  it('SRI-087: el documento sigue la respuesta sólo mientras está en manos del SRI; la factura guarda su instante', async () => {
    const { scope, calls } = recordingScope();
    const at = new Date(Date.now());
    await documents.followAnswer(scope, INVOICE, 'AUTHORISED', at);
    await documents.followAnswer(scope, INVOICE, 'REJECTED', null);
    await documents.followAnswer(scope, NOTE, 'AUTHORISED', at);
    const open = { in: ['ISSUED', 'REJECTED'] };
    expect(calls).toEqual([
      [
        'invoice',
        'updateMany',
        {
          where: { id: 'i-1', status: open },
          data: { status: 'AUTHORISED', authorisedAt: at },
        },
      ],
      [
        'invoice',
        'updateMany',
        { where: { id: 'i-1', status: open }, data: { status: 'REJECTED' } },
      ],
      [
        'creditNote',
        'updateMany',
        { where: { id: 'n-1', status: open }, data: { status: 'AUTHORISED' } },
      ],
    ]);
  });
});

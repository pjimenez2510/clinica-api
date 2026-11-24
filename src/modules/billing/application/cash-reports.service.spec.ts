import { describe, expect, it } from 'vitest';

import { ExportNotRecordedError } from '../domain/billing.errors';
import type {
  CashReportsRepository,
  ReceivablesExport,
} from '../domain/cash-reports.repository';
import { Money } from '../domain/money';

import { CashReportsService } from './cash-reports.service';

/** BI-355. The trail of the balances' CSV, against a repository double. */
function world(trail: (entry: ReceivablesExport) => Promise<void>) {
  const recorded: ReceivablesExport[] = [];
  const repository: CashReportsRepository = {
    collectionFacts: () => Promise.reject(new Error('not used')),
    pendingAccounts: () =>
      Promise.resolve([
        {
          siteId: 's',
          siteName: 'Sede Norte',
          debtor: { kind: 'PATIENT', id: 'p', name: 'Bravo, Ana', document: '1710034065' }, // prettier-ignore
          payerKind: 'SELF_PAY',
          openedAt: new Date(),
          invoices: [],
          uninvoiced: Money.parse('10.00'),
        },
      ]),
    recordReceivablesExport: async (entry) => {
      await trail(entry);
      recorded.push(entry);
    },
  };
  return { service: new CashReportsService(repository), recorded };
}

describe('BI-355 la descarga del CSV de saldos deja su fila en la bitácora', () => {
  it('BI-355 anota quién, la sede, el tipo de pagador y cuántas filas, sin nadie que deba', async () => {
    const { service, recorded } = world(() => Promise.resolve());
    const csv = await service.receivablesCsv(
      { scope: 'all', siteId: 's', payerKind: 'SELF_PAY' },
      { userId: 'u-1' },
    );
    expect(csv).toContain('Bravo, Ana');
    expect(recorded).toEqual([
      { userId: 'u-1', siteId: 's', payerKind: 'SELF_PAY', rows: 1 },
    ]);
    expect(JSON.stringify(recorded)).not.toMatch(/Bravo|1710034065/);
  });

  it('BI-355 sin sede ni tipo, anota «all» y ningún tipo', async () => {
    const { service, recorded } = world(() => Promise.resolve());
    await service.receivablesCsv({ scope: 'all' }, { userId: 'u-1' });
    expect(recorded[0]).toMatchObject({ siteId: 'all', payerKind: null });
  });

  it('BI-355 si la fila no se puede escribir, el CSV no sale', async () => {
    const { service } = world(() =>
      Promise.reject(new ExportNotRecordedError()),
    );
    await expect(
      service.receivablesCsv({ scope: 'all' }, { userId: 'u-1' }),
    ).rejects.toBeInstanceOf(ExportNotRecordedError);
  });
});

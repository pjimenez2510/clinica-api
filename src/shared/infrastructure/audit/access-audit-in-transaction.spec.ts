import type { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import type { WriteAudit } from '../../audit/access-audit.port';
import { recordInTransaction, toRow } from './access-audit-in-transaction';

const STAMP: WriteAudit = {
  userId: 'user-1',
  resourceType: 'encounter_diagnosis',
  action: 'CREATE',
  ip: '10.0.0.7',
  userAgent: 'vitest',
};

/**
 * EN-319. Once a refused row refuses the clinical write, what the request
 * carried must not cost the doctor the diagnosis: an address the `inet`
 * column cannot take is dropped, and a user agent longer than its
 * `varchar(512)` is cut. A refusal by the base, on the other hand, IS thrown.
 */
describe('la fila de bitácora en la transacción', () => {
  it('EN-319 descarta la IP que inet no admite y quita la zona IPv6, y corta el user-agent a 512', () => {
    const entry = { ...STAMP, resourceId: 'row-1' };

    expect(toRow({ ...entry, ip: 'fe80::1%en0' }).ip).toBe('fe80::1');
    expect(toRow({ ...entry, ip: '203.0.113.9, 10.0.0.1' }).ip).toBeNull();
    expect(toRow({ ...entry, ip: undefined }).ip).toBeNull();
    // Control positivo: una dirección válida pasa tal cual.
    expect(toRow(entry).ip).toBe('10.0.0.7');
    expect(toRow({ ...entry, userAgent: 'x'.repeat(600) }).userAgent).toHaveLength(512); // prettier-ignore
  });

  it('EN-319 usa el id de lo escrito salvo que el sello nombre otro, y propaga el rechazo de la base', async () => {
    const written: Prisma.AccessAuditCreateManyInput[] = [];
    const tx = {
      accessAudit: {
        createMany: ({
          data,
        }: {
          data: Prisma.AccessAuditCreateManyInput[];
        }) => {
          written.push(...data);
          return Promise.resolve({ count: data.length });
        },
      },
    } as unknown as Pick<Prisma.TransactionClient, 'accessAudit'>;

    await recordInTransaction(tx, STAMP, 'written-id');
    await recordInTransaction(tx, { ...STAMP, resourceId: 'named-id' }, 'written-id'); // prettier-ignore
    expect(written.map((row) => row.resourceId)).toEqual(['written-id', 'named-id']); // prettier-ignore

    const refusing = {
      accessAudit: { createMany: () => Promise.reject(new Error('refused')) },
    } as unknown as Pick<Prisma.TransactionClient, 'accessAudit'>;
    await expect(recordInTransaction(refusing, STAMP, 'id')).rejects.toThrow('refused'); // prettier-ignore
  });
});

import { describe, expect, it } from 'vitest';

import { PrismaAccessAuditRecorder } from './prisma-access-audit.recorder';

import type { PinoLogger } from 'nestjs-pino';
import type { AccessAuditEntry } from '../../audit/access-audit.port';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * EN-320 (D-369 §5). A row of the fail-open trail that the base refuses is
 * not thrown: it is logged, ONE LINE PER ROW, so every lost row is named and
 * can be counted.
 */
describe('el grabador de la bitácora con falla abierta', () => {
  function recorderWith(createMany: () => Promise<unknown>) {
    const errors: { fields: Record<string, unknown>; message: string }[] = [];
    const logger = {
      setContext: () => undefined,
      error: (fields: Record<string, unknown>, message: string) =>
        errors.push({ fields, message }),
    } as unknown as PinoLogger;
    const prisma = {
      accessAudit: { createMany },
    } as unknown as PrismaService;
    return { recorder: new PrismaAccessAuditRecorder(prisma, logger), errors };
  }

  const read = (resourceId: string): AccessAuditEntry => ({
    userId: 'user-1',
    resourceType: 'diagnostic_report',
    resourceId,
    action: 'READ',
  });

  it('EN-320 si el lote no se escribe, el log nombra cada fila perdida y no lanza', async () => {
    const refused = new Error('insert refused');
    const { recorder, errors } = recorderWith(() => Promise.reject(refused));
    const ids = [
      '0193a7c2-0000-7000-8000-000000000001',
      '0193a7c2-0000-7000-8000-000000000002',
      '0193a7c2-0000-7000-8000-000000000003',
    ];

    await expect(recorder.recordMany(ids.map(read))).resolves.toBeUndefined();

    expect(errors.map((line) => line.fields)).toEqual(
      ids.map((id, index) => ({
        ...(index === 0 ? { err: refused } : {}),
        resource_type: 'diagnostic_report',
        audit_resource_id: id,
        action: 'READ',
        user_id: 'user-1',
        count: 3,
      })),
    );
  });

  it('EN-320 un id que no es un UUID —el HMAC de una cédula (IL-006)— no llega al log', async () => {
    const { recorder, errors } = recorderWith(() =>
      Promise.reject(new Error('insert refused')),
    );
    const digest = 'a'.repeat(64);

    await recorder.record({
      userId: 'user-1',
      resourceType: 'identity_lookup:provider',
      resourceId: digest,
      action: 'READ',
    });

    expect(errors).toHaveLength(1);
    expect(JSON.stringify(errors[0]!.fields)).not.toContain(digest);
    expect(errors[0]!.fields).toMatchObject({
      resource_type: 'identity_lookup:provider',
      action: 'READ',
    });
  });

  it('EN-320 control positivo: si el lote se escribe, no hay línea de error', async () => {
    const { recorder, errors } = recorderWith(() =>
      Promise.resolve({ count: 2 }),
    );

    await recorder.recordMany([
      read('0193a7c2-0000-7000-8000-000000000001'),
      read('0193a7c2-0000-7000-8000-000000000002'),
    ]);

    expect(errors).toEqual([]);
  });

  it('AS-621 recordOrRefuse lanza el rechazo y lo dice en el log, con el id sólo si es un UUID; aceptada, no dice nada', async () => {
    const refused = new Error('insert refused');
    const { recorder, errors } = recorderWith(() => Promise.reject(refused));
    const encounter = '0193a7c2-0000-7000-8000-0000000000e1';

    await expect(recorder.recordOrRefuse({ ...read(encounter), action: 'EXPORT' })).rejects.toBe(refused); // prettier-ignore
    await expect(recorder.recordOrRefuse({ ...read('hmac-of-a-cedula'), action: 'EXPORT' })).rejects.toBe(refused); // prettier-ignore

    expect(errors.map((each) => each.fields.audit_resource_id)).toEqual([encounter, undefined]); // prettier-ignore
    expect(errors.every((each) => !('resource_id' in each.fields))).toBe(true);

    // Control positivo: la base la acepta y no hay nada que decir.
    const accepted = recorderWith(() => Promise.resolve({ count: 1 }));
    await expect(accepted.recorder.recordOrRefuse({ ...read(encounter), action: 'EXPORT' })).resolves.toBeUndefined(); // prettier-ignore
    expect(accepted.errors).toEqual([]);
  });
});

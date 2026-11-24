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

    await expect(
      recorder.recordMany([read('order-1'), read('order-2'), read('order-3')]),
    ).resolves.toBeUndefined();

    expect(errors.map((line) => line.fields)).toEqual(
      ['order-1', 'order-2', 'order-3'].map((resourceId) => ({
        err: refused,
        resource_type: 'diagnostic_report',
        resource_id: resourceId,
        action: 'READ',
        user_id: 'user-1',
      })),
    );
  });

  it('EN-320 control positivo: si el lote se escribe, no hay línea de error', async () => {
    const { recorder, errors } = recorderWith(() =>
      Promise.resolve({ count: 2 }),
    );

    await recorder.recordMany([read('order-1'), read('order-2')]);

    expect(errors).toEqual([]);
  });
});

import { describe, expect, it, vi } from 'vitest';

import { recordExport } from '../../src/modules/assistant/application/export-trail';
import { PrismaAccessAuditRecorder } from '../../src/shared/infrastructure/audit/prisma-access-audit.recorder';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import { createUser } from './setup/fixtures';
import { refuseAuditRowsOf } from './setup/write-audit';

/**
 * AS-621 (D-369 §4). The EXPORT that precedes sending text to a provider
 * fails CLOSED against the real base: a row PostgreSQL refuses comes back as
 * `ASSISTANT_EXPORT_NOT_RECORDED` and the act after it does not run, while
 * the fail-open `record` of the same adapter, under the same refusal, still
 * swallows it (the reads keep working). Positive control: with the trigger
 * gone the same call writes its row and the act runs.
 */
const db = useDatabase();
const owner = useOwnerDatabase();
const TYPE = 'assistant_reading';

describe('AS-621 la fila EXPORT al proveedor falla cerrada contra la base', () => {
  it('AS-621 rechazada la fila EXPORT, no se llama a lo que sigue; sin el rechazo, queda la fila y se llama', async () => {
    const prisma = db();
    const logger = { setContext: vi.fn(), error: vi.fn() };
    const recorder = new PrismaAccessAuditRecorder(prisma as unknown as PrismaService, logger as never); // prettier-ignore
    const userId = (await createUser(prisma)).id;
    const encounterId = (await createUser(prisma)).id; // any uuid names it
    const send = vi.fn(() => Promise.resolve('sent'));
    const exportThenSend = async () => {
      await recordExport(recorder, { userId, resourceType: TYPE, resourceId: encounterId, ip: '10.0.0.7' }); // prettier-ignore
      return send();
    };
    const exports = () =>
      prisma.accessAudit.count({ where: { resourceType: TYPE, action: 'EXPORT' } }); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(exportThenSend()).rejects.toMatchObject({ code: 'ASSISTANT_EXPORT_NOT_RECORDED' }); // prettier-ignore
      expect(send).not.toHaveBeenCalled();
      await expect(exports()).resolves.toBe(0);
      // La lectura del mismo adaptador, bajo el mismo rechazo, sigue abierta.
      await expect(recorder.record({ userId, resourceType: TYPE, resourceId: encounterId, action: 'READ' })).resolves.toBeUndefined(); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: la misma llamada.
    await expect(exportThenSend()).resolves.toBe('sent');
    expect(send).toHaveBeenCalledTimes(1);
    await expect(exports()).resolves.toBe(1);
  });
});

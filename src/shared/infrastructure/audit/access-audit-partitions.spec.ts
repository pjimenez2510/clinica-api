import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ACCESS_AUDIT_MONTHS_AHEAD,
  ACCESS_AUDIT_PARTITIONS_EVERY_MS,
  AccessAuditPartitions,
} from './access-audit-partitions';

import type { PinoLogger } from 'nestjs-pino';
import type { PrismaService } from '../prisma/prisma.service';

/**
 * Audit M13. The run that keeps the months of `access_audit` created. What
 * the database does with it is proven against the database
 * (`test/integration/access-audit-partitions.spec.ts`); this is the process
 * side: whose clock, how often, and that a failure never escapes.
 */
describe('AccessAuditPartitions', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function partitionsWith(
    queryRaw: (...args: unknown[]) => Promise<unknown>,
    clock: () => Date = () => new Date(),
  ) {
    const lines: { level: string; fields: unknown; message: string }[] = [];
    const log = (level: string) => (fields: unknown, message: string) =>
      lines.push({ level, fields, message });
    const logger = {
      setContext: () => undefined,
      info: log('info'),
      warn: log('warn'),
      error: log('error'),
    } as unknown as PinoLogger;
    const prisma = { $queryRaw: queryRaw } as unknown as PrismaService;
    return {
      partitions: new AccessAuditPartitions(prisma, logger, clock),
      lines,
    };
  }

  it('M13 pasa a la base el instante del reloj de la app y los meses por delante', async () => {
    const at = new Date();
    const queryRaw = vi.fn(() =>
      Promise.resolve([{ created: 0, default_has_rows: false }]),
    );
    const { partitions } = partitionsWith(queryRaw, () => at);

    await partitions.run();

    expect(queryRaw).toHaveBeenCalledOnce();
    const [, ...values] = queryRaw.mock.calls[0] as unknown[];
    expect(values).toEqual([at, ACCESS_AUDIT_MONTHS_AHEAD]);
  });

  it('M13 avisa cuando la DEFAULT tiene filas y cuenta las particiones creadas', async () => {
    const { partitions, lines } = partitionsWith(() =>
      Promise.resolve([{ created: 2, default_has_rows: true }]),
    );

    expect(await partitions.run()).toEqual({
      created: 2,
      defaultHasRows: true,
    });
    expect(lines.map((line) => [line.level, line.fields])).toEqual([
      ['info', { count: 2 }],
      ['warn', { error_code: 'ACCESS_AUDIT_DEFAULT_HAS_ROWS' }],
    ]);
  });

  it('M13 al apagar espera la pasada en curso antes de que se cierre la conexión', async () => {
    let finish: (rows: unknown) => void = () => undefined;
    const { partitions, lines } = partitionsWith(
      () => new Promise((resolve) => (finish = resolve)),
    );

    partitions.onApplicationBootstrap();
    let destroyed = false;
    const destroying = partitions.onModuleDestroy().then(() => {
      destroyed = true;
    });
    await Promise.resolve();
    expect(destroyed).toBe(false);

    finish([{ created: 0, default_has_rows: false }]);
    await destroying;
    expect(destroyed).toBe(true);
    expect(lines).toEqual([]);
  });

  it('M13 un fallo de la base se registra y no se lanza: la DEFAULT recoge las filas', async () => {
    const refused = new Error('lock timeout');
    const { partitions, lines } = partitionsWith(() => Promise.reject(refused));

    await expect(partitions.run()).resolves.toBeNull();
    expect(lines).toEqual([
      {
        level: 'error',
        fields: { err: refused, error_code: 'ACCESS_AUDIT_PARTITIONS_FAILED' },
        message: expect.any(String) as string,
      },
    ]);
  });

  it('M13 corre al arrancar y una vez al día, y deja de correr al apagar', async () => {
    vi.useFakeTimers();
    const queryRaw = vi.fn(() =>
      Promise.resolve([{ created: 0, default_has_rows: false }]),
    );
    const { partitions } = partitionsWith(queryRaw);

    partitions.onApplicationBootstrap();
    expect(queryRaw).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(ACCESS_AUDIT_PARTITIONS_EVERY_MS);
    expect(queryRaw).toHaveBeenCalledTimes(2);

    await partitions.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(ACCESS_AUDIT_PARTITIONS_EVERY_MS * 2);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });
});

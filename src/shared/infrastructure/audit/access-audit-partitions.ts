import {
  Inject,
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { PrismaService } from '../prisma/prisma.service';

/** Where «now» comes from: the application's clock, never the database's. */
export const ACCESS_AUDIT_PARTITIONS_CLOCK = Symbol(
  'ACCESS_AUDIT_PARTITIONS_CLOCK',
);

/** The current month and this many after it always exist. */
export const ACCESS_AUDIT_MONTHS_AHEAD = 3;

/** Once a day: with three months ahead, a missed day costs nothing. */
export const ACCESS_AUDIT_PARTITIONS_EVERY_MS = 24 * 60 * 60 * 1000;

export interface AccessAuditPartitionsRun {
  readonly created: number;
  readonly defaultHasRows: boolean;
}

/**
 * Audit M13. `access_audit` is partitioned by month; this keeps the current
 * month and the next three created, at start-up and once a day, through
 * `access_audit_ensure_partitions` (`20261210000100_access_audit_partitioned`).
 *
 * THE MONTH IS THE APPLICATION'S. The instant is this process's clock, passed
 * in, not `now()` inside the database: the walkthroughs move the API's clock,
 * and the rows they write are stamped with it.
 *
 * A FAILED RUN IS LOGGED, NEVER THROWN. A row whose month has no partition
 * lands in `access_audit_default` instead of failing, so a missed run
 * misplaces rows at worst and loses none. When the default holds rows the
 * run warns: a month with rows there can no longer get its partition (see
 * the migration), so somebody should look.
 *
 * A `setInterval`, like `PgAssistantInstanceLock`'s: there is no scheduler in
 * the process, and pg-boss's schedules belong to the modules that declare a
 * queue (and never start under `NODE_ENV=test`).
 */
@Injectable()
export class AccessAuditPartitions
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
    @Inject(ACCESS_AUDIT_PARTITIONS_CLOCK) private readonly clock: () => Date,
  ) {
    this.logger.setContext(AccessAuditPartitions.name);
  }

  onApplicationBootstrap(): void {
    void this.run();
    this.timer = setInterval(
      () => void this.run(),
      ACCESS_AUDIT_PARTITIONS_EVERY_MS,
    );
    // A daily timer must not keep a script or a test process alive.
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** One run; `null` when the database refused it (already logged). */
  async run(): Promise<AccessAuditPartitionsRun | null> {
    try {
      const rows = await this.prisma.$queryRaw<
        { created: number; default_has_rows: boolean }[]
      >`SELECT created, default_has_rows
          FROM access_audit_ensure_partitions(${this.clock()}::timestamptz, ${ACCESS_AUDIT_MONTHS_AHEAD}::int)`;
      const result: AccessAuditPartitionsRun = {
        created: rows[0]?.created ?? 0,
        defaultHasRows: rows[0]?.default_has_rows ?? false,
      };
      if (result.created > 0) {
        this.logger.info(
          { count: result.created },
          'access audit partitions created',
        );
      }
      if (result.defaultHasRows) {
        this.logger.warn(
          { error_code: 'ACCESS_AUDIT_DEFAULT_HAS_ROWS' },
          'access audit rows sit in the default partition: their month has no partition',
        );
      }
      return result;
    } catch (error) {
      this.logger.error(
        { err: error, error_code: 'ACCESS_AUDIT_PARTITIONS_FAILED' },
        'access audit partitions could not be ensured; new rows fall into the default partition',
      );
      return null;
    }
  }
}

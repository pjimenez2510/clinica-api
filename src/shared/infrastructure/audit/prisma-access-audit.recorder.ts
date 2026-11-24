import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import type {
  AccessAuditBatchRecorder,
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../audit/access-audit.port';
import { PrismaService } from '../prisma/prisma.service';
import { toRow } from './access-audit-in-transaction';

/**
 * Writes the access trail to PostgreSQL.
 *
 * The table refuses UPDATE and DELETE through triggers, and refuses TRUNCATE
 * too. That is the point of it: a trail somebody can quietly edit is not a
 * trail. This adapter therefore only ever inserts.
 */
@Injectable()
export class PrismaAccessAuditRecorder
  implements AccessAuditRecorder, AccessAuditBatchRecorder
{
  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(PrismaAccessAuditRecorder.name);
  }

  /**
   * Insert only. A failure is logged at error level and swallowed, as the port
   * demands.
   */
  async record(entry: AccessAuditEntry): Promise<void> {
    await this.recordMany([entry]);
  }

  /** BA-9. One insert for several entries; the same failure policy. */
  async recordMany(entries: readonly AccessAuditEntry[]): Promise<void> {
    if (entries.length === 0) return;
    try {
      await this.prisma.accessAudit.createMany({ data: entries.map(toRow) });
    } catch (error) {
      /**
       * SWALLOWED ON PURPOSE, and it is a real trade-off worth stating.
       *
       * Failing the request instead would mean that a database hiccup on the
       * audit table stops a doctor from opening a chart mid-consultation. In a
       * clinic that is the more dangerous failure, so the read proceeds and the
       * gap is shouted about instead.
       *
       * WHERE THIS WOULD BE THE WRONG CHOICE: an EXPORT or a PRINT of clinical
       * data. There the trail is the whole control — an export nobody can
       * account for is exactly what the LOPDP asks us to prevent — and those
       * must fail closed when they cannot be recorded. They do not exist yet;
       * when they do, they must not reuse this path.
       *
       * ONE ACT ALREADY HAS THAT PROPERTY AND ALREADY DOES NOT REUSE IT:
       * `MFA_RESET` (AU-035). Its entry is written inside the reset's own
       * transaction in `PrismaAccountAdminRepository.resetMfa`, so a reset
       * nobody can be held to does not happen. Nothing about the policy below
       * changed for the rest — a chart still opens when this table is having a
       * bad minute.
       *
       * `err` as a field, never interpolated: the logger prunes to an
       * allowlist and interpolation would smuggle data past it.
       *
       * EN-320 (D-369 §5). ONE LINE PER LOST ROW, not one per batch: each
       * row is named, and when there is a metric with an alert it counts
       * lines. Identifiers only — the type, the internal id, the act, who.
       */
      for (const entry of entries) {
        this.logger.error(
          {
            err: error,
            resource_type: entry.resourceType,
            resource_id: entry.resourceId,
            action: entry.action,
            user_id: entry.userId,
          },
          'access audit entry could not be recorded',
        );
      }
    }
  }
}

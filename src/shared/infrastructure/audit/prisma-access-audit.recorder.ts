import { Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import type {
  AccessAuditBatchRecorder,
  AccessAuditEntry,
  AccessAuditRecorder,
  AccessAuditStrictRecorder,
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
  implements
    AccessAuditRecorder,
    AccessAuditBatchRecorder,
    AccessAuditStrictRecorder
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

  /**
   * AS-621. The same insert, and the OPPOSITE policy: the refusal is logged
   * and thrown, so the act it precedes does not happen.
   */
  async recordOrRefuse(entry: AccessAuditEntry): Promise<void> {
    try {
      await this.prisma.accessAudit.createMany({ data: [toRow(entry)] });
    } catch (error) {
      this.logger.error(
        {
          err: error,
          resource_type: entry.resourceType,
          resource_id: entry.resourceId,
          action: entry.action,
          user_id: entry.userId,
        },
        'access audit entry refused: the act it precedes is not done',
      );
      throw error;
    }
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
       */
      this.logger.error(
        {
          err: error,
          resource_type: entries[0]!.resourceType,
          resource_id: entries[0]!.resourceId,
          action: entries[0]!.action,
          user_id: entries[0]!.userId,
          entries: entries.length,
        },
        'access audit entry could not be recorded',
      );
    }
  }
}

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  ErasureTrail,
  StoredTranscripts,
  TranscriptErasure,
  TranscriptErasureStore,
} from '../application/transcript-erasure.port';

/** AS-523. The resource of the `access_audit` row each erasure leaves. */
export const TRANSCRIPT_ERASURE_RESOURCE_TYPE = 'transcript_erasure';

/**
 * E33 (AS-520 to AS-525). The site is the attention's (`encounter.site_id`).
 * An exchange whose attempt has no attention has no site: only «every site»
 * (`siteId: null`, AS-521) takes it.
 *
 * Nothing else is touched: `ai_run` stays (the exchange is its child, not the
 * other way round), and so do `ai_suggestion`, the note and `telemetry`.
 */
@Injectable()
export class PrismaTranscriptErasureStore implements TranscriptErasureStore {
  constructor(private readonly prisma: PrismaService) {}

  async stored(siteId: string | null): Promise<StoredTranscripts> {
    const [counts] = await this.prisma.$queryRaw<
      { encounters: number; segments: number; exchanges: number }[]
    >`
      WITH seg AS (
        SELECT s."encounter_id", count(*)::int AS n
        FROM "transcript_segment" AS s
        JOIN "encounter" AS e ON e."id" = s."encounter_id"
        WHERE ${onSite(siteId)}
        GROUP BY s."encounter_id"
      ), ex AS (
        SELECT r."encounter_id", count(*)::int AS n
        FROM "ai_exchange" AS x
        JOIN "ai_run" AS r ON r."id" = x."ai_run_id"
        LEFT JOIN "encounter" AS e ON e."id" = r."encounter_id"
        WHERE ${onSite(siteId)}
        GROUP BY r."encounter_id"
      )
      SELECT
        (SELECT count(*)::int FROM (
           SELECT "encounter_id" FROM seg
           UNION
           SELECT "encounter_id" FROM ex WHERE "encounter_id" IS NOT NULL
         ) AS touched) AS encounters,
        (SELECT COALESCE(sum(n), 0)::int FROM seg) AS segments,
        (SELECT COALESCE(sum(n), 0)::int FROM ex) AS exchanges`;
    const last = await this.prisma.transcriptErasure.findFirst({
      // An erasure of every site erased this one too.
      where: siteId === null ? {} : { OR: [{ siteId }, { siteId: null }] },
      orderBy: { erasedAt: 'desc' },
      select: { erasedAt: true },
    });
    return {
      encounters: counts?.encounters ?? 0,
      segments: counts?.segments ?? 0,
      exchanges: counts?.exchanges ?? 0,
      lastErasedAt: last?.erasedAt ?? null,
    };
  }

  /**
   * AS-520, AS-521, AS-523. One transaction: a deletion whose trail cannot be
   * written does not happen, and a trail never claims what was not deleted.
   */
  erase(
    siteId: string | null,
    at: Date,
    trail: ErasureTrail,
  ): Promise<TranscriptErasure> {
    return this.prisma.$transaction(async (tx) => {
      const segments = await tx.$queryRaw<{ encounterId: string }[]>`
        DELETE FROM "transcript_segment" AS s
        USING "encounter" AS e
        WHERE e."id" = s."encounter_id" AND ${onSite(siteId)}
        RETURNING s."encounter_id" AS "encounterId"`;
      const exchanges = await tx.$queryRaw<{ encounterId: string | null }[]>`
        DELETE FROM "ai_exchange" AS x
        USING "ai_run" AS r
        LEFT JOIN "encounter" AS e ON e."id" = r."encounter_id"
        WHERE r."id" = x."ai_run_id" AND ${onSite(siteId)}
        RETURNING r."encounter_id" AS "encounterId"`;
      const touched = [
        ...new Set(
          [...segments, ...exchanges]
            .map((row) => row.encounterId)
            .filter((id): id is string => id !== null),
        ),
      ];
      const erasure = await tx.transcriptErasure.create({
        data: {
          siteId,
          erasedBy: trail.userId,
          erasedAt: at,
          encounters: touched.length,
          segments: segments.length,
          exchanges: exchanges.length,
        },
        select: {
          id: true,
          erasedAt: true,
          encounters: true,
          segments: true,
          exchanges: true,
        },
      });
      if (touched.length > 0) {
        await tx.transcriptErasureEncounter.createMany({
          data: touched.map((encounterId) => ({
            erasureId: erasure.id,
            encounterId,
          })),
        });
      }
      await tx.accessAudit.create({
        data: {
          occurredAt: at,
          userId: trail.userId,
          resourceType: TRANSCRIPT_ERASURE_RESOURCE_TYPE,
          resourceId: erasure.id,
          action: 'DELETE',
          ip: trail.ip,
          userAgent: trail.userAgent?.slice(0, 512),
        },
      });
      return erasure;
    });
  }

  async erasedAt(encounterId: string): Promise<Date | null> {
    const last = await this.prisma.transcriptErasureEncounter.findFirst({
      where: { encounterId },
      orderBy: { erasure: { erasedAt: 'desc' } },
      select: { erasure: { select: { erasedAt: true } } },
    });
    return last?.erasure.erasedAt ?? null;
  }
}

/** `e` is the attention; with no site asked, every row (AS-521). */
function onSite(siteId: string | null): Prisma.Sql {
  return siteId === null
    ? Prisma.sql`TRUE`
    : Prisma.sql`e."site_id" = ${siteId}::uuid`;
}

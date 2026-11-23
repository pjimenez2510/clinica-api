import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  ErasureTrail,
  StoredTranscripts,
  TranscriptErasure,
  TranscriptErasureStore,
} from '../application/transcript-erasure.port';

/** AU-062, AU-065. How long erasing the transcripts of every site may take. */
export const TRANSCRIPT_ERASURE_LIMIT_MS = 60_000;

/** How long the erasure may wait for a connection before it starts. */
export const TRANSCRIPT_ERASURE_MAX_WAIT_MS = 10_000;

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
      {
        encounters: number;
        segments: number;
        exchanges: number;
        words: number;
        inProgress: number;
      }[]
    >`
      WITH kept AS (
        SELECT s."encounter_id", 1 AS seg, 0 AS ex, 0 AS wd, ${inProgress()} AS open
        FROM "transcript_segment" AS s
        JOIN "encounter" AS e ON e."id" = s."encounter_id"
        WHERE ${onSite(siteId)}
        UNION ALL
        -- AS-598. The words of the final pass are erased too (AS-588).
        SELECT w."encounter_id", 0, 0, 1, ${inProgress()}
        FROM "transcript_word" AS w
        JOIN "encounter" AS e ON e."id" = w."encounter_id"
        WHERE ${onSite(siteId)}
        UNION ALL
        SELECT r."encounter_id", 0, 1, 0, ${inProgress()}
        FROM "ai_exchange" AS x
        JOIN "ai_run" AS r ON r."id" = x."ai_run_id"
        LEFT JOIN "encounter" AS e ON e."id" = r."encounter_id"
        WHERE ${onSite(siteId)}
      )
      SELECT
        (count(DISTINCT "encounter_id") FILTER (WHERE NOT open))::int AS encounters,
        (COALESCE(sum(seg) FILTER (WHERE NOT open), 0))::int AS segments,
        (COALESCE(sum(ex) FILTER (WHERE NOT open), 0))::int AS exchanges,
        (COALESCE(sum(wd) FILTER (WHERE NOT open), 0))::int AS words,
        (count(DISTINCT "encounter_id") FILTER (WHERE open))::int AS "inProgress"
      FROM kept`;
    const last = await this.prisma.transcriptErasure.findFirst({
      // An erasure of every site erased this one too; «every site» is only
      // what erased every site, never the last one of a single site.
      where:
        siteId === null
          ? { siteId: null }
          : { OR: [{ siteId }, { siteId: null }] },
      orderBy: { erasedAt: 'desc' },
      select: { erasedAt: true },
    });
    return {
      encounters: counts?.encounters ?? 0,
      segments: counts?.segments ?? 0,
      exchanges: counts?.exchanges ?? 0,
      words: counts?.words ?? 0,
      inProgress: counts?.inProgress ?? 0,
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
    return this.prisma.$transaction(
      async (tx) => {
        // AU-062, ADR-016. Every site at once may be one long statement: this
        // transaction asks for its own budget instead of raising everyone's.
        await tx.$executeRawUnsafe(
          `SET LOCAL statement_timeout = ${TRANSCRIPT_ERASURE_LIMIT_MS}`,
        );
        type Deleted = { encounterId: string | null };
        const segments = await tx.$queryRaw<Deleted[]>`
        DELETE FROM "transcript_segment" AS s
        USING "encounter" AS e
        WHERE e."id" = s."encounter_id" AND ${onSite(siteId)}
          AND NOT ${inProgress()}
        RETURNING s."encounter_id" AS "encounterId"`;
        const exchanges = await tx.$queryRaw<Deleted[]>`
        DELETE FROM "ai_exchange" AS x
        USING "ai_run" AS r
        LEFT JOIN "encounter" AS e ON e."id" = r."encounter_id"
        WHERE r."id" = x."ai_run_id" AND ${onSite(siteId)}
          AND NOT ${inProgress()}
        RETURNING r."encounter_id" AS "encounterId"`;
        // AS-588. The words of the final pass go with the lines; they are
        // not lines, so they are not counted as such.
        const words = await tx.$queryRaw<Deleted[]>`
        DELETE FROM "transcript_word" AS w
        USING "encounter" AS e
        WHERE e."id" = w."encounter_id" AND ${onSite(siteId)}
          AND NOT ${inProgress()}
        RETURNING w."encounter_id" AS "encounterId"`;
        const deleted = [...segments, ...exchanges, ...words];
        const touched = [
          ...new Set(
            deleted
              .map((row) => row.encounterId)
              .filter((id): id is string => id !== null),
          ),
        ];
        // Nothing was there: nothing to record either.
        if (deleted.length === 0) {
          return { id: null, erasedAt: at, encounters: 0, segments: 0, exchanges: 0 }; // prettier-ignore
        }
        const erasure = await tx.transcriptErasure.create({
          data: {
            siteId,
            erasedBy: trail.userId,
            erasedAt: at,
            encounters: touched.length,
            segments: segments.length,
            exchanges: exchanges.length,
          },
          select: { id: true },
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
        return {
          id: erasure.id,
          erasedAt: at,
          encounters: touched.length,
          segments: segments.length,
          exchanges: exchanges.length,
        };
        // Every site at once may be a long statement; the default 5 s would
        // roll the whole erasure back (security review).
      },
      {
        timeout: TRANSCRIPT_ERASURE_LIMIT_MS,
        maxWait: TRANSCRIPT_ERASURE_MAX_WAIT_MS,
        // One snapshot for both deletions: an attention discharged between
        // them would lose its exchanges and keep its phrases (second review).
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      },
    );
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

/**
 * `e` is the attention, aliased so in both deletions and in the count; with
 * no site asked, every row (AS-521).
 */
function onSite(siteId: string | null): Prisma.Sql {
  return siteId === null
    ? Prisma.sql`TRUE`
    : Prisma.sql`e."site_id" = ${siteId}::uuid`;
}

/**
 * AS-530 (clinical review G1). An attention that still admits content
 * (`OPEN`, `ON_HOLD`: `acceptsNewContent`) keeps what was heard: its pending
 * proposals, its questions and its next draft read it. The purge of AS-057
 * takes it later. An attempt without an attention is never in progress.
 */
function inProgress(): Prisma.Sql {
  return Prisma.sql`(e."id" IS NOT NULL AND e."status"::text IN ('OPEN', 'ON_HOLD'))`;
}

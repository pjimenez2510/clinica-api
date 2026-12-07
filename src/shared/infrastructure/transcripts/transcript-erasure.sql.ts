import { Prisma } from '@prisma/client';

/*
 * What the erasure of the transcripts (AS-520 to AS-530) asks of an
 * attention, shared by the store of `listening` (the words, the count) and
 * the adapter of `ai-gateway` (the exchanges), so the two deletions of one
 * erasure cannot disagree on which attentions they take.
 */

/**
 * `e` is the attention, aliased so in both deletions and in the count; with
 * no site asked, every row (AS-521).
 */
export function onSite(siteId: string | null): Prisma.Sql {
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
export function inProgress(): Prisma.Sql {
  return Prisma.sql`(e."id" IS NOT NULL AND e."status"::text IN ('OPEN', 'ON_HOLD'))`;
}

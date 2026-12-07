import { Injectable } from '@nestjs/common';
import type { EncounterStatus, Prisma } from '@prisma/client';

import { acceptsNewContent } from '../../../shared/clinical/coding-context.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  AudioChunkRef,
  ChunkSelection,
  HeldAudio,
  ListeningAudioStore,
  PendingChunk,
} from '../application/listening-audio.port';
import type { ListeningScope } from '../../../shared/listening/transcript';
import type { AudioErasureReason } from '../domain/listening-audio';

const REF = {
  id: true,
  encounterId: true,
  scope: true,
  startMs: true,
  endMs: true,
} as const;

/**
 * AS-575 to AS-580. The index of the temporary audio (`listening_audio_chunk`)
 * and its trail (`listening_audio_event`). Never the audio (AS-053).
 */
@Injectable()
export class PrismaListeningAudioStore implements ListeningAudioStore {
  constructor(private readonly prisma: PrismaService) {}

  async record(
    chunk: Omit<AudioChunkRef, 'id'>,
    at: Date,
  ): Promise<AudioChunkRef> {
    const row = await this.prisma.listeningAudioChunk.create({
      data: { ...chunk, storedAt: at },
      select: REF,
    });
    return asRef(row);
  }

  async stored(
    chunk: AudioChunkRef,
    actorId: string | null,
    at: Date,
  ): Promise<void> {
    await this.prisma.listeningAudioEvent.create({
      data: {
        encounterId: chunk.encounterId,
        scope: chunk.scope,
        action: 'STORED',
        audioMs: chunk.endMs - chunk.startMs,
        actorId,
        occurredAt: at,
      },
    });
  }

  async between(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<AudioChunkRef[]> {
    const rows = await this.prisma.listeningAudioChunk.findMany({
      where: {
        encounterId,
        scope,
        eraseReason: null,
        startMs: { lt: toMs },
        endMs: { gt: fromMs },
      },
      orderBy: { startMs: 'asc' },
      select: REF,
    });
    return rows.map(asRef);
  }

  async keptUpTo(
    encounterId: string,
    scope: ListeningScope,
    fromMs: number,
    toMs: number,
  ): Promise<number | null> {
    const { _max } = await this.prisma.listeningAudioChunk.aggregate({
      where: {
        encounterId,
        scope,
        startMs: { lt: toMs },
        endMs: { gt: fromMs },
      },
      _max: { endMs: true },
    });
    return _max.endMs;
  }

  async mark(
    selection: ChunkSelection,
    reason: AudioErasureReason,
    at: Date,
    requestedBy: string | null,
  ): Promise<void> {
    await this.prisma.listeningAudioChunk.updateMany({
      where: { ...whereOf(selection), eraseReason: null },
      data: {
        eraseReason: reason,
        eraseRequestedAt: at,
        eraseRequestedBy: requestedBy,
      },
    });
  }

  async pending(of?: {
    encounterId: string;
    scope: ListeningScope;
  }): Promise<PendingChunk[]> {
    const rows = await this.prisma.listeningAudioChunk.findMany({
      where: { ...of, eraseReason: { not: null } },
      orderBy: [{ encounterId: 'asc' }, { startMs: 'asc' }],
      select: { ...REF, eraseReason: true, eraseRequestedBy: true },
    });
    return rows.map(({ eraseReason, eraseRequestedBy, ...row }) => ({
      ...asRef(row),
      reason: eraseReason as AudioErasureReason,
      requestedBy: eraseRequestedBy,
    }));
  }

  /** One row per attention, distinct in the database (review 7). */
  async held(): Promise<HeldAudio[]> {
    const rows = await this.prisma.$queryRaw<
      {
        encounterId: string;
        patientId: string;
        siteId: string;
        status: EncounterStatus;
      }[]
    >`
      SELECT e."id"::text AS "encounterId", e."patient_id"::text AS "patientId",
             e."site_id"::text AS "siteId", e."status"
      FROM "encounter" AS e
      WHERE e."id" IN (SELECT DISTINCT "encounter_id" FROM "listening_audio_chunk")`;
    return rows.map(({ status, ...row }) => ({
      ...row,
      admitsContent: acceptsNewContent(status),
    }));
  }

  count(): Promise<number> {
    return this.prisma.listeningAudioChunk.count();
  }

  /** One `ERASED` per chunk the deletion did find: nothing is recorded twice. */
  async erased(chunks: readonly PendingChunk[], at: Date): Promise<void> {
    if (chunks.length === 0) return;
    await this.prisma.$transaction(async (tx) => {
      const ids = chunks.map((chunk) => chunk.id);
      const deleted = await tx.$queryRaw<{ id: string }[]>`
        DELETE FROM "listening_audio_chunk"
        WHERE "id" = ANY(${ids}::uuid[])
        RETURNING "id"::text AS "id"`;
      const gone = new Set(deleted.map((row) => row.id));
      const trail = chunks.filter((chunk) => gone.has(chunk.id));
      if (trail.length === 0) return;
      await tx.listeningAudioEvent.createMany({
        data: trail.map((chunk) => ({
          encounterId: chunk.encounterId,
          scope: chunk.scope,
          action: 'ERASED',
          reason: chunk.reason,
          audioMs: chunk.endMs - chunk.startMs,
          actorId: chunk.requestedBy,
          occurredAt: at,
        })),
      });
    });
  }
}

function whereOf(
  selection: ChunkSelection,
): Prisma.ListeningAudioChunkWhereInput {
  if ('chunkId' in selection) return { id: selection.chunkId };
  if ('encounterIds' in selection) {
    return { encounterId: { in: [...selection.encounterIds] } };
  }
  if ('storedBefore' in selection) {
    return { storedAt: { lt: selection.storedBefore } };
  }
  if ('upToMs' in selection) {
    const { upToMs, ...listening } = selection;
    return { ...listening, endMs: { lte: upToMs } };
  }
  return selection;
}

function asRef(row: {
  id: string;
  encounterId: string;
  scope: string;
  startMs: number;
  endMs: number;
}): AudioChunkRef {
  return { ...row, scope: row.scope as ListeningScope };
}

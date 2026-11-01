import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { acceptsNewContent } from '../../../shared/clinical/coding-context.port';
import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  AudioChunkRef,
  ChunkSelection,
  HeldAudio,
  ListeningAudioStore,
  PendingChunk,
} from '../application/listening-audio.port';
import type { ListeningScope } from '../domain/listening';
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

  record(
    chunk: Omit<AudioChunkRef, 'id'>,
    actorId: string | null,
    at: Date,
  ): Promise<AudioChunkRef> {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.listeningAudioChunk.create({
        data: { ...chunk, storedAt: at },
        select: REF,
      });
      await tx.listeningAudioEvent.create({
        data: {
          encounterId: chunk.encounterId,
          scope: chunk.scope,
          action: 'STORED',
          audioMs: chunk.endMs - chunk.startMs,
          actorId,
          occurredAt: at,
        },
      });
      return asRef(row);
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

  async mark(
    selection: ChunkSelection,
    reason: AudioErasureReason,
    at: Date,
  ): Promise<void> {
    await this.prisma.listeningAudioChunk.updateMany({
      where: { ...whereOf(selection), eraseReason: null },
      data: { eraseReason: reason, eraseRequestedAt: at },
    });
  }

  async pending(of?: {
    encounterId: string;
    scope: ListeningScope;
  }): Promise<PendingChunk[]> {
    const rows = await this.prisma.listeningAudioChunk.findMany({
      where: { ...of, eraseReason: { not: null } },
      orderBy: [{ encounterId: 'asc' }, { startMs: 'asc' }],
      select: { ...REF, eraseReason: true },
    });
    return rows.map(({ eraseReason, ...row }) => ({
      ...asRef(row),
      reason: eraseReason as AudioErasureReason,
    }));
  }

  async held(): Promise<HeldAudio[]> {
    const rows = await this.prisma.listeningAudioChunk.findMany({
      distinct: ['encounterId'],
      select: {
        encounterId: true,
        encounter: { select: { patientId: true, siteId: true, status: true } },
      },
    });
    return rows.map(({ encounterId, encounter }) => ({
      encounterId,
      patientId: encounter.patientId,
      siteId: encounter.siteId,
      admitsContent: acceptsNewContent(encounter.status),
    }));
  }

  /** One `ERASED` per chunk the deletion did find: nothing is recorded twice. */
  async erased(
    chunks: readonly PendingChunk[],
    actorId: string | null,
    at: Date,
  ): Promise<void> {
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
          actorId,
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
  if ('storedBefore' in selection) {
    return { storedAt: { lt: selection.storedBefore } };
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

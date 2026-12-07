import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaListeningStore } from '../../src/modules/listening/infrastructure/prisma-listening.store';
import { PrismaTranscriptErasureStore } from '../../src/modules/listening/infrastructure/prisma-transcript-erasure.store';
import { PrismaTranscriptExchangeErasure } from '../../src/modules/ai-gateway/infrastructure/prisma-transcript-exchange-erasure';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * AS-588 against PostgreSQL: the words of the final pass go by the same
 * rules as the lines — the purge (AS-057) and «Borrar ahora» (AS-520,
 * AS-530) — and what those rules keep, they keep (the positive controls).
 */
const db = useDatabase();
const DAY = 86_400_000;
const HOUR = 3_600_000;

async function anAttention(prisma: PrismaClient, siteId: string) {
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  return { encounter, practitionerId: practitioner.id };
}

async function sign(
  prisma: PrismaClient,
  encounterId: string,
  practitionerId: string,
  signedAt: Date,
) {
  const noteId = randomUUID();
  await prisma.clinicalNote.create({ data: { id: noteId, chainId: noteId, encounterId, formCode: '002', formVersion: '1', content: {}, authorId: practitionerId, status: 'SIGNED', signedById: practitionerId, contentHash: 'a'.repeat(64), signedAt } }); // prettier-ignore
}

async function discharge(prisma: PrismaClient, encounterId: string) {
  const encounter = await prisma.encounter.findUniqueOrThrow({
    where: { id: encounterId },
  });
  await prisma.encounter.update({
    where: { id: encounterId },
    data: {
      status: 'DISCHARGED',
      endedAt: new Date(encounter.startedAt.getTime() + HOUR),
      dischargeCondition: 'ALIVE',
    },
  });
}

const word = (encounterId: string, seq: number, createdAt: Date) => ({
  encounterId,
  scope: seq % 2 === 0 ? 'CONSULTATION' : 'PREPARATION',
  seq,
  startMs: seq * 1_000,
  endMs: seq * 1_000 + 400,
  text: 'garganta',
  createdAt,
});

describe('the words of the final pass, purged and erased like the lines (AS-588)', () => {
  it('AS-588 AS-057: purged 45 days after the first signature and 90 after each word, in both scopes; what is younger stays', async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const now = new Date();
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const signedLong = await anAttention(prisma, site.id);
    const signedRecently = await anAttention(prisma, site.id);
    const neverSigned = await anAttention(prisma, site.id);
    await sign(prisma, signedLong.encounter.id, signedLong.practitionerId, ago(46)); // prettier-ignore
    await sign(prisma, signedRecently.encounter.id, signedRecently.practitionerId, ago(44)); // prettier-ignore
    await prisma.transcriptWord.createMany({
      data: [
        word(signedLong.encounter.id, 0, ago(50)),
        word(signedLong.encounter.id, 1, ago(50)),
        word(signedRecently.encounter.id, 0, ago(50)),
        word(neverSigned.encounter.id, 0, ago(91)),
        word(neverSigned.encounter.id, 2, ago(89)),
      ],
    });

    const purged = await new PrismaListeningStore(
      prisma as PrismaService,
      'CONSULTATION',
    ).purge(now);

    expect(purged).toBe(3);
    const left = await prisma.transcriptWord.findMany({
      where: {
        encounterId: {
          in: [signedLong, signedRecently, neverSigned].map((a) => a.encounter.id), // prettier-ignore
        },
      },
      select: { encounterId: true, seq: true },
    });
    expect(left).toEqual(
      expect.arrayContaining([
        { encounterId: signedRecently.encounter.id, seq: 0 },
        { encounterId: neverSigned.encounter.id, seq: 2 },
      ]),
    );
    expect(left).toHaveLength(2);
  });

  it('AS-588 AS-520 AS-530 AS-598: «Borrar ahora» counts and takes the words of the closed attentions of the site, and not of one in progress nor of another site', async () => {
    const prisma = db();
    const north = await createSite(prisma, 'Sede Norte');
    const south = await createSite(prisma, 'Sede Sur');
    const admin = await createUser(prisma);
    const closed = await anAttention(prisma, north.id);
    const open = await anAttention(prisma, north.id);
    const elsewhere = await anAttention(prisma, south.id);
    await discharge(prisma, closed.encounter.id);
    await discharge(prisma, elsewhere.encounter.id);
    const at = new Date();
    await prisma.transcriptWord.createMany({
      data: [closed, open, elsewhere].flatMap((a) => [
        word(a.encounter.id, 0, at),
        word(a.encounter.id, 1, at),
      ]),
    });

    // AS-598. The preview counts them, and the attention with only words.
    expect(
      await new PrismaTranscriptErasureStore(prisma as PrismaService, new PrismaTranscriptExchangeErasure()).stored(north.id), // prettier-ignore
    ).toMatchObject({ encounters: 1, words: 2, inProgress: 1 });

    const erasure = await new PrismaTranscriptErasureStore(
      prisma as PrismaService,
      new PrismaTranscriptExchangeErasure(),
    ).erase(north.id, at, { userId: admin.id });

    const count = (a: { encounter: { id: string } }) =>
      prisma.transcriptWord.count({ where: { encounterId: a.encounter.id } });
    expect(await count(closed)).toBe(0);
    expect(await count(open)).toBe(2);
    expect(await count(elsewhere)).toBe(2);
    // AS-644. The attention is among those touched, and its words are what is counted.
    expect(erasure).toMatchObject({ encounters: 1, words: 2 });
    expect(
      await prisma.transcriptErasureEncounter.findMany({
        where: { erasureId: erasure.id! },
        select: { encounterId: true },
      }),
    ).toEqual([{ encounterId: closed.encounter.id }]);
  });

  it("AS-588 AS-461: «Cancelar» forgets the run's words from where it began, of its scope only, even when the final pass did not end", async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const { encounter } = await anAttention(prisma, site.id);
    const at = new Date();
    // seq 0,2,4 are CONSULTATION at 0, 2 and 4 s; 1,3 are PREPARATION.
    await prisma.transcriptWord.createMany({
      data: [0, 1, 2, 3, 4].map((seq) => word(encounter.id, seq, at)),
    });

    const forgotten = await new PrismaListeningStore(
      prisma as PrismaService,
      'CONSULTATION',
    ).forget(encounter.id, 2_000);

    // AS-644. What it forgot is counted in words: those at 2 and 4 s.
    expect(forgotten).toBe(2);
    const left = await prisma.transcriptWord.findMany({
      where: { encounterId: encounter.id },
      orderBy: { seq: 'asc' },
      select: { seq: true },
    });
    expect(left.map((w) => w.seq)).toEqual([0, 1, 3]);
  });
});

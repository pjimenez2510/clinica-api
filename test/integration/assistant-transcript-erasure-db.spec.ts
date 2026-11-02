import { randomBytes, randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { GEMINI_MODELS } from '../../src/modules/assistant/infrastructure/model-routing';
import { PrismaTranscriptErasureStore } from '../../src/modules/assistant/infrastructure/prisma-transcript-erasure.store';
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
 * E33 (AS-520, AS-521, AS-523 to AS-525, AS-530) against PostgreSQL:
 * «Borrar ahora las transcripciones» of a site takes the phrases and the
 * exchanges of its closed attentions and nothing else, and leaves a trail the
 * base will not let anybody rewrite. Every deletion is checked against what
 * must stay: the other site, an attention still in progress, the note, the
 * proposals, the runs and the measures (the positive controls).
 */
const db = useDatabase();

const store = (prisma: PrismaClient) =>
  new PrismaTranscriptErasureStore(prisma as unknown as PrismaService);

/**
 * An attention at `siteId` with a signed note, a run, its exchange, a
 * proposal, a measure of the evaluation and two phrases; discharged unless
 * `open`.
 */
async function aHeardAttention(
  prisma: PrismaClient,
  siteId: string,
  evaluationId: string,
  open = false,
) {
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const noteId = randomUUID();
  await prisma.clinicalNote.create({
    data: {
      id: noteId,
      chainId: noteId,
      encounterId: encounter.id,
      formCode: '002',
      formVersion: '1',
      content: { motivoConsulta: 'Dolor de garganta' },
      authorId: practitioner.id,
      status: 'SIGNED',
      signedAt: new Date(),
      signedById: practitioner.id,
      contentHash: 'a'.repeat(64),
    },
  });
  const run = await aRun(prisma, encounter.id);
  await prisma.aiExchange.create({
    data: {
      aiRunId: run.id,
      system: 'Redacte la nota.',
      prompt: 'Me duele la garganta desde hace tres días.',
      raw: '{"motivoConsulta":"Dolor de garganta"}',
    },
  });
  await prisma.aiSuggestion.create({
    data: {
      encounterId: encounter.id,
      aiRunId: run.id,
      kind: 'note-section',
      proposal: { section: 'motivoConsulta', text: 'Dolor de garganta' },
      sources: [{ kind: 'transcript', fromMs: 0, toMs: 4_000 }],
      proposedAt: new Date(),
    },
  });
  await prisma.taskTiming.create({
    data: {
      evaluationId,
      encounterId: encounter.id,
      siteId,
      task: 'note',
      actorUserId: practitioner.userId,
      arm: 'ASSISTED',
      assistantAvailable: true,
      assistantUsed: true,
      activeMs: 60_000,
      elapsedMs: 90_000,
      closedAt: new Date(),
    },
  });
  await prisma.transcriptSegment.createMany({
    data: [
      {
        encounterId: encounter.id,
        scope: 'CONSULTATION',
        startMs: 0,
        endMs: 4_000,
        text: 'Me duele la garganta desde hace tres días.',
        createdAt: new Date(),
      },
      {
        encounterId: encounter.id,
        scope: 'PREPARATION',
        startMs: 0,
        endMs: 3_000,
        text: 'Presión ciento veinte sobre ochenta.',
        createdAt: new Date(),
      },
    ],
  });
  if (!open) {
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'DISCHARGED',
        endedAt: new Date(encounter.startedAt.getTime() + 3_600_000),
        dischargeCondition: 'ALIVE',
      },
    });
  }
  return { encounterId: encounter.id, runId: run.id };
}

function aRun(prisma: PrismaClient, encounterId: string | null) {
  return prisma.aiRun.create({
    data: {
      requestId: randomUUID(),
      attempt: 1,
      provider: 'gemini',
      model: GEMINI_MODELS.quality,
      tier: 'quality',
      purpose: 'draft',
      promptVersion: 'v1',
      outcome: 'ok',
      worstCaseUsd: 0.01,
      priceValidFrom: new Date(),
      latencyMs: 30,
      startedAt: new Date(),
      encounterId,
    },
  });
}

/** What must survive an erasure, for one attention: rows AND their content. */
async function whatStays(prisma: PrismaClient, encounterId: string) {
  return {
    notes: await prisma.clinicalNote.findMany({
      where: { encounterId },
      select: { id: true, content: true, status: true, contentHash: true },
    }),
    runs: await prisma.aiRun.findMany({
      where: { encounterId },
      select: { id: true, outcome: true, costUsd: true, latencyMs: true },
    }),
    suggestions: await prisma.aiSuggestion.findMany({
      where: { encounterId },
      select: { id: true, proposal: true, sources: true, status: true },
    }),
    measures: await prisma.taskTiming.findMany({
      where: { encounterId },
      select: { id: true, activeMs: true, elapsedMs: true, arm: true },
    }),
    encounter: await prisma.encounter.findUniqueOrThrow({
      where: { id: encounterId },
      select: { status: true, endedAt: true },
    }),
  };
}

async function textOf(prisma: PrismaClient, encounterId: string) {
  return {
    segments: await prisma.transcriptSegment.count({ where: { encounterId } }),
    exchanges: await prisma.aiExchange.count({
      where: { aiRun: { encounterId } },
    }),
  };
}

async function twoSites(prisma: PrismaClient) {
  const north = await createSite(prisma, 'Sede Norte');
  const south = await createSite(prisma, 'Sede Sur');
  const admin = await createUser(prisma);
  const evaluation = await prisma.taskTimingEvaluation.create({
    data: {
      openedAt: new Date(),
      openedBy: admin.id,
      pseudonymKey: randomBytes(32),
    },
  });
  return {
    north: {
      siteId: north.id,
      ...(await aHeardAttention(prisma, north.id, evaluation.id)),
    },
    south: {
      siteId: south.id,
      ...(await aHeardAttention(prisma, south.id, evaluation.id)),
    },
    adminId: admin.id,
    evaluationId: evaluation.id,
  };
}

describe('transcript_erasure (AS-520, AS-521, AS-523 a AS-525, AS-530)', () => {
  it('AS-520 AS-523 erases the phrases of both listenings and the exchanges of one site only, and keeps the note, the runs, the proposals and the measures as they were', async () => {
    const prisma = db();
    const { north, south, adminId } = await twoSites(prisma);
    const stayed = await whatStays(prisma, north.encounterId);
    const at = new Date();

    const erasure = await store(prisma).erase(north.siteId, at, {
      userId: adminId,
      ip: '127.0.0.1',
      userAgent: 'vitest',
    });

    expect(erasure).toMatchObject({
      encounters: 1,
      segments: 2,
      exchanges: 1,
      erasedAt: at,
    });
    expect(await textOf(prisma, north.encounterId)).toEqual({
      segments: 0,
      exchanges: 0,
    });
    // Positive control: the other site keeps every phrase and exchange.
    expect(await textOf(prisma, south.encounterId)).toEqual({
      segments: 2,
      exchanges: 1,
    });
    expect(await whatStays(prisma, north.encounterId)).toEqual(stayed);
    expect(stayed.notes).toHaveLength(1);
    expect(stayed.runs).toHaveLength(1);
    expect(stayed.suggestions).toHaveLength(1);
    expect(stayed.measures).toHaveLength(1);
  });

  it('AS-530 leaves the text of the attentions still in progress (open and on hold) at the same site, and counts them apart, for one site and for every site', async () => {
    const prisma = db();
    const { north, adminId, evaluationId } = await twoSites(prisma);
    const open = await aHeardAttention(prisma, north.siteId, evaluationId, true); // prettier-ignore
    // Out to the laboratory: still the attention of G1 (second review, I-2).
    const held = await aHeardAttention(prisma, north.siteId, evaluationId, true); // prettier-ignore
    await prisma.encounter.update({
      where: { id: held.encounterId },
      data: {
        status: 'ON_HOLD',
        holdReason: 'Va al laboratorio',
        heldById: adminId,
        heldAt: new Date(),
      },
    });

    expect(await store(prisma).stored(north.siteId)).toMatchObject({
      encounters: 1,
      segments: 2,
      exchanges: 1,
      inProgress: 2,
    });

    const erasure = await store(prisma).erase(north.siteId, new Date(), {
      userId: adminId,
    });

    expect(erasure).toMatchObject({ encounters: 1, segments: 2, exchanges: 1 });
    // Positive control: the discharged one, at the same site, was erased.
    expect(await textOf(prisma, north.encounterId)).toEqual({
      segments: 0,
      exchanges: 0,
    });
    for (const kept of [open, held]) {
      expect(await textOf(prisma, kept.encounterId)).toEqual({
        segments: 2,
        exchanges: 1,
      });
    }
    expect(await store(prisma).stored(north.siteId)).toMatchObject({
      encounters: 0,
      segments: 0,
      inProgress: 2,
    });

    // Every site (AS-521) keeps them too.
    await store(prisma).erase(null, new Date(), { userId: adminId });
    for (const kept of [open, held]) {
      expect(await textOf(prisma, kept.encounterId)).toEqual({
        segments: 2,
        exchanges: 1,
      });
    }
  });

  it('AS-523 records who, when and how much, the attentions touched and an access_audit DELETE, without any text', async () => {
    const prisma = db();
    const { north, adminId } = await twoSites(prisma);
    const at = new Date();

    const erasure = await store(prisma).erase(north.siteId, at, {
      userId: adminId,
    });

    const row = await prisma.transcriptErasure.findUniqueOrThrow({
      where: { id: erasure.id! },
      include: { touched: true },
    });
    expect(row).toMatchObject({
      siteId: north.siteId,
      erasedBy: adminId,
      erasedAt: at,
      encounters: 1,
      segments: 2,
      exchanges: 1,
    });
    expect(row.touched.map((t) => t.encounterId)).toEqual([north.encounterId]);
    expect(JSON.stringify(row)).not.toMatch(/garganta|Presión/);
    const audit = await prisma.accessAudit.findFirstOrThrow({
      where: { resourceType: 'transcript_erasure', resourceId: erasure.id! },
    });
    expect(audit).toMatchObject({ userId: adminId, action: 'DELETE' });
  });

  it('AS-523 an erasure whose trail cannot be written does not happen', async () => {
    const prisma = db();
    const { north } = await twoSites(prisma);

    // An account that does not exist: the trail's foreign key refuses it.
    await expect(
      store(prisma).erase(north.siteId, new Date(), { userId: randomUUID() }),
    ).rejects.toThrow();

    expect(await textOf(prisma, north.encounterId)).toEqual({
      segments: 2,
      exchanges: 1,
    });
    expect(await prisma.transcriptErasure.count()).toBe(0);
  });

  it('AS-520 with nothing to erase, nothing is recorded', async () => {
    const prisma = db();
    const { north, adminId } = await twoSites(prisma);
    await store(prisma).erase(north.siteId, new Date(), { userId: adminId });
    // Positive control: the first erasure was recorded.
    expect(await prisma.transcriptErasure.count()).toBe(1);

    const again = await store(prisma).erase(north.siteId, new Date(), {
      userId: adminId,
    });

    expect(again).toMatchObject({ id: null, encounters: 0, segments: 0 });
    expect(await prisma.transcriptErasure.count()).toBe(1);
    expect(await prisma.accessAudit.count({ where: { resourceType: 'transcript_erasure' } })).toBe(1); // prettier-ignore
  });

  it('AS-521 with every site erases them all, and the exchanges of runs without an attention too', async () => {
    const prisma = db();
    const { north, south, adminId } = await twoSites(prisma);
    const loose = await aRun(prisma, null);
    await prisma.aiExchange.create({
      data: { aiRunId: loose.id, system: 's', prompt: 'p', raw: null },
    });

    // Positive control: one site leaves the loose exchange where it was.
    await store(prisma).erase(north.siteId, new Date(), { userId: adminId });
    expect(await prisma.aiExchange.count({ where: { aiRunId: loose.id } })).toBe(1); // prettier-ignore

    const erasure = await store(prisma).erase(null, new Date(), {
      userId: adminId,
    });

    expect(erasure).toMatchObject({
      encounters: 1,
      segments: 2,
      exchanges: 2,
    });
    expect(await textOf(prisma, south.encounterId)).toEqual({
      segments: 0,
      exchanges: 0,
    });
    expect(await prisma.aiExchange.count()).toBe(0);
    expect(await prisma.aiRun.count()).toBe(3);
    expect(
      (await prisma.transcriptErasure.findUniqueOrThrow({ where: { id: erasure.id! } })).siteId, // prettier-ignore
    ).toBeNull();
  });

  it('AS-524 counts what a site keeps, in numbers, and the last erasure that reached it; every site, only the last of every site', async () => {
    const prisma = db();
    const { north, south, adminId } = await twoSites(prisma);

    expect(await store(prisma).stored(north.siteId)).toEqual({
      encounters: 1,
      segments: 2,
      exchanges: 1,
      words: 0,
      inProgress: 0,
      lastErasedAt: null,
    });
    expect(await store(prisma).stored(null)).toMatchObject({
      encounters: 2,
      segments: 4,
      exchanges: 2,
    });

    const at = new Date();
    await store(prisma).erase(north.siteId, at, { userId: adminId });

    expect(await store(prisma).stored(north.siteId)).toEqual({
      encounters: 0,
      segments: 0,
      exchanges: 0,
      words: 0,
      inProgress: 0,
      lastErasedAt: at,
    });
    // The other site was not erased: nothing reached it.
    expect(await store(prisma).stored(south.siteId)).toMatchObject({
      segments: 2,
      lastErasedAt: null,
    });
    // One site erased is not «every site erased».
    expect(await store(prisma).stored(null)).toMatchObject({
      lastErasedAt: null,
    });
    const everywhere = new Date(at.getTime() + 1_000);
    await store(prisma).erase(null, everywhere, { userId: adminId });
    expect(await store(prisma).stored(null)).toMatchObject({
      lastErasedAt: everywhere,
    });
    expect(await store(prisma).stored(south.siteId)).toMatchObject({
      lastErasedAt: everywhere,
    });
  });

  it('AS-525 says when the attention was erased, and a phrase heard afterwards is kept', async () => {
    const prisma = db();
    const { north, south, adminId } = await twoSites(prisma);
    const at = new Date();

    await store(prisma).erase(north.siteId, at, { userId: adminId });

    expect(await store(prisma).erasedAt(north.encounterId)).toEqual(at);
    expect(await store(prisma).erasedAt(south.encounterId)).toBeNull();
    await prisma.transcriptSegment.create({
      data: {
        encounterId: north.encounterId,
        startMs: 10_000,
        endMs: 12_000,
        text: 'Ahora le reviso la garganta.',
        createdAt: new Date(),
      },
    });
    expect(await textOf(prisma, north.encounterId)).toMatchObject({
      segments: 1,
    });
  });

  it('AS-523 the base refuses to rewrite, delete or truncate the trail of an erasure', async () => {
    const prisma = db();
    const { north, adminId } = await twoSites(prisma);
    const erasure = await store(prisma).erase(north.siteId, new Date(), {
      userId: adminId,
    });
    // Positive control: the rows are there, and readable.
    expect(await prisma.transcriptErasureEncounter.count()).toBe(1);

    await expect(
      prisma.transcriptErasure.update({
        where: { id: erasure.id! },
        data: { segments: 0 },
      }),
    ).rejects.toThrow(/transcript_erasure_is_kept/);
    await expect(
      prisma.transcriptErasure.delete({ where: { id: erasure.id! } }),
    ).rejects.toThrow(/transcript_erasure_is_kept/);
    await expect(
      prisma.$executeRaw`TRUNCATE "transcript_erasure" CASCADE`,
    ).rejects.toThrow(/transcript_erasure_is_kept/);
    await expect(
      prisma.$executeRaw`UPDATE "transcript_erasure_encounter" SET "encounter_id" = "encounter_id"`,
    ).rejects.toThrow(/transcript_erasure_is_kept/);
    await expect(
      prisma.transcriptErasureEncounter.deleteMany({}),
    ).rejects.toThrow(/transcript_erasure_is_kept/);
    await expect(
      prisma.$executeRaw`TRUNCATE "transcript_erasure_encounter"`,
    ).rejects.toThrow(/transcript_erasure_is_kept/);
    expect(await prisma.transcriptErasure.count()).toBe(1);
    expect(await prisma.transcriptErasureEncounter.count()).toBe(1);
  });
});

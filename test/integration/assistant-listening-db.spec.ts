import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaListeningStore } from '../../src/modules/assistant/infrastructure/prisma-listening.store';
import { PrismaVoiceprintStore } from '../../src/modules/assistant/infrastructure/prisma-voiceprint.store';
import { actingUser } from '../../src/shared/infrastructure/prisma/acting-user';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
  grantPermission,
} from './setup/fixtures';

/**
 * C1. What the database guarantees about the listening, against PostgreSQL:
 * a segment once per start (AS-052), never rewritten, and no binary column in
 * any table of the listening (AS-053). Each refusal with its positive control.
 */
const db = useDatabase();

async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  return { encounter, userId: practitioner.userId };
}

function segment(
  encounterId: string,
  over: Partial<{ startMs: number; endMs: number; text: string }> = {},
) {
  return {
    encounterId,
    startMs: 0,
    endMs: 4_000,
    text: 'Me duele la garganta desde hace tres días.',
    createdAt: new Date(),
    ...over,
  };
}

describe('transcript_segment (AS-052)', () => {
  it('AS-052: keeps a confirmed segment (positive control)', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    await prisma.transcriptSegment.create({ data: segment(encounter.id) });

    expect(
      await prisma.transcriptSegment.count({
        where: { encounterId: encounter.id },
      }),
    ).toBe(1);
  });

  it('AS-052: refuses a second segment of the same attention with the same start', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const other = await anAttention(prisma);
    await prisma.transcriptSegment.create({ data: segment(encounter.id) });

    // Positive control: the same start in ANOTHER attention is fine.
    await prisma.transcriptSegment.create({
      data: segment(other.encounter.id),
    });

    await expect(
      prisma.transcriptSegment.create({
        data: segment(encounter.id, { text: 'Otra frase en el mismo inicio.' }),
      }),
    ).rejects.toThrow(/transcript_segment_once|Unique constraint/);
  });

  it('AS-052: refuses a segment that does not end after it starts', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    await expect(
      prisma.transcriptSegment.create({
        data: segment(encounter.id, { startMs: 5_000, endMs: 5_000 }),
      }),
    ).rejects.toThrow(/transcript_segment_ends_after_start/);
  });

  it('AS-052: refuses a segment without text', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    await expect(
      prisma.transcriptSegment.create({
        data: segment(encounter.id, { text: '   ' }),
      }),
    ).rejects.toThrow(/transcript_segment_has_text/);
  });

  it('AS-052: refuses to rewrite a stored segment, and lets the purge delete it', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const stored = await prisma.transcriptSegment.create({
      data: segment(encounter.id),
    });

    await expect(
      prisma.transcriptSegment.update({
        where: { id: stored.id },
        data: { text: 'Lo que nadie dijo.' },
      }),
    ).rejects.toThrow(/transcript_segment_is_kept_as_heard/);

    await prisma.transcriptSegment.delete({ where: { id: stored.id } });
    expect(await prisma.transcriptSegment.count()).toBe(0);
  });
});

describe('listening_session (AS-049, AS-051)', () => {
  it('AS-049: keeps the clock of a paused listening with its reason (positive control)', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const now = new Date();

    await prisma.listeningSession.create({
      data: {
        encounterId: encounter.id,
        state: 'PAUSED',
        offsetMs: 22_230,
        reason: 'device-lost',
        device: 'computador',
        startedBy: userId,
        startedAt: now,
        updatedAt: now,
      },
    });

    const kept = await prisma.listeningSession.findUniqueOrThrow({
      where: {
        encounterId_scope: { encounterId: encounter.id, scope: 'CONSULTATION' },
      },
    });
    expect(kept).toMatchObject({ offsetMs: 22_230, reason: 'device-lost' });
  });

  it('AS-051: refuses a reason on a listening that is not paused, an unknown reason and a negative clock', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const now = new Date();
    const base = {
      encounterId: encounter.id,
      device: 'computador',
      startedBy: userId,
      startedAt: now,
      updatedAt: now,
    };

    await expect(
      prisma.listeningSession.create({
        data: { ...base, state: 'LISTENING', reason: 'device-lost' },
      }),
    ).rejects.toThrow(/listening_session_reason_when_paused/);
    await expect(
      prisma.listeningSession.create({
        data: { ...base, state: 'PAUSED', reason: 'se cortó la red' },
      }),
    ).rejects.toThrow(/listening_session_reason_when_paused/);
    await expect(
      prisma.listeningSession.create({
        data: { ...base, state: 'LISTENING', offsetMs: -1 },
      }),
    ).rejects.toThrow(/listening_session_offset_non_negative/);
    await expect(
      prisma.listeningSession.create({ data: { ...base, state: 'RECORDING' } }),
    ).rejects.toThrow(/listening_session_state_known/);
  });
});

describe('the audio is stored nowhere (AS-053)', () => {
  it('AS-053: no table of the listening has a binary column', async () => {
    const prisma = db();

    const columns = await prisma.$queryRaw<
      { table_name: string; data_type: string }[]
    >`
      SELECT table_name, data_type
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('listening_session', 'transcript_segment')`;

    // Positive control: the query does see both tables.
    expect(new Set(columns.map((c) => c.table_name))).toEqual(
      new Set(['listening_session', 'transcript_segment']),
    );
    expect(columns.filter((c) => c.data_type === 'bytea')).toEqual([]);
  });
});

describe('the scope of a listening (AS-241, B3)', () => {
  function session(encounterId: string, userId: string, scope?: string) {
    const now = new Date();
    return {
      encounterId,
      ...(scope ? { scope } : {}),
      state: 'LISTENING',
      offsetMs: 0,
      device: 'computador',
      startedBy: userId,
      startedAt: now,
      updatedAt: now,
    };
  }

  it('AS-241: keeps the preparation and the consultation of one attention apart, and a listening older than the scope as the consultation', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);

    await prisma.listeningSession.create({
      data: session(encounter.id, userId),
    });
    await prisma.listeningSession.create({
      data: session(encounter.id, userId, 'PREPARATION'),
    });

    const scopes = await prisma.listeningSession.findMany({
      where: { encounterId: encounter.id },
      select: { scope: true },
      orderBy: { scope: 'asc' },
    });
    expect(scopes.map((each) => each.scope)).toEqual([
      'CONSULTATION',
      'PREPARATION',
    ]);
  });

  it('AS-241: refuses a second listening of the same attention in the same scope', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    await prisma.listeningSession.create({
      data: session(encounter.id, userId, 'PREPARATION'),
    });

    await expect(
      prisma.listeningSession.create({
        data: session(encounter.id, userId, 'PREPARATION'),
      }),
    ).rejects.toThrow(/listening_session_pkey|Unique constraint/);
  });

  it('AS-241: refuses a scope it does not know, on a listening and on a segment', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);

    await expect(
      prisma.listeningSession.create({
        data: session(encounter.id, userId, 'WAITING_ROOM'),
      }),
    ).rejects.toThrow(/listening_session_scope_known/);
    await expect(
      prisma.transcriptSegment.create({
        data: { ...segment(encounter.id), scope: 'WAITING_ROOM' },
      }),
    ).rejects.toThrow(/transcript_segment_scope_known/);
  });

  it('AS-241: takes the same start in the other scope, and refuses it twice in the same one', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    await prisma.transcriptSegment.create({ data: segment(encounter.id) });

    // Positive control: the preparation starts its own clock at zero.
    await prisma.transcriptSegment.create({
      data: { ...segment(encounter.id), scope: 'PREPARATION' },
    });

    await expect(
      prisma.transcriptSegment.create({
        data: {
          ...segment(encounter.id, { text: 'Otra frase en el mismo inicio.' }),
          scope: 'PREPARATION',
        },
      }),
    ).rejects.toThrow(/transcript_segment_once|Unique constraint/);
  });
});

describe('transcript_segment speaker (AS-315, AS-316)', () => {
  it('AS-316: lets only the label and its source change; every other column is kept as heard', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const stored = await prisma.transcriptSegment.create({
      data: {
        ...segment(encounter.id),
        speaker: 'PATIENT',
        speakerSource: 'MODEL',
      },
    });

    // Positive control: the label and its source change.
    await prisma.transcriptSegment.update({
      where: { id: stored.id },
      data: { speaker: 'PROFESSIONAL', speakerSource: 'PROFESSIONAL' },
    });
    expect(
      await prisma.transcriptSegment.findUniqueOrThrow({
        where: { id: stored.id },
        select: { speaker: true, speakerSource: true },
      }),
    ).toEqual({ speaker: 'PROFESSIONAL', speakerSource: 'PROFESSIONAL' });

    for (const data of [
      { text: 'Lo que nadie dijo.' },
      { startMs: 1 },
      { endMs: 9_000 },
      { scope: 'PREPARATION' },
      { text: 'Lo que nadie dijo.', speaker: 'PATIENT' },
    ]) {
      await expect(
        prisma.transcriptSegment.update({ where: { id: stored.id }, data }),
      ).rejects.toThrow(/transcript_segment_is_kept_as_heard/);
    }
  });

  it("AS-317: a line labelled by hand stays the professional's: the model cannot take it back", async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const stored = await prisma.transcriptSegment.create({
      data: {
        ...segment(encounter.id),
        speaker: 'PATIENT',
        speakerSource: 'PROFESSIONAL',
      },
    });

    // Positive control: the professional changes it again.
    await prisma.transcriptSegment.update({
      where: { id: stored.id },
      data: { speaker: 'PROFESSIONAL' },
    });

    for (const data of [
      { speakerSource: 'MODEL' },
      { speaker: null, speakerSource: null },
    ]) {
      await expect(
        prisma.transcriptSegment.update({ where: { id: stored.id }, data }),
      ).rejects.toThrow(/transcript_segment_label_by_hand_is_kept/);
    }
  });

  it('AS-316 AS-426: refuses a label or a source outside its list, and a label without its source', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);

    // Positive controls: a line without a label, as without a voiceprint;
    // and one the model heard and could not decide (AS-426).
    await prisma.transcriptSegment.create({ data: segment(encounter.id) });
    await prisma.transcriptSegment.create({
      data: {
        ...segment(encounter.id, { startMs: 50_000, endMs: 51_000 }),
        speaker: null,
        speakerSource: 'MODEL',
      },
    });

    for (const [startMs, speaker, speakerSource] of [
      [10_000, 'DOCTOR', 'MODEL'],
      [20_000, 'PATIENT', 'NURSE'],
      [30_000, 'PATIENT', null],
      [40_000, null, 'PROFESSIONAL'],
      [60_000, null, 'NURSE'],
    ] as const) {
      await expect(
        prisma.transcriptSegment.create({
          data: {
            ...segment(encounter.id, { startMs, endMs: startMs + 1_000 }),
            speaker,
            speakerSource,
          },
        }),
      ).rejects.toThrow(/transcript_segment_speaker_known/);
    }
  });
});

describe('professional_voiceprint (AS-310, AS-312)', () => {
  const vector = Array.from({ length: 192 }, (_, i) => (i % 7) / 10 - 0.3);

  function voiceprint(userId: string, over: Record<string, unknown> = {}) {
    const now = new Date();
    return {
      userId,
      model: 'speechbrain/spkrec-ecapa-voxceleb',
      dimension: 192,
      vector,
      phrases: 14,
      seconds: 48.5,
      consentedAt: now,
      updatedAt: now,
      ...over,
    };
  }

  it('AS-312: keeps one per person, off by default, and deleting it leaves no row nor version', async () => {
    const prisma = db();
    const { userId } = await anAttention(prisma);
    await grantPermission(prisma, userId);

    const kept = await prisma.professionalVoiceprint.create({
      data: voiceprint(userId),
    });
    expect(kept.attribution).toBe(false);
    expect(kept.vector).toHaveLength(192);
    await expect(
      prisma.professionalVoiceprint.create({ data: voiceprint(userId) }),
    ).rejects.toThrow(/professional_voiceprint_pkey|Unique constraint/);

    await prisma.professionalVoiceprint.delete({ where: { userId } });

    expect(
      await prisma.professionalVoiceprint.count({ where: { userId } }),
    ).toBe(0);
    const versions = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*) AS n FROM "record_version"
      WHERE "resource_type" = 'professional_voiceprint'`;
    expect(Number(versions[0]?.n)).toBe(0);
  });

  it('AS-310: refuses a vector whose size is not its dimension, or that holds a value that is not finite', async () => {
    const prisma = db();
    const { userId } = await anAttention(prisma);
    await grantPermission(prisma, userId);

    for (const over of [{ vector: vector.slice(1) }, { phrases: 0 }]) {
      await expect(
        prisma.professionalVoiceprint.create({
          data: voiceprint(userId, over),
        }),
      ).rejects.toThrow(/professional_voiceprint_/);
    }
    // The client refuses these before the base sees them; the base must too.
    for (const bad of ['NaN', 'Infinity', '-Infinity']) {
      const now = new Date();
      await expect(
        prisma.$executeRaw`
          INSERT INTO "professional_voiceprint"
            ("user_id", "model", "dimension", "vector", "phrases", "seconds",
             "consented_at", "updated_at")
          VALUES (${userId}::uuid, 'speechbrain/spkrec-ecapa-voxceleb', 192,
            array_append(${vector.slice(1)}::real[], ${bad}::real), 14, 48.5,
            ${now}, ${now})`,
      ).rejects.toThrow(/professional_voiceprint_vector_finite/);
    }

    // Positive control: the same row, well formed, is kept.
    await prisma.professionalVoiceprint.create({ data: voiceprint(userId) });
  });
});

describe('PrismaListeningStore speakers (AS-315 to AS-317)', () => {
  it('AS-316 the model relabels its own lines and never one the professional labelled', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const store = new PrismaListeningStore(prisma as never, 'CONSULTATION');
    const at = new Date();
    await store.append(
      encounter.id,
      [
        { startMs: 0, endMs: 900, text: '¿Le duele?', speaker: 'PROFESSIONAL' },
        {
          startMs: 900,
          endMs: 1_500,
          text: 'Sí, aquí.',
          speaker: 'PROFESSIONAL',
        },
        { startMs: 1_500, endMs: 2_000, text: 'Sin voz.' },
      ],
      at,
    );
    expect(await store.label(encounter.id, 900, 'PATIENT')).toBe('labelled');

    const changed = await store.relabel(encounter.id, [
      { startMs: 0, speaker: 'PATIENT' },
      { startMs: 900, speaker: 'PROFESSIONAL' },
      { startMs: 1_500, speaker: 'PATIENT' },
    ]);

    expect(changed).toEqual([{ startMs: 0, speaker: 'PATIENT' }]);
    expect(
      (await store.transcript(encounter.id)).map((l) => [
        l.speaker,
        l.speakerSource,
      ]),
    ).toEqual([
      ['PATIENT', 'MODEL'],
      ['PATIENT', 'PROFESSIONAL'],
      [null, null],
    ]);
    expect(await store.label(encounter.id, 7_000, 'PATIENT')).toBe('not-found');
  });
});

describe('the voiceprint follows the permission (AS-420 to AS-423)', () => {
  const vector = Array.from({ length: 192 }, (_, i) => (i % 7) / 10 - 0.3);

  async function withVoiceprint(prisma: PrismaClient) {
    const { userId } = await anAttention(prisma);
    const held = await grantPermission(prisma, userId);
    const now = new Date();
    await prisma.professionalVoiceprint.create({
      data: {
        userId,
        model: 'speechbrain/spkrec-ecapa-voxceleb',
        dimension: 192,
        vector,
        phrases: 14,
        seconds: 48.5,
        attribution: true,
        consentedAt: now,
        updatedAt: now,
      },
    });
    return { userId, ...held };
  }

  async function voiceprintOf(prisma: PrismaClient, userId: string) {
    return prisma.professionalVoiceprint.count({ where: { userId } });
  }

  async function deletions(prisma: PrismaClient, userId: string) {
    return prisma.accessAudit.findMany({
      where: {
        resourceType: 'professional_voiceprint',
        resourceId: userId,
        action: 'DELETE',
      },
      select: { userId: true, contextType: true, contextId: true },
    });
  }

  /** What `auth` does inside its transaction: says who acts (AS-420). */
  async function asActor<T>(
    prisma: PrismaClient,
    actorId: string,
    work: (tx: PrismaClient) => Promise<T>,
  ): Promise<T> {
    return prisma.$transaction(async (tx) => {
      await actingUser(tx, actorId);
      return work(tx as PrismaClient);
    });
  }

  it('AS-420: deactivating the account deletes its voiceprint, trailed as DELETE by who deactivated', async () => {
    const prisma = db();
    const { userId } = await withVoiceprint(prisma);
    const other = await withVoiceprint(prisma);
    const admin = await createUser(prisma);

    // Positive control: an edit that does not deactivate keeps it.
    await prisma.user.update({
      where: { id: userId },
      data: { firstName: 'Ana María' },
    });
    expect(await voiceprintOf(prisma, userId)).toBe(1);

    await asActor(prisma, admin.id, (tx) =>
      tx.user.update({ where: { id: userId }, data: { active: false } }),
    );

    expect(await voiceprintOf(prisma, userId)).toBe(0);
    expect(await deletions(prisma, userId)).toEqual([
      { userId: admin.id, contextType: 'app_user', contextId: userId },
    ]);
    // Somebody else's stays.
    expect(await voiceprintOf(prisma, other.userId)).toBe(1);
  });

  it('AS-421: revoking the grant deletes it; keeping the permission through another grant keeps it', async () => {
    const prisma = db();
    const { userId, grantId } = await withVoiceprint(prisma);
    const second = await grantPermission(prisma, userId);

    // Positive control: another grant still gives the permission.
    await prisma.userRoleGrant.update({
      where: { id: grantId },
      data: { revokedAt: new Date() },
    });
    expect(await voiceprintOf(prisma, userId)).toBe(1);
    expect(await deletions(prisma, userId)).toEqual([]);

    await prisma.userRoleGrant.update({
      where: { id: second.grantId },
      data: { revokedAt: new Date() },
    });

    expect(await voiceprintOf(prisma, userId)).toBe(0);
    expect(await deletions(prisma, userId)).toEqual([
      {
        userId: null,
        contextType: 'user_role_grant',
        contextId: second.grantId,
      },
    ]);
  });

  it('AS-421: taking the permission from the role deletes the voiceprint of everyone who held it only there', async () => {
    const prisma = db();
    const first = await withVoiceprint(prisma);
    const second = await withVoiceprint(prisma);
    // The base keeps one active role with `user:manage` before it lets a
    // role lose any permission.
    await grantPermission(prisma, (await createUser(prisma)).id, 'user:manage');
    // The second person also holds the role of the first.
    await prisma.userRoleGrant.create({
      data: { userId: second.userId, roleId: first.roleId },
    });
    await prisma.permission.upsert({
      where: { code: 'assistant:use' },
      create: {
        code: 'assistant:use',
        resource: 'assistant',
        description: 'x',
      },
      update: {},
    });
    await prisma.rolePermission.create({
      data: { roleId: first.roleId, permissionCode: 'assistant:use' },
    });

    // Positive control: taking ANOTHER permission keeps it.
    await prisma.rolePermission.delete({
      where: {
        roleId_permissionCode: {
          roleId: first.roleId,
          permissionCode: 'assistant:use',
        },
      },
    });
    expect(await voiceprintOf(prisma, first.userId)).toBe(1);

    await prisma.rolePermission.delete({
      where: {
        roleId_permissionCode: {
          roleId: first.roleId,
          permissionCode: 'assistant:voiceprint',
        },
      },
    });

    expect(await voiceprintOf(prisma, first.userId)).toBe(0);
    expect(await deletions(prisma, first.userId)).toEqual([
      { userId: null, contextType: 'role', contextId: first.roleId },
    ]);
    // Still held through its own role.
    expect(await voiceprintOf(prisma, second.userId)).toBe(1);
  });

  it('AS-421: deactivating the role deletes it; reactivating does not bring it back', async () => {
    const prisma = db();
    const { userId, roleId } = await withVoiceprint(prisma);

    // Positive control: renaming the role keeps it.
    await prisma.role.update({ where: { id: roleId }, data: { name: 'Otro' } });
    expect(await voiceprintOf(prisma, userId)).toBe(1);

    await prisma.role.update({
      where: { id: roleId },
      data: { active: false },
    });
    expect(await voiceprintOf(prisma, userId)).toBe(0);
    await prisma.role.update({ where: { id: roleId }, data: { active: true } });
    expect(await voiceprintOf(prisma, userId)).toBe(0);
    expect(await deletions(prisma, userId)).toHaveLength(1);
  });

  it('AS-422: refuses the voiceprint of whoever does not hold the permission', async () => {
    const prisma = db();
    const { userId } = await anAttention(prisma);
    const now = new Date();
    const data = {
      userId,
      model: 'speechbrain/spkrec-ecapa-voxceleb',
      dimension: 192,
      vector,
      phrases: 14,
      seconds: 48.5,
      consentedAt: now,
      updatedAt: now,
    };

    await expect(
      prisma.professionalVoiceprint.create({ data }),
    ).rejects.toThrow(/professional_voiceprint_requires_permission/);

    // Positive control: with the permission it is kept, and an update while
    // it is held passes too.
    await grantPermission(prisma, userId);
    await prisma.professionalVoiceprint.create({ data });
    await prisma.professionalVoiceprint.update({
      where: { userId },
      data: { attribution: true },
    });
    expect(await voiceprintOf(prisma, userId)).toBe(1);
  });

  it('AS-423: the listening reads no voiceprint whose owner lost the permission, even if the row is there', async () => {
    const prisma = db();
    const { userId, grantId } = await withVoiceprint(prisma);
    const store = new PrismaVoiceprintStore(prisma as never);

    // Positive control: held, switched on, it is read.
    expect((await store.forListening(userId))?.vector).toHaveLength(192);

    // The row survives only if the base's own deletion is bypassed.
    await prisma.$transaction([
      prisma.$executeRawUnsafe(
        'ALTER TABLE "user_role_grant" DISABLE TRIGGER USER',
      ),
      prisma.userRoleGrant.update({
        where: { id: grantId },
        data: { revokedAt: new Date() },
      }),
      prisma.$executeRawUnsafe(
        'ALTER TABLE "user_role_grant" ENABLE TRIGGER USER',
      ),
    ]);
    expect(await voiceprintOf(prisma, userId)).toBe(1);

    expect(await store.forListening(userId)).toBeNull();
  });
});

describe('the label closes with the signature (AS-424) and a doubtful line (AS-426)', () => {
  it('AS-424: a line of an attention whose 002 is signed keeps its label, by hand, by the model or by any path', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const store = new PrismaListeningStore(prisma as never, 'CONSULTATION');
    await store.append(
      encounter.id,
      [{ startMs: 0, endMs: 900, text: '¿Le duele?', speaker: 'PROFESSIONAL' }],
      new Date(),
    );

    // Positive control: before the signature, the label changes.
    expect(await store.label(encounter.id, 0, 'PATIENT')).toBe('labelled');

    const noteId = crypto.randomUUID();
    await prisma.clinicalNote.create({ data: { id: noteId, chainId: noteId, encounterId: encounter.id, formCode: '002', formVersion: '1', content: {}, authorId: encounter.practitionerId, status: 'SIGNED', signedById: encounter.practitionerId, contentHash: 'a'.repeat(64), signedAt: new Date() } }); // prettier-ignore

    expect(await store.label(encounter.id, 0, 'PROFESSIONAL')).toBe('signed');
    // Nor the model, correcting itself while a listening finishes.
    expect(
      await store.relabel(encounter.id, [
        { startMs: 0, speaker: 'PROFESSIONAL' },
      ]),
    ).toEqual([]);
    // And the base, whatever path writes.
    await expect(
      prisma.transcriptSegment.updateMany({
        where: { encounterId: encounter.id },
        data: { speaker: 'PROFESSIONAL' },
      }),
    ).rejects.toThrow(/transcript_segment_label_closes_with_signature/);
    expect((await store.transcript(encounter.id))[0]?.speaker).toBe('PATIENT');
    // A line that is not there is still not there.
    expect(await store.label(encounter.id, 7_000, 'PATIENT')).toBe('not-found');
  });

  it('AS-426: the model may leave a line of its own without a label, and label it again; never a line labelled by hand', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    const store = new PrismaListeningStore(prisma as never, 'CONSULTATION');
    await store.append(
      encounter.id,
      [
        { startMs: 0, endMs: 900, text: '¿Le duele?', speaker: 'PROFESSIONAL' },
        { startMs: 900, endMs: 1_500, text: 'Sí.', speaker: null },
        { startMs: 1_500, endMs: 2_000, text: 'Aquí.', speaker: 'PATIENT' },
        { startMs: 2_000, endMs: 2_500, text: 'Sin voz.' },
      ],
      new Date(),
    );
    expect(await store.label(encounter.id, 1_500, 'PROFESSIONAL')).toBe(
      'labelled',
    );

    const changed = await store.relabel(encounter.id, [
      { startMs: 0, speaker: null },
      { startMs: 900, speaker: 'PATIENT' },
      { startMs: 1_500, speaker: null },
      { startMs: 2_000, speaker: 'PATIENT' },
    ]);

    expect(changed).toEqual([
      { startMs: 0, speaker: null },
      { startMs: 900, speaker: 'PATIENT' },
    ]);
    expect(
      (await store.transcript(encounter.id)).map((l) => [
        l.speaker,
        l.speakerSource,
      ]),
    ).toEqual([
      [null, 'MODEL'],
      ['PATIENT', 'MODEL'],
      ['PROFESSIONAL', 'PROFESSIONAL'],
      [null, null],
    ]);
  });
});

describe('who was listening, line by line (AS-529)', () => {
  it('AS-529 each line keeps who was listening when it was heard, and reads it by name', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const nurse = await createUser(prisma);
    const store = new PrismaListeningStore(prisma as never, 'PREPARATION');
    const doctor = await store.listener(userId);
    const other = await store.listener(nurse.id);
    expect(doctor).toEqual({ userId, firstName: 'Ana', lastName: 'Villacís' });

    // The nurse listens, the doctor takes it over: each line, its listener.
    await store.append(
      encounter.id,
      [
        { startMs: 0, endMs: 900, text: '¿Le duele?', speaker: 'PROFESSIONAL', heardBy: other }, // prettier-ignore
        { startMs: 900, endMs: 1_500, text: 'Sí.', speaker: 'PATIENT', heardBy: doctor }, // prettier-ignore
        { startMs: 1_500, endMs: 2_000, text: 'Sin saber quién.' },
      ],
      new Date(),
    );

    expect(
      (await store.transcript(encounter.id)).map((l) => l.heardBy),
    ).toEqual([
      { firstName: 'Carmen', lastName: 'Salazar' },
      { firstName: 'Ana', lastName: 'Villacís' },
      null,
    ]);
  });

  it('AS-529 who was listening is kept as heard: the label changes, the listener never', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);
    const nurse = await createUser(prisma);
    const stored = await prisma.transcriptSegment.create({
      data: { ...segment(encounter.id), speaker: 'PATIENT', speakerSource: 'MODEL', heardBy: userId }, // prettier-ignore
    });

    // Positive control: on the same row, the label changes.
    await prisma.transcriptSegment.update({
      where: { id: stored.id },
      data: { speaker: 'PROFESSIONAL', speakerSource: 'PROFESSIONAL' },
    });

    await expect(
      prisma.transcriptSegment.update({ where: { id: stored.id }, data: { heardBy: nurse.id } }), // prettier-ignore
    ).rejects.toThrow(/transcript_segment_is_kept_as_heard/);
    await expect(
      prisma.transcriptSegment.update({ where: { id: stored.id }, data: { heardBy: null } }), // prettier-ignore
    ).rejects.toThrow(/transcript_segment_is_kept_as_heard/);
  });
});

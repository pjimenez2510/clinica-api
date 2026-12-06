import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaListeningStore } from '../../src/modules/assistant/infrastructure/prisma-listening.store';
import { ABANDONED_AFTER_MS } from '../../src/modules/assistant/domain/listening';
import { PrismaVoiceprintStore } from '../../src/modules/assistant/infrastructure/prisma-voiceprint.store';
import { actingUser } from '../../src/shared/infrastructure/prisma/acting-user';

import { useDatabase, useOwnerDatabase } from './setup/database';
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
 * its clock (AS-049, AS-051), no binary column in any table of the listening
 * (AS-053), and its scope (AS-241). AS-644: there are no live lines; the
 * words of the final pass are the transcript. Each refusal with its positive
 * control.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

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

/** One word of the final pass, as `transcript_word` keeps it (AS-644). */
function word(encounterId: string, seq: number, text = 'garganta') {
  return {
    encounterId,
    scope: 'CONSULTATION',
    seq,
    startMs: seq * 500,
    endMs: seq * 500 + 400,
    text,
    createdAt: new Date(),
  };
}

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
        AND table_name IN ('listening_session', 'transcript_word')`;

    // Positive control: the query does see both tables.
    expect(new Set(columns.map((c) => c.table_name))).toEqual(
      new Set(['listening_session', 'transcript_word']),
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

  it('AS-241: refuses a scope it does not know, on a listening and on a word', async () => {
    const prisma = db();
    const { encounter, userId } = await anAttention(prisma);

    // Positive control: a word of a known scope is kept.
    await prisma.transcriptWord.create({ data: word(encounter.id, 0) });

    await expect(
      prisma.listeningSession.create({
        data: session(encounter.id, userId, 'WAITING_ROOM'),
      }),
    ).rejects.toThrow(/listening_session_scope_known/);
    await expect(
      prisma.transcriptWord.create({
        data: { ...word(encounter.id, 1), scope: 'WAITING_ROOM' },
      }),
    ).rejects.toThrow(/transcript_word_scope/);
  });

  it('AS-241: takes the same word position in the other scope, and refuses it twice in the same one', async () => {
    const prisma = db();
    const { encounter } = await anAttention(prisma);
    await prisma.transcriptWord.create({ data: word(encounter.id, 0) });

    // Positive control: the preparation counts its own words from zero.
    await prisma.transcriptWord.create({
      data: { ...word(encounter.id, 0), scope: 'PREPARATION' },
    });

    await expect(
      prisma.transcriptWord.create({
        data: { ...word(encounter.id, 0, 'otra'), scope: 'PREPARATION' },
      }),
    ).rejects.toThrow(/transcript_word_once|Unique constraint/);
  });
});

describe('the listenings left without their device (AS-651)', () => {
  it('AS-651: finds only the ones lost before the cut, of its own scope; a pause asked for, a recent one and the other scope are left', async () => {
    const prisma = db();
    const now = Date.now();
    const lost = new Date(now - ABANDONED_AFTER_MS);
    const recent = new Date(now - ABANDONED_AFTER_MS + 1_000);
    const cut = new Date(now - ABANDONED_AFTER_MS);
    const listening = async (
      scope: string,
      reason: string | null,
      updatedAt: Date,
    ) => {
      // prettier-ignore
      const { encounter, userId } = await anAttention(prisma);
      await prisma.listeningSession.create({
        data: { encounterId: encounter.id, scope, state: 'PAUSED', reason, offsetMs: 4_000, device: 'computador', startedBy: userId, startedAt: lost, updatedAt }, // prettier-ignore
      });
      return { encounterId: encounter.id, userId };
    };
    const abandoned = await listening('CONSULTATION', 'device-lost', lost);
    await listening('CONSULTATION', null, lost);
    await listening('CONSULTATION', 'device-lost', recent);
    const preparation = await listening('PREPARATION', 'device-lost', lost);

    const consultation = await new PrismaListeningStore(prisma as never, 'CONSULTATION').abandoned(cut); // prettier-ignore
    const prepared = await new PrismaListeningStore(prisma as never, 'PREPARATION').abandoned(cut); // prettier-ignore

    // Positive control: the one lost long enough is found, whole.
    expect(consultation).toEqual([
      expect.objectContaining({ encounterId: abandoned.encounterId, state: 'PAUSED', reason: 'device-lost', offsetMs: 4_000, startedBy: abandoned.userId }), // prettier-ignore
    ]);
    expect(prepared.map((each) => each.encounterId)).toEqual([preparation.encounterId]); // prettier-ignore
  });

  it('AS-651: left LISTENING by a process that died is found too, and the stop only takes a listening still as it was found', async () => {
    const prisma = db();
    const now = Date.now();
    const cut = new Date(now - ABANDONED_AFTER_MS);
    const store = new PrismaListeningStore(prisma as never, 'CONSULTATION');
    const { encounter, userId } = await anAttention(prisma);
    const old = new Date(now - ABANDONED_AFTER_MS - 1_000);
    await prisma.listeningSession.create({
      data: { encounterId: encounter.id, state: 'LISTENING', offsetMs: 9_000, device: 'computador', startedBy: userId, startedAt: old, updatedAt: old }, // prettier-ignore
    });
    expect((await store.abandoned(cut)).map((each) => each.encounterId)).toContain(encounter.id); // prettier-ignore

    // Resumed elsewhere after it was found: written again, it is not stopped.
    await prisma.listeningSession.update({
      where: { encounterId_scope: { encounterId: encounter.id, scope: 'CONSULTATION' } }, // prettier-ignore
      data: { updatedAt: new Date(now) },
    });
    expect(await store.stopAbandoned(encounter.id, cut, new Date(now))).toBeNull(); // prettier-ignore
    expect((await store.find(encounter.id))!.state).toBe('LISTENING');

    // Positive control: left as it was found, it is stopped, and answered as it was.
    await prisma.listeningSession.update({
      where: { encounterId_scope: { encounterId: encounter.id, scope: 'CONSULTATION' } }, // prettier-ignore
      data: { updatedAt: old },
    });
    expect(await store.stopAbandoned(encounter.id, cut, new Date(now))).toMatchObject({ state: 'LISTENING', offsetMs: 9_000, startedBy: userId }); // prettier-ignore
    expect(await store.find(encounter.id)).toMatchObject({ state: 'STOPPED', reason: null }); // prettier-ignore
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
    await owner().$transaction([
      owner().$executeRawUnsafe(
        'ALTER TABLE "user_role_grant" DISABLE TRIGGER USER',
      ),
      owner().userRoleGrant.update({
        where: { id: grantId },
        data: { revokedAt: new Date() },
      }),
      owner().$executeRawUnsafe(
        'ALTER TABLE "user_role_grant" ENABLE TRIGGER USER',
      ),
    ]);
    expect(await voiceprintOf(prisma, userId)).toBe(1);

    expect(await store.forListening(userId)).toBeNull();
  });
});

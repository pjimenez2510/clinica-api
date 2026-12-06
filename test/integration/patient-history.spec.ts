import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { HistoryAlreadyRefutedError } from '../../src/modules/clinical-record/domain/clinical-record.errors';
import { PrismaEncounterRepository } from '../../src/modules/encounter/infrastructure/prisma-encounter.repository';
import {
  PrismaPatientHistoryRepository,
  historyLockKey,
} from '../../src/modules/clinical-record/infrastructure/prisma-patient-history.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  auditBy,
  auditRows,
  refuseAuditRowsOf,
  openAudit,
} from './setup/write-audit';
import {
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * EN-085 against a real PostgreSQL: the history is a state of the PERSON that
 * persists between attentions and across a merge, and is refuted, never
 * deleted. The last half is `trg_patient_history_append_only`, and only the
 * database can show it holds.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

const historyOf = (prisma: PrismaClient) =>
  new PrismaPatientHistoryRepository(prisma as unknown as PrismaService);

async function aFamilyEntry(prisma: PrismaClient, patientId: string) {
  const author = await createUser(prisma);
  const { entry } = await historyOf(prisma).record({
    patientId,
    kind: 'FAMILY',
    description: 'Diabetes tipo 2',
    relative: 'Madre',
    recordedById: author.id,
    audit: auditBy(author.id, 'patient_history', 'CREATE'),
  });
  return { author, entry };
}

describe('los antecedentes del paciente contra PostgreSQL', () => {
  it('EN-085 el antecedente de una atencion reaparece en la siguiente, con su autor', async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    const patient = await createPatient(prisma);
    const encounters = new PrismaEncounterRepository(
      prisma as unknown as PrismaService,
    );
    const opened = {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      careModality: 'MORBIDITY' as const,
      visitSequence: 'FIRST_TIME' as const,
    };
    const now = Date.now();
    await encounters.open({
      audit: openAudit(),
      ...opened,
      startedAt: new Date(now - 86_400_000),
    });
    const { author } = await aFamilyEntry(prisma, patient.id);
    await encounters.open({
      audit: openAudit(),
      ...opened,
      startedAt: new Date(now),
      visitSequence: 'SUBSEQUENT',
    });

    const [entry] = await historyOf(prisma).listFor(patient.id);

    expect(entry).toMatchObject({
      kind: 'FAMILY',
      description: 'Diabetes tipo 2',
      relative: 'Madre',
      recordedBy: { id: author.id, name: 'Carmen Salazar' },
      refutedAt: null,
    });
  });

  it('EN-085 se lee desde la ficha que absorbio la suya', async () => {
    const prisma = db();
    const survivor = await createPatient(prisma);
    const absorbed = await createPatient(prisma);
    await aFamilyEntry(prisma, absorbed.id);
    // Control positivo: antes de fusionar, la superviviente no lo tiene.
    await expect(historyOf(prisma).listFor(survivor.id)).resolves.toEqual([]);

    await prisma.patient.update({
      where: { id: absorbed.id },
      data: { mergedIntoId: survivor.id, mergedAt: new Date() },
    });

    const entries = await historyOf(prisma).listFor(survivor.id);
    expect(entries.map((entry) => entry.patientId)).toEqual([absorbed.id]);
  });

  it('EN-085 refutar no borra: la fila sigue, con motivo y autor, y una segunda refutacion falla', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const { entry } = await aFamilyEntry(prisma, patient.id);
    const doctor = await createUser(prisma);
    const repository = historyOf(prisma);
    const refutation = {
      patientId: patient.id,
      historyId: entry.id,
      notes: 'Era la tía, no la madre',
      now: new Date(),
      refutedById: doctor.id,
      audit: auditBy(doctor.id, 'patient_history', 'UPDATE'),
    };

    const refuted = await repository.refute(refutation);

    expect(refuted?.refutedBy?.id).toBe(doctor.id);
    await expect(prisma.patientHistory.count()).resolves.toBe(1);
    await expect(repository.refute(refutation)).rejects.toBeInstanceOf(
      HistoryAlreadyRefutedError,
    );
  });

  it('EN-085 EN-225 la base rechaza borrar, truncar y reescribir un antecedente sin sello', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const { entry } = await aFamilyEntry(prisma, patient.id);

    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM patient_history WHERE id = $1::uuid`,
        entry.id,
      ),
    ).rejects.toThrow(/never deleted/);
    // Refused by its own trigger, or first by a table that points at it
    // (`ai_suggestion`, AS-266): either way nothing is truncated.
    await expect(
      owner().$executeRawUnsafe(`TRUNCATE patient_history`),
    ).rejects.toThrow(/never deleted|cannot truncate a table referenced/);
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_history SET description = 'Hipertensión' WHERE id = $1::uuid`,
        entry.id,
      ),
    ).rejects.toThrow(/record_version_change_is_stamped/);
    await expect(prisma.patientHistory.count()).resolves.toBe(1);
  });

  it('EN-085 la base exige parentesco en el familiar y lo rechaza en el personal', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const author = await createUser(prisma);
    const base = { patientId: patient.id, recordedById: author.id };

    // Control positivo: los dos bien formados entran.
    await prisma.patientHistory.create({
      data: { ...base, kind: 'PERSONAL', description: 'Asma' },
    });
    await prisma.patientHistory.create({
      data: {
        ...base,
        kind: 'FAMILY',
        description: 'Diabetes',
        relative: 'Padre',
      },
    });

    await expect(
      prisma.patientHistory.create({
        data: { ...base, kind: 'FAMILY', description: 'Diabetes' },
      }),
    ).rejects.toThrow(/patient_history_family_names_relative/);
    await expect(
      prisma.patientHistory.create({
        data: {
          ...base,
          kind: 'PERSONAL',
          description: 'Asma',
          relative: 'Padre',
        },
      }),
    ).rejects.toThrow(/patient_history_family_names_relative/);
  });

  it('EN-085 EN-224 la base rechaza la descripcion en blanco, la refutacion a medias y refutar dos veces', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const author = await createUser(prisma);
    const { entry } = await aFamilyEntry(prisma, patient.id);

    await expect(
      prisma.patientHistory.create({
        data: {
          patientId: patient.id,
          recordedById: author.id,
          kind: 'PERSONAL',
          description: '   ',
        },
      }),
    ).rejects.toThrow(/patient_history_description_not_blank/);

    // Sin quién: refutar es cuándo y quién, juntos (el motivo es opcional
    // desde EN-224).
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_history
            SET refuted_at = now(), changed_by = $2::uuid, changed_at = now()
          WHERE id = $1::uuid`,
        entry.id,
        author.id,
      ),
    ).rejects.toThrow(/patient_history_refutation_is_whole/);

    // Control positivo: la refutación entera entra por SQL…
    await prisma.$executeRawUnsafe(
      `UPDATE patient_history
          SET refuted_at = now(), refuted_by = $2::uuid, refuted_notes = 'Era la tía',
              changed_by = $2::uuid, changed_at = now()
        WHERE id = $1::uuid`,
      entry.id,
      author.id,
    );
    // …y reescribir el motivo la para el disparador, no el repositorio.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_history
            SET refuted_notes = 'Otro motivo',
                changed_by = $2::uuid, changed_at = now() + interval '1 second'
          WHERE id = $1::uuid`,
        entry.id,
        author.id,
      ),
    ).rejects.toThrow(/cannot be modified/);
  });

  describe('EN-288 un antecedente vigente igual no se registra dos veces', () => {
    const hypertension = (patientId: string, recordedById: string) => ({
      patientId,
      kind: 'PERSONAL' as const,
      description: 'Hipertensión arterial',
      recordedById,
      audit: auditBy(recordedById, 'patient_history'),
    });

    it('EN-288 ocho altas simultaneas de lo mismo dejan una fila, y todas devuelven esa', async () => {
      const prisma = db();
      const patient = await createPatient(prisma);
      const author = await createUser(prisma);
      const repository = historyOf(prisma);

      const answers = await Promise.all(
        Array.from({ length: 8 }, () =>
          repository.record(hypertension(patient.id, author.id)),
        ),
      );

      await expect(
        prisma.patientHistory.count({ where: { patientId: patient.id } }),
      ).resolves.toBe(1);
      expect(new Set(answers.map(({ entry }) => entry.id)).size).toBe(1);
      expect(answers.filter(({ created }) => created)).toHaveLength(1);
    });

    it('EN-288 un alta espera en la base a la que va en camino y devuelve lo que esa escribio', async () => {
      const prisma = db();
      const patient = await createPatient(prisma);
      const author = await createUser(prisma);
      const repository = historyOf(prisma);
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      let written!: () => void;
      const ready = new Promise<void>((resolve) => (written = resolve));

      // Another request, mid-way: it holds the patient's lock and has written.
      const other = prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${historyLockKey(patient.id)}, 0))`; // prettier-ignore
        const row = await tx.patientHistory.create({
          data: { patientId: patient.id, kind: 'PERSONAL', description: 'Hipertensión arterial', recordedById: author.id }, // prettier-ignore
          select: { id: true },
        });
        written();
        await held;
        return row.id;
      });
      await ready;

      const second = repository.record(hypertension(patient.id, author.id));
      // It is queued on the lock, not done: the database says so.
      await expect.poll(() => waitingOnHistoryLock(prisma, patient.id), { timeout: 5_000 }).toBe(1); // prettier-ignore
      release();
      const firstId = await other;

      await expect(second).resolves.toMatchObject({ entry: { id: firstId }, created: false }); // prettier-ignore
      await expect(
        prisma.patientHistory.count({ where: { patientId: patient.id } }),
      ).resolves.toBe(1);
    });

    it('EN-288 lo mismo con otras mayusculas, tildes y espacios devuelve el que consta; otra enfermedad y otro familiar si se registran', async () => {
      const prisma = db();
      const patient = await createPatient(prisma);
      const author = await createUser(prisma);
      const repository = historyOf(prisma);
      const { entry: first } = await repository.record(hypertension(patient.id, author.id)); // prettier-ignore

      const again = await repository.record({
        ...hypertension(patient.id, author.id),
        description: '  hipertension   ARTERIAL ',
      });
      // Control positivo: por el mismo camino, lo distinto sí crea.
      const other = await repository.record({ ...hypertension(patient.id, author.id), description: 'Asma' }); // prettier-ignore
      const mother = await repository.record({ ...hypertension(patient.id, author.id), kind: 'FAMILY', relative: 'Madre' }); // prettier-ignore
      const father = await repository.record({ ...hypertension(patient.id, author.id), kind: 'FAMILY', relative: 'Padre' }); // prettier-ignore

      expect(again).toEqual({ entry: first, created: false });
      expect([other, mother, father].map(({ created }) => created)).toEqual([true, true, true]); // prettier-ignore
      await expect(
        prisma.patientHistory.count({ where: { patientId: patient.id } }),
      ).resolves.toBe(4);
    });

    it('EN-288 uno refutado no cuenta: registrarlo otra vez crea una fila nueva', async () => {
      const prisma = db();
      const patient = await createPatient(prisma);
      const author = await createUser(prisma);
      const repository = historyOf(prisma);
      const { entry } = await repository.record(hypertension(patient.id, author.id)); // prettier-ignore
      await repository.refute({ patientId: patient.id, historyId: entry.id, notes: null, now: new Date(), refutedById: author.id, audit: auditBy(author.id, 'patient_history', 'UPDATE') }); // prettier-ignore

      const again = await repository.record(
        hypertension(patient.id, author.id),
      );

      expect(again.created).toBe(true);
      expect(again.entry.id).not.toBe(entry.id);
    });

    it('EN-288 lo que consta en una ficha absorbida tambien cuenta', async () => {
      const prisma = db();
      const survivor = await createPatient(prisma);
      const absorbed = await createPatient(prisma);
      const author = await createUser(prisma);
      const repository = historyOf(prisma);
      const { entry } = await repository.record(hypertension(absorbed.id, author.id)); // prettier-ignore
      await prisma.patient.update({
        where: { id: absorbed.id },
        data: { mergedIntoId: survivor.id, mergedAt: new Date() },
      });

      const again = await repository.record(
        hypertension(survivor.id, author.id),
      );

      expect(again).toEqual({ entry, created: false });
    });
  });
});

/** EN-288. Sessions queued on this patient's history lock, right now. */
async function waitingOnHistoryLock(
  prisma: PrismaClient,
  patientId: string,
): Promise<number> {
  // A bigint advisory lock is split in `classid` (high half) and `objid`.
  const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
    WITH lock AS (SELECT hashtextextended(${historyLockKey(patientId)}, 0) AS key)
    SELECT count(*) AS waiting FROM pg_locks, lock
     WHERE locktype = 'advisory' AND NOT granted AND objsubid = 1
       AND classid = ((key >> 32) & 4294967295)::bigint::oid
       AND objid = (key & 4294967295)::bigint::oid`;
  return Number(row!.waiting);
}

describe('EN-319 la fila de bitácora de un antecedente va en su transacción', () => {
  const TYPE = 'patient_history';

  it('EN-319 registrar: si la base rechaza la fila, el antecedente no queda; sin el rechazo, quedan los dos', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const author = await createUser(prisma);
    const asthma = {
      patientId: patient.id,
      kind: 'PERSONAL' as const,
      description: 'Asma',
      recordedById: author.id,
      audit: auditBy(author.id, TYPE),
    };
    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(historyOf(prisma).record(asthma)).rejects.toThrow(
        /access_audit row refused/,
      );
      await expect(prisma.patientHistory.count()).resolves.toBe(0);
    } finally {
      await allow();
    }

    // Control positivo: el mismo registro, con la bitácora abierta.
    const { entry } = await historyOf(prisma).record(asthma);
    await expect(prisma.patientHistory.count()).resolves.toBe(1);
    await expect(
      prisma.accessAudit.count({
        where: { resourceType: TYPE, resourceId: entry.id, action: 'CREATE', userId: author.id },
      }),
    ).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 descartar, corregir y reactivar: rechazada la fila, el antecedente sigue como estaba; sin el rechazo, cambia', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const author = await createUser(prisma);
    const repository = historyOf(prisma);
    const { entry } = await repository.record({
      patientId: patient.id,
      kind: 'PERSONAL',
      description: 'Hipertensión arterial',
      recordedById: author.id,
      audit: auditBy(author.id, TYPE),
    });
    const update = auditBy(author.id, TYPE, 'UPDATE');
    const refute = () =>
      repository.refute({ patientId: patient.id, historyId: entry.id, notes: null, now: new Date(), refutedById: author.id, audit: update }); // prettier-ignore
    const edit = () =>
      repository.edit({ patientId: patient.id, historyId: entry.id, changes: { description: 'HTA' }, editedById: author.id, now: new Date(), audit: update }); // prettier-ignore
    const reactivate = () =>
      repository.reactivate({ patientId: patient.id, historyId: entry.id, reactivatedById: author.id, now: new Date(), audit: update }); // prettier-ignore
    const stored = () =>
      prisma.patientHistory.findUniqueOrThrow({ where: { id: entry.id }, select: { description: true, refutedAt: true } }); // prettier-ignore

    let allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(edit()).rejects.toThrow(/access_audit row refused/);
      await expect(refute()).rejects.toThrow(/access_audit row refused/);
      await expect(stored()).resolves.toEqual({ description: 'Hipertensión arterial', refutedAt: null }); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: con la bitácora abierta, corregir y descartar quedan.
    await edit();
    await refute();
    const changed = await stored();
    expect(changed.description).toBe('HTA');
    expect(changed.refutedAt).not.toBeNull();

    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(reactivate()).rejects.toThrow(/access_audit row refused/);
      expect((await stored()).refutedAt).not.toBeNull();
    } finally {
      await allow();
    }
    await reactivate();
    await expect(stored()).resolves.toMatchObject({ refutedAt: null });
    await expect(auditRows(prisma, TYPE, 'UPDATE')).resolves.toBe(3);
  });
});

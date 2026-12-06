import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { BULK_REFUTATION_NOTE } from '../../src/modules/clinical-record/domain/allergy-refutation';
import { PrismaPatientAllergyRepository } from '../../src/modules/clinical-record/infrastructure/prisma-patient-allergy.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import { auditBy, auditRows, refuseAuditRowsOf } from './setup/write-audit';
import { createPatient, createPractitioner } from './setup/fixtures';

/**
 * EN-319 (D-361 §5) against a real PostgreSQL, for the allergies and «sin
 * alergias conocidas»: the trail row of each write is inserted in the write's
 * own transaction, so a row the base refuses takes the write with it. Each
 * case is followed by its positive control: the same call, with the trail
 * open, writes both.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

const TYPE = 'patient_allergy';
const REFUSED = /access_audit row refused/;

const allergiesOf = (prisma: PrismaClient) =>
  new PrismaPatientAllergyRepository(prisma as unknown as PrismaService);

async function aChart(prisma: PrismaClient) {
  const patient = await createPatient(prisma);
  const doctor = await createPractitioner(prisma);
  return { patientId: patient.id, userId: doctor.userId };
}

function penicillin(chart: { patientId: string; userId: string }) {
  return {
    patientId: chart.patientId,
    substanceText: 'Penicilina',
    reaction: 'Urticaria',
    criticality: 'LOW' as const,
    recordedById: chart.userId,
    verification: { status: 'CONFIRMED' as const, informant: null },
    audit: auditBy(chart.userId, TYPE, 'CREATE'),
  };
}

/** Exactly one trail row of this resource, action and author. */
function rowOf(
  prisma: PrismaClient,
  resourceId: string,
  action: string,
  userId: string,
) {
  return prisma.accessAudit.count({
    where: { resourceType: TYPE, resourceId, action, userId },
  });
}

describe('EN-319 la fila de bitácora de una alergia va en su transacción', () => {
  it('EN-319 registrar: si la base rechaza la fila, la alergia no queda; sin el rechazo, quedan las dos', async () => {
    const prisma = db();
    const chart = await aChart(prisma);

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(allergiesOf(prisma).record(penicillin(chart))).rejects.toThrow(REFUSED); // prettier-ignore
      await expect(prisma.patientAllergy.count({ where: { patientId: chart.patientId } })).resolves.toBe(0); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: el mismo registro, con la bitácora abierta.
    const allergy = await allergiesOf(prisma).record(penicillin(chart));
    await expect(prisma.patientAllergy.count({ where: { patientId: chart.patientId } })).resolves.toBe(1); // prettier-ignore
    await expect(rowOf(prisma, allergy.id, 'CREATE', chart.userId)).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 corregir, descartar y reactivar: rechazada la fila, la alergia sigue como estaba; sin el rechazo, cambia', async () => {
    const prisma = db();
    const chart = await aChart(prisma);
    const repository = allergiesOf(prisma);
    const allergy = await repository.record(penicillin(chart));
    const update = auditBy(chart.userId, TYPE, 'UPDATE');
    const edit = () =>
      repository.edit({ patientId: chart.patientId, allergyId: allergy.id, changes: { reaction: 'Angioedema' }, editedById: chart.userId, now: new Date(), audit: update }); // prettier-ignore
    const refute = () =>
      repository.refute({ patientId: chart.patientId, allergyId: allergy.id, notes: null, now: new Date(), refutedById: chart.userId, audit: update }); // prettier-ignore
    const reactivate = () =>
      repository.reactivate({ patientId: chart.patientId, allergyId: allergy.id, reactivatedById: chart.userId, prescribes: true, now: new Date(), audit: update }); // prettier-ignore
    const stored = () =>
      prisma.patientAllergy.findUniqueOrThrow({ where: { id: allergy.id }, select: { reaction: true, refutedAt: true } }); // prettier-ignore

    let allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(edit()).rejects.toThrow(REFUSED);
      await expect(refute()).rejects.toThrow(REFUSED);
      await expect(stored()).resolves.toEqual({ reaction: 'Urticaria', refutedAt: null }); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: con la bitácora abierta, corregir y descartar quedan.
    await edit();
    await refute();
    const changed = await stored();
    expect(changed.reaction).toBe('Angioedema');
    expect(changed.refutedAt).not.toBeNull();

    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(reactivate()).rejects.toThrow(REFUSED);
      expect((await stored()).refutedAt).not.toBeNull();
    } finally {
      await allow();
    }
    await reactivate();
    await expect(stored()).resolves.toMatchObject({ refutedAt: null });
    await expect(rowOf(prisma, allergy.id, 'UPDATE', chart.userId)).resolves.toBe(3); // prettier-ignore
  });
});

describe('EN-319 la fila de bitácora de «sin alergias conocidas» va en su transacción', () => {
  it('EN-319 afirmar: rechazada la fila, no queda la afirmación; sin el rechazo, quedan las dos', async () => {
    const prisma = db();
    const chart = await aChart(prisma);
    const assertion = {
      patientId: chart.patientId,
      assertedById: chart.userId,
      verification: { status: 'CONFIRMED' as const, informant: null },
      audit: auditBy(chart.userId, TYPE, 'CREATE'),
    };

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(allergiesOf(prisma).assertNoKnownAllergies(assertion)).rejects.toThrow(REFUSED); // prettier-ignore
      await expect(prisma.patientAllergyAbsence.count({ where: { patientId: chart.patientId } })).resolves.toBe(0); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo.
    const asserted = await allergiesOf(prisma).assertNoKnownAllergies(assertion); // prettier-ignore
    await expect(rowOf(prisma, asserted.id, 'CREATE', chart.userId)).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 EN-226 descartar y afirmar: rechazada la fila, ni se descarta ni se afirma; sin el rechazo, una fila por alergia descartada y una por la afirmación', async () => {
    const prisma = db();
    const chart = await aChart(prisma);
    const repository = allergiesOf(prisma);
    const first = await repository.record(penicillin(chart));
    const second = await repository.record({ ...penicillin(chart), substanceText: 'Látex' }); // prettier-ignore
    const step = () =>
      repository.refuteAndAssertNoKnownAllergies({
        patientId: chart.patientId,
        allergyIds: [first.id, second.id],
        notes: BULK_REFUTATION_NOTE,
        actorId: chart.userId,
        now: new Date(),
        audit: {
          refutation: auditBy(chart.userId, TYPE, 'UPDATE'),
          assertion: auditBy(chart.userId, TYPE, 'CREATE'),
        },
      });

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(step()).rejects.toThrow(REFUSED);
      await expect(prisma.patientAllergy.count({ where: { patientId: chart.patientId, refutedAt: null } })).resolves.toBe(2); // prettier-ignore
      await expect(prisma.patientAllergyAbsence.count({ where: { patientId: chart.patientId } })).resolves.toBe(0); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: el mismo paso, con la bitácora abierta.
    const { assertion, refutedAllergyIds } = await step();
    expect([...refutedAllergyIds].sort()).toEqual([first.id, second.id].sort());
    await expect(rowOf(prisma, first.id, 'UPDATE', chart.userId)).resolves.toBe(1); // prettier-ignore
    await expect(rowOf(prisma, second.id, 'UPDATE', chart.userId)).resolves.toBe(1); // prettier-ignore
    await expect(rowOf(prisma, assertion.id, 'CREATE', chart.userId)).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 EN-226 retirar: rechazada la fila, la afirmación sigue vigente; sin el rechazo, se retira con su fila, y nada que retirar no deja fila', async () => {
    const prisma = db();
    const chart = await aChart(prisma);
    const repository = allergiesOf(prisma);
    const asserted = await repository.assertNoKnownAllergies({
      verification: { status: 'CONFIRMED', informant: null },
      patientId: chart.patientId,
      assertedById: chart.userId,
      audit: auditBy(chart.userId, TYPE, 'CREATE'),
    });
    const retract = () =>
      repository.retractNoKnownAllergies({ assertionId: asserted.id, patientId: chart.patientId, retractedById: chart.userId, now: new Date(), audit: auditBy(chart.userId, TYPE, 'UPDATE') }); // prettier-ignore
    const retractedAt = async () =>
      (await prisma.patientAllergyAbsence.findUniqueOrThrow({ where: { id: asserted.id } })).retractedAt; // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(retract()).rejects.toThrow(REFUSED);
      await expect(retractedAt()).resolves.toBeNull();
    } finally {
      await allow();
    }

    // Control positivo.
    await expect(retract()).resolves.toBe(true);
    expect(await retractedAt()).not.toBeNull();
    await expect(rowOf(prisma, asserted.id, 'UPDATE', chart.userId)).resolves.toBe(1); // prettier-ignore

    // Ya retirada: no mueve nada y no deja una fila de un acto que no hubo.
    await expect(retract()).resolves.toBe(false);
    await expect(auditRows(prisma, TYPE, 'UPDATE')).resolves.toBe(1);
  });
});

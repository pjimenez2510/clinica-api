import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  planAnnulment,
  planHold,
  planInterruption,
  planResume,
} from '../../src/modules/encounter/domain/encounter-state';
import { PrismaOrderAnnulmentDrafts } from '../../src/modules/orders/infrastructure/prisma-order-annulment-drafts';
import { PrismaPrescriptionAnnulmentDrafts } from '../../src/modules/prescription/infrastructure/prisma-prescription-annulment-drafts';
import { PrismaEncounterExitRepository } from '../../src/modules/encounter/infrastructure/prisma-encounter-exit.repository';
import { contentHashOf } from '../../src/modules/encounter/domain/clinical-note';
import { PrismaClinicalNoteRepository } from '../../src/modules/encounter/infrastructure/prisma-clinical-note.repository';
import { PrismaEncounterRepository } from '../../src/modules/encounter/infrastructure/prisma-encounter.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { appointmentFlowOf } from '../support/appointment-flow';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { auditBy, refuseAuditRowsOf } from './setup/write-audit';

/**
 * EN-319 (D-361 §5) against a real PostgreSQL, for opening an attention and
 * its exits — the paths that waited for `fix/cita-flujo-atencion`. The row of
 * each one is inserted in its own transaction, so a row the base refuses
 * takes the act with it; each refusal is followed by its positive control,
 * the same call with the trail open.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

const TYPE = 'encounter';
const NOTE_TYPE = 'clinical_note';
const REFUSED = /access_audit row refused/;

const encountersOf = (prisma: PrismaClient) =>
  new PrismaEncounterRepository(prisma as unknown as PrismaService);
const exitsOf = (prisma: PrismaClient) =>
  new PrismaEncounterExitRepository(
    prisma as unknown as PrismaService,
    appointmentFlowOf(prisma),
    new PrismaPrescriptionAnnulmentDrafts(),
    new PrismaOrderAnnulmentDrafts(),
  );

async function aClinic(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const opening = () => ({
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
    startedAt: new Date(Date.now() - 3_600_000),
    openedById: practitioner.userId,
    audit: auditBy(practitioner.userId, TYPE),
  });
  return { site, practitioner, patient, opening };
}

const statusOf = async (prisma: PrismaClient, id: string) =>
  (
    await prisma.encounter.findUniqueOrThrow({
      where: { id },
      select: { status: true },
    })
  ).status;

describe('EN-319 la fila de bitácora de abrir y salir de la atención va en su transacción', () => {
  it('EN-319 abrir: rechazada la fila, no queda atención; sin el rechazo, quedan la atención y su fila', async () => {
    const prisma = db();
    const clinic = await aClinic(prisma);

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(encountersOf(prisma).open(clinic.opening())).rejects.toThrow(
        REFUSED,
      );
      await expect(prisma.encounter.count()).resolves.toBe(0);
    } finally {
      await allow();
    }

    const opened = await encountersOf(prisma).open(clinic.opening());
    await expect(
      prisma.accessAudit.count({
        where: { resourceType: TYPE, resourceId: opened.id, action: 'CREATE' },
      }),
    ).resolves.toBe(1);
  });

  it('EN-319 poner en espera y reanudar: rechazada la fila, la atención no cambia; sin el rechazo, cambia', async () => {
    const prisma = db();
    const clinic = await aClinic(prisma);
    const { id } = await encountersOf(prisma).open(clinic.opening());
    const query = { encounterId: id, sites: [clinic.site.id] };
    const update = auditBy(clinic.practitioner.userId, TYPE, 'UPDATE');
    const hold = () =>
      exitsOf(prisma).hold(query, (current) => planHold({ from: current.status, reason: 'Va a laboratorio', now: new Date() }), clinic.practitioner.userId, update); // prettier-ignore
    const resume = () =>
      exitsOf(prisma).resume(query, (current) => planResume({ from: current.status, now: new Date() }), clinic.practitioner.userId, update); // prettier-ignore

    let allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(hold()).rejects.toThrow(REFUSED);
      await expect(statusOf(prisma, id)).resolves.toBe('OPEN');
    } finally {
      await allow();
    }
    await hold();
    await expect(statusOf(prisma, id)).resolves.toBe('ON_HOLD');

    allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(resume()).rejects.toThrow(REFUSED);
      await expect(statusOf(prisma, id)).resolves.toBe('ON_HOLD');
    } finally {
      await allow();
    }
    await resume();
    await expect(statusOf(prisma, id)).resolves.toBe('OPEN');
    await expect(
      prisma.accessAudit.count({
        where: { resourceType: TYPE, resourceId: id, action: 'UPDATE' },
      }),
    ).resolves.toBe(2);
  });

  it('EN-319 anular: rechazada la fila, la atención sigue abierta; sin el rechazo, queda anulada con su fila', async () => {
    const prisma = db();
    const clinic = await aClinic(prisma);
    const { id } = await encountersOf(prisma).open(clinic.opening());
    const annul = () =>
      exitsOf(prisma).annul(
        { encounterId: id, sites: [clinic.site.id] },
        (current) => ({
          ...planAnnulment({ from: current.status, endedAt: current.endedAt, reason: 'Se abrió a otro paciente', now: new Date() }), // prettier-ignore
          substituteReason: null,
        }),
        { userId: clinic.practitioner.userId, practitionerId: clinic.practitioner.id }, // prettier-ignore
        auditBy(clinic.practitioner.userId, TYPE, 'UPDATE'),
      );

    const allow = await refuseAuditRowsOf(owner(), TYPE);
    try {
      await expect(annul()).rejects.toThrow(REFUSED);
      await expect(statusOf(prisma, id)).resolves.toBe('OPEN');
    } finally {
      await allow();
    }
    await annul();
    await expect(statusOf(prisma, id)).resolves.toBe('ENTERED_IN_ERROR');
  });

  it('EN-319 interrumpir: rechazada la fila de la nota, ni se firma el borrador ni se interrumpe; sin el rechazo, quedan la atención, la nota y sus filas', async () => {
    const prisma = db();
    const clinic = await aClinic(prisma);
    const { id } = await encountersOf(prisma).open(clinic.opening());
    const draft = await new PrismaClinicalNoteRepository(
      prisma as unknown as PrismaService,
      appointmentFlowOf(prisma),
    ).createDraft({
      encounterId: id,
      formCode: '005',
      formVersion: '1',
      templateId: null,
      content: { evolucion: 'Paciente estable' },
      authorId: clinic.practitioner.id,
      authorUserId: clinic.practitioner.userId,
      sites: [clinic.site.id],
      audit: auditBy(clinic.practitioner.userId, NOTE_TYPE),
    });
    const discontinue = () =>
      exitsOf(prisma).discontinue(
        { encounterId: id, sites: [clinic.site.id] },
        (current) => ({
          ...planInterruption({ from: current.status, reason: 'Urgencia en sala', origin: 'ESTABLISHMENT', now: new Date() }), // prettier-ignore
          substituteReason: null,
        }),
        {
          authorId: clinic.practitioner.id,
          sign: ({ content }) => {
            const signedAt = new Date();
            const signed = content as Readonly<Record<string, unknown>>;
            return { signedById: clinic.practitioner.id, signedAt, content: signed, contentHash: contentHashOf({ content: signed, signedById: clinic.practitioner.id, signedAt }) }; // prettier-ignore
          },
        },
        clinic.practitioner.userId,
        {
          encounter: auditBy(clinic.practitioner.userId, TYPE, 'UPDATE'),
          note: { userId: clinic.practitioner.userId, resourceType: NOTE_TYPE },
        },
      );

    const allow = await refuseAuditRowsOf(owner(), NOTE_TYPE);
    try {
      await expect(discontinue()).rejects.toThrow(REFUSED);
      await expect(statusOf(prisma, id)).resolves.toBe('OPEN');
      await expect(
        prisma.clinicalNote.findUniqueOrThrow({ where: { id: draft.id } }),
      ).resolves.toMatchObject({ status: 'DRAFT' });
    } finally {
      await allow();
    }

    await discontinue();
    await expect(statusOf(prisma, id)).resolves.toBe('DISCONTINUED');
    await expect(
      prisma.accessAudit.findMany({
        where: { action: 'UPDATE' },
        orderBy: { id: 'asc' },
        select: { resourceType: true, resourceId: true },
      }),
    ).resolves.toEqual([
      { resourceType: TYPE, resourceId: id },
      { resourceType: NOTE_TYPE, resourceId: draft.id },
    ]);
  });
});

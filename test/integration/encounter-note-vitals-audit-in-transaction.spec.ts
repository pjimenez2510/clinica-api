import { appointmentFlowOf } from '../support/appointment-flow';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  contentHashOf,
  type NoteContent,
} from '../../src/modules/encounter/domain/clinical-note';
import type { SignaturePlan } from '../../src/modules/encounter/domain/clinical-note.repository';
import { PrismaClinicalNoteRepository } from '../../src/modules/encounter/infrastructure/prisma-clinical-note.repository';
import { PrismaEncounterRepository } from '../../src/modules/encounter/infrastructure/prisma-encounter.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  auditBy,
  auditRows,
  refuseAuditRowsOf,
  openAudit,
} from './setup/write-audit';
import {
  answerScreening,
  createDiagnosis,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * EN-319 (D-361 §5) against a real PostgreSQL, for the clinical note and the
 * vital signs: the trail row of each write is inserted in the write's own
 * transaction, so a row the base refuses takes the write with it. A double
 * cannot show that — only a refusal by the base can, which is what
 * `refuseAuditRowsOf` provokes. Each case is followed by its positive
 * control: the same call, with the trail open, writes both.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

const NOTE_TYPE = 'clinical_note';
const VITALS_TYPE = 'encounter_vitals';
const REFUSED = /access_audit row refused/;

const COMPLETE_002: NoteContent = {
  motivoConsulta: 'Dolor abdominal de dos días',
  antecedentes: 'Sin antecedentes patológicos de importancia',
  enfermedadActual: 'Dolor en epigastrio, sin irradiación',
  revisionOrganosSistemas: 'Resto de sistemas sin particularidades',
  examenFisico: 'Abdomen blando, doloroso a la palpación',
  planTratamiento: 'Dieta blanda y control en 72 horas',
};

const notesOf = (prisma: PrismaClient) =>
  new PrismaClinicalNoteRepository(
    prisma as unknown as PrismaService,
    appointmentFlowOf(prisma),
  );

const encountersOf = (prisma: PrismaClient) =>
  new PrismaEncounterRepository(prisma as unknown as PrismaService);

/** An open attention, classified, with a diagnosis and block F answered. */
async function anAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await encountersOf(prisma).open({
    audit: openAudit(),
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
    startedAt: new Date(Date.now() - 3_600_000),
    careModality: 'MORBIDITY',
    visitSequence: 'FIRST_TIME',
  });
  await createDiagnosis(prisma, encounter.id, 'J00');
  await answerScreening(prisma, encounter.id, practitioner.id);
  return { site, practitioner, encounter };
}

type Attention = Awaited<ReturnType<typeof anAttention>>;

function newDraft(ids: Attention) {
  return {
    encounterId: ids.encounter.id,
    formCode: '002',
    formVersion: '1',
    templateId: null,
    content: COMPLETE_002,
    authorId: ids.practitioner.id,
    authorUserId: ids.practitioner.userId,
    sites: [ids.site.id],
    audit: auditBy(ids.practitioner.userId, NOTE_TYPE),
  };
}

function aWrite(ids: Attention, noteId: string, action: 'CREATE' | 'UPDATE') {
  return {
    encounterId: ids.encounter.id,
    noteId,
    sites: [ids.site.id],
    audit: auditBy(ids.practitioner.userId, NOTE_TYPE, action),
  };
}

/** The signature that discharges, as the service plans it. */
function discharging(
  ids: Attention,
  content: NoteContent,
  extra: Partial<SignaturePlan> = {},
): SignaturePlan {
  const signedAt = new Date();
  return {
    signedById: ids.practitioner.id,
    signedAt,
    content,
    contentHash: contentHashOf({ content, signedById: ids.practitioner.id, signedAt }), // prettier-ignore
    dischargesTheEncounter: true,
    dischargeCondition: 'ALIVE',
    ...extra,
  };
}

/** Exactly one trail row of this resource, action and author. */
function rowOf(
  prisma: PrismaClient,
  resourceType: string,
  resourceId: string,
  action: string,
  userId: string,
) {
  return prisma.accessAudit.count({
    where: { resourceType, resourceId, action, userId },
  });
}

describe('EN-319 la fila de bitácora de la nota clínica va en su transacción', () => {
  it('EN-319 abrir la nota: si la base rechaza la fila, no queda borrador; sin el rechazo, quedan los dos', async () => {
    const prisma = db();
    const ids = await anAttention(prisma);

    const allow = await refuseAuditRowsOf(owner(), NOTE_TYPE);
    try {
      await expect(notesOf(prisma).createDraft(newDraft(ids))).rejects.toThrow(REFUSED); // prettier-ignore
      await expect(prisma.clinicalNote.count({ where: { encounterId: ids.encounter.id } })).resolves.toBe(0); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: la misma apertura, con la bitácora abierta.
    const note = await notesOf(prisma).createDraft(newDraft(ids));
    await expect(prisma.clinicalNote.count({ where: { encounterId: ids.encounter.id } })).resolves.toBe(1); // prettier-ignore
    await expect(rowOf(prisma, NOTE_TYPE, note.id, 'CREATE', ids.practitioner.userId)).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 guardar el borrador: rechazada la fila, el contenido y la revisión no cambian; sin el rechazo, cambian', async () => {
    const prisma = db();
    const ids = await anAttention(prisma);
    const note = await notesOf(prisma).createDraft(newDraft(ids));
    const rewritten = { ...COMPLETE_002, planTratamiento: 'Omeprazol 20 mg' };
    const save = () =>
      notesOf(prisma).updateDraft(aWrite(ids, note.id, 'UPDATE'), rewritten, () => undefined); // prettier-ignore
    const stored = () =>
      prisma.clinicalNote.findUniqueOrThrow({ where: { id: note.id }, select: { content: true, revision: true } }); // prettier-ignore

    const allow = await refuseAuditRowsOf(owner(), NOTE_TYPE);
    try {
      await expect(save()).rejects.toThrow(REFUSED);
      await expect(stored()).resolves.toEqual({ content: COMPLETE_002, revision: note.revision }); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo.
    const saved = await save();
    expect(saved.content).toEqual(rewritten);
    expect(saved.revision).toBeGreaterThan(note.revision);
    await expect(rowOf(prisma, NOTE_TYPE, note.id, 'UPDATE', ids.practitioner.userId)).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 EN-313 firmar el alta que corrige la clasificación: rechazada la fila de la nota o la de la atención, no queda firma, ni alta, ni corrección; sin el rechazo, quedan las dos filas', async () => {
    const prisma = db();
    const ids = await anAttention(prisma);
    const note = await notesOf(prisma).createDraft(newDraft(ids));
    // The attention says FIRST_TIME: SUBSEQUENT at the signature corrects it.
    const sign = () =>
      notesOf(prisma).sign(aWrite(ids, note.id, 'UPDATE'), (draft) =>
        discharging(ids, draft.content, {
          classification: { visitSequence: 'SUBSEQUENT', careModality: 'MORBIDITY', byUserId: ids.practitioner.userId }, // prettier-ignore
          correctionAudit: { ...auditBy(ids.practitioner.userId, 'encounter', 'UPDATE'), resourceId: ids.encounter.id }, // prettier-ignore
        }),
      );
    const unchanged = async () => {
      await expect(prisma.clinicalNote.findUniqueOrThrow({ where: { id: note.id } })).resolves.toMatchObject({ status: 'DRAFT', signedAt: null }); // prettier-ignore
      await expect(prisma.encounter.findUniqueOrThrow({ where: { id: ids.encounter.id } })).resolves.toMatchObject({ status: 'OPEN', endedAt: null, visitSequence: 'FIRST_TIME', correctedById: null }); // prettier-ignore
    };

    for (const refused of [NOTE_TYPE, 'encounter']) {
      const allow = await refuseAuditRowsOf(owner(), refused);
      try {
        await expect(sign()).rejects.toThrow(REFUSED);
        await unchanged();
      } finally {
        await allow();
      }
    }

    // Control positivo: la misma firma, con la bitácora abierta.
    const signed = await sign();
    expect(signed.status).toBe('SIGNED');
    await expect(prisma.encounter.findUniqueOrThrow({ where: { id: ids.encounter.id } })).resolves.toMatchObject({ status: 'DISCHARGED', visitSequence: 'SUBSEQUENT' }); // prettier-ignore
    await expect(rowOf(prisma, NOTE_TYPE, note.id, 'UPDATE', ids.practitioner.userId)).resolves.toBe(1); // prettier-ignore
    await expect(rowOf(prisma, 'encounter', ids.encounter.id, 'UPDATE', ids.practitioner.userId)).resolves.toBe(1); // prettier-ignore
  });

  it('EN-319 enmendar y retractar: rechazada la fila, la versión firmada sigue vigente y sin sustituta; sin el rechazo, cambian', async () => {
    const prisma = db();
    const ids = await anAttention(prisma);
    const draft = await notesOf(prisma).createDraft(newDraft(ids));
    const signed = await notesOf(prisma).sign(
      aWrite(ids, draft.id, 'UPDATE'),
      (note) => discharging(ids, note.content),
    );
    const corrected = { ...COMPLETE_002, planTratamiento: 'Dieta absoluta' };
    const amend = () =>
      notesOf(prisma).amend(aWrite(ids, signed.id, 'CREATE'), (previous) => ({
        chainId: previous.chainId,
        version: previous.version + 1,
        supersedesId: previous.id,
        amendmentReason: 'Plan mal transcrito',
        formCode: previous.formCode,
        formVersion: previous.formVersion,
        templateId: previous.templateId,
        content: corrected,
        authorId: ids.practitioner.id,
        signature: { ...discharging(ids, corrected), dischargesTheEncounter: false, dischargeCondition: null }, // prettier-ignore
      }));
    const statusOf = async (id: string) =>
      (await prisma.clinicalNote.findUniqueOrThrow({ where: { id } })).status;

    let allow = await refuseAuditRowsOf(owner(), NOTE_TYPE);
    try {
      await expect(amend()).rejects.toThrow(REFUSED);
      await expect(statusOf(signed.id)).resolves.toBe('SIGNED');
      await expect(prisma.clinicalNote.count({ where: { chainId: signed.chainId } })).resolves.toBe(1); // prettier-ignore
    } finally {
      await allow();
    }

    // Control positivo: la misma enmienda queda, con su fila de alta.
    const amended = await amend();
    await expect(statusOf(signed.id)).resolves.toBe('SUPERSEDED');
    await expect(rowOf(prisma, NOTE_TYPE, amended.id, 'CREATE', ids.practitioner.userId)).resolves.toBe(1); // prettier-ignore

    const retract = () =>
      notesOf(prisma).retract(aWrite(ids, amended.id, 'UPDATE'), () => undefined); // prettier-ignore
    allow = await refuseAuditRowsOf(owner(), NOTE_TYPE);
    try {
      await expect(retract()).rejects.toThrow(REFUSED);
      await expect(statusOf(amended.id)).resolves.toBe('SIGNED');
    } finally {
      await allow();
    }

    // Control positivo.
    await retract();
    await expect(statusOf(amended.id)).resolves.toBe('ENTERED_IN_ERROR');
    await expect(rowOf(prisma, NOTE_TYPE, amended.id, 'UPDATE', ids.practitioner.userId)).resolves.toBe(1); // prettier-ignore
  });
});

describe('EN-319 la fila de bitácora de los signos vitales va en su transacción', () => {
  it('EN-319 tomar y corregir los signos: rechazada la fila, no queda toma ni corrección; sin el rechazo, quedan con su fila', async () => {
    const prisma = db();
    const ids = await anAttention(prisma);
    const query = { encounterId: ids.encounter.id, sites: [ids.site.id] };
    const author = ids.practitioner.userId;
    const save = (temperatureC: number, action: 'CREATE' | 'UPDATE') =>
      encountersOf(prisma).saveVitals(query, { weightKg: 68, temperatureC }, author, { mayCorrectAfterDischarge: false }, auditBy(author, VITALS_TYPE, action)); // prettier-ignore
    const temperature = async () => {
      const row = await prisma.encounterVitals.findUnique({ where: { encounterId: ids.encounter.id } }); // prettier-ignore
      return row === null ? null : Number(row.temperatureC);
    };

    let allow = await refuseAuditRowsOf(owner(), VITALS_TYPE);
    try {
      await expect(save(37.8, 'CREATE')).rejects.toThrow(REFUSED);
      await expect(temperature()).resolves.toBeNull();
    } finally {
      await allow();
    }

    // Control positivo: la misma toma, con la bitácora abierta.
    await save(37.8, 'CREATE');
    await expect(temperature()).resolves.toBe(37.8);
    await expect(rowOf(prisma, VITALS_TYPE, ids.encounter.id, 'CREATE', author)).resolves.toBe(1); // prettier-ignore

    allow = await refuseAuditRowsOf(owner(), VITALS_TYPE);
    try {
      await expect(save(36.6, 'UPDATE')).rejects.toThrow(REFUSED);
      await expect(temperature()).resolves.toBe(37.8);
    } finally {
      await allow();
    }

    // Control positivo.
    await save(36.6, 'UPDATE');
    await expect(temperature()).resolves.toBe(36.6);
    await expect(auditRows(prisma, VITALS_TYPE)).resolves.toBe(2);
  });
});

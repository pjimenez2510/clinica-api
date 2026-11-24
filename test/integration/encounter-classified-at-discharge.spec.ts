import type { PrismaClient } from '@prisma/client';
import { appointmentFlowOf } from '../support/appointment-flow';
import { describe, expect, it } from 'vitest';

import { PrismaClinicalCodingRepository } from '../../src/modules/encounter/infrastructure/prisma-clinical-coding.repository';
import { PrismaClinicalNoteRepository } from '../../src/modules/encounter/infrastructure/prisma-clinical-note.repository';
import { PrismaEncounterRepository } from '../../src/modules/encounter/infrastructure/prisma-encounter.repository';
import {
  contentHashOf,
  type NoteContent,
} from '../../src/modules/encounter/domain/clinical-note';
import type { ClassificationAtSigning } from '../../src/modules/encounter/domain/clinical-note.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { extractDatabaseProblem } from '../../src/shared/http/database-problem';
import '../../src/modules/encounter/infrastructure/encounter.constraints';

import { useDatabase } from './setup/database';
import { auditBy, openAudit } from './setup/write-audit';
import {
  answerScreening,
  createDiagnosis,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * EN-313 (D-306 §3, D-307 §10), against a real PostgreSQL.
 *
 * The attention opens without «primera vez o subsecuente» and «prevención o
 * morbilidad», and `encounter_discharge_is_classified` demands both of any
 * `DISCHARGED` or `COMPLETED` row. A double cannot say that the CHECK exists,
 * nor that filling an empty column at the signature is not taken for a
 * correction by `trg_encounter_record_version` — only the database can.
 *
 * Every refusal goes with its positive control on the same path.
 */
const db = useDatabase();

const COMPLETE_002: NoteContent = {
  motivoConsulta: 'Dolor abdominal de dos días',
  antecedentes: 'Sin antecedentes patológicos de importancia',
  enfermedadActual: 'Dolor en epigastrio, sin irradiación',
  revisionOrganosSistemas: 'Resto de sistemas sin particularidades',
  examenFisico: 'Abdomen blando, doloroso a la palpación',
  planTratamiento: 'Dieta blanda y control en 72 horas',
};

const encountersOf = (prisma: PrismaClient) =>
  new PrismaEncounterRepository(prisma as unknown as PrismaService);
const codingOf = (prisma: PrismaClient) =>
  new PrismaClinicalCodingRepository(prisma as unknown as PrismaService);
const notesOf = (prisma: PrismaClient) =>
  new PrismaClinicalNoteRepository(
    prisma as unknown as PrismaService,
    appointmentFlowOf(prisma),
  );

/** An hour ago: the attention started before it is discharged, never typed. */
const anHourAgo = () => new Date(Date.now() - 60 * 60_000);

/** EN-313. An attention opened the way nursing opens it: nothing classified. */
async function anUnclassifiedAttention(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const encounter = await encountersOf(prisma).open({
    audit: openAudit(),
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
    startedAt: anHourAgo(),
  });
  return { site, practitioner, patient, encounter };
}

/** The same attention with what signing the 002 needs besides the classification. */
async function aSignableDraft(prisma: PrismaClient) {
  const opened = await anUnclassifiedAttention(prisma);
  const { site, practitioner, encounter } = opened;
  await createDiagnosis(prisma, encounter.id, 'J00');
  await answerScreening(prisma, encounter.id, practitioner.id);
  const note = await notesOf(prisma).createDraft({
    encounterId: encounter.id,
    formCode: '002',
    formVersion: '1',
    templateId: null,
    content: COMPLETE_002,
    authorId: practitioner.id,
    authorUserId: practitioner.userId,
    audit: auditBy(practitioner.userId, 'clinical_note'),
    sites: [site.id],
  });
  return { ...opened, note };
}

/** Signs the draft through the adapter, discharging, with what the body brought. */
function signDischarging(
  prisma: PrismaClient,
  ids: Awaited<ReturnType<typeof aSignableDraft>>,
  classification?: ClassificationAtSigning,
) {
  const signedAt = new Date();
  return notesOf(prisma).sign(
    {
      encounterId: ids.encounter.id,
      noteId: ids.note.id,
      sites: [ids.site.id],
      audit: auditBy(ids.practitioner.userId, 'clinical_note', 'UPDATE'),
    },
    (note) => ({
      signedById: ids.practitioner.id,
      signedAt,
      content: note.content,
      contentHash: contentHashOf({
        content: note.content,
        signedById: ids.practitioner.id,
        signedAt,
      }),
      dischargesTheEncounter: true,
      dischargeCondition: 'ALIVE',
      classification,
    }),
  );
}

describe('EN-313 la atención se abre sin clasificar y el alta la exige', () => {
  it('EN-313 una atención abierta entra sin primera vez ni modalidad, y las dos quedan vacías', async () => {
    const prisma = db();
    const { encounter } = await anUnclassifiedAttention(prisma);

    const row = await prisma.encounter.findUniqueOrThrow({
      where: { id: encounter.id },
      select: { status: true, visitSequence: true, careModality: true },
    });
    expect(row).toEqual({
      status: 'OPEN',
      visitSequence: null,
      careModality: null,
    });
    expect(encounter.visitSequence).toBeNull();
    expect(encounter.careModality).toBeNull();
  });

  it('EN-313 la base rechaza el alta sin las dos, o con una sola, con encounter_discharge_is_classified, y la admite con las dos', async () => {
    const prisma = db();
    const { encounter } = await anUnclassifiedAttention(prisma);
    const discharge = {
      status: 'DISCHARGED' as const,
      endedAt: new Date(),
      dischargeCondition: 'ALIVE' as const,
    };

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: discharge,
      }),
    ).rejects.toThrow(/encounter_discharge_is_classified/);

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { ...discharge, visitSequence: 'FIRST_TIME' },
      }),
    ).rejects.toThrow(/encounter_discharge_is_classified/);

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { ...discharge, careModality: 'MORBIDITY' },
      }),
    ).rejects.toThrow(/encounter_discharge_is_classified/);

    // Positive control: the very same update, with both, is admitted.
    const discharged = await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        ...discharge,
        visitSequence: 'FIRST_TIME',
        careModality: 'MORBIDITY',
      },
    });
    expect(discharged.status).toBe('DISCHARGED');
  });

  it('EN-313 la atención interrumpida no da el alta y no las pide: DISCONTINUED entra sin clasificar', async () => {
    const prisma = db();
    const { encounter, practitioner } = await anUnclassifiedAttention(prisma);
    const at = new Date();

    const interrupted = await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'DISCONTINUED',
        endedAt: at,
        discontinuedReason: 'Urgencia en otra sala',
        discontinuedOrigin: 'ESTABLISHMENT',
        discontinuedById: practitioner.userId,
        discontinuedAt: at,
      },
    });
    expect(interrupted).toMatchObject({
      status: 'DISCONTINUED',
      visitSequence: null,
      careModality: null,
    });
  });

  it('EN-313 una atención cerrada no se puede dejar sin clasificar después del alta', async () => {
    const prisma = db();
    const { encounter } = await anUnclassifiedAttention(prisma);
    const corrector = await createUser(prisma);
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'DISCHARGED',
        endedAt: new Date(),
        dischargeCondition: 'ALIVE',
        visitSequence: 'SUBSEQUENT',
        careModality: 'PREVENTION',
      },
    });

    // Positive control: a stamped correction to another value is admitted.
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        visitSequence: 'FIRST_TIME',
        correctedById: corrector.id,
        correctedAt: new Date(),
      },
    });

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: {
          visitSequence: null,
          correctedById: corrector.id,
          correctedAt: new Date(Date.now() + 1000),
        },
      }),
    ).rejects.toThrow(/encounter_discharge_is_classified/);
  });

  it('EN-313 clasificar por primera vez no es una corrección: sin sello y sin versión; cambiar lo dicho sí lo es', async () => {
    const prisma = db();
    const { encounter } = await anUnclassifiedAttention(prisma);

    // First classification: no stamp, and the trigger lets it through.
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { visitSequence: 'FIRST_TIME', careModality: 'MORBIDITY' },
    });
    expect(
      await prisma.recordVersion.count({
        where: { resourceType: 'encounter', resourceId: encounter.id },
      }),
    ).toBe(0);

    // Positive control that the trigger is still there: changing a stated
    // value without a stamp is refused as before (EN-215).
    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { visitSequence: 'SUBSEQUENT' },
      }),
    ).rejects.toThrow(/record_version_change_is_stamped/);
  });

  it('EN-313 el primer relleno sin sello sólo vale en una atención viva: en una interrumpida es una corrección', async () => {
    const prisma = db();
    const live = await anUnclassifiedAttention(prisma);
    const { encounter, practitioner } = await anUnclassifiedAttention(prisma);
    const at = new Date();
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status: 'DISCONTINUED',
        endedAt: at,
        discontinuedReason: 'Urgencia en otra sala',
        discontinuedOrigin: 'ESTABLISHMENT',
        discontinuedById: practitioner.userId,
        discontinuedAt: at,
      },
    });

    // Positive control: on the OPEN attention the same unstamped fill passes.
    await prisma.encounter.update({
      where: { id: live.encounter.id },
      data: { visitSequence: 'FIRST_TIME' },
    });

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { visitSequence: 'FIRST_TIME' },
      }),
    ).rejects.toThrow(/record_version_change_is_stamped/);

    // And stamped, it is a correction like any other: it passes and versions.
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        visitSequence: 'FIRST_TIME',
        correctedById: practitioner.userId,
        correctedAt: new Date(),
      },
    });
    expect(
      await prisma.recordVersion.count({
        where: { resourceType: 'encounter', resourceId: encounter.id },
      }),
    ).toBe(1);
  });

  it('EN-313 vaciar un valor ya dicho en una atención abierta exige sello, y deja versión', async () => {
    const prisma = db();
    const { encounter, practitioner } = await anUnclassifiedAttention(prisma);
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { visitSequence: 'FIRST_TIME', careModality: 'MORBIDITY' },
    });

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { careModality: null },
      }),
    ).rejects.toThrow(/record_version_change_is_stamped/);

    // Positive control: the same emptying, stamped, passes and is versioned.
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        careModality: null,
        correctedById: practitioner.userId,
        correctedAt: new Date(),
      },
    });
    const row = await prisma.encounter.findUniqueOrThrow({
      where: { id: encounter.id },
      select: { careModality: true, visitSequence: true },
    });
    expect(row).toEqual({ careModality: null, visitSequence: 'FIRST_TIME' });
    expect(
      await prisma.recordVersion.count({
        where: { resourceType: 'encounter', resourceId: encounter.id },
      }),
    ).toBe(1);
  });

  it('EN-313 encounter_reported_is_classified: una atención sin clasificar no se reporta; clasificada, sí', async () => {
    const prisma = db();
    const { encounter } = await anUnclassifiedAttention(prisma);

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { reportedAt: new Date() },
      }),
    ).rejects.toThrow(/encounter_reported_is_classified/);
    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: { visitSequence: 'FIRST_TIME', reportedAt: new Date() },
      }),
    ).rejects.toThrow(/encounter_reported_is_classified/);

    // Positive control: with both, the same report is admitted.
    const reported = await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        visitSequence: 'FIRST_TIME',
        careModality: 'MORBIDITY',
        reportedAt: new Date(),
      },
    });
    expect(reported.reportedAt).not.toBeNull();
  });

  it('EN-313 EN-215 trg_encounter_coding_correction_admits conserva su condición: la reportada no admite cambio, ni con sello', async () => {
    const prisma = db();
    const { encounter, practitioner } = await anUnclassifiedAttention(prisma);
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { visitSequence: 'FIRST_TIME', careModality: 'MORBIDITY' },
    });

    // Positive control: before the report, a stamped change is admitted.
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        visitSequence: 'SUBSEQUENT',
        correctedById: practitioner.userId,
        correctedAt: new Date(),
      },
    });
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { reportedAt: new Date() },
    });

    await expect(
      prisma.encounter.update({
        where: { id: encounter.id },
        data: {
          visitSequence: 'FIRST_TIME',
          correctedById: practitioner.userId,
          correctedAt: new Date(Date.now() + 1000),
        },
      }),
    ).rejects.toThrow(/encounter_reported/);
  });

  it('EN-313 EN-215 la corrección de la codificación las fija antes de firmar sin sello; cambiar lo fijado deja sello y versión', async () => {
    const prisma = db();
    const { site, encounter, practitioner } =
      await anUnclassifiedAttention(prisma);
    const authority = {
      editedById: practitioner.userId,
      mayCorrectAfterDischarge: true,
      sites: [site.id],
      audit: auditBy(practitioner.userId, 'encounter', 'UPDATE'),
    };

    const fixed = await codingOf(prisma).correctEncounterCoding({
      encounterId: encounter.id,
      visitSequence: 'FIRST_TIME',
      careModality: 'MORBIDITY',
      ...authority,
    });
    expect(fixed).toMatchObject({
      visitSequence: 'FIRST_TIME',
      careModality: 'MORBIDITY',
    });
    const first = await prisma.encounter.findUniqueOrThrow({
      where: { id: encounter.id },
      select: { correctedById: true },
    });
    expect(first.correctedById).toBeNull();

    // Positive control: the same path, over a stated value, is a correction.
    await codingOf(prisma).correctEncounterCoding({
      encounterId: encounter.id,
      visitSequence: 'SUBSEQUENT',
      ...authority,
    });
    const second = await prisma.encounter.findUniqueOrThrow({
      where: { id: encounter.id },
      select: { correctedById: true, visitSequence: true },
    });
    expect(second).toEqual({
      correctedById: practitioner.userId,
      visitSequence: 'SUBSEQUENT',
    });
    expect(
      await prisma.recordVersion.count({
        where: { resourceType: 'encounter', resourceId: encounter.id },
      }),
    ).toBe(1);
  });

  it('EN-313 la firma que da el alta escribe las dos en la misma transacción y no deja sello de corrección', async () => {
    const prisma = db();
    const draft = await aSignableDraft(prisma);

    const signed = await signDischarging(prisma, draft, {
      visitSequence: 'SUBSEQUENT',
      careModality: 'PREVENTION',
      byUserId: draft.practitioner.userId,
    });

    expect(signed.status).toBe('SIGNED');
    const row = await prisma.encounter.findUniqueOrThrow({
      where: { id: draft.encounter.id },
      select: {
        status: true,
        visitSequence: true,
        careModality: true,
        correctedById: true,
        correctedAt: true,
      },
    });
    expect(row).toEqual({
      status: 'DISCHARGED',
      visitSequence: 'SUBSEQUENT',
      careModality: 'PREVENTION',
      correctedById: null,
      correctedAt: null,
    });
  });

  it('EN-313 la firma que da el alta sin las dos la rechaza la base aunque el servicio no lo hubiera visto, y la nota sigue en borrador', async () => {
    const prisma = db();
    const draft = await aSignableDraft(prisma);

    const refusal = await signDischarging(prisma, draft).catch(
      (error: unknown) => error,
    );
    expect(String(refusal)).toMatch(/encounter_discharge_is_classified/);
    expect(extractDatabaseProblem(refusal)).toMatchObject({
      code: 'VISIT_CLASSIFICATION_REQUIRED',
      errors: [expect.objectContaining({ field: 'visitSequence' })],
    });

    const note = await prisma.clinicalNote.findUniqueOrThrow({
      where: { id: draft.note.id },
      select: { status: true },
    });
    expect(note.status).toBe('DRAFT');

    // Positive control: the same signature with both goes through.
    const signed = await signDischarging(prisma, draft, {
      visitSequence: 'FIRST_TIME',
      careModality: 'MORBIDITY',
      byUserId: draft.practitioner.userId,
    });
    expect(signed.status).toBe('SIGNED');
  });

  it('EN-313 si la firma cambia lo que ya estaba dicho, es una corrección: sello de quien firma y versión anterior', async () => {
    const prisma = db();
    const draft = await aSignableDraft(prisma);
    await prisma.encounter.update({
      where: { id: draft.encounter.id },
      data: { visitSequence: 'FIRST_TIME', careModality: 'MORBIDITY' },
    });

    await signDischarging(prisma, draft, {
      visitSequence: 'SUBSEQUENT',
      careModality: 'MORBIDITY',
      byUserId: draft.practitioner.userId,
    });

    const row = await prisma.encounter.findUniqueOrThrow({
      where: { id: draft.encounter.id },
      select: {
        visitSequence: true,
        careModality: true,
        correctedById: true,
      },
    });
    expect(row).toEqual({
      visitSequence: 'SUBSEQUENT',
      careModality: 'MORBIDITY',
      correctedById: draft.practitioner.userId,
    });
    expect(
      await prisma.recordVersion.count({
        where: { resourceType: 'encounter', resourceId: draft.encounter.id },
      }),
    ).toBe(1);
  });
});

import { randomUUID } from 'node:crypto';

import { appointmentFlowOf } from '../support/appointment-flow';
import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaClinicalHistoryReader } from '../../src/modules/clinical-record/infrastructure/prisma-clinical-history.reader';
import { contentHashOf } from '../../src/modules/encounter/domain/clinical-note';
import { PrismaClinicalNoteRepository } from '../../src/modules/encounter/infrastructure/prisma-clinical-note.repository';
import { PrismaEncounterRepository } from '../../src/modules/encounter/infrastructure/prisma-encounter.repository';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { auditBy, openAudit } from './setup/write-audit';
import {
  answerScreening,
  createDiagnosis,
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * AS-205, AS-467 (revisión clínica) against PostgreSQL: since Signos no
 * longer takes the reason, the history reads it from the note's
 * `motivoConsulta` —its latest version—, and from the taking only for the
 * attentions from before.
 */
const db = useDatabase();
const DAY = 86_400_000;

async function scene(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const attention = (daysAgo: number) =>
    createEncounter(prisma, { siteId: site.id, practitionerId: practitioner.id, patientId: patient.id, startedAt: new Date(Date.now() - daysAgo * DAY) }); // prettier-ignore
  const note = (encounterId: string, motivoConsulta: string) => {
    const id = randomUUID();
    return prisma.clinicalNote.create({
      data: { id, chainId: id, encounterId, formCode: '002', formVersion: '1', content: { motivoConsulta }, authorId: practitioner.id }, // prettier-ignore
    });
  };
  const taking = (encounterId: string, presentingComplaint: string) =>
    prisma.encounterVitals.create({ data: { encounterId, weightKg: 70, presentingComplaint, recordedById: practitioner.userId } }); // prettier-ignore
  return { patient, attention, note, taking };
}

describe('el motivo de cada visita en la historia (AS-205, AS-467)', () => {
  it('AS-467 AS-205 the reason of a visit is the note’s; the taking’s only for an attention from before, with no note reason', async () => {
    const prisma = db();
    const { patient, attention, note, taking } = await scene(prisma);
    const reader = new PrismaClinicalHistoryReader(prisma as unknown as PrismaService); // prettier-ignore

    const fresh = await attention(1);
    await note(fresh.id, 'Control de la tiroides');
    const both = await attention(2);
    await note(both.id, 'Tos y fiebre');
    await taking(both.id, 'Tos');
    const old = await attention(30);
    await taking(old.id, 'Dolor de cabeza');
    const blank = await attention(40);
    await note(blank.id, '  ');
    await taking(blank.id, 'Mareo');
    const nothing = await attention(50);

    const visits = await reader.visits({ patientId: patient.id, sites: 'all' }, 10); // prettier-ignore
    const reasonOf = (id: string) => visits.find((visit) => visit.encounterId === id)?.presentingComplaint; // prettier-ignore

    expect(reasonOf(fresh.id)).toBe('Control de la tiroides');
    expect(reasonOf(both.id)).toBe('Tos y fiebre');
    // Control: the attentions from before keep what the taking said.
    expect(reasonOf(old.id)).toBe('Dolor de cabeza');
    expect(reasonOf(blank.id)).toBe('Mareo');
    expect(reasonOf(nothing.id)).toBeNull();
  });
});

describe('el motivo de la nota que vale: firmada, enmendada o anulada (AS-467, segunda revisión)', () => {
  const NOTE = {
    motivoConsulta: 'Dolor abdominal',
    antecedentes: 'Sin antecedentes',
    enfermedadActual: 'Dolor en epigastrio',
    revisionOrganosSistemas: 'Sin particularidades',
    examenFisico: 'Abdomen blando',
    planTratamiento: 'Dieta blanda',
  };

  async function signedVisit(prisma: PrismaClient) {
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    const patient = await createPatient(prisma);
    const encounter = await new PrismaEncounterRepository(prisma as unknown as PrismaService).open({ audit: openAudit(), siteId: site.id, practitionerId: practitioner.id, patientId: patient.id, startedAt: new Date(Date.now() - DAY), careModality: 'MORBIDITY', visitSequence: 'FIRST_TIME' }); // prettier-ignore
    await createDiagnosis(prisma, encounter.id, 'J00');
    await answerScreening(prisma, encounter.id, practitioner.id);
    const notes = new PrismaClinicalNoteRepository(prisma as unknown as PrismaService, appointmentFlowOf(prisma)); // prettier-ignore
    const where = (noteId: string) => ({ encounterId: encounter.id, noteId, sites: [site.id], audit: auditBy(practitioner.userId, 'clinical_note', 'UPDATE') }); // prettier-ignore
    const signature = (content: typeof NOTE, discharges: boolean) => {
      const signedAt = new Date();
      return { signedById: practitioner.id, signedAt, content, contentHash: contentHashOf({ content, signedById: practitioner.id, signedAt }), dischargesTheEncounter: discharges, dischargeCondition: discharges ? ('ALIVE' as const) : null }; // prettier-ignore
    };
    const draft = await notes.createDraft({ encounterId: encounter.id, formCode: '002', formVersion: '1', templateId: null, content: NOTE, authorId: practitioner.id, authorUserId: practitioner.userId, sites: [site.id], audit: auditBy(practitioner.userId, 'clinical_note') }); // prettier-ignore
    const reason = async () =>
      (await new PrismaClinicalHistoryReader(prisma as unknown as PrismaService).visits({ patientId: patient.id, sites: 'all' }, 5))[0]?.presentingComplaint; // prettier-ignore
    return { notes, where, signature, draft, reason, practitioner };
  }

  it('AS-467 an amendment is read; an amendment retracted in error leaves no reason, never the version it replaced', async () => {
    const prisma = db();
    const visit = await signedVisit(prisma);
    // Control: the draft, while it is the only version.
    expect(await visit.reason()).toBe('Dolor abdominal');
    const signed = await visit.notes.sign(visit.where(visit.draft.id), (note) => visit.signature(note.content as typeof NOTE, true)); // prettier-ignore
    const corrected = { ...NOTE, motivoConsulta: 'Dolor abdominal y vómito' };
    const amended = await visit.notes.amend(visit.where(signed.id), (previous) => ({ chainId: previous.chainId, version: previous.version + 1, supersedesId: previous.id, amendmentReason: 'Corrección', formCode: previous.formCode, formVersion: previous.formVersion, templateId: previous.templateId, content: corrected, authorId: visit.practitioner.id, authorUserId: visit.practitioner.userId, signature: visit.signature(corrected, false) })); // prettier-ignore
    expect(await visit.reason()).toBe('Dolor abdominal y vómito');

    await visit.notes.retract(visit.where(amended.id), () => undefined);
    expect(await visit.reason()).toBeNull();
  });

  it('AS-467 a signed note retracted with no amendment leaves no reason', async () => {
    const prisma = db();
    const visit = await signedVisit(prisma);
    const signed = await visit.notes.sign(visit.where(visit.draft.id), (note) => visit.signature(note.content as typeof NOTE, true)); // prettier-ignore
    expect(await visit.reason()).toBe('Dolor abdominal');

    await visit.notes.retract(visit.where(signed.id), () => undefined);
    expect(await visit.reason()).toBeNull();
  });
});

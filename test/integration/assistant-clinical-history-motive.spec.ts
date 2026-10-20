import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaClinicalHistoryReader } from '../../src/modules/assistant/infrastructure/prisma-clinical-history.reader';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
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

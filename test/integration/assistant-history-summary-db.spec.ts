import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { PrismaClinicalHistoryReader } from '../../src/modules/assistant/infrastructure/prisma-clinical-history.reader';
import { PrismaHistorySummarySwitch } from '../../src/shared/infrastructure/clinical/prisma-history-summary-switch';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createDiagnosis,
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';

/**
 * AS-537, AS-539 against PostgreSQL: the switch of the site as the column
 * holds it, and the earlier attentions the summary reads —started before the
 * current one, with a signed 002, the plan of its current version and its
 * definitive diagnoses—, within the chart (and the charts it absorbed), the
 * site asked and never an annulled attention.
 */
const db = useDatabase();
const DAY = 86_400_000;

async function scene(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const other = await createSite(prisma, 'Sede Norte');
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const attention = (daysAgo: number, over: { siteId?: string; patientId?: string } = {}) =>
    createEncounter(prisma, { siteId: site.id, practitionerId: practitioner.id, patientId: patient.id, startedAt: new Date(Date.now() - daysAgo * DAY), ...over }); // prettier-ignore
  const note = (
    encounterId: string,
    planTratamiento: string,
    signed: boolean,
  ) => {
    const id = randomUUID();
    return prisma.clinicalNote.create({
      data: signed
        ? { id, chainId: id, encounterId, formCode: '002', formVersion: '1', content: { motivoConsulta: 'Control', planTratamiento }, authorId: practitioner.id, status: 'SIGNED', signedById: practitioner.id, contentHash: 'a'.repeat(64), signedAt: new Date() } // prettier-ignore
        : { id, chainId: id, encounterId, formCode: '002', formVersion: '1', content: { motivoConsulta: 'Control', planTratamiento }, authorId: practitioner.id }, // prettier-ignore
    });
  };
  const reader = new PrismaClinicalHistoryReader(prisma as unknown as PrismaService); // prettier-ignore
  return { site, other, patient, practitioner, attention, note, reader };
}

describe('el resumen de la historia contra la base (AS-537, AS-539)', () => {
  it('AS-537 the switch reads the column of the site: off when born, on once set, and off for a site without its row', async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const toggle = new PrismaHistorySummarySwitch(prisma as unknown as PrismaService); // prettier-ignore

    expect(await toggle.isOnAt(site.id)).toBe(false);
    // Control: the same column, switched on, reads on.
    await prisma.siteParameter.update({ where: { siteId: site.id }, data: { assistantHistorySummaryEnabled: true } }); // prettier-ignore
    expect(await toggle.isOnAt(site.id)).toBe(true);
    expect(await toggle.isOnAt(randomUUID())).toBe(false);
  });

  it('AS-539 only earlier attentions with a signed 002 count, newest first, each with its plan and its definitive diagnoses', async () => {
    const prisma = db();
    const { site, patient, practitioner, attention, note, reader } =
      await scene(prisma);
    const current = await attention(0);
    await note(current.id, 'De hoy.', false);
    const signed = await attention(30);
    await note(signed.id, 'Losartán 50 mg cada día.', true);
    await createDiagnosis(prisma, signed.id, 'I10');
    await createDiagnosis(prisma, signed.id, 'E78.5');
    // D-313 (decisión del autor 4): a presumptive one does not go.
    await prisma.encounterDiagnosis.updateMany({ where: { encounterId: signed.id, cie10Code: 'E78.5' }, data: { certainty: 'PRESUMPTIVE' } }); // prettier-ignore
    const draft = await attention(10);
    await note(draft.id, 'Pendiente.', false);
    const bare = await attention(60);
    // Started after today's: another attention signed later is not earlier.
    const later = await createEncounter(prisma, { siteId: site.id, practitionerId: practitioner.id, patientId: patient.id, startedAt: new Date(Date.now() + DAY / 24) }); // prettier-ignore
    await note(later.id, 'Posterior.', true);

    const rows = await reader.summaryAttentions({ patientId: patient.id, sites: [site.id] }, 10, current.id); // prettier-ignore

    expect(rows.map((row) => [row.encounterId, row.noteSigned, row.plan])).toEqual([[signed.id, true, 'Losartán 50 mg cada día.']]); // prettier-ignore
    expect(rows[0]!.diagnoses.map((each) => each.code)).toEqual(['I10']);
    expect([draft.id, bare.id, later.id, current.id]).not.toContain(rows[0]!.encounterId); // prettier-ignore
  });

  it('AS-539 the current version of the 002 decides: an amendment signed goes with its plan, a retracted last version does not', async () => {
    const prisma = db();
    const { site, patient, practitioner, attention, reader } =
      await scene(prisma);
    const current = await attention(0);
    const signedNote = (encounterId: string, plan: string, over: object = {}) =>
      prisma.clinicalNote.create({ data: { chainId: encounterId, encounterId, formCode: '002', formVersion: '1', content: { motivoConsulta: 'Control', planTratamiento: plan }, authorId: practitioner.id, status: 'SIGNED', signedById: practitioner.id, contentHash: 'a'.repeat(64), signedAt: new Date(), ...over } }); // prettier-ignore

    // Control positivo: v1 superseded by a v2 signed, whose plan is the one read.
    const amended = await attention(20);
    const v1 = await signedNote(amended.id, 'Plan viejo.');
    await prisma.clinicalNote.update({ where: { id: v1.id }, data: { status: 'SUPERSEDED' } }); // prettier-ignore
    await signedNote(amended.id, 'Plan enmendado.', { version: 2, supersedesId: v1.id, amendmentReason: 'Se corrigió la dosis' }); // prettier-ignore
    // A signed note retracted with no replacement: its attention is unsigned now.
    const retracted = await attention(25);
    const gone = await signedNote(retracted.id, 'Retractado.');
    await prisma.clinicalNote.update({ where: { id: gone.id }, data: { status: 'ENTERED_IN_ERROR' } }); // prettier-ignore

    const rows = await reader.summaryAttentions({ patientId: patient.id, sites: [site.id] }, 10, current.id); // prettier-ignore

    expect(rows.map((row) => [row.encounterId, row.noteSigned, row.plan])).toEqual([[amended.id, true, 'Plan enmendado.']]); // prettier-ignore
  });

  it("AS-539 never another site's attention nor an annulled one; the absorbed chart's, yes", async () => {
    const prisma = db();
    const { site, other, patient, practitioner, attention, note, reader } =
      await scene(prisma);
    // Control positivo: one of this site and chart.
    const here = await attention(5);
    await note(here.id, 'Aquí.', true);
    const elsewhere = await attention(6, { siteId: other.id });
    await note(elsewhere.id, 'Otra sede.', true);
    const annulled = await attention(7);
    await note(annulled.id, 'Anulada.', true);
    await prisma.$executeRaw`UPDATE encounter SET status = 'ENTERED_IN_ERROR', entered_in_error_by_id = ${practitioner.userId}::uuid, entered_in_error_at = ${new Date()}, ended_at = ${new Date()} WHERE id = ${annulled.id}::uuid`; // prettier-ignore
    const absorbed = await createPatient(prisma);
    const ofAbsorbed = await attention(8, { patientId: absorbed.id });
    await note(ofAbsorbed.id, 'De la ficha absorbida.', true);
    await prisma.patient.update({ where: { id: absorbed.id }, data: { mergedIntoId: patient.id, mergedAt: new Date() } }); // prettier-ignore

    const current = await attention(0);
    const plans = (await reader.summaryAttentions({ patientId: patient.id, sites: [site.id] }, 10, current.id)).map((row) => row.plan); // prettier-ignore

    expect(plans).toEqual(['Aquí.', 'De la ficha absorbida.']);
  });
});

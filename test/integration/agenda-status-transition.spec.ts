import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createUser,
  createPatient,
  createPractitioner,
  createSite,
  hourSlot,
  linkPractitionerToSite,
} from './setup/fixtures';

/**
 * AG-215 (D-361 §1, audit A1/BA-1): the status machine of the agenda holds in
 * the database, whoever writes the row.
 *
 * Every statement here is RAW SQL on purpose: what is on trial is
 * `trg_agenda_entry_status_transition`, and the application's own machine
 * refuses all of these before they reach the base. Each refusal comes with
 * its positive control through the same statement, so a refusal cannot come
 * from a statement that was wrong for another reason.
 */
describe('AG-215 la base sólo admite las transiciones de la tabla de la agenda', () => {
  const db = useDatabase();

  async function anAppointment(prisma: PrismaClient) {
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    await linkPractitionerToSite(prisma, practitioner.id, site.id);
    const patient = await createPatient(prisma);
    const entry = await prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId: site.id,
        practitionerId: practitioner.id,
        patientId: patient.id,
        bookingChannel: 'PHONE',
        ...hourSlot(9),
      },
    });
    return { site, practitioner, patient, entry };
  }

  /** The status move alone; the columns each status demands ride with it. */
  const move = (prisma: PrismaClient, id: string, status: string) => {
    const extra: Record<string, string> = {
      CHECKED_IN: `, checked_in_at = starts_at, subject_status = 'ARRIVED', subject_status_at = starts_at, emergency_flagged_at = NULL`,
      FULFILLED: `, subject_status = 'DEPARTED', subject_status_at = starts_at`,
      NO_SHOW: `, no_show_at = starts_at, released_at = starts_at`,
      LEFT_WITHOUT_BEING_SEEN: `, left_without_being_seen_at = starts_at, released_at = starts_at, subject_status = 'DEPARTED', subject_status_at = starts_at`,
    };
    return prisma.$executeRawUnsafe(
      `UPDATE agenda_entry SET status = $1::agenda_status${extra[status] ?? ''} WHERE id = $2::uuid`,
      status,
      id,
    );
  };

  it('AG-215 rechaza un salto fuera de la tabla escrito en SQL crudo, y admite el paso permitido por la misma sentencia', async () => {
    const prisma = db();
    const { entry } = await anAppointment(prisma);

    // BOOKED → FULFILLED: nobody arrived, nobody was attended.
    await expect(move(prisma, entry.id, 'FULFILLED')).rejects.toThrow(
      /agenda_entry status transition BOOKED -> FULFILLED is not admitted/,
    );
    // Control positivo: BOOKED → CHECKED_IN → IN_PROGRESS → FULFILLED, step by step.
    await move(prisma, entry.id, 'CHECKED_IN');
    await move(prisma, entry.id, 'IN_PROGRESS');
    await move(prisma, entry.id, 'FULFILLED');
    const stored = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entry.id } }); // prettier-ignore
    expect(stored.status).toBe('FULFILLED');

    // And a terminal state stays terminal.
    await expect(move(prisma, entry.id, 'CHECKED_IN')).rejects.toThrow(
      /FULFILLED -> CHECKED_IN is not admitted/,
    );
  });

  it('AG-116 rechaza CHECKED_IN → NO_SHOW en la base, y admite CHECKED_IN → LEFT_WITHOUT_BEING_SEEN', async () => {
    const prisma = db();
    const { entry } = await anAppointment(prisma);
    await move(prisma, entry.id, 'CHECKED_IN');

    await expect(move(prisma, entry.id, 'NO_SHOW')).rejects.toThrow(
      /CHECKED_IN -> NO_SHOW is not admitted/,
    );
    await move(prisma, entry.id, 'LEFT_WITHOUT_BEING_SEEN');
  });

  it('AG-147, AG-215 rechaza volver de IN_PROGRESS a CHECKED_IN mientras la atención sigue viva, y lo admite cuando ya terminó', async () => {
    const prisma = db();
    const { site, practitioner, patient, entry } = await anAppointment(prisma);
    await move(prisma, entry.id, 'CHECKED_IN');
    await move(prisma, entry.id, 'IN_PROGRESS');
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      agendaEntryId: entry.id,
    });

    await expect(move(prisma, entry.id, 'CHECKED_IN')).rejects.toThrow(
      /IN_PROGRESS -> CHECKED_IN is not admitted/,
    );

    // Control positivo: the attention annulled first, as EN-166 does in
    // the same transaction, and the step back is admitted.
    const annuller = await createUser(prisma);
    await prisma.$executeRaw`
      UPDATE encounter
         SET status = 'ENTERED_IN_ERROR', ended_at = started_at,
             entered_in_error_reason = 'Paciente equivocado',
             entered_in_error_by_id = ${annuller.id}::uuid, entered_in_error_at = started_at
       WHERE id = ${encounter.id}::uuid`;
    await move(prisma, entry.id, 'CHECKED_IN');
    const stored = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entry.id } }); // prettier-ignore
    expect(stored.status).toBe('CHECKED_IN');
  });

  it('AG-046, AG-114, AG-154 un bloqueo sólo va de BLOCKED a CANCELLED y de vuelta', async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const practitioner = await createPractitioner(prisma);
    await linkPractitionerToSite(prisma, practitioner.id, site.id);
    const block = await prisma.agendaEntry.create({
      data: {
        kind: 'BLOCK',
        status: 'BLOCKED',
        siteId: site.id,
        practitionerId: practitioner.id,
        reason: 'Capacitación',
        ...hourSlot(11),
      },
    });

    await expect(move(prisma, block.id, 'BOOKED')).rejects.toThrow(
      /BLOCKED -> BOOKED is not admitted/,
    );
    await prisma.$executeRaw`UPDATE agenda_entry SET status = 'CANCELLED', cancelled_at = starts_at, released_at = starts_at WHERE id = ${block.id}::uuid`; // prettier-ignore
    await prisma.$executeRaw`UPDATE agenda_entry SET status = 'BLOCKED', cancelled_at = NULL, released_at = NULL WHERE id = ${block.id}::uuid`; // prettier-ignore
  });

  it('AG-163 deshacer la inasistencia vuelve al estado que tenía, y nada más', async () => {
    const prisma = db();
    const { entry } = await anAppointment(prisma);
    await move(prisma, entry.id, 'NO_SHOW');

    await expect(move(prisma, entry.id, 'CHECKED_IN')).rejects.toThrow(
      /NO_SHOW -> CHECKED_IN is not admitted/,
    );
    await prisma.$executeRaw`UPDATE agenda_entry SET status = 'BOOKED', no_show_at = NULL, released_at = NULL WHERE id = ${entry.id}::uuid`; // prettier-ignore
  });

  it('AG-215 escribir el mismo estado otra vez no es una transición', async () => {
    const prisma = db();
    const { entry } = await anAppointment(prisma);
    await move(prisma, entry.id, 'BOOKED');
    const stored = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entry.id } }); // prettier-ignore
    expect(stored.status).toBe('BOOKED');
  });
});

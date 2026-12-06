import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { useDatabase, useOwnerDatabase } from './setup/database';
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
  const owner = useOwnerDatabase();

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

  /**
   * The attention, put in each status by hand. In replica mode so the
   * attention's OWN triggers stand aside — what is on trial is the agenda's
   * — while its CHECKs still demand the columns each status carries.
   */
  async function attentionIn(
    prisma: PrismaClient,
    encounterId: string,
    status:
      'OPEN' | 'ON_HOLD' | 'DISCHARGED' | 'DISCONTINUED' | 'ENTERED_IN_ERROR',
  ): Promise<void> {
    const user = await createUser(prisma);
    const set: Record<typeof status, string> = {
      OPEN: `status = 'OPEN'`,
      ON_HOLD: `status = 'ON_HOLD', hold_reason = 'Va a hacerse una imagen', held_by_id = $2::uuid, held_at = started_at`,
      DISCHARGED: `status = 'DISCHARGED', ended_at = started_at, "dischargeCondition" = 'ALIVE'`,
      DISCONTINUED: `status = 'DISCONTINUED', ended_at = started_at, discontinued_reason = 'Se retiró', discontinued_origin = 'PATIENT', discontinued_by_id = $2::uuid, discontinued_at = started_at`,
      ENTERED_IN_ERROR: `status = 'ENTERED_IN_ERROR', ended_at = started_at, entered_in_error_reason = 'Paciente equivocado', entered_in_error_by_id = $2::uuid, entered_in_error_at = started_at`,
    };
    await owner().$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`); // prettier-ignore
      await tx.$executeRawUnsafe(
        `UPDATE encounter SET ${set[status]} WHERE id = $1::uuid`,
        encounterId,
        ...(set[status].includes('$2') ? [user.id] : []),
      );
    });
  }

  /** An appointment `IN_PROGRESS` whose attention is in the status given. */
  async function inAttention(
    prisma: PrismaClient,
    status: Parameters<typeof attentionIn>[2],
  ) {
    const { site, practitioner, patient, entry } = await anAppointment(prisma);
    await move(prisma, entry.id, 'CHECKED_IN');
    await move(prisma, entry.id, 'IN_PROGRESS');
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      agendaEntryId: entry.id,
    });
    await attentionIn(prisma, encounter.id, status);
    return entry;
  }

  it('AG-147, AG-215 rechaza volver de IN_PROGRESS a CHECKED_IN con la atención abierta, en espera o firmada con alta', async () => {
    const prisma = db();
    for (const status of ['OPEN', 'ON_HOLD', 'DISCHARGED'] as const) {
      const entry = await inAttention(prisma, status);
      await expect(move(prisma, entry.id, 'CHECKED_IN')).rejects.toThrow(
        /IN_PROGRESS -> CHECKED_IN is not admitted/,
      );
    }
  });

  it('AG-147, AG-149, AG-215 admite volver de IN_PROGRESS a CHECKED_IN cuando la atención se anuló o se interrumpió (control positivo)', async () => {
    const prisma = db();
    for (const status of ['ENTERED_IN_ERROR', 'DISCONTINUED'] as const) {
      const entry = await inAttention(prisma, status);
      await move(prisma, entry.id, 'CHECKED_IN');
      const stored = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entry.id } }); // prettier-ignore
      expect(stored.status).toBe('CHECKED_IN');
    }
  });

  /**
   * The table of the base and the table of the code, pair by pair: the SPEC's
   * §5 (the route's), the attention's step back (AG-215) and the no-show
   * undone (AG-163) — stated here, not imported, so neither copy is the other's
   * oracle. Each pair runs on a fresh appointment put in `from` with the
   * triggers off and then moved to `to` with them on, in a transaction that is
   * always rolled back. A pair the trigger admits may still meet a CHECK (the
   * columns of `to` are not all written): that is a pass for the TRIGGER, which
   * is what is measured.
   */
  it('AG-040, AG-215 la base admite exactamente los pares de la tabla de la agenda, y ninguno más', async () => {
    const prisma = db();
    const STATUSES = ['BOOKED', 'CONFIRMED', 'CHECKED_IN', 'IN_PROGRESS', 'FULFILLED', 'CANCELLED', 'NO_SHOW', 'LEFT_WITHOUT_BEING_SEEN', 'ENTERED_IN_ERROR'] as const; // prettier-ignore
    const ADMITTED = new Set([
      'BOOKED>CONFIRMED', 'BOOKED>CHECKED_IN', 'BOOKED>CANCELLED', 'BOOKED>NO_SHOW', 'BOOKED>ENTERED_IN_ERROR',
      'CONFIRMED>CHECKED_IN', 'CONFIRMED>CANCELLED', 'CONFIRMED>NO_SHOW', 'CONFIRMED>ENTERED_IN_ERROR',
      'CHECKED_IN>IN_PROGRESS', 'CHECKED_IN>CANCELLED', 'CHECKED_IN>LEFT_WITHOUT_BEING_SEEN',
      'IN_PROGRESS>FULFILLED',
      // AG-215: no attention at all here, so the step back is admitted.
      'IN_PROGRESS>CHECKED_IN',
      // AG-163.
      'NO_SHOW>BOOKED', 'NO_SHOW>CONFIRMED',
    ]); // prettier-ignore
    const columns: Record<(typeof STATUSES)[number], string> = {
      BOOKED: '',
      CONFIRMED: '',
      CHECKED_IN: `, checked_in_at = starts_at, subject_status = 'ARRIVED', subject_status_at = starts_at`,
      IN_PROGRESS: `, checked_in_at = starts_at, subject_status = 'RECEIVING_CARE', subject_status_at = starts_at`,
      FULFILLED: `, checked_in_at = starts_at, subject_status = 'DEPARTED', subject_status_at = starts_at`,
      CANCELLED: `, cancelled_at = starts_at, released_at = starts_at`,
      NO_SHOW: `, no_show_at = starts_at, released_at = starts_at`,
      LEFT_WITHOUT_BEING_SEEN: `, checked_in_at = starts_at, left_without_being_seen_at = starts_at, released_at = starts_at, subject_status = 'DEPARTED', subject_status_at = starts_at`,
      ENTERED_IN_ERROR: `, entered_in_error_at = starts_at, entered_in_error_reason = 'prueba', released_at = starts_at`,
    };
    const { entry } = await anAppointment(prisma);
    class RolledBack extends Error {}

    const admittedByTheBase = new Set<string>();
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        if (from === to) continue;
        let reachedFrom = false;
        try {
          await owner().$transaction(async (tx) => {
            await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'replica'`); // prettier-ignore
            await tx.$executeRawUnsafe(`UPDATE agenda_entry SET status = $1::agenda_status${columns[from]} WHERE id = $2::uuid`, from, entry.id); // prettier-ignore
            reachedFrom = true;
            await tx.$executeRawUnsafe(`SET LOCAL session_replication_role = 'origin'`); // prettier-ignore
            await tx.$executeRawUnsafe(`UPDATE agenda_entry SET status = $1::agenda_status WHERE id = $2::uuid`, to, entry.id); // prettier-ignore
            throw new RolledBack();
          });
        } catch (error) {
          // Setting up `from` must never fail: that would measure nothing.
          expect(reachedFrom, `${from} could not be set up: ${String(error)}`).toBe(true); // prettier-ignore
          if (!/is not admitted/.test(String(error))) admittedByTheBase.add(`${from}>${to}`); // prettier-ignore
        }
      }
    }

    expect([...admittedByTheBase].sort()).toEqual([...ADMITTED].sort());
    // Nothing above was committed.
    const stored = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entry.id } }); // prettier-ignore
    expect(stored.status).toBe('BOOKED');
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

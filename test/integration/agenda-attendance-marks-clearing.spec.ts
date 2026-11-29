import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../src/shared/domain/clinic-time';
import { declareAuditActorInTransaction } from '../../src/shared/infrastructure/audit/access-audit-in-transaction';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  createUser,
  linkPractitionerToSite,
} from './setup/fixtures';

/**
 * AG-221 (D-386 §2–§3, D-387 §1). What the base clears when a practitioner switches
 * «Toma citas» or stops attending at a site: only the marks of PENDING
 * appointments —booked or confirmed, unreleased— from the start of the
 * clinical day of the instant the application declared, as ST-061. A past,
 * attended, cancelled or released appointment keeps its mark: it is history.
 * And a no-show that is undone loses its mark (D-387 §1): what was confirmed
 * was another situation.
 *
 * Every instant derives from today's clinical day in Guayaquil, in hours
 * (Guayaquil has no daylight saving); the instant the triggers judge by is
 * the one declared to the base, never its `now()`.
 */
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

describe('AG-221 · las marcas que borra la base (D-386)', () => {
  const db = useDatabase();
  let prisma: PrismaClient;
  let today: Date;
  let norte: string;
  let sur: string;
  let patientId: string;
  let actorId: string;

  beforeEach(async () => {
    prisma = db();
    today = clinicalDayBounds(clinicalDateOf(new Date())).startsAt;
    norte = (await createSite(prisma, 'Sede Norte')).id;
    sur = (await createSite(prisma, 'Sede Sur')).id;
    patientId = (await createPatient(prisma)).id;
    actorId = (await createUser(prisma)).id;
  });

  /** «Toma citas» off, attending at `sites`. */
  async function notBookingAt(...sites: string[]): Promise<string> {
    const practitioner = await createPractitioner(prisma);
    for (const site of sites) {
      await linkPractitionerToSite(prisma, practitioner.id, site);
    }
    await prisma.practitioner.update({
      where: { id: practitioner.id },
      data: { schedulable: false },
    });
    return practitioner.id;
  }

  /** A confirmed appointment `hours` from the start of today. */
  function marked(
    practitionerId: string,
    hours: number,
    {
      siteId = norte,
      status = 'BOOKED',
      released = false,
    }: { siteId?: string; status?: string; released?: boolean } = {},
  ) {
    const startsAt = new Date(today.getTime() + hours * HOUR);
    return prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        status: status as 'BOOKED',
        siteId,
        practitionerId,
        patientId,
        bookingChannel: 'PHONE',
        startsAt,
        endsAt: new Date(startsAt.getTime() + HOUR / 3),
        ...(released ? { releasedAt: startsAt } : {}),
        attendanceConfirmedById: actorId,
        attendanceConfirmedAt: new Date(today.getTime() - DAY),
      },
      select: { id: true },
    });
  }

  /** Runs `write` with the account and instant declared, as the app does. */
  function asApp(at: Date, write: (tx: PrismaTx) => Promise<unknown>) {
    return prisma.$transaction(async (tx) => {
      await declareAuditActorInTransaction(
        tx,
        { userId: actorId, ip: '127.0.0.1', userAgent: 'prueba-d386' },
        at,
      );
      await write(tx);
    });
  }

  const stillMarked = async (practitionerId: string) =>
    (
      await prisma.agendaEntry.findMany({
        where: { practitionerId, attendanceConfirmedAt: { not: null } },
        select: { id: true },
      })
    )
      .map((row) => row.id)
      .sort();

  const trail = () =>
    prisma.accessAudit.findMany({
      where: { resourceType: 'agenda_entry_attendance_confirmation' },
      select: {
        resourceId: true,
        action: true,
        userId: true,
        occurredAt: true,
      },
    });

  const ids = (...rows: { id: string }[]) => rows.map((row) => row.id).sort();

  describe('D-386 §3: el cambio de «Toma citas»', () => {
    it('AG-221 borra sólo las marcas de las citas pendientes desde hoy; la de ayer, la atendida, la cancelada, la liberada, la del paciente que llegó o está en consulta y la de quien no vino se quedan, sin fila', async () => {
      const id = await notBookingAt(norte, sur);
      const pending = await marked(id, 10);
      const confirmedStatus = await marked(id, 11, { status: 'CONFIRMED' });
      const tomorrowAtSur = await marked(id, DAY / HOUR + 9, { siteId: sur });
      const yesterday = await marked(id, -14);
      const fulfilled = await marked(id, 7, { status: 'FULFILLED' });
      const cancelled = await marked(id, 12, { status: 'CANCELLED' });
      const released = await marked(id, 13, { released: true });
      // Today, but no longer pending: the patient is here or was seen.
      const checkedIn = await marked(id, 14, { status: 'CHECKED_IN' });
      const inProgress = await marked(id, 15, { status: 'IN_PROGRESS' });
      const noShow = await marked(id, 16, { status: 'NO_SHOW' });
      const at = new Date(today.getTime() + 8 * HOUR);

      await asApp(at, (tx) =>
        tx.practitioner.update({ where: { id }, data: { schedulable: true } }),
      );

      await expect(stillMarked(id)).resolves.toEqual(
        ids(
          yesterday,
          fulfilled,
          cancelled,
          released,
          checkedIn,
          inProgress,
          noShow,
        ),
      );
      const rows = await trail();
      expect(rows.map((row) => row.resourceId).sort()).toEqual(
        ids(pending, confirmedStatus, tomorrowAtSur),
      );
      for (const row of rows) {
        expect(row).toMatchObject({
          action: 'DELETE',
          userId: actorId,
          occurredAt: at,
        });
      }
    });

    it('AG-221 «hoy» es el del instante que declaró la aplicación, no la hora de la base (control: declarado hoy, la de hoy se borra)', async () => {
      const id = await notBookingAt(norte);
      const todays = await marked(id, 10);
      const tomorrows = await marked(id, DAY / HOUR + 10);

      // Declared tomorrow: today's appointment is already in the past.
      await asApp(new Date(today.getTime() + DAY + 8 * HOUR), (tx) =>
        tx.practitioner.update({ where: { id }, data: { schedulable: true } }),
      );
      await expect(stillMarked(id)).resolves.toEqual(ids(todays));

      // Control: declared today, today's goes too.
      const other = await notBookingAt(norte);
      const otherTodays = await marked(other, 15);
      await asApp(new Date(today.getTime() + 8 * HOUR), (tx) =>
        tx.practitioner.update({
          where: { id: other },
          data: { schedulable: true },
        }),
      );
      await expect(stillMarked(other)).resolves.toEqual([]);
      expect((await trail()).map((row) => row.resourceId).sort()).toEqual(
        ids(tomorrows, otherTodays),
      );
    });

    it('AG-221 el día es el de Guayaquil y no el de UTC: a las 21:00 de hoy aún es hoy, y las 21:00 de ayer son ayer', async () => {
      const id = await notBookingAt(norte);
      // 21:00 of yesterday in Guayaquil: already today in UTC.
      const lateYesterday = await marked(id, -3);
      const todays = await marked(id, 10);
      // 21:00 of today in Guayaquil: 02:00 of tomorrow in UTC.
      const lateToday = new Date(today.getTime() + 21 * HOUR);

      await asApp(lateToday, (tx) =>
        tx.practitioner.update({ where: { id }, data: { schedulable: true } }),
      );

      await expect(stillMarked(id)).resolves.toEqual(ids(lateYesterday));
      expect((await trail()).map((row) => row.resourceId)).toEqual([todays.id]);
    });

    it('AG-221 sin declaración (psql, una semilla) juzga «hoy» con la hora de la base y deja sus filas sin cuenta', async () => {
      const id = await notBookingAt(norte);
      const todays = await marked(id, 23);
      const yesterday = await marked(id, -10);

      await prisma.practitioner.update({
        where: { id },
        data: { schedulable: true },
      });

      await expect(stillMarked(id)).resolves.toEqual(ids(yesterday));
      expect(await trail()).toEqual([
        expect.objectContaining({
          resourceId: todays.id,
          action: 'DELETE',
          userId: null,
        }),
      ]);
    });
  });

  describe('D-386 §2: quitar la sede', () => {
    const unlink = (practitionerId: string, siteId: string) => (tx: PrismaTx) =>
      tx.practitionerSite.delete({
        where: { practitionerId_siteId: { practitionerId, siteId } },
      });

    it('AG-221 borra las marcas pendientes del profesional en esa sede con una fila por cita y la cuenta declarada; las de otra sede, de ayer o de otro profesional se quedan', async () => {
      const id = await notBookingAt(norte, sur);
      const atNorte = await marked(id, 10);
      const tomorrowAtNorte = await marked(id, DAY / HOUR + 10);
      const atSur = await marked(id, 11, { siteId: sur });
      const yesterdayAtNorte = await marked(id, -14);
      const colleague = await notBookingAt(norte);
      const colleagues = await marked(colleague, 9);
      const at = new Date(today.getTime() + 8 * HOUR);

      await asApp(at, unlink(id, norte));

      await expect(stillMarked(id)).resolves.toEqual(
        ids(atSur, yesterdayAtNorte),
      );
      await expect(stillMarked(colleague)).resolves.toEqual(ids(colleagues));
      const rows = await trail();
      expect(rows.map((row) => row.resourceId).sort()).toEqual(
        ids(atNorte, tomorrowAtNorte),
      );
      for (const row of rows) {
        expect(row).toMatchObject({
          action: 'DELETE',
          userId: actorId,
          occurredAt: at,
        });
      }
    });

    it('AG-221 volver a vincular la sede no revive la marca (control: sin quitarla, la marca sigue)', async () => {
      const id = await notBookingAt(norte);
      const entry = await marked(id, 10);
      const kept = await notBookingAt(norte);
      const keptEntry = await marked(kept, 12);
      const at = new Date(today.getTime() + 8 * HOUR);

      await asApp(at, unlink(id, norte));
      await asApp(at, (tx) =>
        tx.practitionerSite.create({
          data: { practitionerId: id, siteId: norte },
        }),
      );

      await expect(stillMarked(id)).resolves.toEqual([]);
      await expect(stillMarked(kept)).resolves.toEqual(ids(keptEntry));
      expect((await trail()).map((row) => row.resourceId)).toEqual([entry.id]);
    });
  });

  describe('D-387 §1: deshacer la inasistencia', () => {
    /** What `planNoShowUndo` writes: back to `to`, no-show cleared. */
    const undo =
      (entryId: string, to: 'BOOKED' | 'CONFIRMED' = 'BOOKED') =>
      (tx: PrismaTx) =>
        tx.agendaEntry.update({
          where: { id: entryId },
          data: { status: to, noShowAt: null },
        });

    it('AG-221 deshacer una inasistencia borra su marca con una fila DELETE y la cuenta declarada; la inasistencia que no se deshace y la otra cita del profesional la conservan', async () => {
      const id = await notBookingAt(norte);
      const undone = await marked(id, 9, { status: 'NO_SHOW' });
      const undoneToConfirmed = await marked(id, 10, { status: 'NO_SHOW' });
      const stillNoShow = await marked(id, 11, { status: 'NO_SHOW' });
      const pending = await marked(id, 12);
      const at = new Date(today.getTime() + 13 * HOUR);

      await asApp(at, undo(undone.id));
      await asApp(at, undo(undoneToConfirmed.id, 'CONFIRMED'));

      await expect(stillMarked(id)).resolves.toEqual(ids(stillNoShow, pending));
      const rows = await trail();
      expect(rows.map((row) => row.resourceId).sort()).toEqual(
        ids(undone, undoneToConfirmed),
      );
      for (const row of rows) {
        expect(row).toMatchObject({
          action: 'DELETE',
          userId: actorId,
          occurredAt: at,
        });
      }
    });

    it('AG-221 una inasistencia sin marca, o un cambio que no sale de NO_SHOW, no deja fila (control: la marca de la que sí se deshace se borra)', async () => {
      const id = await notBookingAt(norte);
      const entry = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          status: 'NO_SHOW',
          siteId: norte,
          practitionerId: id,
          patientId,
          bookingChannel: 'PHONE',
          startsAt: new Date(today.getTime() + 9 * HOUR),
          endsAt: new Date(today.getTime() + 9 * HOUR + HOUR / 3),
        },
        select: { id: true },
      });
      const booked = await marked(id, 10);
      const control = await marked(id, 11, { status: 'NO_SHOW' });
      const at = new Date(today.getTime() + 12 * HOUR);

      await asApp(at, undo(entry.id));
      await asApp(at, (tx) =>
        tx.agendaEntry.update({
          where: { id: booked.id },
          data: { status: 'CONFIRMED' },
        }),
      );
      await asApp(at, undo(control.id));

      await expect(stillMarked(id)).resolves.toEqual(ids(booked));
      expect((await trail()).map((row) => row.resourceId)).toEqual([
        control.id,
      ]);
    });

    it('AG-221 sin declaración (psql) la fila queda sin cuenta y con la hora de la base', async () => {
      const id = await notBookingAt(norte);
      const entry = await marked(id, 9, { status: 'NO_SHOW' });
      const before = new Date();

      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: { status: 'BOOKED', noShowAt: null },
      });

      await expect(stillMarked(id)).resolves.toEqual([]);
      expect(await trail()).toEqual([
        expect.objectContaining({
          resourceId: entry.id,
          action: 'DELETE',
          userId: null,
        }),
      ]);
      const [row] = await trail();
      expect(row!.occurredAt.getTime()).toBeGreaterThanOrEqual(
        before.getTime() - 1000,
      );
      expect(row!.occurredAt.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    });
  });
});

type PrismaTx = Parameters<Parameters<PrismaClient['$transaction']>[0]>[0];

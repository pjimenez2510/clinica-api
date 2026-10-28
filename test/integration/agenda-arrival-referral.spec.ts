import { createHash } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../src/shared/domain/clinic-time';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';

/**
 * E15 — «Viene referido» y su hoja, contra PostgreSQL (AG-201, AG-202).
 *
 * POR QUÉ CONTRA LA BASE. Que el origen no quede en blanco, que la fecha no
 * pase del día clínico de la llegada en Guayaquil, que la hoja sea PDF, JPEG
 * o PNG de hasta 10 MB con su tamaño verdadero, y que no se pueda reescribir
 * ni borrar, son `CHECK` y disparadores. Un doble no prueba ninguno.
 *
 * NINGUNA FECHA ESCRITA A MANO: todo sale del reloj y de `clinicalDateOf`.
 */

/** A Prisma `@db.Date` from a clinical date: midnight UTC of that day. */
const asDateColumn = (date: string) => new Date(`${date}T00:00:00.000Z`);

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex');

async function arrivedEntry(prisma: PrismaClient) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma);
  const now = new Date();
  const entry = await prisma.agendaEntry.create({
    data: {
      kind: 'APPOINTMENT',
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      startsAt: now,
      endsAt: new Date(now.getTime() + 20 * 60_000),
      bookingChannel: 'WALK_IN',
      blocksCalendar: false,
      walkInAt: now,
    },
  });
  const user = await createUser(prisma);
  return { entry, user, now };
}

describe('la referencia de la llegada en la base (E15)', () => {
  const db = useDatabase();

  describe('AG-201 arrival_referral', () => {
    it('AG-201 guarda el origen, la fecha y el motivo con quién y cuándo, una por cita', async () => {
      const prisma = db();
      const { entry, user, now } = await arrivedEntry(prisma);
      const today = clinicalDateOf(now);

      // Control positivo: la fila buena entra.
      const stored = await prisma.arrivalReferral.create({
        data: {
          agendaEntryId: entry.id,
          origin: 'Centro de Salud Tipo C',
          referredOn: asDateColumn(today),
          reason: 'Valoración por cardiología',
          recordedById: user.id,
          recordedAt: now,
        },
      });
      expect(stored.id).toBeTruthy();

      // Una por cita: la segunda la rechaza el único.
      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: entry.id,
            origin: 'Otro establecimiento',
            recordedById: user.id,
            recordedAt: now,
          },
        }),
      ).rejects.toThrow(/arrival_referral_one_per_entry|agenda_entry_id/);
    });

    it('AG-201 rechaza el origen en blanco y el motivo en blanco', async () => {
      const prisma = db();
      const { entry, user, now } = await arrivedEntry(prisma);

      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: entry.id,
            origin: '   ',
            recordedById: user.id,
            recordedAt: now,
          },
        }),
      ).rejects.toThrow(/arrival_referral_origin_not_blank/);
      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: entry.id,
            origin: 'Centro de Salud Tipo C',
            reason: '  ',
            recordedById: user.id,
            recordedAt: now,
          },
        }),
      ).rejects.toThrow(/arrival_referral_reason_not_blank/);

      // Control positivo por el mismo camino: sin motivo, entra.
      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: entry.id,
            origin: 'Centro de Salud Tipo C',
            recordedById: user.id,
            recordedAt: now,
          },
        }),
      ).resolves.toBeDefined();
    });

    it('AG-201 la fecha no pasa del día clínico de la llegada en America/Guayaquil, también a las 23:30', async () => {
      const prisma = db();
      const { entry, user, now } = await arrivedEntry(prisma);
      const today = clinicalDateOf(now);
      // 23:30 en Guayaquil ya es el día siguiente en UTC: un `::date` desnudo
      // dejaría pasar la fecha de mañana.
      const lateEvening = atWallClock(today, WallClockTime.parse('23:30'));
      const tomorrow = addDays(today, 1);

      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: entry.id,
            origin: 'Centro de Salud Tipo C',
            referredOn: asDateColumn(tomorrow),
            recordedById: user.id,
            recordedAt: lateEvening,
          },
        }),
      ).rejects.toThrow(/arrival_referral_not_after_arrival_day/);

      // Control positivo: el mismo día clínico, a la misma hora, entra.
      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: entry.id,
            origin: 'Centro de Salud Tipo C',
            referredOn: asDateColumn(today),
            recordedById: user.id,
            recordedAt: lateEvening,
          },
        }),
      ).resolves.toBeDefined();
    });
  });

  describe('AG-202 arrival_referral_attachment', () => {
    async function referral(prisma: PrismaClient) {
      const { entry, user, now } = await arrivedEntry(prisma);
      const row = await prisma.arrivalReferral.create({
        data: {
          agendaEntryId: entry.id,
          origin: 'Centro de Salud Tipo C',
          recordedById: user.id,
          recordedAt: now,
        },
      });
      return { referral: row, user, now };
    }

    it('AG-202 admite PDF, JPEG y PNG con su tamaño verdadero, y nada más', async () => {
      const prisma = db();
      const { referral: row, user, now } = await referral(prisma);
      const sheet = (mimeType: string, bytes = PDF, byteSize = bytes.length) =>
        prisma.arrivalReferralAttachment.create({
          data: {
            referralId: row.id,
            mimeType,
            bytes,
            byteSize,
            sha256: sha256(bytes),
            uploadedById: user.id,
            uploadedAt: now,
          },
        });

      // Control positivo: los tres formatos entran.
      await expect(sheet('application/pdf')).resolves.toBeDefined();
      await expect(sheet('image/jpeg')).resolves.toBeDefined();
      await expect(sheet('image/png')).resolves.toBeDefined();

      await expect(sheet('text/html')).rejects.toThrow(
        /arrival_referral_attachment_mime_type_allowed/,
      );
      await expect(sheet('image/svg+xml')).rejects.toThrow(
        /arrival_referral_attachment_mime_type_allowed/,
      );
      await expect(
        sheet('application/pdf', PDF, PDF.length + 1),
      ).rejects.toThrow(/arrival_referral_attachment_byte_size_is_consistent/);
      await expect(
        sheet('application/pdf', Buffer.alloc(0), 0),
      ).rejects.toThrow(/arrival_referral_attachment_byte_size_is_consistent/);
    });

    it('AG-202 rechaza más de 10 MB y acepta exactamente 10 MB', async () => {
      const prisma = db();
      const { referral: row, user, now } = await referral(prisma);
      const ofSize = (size: number) => {
        const bytes = Buffer.alloc(size, 0x20);
        PDF.copy(bytes, 0, 0, 5);
        return prisma.arrivalReferralAttachment.create({
          data: {
            referralId: row.id,
            mimeType: 'application/pdf',
            bytes,
            byteSize: size,
            sha256: sha256(bytes),
            uploadedById: user.id,
            uploadedAt: now,
          },
        });
      };

      await expect(ofSize(10_485_760)).resolves.toBeDefined();
      await expect(ofSize(10_485_761)).rejects.toThrow(
        /arrival_referral_attachment_byte_size_is_consistent/,
      );
    });

    it('AG-202 rechaza un sha256 que no es hexadecimal en minúsculas de 64', async () => {
      const prisma = db();
      const { referral: row, user, now } = await referral(prisma);

      await expect(
        prisma.arrivalReferralAttachment.create({
          data: {
            referralId: row.id,
            mimeType: 'application/pdf',
            bytes: PDF,
            byteSize: PDF.length,
            sha256: sha256(PDF).toUpperCase(),
            uploadedById: user.id,
            uploadedAt: now,
          },
        }),
      ).rejects.toThrow(/arrival_referral_attachment_sha256_format/);
    });

    it('AG-202 la hoja es sólo inserción: ni se reescribe, ni se borra, ni se vacía la tabla', async () => {
      const prisma = db();
      const { referral: row, user, now } = await referral(prisma);
      // Control positivo: insertar, también una segunda hoja, entra.
      const first = await prisma.arrivalReferralAttachment.create({
        data: {
          referralId: row.id,
          mimeType: 'application/pdf',
          bytes: PDF,
          byteSize: PDF.length,
          sha256: sha256(PDF),
          uploadedById: user.id,
          uploadedAt: now,
        },
      });
      await expect(
        prisma.arrivalReferralAttachment.create({
          data: {
            referralId: row.id,
            mimeType: 'application/pdf',
            bytes: PDF,
            byteSize: PDF.length,
            sha256: sha256(PDF),
            uploadedById: user.id,
            uploadedAt: now,
          },
        }),
      ).resolves.toBeDefined();

      await expect(
        prisma.arrivalReferralAttachment.update({
          where: { id: first.id },
          data: { mimeType: 'image/png' },
        }),
      ).rejects.toThrow(/insert-only/);
      await expect(
        prisma.arrivalReferralAttachment.delete({ where: { id: first.id } }),
      ).rejects.toThrow(/insert-only/);
      await expect(
        prisma.$executeRawUnsafe('TRUNCATE TABLE arrival_referral_attachment'),
      ).rejects.toThrow(/insert-only/);
      expect(
        await prisma.arrivalReferralAttachment.count({
          where: { referralId: row.id },
        }),
      ).toBe(2);
    });
  });
});

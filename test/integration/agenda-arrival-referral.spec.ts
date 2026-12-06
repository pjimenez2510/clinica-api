import { createHash } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
  isoWeekdayOf,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createScheduleRule,
  createSite,
  createUser,
  linkPractitionerToSite,
  setSlotAtom,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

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
  const owner = useOwnerDatabase();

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

    it('AG-201 la referencia es sólo inserción: ni se reescribe, ni se borra, ni se vacía la tabla', async () => {
      const prisma = db();
      const { entry, user, now } = await arrivedEntry(prisma);
      const second = await arrivedEntry(prisma);

      // Control positivo: insertar entra, también en otra cita.
      const stored = await prisma.arrivalReferral.create({
        data: {
          agendaEntryId: entry.id,
          origin: 'Centro de Salud Tipo C',
          reason: 'Valoración por cardiología',
          recordedById: user.id,
          recordedAt: now,
        },
      });
      await expect(
        prisma.arrivalReferral.create({
          data: {
            agendaEntryId: second.entry.id,
            origin: 'Hospital del IESS',
            recordedById: second.user.id,
            recordedAt: second.now,
          },
        }),
      ).resolves.toBeDefined();

      await expect(
        prisma.arrivalReferral.update({
          where: { id: stored.id },
          data: { origin: 'Otro establecimiento' },
        }),
      ).rejects.toThrow(/arrival_referral is insert-only/);
      await expect(
        prisma.arrivalReferral.delete({ where: { id: stored.id } }),
      ).rejects.toThrow(/arrival_referral is insert-only/);
      await expect(
        owner().$executeRawUnsafe('TRUNCATE TABLE arrival_referral CASCADE'),
      ).rejects.toThrow(/insert-only/);

      const row = await prisma.arrivalReferral.findUniqueOrThrow({
        where: { id: stored.id },
      });
      expect(row.origin).toBe('Centro de Salud Tipo C');
      expect(await prisma.arrivalReferral.count()).toBe(2);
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
        owner().$executeRawUnsafe('TRUNCATE TABLE arrival_referral_attachment'),
      ).rejects.toThrow(/insert-only/);
      expect(
        await prisma.arrivalReferralAttachment.count({
          where: { referralId: row.id },
        }),
      ).toBe(2);
    });
  });
});

/**
 * E15 por HTTP: la llegada con su referencia, en una escritura, y la lectura
 * con `record:read` y su fila de bitácora (AG-201); la hoja (AG-202).
 */
describe('la llegada referida por HTTP (E15)', () => {
  const db = useDatabase();
  const PASSWORD = 'el caballo come alfalfa';
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let practitionerId: string;
  let receptionToken: string;
  let doctorToken: string;
  let cedulaSeed = 0;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({
              totalHits: 1,
              timeToExpire: 1,
              isBlocked: false,
              timeToBlockExpire: 0,
            }),
        })
        .compile();

      app = moduleRef.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();

    siteId = (await createSite(prisma)).id;
    practitionerId = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, practitionerId, siteId, {
      canAttend: true,
    });
    await setSlotAtom(prisma, siteId, 20);
    await createScheduleRule(
      prisma,
      { practitionerId, siteId },
      {
        weekday: isoWeekdayOf(clinicalDateOf(new Date())),
        startTime: '00:00',
        endTime: '23:59',
      },
    );

    // RECEPCION registra llegadas y NO abre la historia; MEDICO la abre.
    receptionToken = await signIn('RECEPCION', 'recepcion@clinica.ec');
    doctorToken = await signIn('MEDICO', 'medico@clinica.ec');
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** A synthetic cedula with its check digit computed, never a real person's. */
  function syntheticCedula(): string {
    cedulaSeed += 1;
    const base = `17${String(3_000_000 + cedulaSeed).slice(-7)}`;
    let sum = 0;
    for (let i = 0; i < 9; i += 1) {
      const doubled = Number(base[i]) * (i % 2 === 0 ? 2 : 1);
      sum += doubled > 9 ? doubled - 9 : doubled;
    }
    return `${base}${(10 - (sum % 10)) % 10}`;
  }

  async function signIn(
    roleCode: string,
    email: string,
    grantedAt: string = siteId,
  ): Promise<string> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Luis',
        lastName: 'Paredes',
        cedula: syntheticCedula(),
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grantedAt },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  const post = (path: string, token: string, body: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);

  async function bookedToday() {
    const patient = await createPatient(prisma);
    const now = new Date();
    return prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId,
        practitionerId,
        patientId: patient.id,
        startsAt: now,
        endsAt: new Date(now.getTime() + 20 * 60_000),
        bookingChannel: 'PHONE',
      },
    });
  }

  async function referredWalkIn(referral: object = REFERRAL) {
    const patient = await createPatient(prisma);
    const response = await post(`/agenda/sites/${siteId}/walk-ins`, receptionToken, {
      patientId: patient.id,
      practitionerId,
      emergency: false,
      referral,
    }).expect(201); // prettier-ignore
    return (response.body as { id: string }).id;
  }

  const REFERRAL = {
    origin: 'Centro de Salud Tipo C',
    reason: 'Valoración por cardiología',
  };

  describe('AG-201 la referencia con la llegada', () => {
    it('AG-201 la llegada de una cita guarda la referencia en la misma escritura, con quién y cuándo', async () => {
      const booked = await bookedToday();
      const today = clinicalDateOf(new Date());

      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false, referral: { ...REFERRAL, referredOn: today } },
      ).expect(200);

      const entry = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: booked.id },
      });
      const referral = await prisma.arrivalReferral.findUniqueOrThrow({
        where: { agendaEntryId: booked.id },
        include: { recordedBy: true },
      });
      expect(entry.status).toBe('CHECKED_IN');
      expect(referral.origin).toBe('Centro de Salud Tipo C');
      expect(referral.reason).toBe('Valoración por cardiología');
      expect(referral.referredOn?.toISOString().slice(0, 10)).toBe(today);
      expect(referral.recordedBy.email).toBe('recepcion@clinica.ec');
      // Una escritura: el instante de la referencia es el de la llegada.
      expect(referral.recordedAt).toEqual(entry.checkedInAt);
    });

    it('AG-201 la llegada sin cita guarda la referencia', async () => {
      const entryId = await referredWalkIn({ origin: 'Hospital del IESS' });

      const referral = await prisma.arrivalReferral.findUniqueOrThrow({
        where: { agendaEntryId: entryId },
      });
      expect(referral.origin).toBe('Hospital del IESS');
      expect(referral.referredOn).toBeNull();
      expect(referral.reason).toBeNull();
    });

    it('AG-201 si la referencia no se puede escribir, la llegada tampoco: una sola transacción', async () => {
      const booked = await bookedToday();
      const author = await createUser(prisma);
      // Una referencia previa escrita a mano hace fallar la de la llegada en
      // la base (`arrival_referral_one_per_entry`), DENTRO de su transacción.
      await prisma.arrivalReferral.create({
        data: {
          agendaEntryId: booked.id,
          origin: 'Otro establecimiento',
          recordedById: author.id,
          recordedAt: new Date(),
        },
      });

      const refused = await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false, referral: REFERRAL },
      ).expect(409);
      expect(refused.headers['content-type']).toMatch(
        /application\/problem\+json/,
      );
      expect(refused.body).toMatchObject({
        code: 'ARRIVAL_REFERRAL_ALREADY_RECORDED',
        errors: [{ field: 'referral' }],
      });

      const entry = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: booked.id },
      });
      expect(entry.status).toBe('BOOKED');
      expect(
        await prisma.agendaStatusHistory.count({
          where: { agendaEntryId: booked.id },
        }),
      ).toBe(0);

      // Control positivo: la misma cita, sin referencia, llega.
      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false },
      ).expect(200);
    });

    it('AG-201 una fecha posterior al día de la llegada responde REFERRAL_DATE_IN_FUTURE por campo y no registra la llegada', async () => {
      const booked = await bookedToday();
      const tomorrow = addDays(clinicalDateOf(new Date()), 1);

      const response = await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false, referral: { ...REFERRAL, referredOn: tomorrow } },
      ).expect(422);
      expect(response.body).toMatchObject({
        code: 'REFERRAL_DATE_IN_FUTURE',
        errors: [{ field: 'referral.referredOn' }],
      });
      expect(
        (
          await prisma.agendaEntry.findUniqueOrThrow({
            where: { id: booked.id },
          })
        ).status,
      ).toBe('BOOKED');
    });

    it('AG-201 sin origen la referencia se rechaza por campo', async () => {
      const booked = await bookedToday();

      const response = await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false, referral: { origin: '  ' } },
      ).expect(422);
      expect(response.body).toMatchObject({
        errors: [{ field: 'referral.origin' }],
      });
    });

    it('AG-201 se lee con record:read y deja su fila de bitácora; sin record:read, 403', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral`;

      // Control positivo: quien abre la historia la lee.
      const response = await get(path, doctorToken).expect(200);
      expect(response.body).toMatchObject({
        origin: 'Centro de Salud Tipo C',
        referredOn: null,
        reason: 'Valoración por cardiología',
        recordedBy: { name: 'Luis Paredes' },
        attachment: null,
      });
      const referral = await prisma.arrivalReferral.findUniqueOrThrow({
        where: { agendaEntryId: entryId },
      });
      const doctor = await prisma.user.findUniqueOrThrow({
        where: { email: 'medico@clinica.ec' },
      });
      expect(
        await prisma.accessAudit.count({
          where: {
            userId: doctor.id,
            resourceType: 'arrival_referral',
            resourceId: referral.id,
            action: 'READ',
          },
        }),
      ).toBe(1);

      // Recepción registra la llegada, pero no abre la historia.
      await get(path, receptionToken).expect(403);
    });

    it('AG-201 una cita sin referencia responde ARRIVAL_REFERRAL_NOT_FOUND', async () => {
      const booked = await bookedToday();
      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false },
      ).expect(200);

      const response = await get(
        `/agenda/sites/${siteId}/entries/${booked.id}/referral`,
        doctorToken,
      ).expect(404);
      expect((response.body as { code: string }).code).toBe(
        'ARRIVAL_REFERRAL_NOT_FOUND',
      );
    });
  });

  describe('AG-202 la hoja de referencia', () => {
    const put = (path: string, token: string, bytes: Buffer, type: string) =>
      request(app.getHttpServer())
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', type)
        .send(bytes);

    it('AG-202 recepción adjunta un PDF, se guarda con su tipo, su hash y quién; y el médico lo descarga como adjunto con su fila de bitácora', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`;

      const uploaded = await put(path, receptionToken, PDF, 'application/pdf').expect(200); // prettier-ignore
      expect(uploaded.body).toMatchObject({
        mimeType: 'application/pdf',
        byteSize: PDF.length,
      });
      const stored = await prisma.arrivalReferralAttachment.findFirstOrThrow({
        where: { referral: { agendaEntryId: entryId } },
        include: { uploadedBy: true },
      });
      expect(stored.sha256).toBe(sha256(PDF));
      expect(stored.uploadedBy.email).toBe('recepcion@clinica.ec');

      const download = await get(path, doctorToken)
        .buffer(true)
        .parse((res, done) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => done(null, Buffer.concat(chunks)));
        })
        .expect(200);
      expect(Buffer.compare(download.body as Buffer, PDF)).toBe(0);
      expect(download.headers['content-type']).toBe('application/pdf');
      expect(download.headers['content-disposition']).toBe(
        'attachment; filename="hoja-de-referencia.pdf"',
      );
      expect(download.headers['x-content-type-options']).toBe('nosniff');
      expect(download.headers['cache-control']).toBe('no-store');
      const doctor = await prisma.user.findUniqueOrThrow({
        where: { email: 'medico@clinica.ec' },
      });
      expect(
        await prisma.accessAudit.count({
          where: {
            userId: doctor.id,
            resourceType: 'arrival_referral_attachment',
            resourceId: stored.id,
            action: 'READ',
          },
        }),
      ).toBe(1);

      // La lectura de la referencia ya dice que hay hoja.
      const referral = await get(
        `/agenda/sites/${siteId}/entries/${entryId}/referral`,
        doctorToken,
      ).expect(200);
      expect(referral.body).toMatchObject({
        attachment: { mimeType: 'application/pdf', byteSize: PDF.length },
      });

      // Recepción adjunta, pero no abre la hoja: es de la historia.
      await get(path, receptionToken).expect(403);
    });

    it('AG-202 un texto renombrado a .pdf responde REFERRAL_ATTACHMENT_INVALID y la llegada queda', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`;

      const refused = await put(
        path,
        receptionToken,
        Buffer.from('Hoja de referencia del paciente\n'),
        'application/pdf',
      ).expect(422);
      expect(refused.body).toMatchObject({
        code: 'REFERRAL_ATTACHMENT_INVALID',
        title: 'Adjunte la hoja en PDF, JPEG o PNG de hasta 10 MB',
      });

      const entry = await prisma.agendaEntry.findUniqueOrThrow({
        where: { id: entryId },
      });
      expect(entry.status).toBe('CHECKED_IN');
      expect(
        await prisma.arrivalReferral.count({
          where: { agendaEntryId: entryId },
        }),
      ).toBe(1);
      expect(
        await prisma.arrivalReferralAttachment.count({
          where: { referral: { agendaEntryId: entryId } },
        }),
      ).toBe(0);

      // Control positivo: la misma ruta, con un PDF de verdad, lo guarda.
      await put(path, receptionToken, PDF, 'application/pdf').expect(200);
    });

    it('AG-202 pasar de 10 MB responde REFERRAL_ATTACHMENT_INVALID, no un 413', async () => {
      const entryId = await referredWalkIn();
      const tooBig = Buffer.alloc(10_485_761, 0x20);
      PDF.copy(tooBig, 0, 0, 5);

      const refused = await put(
        `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`,
        receptionToken,
        tooBig,
        'application/pdf',
      ).expect(422);
      expect((refused.body as { code: string }).code).toBe(
        'REFERRAL_ATTACHMENT_INVALID',
      );
    });

    it('AG-202 otra hoja se inserta, la anterior queda, y la vigente es la última', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`;
      const png = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00,
      ]);

      await put(path, receptionToken, PDF, 'application/pdf').expect(200);
      // El Content-Type miente: manda el contenido.
      await put(path, receptionToken, png, 'application/pdf').expect(200);

      expect(
        await prisma.arrivalReferralAttachment.count({
          where: { referral: { agendaEntryId: entryId } },
        }),
      ).toBe(2);
      const current = await get(path, doctorToken).expect(200);
      expect(current.headers['content-type']).toBe('image/png');
      expect(current.headers['content-disposition']).toBe(
        'attachment; filename="hoja-de-referencia.png"',
      );
    });

    it('AG-202 una referencia sin hoja responde REFERRAL_ATTACHMENT_NOT_FOUND al descargarla, sin fila de bitácora', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`;
      const sheetReads = () =>
        prisma.accessAudit.count({
          where: { resourceType: 'arrival_referral_attachment' },
        });

      const refused = await get(path, doctorToken).expect(404);
      expect(refused.headers['content-type']).toMatch(
        /application\/problem\+json/,
      );
      expect((refused.body as { code: string }).code).toBe(
        'REFERRAL_ATTACHMENT_NOT_FOUND',
      );
      expect(await sheetReads()).toBe(0);

      // Control positivo: la misma ruta, con la hoja ya subida, la sirve.
      await put(path, receptionToken, PDF, 'application/pdf').expect(200);
      await get(path, doctorToken).expect(200);
      expect(await sheetReads()).toBe(1);
    });

    it('AG-202 un cuerpo JSON no es una hoja: REFERRAL_ATTACHMENT_INVALID y nada guardado', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`;

      const refused = await request(app.getHttpServer())
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${receptionToken}`)
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ file: PDF.toString('base64') }))
        .expect(422);
      expect(refused.body).toMatchObject({
        code: 'REFERRAL_ATTACHMENT_INVALID',
        errors: [{ field: 'attachment' }],
      });
      expect(
        await prisma.arrivalReferralAttachment.count({
          where: { referral: { agendaEntryId: entryId } },
        }),
      ).toBe(0);

      // Control positivo: la misma ruta, con los bytes, la guarda.
      await put(path, receptionToken, PDF, 'application/pdf').expect(200);
    });

    it('AG-202 un cuerpo de más de 11 MB lo corta el socket con 413 y forma de problema', async () => {
      const entryId = await referredWalkIn();
      const path = `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`;
      const overSocket = Buffer.alloc(11 * 1024 * 1024 + 1, 0x20);
      PDF.copy(overSocket, 0, 0, 5);

      const refused = await put(
        path,
        receptionToken,
        overSocket,
        'application/pdf',
      ).expect(413);
      expect(refused.headers['content-type']).toMatch(
        /application\/problem\+json/,
      );
      expect(refused.body).toMatchObject({
        status: 413,
        code: 'PAYLOAD_TOO_LARGE',
      });
      expect(
        await prisma.arrivalReferralAttachment.count({
          where: { referral: { agendaEntryId: entryId } },
        }),
      ).toBe(0);

      // Control positivo: la misma ruta, con una hoja pequeña, la guarda.
      await put(path, receptionToken, PDF, 'application/pdf').expect(200);
    });

    it('AG-202 una cita sin referencia no admite hoja: ARRIVAL_REFERRAL_NOT_FOUND', async () => {
      const booked = await bookedToday();
      await post(
        `/agenda/sites/${siteId}/entries/${booked.id}/arrival`,
        receptionToken,
        { emergency: false },
      ).expect(200);

      const refused = await put(
        `/agenda/sites/${siteId}/entries/${booked.id}/referral/attachment`,
        receptionToken,
        PDF,
        'application/pdf',
      ).expect(404);
      expect((refused.body as { code: string }).code).toBe(
        'ARRIVAL_REFERRAL_NOT_FOUND',
      );
    });
  });
  describe('AG-201 AG-202 la referencia es de la sede de la cita', () => {
    const put = (path: string, token: string, bytes: Buffer, type: string) =>
      request(app.getHttpServer())
        .put(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .set('Content-Type', type)
        .send(bytes);

    /** A referral with its sheet at site A (`siteId`), and the people of site B. */
    async function referralAtAAndPeopleOfB() {
      const entryId = await referredWalkIn();
      await put(
        `/agenda/sites/${siteId}/entries/${entryId}/referral/attachment`,
        receptionToken,
        PDF,
        'application/pdf',
      ).expect(200);
      const siteB = (await createSite(prisma)).id;
      const doctorB = await signIn('MEDICO', 'medico.b@clinica.ec', siteB);
      const receptionB = await signIn(
        'RECEPCION',
        'recepcion.b@clinica.ec',
        siteB,
      );
      const doctorBId = (
        await prisma.user.findUniqueOrThrow({
          where: { email: 'medico.b@clinica.ec' },
        })
      ).id;
      return { entryId, siteB, doctorB, receptionB, doctorBId };
    }

    const sheets = (entryId: string) =>
      prisma.arrivalReferralAttachment.count({
        where: { referral: { agendaEntryId: entryId } },
      });

    it('AG-201 AG-202 quien sólo tiene la sede B y pide la sede A recibe SITE_SCOPE_DENIED, sin fila de bitácora', async () => {
      const { entryId, doctorB, receptionB, doctorBId } =
        await referralAtAAndPeopleOfB();
      const referral = `/agenda/sites/${siteId}/entries/${entryId}/referral`;

      // Control positivo: el médico de la sede A lee las dos por las mismas rutas.
      await get(referral, doctorToken).expect(200);
      await get(`${referral}/attachment`, doctorToken).expect(200);

      for (const refused of [
        await get(referral, doctorB),
        await get(`${referral}/attachment`, doctorB),
        await put(`${referral}/attachment`, receptionB, PDF, 'application/pdf'),
      ]) {
        expect(refused.status).toBe(403);
        expect((refused.body as { code: string }).code).toBe(
          'SITE_SCOPE_DENIED',
        );
      }
      expect(
        await prisma.accessAudit.count({ where: { userId: doctorBId } }),
      ).toBe(0);
      expect(await sheets(entryId)).toBe(1);
    });

    it('AG-201 AG-202 la cita de la sede A pedida bajo la sede B responde ARRIVAL_REFERRAL_NOT_FOUND, sin fila de bitácora ni hoja', async () => {
      const { entryId, siteB, doctorB, receptionB, doctorBId } =
        await referralAtAAndPeopleOfB();
      const underB = `/agenda/sites/${siteB}/entries/${entryId}/referral`;

      // Control positivo: la misma cita, bajo su sede, se lee.
      await get(
        `/agenda/sites/${siteId}/entries/${entryId}/referral`,
        doctorToken,
      ).expect(200);

      for (const refused of [
        await get(underB, doctorB),
        await get(`${underB}/attachment`, doctorB),
        await put(`${underB}/attachment`, receptionB, PDF, 'application/pdf'),
      ]) {
        expect(refused.status).toBe(404);
        expect((refused.body as { code: string }).code).toBe(
          'ARRIVAL_REFERRAL_NOT_FOUND',
        );
      }
      expect(
        await prisma.accessAudit.count({ where: { userId: doctorBId } }),
      ).toBe(0);
      expect(await sheets(entryId)).toBe(1);
    });
  });
});

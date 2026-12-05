import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { seedBilling } from '../../prisma/seed-billing.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import {
  InProcessLiveEventBus,
  LiveEventBus,
} from '../../src/shared/events/live-event-bus';
import { LIVE_HEARTBEAT } from '../../src/shared/events/live-event-stream';
import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import {
  ofKind,
  type OpenStream,
  openLiveStream,
  until,
} from './setup/live-stream';

/**
 * The screens' live events over HTTP (D-187, paso 2): who opens the channel
 * now that it is not only the doctor's, and what each real session hears
 * when the agenda or caja of a site changes through the API (AU-054 afinado,
 * AG-179, AG-180, BI-238).
 *
 * EVERY «does not arrive» HAS ITS POSITIVE CONTROL on the same path: the
 * stream that must not hear site A hears site B's own write, and the waiting
 * room that must not hear `agenda` hears `waiting-room` of the same write.
 */
const PASSWORD = 'el caballo come alfalfa';
const HEARTBEAT_MS = 150;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

describe('los avisos en vivo de agenda, tableros, sala y caja por HTTP', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let baseUrl: string;
  const opened: OpenStream[] = [];

  let siteA: string;
  let siteB: string;
  let practitionerId: string;
  let payerId: string;
  let booked = 0;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(LiveEventBus)
        .useValue(new InProcessLiveEventBus())
        .overrideProvider(LIVE_HEARTBEAT)
        .useValue(HEARTBEAT_MS)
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
      const { port } = app.getHttpServer().address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${port}/api/v1`;
    }

    await seedBilling(prisma);
    await syncAuthorisation(prisma);
    registry.invalidate();
    siteA = (await createSite(prisma, 'Sede Norte')).id;
    siteB = (await createSite(prisma, 'Sede Sur')).id;
    practitionerId = (await createPractitioner(prisma)).id;
    await linkPractitionerToSite(prisma, practitionerId, siteA);
    await linkPractitionerToSite(prisma, practitionerId, siteB);
    payerId = (
      await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } })
    ).id;
  });

  afterEach(() => {
    for (const stream of opened.splice(0)) stream.close();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function account(
    email: string,
    roleCode: string,
    siteId: string,
  ): Promise<string> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Rosa',
        lastName: 'Cedeño',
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
      data: { userId: user.id, roleId: role.id, siteId },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (login.body as { accessToken: string }).accessToken;
  }

  async function openStream(token: string): Promise<OpenStream> {
    const stream = await openLiveStream(baseUrl, token);
    opened.push(stream);
    expect(stream.status).toBe(200);
    await until(() => stream.events.length > 0);
    return stream;
  }

  /**
   * A booked appointment two days from now —or today, for an arrival—
   * written straight to the table.
   */
  async function appointment(
    siteId: string,
    options: { today?: boolean; practitionerId?: string; patientId?: string } = {}, // prettier-ignore
  ): Promise<string> {
    const patient = options.patientId
      ? { id: options.patientId }
      : await createPatient(prisma);
    // One hour apart: the same practitioner cannot be booked twice at once.
    booked += 1;
    // An arrival is registered on the appointment's own day (Guayaquil).
    const base = options.today
      ? clinicalDayBounds(clinicalDateOf(new Date())).startsAt.getTime() + 8 * 60 * MINUTE_MS // prettier-ignore
      : Date.now() + 2 * DAY_MS;
    const startsAt = new Date(base + booked * 60 * MINUTE_MS);
    const entry = await prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        siteId,
        practitionerId: options.practitionerId ?? practitionerId,
        patientId: patient.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 20 * MINUTE_MS),
        status: 'BOOKED',
        bookingChannel: 'PHONE',
      },
    });
    return entry.id;
  }

  /** A practitioner of the site who signs in as the doctor they are. */
  async function doctorAt(
    siteId: string,
    email: string,
  ): Promise<{ practitionerId: string; token: string }> {
    const practitioner = await createPractitioner(prisma);
    await linkPractitionerToSite(prisma, practitioner.id, siteId);
    await prisma.user.update({
      where: { id: practitioner.userId },
      data: {
        email,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const medico = await prisma.role.findUniqueOrThrow({
      where: { code: 'MEDICO' },
    });
    await prisma.userRoleGrant.create({
      data: { userId: practitioner.userId, roleId: medico.id, siteId },
    });
    const login = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      practitionerId: practitioner.id,
      token: (login.body as { accessToken: string }).accessToken,
    };
  }

  const cancel = (token: string, siteId: string, entryId: string) =>
    request(app.getHttpServer())
      .post(`/api/v1/agenda/sites/${siteId}/entries/${entryId}/status`)
      .set('Authorization', `Bearer ${token}`)
      .send({ to: 'CANCELLED', reason: 'El paciente no puede venir' });

  /** Two heartbeats more: whatever the write published has had its chance. */
  async function settled(stream: OpenStream): Promise<void> {
    const beats = ofKind(stream, 'heartbeat').length;
    await until(() => ofKind(stream, 'heartbeat').length >= beats + 2);
  }

  const kindsOf = (stream: OpenStream) =>
    stream.events
      .map((event) => event.type)
      .filter((type) => !['ready', 'heartbeat', 'resync'].includes(type));

  it('AU-054 (afinado): recepción, caja y la pantalla de sala abren el canal sin `record:read`', async () => {
    for (const [email, role] of [
      ['recepcion@clinica.ec', 'RECEPCION'],
      ['caja@clinica.ec', 'CAJA'],
      ['sala@clinica.ec', 'PANTALLA_SALA'],
    ] as const) {
      const stream = await openStream(await account(email, role, siteA));
      expect(stream.events[0]?.type).toBe('ready');
    }
  });

  it('AG-179, AG-180: anular una cita de A llega a recepción de A y a la sala de A, con su tipo y su sede, y no a recepción de B', async () => {
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const receptionB = await account('recepcion.sur@clinica.ec', 'RECEPCION', siteB); // prettier-ignore
    const roomA = await account(
      'sala.norte@clinica.ec',
      'PANTALLA_SALA',
      siteA,
    );
    const entryA = await appointment(siteA);
    const entryB = await appointment(siteB);
    const streamA = await openStream(receptionA);
    const streamB = await openStream(receptionB);
    const room = await openStream(roomA);

    await cancel(receptionA, siteA, entryA).expect(200);

    await until(() => ofKind(streamA, 'agenda').length === 1);
    await until(() => ofKind(room, 'waiting-room').length === 1);
    expect(JSON.parse(ofKind(streamA, 'agenda')[0]!.data)).toEqual({
      kind: 'agenda',
      siteId: siteA,
    });
    expect(JSON.parse(ofKind(room, 'waiting-room')[0]!.data)).toEqual({
      kind: 'waiting-room',
      siteId: siteA,
    });

    // Control positivo: B hears its own site's write, and only that one.
    await cancel(receptionB, siteB, entryB).expect(200);
    await until(() => ofKind(streamB, 'agenda').length === 1);
    expect(JSON.parse(ofKind(streamB, 'agenda')[0]!.data)).toEqual({
      kind: 'agenda',
      siteId: siteB,
    });
    await settled(streamA);
    expect(ofKind(streamA, 'agenda')).toHaveLength(1);

    // AG-180. The room hears what it projects and nothing else.
    await settled(room);
    expect(kindsOf(room)).toEqual(['waiting-room']);
  });

  it('AG-179: una escritura rechazada no avisa a nadie (control: la misma ruta aceptada sí)', async () => {
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const entryA = await appointment(siteA);
    const stream = await openStream(receptionA);

    await cancel(receptionA, siteA, entryA).expect(200);
    await until(() => ofKind(stream, 'agenda').length === 1);

    // Cancelling it again is refused: nothing changed, nothing is said.
    const refused = await cancel(receptionA, siteA, entryA);
    expect(refused.status).toBeGreaterThanOrEqual(400);
    await settled(stream);
    expect(ofKind(stream, 'agenda')).toHaveLength(1);
  });

  it('AG-179: la nota del tablero llega a recepción como `agenda` y no despierta a la sala', async () => {
    const nurseA = await account('enfermeria.norte@clinica.ec', 'ENFERMERIA', siteA); // prettier-ignore
    const roomA = await account(
      'sala.norte@clinica.ec',
      'PANTALLA_SALA',
      siteA,
    );
    // Today's: the note is for today's board only (AG-184).
    const entryA = await appointment(siteA, { today: true });
    const staff = await openStream(nurseA);
    const room = await openStream(roomA);

    await request(app.getHttpServer())
      .put(`/api/v1/agenda/sites/${siteA}/entries/${entryA}/board-note`)
      .set('Authorization', `Bearer ${nurseA}`)
      .send({ boardNote: 'Pasa a curación' })
      .expect(200);

    await until(() => ofKind(staff, 'agenda').length === 1);
    await settled(room);
    expect(kindsOf(room)).toEqual([]);
  });

  it('BI-238: abrir una cuenta en A llega a caja de A como `billing`, no a caja de B ni a recepción de A', async () => {
    const cashierA = await account('caja.norte@clinica.ec', 'CAJA', siteA);
    const cashierB = await account('caja.sur@clinica.ec', 'CAJA', siteB);
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const streamA = await openStream(cashierA);
    const streamB = await openStream(cashierB);
    const reception = await openStream(receptionA);

    const openAccount = (token: string, siteId: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/billing/sites/${siteId}/accounts`)
        .set('Authorization', `Bearer ${token}`)
        .send({ patientId: patientIds.shift(), payerId })
        .expect(201);
    const patientIds = [
      (await createPatient(prisma)).id,
      (await createPatient(prisma)).id,
    ];

    await openAccount(cashierA, siteA);
    await until(() => ofKind(streamA, 'billing').length === 1);
    expect(JSON.parse(ofKind(streamA, 'billing')[0]!.data)).toEqual({
      kind: 'billing',
      siteId: siteA,
    });

    // Control positivo en B.
    await openAccount(cashierB, siteB);
    await until(() => ofKind(streamB, 'billing').length === 1);
    expect(JSON.parse(ofKind(streamB, 'billing')[0]!.data)).toEqual({
      kind: 'billing',
      siteId: siteB,
    });
    await settled(streamA);
    expect(ofKind(streamA, 'billing')).toHaveLength(1);
    // Reception of A reads no caja: it is told nothing about it.
    await settled(reception);
    expect(kindsOf(reception)).toEqual([]);
  });

  it('AG-182: la llegada en emergencia avisa sólo a la sesión de su destinatario, sin datos, y el «Enterado» también; otro médico de la sede no se entera', async () => {
    const recipient = await doctorAt(siteA, 'doctora.norte@clinica.ec');
    const colleague = await doctorAt(siteA, 'doctor.norte@clinica.ec');
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const entryId = await appointment(siteA, {
      today: true,
      practitionerId: recipient.practitionerId,
    });
    const mine = await openStream(recipient.token);
    // No schedule rule: not on duty at the site now, so not told (AG-129).
    const theirs = await openStream(colleague.token);

    await request(app.getHttpServer())
      .post(`/api/v1/agenda/sites/${siteA}/entries/${entryId}/status`)
      .set('Authorization', `Bearer ${receptionA}`)
      .send({ to: 'CHECKED_IN', emergency: true })
      .expect(200);

    await until(() => ofKind(mine, 'emergency-alerts').length === 1);
    // Kind and site, and not who it was addressed to (AU-055).
    expect(JSON.parse(ofKind(mine, 'emergency-alerts')[0]!.data)).toEqual({
      kind: 'emergency-alerts',
      siteId: siteA,
    });
    // Control positivo: the colleague's stream is alive and heard the same
    // write as `agenda`; the emergency is not theirs.
    await until(() => ofKind(theirs, 'agenda').length >= 1);
    await settled(theirs);
    expect(ofKind(theirs, 'emergency-alerts')).toEqual([]);

    // «Enterado»: the recipient's other screens drop the banner.
    const pending = await request(app.getHttpServer())
      .get('/api/v1/agenda/emergency-alerts/mine')
      .set('Authorization', `Bearer ${recipient.token}`)
      .expect(200);
    const alertId = (pending.body as { items: { id: string }[] }).items[0]!.id;
    await request(app.getHttpServer())
      .post(`/api/v1/agenda/emergency-alerts/${alertId}/acknowledgement`)
      .set('Authorization', `Bearer ${recipient.token}`)
      .expect(200);
    await until(() => ofKind(mine, 'emergency-alerts').length === 2);
    await settled(theirs);
    expect(ofKind(theirs, 'emergency-alerts')).toEqual([]);
  });

  it('AG-183: el «Enterado» avisa al tablero de recepción de su sede, para que la marca de avisar en persona se vaya sin esperar', async () => {
    const recipient = await doctorAt(siteA, 'doctora.norte@clinica.ec');
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const entryId = await appointment(siteA, {
      today: true,
      practitionerId: recipient.practitionerId,
    });
    await request(app.getHttpServer())
      .post(`/api/v1/agenda/sites/${siteA}/entries/${entryId}/status`)
      .set('Authorization', `Bearer ${receptionA}`)
      .send({ to: 'CHECKED_IN', emergency: true })
      .expect(200);
    const pending = await request(app.getHttpServer())
      .get('/api/v1/agenda/emergency-alerts/mine')
      .set('Authorization', `Bearer ${recipient.token}`)
      .expect(200);
    const alertId = (pending.body as { items: { id: string }[] }).items[0]!.id;

    // Opened after the arrival: what it hears is the «Enterado» alone.
    const desk = await openStream(receptionA);
    await settled(desk);
    expect(ofKind(desk, 'agenda')).toEqual([]);
    await request(app.getHttpServer())
      .post(`/api/v1/agenda/emergency-alerts/${alertId}/acknowledgement`)
      .set('Authorization', `Bearer ${recipient.token}`)
      .expect(200);

    await until(() => ofKind(desk, 'agenda').length === 1);
    expect(JSON.parse(ofKind(desk, 'agenda')[0]!.data)).toEqual({
      kind: 'agenda',
      siteId: siteA,
    });
  });

  it('AG-179: poner en pausa la atención («salió y vuelve») avisa al tablero y a la sala de su sede, no a la otra', async () => {
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const receptionB = await account('recepcion.sur@clinica.ec', 'RECEPCION', siteB); // prettier-ignore
    const entryId = await appointment(siteA, { today: true });
    await request(app.getHttpServer())
      .post(`/api/v1/agenda/sites/${siteA}/entries/${entryId}/status`)
      .set('Authorization', `Bearer ${receptionA}`)
      .send({ to: 'CHECKED_IN', emergency: false })
      .expect(200);
    const entry = await prisma.agendaEntry.findUniqueOrThrow({
      where: { id: entryId },
    });
    await createEncounter(prisma, {
      siteId: siteA,
      practitionerId,
      patientId: entry.patientId!,
      agendaEntryId: entryId,
    });
    const streamA = await openStream(receptionA);
    const streamB = await openStream(receptionB);

    await request(app.getHttpServer())
      .post(`/api/v1/encounters/for-entry/${entryId}/hold`)
      .set('Authorization', `Bearer ${receptionA}`)
      .send({ reason: 'Va al laboratorio de enfrente' })
      .expect((response) => expect(response.status).toBeLessThan(300));

    await until(() => ofKind(streamA, 'agenda').length === 1);
    expect(JSON.parse(ofKind(streamA, 'agenda')[0]!.data)).toEqual({
      kind: 'agenda',
      siteId: siteA,
    });
    await settled(streamB);
    expect(ofKind(streamB, 'agenda')).toEqual([]);
  });
  /** AU-097, EN-336. The reference the attention's own screen reads. */
  const liveRefOf = async (token: string, encounterId: string) =>
    (
      (
        await request(app.getHttpServer())
          .get(`/api/v1/encounters/${encounterId}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200)
      ).body as { liveRef: string }
    ).liveRef;

  it('EN-285: corregir la codificación de una atención de A avisa `encounter` a la consulta de A, y no a la de B (control: la misma ruta en B)', async () => {
    const doctorA = await doctorAt(siteA, 'medico.norte@clinica.ec');
    const doctorB = await doctorAt(siteB, 'medico.sur@clinica.ec');
    const encounterAt = async (siteId: string, practitioner: string) =>
      (
        await createEncounter(prisma, {
          siteId,
          practitionerId: practitioner,
          patientId: (await createPatient(prisma)).id,
        })
      ).id;
    const inA = await encounterAt(siteA, doctorA.practitionerId);
    const inB = await encounterAt(siteB, doctorB.practitionerId);
    const streamA = await openStream(doctorA.token);
    const streamB = await openStream(doctorB.token);
    const correct = (token: string, encounterId: string) =>
      request(app.getHttpServer())
        .patch(`/api/v1/encounters/${encounterId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ visitSequence: 'SUBSEQUENT' })
        .expect(200);

    await correct(doctorA.token, inA);

    // AU-097, EN-336: with the opaque reference of THAT attention —the one
    // its own screen reads— and never its identifier.
    await until(() => ofKind(streamA, 'encounter').length === 1);
    expect(JSON.parse(ofKind(streamA, 'encounter')[0]!.data)).toEqual({
      kind: 'encounter',
      siteId: siteA,
      ref: await liveRefOf(doctorA.token, inA),
    });
    expect(ofKind(streamA, 'encounter')[0]!.data).not.toContain(inA);
    await settled(streamB);
    expect(ofKind(streamB, 'encounter')).toEqual([]);
    // Control positivo: B hears its own site's write, and only that one.
    await correct(doctorB.token, inB);
    await until(() => ofKind(streamB, 'encounter').length === 1);
    // EN-336: the reference names the attention, not the site or the key.
    const refOfB = await liveRefOf(doctorB.token, inB);
    expect(JSON.parse(ofKind(streamB, 'encounter')[0]!.data)).toEqual({
      kind: 'encounter',
      siteId: siteB,
      ref: refOfB,
    });
    expect(refOfB).not.toBe(await liveRefOf(doctorA.token, inA));
    await settled(streamA);
    expect(ofKind(streamA, 'encounter')).toHaveLength(1);
    expect(ofKind(streamB, 'encounter')).toHaveLength(1);
  });

  it('EN-286: «sin alergias conocidas» avisa `encounter` y `agenda` donde la persona está hoy —atención abierta, cita de hoy— y en ninguna otra sede', async () => {
    const doctorA = await doctorAt(siteA, 'medico.norte@clinica.ec');
    const doctorB = await doctorAt(siteB, 'medico.sur@clinica.ec');
    const receptionA = await account('recepcion.norte@clinica.ec', 'RECEPCION', siteA); // prettier-ignore
    const noneKnown = (token: string, patientId: string) =>
      request(app.getHttpServer())
        .post(`/api/v1/patients/${patientId}/allergies/none-known`)
        .set('Authorization', `Bearer ${token}`)
        .expect(201);

    // At A: an attention still open. At B: nothing today —an attention
    // annulled and an appointment two days ahead do not count.
    const patient = (await createPatient(prisma)).id;
    const openAtA = await createEncounter(prisma, { siteId: siteA, practitionerId, patientId: patient }); // prettier-ignore
    const ended = await createEncounter(prisma, { siteId: siteB, practitionerId, patientId: patient }); // prettier-ignore
    const annulledAt = new Date();
    const annuller = await prisma.user.findUniqueOrThrow({ where: { email: 'medico.sur@clinica.ec' } }); // prettier-ignore
    await prisma.encounter.update({
      where: { id: ended.id },
      data: { status: 'ENTERED_IN_ERROR', endedAt: annulledAt, enteredInErrorById: annuller.id, enteredInErrorAt: annulledAt }, // prettier-ignore
    });
    await appointment(siteB, { patientId: patient });

    const streamA = await openStream(doctorA.token);
    const streamB = await openStream(doctorB.token);
    const boardA = await openStream(receptionA);

    await noneKnown(doctorA.token, patient);

    await until(() => ofKind(streamA, 'encounter').length === 1);
    await until(() => ofKind(boardA, 'agenda').length === 1);
    // EN-336: one per attention, with its reference.
    expect(JSON.parse(ofKind(streamA, 'encounter')[0]!.data)).toEqual({
      kind: 'encounter',
      siteId: siteA,
      ref: await liveRefOf(doctorA.token, openAtA.id),
    });
    await settled(streamB);
    expect(ofKind(streamB, 'encounter')).toEqual([]);

    // Control positivo: someone with an appointment TODAY at B — B hears it,
    // without a reference: there is no attention of hers to name (EN-336).
    const today = await appointment(siteB, { today: true });
    const atB = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: today } }); // prettier-ignore
    await noneKnown(doctorB.token, atB.patientId!);
    await until(() => ofKind(streamB, 'encounter').length === 1);
    expect(JSON.parse(ofKind(streamB, 'encounter')[0]!.data)).toEqual({
      kind: 'encounter',
      siteId: siteB,
    });
    await settled(streamA);
    expect(ofKind(streamA, 'encounter')).toHaveLength(1);
  });
});

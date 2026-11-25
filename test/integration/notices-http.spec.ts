import { randomUUID } from 'node:crypto';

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
import { NOTICES_CLOCK } from '../../src/modules/notices/application/notices.store';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { addMonths, clinicalDateOf } from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * REQ-195, D-311 — the bell, V1, against a real PostgreSQL 18.
 *
 * What only the base can show: that the CHECK `notice_read_key_shape` keeps
 * free text out of a key whoever writes, that «read» is one row per person
 * and key that keeps its first instant, and that each notice is computed from
 * the state — the ready patient of MY attention, MY drafts at the sites still
 * in my scope — and goes away by itself when its cause is resolved.
 *
 * The clock is the module's, injected; every instant is derived from `NOW`,
 * and the patient's birth date from today's clinical date in
 * `America/Guayaquil`. None is written by hand.
 */
const PASSWORD = 'el caballo come alfalfa';
const NOW = new Date();
const TODAY = clinicalDateOf(NOW);
const minutesFromNow = (minutes: number): Date =>
  new Date(NOW.getTime() + minutes * 60_000);
/** Forty years and two months before today: 40 whole years at the opening. */
const BIRTH_DATE = new Date(`${addMonths(TODAY, -(40 * 12 + 2))}T00:00:00Z`);

interface Notice {
  key: string;
  noticeClass: 'priority' | 'ready' | 'note' | 'prescription';
  siteId: string;
  siteName: string;
  at: string;
  patientName: string;
  /** Every class but `priority`, whose context is the waiting room. */
  encounterId?: string;
  read: boolean;
  /** AV-014. */
  agendaEntryId?: string;
  triageLevel?: 'RED' | 'ORANGE';
  /** AV-007. The `ready` notice: its red findings, by code. */
  redFindings?: string[];
}

interface NoticeList {
  notices: Notice[];
  queueReadKeys: string[];
}

/** RFC 9457, as `problem-details.filter.ts` writes it. */
interface Problem {
  code: string;
  errors?: { field: string; code: string; message: string }[];
}

interface SignedIn {
  token: string;
  email: string;
  userId: string;
  practitionerId: string;
  grantIds: string[];
}

describe('notices: la campana de avisos, servidor V1', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let sequence = 0;
  /** The bell's clock. Moved on purpose by the test of the first instant. */
  let clock = NOW;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    clock = NOW;

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(NOTICES_CLOCK)
        .useValue(() => clock)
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
    // Truncation recreates the roles with fresh ids: without this every
    // request answers 403.
    registry.invalidate();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  /**
   * A person with a password, a practitioner profile linked to every site
   * given and ONE grant of `roleCode` per site — `null` is a clinic-wide
   * grant —, signed in through the API.
   */
  async function signIn(
    roleCode: string,
    siteIds: (string | null)[],
  ): Promise<SignedIn> {
    sequence += 1;
    const email = `campana-${sequence}@clinica.ec`;
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Gabriela',
        lastName: 'Mera',
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const practitioner = await prisma.practitioner.create({
      data: { userId: user.id },
    });
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    const grantIds: string[] = [];
    for (const siteId of siteIds) {
      // `canAttend: false`: by default the fixture also grants `record:write`
      // at the site (AG-218), and who holds `record:write` is exactly what
      // AV-014 tests. The role given here is the person's whole authority.
      if (siteId)
        await linkPractitionerToSite(prisma, practitioner.id, siteId, {
          canAttend: false,
        });
      const grant = await prisma.userRoleGrant.create({
        data: { userId: user.id, roleId: role.id, siteId },
      });
      grantIds.push(grant.id);
    }
    return {
      token: await login(email),
      email,
      userId: user.id,
      practitionerId: practitioner.id,
      grantIds,
    };
  }

  const list = (token: string, siteId: string) =>
    request(app.getHttpServer())
      .get('/api/v1/notices')
      .query({ siteId })
      .set('Authorization', `Bearer ${token}`);

  const noticesOf = async (token: string, siteId: string) =>
    (await list(token, siteId).expect(200)).body as NoticeList;

  const markRead = (token: string, keys: string[]) =>
    request(app.getHttpServer())
      .post('/api/v1/notices/read')
      .set('Authorization', `Bearer ${token}`)
      .send({ keys });

  const keysOf = (body: NoticeList) => body.notices.map((each) => each.key);

  /** An open attention of `practitionerId` at `siteId`, opened 20 min ago. */
  async function anAttention(siteId: string, practitionerId: string) {
    const patient = await createPatient(prisma, { birthDate: BIRTH_DATE });
    const encounter = await createEncounter(prisma, {
      siteId,
      practitionerId,
      patientId: patient.id,
      startedAt: minutesFromNow(-20),
    });
    return { patient, encounter };
  }

  /**
   * AV-006. An appointment whose attention is open and whose patient is
   * READY: checked in, assessed at the door (art. 10) and ready since
   * `readyAt` — status and instant together, as
   * `agenda_entry_subject_status_carries_its_instant` demands.
   */
  async function aReadyAttention(
    siteId: string,
    doctor: { practitionerId: string; userId: string },
  ) {
    const patient = await createPatient(prisma, { birthDate: BIRTH_DATE });
    const startedAt = minutesFromNow(-20);
    const entry = await prisma.agendaEntry.create({
      data: {
        kind: 'APPOINTMENT',
        bookingChannel: 'PHONE',
        siteId,
        practitionerId: doctor.practitionerId,
        patientId: patient.id,
        startsAt: minutesFromNow(-30),
        endsAt: minutesFromNow(-10),
      },
    });
    const encounter = await createEncounter(prisma, {
      siteId,
      practitionerId: doctor.practitionerId,
      patientId: patient.id,
      agendaEntryId: entry.id,
      startedAt,
    });
    const readyAt = minutesFromNow(-5);
    await prisma.agendaEntry.update({
      where: { id: entry.id },
      data: {
        status: 'CHECKED_IN',
        checkedInAt: startedAt,
        subjectStatus: 'READY',
        subjectStatusAt: readyAt,
        emergencyAssessedAt: startedAt,
        emergencyAssessedById: doctor.userId,
      },
    });
    return { patient, entry, encounter, readyAt };
  }

  /** A 002 in draft, written by `authorId`, on `encounterId`. */
  async function aDraftNote(encounterId: string, authorId: string) {
    const id = randomUUID();
    return prisma.clinicalNote.create({
      data: {
        id,
        chainId: id,
        encounterId,
        formCode: '002',
        formVersion: '1',
        content: { motivoConsulta: 'Cefalea de tres días' },
        authorId,
      },
    });
  }

  describe('AV-003 la forma de la clave', () => {
    it('AV-003 the database refuses a key outside the vocabulary of its class (notice_read_key_shape) and admits note:<uuid>, ready:<uuid>:<ms> and critical:<uuid>:<n>', async () => {
      const user = await createUser(prisma);
      const subject = randomUUID();
      const store = (noticeKey: string) =>
        prisma.noticeRead.create({
          data: { userId: user.id, noticeKey, readAt: NOW },
        });

      // CONTROL POSITIVO: the two shapes of the vocabulary go in.
      await store(`note:${subject}`);
      await store(`ready:${subject}:${NOW.getTime()}`);
      await store(`critical:${subject}:42`);
      await expect(
        prisma.noticeRead.count({ where: { userId: user.id } }),
      ).resolves.toBe(3);

      for (const outside of [
        'texto libre del paciente',
        `referral:${subject}`,
        'note:not-a-uuid',
        `note:${subject.toUpperCase()}`,
        `note:${subject} con texto`,
        `ready:${subject}:hace-un-rato`,
        `ready:${subject}:${'9'.repeat(16)}`,
        `ready:${subject}:`,
        // AV-003. Per class: a recurring fact carries its number, a lasting
        // one does not.
        `critical:${subject}`,
        `ready:${subject}`,
        `note:${subject}:1`,
        `order:${subject}:${NOW.getTime()}`,
      ]) {
        await expect(store(outside), outside).rejects.toThrow(
          /notice_read_key_shape/,
        );
      }
      await expect(
        prisma.noticeRead.count({ where: { userId: user.id } }),
      ).resolves.toBe(3);
    });

    it('AV-003 POST /notices/read refuses the whole request when one key is not a key or more than 100 arrive, and stores nothing', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const rows = () =>
        prisma.noticeRead.count({ where: { userId: doctor.userId } });

      // CONTROL POSITIVO: a key of the vocabulary, by the same route.
      await markRead(doctor.token, [`note:${randomUUID()}`]).expect(204);
      await expect(rows()).resolves.toBe(1);

      // One bad key sinks the valid one beside it. 422, as every validation
      // of a body in this API (`problem-details.filter.ts`), naming the key.
      const badKey = await markRead(doctor.token, [
        `note:${randomUUID()}`,
        'nota del paciente: dolor torácico',
      ]).expect(422);
      expect(badKey.body as Problem).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'keys[1]', message: 'Aviso no reconocido' }],
      });
      await expect(rows()).resolves.toBe(1);

      // A key of the vocabulary with the wrong shape for its class, too.
      const wrongShape = await markRead(doctor.token, [
        `critical:${randomUUID()}`,
      ]).expect(422);
      expect(wrongShape.body as Problem).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'keys[0]', message: 'Aviso no reconocido' }],
      });
      await expect(rows()).resolves.toBe(1);

      // Nothing to mark is not a request either.
      const none = await markRead(doctor.token, []).expect(422);
      expect(none.body as Problem).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'keys', message: 'Indique al menos un aviso' }],
      });
      await expect(rows()).resolves.toBe(1);

      const keys = (count: number) =>
        Array.from({ length: count }, () => `order:${randomUUID()}`);
      // 101, every one well formed: refused whole.
      const tooMany = await markRead(doctor.token, keys(101)).expect(422);
      expect(tooMany.body as Problem).toMatchObject({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'keys', message: 'Hasta 100 avisos a la vez' }],
      });
      await expect(rows()).resolves.toBe(1);
      // CONTROL POSITIVO of the limit: exactly 100 go in.
      await markRead(doctor.token, keys(100)).expect(204);
      await expect(rows()).resolves.toBe(101);
    });
  });

  describe('AV-002 leído, por persona', () => {
    it('AV-002 marking twice answers the same, keeps one row with the first instant, and changes nothing else', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const { encounter } = await anAttention(site.id, doctor.practitionerId);
      const note = await aDraftNote(encounter.id, doctor.practitionerId);
      const key = `note:${note.id}`;

      const before = await noticesOf(doctor.token, site.id);
      expect(before.notices).toEqual([
        expect.objectContaining({ key, noticeClass: 'note', read: false }),
      ]);

      await markRead(doctor.token, [key]).expect(204);
      clock = minutesFromNow(1);
      await markRead(doctor.token, [key]).expect(204);

      const rows = await prisma.noticeRead.findMany({
        where: { userId: doctor.userId },
      });
      expect(rows).toEqual([
        { userId: doctor.userId, noticeKey: key, readAt: NOW },
      ]);

      // Read changes the flag and nothing else: the draft is still a draft,
      // still served, untouched.
      const after = await noticesOf(doctor.token, site.id);
      expect(after.notices).toEqual([{ ...before.notices[0], read: true }]);
      const stored = await prisma.clinicalNote.findUniqueOrThrow({
        where: { id: note.id },
      });
      expect(stored.status).toBe('DRAFT');
      expect(stored.updatedAt).toEqual(note.updatedAt);
      expect(stored.revision).toBe(note.revision);
    });

    it('AV-002 AV-004 what one person read is hers alone: a colleague does not see it read', async () => {
      const site = await createSite(prisma);
      const reader = await signIn('MEDICO', [site.id]);
      const colleague = await signIn('MEDICO', [site.id]);
      const key = `critical:${randomUUID()}:7`;

      await markRead(reader.token, [key]).expect(204);

      // CONTROL POSITIVO: whoever marked it sees it read.
      expect((await noticesOf(reader.token, site.id)).queueReadKeys).toEqual([
        key,
      ]);
      expect((await noticesOf(colleague.token, site.id)).queueReadKeys).toEqual(
        [],
      );
      await expect(
        prisma.noticeRead.count({ where: { userId: colleague.userId } }),
      ).resolves.toBe(0);
    });
  });

  describe('AV-001 AV-006 AV-007 listo para consulta', () => {
    it('AV-001 AV-006 serves ready only to the practitioner of the attention, keyed with the instant it became ready, and stops when the patient goes in', async () => {
      const site = await createSite(prisma, 'Sede Norte');
      const doctor = await signIn('MEDICO', [site.id]);
      const colleague = await signIn('MEDICO', [site.id]);
      const { entry, encounter, readyAt } = await aReadyAttention(
        site.id,
        doctor,
      );

      // CONTROL POSITIVO: the practitioner of the attention gets it.
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        {
          key: `ready:${encounter.id}:${readyAt.getTime()}`,
          noticeClass: 'ready',
          siteId: site.id,
          siteName: 'Sede Norte',
          at: readyAt.toISOString(),
          patientName: 'Guamán, María',
          encounterId: encounter.id,
          read: false,
          // No taking yet: nothing red.
          redFindings: [],
        },
      ]);
      // A colleague with record:read at the same site does not.
      expect((await noticesOf(colleague.token, site.id)).notices).toEqual([]);

      // The patient goes in: the cause is resolved, the notice goes away.
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: {
          status: 'IN_PROGRESS',
          subjectStatus: 'RECEIVING_CARE',
          subjectStatusAt: minutesFromNow(-1),
        },
      });
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
    });

    it('AV-007 the ready notice names the red findings of the last taking, at the site altitude, and carries no vital sign', async () => {
      const site = await createSite(prisma, 'Sede Quito');
      await prisma.site.update({
        where: { id: site.id },
        data: { altitudeMeters: 2850 },
      });
      const doctor = await signIn('MEDICO', [site.id]);
      const { encounter, readyAt } = await aReadyAttention(site.id, doctor);
      const taking = {
        encounterId: encounter.id,
        weightKg: 70,
        heightCm: 170,
        // `encounter_vitals_height_needs_position`.
        heightPosition: 'STANDING' as const,
        systolicBp: 118,
        diastolicBp: 76,
        heartRate: 88,
        respiratoryRate: 18,
        temperatureC: 36.8,
        // 89 % at 2 850 m: amber, not red (EN-310).
        oxygenSaturation: 89,
        presentingComplaint: 'Dolor de cabeza',
        recordedById: doctor.userId,
      };
      await prisma.encounterVitals.create({ data: taking });
      const ready = {
        key: `ready:${encounter.id}:${readyAt.getTime()}`,
        noticeClass: 'ready',
        siteId: site.id,
        siteName: 'Sede Quito',
        at: readyAt.toISOString(),
        patientName: 'Guamán, María',
        encounterId: encounter.id,
        read: false,
      };

      // CONTROL POSITIVO of the altitude: what is amber at the site is not
      // a red finding. The exact object: no sign, age, altitude nor setting.
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        { ...ready, redFindings: [] },
      ]);

      // A correction of the taking to 83 %: red at 2 850 m too.
      await prisma.encounterVitals.update({
        where: { encounterId: encounter.id },
        data: {
          oxygenSaturation: 83,
          correctedById: doctor.userId,
          correctedAt: NOW,
        },
      });
      const body = await noticesOf(doctor.token, site.id);
      expect(body.notices).toEqual([{ ...ready, redFindings: ['HYPOXAEMIA'] }]);
      // Nothing of the taking travels, not even as free text.
      expect(JSON.stringify(body)).not.toContain('Dolor de cabeza');
    });
  });

  describe('AV-008 AV-009 los borradores propios', () => {
    it('AV-008 serves the draft note to its author until it is signed', async () => {
      const site = await createSite(prisma, 'Sede Norte');
      const doctor = await signIn('MEDICO', [site.id]);
      const colleague = await signIn('MEDICO', [site.id]);
      const { encounter } = await anAttention(site.id, doctor.practitionerId);
      const note = await aDraftNote(encounter.id, doctor.practitionerId);

      // CONTROL POSITIVO: the author gets it, with its context.
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        {
          key: `note:${note.id}`,
          noticeClass: 'note',
          siteId: site.id,
          siteName: 'Sede Norte',
          at: note.createdAt.toISOString(),
          patientName: 'Guamán, María',
          encounterId: encounter.id,
          read: false,
        },
      ]);
      // Nobody else's draft.
      expect((await noticesOf(colleague.token, site.id)).notices).toEqual([]);

      await prisma.clinicalNote.update({
        where: { id: note.id },
        data: {
          status: 'SIGNED',
          signedById: doctor.practitionerId,
          signedAt: NOW,
          contentHash: 'a'.repeat(64),
        },
      });
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
    });

    it('AV-008 a draft note of an annulled attention is not served', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const { encounter } = await anAttention(site.id, doctor.practitionerId);
      const note = await aDraftNote(encounter.id, doctor.practitionerId);

      // CONTROL POSITIVO: served while the attention stands.
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([
        `note:${note.id}`,
      ]);

      await prisma.encounter.update({
        where: { id: encounter.id },
        data: {
          status: 'ENTERED_IN_ERROR',
          endedAt: NOW,
          enteredInErrorReason: 'Atención abierta a otro paciente',
          enteredInErrorById: doctor.userId,
          enteredInErrorAt: NOW,
        },
      });

      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
      // Still a draft: what went away is the notice, not the note.
      await expect(
        prisma.clinicalNote.findUniqueOrThrow({ where: { id: note.id } }),
      ).resolves.toMatchObject({ status: 'DRAFT' });
    });

    it('AV-008 a draft note is told while its attention is on hold, and not once it was interrupted, when it can no longer be signed', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const { encounter } = await anAttention(site.id, doctor.practitionerId);
      const note = await aDraftNote(encounter.id, doctor.practitionerId);

      // CONTROL POSITIVO: on hold (EN-128) the draft can still be signed.
      await prisma.encounter.update({
        where: { id: encounter.id },
        data: {
          status: 'ON_HOLD',
          holdReason: 'Fue al laboratorio',
          heldById: doctor.userId,
          heldAt: minutesFromNow(-10),
        },
      });
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([
        `note:${note.id}`,
      ]);

      // Interrupted (EN-129): EN-169 freezes the draft, so nobody could ever
      // act on its notice.
      await prisma.encounter.update({
        where: { id: encounter.id },
        data: {
          status: 'DISCONTINUED',
          endedAt: NOW,
          discontinuedReason: 'Se retiró sin ser atendido',
          discontinuedOrigin: 'PATIENT',
          discontinuedById: doctor.userId,
          discontinuedAt: NOW,
        },
      });
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
      await expect(
        prisma.clinicalNote.findUniqueOrThrow({ where: { id: note.id } }),
      ).resolves.toMatchObject({ status: 'DRAFT' });
    });

    it('AV-008 a draft prescription of an interrupted attention is still told, since it can still be discarded', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const { encounter } = await anAttention(site.id, doctor.practitionerId);
      const prescription = await prisma.prescription.create({
        data: {
          encounterId: encounter.id,
          siteId: site.id,
          prescriberId: doctor.practitionerId,
        },
      });
      // CONTROL POSITIVO: told while the attention is open.
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([
        `prescription:${prescription.id}`,
      ]);

      await prisma.encounter.update({
        where: { id: encounter.id },
        data: {
          status: 'DISCONTINUED',
          endedAt: NOW,
          discontinuedReason: 'Se retiró sin ser atendido',
          discontinuedOrigin: 'PATIENT',
          discontinuedById: doctor.userId,
          discontinuedAt: NOW,
        },
      });

      // PR-011 asks nothing of the attention: the draft is still discardable,
      // so its notice still asks for that.
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([
        `prescription:${prescription.id}`,
      ]);
      await prisma.prescription.update({
        where: { id: prescription.id },
        data: {
          status: 'DISCARDED',
          discardedAt: NOW,
          discardedById: doctor.userId,
        },
      });
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
    });

    it('AV-008 serves the draft prescription to its prescriber until it is discarded', async () => {
      const site = await createSite(prisma, 'Sede Norte');
      const doctor = await signIn('MEDICO', [site.id]);
      const colleague = await signIn('MEDICO', [site.id]);
      const { encounter } = await anAttention(site.id, doctor.practitionerId);
      const prescription = await prisma.prescription.create({
        data: {
          encounterId: encounter.id,
          siteId: site.id,
          prescriberId: doctor.practitionerId,
        },
      });

      // CONTROL POSITIVO: the prescriber gets it.
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        {
          key: `prescription:${prescription.id}`,
          noticeClass: 'prescription',
          siteId: site.id,
          siteName: 'Sede Norte',
          at: prescription.createdAt.toISOString(),
          patientName: 'Guamán, María',
          encounterId: encounter.id,
          read: false,
        },
      ]);
      expect((await noticesOf(colleague.token, site.id)).notices).toEqual([]);

      await prisma.prescription.update({
        where: { id: prescription.id },
        data: {
          status: 'DISCARDED',
          discardedAt: NOW,
          discardedById: doctor.userId,
          discardReason: 'Duplicada',
        },
      });
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
    });

    it('AV-008 AV-009 serves drafts of every site in scope, and not one of a site that left it', async () => {
      const norte = await createSite(prisma, 'Sede Norte');
      const sur = await createSite(prisma, 'Sede Sur');
      const doctor = await signIn('MEDICO', [norte.id, sur.id]);
      const here = await anAttention(norte.id, doctor.practitionerId);
      const there = await anAttention(sur.id, doctor.practitionerId);
      const noteHere = await aDraftNote(here.encounter.id, doctor.practitionerId); // prettier-ignore
      const noteThere = await aDraftNote(there.encounter.id, doctor.practitionerId); // prettier-ignore

      // CONTROL POSITIVO: with both grants, the bell of Norte carries the
      // draft of Sur too (drafts follow the person, not the active site).
      expect(keysOf(await noticesOf(doctor.token, norte.id)).sort()).toEqual(
        [`note:${noteHere.id}`, `note:${noteThere.id}`].sort(),
      );

      // Sur leaves the scope; the grants travel in the session, so sign in
      // again.
      await prisma.userRoleGrant.update({
        where: { id: doctor.grantIds[1] },
        // Now, not the file's NOW: the grant was made after it.
        data: { revokedAt: new Date() },
      });
      const token = await login(doctor.email);

      expect(keysOf(await noticesOf(token, norte.id))).toEqual([
        `note:${noteHere.id}`,
      ]);
    });

    it('AV-009 a clinic-wide grant serves the drafts of every site', async () => {
      const norte = await createSite(prisma, 'Sede Norte');
      const sur = await createSite(prisma, 'Sede Sur');
      const doctor = await signIn('MEDICO', [null]);
      const here = await anAttention(norte.id, doctor.practitionerId);
      const there = await anAttention(sur.id, doctor.practitionerId);
      const noteHere = await aDraftNote(here.encounter.id, doctor.practitionerId); // prettier-ignore
      const noteThere = await aDraftNote(there.encounter.id, doctor.practitionerId); // prettier-ignore

      const body = await noticesOf(doctor.token, norte.id);
      expect(keysOf(body).sort()).toEqual(
        [`note:${noteHere.id}`, `note:${noteThere.id}`].sort(),
      );
      // Each one says where it is.
      expect(
        body.notices.find((each) => each.key === `note:${noteThere.id}`),
      ).toMatchObject({ siteId: sur.id, siteName: 'Sede Sur' });
    });
  });

  describe('AV-005 la sede pedida', () => {
    it('AV-005 refuses a site outside the caller’s scope without saying whether there are notices', async () => {
      const norte = await createSite(prisma);
      const sur = await createSite(prisma);
      const doctor = await signIn('MEDICO', [norte.id]);
      // Something to tell at Sur, so a leak would show.
      const atSur = await aReadyAttention(sur.id, doctor);

      // CONTROL POSITIVO: the site in scope answers.
      await list(doctor.token, norte.id).expect(200);

      const refused = await list(doctor.token, sur.id).expect(403);
      expect((refused.body as Problem).code).toBe('SITE_SCOPE_DENIED');
      // Nothing of what is there: no patient, no attention, no appointment.
      // (The site requested does travel back, in `instance`: it is the path.)
      expect(refused.text).not.toContain('Guamán');
      expect(refused.text).not.toContain(atSur.encounter.id);
      expect(refused.text).not.toContain(atSur.entry.id);
      expect(refused.body).not.toHaveProperty('notices');
    });

    it('AV-005 asks for record:read: reception is refused at its own site, and without a session nobody gets in', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const reception = await signIn('RECEPCION', [site.id]);

      // CONTROL POSITIVO.
      await list(doctor.token, site.id).expect(200);

      await list(reception.token, site.id).expect(403);
      await request(app.getHttpServer())
        .get('/api/v1/notices')
        .query({ siteId: site.id })
        .expect(401);
    });
  });

  describe('AV-004 lo leído de las colas de orders', () => {
    it('AV-004 returns the read critical: and order: keys, and none of the other classes', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      // AV-004. `critical:<report>:<result>`: the result's id, not an instant.
      const critical = `critical:${randomUUID()}:7`;
      const order = `order:${randomUUID()}`;

      await markRead(doctor.token, [
        critical,
        order,
        `note:${randomUUID()}`,
        `prescription:${randomUUID()}`,
        `ready:${randomUUID()}:${NOW.getTime()}`,
        `priority:${randomUUID()}:${NOW.getTime()}`,
      ]).expect(204);

      // Six stored, two of them from the queues.
      await expect(
        prisma.noticeRead.count({ where: { userId: doctor.userId } }),
      ).resolves.toBe(6);
      const { queueReadKeys } = await noticesOf(doctor.token, site.id);
      expect([...queueReadKeys].sort()).toEqual([critical, order].sort());
    });
  });

  describe('AV-010 sin bitácora de acceso', () => {
    it('AV-010 reading the bell writes nothing in the access audit, even when it names patients', async () => {
      const site = await createSite(prisma);
      const doctor = await signIn('MEDICO', [site.id]);
      const { encounter } = await aReadyAttention(site.id, doctor);
      await aDraftNote(encounter.id, doctor.practitionerId);
      const before = await prisma.accessAudit.count();

      const body = await noticesOf(doctor.token, site.id);

      // CONTROL POSITIVO: the read did serve two notices about a patient.
      expect(body.notices.map((each) => each.noticeClass).sort()).toEqual([
        'note',
        'ready',
      ]);
      expect(body.notices[0]?.patientName).toBe('Guamán, María');
      await expect(prisma.accessAudit.count()).resolves.toBe(before);
    });
  });
  describe('AV-014 AV-015 AV-016 el prioritario en sala', () => {
    /**
     * AG-193. A patient in the waiting room — checked in, `ARRIVED`, not
     * released —, the one state `agenda_triage_assignment_patient_is_waiting`
     * admits a colour in. Each one with its own practitioner and patient, so
     * two of them in a test never meet in an `EXCLUDE`.
     */
    async function aWaitingPatient(
      siteId: string,
      assessorId: string,
      practitionerId?: string,
    ) {
      const practitioner = practitionerId
        ? { id: practitionerId }
        : await createPractitioner(prisma);
      const patient = await createPatient(prisma, { birthDate: BIRTH_DATE });
      const arrivedAt = minutesFromNow(-30);
      const entry = await prisma.agendaEntry.create({
        data: {
          kind: 'APPOINTMENT',
          bookingChannel: 'PHONE',
          siteId,
          practitionerId: practitioner.id,
          patientId: patient.id,
          startsAt: minutesFromNow(-20),
          endsAt: minutesFromNow(10),
        },
      });
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: {
          status: 'CHECKED_IN',
          checkedInAt: arrivedAt,
          subjectStatus: 'ARRIVED',
          subjectStatusAt: arrivedAt,
          emergencyAssessedAt: arrivedAt,
          emergencyAssessedById: assessorId,
        },
      });
      return entry;
    }

    /**
     * AG-193. A colour by the only path the base admits: a row of the trail.
     * Its trigger sets `previous_level` and writes the entry's current one.
     */
    const colour = (
      agendaEntryId: string,
      level: 'RED' | 'ORANGE' | 'YELLOW',
      assignedById: string,
      assignedAt: Date,
      reason?: string,
    ) =>
      prisma.agendaTriageAssignment.create({
        data: { agendaEntryId, level, assignedById, assignedAt, reason },
      });

    /** A role holding `record:read` alone: the bell, without the record. */
    async function aReaderRole() {
      await prisma.role.create({
        data: {
          code: 'SOLO_LECTURA',
          name: 'Sólo lectura de historia',
          permissions: { create: { permissionCode: 'record:read' } },
        },
      });
      registry.invalidate();
    }

    it('AV-014 serves priority to whoever has record:write at the site, keyed with the instant it turned orange, and not to reception, a reader, nor whoever set the colour', async () => {
      const site = await createSite(prisma, 'Sede Norte');
      // Whoever sets the colour also holds record:write (MEDICO), so the only
      // reason left for not telling them is that they set it.
      const nurse = await signIn('MEDICO', [site.id]);
      const doctor = await signIn('MEDICO', [site.id]);
      await aReaderRole();
      const reader = await signIn('SOLO_LECTURA', [site.id]);
      const reception = await signIn('RECEPCION', [site.id]);
      const entry = await aWaitingPatient(site.id, nurse.userId);
      const orangeAt = minutesFromNow(-10);
      await colour(entry.id, 'ORANGE', nurse.userId, orangeAt);

      // CONTROL POSITIVO: a doctor of the site is told.
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        {
          key: `priority:${entry.id}:${orangeAt.getTime()}`,
          noticeClass: 'priority',
          siteId: site.id,
          siteName: 'Sede Norte',
          at: orangeAt.toISOString(),
          patientName: 'Guamán, María',
          agendaEntryId: entry.id,
          triageLevel: 'ORANGE',
          read: false,
        },
      ]);
      // record:read without record:write: the bell, without the priority.
      expect((await noticesOf(reader.token, site.id)).notices).toEqual([]);
      // Reception has no bell at all (no record:read).
      await list(reception.token, site.id).expect(403);
      // Whoever set the colour already knows.
      expect((await noticesOf(nurse.token, site.id)).notices).toEqual([]);
    });

    it('AV-014 nursing of the site is told, and nursing of another site is not', async () => {
      const norte = await createSite(prisma, 'Sede Norte');
      const sur = await createSite(prisma, 'Sede Sur');
      const setter = await signIn('MEDICO', [norte.id]);
      // The real role: `nursing:write` and `record:read`, no `record:write`.
      const nurse = await signIn('ENFERMERIA', [norte.id]);
      const nurseElsewhere = await signIn('ENFERMERIA', [sur.id]);
      const entry = await aWaitingPatient(norte.id, setter.userId);
      const orangeAt = minutesFromNow(-10);
      await colour(entry.id, 'ORANGE', setter.userId, orangeAt);

      // CONTROL POSITIVO: nursing at the patient's site.
      expect((await noticesOf(nurse.token, norte.id)).notices).toEqual([
        expect.objectContaining({
          key: `priority:${entry.id}:${orangeAt.getTime()}`,
          noticeClass: 'priority',
          triageLevel: 'ORANGE',
          read: false,
        }),
      ]);
      // Nursing of Sur, at her own site: nothing of Norte.
      expect((await noticesOf(nurseElsewhere.token, sur.id)).notices).toEqual(
        [],
      );
      // And Norte is not hers to ask for.
      await list(nurseElsewhere.token, norte.id).expect(403);
    });

    it('AV-014 two colours at the same instant: the one in force is the one the appointment carries, and the key dates its raise', async () => {
      const site = await createSite(prisma);
      const first = await signIn('MEDICO', [site.id]);
      const second = await signIn('MEDICO', [site.id]);
      const doctor = await signIn('MEDICO', [site.id]);
      const entry = await aWaitingPatient(site.id, first.userId);
      await colour(entry.id, 'RED', first.userId, minutesFromNow(-10));
      // Lowered and raised again at ONE instant, by two people: the trigger
      // refuses only an earlier instant, so both go in.
      const tiedAt = minutesFromNow(-5);
      await colour(entry.id, 'YELLOW', first.userId, tiedAt, 'Signos normales al repetir'); // prettier-ignore
      await colour(entry.id, 'ORANGE', second.userId, tiedAt);

      // CONTROL POSITIVO: the base chained them; orange is in force.
      await expect(
        prisma.agendaEntry.findUniqueOrThrow({ where: { id: entry.id } }),
      ).resolves.toMatchObject({
        triageLevel: 'ORANGE',
        triageLevelAt: tiedAt,
      });

      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        expect.objectContaining({
          key: `priority:${entry.id}:${tiedAt.getTime()}`,
          triageLevel: 'ORANGE',
          at: tiedAt.toISOString(),
        }),
      ]);
      // The raise the key comes from is the second's (yellow → orange), so
      // she is spared and the first is told (AV-018).
      expect((await noticesOf(second.token, site.id)).notices).toEqual([]);
      expect(keysOf(await noticesOf(first.token, site.id))).toEqual([
        `priority:${entry.id}:${tiedAt.getTime()}`,
      ]);
    });

    it('AV-018 two setters: whoever raised it to orange is not told once a colleague turns it red, and the colleague is', async () => {
      const site = await createSite(prisma);
      const raiser = await signIn('MEDICO', [site.id]);
      const changer = await signIn('MEDICO', [site.id]);
      const entry = await aWaitingPatient(site.id, raiser.userId);
      const orangeAt = minutesFromNow(-10);
      const key = `priority:${entry.id}:${orangeAt.getTime()}`;
      await colour(entry.id, 'ORANGE', raiser.userId, orangeAt);

      // CONTROL POSITIVO: while the colour is hers, the raiser is not told
      // and the colleague is.
      expect((await noticesOf(raiser.token, site.id)).notices).toEqual([]);
      expect(keysOf(await noticesOf(changer.token, site.id))).toEqual([key]);

      await colour(entry.id, 'RED', changer.userId, minutesFromNow(-5));

      // Whoever raised it is still spared, and the key does not move: the
      // change between red and orange is not a raise (D-315 §3).
      expect((await noticesOf(raiser.token, site.id)).notices).toEqual([]);
      expect((await noticesOf(changer.token, site.id)).notices).toEqual([
        expect.objectContaining({ key, triageLevel: 'RED' }),
      ]);
    });

    it('AV-019 annulled the attention, the patient back in the room is told again, unread, from the instant of the return, to whoever raised it too', async () => {
      const site = await createSite(prisma);
      const nurse = await signIn('ENFERMERIA', [site.id]);
      const doctor = await signIn('MEDICO', [site.id]);
      const colleague = await signIn('MEDICO', [site.id]);
      const entry = await aWaitingPatient(site.id, nurse.userId, doctor.practitionerId); // prettier-ignore
      const orangeAt = minutesFromNow(-15);
      const first = `priority:${entry.id}:${orangeAt.getTime()}`;
      await colour(entry.id, 'ORANGE', nurse.userId, orangeAt);

      // CONTROL POSITIVO: served and read while waiting.
      expect(keysOf(await noticesOf(colleague.token, site.id))).toEqual([
        first,
      ]);
      await markRead(colleague.token, [first]).expect(204);
      // While the key is the raise's, whoever raised it is spared (AV-018).
      expect((await noticesOf(nurse.token, site.id)).notices).toEqual([]);

      // The doctor takes the patient in: the notice goes out (AV-015).
      const encounter = await createEncounter(prisma, {
        siteId: site.id,
        practitionerId: doctor.practitionerId,
        patientId: entry.patientId!,
        agendaEntryId: entry.id,
        startedAt: minutesFromNow(-8),
      });
      await prisma.agendaEntry.update({
        where: { id: entry.id },
        data: {
          status: 'IN_PROGRESS',
          subjectStatus: 'RECEIVING_CARE',
          subjectStatusAt: minutesFromNow(-8),
        },
      });
      expect((await noticesOf(colleague.token, site.id)).notices).toEqual([]);

      // Opened on the wrong chart: annulled by its own route (EN-166), and
      // the appointment goes back to the room with its colour (AG-147).
      await request(app.getHttpServer())
        .post(`/api/v1/encounters/${encounter.id}/enter-in-error`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .send({ reason: 'Abierta a otro paciente' })
        .expect(200);
      const back = await prisma.agendaStatusHistory.findFirstOrThrow({
        where: { agendaEntryId: entry.id, fromStatus: 'IN_PROGRESS', toStatus: 'CHECKED_IN' }, // prettier-ignore
      });
      expect(back.changedAt.getTime()).toBeGreaterThan(orangeAt.getTime());

      expect((await noticesOf(colleague.token, site.id)).notices).toEqual([
        expect.objectContaining({
          key: `priority:${entry.id}:${back.changedAt.getTime()}`,
          triageLevel: 'ORANGE',
          at: back.changedAt.toISOString(),
          read: false,
        }),
      ]);
      // A new fact nobody raised: whoever raised it is told too (D-315 §2).
      expect(keysOf(await noticesOf(nurse.token, site.id))).toEqual([
        `priority:${entry.id}:${back.changedAt.getTime()}`,
      ]);
    });

    it('AV-015 orange to red keeps the key and its reading; lowering to yellow, or the patient going in, turns it off', async () => {
      const site = await createSite(prisma);
      const nurse = await signIn('MEDICO', [site.id]);
      const doctor = await signIn('MEDICO', [site.id]);
      const entry = await aWaitingPatient(site.id, nurse.userId);
      const orangeAt = minutesFromNow(-10);
      const key = `priority:${entry.id}:${orangeAt.getTime()}`;
      await colour(entry.id, 'ORANGE', nurse.userId, orangeAt);

      // CONTROL POSITIVO: served, and read by the doctor.
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([key]);
      await markRead(doctor.token, [key]).expect(204);

      // Raised to red: the same fact, the same key, still read.
      await colour(entry.id, 'RED', nurse.userId, minutesFromNow(-8));
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        expect.objectContaining({
          key,
          triageLevel: 'RED',
          at: orangeAt.toISOString(),
          read: true,
        }),
      ]);

      // Lowered to yellow, with its reason (AG-194): off.
      await colour(entry.id, 'YELLOW', nurse.userId, minutesFromNow(-6), 'Saturación normal al repetir'); // prettier-ignore
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);

      // Another one, orange, goes in to the consultation: off as well.
      const other = await aWaitingPatient(site.id, nurse.userId);
      const otherAt = minutesFromNow(-4);
      await colour(other.id, 'ORANGE', nurse.userId, otherAt);
      // CONTROL POSITIVO: served while waiting.
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([
        `priority:${other.id}:${otherAt.getTime()}`,
      ]);
      await prisma.agendaEntry.update({
        where: { id: other.id },
        data: {
          status: 'IN_PROGRESS',
          subjectStatus: 'RECEIVING_CARE',
          subjectStatusAt: minutesFromNow(-2),
        },
      });
      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([]);
    });

    it('AV-016 raised again after being lowered gets a new key, unread although the first one was read', async () => {
      const site = await createSite(prisma);
      const nurse = await signIn('MEDICO', [site.id]);
      const doctor = await signIn('MEDICO', [site.id]);
      const entry = await aWaitingPatient(site.id, nurse.userId);
      const redAt = minutesFromNow(-10);
      const first = `priority:${entry.id}:${redAt.getTime()}`;
      await colour(entry.id, 'RED', nurse.userId, redAt);

      // CONTROL POSITIVO: the first raise, served and read.
      expect(keysOf(await noticesOf(doctor.token, site.id))).toEqual([first]);
      await markRead(doctor.token, [first]).expect(204);

      await colour(entry.id, 'YELLOW', nurse.userId, minutesFromNow(-8), 'Dolor controlado'); // prettier-ignore
      const againAt = minutesFromNow(-5);
      await colour(entry.id, 'ORANGE', nurse.userId, againAt);

      expect((await noticesOf(doctor.token, site.id)).notices).toEqual([
        expect.objectContaining({
          key: `priority:${entry.id}:${againAt.getTime()}`,
          triageLevel: 'ORANGE',
          at: againAt.toISOString(),
          read: false,
        }),
      ]);
    });
  });
});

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
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * The task-time evaluation against a real PostgreSQL 18 and real
 * sessions: opening it (TM-004, TM-005), the draw (TM-006 to TM-008), the
 * report and its CSV (TM-021 to TM-024), closing it (TM-027, TM-028) and its
 * design (TM-031, TM-032).
 *
 * THE ORACLE IS THE TABLE. Every figure the report answers is recomputed here
 * from `task_timing` read with Prisma —per-encounter sums, medians and the
 * 90th percentile as PostgreSQL's `percentile_cont` defines them— and
 * compared.
 */
const PASSWORD = 'el caballo come alfalfa';
const MINUTE = 60_000;

/** The clock of the test: every instant derives from it. */
const NOW = new Date();
const AGO = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE);

/** `percentile_cont`: linear interpolation between the closest ranks. */
function percentile(values: number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const position = fraction * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return (
    sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (position - lower)
  );
}

interface Account {
  token: string;
  userId: string;
  practitionerId: string;
}

interface Problem {
  code: string;
  title: string;
}

interface Figures {
  task: string;
  arm: string;
  encounters: number;
  usedEncounters: number | null;
  medianMs: number;
  p90Ms: number;
}

interface Report {
  evaluation: { id: string; closedAt: string | null };
  siteId: string | null;
  ownOnly: boolean;
  siteRequired: boolean;
  rows: Figures[];
}

describe('the task-time evaluation over HTTP', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let otherSiteId: string;
  let plainSiteId: string;
  let doctor: Account;
  let otherDoctor: Account;
  let plainDoctor: Account;
  let nurse: Account;
  let siteAdmin: Account;
  let clinicAdmin: Account;
  let reception: Account;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(true)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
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
    otherSiteId = (await createSite(prisma, 'Sede Sur')).id;
    plainSiteId = (await createSite(prisma, 'Sede Norte')).id;
    await enableAssistant(prisma, siteId);
    await enableAssistant(prisma, otherSiteId);

    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065', siteId);
    otherDoctor = await signIn('MEDICO', 'medica@clinica.ec', '0926687856', otherSiteId); // prettier-ignore
    plainDoctor = await signIn('MEDICO', 'medico.norte@clinica.ec', '1713175071', plainSiteId); // prettier-ignore
    nurse = await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '0102030400', siteId); // prettier-ignore
    siteAdmin = await signIn('ADMIN', 'admin@clinica.ec', '1104680135', siteId); // prettier-ignore
    clinicAdmin = await signIn('ADMIN', 'direccion@clinica.ec', '1710034073', null); // prettier-ignore
    reception = await signIn('RECEPCION', 'recepcion@clinica.ec', '0926687864', siteId); // prettier-ignore
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    roleCode: string,
    email: string,
    cedula: string,
    grantSiteId: string | null,
  ): Promise<Account> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Ana',
        lastName: 'Villacís',
        cedula,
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grantSiteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
      practitionerId: practitioner.id,
    };
  }

  const call = (
    method: 'get' | 'post',
    path: string,
    who: Account,
  ): request.Test =>
    request(app.getHttpServer())
      [method](`/api/v1/telemetry${path}`)
      .set('Authorization', `Bearer ${who.token}`);

  const open = async (): Promise<string> =>
    ((await call('post', '/evaluations', clinicAdmin).expect(201)).body as { id: string }).id; // prettier-ignore

  const encounterOf = async (who: Account, site: string): Promise<string> =>
    (
      await createEncounter(prisma, {
        siteId: site,
        practitionerId: who.practitionerId,
        patientId: (await createPatient(prisma)).id,
      })
    ).id;

  const armOf = async (encounterId: string, who: Account) =>
    (await call('post', `/encounters/${encounterId}/arm`, who).expect(200))
      .body as { evaluationOpen: boolean; arm: string | null };

  describe('opening (TM-004, TM-005)', () => {
    it('TM-004 opens an evaluation only for whoever manages every site, and refuses a second', async () => {
      const refused = await call('post', '/evaluations', siteAdmin).expect(403);
      expect((refused.body as Problem).code).toBe('PERMISSION_DENIED');
      expect(await prisma.taskTimingEvaluation.count()).toBe(0);

      const id = await open();
      const listed = await call('get', '/evaluations', doctor).expect(200);
      expect(listed.headers['cache-control']).toContain('no-store');
      expect((listed.body as { evaluations: { id: string }[] }).evaluations.map((e) => e.id)).toEqual([id]); // prettier-ignore

      const twice = await call('post', '/evaluations', clinicAdmin).expect(409);
      expect(twice.body).toMatchObject({
        code: 'TELEMETRY_EVALUATION_ALREADY_OPEN',
        title: 'Ya hay una evaluación abierta. Ciérrela antes de abrir otra',
      });
      expect(await prisma.taskTimingEvaluation.count()).toBe(1);

      await call('get', '/evaluations', reception).expect(403);
    });

    it('TM-004 opens one evaluation when two administrators open at once', async () => {
      const answers = await Promise.all([
        call('post', '/evaluations', clinicAdmin),
        call('post', '/evaluations', clinicAdmin),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([201, 409]);
      expect(await prisma.taskTimingEvaluation.count()).toBe(1);
    });

    it('TM-005 draws nothing while no evaluation is open, and draws once one is', async () => {
      const encounterId = await encounterOf(doctor, siteId);

      expect(await armOf(encounterId, doctor)).toEqual({ evaluationOpen: false, arm: null }); // prettier-ignore
      expect(await prisma.taskTimingArm.count()).toBe(0);

      await open();
      const drawn = await armOf(encounterId, doctor);
      expect(drawn.evaluationOpen).toBe(true);
      expect(['ASSISTED', 'UNASSISTED']).toContain(drawn.arm);
    });
  });

  describe('the draw (TM-006 to TM-008)', () => {
    it('TM-006 TM-007 draws six encounters three and three, each pair mixed, and repeats the arm on reopening', async () => {
      const evaluationId = await open();
      const encounters: string[] = [];
      for (let i = 0; i < 6; i += 1) encounters.push(await encounterOf(doctor, siteId)); // prettier-ignore

      const arms: string[] = [];
      for (const encounterId of encounters) arms.push((await armOf(encounterId, doctor)).arm!); // prettier-ignore

      expect(arms.filter((arm) => arm === 'ASSISTED')).toHaveLength(3);
      for (let i = 0; i < 6; i += 2) expect(arms[i]).not.toBe(arms[i + 1]);
      expect((await armOf(encounters[0]!, doctor)).arm).toBe(arms[0]);

      const stored = await prisma.taskTimingArm.findMany();
      expect(stored).toHaveLength(6);
      expect(stored.every((row) => row.evaluationId === evaluationId && row.practitionerUserId === doctor.userId)).toBe(true); // prettier-ignore
    });

    it('TM-007 keeps the arms balanced when six encounters are opened at once', async () => {
      await open();
      const encounters: string[] = [];
      for (let i = 0; i < 6; i += 1) encounters.push(await encounterOf(doctor, siteId)); // prettier-ignore

      const arms = await Promise.all(encounters.map((id) => armOf(id, doctor)));

      expect(arms.filter((a) => a.arm === 'ASSISTED')).toHaveLength(3);
      expect(arms.filter((a) => a.arm === 'UNASSISTED')).toHaveLength(3);
    });

    it('TM-008 draws nothing for someone who is not the practitioner, nor without the assistant at the site', async () => {
      await open();
      const encounterId = await encounterOf(doctor, siteId);

      expect(await armOf(encounterId, nurse)).toEqual({ evaluationOpen: true, arm: null }); // prettier-ignore
      const plain = await encounterOf(plainDoctor, plainSiteId);
      expect(await armOf(plain, plainDoctor)).toEqual({ evaluationOpen: true, arm: null }); // prettier-ignore
      expect(await prisma.taskTimingArm.count()).toBe(0);

      // Control positivo: its practitioner, with the assistant at the site.
      expect((await armOf(encounterId, doctor)).arm).not.toBeNull();
      // And the nurse is not told the arm the practitioner drew (TM-009).
      expect((await armOf(encounterId, nurse)).arm).toBeNull();
    });

    it('TM-006 does not draw an encounter that is no longer in course, and draws one that is', async () => {
      await open();
      const finished = await encounterOf(doctor, siteId);
      await prisma.$executeRaw`
        UPDATE encounter SET status = 'ENTERED_IN_ERROR', ended_at = ${AGO(1)},
          entered_in_error_reason = 'Paciente equivocado',
          entered_in_error_at = ${AGO(1)}, entered_in_error_by_id = ${doctor.userId}::uuid
        WHERE id = ${finished}::uuid`;

      expect(await armOf(finished, doctor)).toEqual({ evaluationOpen: true, arm: null }); // prettier-ignore
      expect(await prisma.taskTimingArm.count()).toBe(0);
      expect((await armOf(await encounterOf(doctor, siteId), doctor)).arm).not.toBeNull(); // prettier-ignore
    });

    it('TM-006 answers the same 404 for an encounter of another site and one that does not exist', async () => {
      await open();
      const foreign = await encounterOf(otherDoctor, otherSiteId);

      for (const id of [foreign, randomUUID()]) {
        const refused = await call('post', `/encounters/${id}/arm`, doctor).expect(404); // prettier-ignore
        expect((refused.body as Problem).code).toBe(
          'TELEMETRY_ENCOUNTER_NOT_FOUND',
        );
      }
      // Control positivo: the same route answers for its own practitioner.
      await call('post', `/encounters/${foreign}/arm`, otherDoctor).expect(200);
      await call('post', `/encounters/${foreign}/arm`, reception).expect(403);
    });
  });

  describe('the report, the CSV and closing (TM-021 to TM-028)', () => {
    let evaluationId: string;
    let annulled: string;
    const allIds: string[] = [];

    /**
     * The scene: at the doctor's site, four encounters with the note in both
     * arms, a preparation before the draw and a certificate; another
     * doctor's two at the other site, slower; one annulled encounter.
     */
    beforeEach(async () => {
      evaluationId = await open();
      allIds.length = 0;
      const measure = async (
        encounterId: string,
        site: string,
        who: Account,
        over: {
          task: string;
          arm: string | null;
          activeMs: number;
          used?: boolean | null;
          role?: string;
        },
      ) =>
        prisma.taskTiming.create({
          data: {
            evaluationId,
            encounterId,
            siteId: site,
            task: over.task,
            roleCode: over.role ?? 'MEDICO',
            actorUserId: who.userId,
            arm: over.arm,
            assistantAvailable: true,
            assistantUsed: over.task === 'certificate' ? null : (over.used ?? false), // prettier-ignore
            activeMs: over.activeMs,
            elapsedMs: over.activeMs + 30_000,
            closedAt: AGO(5),
          },
        });

      const plan: [Account, string, string, number[]][] = [
        [doctor, siteId, 'ASSISTED', [100_000, 20_000]],
        [doctor, siteId, 'UNASSISTED', [200_000]],
        [doctor, siteId, 'ASSISTED', [130_000]],
        [doctor, siteId, 'UNASSISTED', [260_000]],
        [otherDoctor, otherSiteId, 'ASSISTED', [400_000]],
        [otherDoctor, otherSiteId, 'UNASSISTED', [700_000]],
      ];
      for (const [who, site, arm, notes] of plan) {
        const encounterId = await encounterOf(who, site);
        allIds.push(encounterId);
        // Two closes of the note in one encounter add up (TM-021).
        for (const activeMs of notes) {
          await measure(encounterId, site, who, { task: 'note', arm, activeMs, used: arm === 'ASSISTED' }); // prettier-ignore
        }
        await measure(encounterId, site, nurse, { task: 'preparation', arm: null, activeMs: 90_000, role: 'ENFERMERIA' }); // prettier-ignore
        await measure(encounterId, site, who, { task: 'certificate', arm, activeMs: 45_000 }); // prettier-ignore
      }
      annulled = await encounterOf(doctor, siteId);
      allIds.push(annulled);
      await measure(annulled, siteId, doctor, { task: 'note', arm: 'ASSISTED', activeMs: 9_000_000 }); // prettier-ignore
      await prisma.$executeRaw`
        UPDATE encounter SET status = 'ENTERED_IN_ERROR', ended_at = ${AGO(1)},
          entered_in_error_reason = 'Paciente equivocado',
          entered_in_error_at = ${AGO(1)}, entered_in_error_by_id = ${doctor.userId}::uuid
        WHERE id = ${annulled}::uuid`;
    });

    /** The oracle, from the rows: per encounter, then per task and arm. */
    async function expected(filter: { siteId?: string; actorUserId?: string }) {
      const rows = await prisma.taskTiming.findMany({
        where: {
          evaluationId,
          encounterId: { not: annulled },
          ...(filter.siteId ? { siteId: filter.siteId } : {}),
          ...(filter.actorUserId ? { actorUserId: filter.actorUserId } : {}),
        },
      });
      const perEncounter = new Map<string, { task: string; arm: string; ms: number; used: boolean | null }>(); // prettier-ignore
      for (const row of rows) {
        const arm = row.arm ?? 'NONE';
        const key = `${row.encounterId}|${row.task}|${arm}`;
        const seen = perEncounter.get(key);
        perEncounter.set(key, {
          task: row.task,
          arm,
          ms: (seen?.ms ?? 0) + row.activeMs,
          used: row.assistantUsed === null ? null : (seen?.used ?? false) || row.assistantUsed, // prettier-ignore
        });
      }
      const cells = new Map<string, { task: string; arm: string; ms: number[]; used: number }>(); // prettier-ignore
      for (const value of perEncounter.values()) {
        const key = `${value.task}|${value.arm}`;
        const cell = cells.get(key) ?? { task: value.task, arm: value.arm, ms: [], used: 0 }; // prettier-ignore
        cell.ms.push(value.ms);
        if (value.used) cell.used += 1;
        cells.set(key, cell);
      }
      return [...cells.values()]
        .map((cell) => ({
          task: cell.task,
          arm: cell.arm,
          encounters: cell.ms.length,
          usedEncounters: cell.task === 'certificate' ? null : cell.used,
          medianMs: percentile(cell.ms, 0.5),
          p90Ms: percentile(cell.ms, 0.9),
        }))
        .sort((a, b) =>
          `${a.task}|${a.arm}`.localeCompare(`${b.task}|${b.arm}`),
        );
    }

    const sorted = (rows: Figures[]) =>
      [...rows].sort((a, b) => `${a.task}|${a.arm}`.localeCompare(`${b.task}|${b.arm}`)); // prettier-ignore

    const report = async (who: Account, site?: string) =>
      (await call('get', `/evaluations/${evaluationId}/task-times${site ? `?siteId=${site}` : ''}`, who).expect(200)) // prettier-ignore
      .body as Report;

    const closeIt = () =>
      call('post', `/evaluations/${evaluationId}/close`, clinicAdmin).expect(
        204,
      );

    it('TM-021 gives per task and arm the encounters, median, p90 and use the rows give, without the annulled encounter', async () => {
      const clinic = await report(clinicAdmin);
      expect(sorted(clinic.rows)).toEqual(await expected({}));
      // The note goes first (TM-025).
      expect(clinic.rows[0]!.task).toBe('note');
      // Positive control of the oracle: the summed close and the annulled one.
      expect(clinic.rows.find((r) => r.task === 'note' && r.arm === 'ASSISTED')).toMatchObject({ encounters: 3, medianMs: 130_000 }); // prettier-ignore

      const atSite = await report(clinicAdmin, siteId);
      expect(sorted(atSite.rows)).toEqual(await expected({ siteId }));
      expect(atSite.siteId).toBe(siteId);
    });

    it('TM-022 lets a site administrator count only their sites and a doctor only what they closed', async () => {
      const site = await report(siteAdmin);
      expect(site.ownOnly).toBe(false);
      expect(sorted(site.rows)).toEqual(await expected({ siteId }));

      const own = await report(doctor);
      expect(own.ownOnly).toBe(true);
      expect(sorted(own.rows)).toEqual(await expected({ actorUserId: doctor.userId, siteId })); // prettier-ignore
      expect(own.rows.some((r) => r.task === 'preparation')).toBe(false);

      // A site outside the scope reads as nothing, not as an error.
      expect((await report(siteAdmin, otherSiteId)).rows).toEqual([]);
      await call('get', `/evaluations/${evaluationId}/task-times`, reception).expect(403); // prettier-ignore
    });

    it('TM-022 answers no-store and never carries a person or an encounter', async () => {
      const response = await call('get', `/evaluations/${evaluationId}/task-times`, clinicAdmin).expect(200); // prettier-ignore
      expect(response.headers['cache-control']).toContain('no-store');

      const body = JSON.stringify(response.body);
      for (const id of [
        ...allIds,
        doctor.userId,
        otherDoctor.userId,
        nurse.userId,
      ]) {
        expect(body).not.toContain(id);
      }
      expect(body).not.toContain('Villacís');
    });

    it('TM-023 writes the CSV pseudonymised, one line per encounter, task and person', async () => {
      const response = await call('get', `/evaluations/${evaluationId}/task-times.csv`, clinicAdmin).expect(200); // prettier-ignore
      expect(response.headers['content-type']).toContain('text/csv');
      expect(response.headers['cache-control']).toContain('no-store');
      const csv = response.text;
      const lines = csv.trim().split('\r\n');

      expect(lines[0]).toBe(
        'profesional,fecha,sede,tarea,rol,brazo,disponible,usado,segundos_activos,segundos_transcurridos,cierres',
      );
      // Six encounters × (note, preparation, certificate); not the annulled one.
      expect(lines).toHaveLength(1 + 6 * 3);
      for (const id of [
        ...allIds,
        doctor.userId,
        otherDoctor.userId,
        nurse.userId,
      ]) {
        expect(csv).not.toContain(id);
      }
      expect(csv).not.toContain('Villacís');

      const cells = lines.slice(1).map((line) => line.split(','));
      const doctorNotes = cells.filter((c) => c[3] === 'nota' && c[2] === 'Sede Central'); // prettier-ignore
      expect(new Set(doctorNotes.map((c) => c[0])).size).toBe(1);
      expect(doctorNotes[0]![0]).toMatch(/^P-[0-9a-f]{10}$/);
      // The note closed twice in one encounter is one line of 120 s.
      expect(doctorNotes.find((c) => c[10] === '2')?.[8]).toBe('120');

      await call('get', `/evaluations/${evaluationId}/task-times.csv`, doctor).expect(403); // prettier-ignore
    });

    it('TM-027 TM-028 closes into totals equal to the report before, and leaves no detail, no draw and no key', async () => {
      await prisma.taskTimingArm.create({
        data: { encounterId: allIds[0]!, evaluationId, practitionerUserId: doctor.userId, arm: 'ASSISTED', drawnAt: AGO(30) }, // prettier-ignore
      });
      const before = {
        clinic: await report(clinicAdmin),
        site: await report(clinicAdmin, siteId),
        other: await report(clinicAdmin, otherSiteId),
      };

      await call(
        'post',
        `/evaluations/${evaluationId}/close`,
        siteAdmin,
      ).expect(403);
      await closeIt();

      const after = {
        clinic: await report(clinicAdmin),
        site: await report(clinicAdmin, siteId),
        other: await report(clinicAdmin, otherSiteId),
      };
      expect(after.clinic.evaluation.closedAt).not.toBeNull();
      for (const key of ['clinic', 'site', 'other'] as const) {
        expect(sorted(after[key].rows)).toEqual(sorted(before[key].rows));
      }
      expect(after.site.rows.length).toBeGreaterThan(0);

      expect(await prisma.taskTiming.count()).toBe(0);
      expect(await prisma.taskTimingArm.count()).toBe(0);
      const evaluation = await prisma.taskTimingEvaluation.findUniqueOrThrow({ where: { id: evaluationId } }); // prettier-ignore
      expect(evaluation.pseudonymKey).toBeNull();
      expect(evaluation.closedBy).toBe(clinicAdmin.userId);
    });

    it('TM-027 closes once when two administrators close at once, and keeps who closed it', async () => {
      const answers = await Promise.all([
        call('post', `/evaluations/${evaluationId}/close`, clinicAdmin),
        call('post', `/evaluations/${evaluationId}/close`, clinicAdmin),
      ]);
      expect(answers.map((a) => a.status).sort()).toEqual([204, 409]);
      expect((answers.find((a) => a.status === 409)!.body as Problem).code).toBe('TELEMETRY_NO_OPEN_EVALUATION'); // prettier-ignore
      expect(await prisma.taskTimingTotal.count({ where: { evaluationId, siteId: null, task: 'note', arm: 'ASSISTED' } })).toBe(1); // prettier-ignore
    });

    it('TM-024 TM-027 refuses the CSV of a closed evaluation and closing twice', async () => {
      await closeIt();

      const csv = await call('get', `/evaluations/${evaluationId}/task-times.csv`, clinicAdmin).expect(409); // prettier-ignore
      expect((csv.body as Problem).code).toBe('TELEMETRY_EVALUATION_CLOSED');
      const twice = await call('post', `/evaluations/${evaluationId}/close`, clinicAdmin).expect(409); // prettier-ignore
      expect((twice.body as Problem).code).toBe('TELEMETRY_NO_OPEN_EVALUATION');
    });

    it('TM-022 shows a doctor nothing of a closed evaluation, and a site administrator their site', async () => {
      await closeIt();

      const own = await report(doctor);
      expect(own).toMatchObject({ ownOnly: true, rows: [] });
      const site = await report(siteAdmin);
      expect(sorted(site.rows)).toEqual(sorted((await report(clinicAdmin, siteId)).rows)); // prettier-ignore
    });

    it('TM-023 gives the same person another pseudonym in the next evaluation', async () => {
      const first = (await call('get', `/evaluations/${evaluationId}/task-times.csv`, clinicAdmin).expect(200)).text; // prettier-ignore
      await closeIt();
      evaluationId = await open();
      const encounterId = await encounterOf(doctor, siteId);
      await prisma.taskTiming.create({
        data: { evaluationId, encounterId, siteId, task: 'note', roleCode: 'MEDICO', actorUserId: doctor.userId, arm: null, assistantAvailable: true, assistantUsed: false, activeMs: 1000, elapsedMs: 1000, closedAt: AGO(1) }, // prettier-ignore
      });
      const second = (await call('get', `/evaluations/${evaluationId}/task-times.csv`, clinicAdmin).expect(200)).text; // prettier-ignore

      const pseudonymOf = (csv: string) =>
        csv.trim().split('\r\n').slice(1).map((line) => line.split(',')).find((c) => c[3] === 'nota' && c[2] === 'Sede Central')![0]; // prettier-ignore
      expect(pseudonymOf(second)).toMatch(/^P-/);
      expect(pseudonymOf(second)).not.toBe(pseudonymOf(first));
    });

    it('TM-021 answers 404 for an evaluation that does not exist', async () => {
      const missing = await call('get', `/evaluations/${randomUUID()}/task-times`, clinicAdmin).expect(404); // prettier-ignore
      expect((missing.body as Problem).code).toBe(
        'TELEMETRY_EVALUATION_NOT_FOUND',
      );
    });
  });

  describe('the design (TM-031, TM-032)', () => {
    const openWith = async (design: string): Promise<string> =>
      ((await call('post', '/evaluations', clinicAdmin).send({ design }).expect(201)).body as { id: string }).id; // prettier-ignore

    it('TM-032 ASSISTED_ONLY puts every encounter with the assistant; CROSSOVER still pairs them', async () => {
      const evaluationId = await openWith('ASSISTED_ONLY');
      const arms: (string | null)[] = [];
      for (let i = 0; i < 2; i += 1) {
        arms.push((await armOf(await encounterOf(doctor, siteId), doctor)).arm);
      }
      expect(arms).toEqual(['ASSISTED', 'ASSISTED']);
      const listed = await call('get', '/evaluations', clinicAdmin).expect(200);
      expect((listed.body as { evaluations: { id: string; design: string }[] }).evaluations[0]).toMatchObject({ id: evaluationId, design: 'ASSISTED_ONLY' }); // prettier-ignore

      // Positive control: a crossover evaluation draws a pair, one of each.
      await call('post', `/evaluations/${evaluationId}/close`, clinicAdmin).expect(204); // prettier-ignore
      await openWith('CROSSOVER');
      const crossover: (string | null)[] = [];
      for (let i = 0; i < 2; i += 1) {
        crossover.push((await armOf(await encounterOf(doctor, siteId), doctor)).arm); // prettier-ignore
      }
      expect(new Set(crossover)).toEqual(new Set(['ASSISTED', 'UNASSISTED']));
    });

    it('TM-031 the base admits only the two designs, and the design never changes', async () => {
      const evaluationId = await openWith('ASSISTED_ONLY');
      await expect(prisma.$executeRaw`UPDATE task_timing_evaluation SET design = 'CROSSOVER' WHERE id = ${evaluationId}::uuid`).rejects.toThrow(/does not change/); // prettier-ignore
      // Positive control of the trigger: naming the design with its own value passes.
      await prisma.$executeRaw`UPDATE task_timing_evaluation SET design = 'ASSISTED_ONLY' WHERE id = ${evaluationId}::uuid`; // prettier-ignore
      // The CHECK, not only the DTO: a third design is refused by the base too.
      await expect(prisma.$executeRaw`INSERT INTO task_timing_evaluation (opened_at, opened_by, pseudonym_key, design) SELECT opened_at, opened_by, pseudonym_key, 'PARALLEL' FROM task_timing_evaluation WHERE id = ${evaluationId}::uuid`).rejects.toThrow(/task_timing_evaluation_design_known/); // prettier-ignore
      await call('post', '/evaluations', clinicAdmin).send({ design: 'PARALLEL' }).expect(422); // prettier-ignore
    });
  });
});

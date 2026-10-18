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
import { ORGANIZATION_CLOCK } from '../../src/modules/organization/application/organization.service';
import {
  ORGANIZATION_REPOSITORY,
  type OrganizationRepository,
} from '../../src/modules/organization/domain/organization.repository';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import {
  addDays,
  clinicalDateOf,
  isoWeekdayOf,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createScheduleRule,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * OR-044 — `GET /organization/my-sites`, the list behind the active-site
 * switcher (D-288), against a real PostgreSQL 18.
 *
 * What only the base can show: that the scope narrows the rows, that an
 * inactive site stays out, and that «has a schedule here today» reads the
 * rule's weekday, validity and `active` flag — and the CALLER's rules, never a
 * colleague's at the same site.
 *
 * The clock is the application's, injected: «today» is derived from it in
 * `America/Guayaquil`, never written by hand.
 */
const PASSWORD = 'el caballo come alfalfa';
const NOW = new Date();
const TODAY = clinicalDateOf(NOW);
const WEEKDAY = isoWeekdayOf(TODAY);
const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);

interface HeldSite {
  id: string;
  name: string;
  scheduledToday: boolean;
}

describe('OR-044 las sedes de quien tiene la sesión', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let sequence = 0;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ORGANIZATION_CLOCK)
        .useValue(() => NOW)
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

  /**
   * A person with a password, a practitioner profile and ONE role grant —
   * clinic-wide (`null`) or at a named site —, signed in through the API.
   */
  async function signIn(
    roleCode: string,
    siteId: string | null,
  ): Promise<{ token: string; practitionerId: string }> {
    sequence += 1;
    const email = `sede-activa-${sequence}@clinica.ec`;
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
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      practitionerId: practitioner.id,
    };
  }

  const mySites = async (token: string): Promise<HeldSite[]> => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/organization/my-sites')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    return (response.body as { items: HeldSite[] }).items;
  };

  /** A rule of `practitionerId` at `siteId`, one hour from `hour`. */
  const ruleAt = async (
    practitionerId: string,
    siteId: string,
    hour: number,
    overrides: {
      weekday?: number;
      validFrom?: Date;
      validTo?: Date | null;
      active?: boolean;
    } = {},
  ) => {
    const pad = (h: number) => String(h).padStart(2, '0');
    await createScheduleRule(
      prisma,
      { practitionerId, siteId },
      {
        weekday: overrides.weekday ?? WEEKDAY,
        startTime: `${pad(hour)}:00`,
        endTime: `${pad(hour + 1)}:00`,
        validFrom: overrides.validFrom ?? dateOf(addDays(TODAY, -30)),
        validTo: overrides.validTo ?? null,
        active: overrides.active ?? true,
      },
    );
  };

  it('OR-044 a clinic-wide grant lists every ACTIVE site by name, with a schedule today only where a rule of theirs is in force', async () => {
    const norte = await createSite(prisma, 'Sede Norte');
    const sur = await createSite(prisma, 'Sede Sur');
    const centro = await createSite(prisma, 'Sede Centro');
    const cerrada = await createSite(prisma, 'Sede Antigua');
    await prisma.site.update({
      where: { id: cerrada.id },
      data: { active: false },
    });
    const { token, practitionerId } = await signIn('ADMIN', null);
    for (const site of [norte, sur, centro]) {
      await linkPractitionerToSite(prisma, practitionerId, site.id);
    }

    // CONTROL POSITIVO: a rule of theirs, today's weekday, in force.
    await ruleAt(practitionerId, norte.id, 8);
    // Sur: every way a rule can fail to be «today» — another weekday, ended
    // yesterday, not started until tomorrow, switched off.
    await ruleAt(practitionerId, sur.id, 9, {
      weekday: (WEEKDAY % 7) + 1,
    });
    await ruleAt(practitionerId, sur.id, 10, {
      validFrom: dateOf(addDays(TODAY, -60)),
      validTo: dateOf(addDays(TODAY, -1)),
    });
    await ruleAt(practitionerId, sur.id, 11, {
      validFrom: dateOf(addDays(TODAY, 1)),
    });
    await ruleAt(practitionerId, sur.id, 12, { active: false });
    // Centro: a COLLEAGUE works there today; the caller does not.
    const colleague = await prisma.practitioner.create({
      data: {
        user: {
          create: {
            email: 'colega@clinica.ec',
            passwordHash: 'not-a-real-hash',
            firstName: 'Ana',
            lastName: 'Villacís',
          },
        },
      },
    });
    await linkPractitionerToSite(prisma, colleague.id, centro.id);
    await ruleAt(colleague.id, centro.id, 8);

    expect(await mySites(token)).toEqual([
      { id: centro.id, name: 'Sede Centro', scheduledToday: false },
      { id: norte.id, name: 'Sede Norte', scheduledToday: true },
      { id: sur.id, name: 'Sede Sur', scheduledToday: false },
    ]);
  });

  it('OR-044 a rule that ends TODAY still counts as today', async () => {
    const norte = await createSite(prisma, 'Sede Norte');
    const { token, practitionerId } = await signIn('ADMIN', null);
    await linkPractitionerToSite(prisma, practitionerId, norte.id);
    await ruleAt(practitionerId, norte.id, 8, { validTo: dateOf(TODAY) });

    expect(await mySites(token)).toEqual([
      { id: norte.id, name: 'Sede Norte', scheduledToday: true },
    ]);
  });

  it('OR-044 a grant at one site lists that site alone, and only its name', async () => {
    const norte = await createSite(prisma, 'Sede Norte');
    await createSite(prisma, 'Sede Sur');
    const { token } = await signIn('CAJA', norte.id);

    const response = await request(app.getHttpServer())
      .get('/api/v1/organization/my-sites')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    // Nothing beyond the name: this list reaches people without `site:read`.
    expect(response.body).toEqual({
      items: [{ id: norte.id, name: 'Sede Norte', scheduledToday: false }],
    });
  });

  it('OR-044 an empty scope lists nothing — it fails closed, never «every site»', async () => {
    const norte = await createSite(prisma, 'Sede Norte');
    const repository = app.get<OrganizationRepository>(ORGANIZATION_REPOSITORY);
    const { practitionerId } = await signIn('ADMIN', null);
    const userId = (
      await prisma.practitioner.findUniqueOrThrow({
        where: { id: practitionerId },
      })
    ).userId;

    // CONTROL POSITIVO: the same call with the site in scope finds it.
    expect(await repository.listHeldSites([norte.id], userId, TODAY)).toEqual([
      { id: norte.id, name: 'Sede Norte', scheduledToday: false },
    ]);
    expect(await repository.listHeldSites([], userId, TODAY)).toEqual([]);
  });

  it('OR-044 refuses a request without a session', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/organization/my-sites')
      .expect(401);
  });
});

import { randomUUID } from 'node:crypto';

import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { seedBilling } from '../../prisma/seed-billing.mts';
import { seedSpecialties } from '../../prisma/seed-specialties.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { Quantity } from '../../src/modules/billing/domain/money';
import { PrismaBillingAccountRepository } from '../../src/modules/billing/infrastructure/prisma-billing-account.repository';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { addDays, clinicalDateOf } from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { createPatient, createSite } from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CAJA: EL HISTORIAL Y EL DETALLE DE LOS CIERRES PROPIOS (B25, BI-323, BI-324).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Cierres de verdad, por HTTP: cobrar, cerrar y volver a cobrar. Cada cajero
 * ve los suyos con `billing:read`; los de otro responden como inexistentes
 * (D-360 §3 todavía no deja verlos), con su control positivo.
 */

const PASSWORD = 'el caballo come alfalfa';

interface Session {
  id: string;
  previousClosedAt: string | null;
  closedAt: string;
  closedByName: string;
  collectedTotal: string;
  declaredCash: string;
  difference: string;
}
interface History {
  items: Session[];
  total: number;
  page: number;
  pageSize: number;
}

describe('caja: los cierres propios (B25)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let otherSiteId: string;
  let patientId: string;
  let payerId: string;
  let priceListId: string;
  let serviceId: string;
  let emissionPointId: string;
  let cashId: string;
  let caja: { token: string; userId: string };
  let otraCaja: { token: string; userId: string };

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
    await seedSpecialties(prisma);
    await seedBilling(prisma);
    registry.invalidate();

    caja = await signIn('caja@clinica.ec', 'Rosa', 'CAJA');
    otraCaja = await signIn('caja2@clinica.ec', 'Ana', 'CAJA');

    siteId = (await createSite(prisma)).id;
    otherSiteId = (await createSite(prisma, 'Sede Sur')).id;
    patientId = (await createPatient(prisma)).id;
    payerId = (await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } })).id; // prettier-ignore
    priceListId = (await prisma.priceList.findFirstOrThrow({ where: { payerId } })).id; // prettier-ignore
    serviceId = (await prisma.service.findUniqueOrThrow({ where: { code: 'CONS-MG-PV' } })).id; // prettier-ignore
    emissionPointId = (await prisma.emissionPoint.create({ data: { siteId, code: '001' } })).id; // prettier-ignore
    cashId = (
      await prisma.paymentMethod.create({
        data: { name: 'Efectivo del cajón', sriCode: '01', displayOrder: 1 },
      })
    ).id;
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    email: string,
    firstName: string,
    roleCode: string,
  ): Promise<{ token: string; userId: string }> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName,
        lastName: 'Cedeño',
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id } }); // prettier-ignore
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
    };
  }

  const api = (token = caja.token, site = siteId) => ({
    post: (path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/v1/billing/sites/${site}${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api/v1/billing/sites/${site}${path}`)
        .set('Authorization', `Bearer ${token}`),
  });

  /** An invoice of one consultation, issued and paid in cash at once. */
  async function collectOne(
    who = caja,
  ): Promise<{ id: string; documentNumber: string }> {
    const account = await prisma.patientAccount.create({
      data: { patientId, siteId, payerId, priceListId },
    });
    await new PrismaBillingAccountRepository(
      prisma as unknown as PrismaService,
    ).addCharge({
      accountId: account.id,
      serviceId,
      encounterId: null,
      serviceDate: clinicalDateOf(new Date()),
      quantity: Quantity.ONE,
      createdById: who.userId,
      origin: 'MANUAL',
      encounterProcedureId: null,
      serviceOrderItemId: null,
      status: 'BILLABLE',
    });
    const issued = await api(who.token)
      .post('/invoices', {
        accountId: account.id,
        emissionPointId,
        paymentMethod: '01',
        receiver: {
          identificationType: '05',
          identification: '1710034065',
          name: 'Guamán Andrade, María José',
        },
        payment: { paymentMethodId: cashId },
      })
      .expect(201);
    return issued.body as { id: string; documentNumber: string };
  }

  async function close(
    previousSessionId: string | null,
    who = caja,
  ): Promise<Session> {
    const turn = (await api(who.token).get('/cash-sessions/open').expect(200))
      .body as { expectedCash: string };
    return (
      await api(who.token)
        .post('/cash-sessions/close', {
          declaredCash: turn.expectedCash,
          previousSessionId,
        })
        .expect(201)
    ).body as Session;
  }

  it('BI-323 el historial da los cierres propios del más reciente, paginados, cada uno desde el anterior', async () => {
    await collectOne();
    const morning = await close(null);
    await collectOne();
    const afternoon = await close(morning.id);

    const today = clinicalDateOf(new Date());
    const all = (await api().get(`/cash-sessions/history?from=${today}&to=${today}`).expect(200)).body as History; // prettier-ignore
    expect(all.items.map((session) => session.id)).toEqual([afternoon.id, morning.id]); // prettier-ignore
    expect(all.total).toBe(2);
    expect(all.items[0]!.previousClosedAt).toBe(morning.closedAt);
    expect(all.items[1]!.previousClosedAt).toBeNull();

    // The second page of one: the morning, still saying it was the first.
    const second = (await api().get('/cash-sessions/history?pageSize=1&page=2').expect(200)).body as History; // prettier-ignore
    expect(second.items.map((session) => session.id)).toEqual([morning.id]);
    expect(second.items[0]!.previousClosedAt).toBeNull();
    // And the first page of one still knows where its turn began.
    const first = (await api().get('/cash-sessions/history?pageSize=1').expect(200)).body as History; // prettier-ignore
    expect(first.items[0]!.previousClosedAt).toBe(morning.closedAt);

    // Days of Ecuador: yesterday had none.
    const yesterday = addDays(today, -1);
    const none = (await api().get(`/cash-sessions/history?from=${yesterday}&to=${yesterday}`).expect(200)).body as History; // prettier-ignore
    expect(none).toMatchObject({ items: [], total: 0 });
  });

  it('BI-323 otro cajero no ve los cierres de nadie más; los suyos sí (control)', async () => {
    await collectOne();
    await close(null);

    const theirs = (await api(otraCaja.token).get('/cash-sessions/history').expect(200)).body as History; // prettier-ignore
    expect(theirs.total).toBe(0);

    await collectOne(otraCaja);
    const own = await close(null, otraCaja);
    const after = (await api(otraCaja.token).get('/cash-sessions/history').expect(200)).body as History; // prettier-ignore
    expect(after.items.map((session) => session.id)).toEqual([own.id]);
    expect(after.items[0]!.closedByName).toBe('Ana Cedeño');
  });

  it('BI-324 el detalle de un cierre propio trae su foto y los cobros que abarca, con su factura', async () => {
    const invoice = await collectOne();
    const session = await close(null);

    const detail = (await api().get(`/cash-sessions/${session.id}`).expect(200))
      .body as Session & {
      payments: {
        invoiceId: string;
        invoiceDocumentNumber: string;
        buyerName: string;
        closed: boolean;
        reversal: unknown;
      }[];
    };

    expect(detail).toMatchObject({
      id: session.id,
      collectedTotal: session.collectedTotal,
      difference: '0.00',
      previousClosedAt: null,
    });
    expect(detail.payments).toEqual([
      expect.objectContaining({
        invoiceId: invoice.id,
        invoiceDocumentNumber: invoice.documentNumber,
        buyerName: 'Guamán Andrade, María José',
        closed: true,
        reversal: null,
      }),
    ]);
  });

  it('BI-324 el cierre de otra persona, de otra sede o inexistente responde CASH_SESSION_NOT_FOUND; el propio, 200 (control)', async () => {
    await collectOne();
    const session = await close(null);

    await api().get(`/cash-sessions/${session.id}`).expect(200);
    // Caja holds the other site too: there its history answers, so the 404
    // below is the close's site, not a refused site.
    await api(caja.token, otherSiteId)
      .get('/cash-sessions/history')
      .expect(200);
    for (const response of [
      await api(otraCaja.token).get(`/cash-sessions/${session.id}`),
      await api(caja.token, otherSiteId).get(`/cash-sessions/${session.id}`),
      await api().get(`/cash-sessions/${randomUUID()}`),
    ]) {
      expect(response.status).toBe(404);
      expect(response.body).toMatchObject({
        status: 404,
        code: 'CASH_SESSION_NOT_FOUND',
        title: 'Ese cierre de caja no existe o no es suyo',
      });
    }
  });

  it('BI-323 BI-324 basta con billing:read; sin él, 403 (control con el permiso)', async () => {
    await collectOne();
    const session = await close(null);
    await prisma.role.create({ data: { code: 'SIN_PERMISOS', name: 'Sin permisos' } }); // prettier-ignore
    const reader = await signIn('lectura@clinica.ec', 'Luis', 'SIN_PERMISOS');
    await api(reader.token).get('/cash-sessions/history').expect(403);

    await prisma.role.create({
      data: {
        code: 'SOLO_LECTURA_CAJA',
        name: 'Lectura de caja',
        permissions: { create: { permissionCode: 'billing:read' } },
      },
    });
    // The roles are data the registry caches: a new one is read again.
    registry.invalidate();
    const allowed = await signIn('lectura2@clinica.ec', 'Lía', 'SOLO_LECTURA_CAJA'); // prettier-ignore
    await api(allowed.token).get('/cash-sessions/history').expect(200);
    // Somebody else's close is still not theirs to read.
    await api(allowed.token).get(`/cash-sessions/${session.id}`).expect(404);
  });
});

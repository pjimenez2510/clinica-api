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

import { useDatabase, useOwnerDatabase } from './setup/database';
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
  closedById: string;
  closedByName: string;
  collectedTotal: string;
  declaredCash: string;
  difference: string;
  review: {
    reviewedByName: string;
    reviewedAt: string;
    note: string | null;
  } | null;
}
interface Page {
  items: Session[];
  total: number;
  cashiers: { id: string; name: string }[];
}
interface Summary {
  date: string;
  byMethod: { methodName: string; paymentCount: number; amount: string }[];
  byCashier: {
    id: string;
    name: string;
    paymentCount: number;
    amount: string;
  }[];
  collectedTotal: string;
  closes: Session[];
  differenceTotal: string;
  openTurns: {
    id: string;
    since: string;
    paymentCount: number;
    amount: string;
  }[];
}

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * QUIEN SUPERVISA LA CAJA, CONTRA POSTGRESQL Y POR HTTP (B26, D-360 §5).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Los cierres de todos los cajeros, el visto bueno y el resumen del día, con
 * `billing:cash-review` (de fábrica, administración). El visto bueno lo
 * garantiza la base: se prueba también por SQL directo, con control positivo.
 */
describe('caja: quien supervisa los cierres (B26)', () => {
  const db = useDatabase();
  const owner = useOwnerDatabase();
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
  let supervisor: { token: string; userId: string };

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
    supervisor = await signIn('admin@clinica.ec', 'Pablo', 'ADMIN');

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
    ...roleCodes: string[]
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
    for (const code of roleCodes) {
      const role = await prisma.role.findUniqueOrThrow({ where: { code } });
      await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id } }); // prettier-ignore
    }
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

  /** Closes `who`'s turn; `short` dollars missing from the drawer. */
  async function close(
    previousSessionId: string | null,
    who = caja,
    short = 0,
  ): Promise<Session> {
    const turn = (await api(who.token).get('/cash-sessions/open').expect(200))
      .body as { expectedCash: string };
    return (
      await api(who.token)
        .post('/cash-sessions/close', {
          declaredCash: (Number(turn.expectedCash) - short).toFixed(2),
          previousSessionId,
        })
        .expect(201)
    ).body as Session;
  }

  const review = (sessionId: string, note?: string, who = supervisor) =>
    api(who.token).post(`/cash-review/sessions/${sessionId}/review`, note === undefined ? {} : { note }); // prettier-ignore

  async function reviewPage(query = ''): Promise<Page> {
    return (await api(supervisor.token).get(`/cash-review/sessions${query}`).expect(200)).body as Page; // prettier-ignore
  }

  it('BI-328 quien supervisa ve los cierres de todos los cajeros, filtra por cajero y por revisión, y recibe los cajeros del rango', async () => {
    await collectOne();
    const rosa = await close(null);
    await collectOne(otraCaja);
    const ana = await close(null, otraCaja);

    const all = await reviewPage();
    expect(all.items.map((session) => session.id)).toEqual([ana.id, rosa.id]);
    expect(all.total).toBe(2);
    expect(all.cashiers.map((cashier) => cashier.id).sort()).toEqual([caja.userId, otraCaja.userId].sort()); // prettier-ignore
    expect(all.items[0]).toMatchObject({ closedById: otraCaja.userId, closedByName: 'Ana Cedeño', review: null }); // prettier-ignore

    const onlyRosa = await reviewPage(`?cashierId=${caja.userId}`);
    expect(onlyRosa.items.map((session) => session.id)).toEqual([rosa.id]);
    // The cashiers' facet ignores the cashier filter: the select keeps both.
    expect(onlyRosa.cashiers).toHaveLength(2);

    await review(rosa.id).expect(200);
    expect((await reviewPage('?review=REVIEWED')).items.map((session) => session.id)).toEqual([rosa.id]); // prettier-ignore
    const pending = await reviewPage('?review=PENDING');
    expect(pending.items.map((session) => session.id)).toEqual([ana.id]);
    expect(pending.cashiers.map((cashier) => cashier.id)).toEqual([otraCaja.userId]); // prettier-ignore

    // Days of Ecuador: yesterday had none.
    const yesterday = addDays(clinicalDateOf(new Date()), -1);
    expect((await reviewPage(`?from=${yesterday}&to=${yesterday}`)).total).toBe(0); // prettier-ignore
  });

  it('BI-330 BI-332 el visto bueno de un cierre con diferencia pide nota; con ella queda con quién, cuándo y la nota, y el cajero lo ve en su historial', async () => {
    await collectOne();
    const short = await close(null, caja, 1);
    expect(short.difference).toBe('-1.00');

    const refused = await review(short.id).expect(422);
    expect(refused.body).toMatchObject({ code: 'CASH_REVIEW_NOTE_REQUIRED' });
    await review(short.id, '   ').expect(422);

    const before = Date.now();
    const signed = (await review(short.id, 'Faltó un dólar de vuelto: lo repuso').expect(200)).body as Session; // prettier-ignore
    expect(signed.review).toMatchObject({ reviewedByName: 'Pablo Cedeño', note: 'Faltó un dólar de vuelto: lo repuso' }); // prettier-ignore
    expect(Date.parse(signed.review!.reviewedAt)).toBeGreaterThanOrEqual(before - 1000); // prettier-ignore

    // BI-332. The cashier sees it on her own history and detail.
    const own = (await api().get('/cash-sessions/history').expect(200)).body as { items: Session[] }; // prettier-ignore
    expect(own.items[0]!.review).toMatchObject({ reviewedByName: 'Pablo Cedeño' }); // prettier-ignore
    expect(((await api().get(`/cash-sessions/${short.id}`).expect(200)).body as Session).review).not.toBeNull(); // prettier-ignore

    // Control: a close without difference needs no note.
    await collectOne(otraCaja);
    const even = await close(null, otraCaja);
    await review(even.id).expect(200);
  });

  it('BI-330 BI-331 nadie da el visto bueno a su propio cierre, ni dos veces al mismo', async () => {
    const both = await signIn('jefa@clinica.ec', 'Inés', 'CAJA', 'ADMIN');
    await collectOne(both);
    const hers = await close(null, both);

    const own = await review(hers.id, undefined, both).expect(422);
    expect(own.body).toMatchObject({ code: 'CASH_REVIEW_OWN_CLOSE' });

    // Control: somebody else can.
    await review(hers.id).expect(200);
    const second = await review(hers.id, 'otra vez').expect(409);
    expect(second.body).toMatchObject({
      code: 'CASH_SESSION_ALREADY_REVIEWED',
    });
  });

  it('BI-330 BI-331 la base lo garantiza por SQL directo: el propio, sin nota con diferencia, el segundo, el UPDATE y el DELETE se rechazan; uno con nota entra', async () => {
    await collectOne();
    const short = await close(null, caja, 2);
    const at = new Date();
    const insert = (reviewer: string, note: string | null) =>
      prisma.$executeRaw`
        INSERT INTO cash_session_review (cash_session_id, reviewed_by_id, reviewed_at, note)
        VALUES (${short.id}::uuid, ${reviewer}::uuid, ${at}, ${note})`;

    await expect(insert(caja.userId, 'me reviso')).rejects.toThrow(/cash_session_review_not_own/); // prettier-ignore
    await expect(insert(supervisor.userId, null)).rejects.toThrow(/cash_session_review_note_required/); // prettier-ignore
    await expect(insert(supervisor.userId, '  ')).rejects.toThrow(/cash_session_review_note/); // prettier-ignore

    // Positive control: another person, with a note.
    await expect(insert(supervisor.userId, 'Revisado con el arqueo')).resolves.toBe(1); // prettier-ignore

    await expect(insert(otraCaja.userId, 'otra')).rejects.toThrow(/cash_session_review_pkey|duplicate key/); // prettier-ignore
    await expect(prisma.$executeRaw`UPDATE cash_session_review SET note = 'cambiada' WHERE cash_session_id = ${short.id}::uuid`).rejects.toThrow(/cash_session_review_is_final/); // prettier-ignore
    await expect(prisma.$executeRaw`DELETE FROM cash_session_review WHERE cash_session_id = ${short.id}::uuid`).rejects.toThrow(/cash_session_review_is_final/); // prettier-ignore
    await expect(owner().$executeRawUnsafe('TRUNCATE cash_session_review')).rejects.toThrow(/cash_session_review_is_final/); // prettier-ignore
    // And the close it signs off does not change either (BI-252).
    await expect(prisma.$executeRaw`UPDATE cash_session SET note = 'otra' WHERE id = ${short.id}::uuid`).rejects.toThrow(/cash_session_is_final/); // prettier-ignore

    const row = await prisma.cashSessionReview.findUniqueOrThrow({ where: { cashSessionId: short.id } }); // prettier-ignore
    expect(row.note).toBe('Revisado con el arqueo');
  });

  it('BI-329 quien supervisa abre el cierre de otro cajero con sus cobros; otra sede o inexistente es CASH_SESSION_NOT_FOUND', async () => {
    const invoice = await collectOne();
    const session = await close(null);

    const detail = (await api(supervisor.token).get(`/cash-review/sessions/${session.id}`).expect(200)).body as Session & { payments: { invoiceId: string }[] }; // prettier-ignore
    expect(detail.closedById).toBe(caja.userId);
    expect(detail.payments.map((payment) => payment.invoiceId)).toEqual([invoice.id]); // prettier-ignore

    const elsewhere = await api(supervisor.token, otherSiteId).get(`/cash-review/sessions/${session.id}`).expect(404); // prettier-ignore
    expect(elsewhere.body).toMatchObject({ code: 'CASH_SESSION_NOT_FOUND' });
    await api(supervisor.token).get(`/cash-review/sessions/${randomUUID()}`).expect(404); // prettier-ignore
  });

  it('BI-333 el resumen del día suma por medio y por cajero sin los revertidos, con los cierres del día y los turnos abiertos de cualquier día', async () => {
    const today = clinicalDateOf(new Date());
    // A payment of yesterday still in no close: an open turn since yesterday.
    const account = await prisma.patientAccount.create({ data: { patientId, siteId, payerId, priceListId } }); // prettier-ignore
    await new PrismaBillingAccountRepository(prisma as unknown as PrismaService).addCharge({ accountId: account.id, serviceId, encounterId: null, serviceDate: today, quantity: Quantity.ONE, createdById: otraCaja.userId, origin: 'MANUAL', encounterProcedureId: null, serviceOrderItemId: null, status: 'BILLABLE' }); // prettier-ignore
    const owed = (await api(otraCaja.token).post('/invoices', { accountId: account.id, emissionPointId, paymentMethod: '01', receiver: { identificationType: '05', identification: '1710034065', name: 'Guamán Andrade, María José' } }).expect(201)).body as { id: string; total: string }; // prettier-ignore
    const yesterdayNoon = new Date(Date.now() - 24 * 3_600_000);
    await prisma.payment.create({ data: { invoiceId: owed.id, siteId, paymentMethodId: cashId, amount: '1.00', receivedAt: yesterdayNoon, receivedById: otraCaja.userId, cashDate: new Date(`${clinicalDateOf(yesterdayNoon)}T00:00:00Z`) } }); // prettier-ignore

    // Rosa: two payments, one reversed, then a close one dollar short.
    const kept = await collectOne();
    const undone = await collectOne();
    const turn = (await api().get('/cash-sessions/open').expect(200)).body as { payments: { id: string; invoiceId: string; amount: string }[] }; // prettier-ignore
    const undonePayment = turn.payments.find((payment) => payment.invoiceId === undone.id)!; // prettier-ignore
    await api().post(`/payments/${undonePayment.id}/reversal`, { reason: 'Cobro duplicado' }).expect(200); // prettier-ignore
    const keptAmount = turn.payments.find((payment) => payment.invoiceId === kept.id)!.amount; // prettier-ignore
    const closed = await close(null, caja, 1);

    // Ana collects today too, and does not close.
    await collectOne(otraCaja);

    const summary = (await api(supervisor.token).get(`/cash-review/day-summary?date=${today}`).expect(200)).body as Summary; // prettier-ignore

    const anaToday = summary.byCashier.find((row) => row.id === otraCaja.userId)!; // prettier-ignore
    const rosaToday = summary.byCashier.find((row) => row.id === caja.userId)!;
    expect(rosaToday).toMatchObject({ paymentCount: 1, amount: keptAmount });
    // Yesterday's dollar is not today's.
    expect(anaToday.paymentCount).toBe(1);
    expect(summary.byMethod).toEqual([
      expect.objectContaining({ methodName: 'Efectivo del cajón', paymentCount: 2 }), // prettier-ignore
    ]);
    expect(summary.collectedTotal).toBe((Number(keptAmount) + Number(anaToday.amount)).toFixed(2)); // prettier-ignore
    expect(summary.closes.map((session) => session.id)).toEqual([closed.id]);
    expect(summary.differenceTotal).toBe('-1.00');
    expect(summary.openTurns).toEqual([
      expect.objectContaining({ id: otraCaja.userId, since: yesterdayNoon.toISOString(), paymentCount: 2 }), // prettier-ignore
    ]);
    // Without a date, today.
    expect(((await api(supervisor.token).get('/cash-review/day-summary').expect(200)).body as Summary).date).toBe(today); // prettier-ignore
  });

  it('BI-333 BI-105 quien supervisa y también cobra no ve su propio turno abierto en el resumen; el de los demás, sí (control)', async () => {
    const both = await signIn('jefa@clinica.ec', 'Inés', 'CAJA', 'ADMIN');
    await collectOne(both);
    await collectOne(otraCaja);

    const summary = (await api(both.token).get('/cash-review/day-summary').expect(200)).body as Summary; // prettier-ignore

    expect(summary.openTurns.map((turn) => turn.id)).toEqual([otraCaja.userId]); // prettier-ignore
    expect(summary.byCashier.map((row) => row.id)).toEqual([otraCaja.userId]);
    expect(summary.byMethod[0]).toMatchObject({ paymentCount: 1 });
    // Closed, her turn is history and counts (BI-252).
    await close(null, both);
    const after = (await api(both.token).get('/cash-review/day-summary').expect(200)).body as Summary; // prettier-ignore
    expect(after.byCashier.map((row) => row.id).sort()).toEqual([both.userId, otraCaja.userId].sort()); // prettier-ignore
    expect(after.byMethod[0]).toMatchObject({ paymentCount: 2 });
  });

  it('BI-334 quien supervisa en una sede no supervisa otra: 403 en la de otra, y en la suya entra (control)', async () => {
    const elsewhere = await signIn('admin.sur@clinica.ec', 'Lía', 'ADMIN');
    // Only at the other site.
    await prisma.userRoleGrant.updateMany({ where: { userId: elsewhere.userId }, data: { siteId: otherSiteId } }); // prettier-ignore
    const fresh = (await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: 'admin.sur@clinica.ec', password: PASSWORD }).expect(200)).body as { accessToken: string }; // prettier-ignore
    await collectOne();
    const session = await close(null);

    await api(fresh.accessToken).get('/cash-review/day-summary').expect(403);
    await api(fresh.accessToken).get(`/cash-review/sessions/${session.id}`).expect(403); // prettier-ignore
    await api(fresh.accessToken).post(`/cash-review/sessions/${session.id}/review`, { note: 'x' }).expect(403); // prettier-ignore
    await api(fresh.accessToken, otherSiteId).get('/cash-review/day-summary').expect(200); // prettier-ignore
  });

  it('BI-334 sin billing:cash-review las rutas de supervisión responden 403, y el historial propio sigue siendo sólo propio', async () => {
    await collectOne(otraCaja);
    const ana = await close(null, otraCaja);

    await api().get('/cash-review/sessions').expect(403);
    await api().get(`/cash-review/sessions/${ana.id}`).expect(403);
    await api().post(`/cash-review/sessions/${ana.id}/review`, { note: 'x' }).expect(403); // prettier-ignore
    await api().get('/cash-review/day-summary').expect(403);
    // Control: the supervisor reaches them.
    await api(supervisor.token).get('/cash-review/day-summary').expect(200);

    // The supervisor's own history has none of Ana's.
    const hers = (await api(supervisor.token).get('/cash-sessions/history').expect(200)).body as { total: number }; // prettier-ignore
    expect(hers.total).toBe(0);
    await api(supervisor.token).get(`/cash-sessions/${ana.id}`).expect(404);
  });
});

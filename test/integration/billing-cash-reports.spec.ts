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
import {
  addDays,
  atWallClock,
  clinicalDateOf,
  WallClockTime,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase, useOwnerDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * LOS DOS REPORTES DE CAJA, CONTRA POSTGRESQL Y POR HTTP (B28, D-360 §5.4).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Cobros, reversiones y cierres de verdad, por HTTP, en dos sedes; los días
 * pasados se escriben con el instante del cobro y la base pone su día de caja
 * (BI-250). Lo pendiente con cuentas abiertas, liquidadas con la factura sin
 * pagar, pagadas y vacías, para que cada regla tenga su control.
 */

const PASSWORD = 'el caballo come alfalfa';
const DAY_MS = 24 * 3_600_000;

interface Collections {
  methods: { id: string; name: string }[];
  days: {
    day: string;
    byMethod: string[];
    reversed: string;
    total: string;
    unclosed: string;
    closeDifference: string;
  }[];
  totals: { byMethod: string[]; reversed: string; total: string; unclosed: string; closeDifference: string }; // prettier-ignore
  cashiers: { id: string; name: string }[];
  byCashier: { id: string; name: string; total: string }[];
  counts: { reversed: number; shortCloses: number };
  attendedDays: number;
  averagePerAttendedDay: string | null;
  ownUnclosedExcluded: boolean;
}
interface Receivables {
  rows: {
    siteId: string;
    debtor: { kind: string; id: string; name: string; document: string | null }; // prettier-ignore
    payerKind: string;
    byBracket: Record<'D0_30' | 'D31_60' | 'D61_90' | 'OVER_90', string>;
    uninvoiced: { total: string; ageDays: number | null };
    total: string;
    accountCount: number;
  }[];
  totals: {
    uninvoiced: { total: string; ageDays: number | null };
    total: string;
    byDebtorKind: Record<'PATIENT' | 'PAYER', { total: string; debtors: number }>; // prettier-ignore
  };
}

describe('caja: los reportes de recaudación y de saldos (B28)', () => {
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
  let emissionPoints: Record<string, string>;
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
    supervisor = await signIn('admin@clinica.ec', 'Pablo', 'CAJA', 'ADMIN');

    siteId = (await createSite(prisma)).id;
    otherSiteId = (await createSite(prisma, 'Sede Sur')).id;
    patientId = (await createPatient(prisma)).id;
    payerId = (await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } })).id; // prettier-ignore
    priceListId = (await prisma.priceList.findFirstOrThrow({ where: { payerId } })).id; // prettier-ignore
    serviceId = (await prisma.service.findUniqueOrThrow({ where: { code: 'CONS-MG-PV' } })).id; // prettier-ignore
    emissionPoints = {
      [siteId]: (await prisma.emissionPoint.create({ data: { siteId, code: '001' } })).id, // prettier-ignore
      [otherSiteId]: (await prisma.emissionPoint.create({ data: { siteId: otherSiteId, code: '001' } })).id, // prettier-ignore
    };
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

  const http = (token: string) => ({
    post: (path: string, body: object) =>
      request(app.getHttpServer())
        .post(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api/v1${path}`)
        .set('Authorization', `Bearer ${token}`),
  });

  /** An account with one consultation charged, BILLABLE and not invoiced. */
  async function chargedAccount(options: {
    site?: string;
    payer?: string;
    openedAt?: Date;
    patient?: string;
  }): Promise<string> {
    const account = await prisma.patientAccount.create({
      data: {
        patientId: options.patient ?? patientId,
        siteId: options.site ?? siteId,
        payerId: options.payer ?? payerId,
        priceListId,
        ...(options.openedAt ? { openedAt: options.openedAt } : {}),
      },
    });
    await new PrismaBillingAccountRepository(
      prisma as unknown as PrismaService,
    ).addCharge({
      accountId: account.id,
      serviceId,
      encounterId: null,
      serviceDate: clinicalDateOf(new Date()),
      quantity: Quantity.ONE,
      createdById: caja.userId,
      origin: 'MANUAL',
      encounterProcedureId: null,
      serviceOrderItemId: null,
      status: 'BILLABLE',
    });
    return account.id;
  }

  /** Issues the account's invoice; paid in cash at once unless `owed`. */
  async function invoice(
    accountId: string,
    who = caja,
    site = siteId,
    owed = false,
  ): Promise<{ id: string; total: string }> {
    const issued = await http(who.token)
      .post(`/billing/sites/${site}/invoices`, {
        accountId,
        emissionPointId: emissionPoints[site],
        paymentMethod: '01',
        receiver: {
          identificationType: '05',
          identification: '1710034065',
          name: 'Guamán Andrade, María José',
        },
        ...(owed ? {} : { payment: { paymentMethodId: cashId } }),
      })
      .expect(201);
    const body = issued.body as { id: string; totals: { total: string } };
    return { id: body.id, total: body.totals.total };
  }

  const collectOne = async (who = caja, site = siteId) =>
    invoice(await chargedAccount({ site }), who, site);

  async function closeShort(who: typeof caja, short: number): Promise<void> {
    const turn = (await http(who.token).get(`/billing/sites/${siteId}/cash-sessions/open`).expect(200)).body as { expectedCash: string }; // prettier-ignore
    await http(who.token)
      .post(`/billing/sites/${siteId}/cash-sessions/close`, {
        declaredCash: (Number(turn.expectedCash) - short).toFixed(2),
        previousSessionId: null,
      })
      .expect(201);
  }

  const collections = async (query: string, who = supervisor) =>
    (await http(who.token).get(`/billing/reports/collections?${query}`).expect(200)).body as Collections; // prettier-ignore
  const receivables = async (query = '', who = supervisor) =>
    (await http(who.token).get(`/billing/reports/receivables${query}`).expect(200)).body as Receivables; // prettier-ignore

  it('BI-339 BI-340 BI-341 la recaudación suma por día de caja y medio, lo revertido aparte, las diferencias del día, en todas las sedes o en una, sin el turno abierto de quien consulta', async () => {
    const today = clinicalDateOf(new Date());
    const yesterday = addDays(today, -1);

    // Ana: a payment of yesterday at Sede Sur, in no close.
    const old = await invoice(await chargedAccount({ site: otherSiteId }), otraCaja, otherSiteId, true); // prettier-ignore
    const yesterdayNoon = new Date(Date.now() - DAY_MS);
    await prisma.payment.create({ data: { invoiceId: old.id, siteId: otherSiteId, paymentMethodId: cashId, amount: '3.00', receivedAt: yesterdayNoon, receivedById: otraCaja.userId, cashDate: new Date() } }); // prettier-ignore
    const yesterdayDay = clinicalDateOf(yesterdayNoon);

    // Rosa: two payments today, one reversed, then a close a dollar short.
    const kept = await collectOne();
    const undone = await collectOne();
    const turn = (await http(caja.token).get(`/billing/sites/${siteId}/cash-sessions/open`).expect(200)).body as { payments: { id: string; invoiceId: string }[] }; // prettier-ignore
    const undonePayment = turn.payments.find((payment) => payment.invoiceId === undone.id)!; // prettier-ignore
    await http(caja.token).post(`/billing/sites/${siteId}/payments/${undonePayment.id}/reversal`, { reason: 'Cobro duplicado' }).expect(200); // prettier-ignore
    await closeShort(caja, 1);

    // BI-340. Pablo supervises AND collects, and does not close: his own open
    // turn is left out. Ana's open turn is not his: it counts (control).
    await collectOne(supervisor);
    const anaToday = await collectOne(otraCaja, otherSiteId);

    const all = await collections(`from=${yesterday}&to=${today}`);
    expect(all.methods.map((method) => method.name)).toEqual(['Efectivo del cajón']); // prettier-ignore
    expect(all.days.map((row) => row.day)).toEqual(
      yesterdayDay === today ? [today] : [today, yesterday],
    );
    const todayRow = all.days.find((row) => row.day === today)!;
    expect(todayRow.byMethod).toEqual([(Number(kept.total) + Number(anaToday.total)).toFixed(2)]); // prettier-ignore
    // BI-340. The report says it left Pablo's own open turn out.
    expect(all.ownUnclosedExcluded).toBe(true);
    expect(todayRow.reversed).toBe(undone.total);
    expect(todayRow.closeDifference).toBe('-1.00');
    expect(all.totals.total).toBe((Number(kept.total) + Number(anaToday.total) + 3).toFixed(2)); // prettier-ignore
    // BI-341. Who collected or closed; Pablo's own open turn is not there.
    expect(all.cashiers.map((cashier) => cashier.id).sort()).toEqual([caja.userId, otraCaja.userId].sort()); // prettier-ignore

    // One site: Sede Sur's payments are out, and so is yesterday's.
    const central = await collections(`from=${yesterday}&to=${today}&siteId=${siteId}`); // prettier-ignore
    expect(central.days.map((row) => row.day)).toEqual([today]);
    expect(central.totals.total).toBe(kept.total);

    // One cashier: Ana's alone; Rosa's close and its difference are out.
    const ana = await collections(`from=${yesterday}&to=${today}&cashierId=${otraCaja.userId}`); // prettier-ignore
    expect(ana.totals.total).toBe((Number(anaToday.total) + 3).toFixed(2));
    expect(ana.totals.closeDifference).toBe('0.00');
    expect(ana.totals.reversed).toBe('0.00');
    // The cashier filter does not narrow the cashiers' facet.
    expect(ana.cashiers).toHaveLength(2);
  });

  it('BI-357 BI-358 lo de turnos sin cerrar sale aparte y ya en el total; el promedio divide entre los días terminados con citas, cobros o cierres, no entre los días con cobro, y hoy no entra (D-366 §3)', async () => {
    const today = clinicalDateOf(new Date());
    const from = addDays(today, -6);
    const to = addDays(today, 3);
    const practitioner = await createPractitioner(prisma);
    await linkPractitionerToSite(prisma, practitioner.id, siteId);
    const appointment = (
      date: string,
      status: 'FULFILLED' | 'CANCELLED' | 'BOOKED' | 'ENTERED_IN_ERROR',
    ) => {
      const startsAt = atWallClock(
        date as typeof today,
        WallClockTime.of(9, 0),
      );
      return prisma.agendaEntry.create({ data: { kind: 'APPOINTMENT', siteId, practitionerId: practitioner.id, patientId, startsAt, endsAt: new Date(startsAt.getTime() + 20 * 60_000), status, bookingChannel: 'PHONE', createdById: caja.userId, releasedAt: status === 'CANCELLED' || status === 'ENTERED_IN_ERROR' ? startsAt : null, ...(status === 'ENTERED_IN_ERROR' ? { enteredInErrorAt: startsAt, enteredInErrorReason: 'Paciente equivocado' } : {}) } }); // prettier-ignore
    };
    // Three days ago the site attended and nobody paid: a day of attention.
    await appointment(addDays(today, -3), 'FULFILLED');
    // Controls: an annulled one and one booked in the future are not.
    await appointment(addDays(today, -2), 'CANCELLED');
    await appointment(addDays(today, 2), 'BOOKED');
    await appointment(addDays(today, -4), 'ENTERED_IN_ERROR');

    // Rosa collects and closes; Ana collects and does not close.
    const closed = await collectOne();
    await closeShort(caja, 0);
    const open = await collectOne(otraCaja);
    // Yesterday Rosa collected a dollar: a finished day with money.
    const aDayAgo = new Date(Date.now() - DAY_MS);
    const earlier = await invoice(await chargedAccount({}), caja, siteId, true); // prettier-ignore
    await prisma.payment.create({ data: { invoiceId: earlier.id, siteId, paymentMethodId: cashId, amount: '1.00', receivedAt: aDayAgo, receivedById: caja.userId, cashDate: aDayAgo } }); // prettier-ignore

    const report = await collections(`from=${from}&to=${to}&siteId=${siteId}`);
    const todayRow = report.days.find((row) => row.day === today)!;
    const total = (Number(closed.total) + Number(open.total)).toFixed(2);
    expect(todayRow.total).toBe(total);
    expect(todayRow.unclosed).toBe(open.total);
    expect(report.totals.unclosed).toBe((Number(open.total) + 1).toFixed(2));
    // Today is in the total, but neither divides nor adds in the average:
    // three days ago (appointment) and yesterday (payment), 1.00 between 2.
    expect(report.totals.total).toBe((Number(total) + 1).toFixed(2));
    expect(report.attendedDays).toBe(2);
    // BI-340, control: the supervisor has no open turn of his own here.
    expect(report.ownUnclosedExcluded).toBe(false);
    expect(report.averagePerAttendedDay).toBe('0.50');

    // One cashier: her only turn is today, not finished: no day, no average.
    const ana = await collections(`from=${from}&to=${to}&siteId=${siteId}&cashierId=${otraCaja.userId}`); // prettier-ignore
    expect([ana.attendedDays, ana.averagePerAttendedDay]).toEqual([0, null]);

    // Once Ana closes, only yesterday's dollar (in no close) is unclosed, and
    // the total does not move.
    await closeShort(otraCaja, 0);
    const after = await collections(`from=${from}&to=${to}&siteId=${siteId}`);
    expect(after.totals.unclosed).toBe('1.00');
    expect(after.totals.total).toBe((Number(total) + 1).toFixed(2));

    // A day with only a reversed payment of hers is a day of her turn: five
    // days ago, received and reversed, nothing else of hers that day.
    const reversedDay = new Date(Date.now() - 5 * DAY_MS);
    const old = await invoice(await chargedAccount({}), otraCaja, siteId, true); // prettier-ignore
    const reversed = await prisma.payment.create({ data: { invoiceId: old.id, siteId, paymentMethodId: cashId, amount: '1.00', receivedAt: reversedDay, receivedById: otraCaja.userId, cashDate: reversedDay } }); // prettier-ignore
    await prisma.payment.update({ where: { id: reversed.id }, data: { reversedAt: reversedDay, reversedById: otraCaja.userId, reversalReason: 'Cobro duplicado' } }); // prettier-ignore
    const withReversal = await collections(`from=${from}&to=${to}&siteId=${siteId}&cashierId=${otraCaja.userId}`); // prettier-ignore
    expect(withReversal.attendedDays).toBe(1);

    // A range with no activity has no day and no average.
    const empty = await collections(`from=${addDays(today, 1)}&to=${to}&siteId=${siteId}`); // prettier-ignore
    expect([empty.attendedDays, empty.averagePerAttendedDay]).toEqual([
      0,
      null,
    ]);
  });

  it('BI-353 lo recaudado por cajero suma el total, con el filtro de cajero es una fila; cuenta el cobro revertido y el cierre con falta', async () => {
    const today = clinicalDateOf(new Date());

    // Rosa: two payments, one reversed, and a close a dollar short.
    const kept = await collectOne();
    const undone = await collectOne();
    const turn = (await http(caja.token).get(`/billing/sites/${siteId}/cash-sessions/open`).expect(200)).body as { payments: { id: string; invoiceId: string }[] }; // prettier-ignore
    const undonePayment = turn.payments.find((payment) => payment.invoiceId === undone.id)!; // prettier-ignore
    await http(caja.token).post(`/billing/sites/${siteId}/payments/${undonePayment.id}/reversal`, { reason: 'Cobro duplicado' }).expect(200); // prettier-ignore
    await closeShort(caja, 1);
    // Ana: two payments, so she leads.
    const first = await collectOne(otraCaja);
    const second = await collectOne(otraCaja);

    const all = await collections(`from=${today}&to=${today}`);
    expect(all.byCashier.map((row) => [row.id, row.total])).toEqual([
      [
        otraCaja.userId,
        (Number(first.total) + Number(second.total)).toFixed(2),
      ],
      [caja.userId, kept.total],
    ]);
    expect(all.byCashier[0]!.name).toContain('Ana');
    const sum = all.byCashier.reduce((acc, row) => acc + Number(row.total), 0);
    expect(sum.toFixed(2)).toBe(all.totals.total);
    expect(all.counts).toEqual({ reversed: 1, shortCloses: 1 });

    // Control: Rosa alone is one row, her reversal and her short close.
    const rosa = await collections(`from=${today}&to=${today}&cashierId=${caja.userId}`); // prettier-ignore
    expect(rosa.byCashier.map((row) => row.id)).toEqual([caja.userId]);
    expect(rosa.counts).toEqual({ reversed: 1, shortCloses: 1 });
    // Ana alone: nothing reversed, no close.
    const ana = await collections(`from=${today}&to=${today}&cashierId=${otraCaja.userId}`); // prettier-ignore
    expect(ana.counts).toEqual({ reversed: 0, shortCloses: 0 });
  });

  it('BI-339 BI-342 la recaudación es de quien supervisa: caja@ recibe 403 (control: el supervisor, 200); un rango invertido o de más de 366 días es 422 con el campo', async () => {
    const today = clinicalDateOf(new Date());
    await http(caja.token).get(`/billing/reports/collections?from=${today}&to=${today}`).expect(403); // prettier-ignore
    await http(caja.token).get(`/billing/reports/collections.csv?from=${today}&to=${today}`).expect(403); // prettier-ignore
    await collections(`from=${today}&to=${today}`);

    const inverted = await http(supervisor.token).get(`/billing/reports/collections?from=${today}&to=${addDays(today, -1)}`).expect(422); // prettier-ignore
    expect(JSON.stringify(inverted.body)).toContain('to');
    await http(supervisor.token).get(`/billing/reports/collections?from=${addDays(today, -366)}&to=${today}`).expect(422); // prettier-ignore
    await http(supervisor.token).get(`/billing/reports/collections?from=${addDays(today, -365)}&to=${today}`).expect(200); // prettier-ignore
    await http(supervisor.token).get(`/billing/reports/collections?from=hoy&to=${today}`).expect(422); // prettier-ignore
  });

  it('BI-343 el CSV de la recaudación es text/csv con un medio por columna, y un nombre de medio que empieza por = va neutralizado', async () => {
    const today = clinicalDateOf(new Date());
    await prisma.paymentMethod.update({ where: { id: cashId }, data: { name: '=HYPERLINK("http://x")' } }); // prettier-ignore
    const paid = await collectOne(otraCaja);

    const response = await http(supervisor.token).get(`/billing/reports/collections.csv?from=${today}&to=${today}`).expect(200); // prettier-ignore
    expect(response.headers['content-type']).toMatch(
      /^text\/csv; charset=utf-8/,
    );
    expect(response.headers['content-disposition']).toContain(`recaudacion-${today}-${today}.csv`); // prettier-ignore
    // BI-343. A byte order mark first, for a spreadsheet in Spanish.
    expect(response.text.startsWith('\uFEFF')).toBe(true);
    const lines = response.text.slice(1).split('\r\n');
    expect(lines[0]).toBe(`dia,"'=HYPERLINK(""http://x"")",revertido,total,sin_cerrar,diferencias_cierre`); // prettier-ignore
    // BI-358. Ana has not closed: all of it is unclosed.
    expect(lines[1]).toBe(`${today},${paid.total},0.00,${paid.total},${paid.total},0.00`); // prettier-ignore
  });

  it('BI-344 BI-345 BI-346 los saldos reparten por tramos lo facturado según su factura y dejan lo sin facturar aparte; la liquidada con la factura sin pagar cuenta, la pagada y la vacía no', async () => {
    const now = Date.now();
    const insurer = await prisma.payer.create({ data: { code: 'ANDES', name: 'Seguros Andes', kind: 'PRIVATE_INSURANCE', ruc: '1790012345001' } }); // prettier-ignore

    // Insurer: account opened 70 days ago, invoiced TODAY, unpaid, settled →
    // 0–30, not 61–90 (D-362 §2).
    const settled = await chargedAccount({ payer: insurer.id, openedAt: new Date(now - 70 * DAY_MS) }); // prettier-ignore
    const owedInvoice = await invoice(settled, caja, siteId, true);
    await http(caja.token).post(`/billing/sites/${siteId}/accounts/${settled}/close`, {}).expect(200); // prettier-ignore
    expect((await prisma.patientAccount.findUniqueOrThrow({ where: { id: settled } })).status).toBe('SETTLED'); // prettier-ignore
    // And one issued 45 days ago → 31–60, by its own issue.
    const older = await chargedAccount({ payer: insurer.id, openedAt: new Date(now - 50 * DAY_MS) }); // prettier-ignore
    const olderInvoice = await invoice(older, caja, siteId, true);
    await prisma.invoice.update({ where: { id: olderInvoice.id }, data: { issuedAt: new Date(now - 45 * DAY_MS) } }); // prettier-ignore

    // Patient: open, nothing invoiced, 31 and 30 days old → «sin facturar».
    await chargedAccount({ openedAt: new Date(now - 31 * DAY_MS) }); // prettier-ignore
    await chargedAccount({ openedAt: new Date(now - 30 * DAY_MS) });

    // Controls: paid in full; open and empty; another site.
    await collectOne();
    await prisma.patientAccount.create({ data: { patientId, siteId, payerId, priceListId } }); // prettier-ignore
    await chargedAccount({ site: otherSiteId });

    const central = await receivables(`?siteId=${siteId}`);
    expect(central.rows).toHaveLength(2);
    const andes = central.rows.find((row) => row.debtor.kind === 'PAYER');
    const patient = central.rows.find((row) => row.debtor.kind === 'PATIENT');
    const twice = (Number(owedInvoice.total) * 2).toFixed(2);
    // The largest total first (BI-344).
    expect(Number(central.rows[0]!.total)).toBeGreaterThanOrEqual(Number(central.rows[1]!.total)); // prettier-ignore
    expect(andes).toMatchObject({ siteId, payerKind: 'PRIVATE_INSURANCE', total: twice, accountCount: 2 }); // prettier-ignore
    expect(andes!.debtor).toMatchObject({ id: insurer.id, document: '1790012345001' }); // prettier-ignore
    expect(andes!.byBracket).toEqual({ D0_30: owedInvoice.total, D31_60: olderInvoice.total, D61_90: '0.00', OVER_90: '0.00' }); // prettier-ignore
    expect(andes!.uninvoiced).toEqual({ total: '0.00', ageDays: null });
    expect(patient).toMatchObject({ payerKind: 'SELF_PAY', accountCount: 2 });
    expect(patient!.debtor.id).toBe(patientId);
    // Not invoiced: in no bracket, apart, with the oldest opening's age.
    expect(patient!.byBracket).toEqual({ D0_30: '0.00', D31_60: '0.00', D61_90: '0.00', OVER_90: '0.00' }); // prettier-ignore
    expect(patient!.uninvoiced).toEqual({ total: twice, ageDays: 31 });
    // Not receivable yet: out of the row's total and of the report's.
    expect(patient!.total).toBe('0.00');
    expect(central.totals.uninvoiced).toEqual({ total: twice, ageDays: 31 });
    expect(central.totals.total).toBe(twice);
    expect(central.totals.byDebtorKind.PATIENT).toEqual({ total: '0.00', debtors: 0 }); // prettier-ignore

    // All sites: Sede Sur's patient row joins.
    const all = await receivables();
    expect(all.rows.filter((row) => row.siteId === otherSiteId)).toHaveLength(1); // prettier-ignore
    // By payer kind.
    expect((await receivables('?payerKind=PRIVATE_INSURANCE')).rows.map((row) => row.debtor.id)).toEqual([insurer.id]); // prettier-ignore

    // Paying the insurer's invoices takes them out (control of the same row).
    for (const each of [owedInvoice, olderInvoice]) {
      await http(caja.token).post(`/billing/sites/${siteId}/invoices/${each.id}/payments`, { paymentMethodId: cashId, amount: each.total }).expect(201); // prettier-ignore
    }
    expect((await receivables(`?siteId=${siteId}`)).rows.map((row) => row.debtor.kind)).toEqual(['PATIENT']); // prettier-ignore
  });

  it('BI-356 Cuentas enseña cada factura con saldo con la misma antigüedad que el reporte, también en una cuenta liquidada', async () => {
    const now = Date.now();
    const insurer = await prisma.payer.create({ data: { code: 'ANDES', name: 'Seguros Andes', kind: 'PRIVATE_INSURANCE', ruc: '1790012345001' } }); // prettier-ignore
    const settled = await chargedAccount({ payer: insurer.id, openedAt: new Date(now - 70 * DAY_MS) }); // prettier-ignore
    const owedInvoice = await invoice(settled, caja, siteId, true);
    await prisma.invoice.update({ where: { id: owedInvoice.id }, data: { issuedAt: new Date(now - 40 * DAY_MS) } }); // prettier-ignore
    await http(caja.token).post(`/billing/sites/${siteId}/accounts/${settled}/close`, {}).expect(200); // prettier-ignore
    // Control: a paid invoice's account is listed, with no invoice owed.
    const paidAccount = await chargedAccount({});
    const paid = await invoice(paidAccount);

    const list = (await http(supervisor.token).get(`/billing/sites/${siteId}/cash-desk/accounts`).expect(200)).body as { items: { account: { id: string; owedInvoices: { id: string; documentNumber: string; balance: string; ageDays: number }[] } | null }[] }; // prettier-ignore
    const row = list.items.find((item) => item.account?.id === settled)!;
    expect(row.account!.owedInvoices).toEqual([
      expect.objectContaining({ id: owedInvoice.id, balance: owedInvoice.total, ageDays: 40, documentNumber: expect.stringMatching(/-001-\d{9}$/) as unknown as string }), // prettier-ignore
    ]);
    const report = await receivables(`?siteId=${siteId}`);
    expect(report.rows[0]!.byBracket.D31_60).toBe(owedInvoice.total);
    expect(list.items.find((item) => item.account?.id === paidAccount)!.account!.owedInvoices).toEqual([]); // prettier-ignore
    expect(list.items.flatMap((item) => item.account?.owedInvoices ?? []).map((each) => each.id)).not.toContain(paid.id); // prettier-ignore
  });

  it('BI-354 los saldos de pacientes y de pagadores, con cuántos deben, suman el total', async () => {
    const now = Date.now();
    const insurer = await prisma.payer.create({ data: { code: 'ANDES', name: 'Seguros Andes', kind: 'PRIVATE_INSURANCE', ruc: '1790012345001' } }); // prettier-ignore
    const settled = await chargedAccount({ payer: insurer.id, openedAt: new Date(now - 45 * DAY_MS) }); // prettier-ignore
    const owedInvoice = await invoice(settled, caja, siteId, true);
    // The patient owes one invoice; a second account is only uninvoiced.
    const patientInvoice = await invoice(await chargedAccount({ openedAt: new Date(now - 10 * DAY_MS) }), caja, siteId, true); // prettier-ignore
    await chargedAccount({ openedAt: new Date(now - 95 * DAY_MS) });

    const report = await receivables(`?siteId=${siteId}`);
    const patientRow = report.rows.find((row) => row.debtor.kind === 'PATIENT')!; // prettier-ignore
    expect(report.totals.byDebtorKind).toEqual({
      PATIENT: { total: patientInvoice.total, debtors: 1 },
      PAYER: { total: owedInvoice.total, debtors: 1 },
    });
    expect(patientRow.total).toBe(patientInvoice.total);
    expect((Number(patientRow.total) + Number(owedInvoice.total)).toFixed(2)).toBe(report.totals.total); // prettier-ignore

    // Control: only insurers → patients are zero and nobody.
    const insurers = await receivables('?payerKind=PRIVATE_INSURANCE');
    expect(insurers.totals.byDebtorKind.PATIENT).toEqual({ total: '0.00', debtors: 0 }); // prettier-ignore
  });

  it('BI-344 BI-347 caja@ ve los saldos con billing:read y descarga su CSV; una sede fuera de su alcance no da filas', async () => {
    await chargedAccount({});
    const own = await receivables(`?siteId=${siteId}`, caja);
    expect(own.rows).toHaveLength(1);

    const csv = await http(caja.token).get('/billing/reports/receivables.csv').expect(200); // prettier-ignore
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    const lines = csv.text.replace(/^\uFEFF/, '').split('\r\n');
    expect(lines[0]).toBe('sede,quien_debe,documento,tipo_pagador,d0_30,d31_60,d61_90,mas_de_90,sin_facturar,sin_facturar_dias,total,cuentas'); // prettier-ignore
    // BI-345. Open and uninvoiced: no bracket, «sin facturar» of today.
    expect(lines[1]).toMatch(/^Sede Central,".+",.*,Particular,0\.00,0\.00,0\.00,0\.00,\d+\.\d\d,0,0\.00,1$/); // prettier-ignore

    // A user who holds billing:read at Sede Sur only sees nothing of Central.
    const sur = await signIn('caja3@clinica.ec', 'Luz');
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'CAJA' } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: sur.userId, roleId: role.id, siteId: otherSiteId } }); // prettier-ignore
    registry.invalidate();
    const again = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: 'caja3@clinica.ec', password: PASSWORD }).expect(200); // prettier-ignore
    const token = (again.body as { accessToken: string }).accessToken;
    expect((await receivables(`?siteId=${siteId}`, { token, userId: sur.userId })).rows).toEqual([]); // prettier-ignore
    await chargedAccount({ site: otherSiteId });
    expect((await receivables('', { token, userId: sur.userId })).rows.map((row) => row.siteId)).toEqual([otherSiteId]); // prettier-ignore
  });

  it('BI-355 cada descarga del CSV de saldos deja una fila EXPORT con sus filtros y sus filas, sin nadie que deba; si la bitácora la rechaza, 503 y ningún CSV', async () => {
    await chargedAccount({});
    const trail = () =>
      prisma.accessAudit.findMany({
        where: { resourceType: 'receivables_report' },
        orderBy: { id: 'asc' },
      });

    // Control positivo: the same route, the trail working → 200 and one row.
    await http(caja.token).get(`/billing/reports/receivables.csv?siteId=${siteId}&payerKind=SELF_PAY`).expect(200); // prettier-ignore
    const [row] = await trail();
    expect(row).toMatchObject({ userId: caja.userId, action: 'EXPORT', resourceId: siteId }); // prettier-ignore
    expect(row!.after).toMatchObject({
      siteId,
      payerKind: 'SELF_PAY',
      rows: 1,
    });
    // The sites it really covered, and from where (an investigation asks it).
    expect((row!.after as { sites: unknown }).sites).toEqual([siteId]);
    expect(row!.ip).not.toBeNull();
    expect(JSON.stringify(row)).not.toMatch(/1710034065|Guamán|Cedeño/);
    await http(caja.token).get('/billing/reports/receivables.csv').expect(200);
    expect((await trail()).map((each) => each.resourceId)).toEqual([siteId, 'all']); // prettier-ignore
    // The list on screen is not an export: no row (REQ-111).
    await receivables(`?siteId=${siteId}`, caja);
    expect(await trail()).toHaveLength(2);

    // The trail refuses the row: the download fails closed.
    await owner().$executeRawUnsafe(`
      CREATE FUNCTION test_refuse_export() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'trail down'; END $$`);
    await owner().$executeRawUnsafe(`
      CREATE TRIGGER test_refuse_export BEFORE INSERT ON access_audit
      FOR EACH ROW WHEN (NEW.resource_type = 'receivables_report')
      EXECUTE FUNCTION test_refuse_export()`);
    try {
      const refused = await http(caja.token).get('/billing/reports/receivables.csv').expect(503); // prettier-ignore
      expect(refused.headers['content-type']).toMatch(/^application\/problem\+json/); // prettier-ignore
      expect((refused.body as { code: string }).code).toBe('EXPORT_NOT_RECORDED'); // prettier-ignore
      expect(refused.text).not.toContain('quien_debe');
    } finally {
      await owner().$executeRawUnsafe('DROP TRIGGER test_refuse_export ON access_audit'); // prettier-ignore
      await owner().$executeRawUnsafe('DROP FUNCTION test_refuse_export()');
    }
    expect(await trail()).toHaveLength(2);
  });

  it('BI-348 Cuentas filtra por paciente, por pagador y «con saldo» con la regla de los saldos; los conteos también', async () => {
    const insurer = await prisma.payer.create({ data: { code: 'ANDES', name: 'Seguros Andes', kind: 'PRIVATE_INSURANCE' } }); // prettier-ignore
    const insured = await chargedAccount({ payer: insurer.id });
    const open = await chargedAccount({});
    await collectOne(); // paid in full: settled? no, still open, owes nothing
    const other = (await createPatient(prisma)).id;
    const someoneElse = await chargedAccount({ patient: other });

    const list = async (query: string) =>
      (await http(caja.token).get(`/billing/sites/${siteId}/cash-desk/accounts?${query}`).expect(200)).body as { items: { rowId: string }[]; total: number; counts: Record<string, number> }; // prettier-ignore

    // Control: without the filters, the paid account is listed too.
    expect((await list('')).total).toBe(4);
    const owed = await list('owed=true');
    expect(owed.items.map((row) => row.rowId).sort()).toEqual([insured, open, someoneElse].sort()); // prettier-ignore
    expect(owed.counts.OPEN).toBe(3);

    expect((await list(`payerId=${insurer.id}`)).items.map((row) => row.rowId)).toEqual([insured]); // prettier-ignore
    const mine = await list(`patientId=${other}`);
    expect(mine.items.map((row) => row.rowId)).toEqual([someoneElse]);
    expect((await list(`patientId=${patientId}&owed=true`)).items.map((row) => row.rowId).sort()).toEqual([insured, open].sort()); // prettier-ignore
    // What a patient's balance links to: only the self-pay accounts it sums.
    expect((await list(`patientId=${patientId}&owed=true&payerKind=SELF_PAY`)).items.map((row) => row.rowId)).toEqual([open]); // prettier-ignore
  });

  it('BI-344 BI-348 PA-055 la cuenta de una ficha absorbida suma en la fila de la superviviente, y Cuentas la trae por la superviviente', async () => {
    const absorbed = (await createPatient(prisma)).id;
    const kept = await chargedAccount({});
    const merged = await chargedAccount({ patient: absorbed });
    // Control: before the merge, two people, two rows.
    expect((await receivables(`?siteId=${siteId}`)).rows).toHaveLength(2);

    await prisma.patient.update({ where: { id: absorbed }, data: { mergedIntoId: patientId, mergedAt: new Date() } }); // prettier-ignore

    const rows = (await receivables(`?siteId=${siteId}`)).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ accountCount: 2, debtor: { kind: 'PATIENT', id: patientId } }); // prettier-ignore
    const list = (await http(caja.token).get(`/billing/sites/${siteId}/cash-desk/accounts?patientId=${patientId}&owed=true`).expect(200)).body as { items: { rowId: string }[] }; // prettier-ignore
    expect(list.items.map((row) => row.rowId).sort()).toEqual([kept, merged].sort()); // prettier-ignore
  });

  it('BI-339 una sede fuera del alcance no da recaudación, igual que sin movimiento; la suya, sí (control)', async () => {
    const today = clinicalDateOf(new Date());
    await collectOne(otraCaja, otherSiteId);
    const sur = await signIn('supervisora@clinica.ec', 'Luz');
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'ADMIN' } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: sur.userId, roleId: role.id, siteId } }); // prettier-ignore
    registry.invalidate();
    const again = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email: 'supervisora@clinica.ec', password: PASSWORD }).expect(200); // prettier-ignore
    const who = { token: (again.body as { accessToken: string }).accessToken, userId: sur.userId }; // prettier-ignore

    const elsewhere = await collections(`from=${today}&to=${today}&siteId=${otherSiteId}`, who); // prettier-ignore
    expect(elsewhere.days).toEqual([]);
    expect(elsewhere.cashiers).toEqual([]);
    // Without a site, hers only: Sede Sur's payment is not there either.
    expect((await collections(`from=${today}&to=${today}`, who)).days).toEqual([]); // prettier-ignore
    // Control: the supervisor with every site sees it.
    expect((await collections(`from=${today}&to=${today}&siteId=${otherSiteId}`)).days).toHaveLength(1); // prettier-ignore
  });
});

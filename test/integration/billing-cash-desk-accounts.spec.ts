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
import {
  addDays,
  clinicalDateOf,
  startOfClinicalDay,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CAJA: LA LISTA DE CUENTAS, CONTRA POSTGRESQL Y POR HTTP (B25, D-360 §1).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * «Por cobrar», «Abiertas», «Liquidadas» y «Anuladas» son UNA lista que filtra,
 * cuenta y pagina el servidor. Cada filtro con su control positivo: la fila que
 * entra y la que no, por el mismo camino.
 *
 * Ninguna fecha escrita a mano: todo instante sale del reloj de la corrida y
 * del día de Ecuador que calcula `clinic-time`.
 */

const PASSWORD = 'el caballo come alfalfa';
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

interface Row {
  rowId: string;
  status: 'AWAITING' | 'OPEN' | 'SETTLED' | 'CANCELLED';
  reachedAt: string;
  ageDays: number | null;
  patient: { id: string; mrn: string; familyName: string };
  encounter: {
    id: string;
    clinicallyAttended: boolean;
    unchargedExams: number;
  } | null;
  account: {
    id: string;
    status: string;
    payer: { id: string; name: string; kind: string };
    invoiceableTotal: string;
    invoicedBalance: string;
  } | null;
}
interface Page {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<Row['status'], number>;
}

describe('caja: la lista de cuentas (B25)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let token: string;
  let cashierId: string;
  let siteId: string;
  let otherSiteId: string;
  let practitionerId: string;
  let authorId: string;
  let payerId: string;
  let priceListId: string;
  let serviceId: string;
  let now: Date;
  let today: ReturnType<typeof clinicalDateOf>;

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

    await seedSpecialties(prisma);
    await seedBilling(prisma);
    await syncAuthorisation(prisma);
    registry.invalidate();

    siteId = (await createSite(prisma)).id;
    otherSiteId = (await createSite(prisma, 'Sede Sur')).id;
    practitionerId = (await createPractitioner(prisma)).id;
    authorId = (await createUser(prisma)).id;
    const payer = await prisma.payer.findUniqueOrThrow({
      where: { code: 'PARTICULAR' },
      select: { id: true, priceLists: { select: { id: true } } },
    });
    payerId = payer.id;
    priceListId = payer.priceLists[0]!.id;
    serviceId = (await prisma.service.findUniqueOrThrow({ where: { code: 'CONS-MG-PV' } })).id; // prettier-ignore

    const signedIn = await signIn('caja@clinica.ec', siteId);
    token = signedIn.token;
    cashierId = signedIn.userId;

    now = new Date();
    today = clinicalDateOf(now);
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    email: string,
    grantedSiteId: string | null,
  ): Promise<{ token: string; userId: string }> {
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'CAJA' } }); // prettier-ignore
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grantedSiteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
    };
  }

  async function patient(
    names: { familyName: string; givenName: string },
    cedula: string | null,
  ) {
    const created = await createPatient(prisma);
    await prisma.patient.update({ where: { id: created.id }, data: names });
    if (cedula) {
      await prisma.patientIdentifier.create({
        data: { patientId: created.id, type: 'CEDULA', value: cedula },
      });
    }
    return created;
  }

  /** A visit that ended `endedAt`; how it ends is `encounter`'s business. */
  async function visit(options: {
    patientId: string;
    endedAt: Date;
    status?: 'DISCHARGED' | 'DISCONTINUED';
    site?: string;
  }): Promise<string> {
    const encounter = await prisma.encounter.create({
      data: {
        siteId: options.site ?? siteId,
        practitionerId,
        patientId: options.patientId,
        startedAt: new Date(options.endedAt.getTime() - 30 * MINUTE_MS),
        careModality: 'MORBIDITY',
        visitSequence: 'FIRST_TIME',
      },
    });
    const status = options.status ?? 'DISCHARGED';
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: {
        status,
        endedAt: options.endedAt,
        ...(status === 'DISCHARGED'
          ? { dischargeCondition: 'ALIVE' }
          : {
              discontinuedReason: 'Se fue antes de ser atendido',
              discontinuedOrigin: 'PATIENT',
              discontinuedById: authorId,
              discontinuedAt: options.endedAt,
            }),
      },
    });
    return encounter.id;
  }

  async function account(options: {
    patientId: string;
    status: 'OPEN' | 'SETTLED' | 'CANCELLED';
    openedAt: Date;
    encounterId?: string;
    site?: string;
    payer?: { id: string; priceListId: string };
  }): Promise<string> {
    const row = await prisma.patientAccount.create({
      data: {
        siteId: options.site ?? siteId,
        patientId: options.patientId,
        encounterId: options.encounterId ?? null,
        payerId: options.payer?.id ?? payerId,
        priceListId: options.payer?.priceListId ?? priceListId,
        status: options.status,
        openedAt: options.openedAt,
        closedAt: options.status === 'OPEN' ? null : options.openedAt,
        ...(options.status === 'SETTLED'
          ? { noChargeReason: 'Cortesía de la clínica' }
          : {}),
      },
    });
    return row.id;
  }

  async function charge(accountId: string): Promise<void> {
    await new PrismaBillingAccountRepository(
      prisma as unknown as PrismaService,
    ).addCharge({
      accountId,
      serviceId,
      encounterId: null,
      serviceDate: today,
      quantity: Quantity.ONE,
      createdById: cashierId,
      origin: 'MANUAL',
      encounterProcedureId: null,
      serviceOrderItemId: null,
      status: 'BILLABLE',
    });
  }

  function list(query = '', bearer = token, site = siteId) {
    return request(app.getHttpServer())
      .get(`/api/v1/billing/sites/${site}/cash-desk/accounts${query}`)
      .set('Authorization', `Bearer ${bearer}`);
  }

  async function page(query = ''): Promise<Page> {
    return (await list(query).expect(200)).body as Page;
  }

  it('BI-314 BI-315 una fila por estado: la atención sin cuenta es por cobrar, la que tiene cuenta abierta sale una vez, como la cuenta', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, '1710034065'); // prettier-ignore
    const awaiting = await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - HOUR_MS) }); // prettier-ignore
    const withOpen = await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - 2 * HOUR_MS) }); // prettier-ignore
    const open = await account({ patientId: maria.id, status: 'OPEN', openedAt: new Date(now.getTime() - 90 * MINUTE_MS), encounterId: withOpen }); // prettier-ignore
    await charge(open);
    const settled = await account({ patientId: maria.id, status: 'SETTLED', openedAt: new Date(now.getTime() - 3 * HOUR_MS) }); // prettier-ignore
    const cancelled = await account({ patientId: maria.id, status: 'CANCELLED', openedAt: new Date(now.getTime() - 4 * HOUR_MS) }); // prettier-ignore
    // Another site's account and visit: never here (BI-135).
    await account({ patientId: maria.id, status: 'OPEN', openedAt: now, site: otherSiteId }); // prettier-ignore
    await visit({ patientId: maria.id, endedAt: now, site: otherSiteId });

    const body = await page();

    expect(body.items.map((row) => [row.status, row.rowId])).toEqual([
      ['AWAITING', awaiting],
      ['OPEN', open],
      ['SETTLED', settled],
      ['CANCELLED', cancelled],
    ]);
    expect(body.total).toBe(4);
    expect(body.counts).toEqual({ AWAITING: 1, OPEN: 1, SETTLED: 1, CANCELLED: 1 }); // prettier-ignore
    const [first, second] = body.items;
    expect(first!.account).toBeNull();
    expect(first!.encounter).toMatchObject({ id: awaiting, clinicallyAttended: true, unchargedExams: 0 }); // prettier-ignore
    expect(first!.patient).toMatchObject({
      id: maria.id,
      familyName: 'Guamán',
    });
    expect(second!.encounter?.id).toBe(withOpen);
    expect(second!.account).toMatchObject({
      id: open,
      status: 'OPEN',
      payer: { id: payerId },
      invoicedBalance: '0.00',
    });
    // BI-315. The consultation it would invoice now, priced and not zero.
    expect(Number(second!.account!.invoiceableTotal)).toBeGreaterThan(0);
    expect(body.items[2]!.account!.invoiceableTotal).toBe('0.00');
  });

  it('BI-194 BI-314 BI-318 la atención liquidada que vuelve a deber sale dos veces: por cobrar, y su cuenta liquidada; y los conteos lo suman', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const encounterId = await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - 2 * HOUR_MS) }); // prettier-ignore
    const settled = await account({ patientId: maria.id, status: 'SETTLED', openedAt: new Date(now.getTime() - HOUR_MS), encounterId }); // prettier-ignore
    // Control: settled and nothing after it, the visit is not owed.
    expect((await page()).items.map((row) => row.rowId)).toEqual([settled]);

    // The doctor issues an exam after caja settled (D-130.4).
    const system = await prisma.catalogSystem.upsert({ where: { code: 'EXAMENES' }, create: { code: 'EXAMENES', name: 'Exámenes' }, update: {} }); // prettier-ignore
    const concept = await prisma.catalogConcept.create({ data: { systemId: system.id, code: `LAB-BH-${randomUUID().slice(0, 8)}`, display: 'LAB-BH', validFrom: startOfClinicalDay(addDays(today, -30)) } }); // prettier-ignore
    const order = await prisma.serviceOrder.create({
      data: { encounterId, siteId, orderedById: practitionerId, category: 'LABORATORY', requestedAt: new Date(), items: { create: { conceptId: concept.id, testCode: 'LAB-BH', testDisplay: 'LAB-BH' } } }, // prettier-ignore
    });
    await prisma.serviceOrder.update({ where: { id: order.id }, data: { status: 'ISSUED' } }); // prettier-ignore

    const body = await page();
    // The settled account opened later than the visit ended: it comes first.
    expect(body.items.map((row) => [row.status, row.rowId])).toEqual([
      ['SETTLED', settled],
      ['AWAITING', encounterId],
    ]);
    expect(body.items[1]!.encounter?.unchargedExams).toBe(1);
    expect(body.counts).toMatchObject({ AWAITING: 1, SETTLED: 1 });
    expect(body.total).toBe(2);
  });

  it('BI-182 BI-314 la interrumpida sin acto sale por cobrar diciendo que no hubo acto; la atendida, que sí (control)', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const left = await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - HOUR_MS), status: 'DISCONTINUED' }); // prettier-ignore
    const attended = await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - 2 * HOUR_MS) }); // prettier-ignore

    const rows = (await page('?status=AWAITING')).items;

    expect(
      rows.map((row) => [row.rowId, row.encounter?.clinicallyAttended]),
    ).toEqual([
      // prettier-ignore
      [left, false],
      [attended, true],
    ]);
  });

  it('BI-316 dos páginas seguidas no repiten ni saltan filas, con instantes iguales desempatados por el id', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const same = new Date(now.getTime() - HOUR_MS);
    const ids = [
      await account({ patientId: maria.id, status: 'OPEN', openedAt: same }),
      await account({ patientId: maria.id, status: 'OPEN', openedAt: same }),
      await account({ patientId: maria.id, status: 'SETTLED', openedAt: same }),
      await visit({ patientId: maria.id, endedAt: same }),
      await account({ patientId: maria.id, status: 'OPEN', openedAt: new Date(same.getTime() - MINUTE_MS) }), // prettier-ignore
    ];

    const first = await page('?pageSize=2&page=1');
    const second = await page('?pageSize=2&page=2');
    const third = await page('?pageSize=2&page=3');

    const seen = [...first.items, ...second.items, ...third.items].map((row) => row.rowId); // prettier-ignore
    expect(new Set(seen).size).toBe(5);
    expect([...seen].sort()).toEqual([...ids].sort());
    expect(first.total).toBe(5);
    expect(third.items).toHaveLength(1);
    // The oldest one, last.
    expect(seen[4]).toBe(ids[4]);
    // The ties come by id, highest first.
    const tied = seen.slice(0, 4);
    expect(tied).toEqual([...tied].sort().reverse());
  });

  it('BI-317 BI-318 el estado filtra y los conteos siguen contando todos los estados con la búsqueda aplicada', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, '1710034065'); // prettier-ignore
    const juan = await patient({ familyName: 'Pérez', givenName: 'Juan' }, '0912345675'); // prettier-ignore
    const mariaOpen = await account({ patientId: maria.id, status: 'OPEN', openedAt: now }); // prettier-ignore
    await account({ patientId: maria.id, status: 'SETTLED', openedAt: now });
    await account({ patientId: juan.id, status: 'OPEN', openedAt: now });
    await visit({ patientId: juan.id, endedAt: new Date(now.getTime() - HOUR_MS) }); // prettier-ignore

    const open = await page('?status=OPEN&search=guaman');

    expect(open.items.map((row) => row.rowId)).toEqual([mariaOpen]);
    expect(open.total).toBe(1);
    expect(open.counts).toEqual({ AWAITING: 0, OPEN: 1, SETTLED: 1, CANCELLED: 0 }); // prettier-ignore
    // Control: without the search, Juan's rows are there.
    expect((await page()).counts).toEqual({ AWAITING: 1, OPEN: 2, SETTLED: 1, CANCELLED: 0 }); // prettier-ignore
  });

  it('BI-317 busca por cada palabra del nombre en cualquier orden y sin tildes, por el comienzo de la cédula y por la HC', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, '1710034065'); // prettier-ignore
    const juan = await patient({ familyName: 'Pérez', givenName: 'Juan' }, '0912345675'); // prettier-ignore
    const ofMaria = await account({ patientId: maria.id, status: 'OPEN', openedAt: now }); // prettier-ignore
    const ofJuan = await account({ patientId: juan.id, status: 'OPEN', openedAt: now }); // prettier-ignore
    const ids = async (search: string) =>
      (await page(`?search=${encodeURIComponent(search)}`)).items.map((row) => row.rowId); // prettier-ignore

    expect(await ids('maria guaman')).toEqual([ofMaria]);
    expect(await ids('Pérez Juan')).toEqual([ofJuan]);
    expect(await ids('171003')).toEqual([ofMaria]);
    expect(await ids('0912')).toEqual([ofJuan]);
    expect(await ids(juan.mrn.toLowerCase())).toEqual([ofJuan]);
    expect(await ids('maria perez')).toEqual([]);
  });

  it('BI-317 PA-055 la cuenta de una ficha absorbida se encuentra por el nombre de la superviviente, y sale con su identidad', async () => {
    const survivor = await patient({ familyName: 'Guamán', givenName: 'María' }, '1710034065'); // prettier-ignore
    const duplicate = await patient({ familyName: 'Guaman', givenName: 'Maria Jose' }, null); // prettier-ignore
    const ofDuplicate = await account({ patientId: duplicate.id, status: 'OPEN', openedAt: now }); // prettier-ignore
    await prisma.$executeRaw`
      UPDATE patient SET merged_into_id = ${survivor.id}::uuid, merged_at = ${now}
       WHERE id = ${duplicate.id}::uuid`;

    const rows = (await page('?search=1710034')).items;

    expect(rows.map((row) => row.rowId)).toEqual([ofDuplicate]);
    expect(rows[0]!.patient.id).toBe(survivor.id);
  });

  it('BI-317 BI-002 las fechas son días de Ecuador: lo de ayer a las 21:30 es de ayer aunque en UTC sea hoy', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const yesterday = addDays(today, -1);
    const lateYesterday = new Date(startOfClinicalDay(yesterday).getTime() + 21.5 * HOUR_MS); // prettier-ignore
    const late = await account({ patientId: maria.id, status: 'SETTLED', openedAt: lateYesterday }); // prettier-ignore
    const todays = await account({ patientId: maria.id, status: 'SETTLED', openedAt: startOfClinicalDay(today) }); // prettier-ignore

    expect((await page(`?from=${yesterday}&to=${yesterday}`)).items.map((row) => row.rowId)).toEqual([late]); // prettier-ignore
    expect((await page(`?from=${today}&to=${today}`)).items.map((row) => row.rowId)).toEqual([todays]); // prettier-ignore
  });

  it('BI-318 BI-335 el número de cada pestaña es el de las filas que sirve al pulsarla, sin fechas y con «Desde» puesto a mano', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    // Each state today and 40 days ago: across a month boundary, as the
    // cashier's case (the settled ones of last month).
    const longAgo = new Date(startOfClinicalDay(addDays(today, -40)).getTime() + 10 * HOUR_MS); // prettier-ignore
    // Today in Ecuador even just after midnight: an hour ago may be yesterday.
    const recent = new Date(Math.max(startOfClinicalDay(today).getTime(), now.getTime() - HOUR_MS)); // prettier-ignore
    for (const at of [recent, longAgo]) {
      await visit({ patientId: maria.id, endedAt: at });
      await account({ patientId: maria.id, status: 'OPEN', openedAt: at });
      await account({ patientId: maria.id, status: 'SETTLED', openedAt: at });
      await account({ patientId: maria.id, status: 'SETTLED', openedAt: at });
      await account({ patientId: maria.id, status: 'CANCELLED', openedAt: at }); // prettier-ignore
    }
    const states = ['AWAITING', 'OPEN', 'SETTLED', 'CANCELLED'] as const;

    async function pillsMatchRows(dates: string): Promise<Page['counts']> {
      const all = await page(`?pageSize=100${dates}`);
      // «Todas»: its number is the sum and the rows it serves.
      expect(all.total).toBe(states.reduce((sum, s) => sum + all.counts[s], 0)); // prettier-ignore
      expect(all.items).toHaveLength(all.total);
      for (const state of states) {
        const pill = await page(`?status=${state}&pageSize=100${dates}`);
        expect(pill.total).toBe(all.counts[state]);
        expect(pill.items).toHaveLength(all.counts[state]);
        expect(pill.counts).toEqual(all.counts);
      }
      return all.counts;
    }

    // Without dates, every pill counts both months.
    expect(await pillsMatchRows('')).toEqual({ AWAITING: 2, OPEN: 2, SETTLED: 4, CANCELLED: 2 }); // prettier-ignore
    // «Desde» typed by hand: the old ones leave the numbers and the rows alike.
    expect(await pillsMatchRows(`&from=${today}`)).toEqual({ AWAITING: 1, OPEN: 1, SETTLED: 2, CANCELLED: 1 }); // prettier-ignore
  });

  it('BI-319 las anteriores a los siete días que nunca se cobran no están; las demás anteriores sí, sin tope de ventana', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const longAgo = new Date(startOfClinicalDay(addDays(today, -20)).getTime() + 10 * HOUR_MS); // prettier-ignore
    const neverCharged = await visit({ patientId: maria.id, endedAt: longAgo, status: 'DISCONTINUED' }); // prettier-ignore
    const stillOwed = await visit({ patientId: maria.id, endedAt: longAgo });
    // Inside the window, the interrupted one is still caja's to decide (BI-190).
    const recentLeft = await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - HOUR_MS), status: 'DISCONTINUED' }); // prettier-ignore

    const rows = (await page('?status=AWAITING')).items.map((row) => row.rowId);

    expect(rows).toEqual([recentLeft, stillOwed]);
    expect(rows).not.toContain(neverCharged);
  });

  it('BI-326 el tipo de pagador filtra las cuentas, deja fuera las por cobrar (aún sin pagador) y cuenta con el filtro', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const insurer = await prisma.payer.create({ data: { code: `ASEG-${randomUUID().slice(0, 8)}`, name: 'Seguros Andinos', kind: 'PRIVATE_INSURANCE', ruc: '1790012345001' } }); // prettier-ignore
    const insurerList = await prisma.priceList.create({ data: { payerId: insurer.id, name: 'Seguros Andinos' } }); // prettier-ignore
    const ofInsurer = await account({ patientId: maria.id, status: 'OPEN', openedAt: now, payer: { id: insurer.id, priceListId: insurerList.id } }); // prettier-ignore
    const selfPay = await account({ patientId: maria.id, status: 'OPEN', openedAt: new Date(now.getTime() - HOUR_MS) }); // prettier-ignore
    await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - 2 * HOUR_MS) }); // prettier-ignore

    const insured = await page('?payerKind=PRIVATE_INSURANCE');
    expect(insured.items.map((row) => row.rowId)).toEqual([ofInsurer]);
    expect(insured.items[0]!.account!.payer).toMatchObject({ id: insurer.id, kind: 'PRIVATE_INSURANCE' }); // prettier-ignore
    expect(insured.counts).toEqual({ AWAITING: 0, OPEN: 1, SETTLED: 0, CANCELLED: 0 }); // prettier-ignore
    // Control: the self-pay account enters with its kind, the visit with no payer does not.
    expect((await page('?payerKind=SELF_PAY')).items.map((row) => row.rowId)).toEqual([selfPay]); // prettier-ignore
    // And without the filter, all three.
    expect((await page()).counts).toEqual({ AWAITING: 1, OPEN: 2, SETTLED: 0, CANCELLED: 0 }); // prettier-ignore
    await list('?payerKind=TIO_RICO').expect(422);
  });

  it('BI-327 la antigüedad son días de Ecuador desde que llegó a caja, sólo en lo pendiente', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const fiveDaysAgo = new Date(startOfClinicalDay(addDays(today, -5)).getTime() + 10 * HOUR_MS); // prettier-ignore
    const open = await account({ patientId: maria.id, status: 'OPEN', openedAt: fiveDaysAgo }); // prettier-ignore
    const settled = await account({ patientId: maria.id, status: 'SETTLED', openedAt: fiveDaysAgo }); // prettier-ignore
    const awaiting = await visit({ patientId: maria.id, endedAt: startOfClinicalDay(today) }); // prettier-ignore

    const byId = new Map(
      (await page()).items.map((row) => [row.rowId, row.ageDays]),
    );

    expect(byId.get(open)).toBe(5);
    expect(byId.get(awaiting)).toBe(0);
    expect(byId.get(settled)).toBeNull();
  });

  it('BI-133 BI-314 listar no deja ninguna fila en la bitácora; abrir una cuenta sí (control)', async () => {
    const maria = await patient({ familyName: 'Guamán', givenName: 'María' }, null); // prettier-ignore
    const open = await account({ patientId: maria.id, status: 'OPEN', openedAt: now }); // prettier-ignore
    await visit({ patientId: maria.id, endedAt: new Date(now.getTime() - HOUR_MS) }); // prettier-ignore

    const before = await prisma.accessAudit.count();
    await page();
    expect(await prisma.accessAudit.count()).toBe(before);

    await request(app.getHttpServer())
      .get(`/api/v1/billing/sites/${siteId}/accounts/${open}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(await prisma.accessAudit.count()).toBeGreaterThan(before);
  });

  it('BI-314 cerrado por defecto: la caja de otra sede no lista esta (403), y la suya sí (control)', async () => {
    const theirs = await signIn('caja.sur@clinica.ec', otherSiteId);

    await list('', theirs.token, siteId).expect(403);
    await list('', theirs.token, otherSiteId).expect(200);
    // And without a session, nothing.
    await request(app.getHttpServer())
      .get(`/api/v1/billing/sites/${siteId}/cash-desk/accounts`)
      .expect(401);
  });
});

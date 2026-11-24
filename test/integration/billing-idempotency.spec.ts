import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { seedBilling } from '../../prisma/seed-billing.mts';
import { seedSpecialties } from '../../prisma/seed-specialties.mts';
import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { Quantity } from '../../src/modules/billing/domain/money';
import { PrismaBillingAccountRepository } from '../../src/modules/billing/infrastructure/prisma-billing-account.repository';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { authoriseVoucher } from './setup/sri-fixtures';

/**
 * B31 (BI-361 a BI-366): emitir, cobrar y cerrar caja aguantan un reintento,
 * por HTTP contra PostgreSQL 18 y un Redis 8 de verdad —el de la prueba, no el
 * compartido—, con sesiones de verdad de caja. Lo que se cuenta son las filas
 * de la base: un reintento que «responde bien» pero deja dos cobros es el
 * fallo que se busca.
 */
const PASSWORD = 'el caballo come alfalfa';

interface InvoiceBody {
  id: string;
  balance: string;
  totals: { total: string };
}
interface PaymentBody {
  id: string;
  amount: string;
}
interface Problem {
  code: string;
}

describe('B31 reintentos seguros con Idempotency-Key', () => {
  const db = useDatabase();
  let redis: StartedTestContainer;
  const previousRedisUrl = process.env.REDIS_URL;
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let patientId: string;
  let payerId: string;
  let priceListId: string;
  let serviceId: string;
  let emissionPointId: string;
  let cashId: string;
  let caja: { token: string; userId: string };
  let otraCaja: { token: string; userId: string };
  let keys = 0;
  const newKey = () => `prueba-${Date.now()}-${(keys += 1)}`;

  beforeAll(async () => {
    redis = await new GenericContainer('redis:8-alpine')
      .withExposedPorts(6379)
      .start();
    process.env.REDIS_URL = `redis://${redis.getHost()}:${redis.getMappedPort(6379)}`;
  });

  afterAll(async () => {
    await closeApp(app);
    await redis?.stop();
    if (previousRedisUrl === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = previousRedisUrl;
  });

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      // Imported here: `ConfigModule.forRoot()` reads REDIS_URL when
      // `app.module.ts` is evaluated, and it is the container's only now.
      const { AppModule } = await import('../../src/app.module.js');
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

    caja = await signIn('caja@clinica.ec', 'Rosa');
    otraCaja = await signIn('caja2@clinica.ec', 'Ana');

    siteId = (await createSite(prisma)).id;
    patientId = (await createPatient(prisma)).id;
    payerId = (await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } })).id; // prettier-ignore
    priceListId = (await prisma.priceList.findFirstOrThrow({ where: { payerId } })).id; // prettier-ignore
    serviceId = (await prisma.service.findUniqueOrThrow({ where: { code: 'CONS-MG-PV' } })).id; // prettier-ignore
    emissionPointId = (
      await prisma.emissionPoint.create({
        data: { siteId, code: '001', description: 'Caja principal' },
      })
    ).id;
    cashId = (
      await prisma.paymentMethod.create({
        data: { name: 'Efectivo del cajón', sriCode: '01', displayOrder: 1 },
      })
    ).id;
  });

  async function signIn(
    email: string,
    firstName: string,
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'CAJA' } }); // prettier-ignore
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

  async function anAccount(): Promise<string> {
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
      createdById: caja.userId,
      origin: 'MANUAL',
      encounterProcedureId: null,
      serviceOrderItemId: null,
      status: 'BILLABLE',
    });
    return account.id;
  }

  function post(
    path: string,
    body: object,
    key?: string,
    token = caja.token,
  ): request.Test {
    const sent = request(app.getHttpServer())
      .post(`/api/v1/billing/sites/${siteId}${path}`)
      .set('Authorization', `Bearer ${token}`);
    return (key ? sent.set('Idempotency-Key', key) : sent).send(body);
  }

  const invoiceBody = (accountId: string, payment?: object) => ({
    accountId,
    emissionPointId,
    paymentMethod: '01',
    receiver: {
      identificationType: '05',
      identification: '1710034065',
      name: 'Guamán Andrade, María José',
    },
    ...(payment ? { payment } : {}),
  });

  async function owedInvoice(): Promise<InvoiceBody> {
    const issued = await post('/invoices', invoiceBody(await anAccount())).expect(201); // prettier-ignore
    return issued.body as InvoiceBody;
  }

  it('BI-361 dos cobros con la misma clave dejan un pago y la segunda respuesta es la misma; control: otra clave, otro pago', async () => {
    const invoice = await owedInvoice();
    const body = { paymentMethodId: cashId, amount: '1.00' };
    const key = newKey();

    const first = await post(`/invoices/${invoice.id}/payments`, body, key).expect(201); // prettier-ignore
    const again = await post(`/invoices/${invoice.id}/payments`, body, key).expect(201); // prettier-ignore
    expect((again.body as PaymentBody).id).toBe((first.body as PaymentBody).id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(first.headers['idempotent-replayed']).toBeUndefined();
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1); // prettier-ignore

    // Control positivo: la misma petición con otra clave es otro cobro.
    await post(`/invoices/${invoice.id}/payments`, body, newKey()).expect(201);
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(2); // prettier-ignore
  });

  it('BI-363 cinco cobros a la vez con la misma clave: uno cobra, los demás repiten su respuesta o esperan con 409', async () => {
    const invoice = await owedInvoice();
    const body = { paymentMethodId: cashId, amount: '1.00' };
    const key = newKey();

    const answers = await Promise.all(
      Array.from({ length: 5 }, () =>
        post(`/invoices/${invoice.id}/payments`, body, key).then((r) => r),
      ),
    );

    const payments = await prisma.payment.findMany({ where: { invoiceId: invoice.id } }); // prettier-ignore
    expect(payments).toHaveLength(1);
    for (const answer of answers) {
      if (answer.status === 201) {
        expect((answer.body as PaymentBody).id).toBe(payments[0]!.id);
      } else {
        expect(answer.status).toBe(409);
        expect((answer.body as Problem).code).toBe(
          'IDEMPOTENCY_KEY_IN_PROGRESS',
        );
      }
    }
    expect(answers.filter((a) => a.status === 201).length).toBeGreaterThanOrEqual(1); // prettier-ignore
  });

  it('BI-362 la clave con otro importe se rechaza con 422 y no cobra nada', async () => {
    const invoice = await owedInvoice();
    const key = newKey();
    await post(`/invoices/${invoice.id}/payments`, { paymentMethodId: cashId, amount: '1.00' }, key).expect(201); // prettier-ignore

    const changed = await post(`/invoices/${invoice.id}/payments`, { paymentMethodId: cashId, amount: '2.00' }, key).expect(422); // prettier-ignore
    expect((changed.body as Problem).code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1); // prettier-ignore
  });

  it('BI-364 la misma clave de otra cajera cobra lo suyo y no recibe el cobro ajeno', async () => {
    const invoice = await owedInvoice();
    const key = newKey();
    const body = { paymentMethodId: cashId, amount: '1.00' };
    const mine = await post(`/invoices/${invoice.id}/payments`, body, key).expect(201); // prettier-ignore
    const theirs = await post(`/invoices/${invoice.id}/payments`, body, key, otraCaja.token).expect(201); // prettier-ignore

    expect((theirs.body as PaymentBody).id).not.toBe((mine.body as PaymentBody).id); // prettier-ignore
    expect(theirs.headers['idempotent-replayed']).toBeUndefined();
    const payments = await prisma.payment.findMany({ where: { invoiceId: invoice.id }, orderBy: { receivedAt: 'asc' } }); // prettier-ignore
    expect(payments.map((p) => p.receivedById)).toEqual([caja.userId, otraCaja.userId]); // prettier-ignore
  });

  it('BI-365 un cobro rechazado no recuerda su clave: el reintento corregido con ella cobra', async () => {
    const invoice = await owedInvoice();
    const key = newKey();
    const tooMuch = (Number(invoice.balance) + 1).toFixed(2);
    const refused = await post(`/invoices/${invoice.id}/payments`, { paymentMethodId: cashId, amount: tooMuch }, key); // prettier-ignore
    expect(refused.status).toBe(422);
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(0); // prettier-ignore

    await post(`/invoices/${invoice.id}/payments`, { paymentMethodId: cashId, amount: '1.00' }, key).expect(201); // prettier-ignore
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(1); // prettier-ignore
  });

  it('BI-361 emitir dos veces con la misma clave devuelve la misma factura; control: sin clave, la segunda no tiene qué facturar', async () => {
    const accountId = await anAccount();
    const key = newKey();
    const body = invoiceBody(accountId, { paymentMethodId: cashId });

    const first = await post('/invoices', body, key).expect(201);
    const again = await post('/invoices', body, key).expect(201);
    expect((again.body as InvoiceBody).id).toBe((first.body as InvoiceBody).id);
    expect((again.body as InvoiceBody).balance).toBe('0.00');
    expect(await prisma.invoice.count({ where: { accountId } })).toBe(1);
    expect(await prisma.payment.count({ where: { invoiceId: (first.body as InvoiceBody).id } })).toBe(1); // prettier-ignore

    // Control: lo que la cajera recibía antes al repetir sin clave.
    const without = await post('/invoices', body);
    expect(without.status).toBe(422);
    expect((without.body as Problem).code).toBe('INVOICE_HAS_NO_ITEMS');
  });

  it('BI-361 cerrar caja dos veces con la misma clave devuelve el mismo cierre; control: sin clave, «ya cerrada»', async () => {
    const invoice = await owedInvoice();
    await post(`/invoices/${invoice.id}/payments`, { paymentMethodId: cashId, amount: '1.00' }).expect(201); // prettier-ignore
    const key = newKey();
    const body = { declaredCash: '1.00', previousSessionId: null };

    const first = await post('/cash-sessions/close', body, key).expect(201);
    const again = await post('/cash-sessions/close', body, key).expect(201);
    expect(again.body).toEqual(first.body);
    expect(await prisma.cashSession.count({ where: { siteId } })).toBe(1);

    const without = await post('/cash-sessions/close', body).expect(409);
    expect((without.body as Problem).code).toBe('CASH_SESSION_ALREADY_CLOSED');
  });

  it('BI-366 sin la cabecera cada cobro es un cobro, como antes; una clave inválida se rechaza con 422 sin cobrar', async () => {
    const invoice = await owedInvoice();
    const body = { paymentMethodId: cashId, amount: '1.00' };
    await post(`/invoices/${invoice.id}/payments`, body).expect(201);
    await post(`/invoices/${invoice.id}/payments`, body).expect(201);
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(2); // prettier-ignore

    const invalid = await post(`/invoices/${invoice.id}/payments`, body, 'x'.repeat(256)).expect(422); // prettier-ignore
    expect((invalid.body as Problem).code).toBe('IDEMPOTENCY_KEY_INVALID');
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(2); // prettier-ignore
  });

  it('BI-361 corregir dos veces con la misma clave emite una nota y responde la misma; control: sin clave, la segunda se rechaza', async () => {
    const invoice = await owedInvoice();
    await authoriseVoucher(prisma, invoice.id);
    const key = newKey();
    const body = { reasonCode: 'RECEIVER_DATA' };

    const first = await post(`/invoices/${invoice.id}/credit-notes`, body, key).expect(201); // prettier-ignore
    const again = await post(`/invoices/${invoice.id}/credit-notes`, body, key).expect(201); // prettier-ignore
    type Issued = {
      creditNote: { id: string };
      rebilledAccountId: string | null;
    };
    expect((again.body as Issued).creditNote.id).toBe((first.body as Issued).creditNote.id); // prettier-ignore
    expect((again.body as Issued).rebilledAccountId).toBe((first.body as Issued).rebilledAccountId); // prettier-ignore
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(await prisma.creditNote.count({ where: { invoiceId: invoice.id } })).toBe(1); // prettier-ignore

    const without = await post(`/invoices/${invoice.id}/credit-notes`, body);
    expect(without.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.creditNote.count({ where: { invoiceId: invoice.id } })).toBe(1); // prettier-ignore
  });

  it('BI-361 enviar a caja dos veces con la misma clave responde lo que propuso la primera; control: sin clave, nada nuevo', async () => {
    const practitionerId = (await createPractitioner(prisma)).id;
    const started = new Date(Date.now() - 60 * 60 * 1000);
    const encounter = await prisma.encounter.create({
      data: { siteId, practitionerId, patientId, startedAt: started, careModality: 'MORBIDITY', visitSequence: 'FIRST_TIME' }, // prettier-ignore
    });
    // A procedure tied to a billable service: something to propose (BI-151).
    const system = await prisma.catalogSystem.create({ data: { code: `PR${Date.now()}`, name: 'Procedimientos' } }); // prettier-ignore
    const concept = await prisma.catalogConcept.create({
      data: { systemId: system.id, code: 'SUTURA', display: 'Sutura simple', validFrom: new Date(0) }, // prettier-ignore
    });
    await prisma.service.update({ where: { code: 'PROC-SUTURA' }, data: { mspCode: concept.code } }); // prettier-ignore
    await prisma.encounterProcedure.create({
      data: {
        encounterId: encounter.id,
        conceptId: concept.id,
        procedureCode: 'SUTURA',
        procedureDisplay: 'Sutura simple',
        quantity: 1,
        performedAt: new Date(started.getTime() + 30 * 60 * 1000),
        recordedAt: new Date(),
        recordedById: caja.userId,
      },
    });
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { status: 'DISCHARGED', endedAt: new Date(), dischargeCondition: 'ALIVE' }, // prettier-ignore
    });
    const key = newKey();
    type Checkout = { statement: { account: { id: string } }; raisedChargeIds: string[]; skipped: unknown[] }; // prettier-ignore

    const first = await post(`/encounters/${encounter.id}/checkout`, { payerId }, key).expect(200); // prettier-ignore
    const again = await post(`/encounters/${encounter.id}/checkout`, { payerId }, key).expect(200); // prettier-ignore
    const [a, b] = [first.body as Checkout, again.body as Checkout];
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(b.statement.account.id).toBe(a.statement.account.id);
    expect(b.raisedChargeIds).toEqual(a.raisedChargeIds);
    expect(b.skipped).toEqual(a.skipped);
    expect(await prisma.patientAccount.count({ where: { encounterId: encounter.id } })).toBe(1); // prettier-ignore

    // Control: what a repeated press answered before — nothing raised now.
    const without = (await post(`/encounters/${encounter.id}/checkout`, { payerId }).expect(200)).body as Checkout; // prettier-ignore
    expect(without.raisedChargeIds).toEqual([]);
    // The first press did propose something: the control is not empty by luck.
    expect(a.raisedChargeIds.length).toBeGreaterThan(0);
  });
});

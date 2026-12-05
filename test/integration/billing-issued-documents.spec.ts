import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Prisma, type PrismaClient } from '@prisma/client';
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
import { SqlVoucherAttention } from '../../src/modules/sri/infrastructure/sql-voucher-attention';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import {
  addDays,
  clinicalDateOf,
  startOfClinicalDay,
} from '../../src/shared/domain/clinic-time';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';
import { createTestPkcs12 } from '../support/test-pkcs12';

import { useDatabase } from './setup/database';
import { createPatient, createSite } from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { giveSiteAnIssuer } from './setup/sri-fixtures';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * CAJA: LOS COMPROBANTES EN UNA LISTA, Y «NECESITAN ATENCIÓN» (B25, S13).
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Facturas y notas de crédito juntas, filtradas, contadas y paginadas por la
 * base; «necesitan atención» es la regla del monitor (SRI-062) evaluada en SQL
 * (SRI-116, ADR-015), y aquí se contrasta con lo que el monitor marca, un
 * comprobante por estado. Cada filtro con su control positivo.
 */

const PASSWORD = 'el caballo come alfalfa';
const HOUR_MS = 3_600_000;

interface Doc {
  type: 'INVOICE' | 'CREDIT_NOTE';
  id: string;
  documentNumber: string;
  status: string;
  issuedAt: string;
  buyer: { identification: string; name: string };
  patient: { id: string; familyName: string };
  accountId: string;
  total: string;
  balance: string | null;
  creditedInvoice: { id: string; documentNumber: string } | null;
  needsAttention: boolean;
  electronic: { voucherId: string; state: string } | null;
}
interface Page {
  items: Doc[];
  total: number;
  counts: {
    byType: { INVOICE: number; CREDIT_NOTE: number };
    needsAttention: number;
  };
}
interface Issued {
  id: string;
  accessKey: string | null;
  documentNumber: string;
  electronic: { voucherId: string; state: string } | null;
}

describe('caja: los comprobantes de la sede (B25)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let cashierToken: string;
  let adminToken: string;
  let otherCashierToken: string;
  let siteId: string;
  let otherSiteId: string;
  let maria: string;
  let juan: string;
  let payerId: string;
  let serviceId: string;
  let emissionPointId: string;

  const api = () => request(app.getHttpServer());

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
    maria = (await createPatient(prisma)).id;
    juan = (await createPatient(prisma)).id;
    await prisma.patient.update({
      where: { id: juan },
      data: { familyName: 'Pérez', givenName: 'Juan' },
    });
    payerId = (await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } })).id; // prettier-ignore
    serviceId = (await prisma.service.findUniqueOrThrow({ where: { code: 'CONS-MG-PV' } })).id; // prettier-ignore
    emissionPointId = (await prisma.emissionPoint.create({ data: { siteId, code: '001' } })).id; // prettier-ignore

    cashierToken = await signIn('caja@clinica.ec', 'CAJA', siteId, '1710034065'); // prettier-ignore
    adminToken = await signIn('admin@clinica.ec', 'ADMIN', null, '1712345675'); // prettier-ignore
    otherCashierToken = await signIn('caja.sur@clinica.ec', 'CAJA', otherSiteId, '0912345675'); // prettier-ignore
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function signIn(
    email: string,
    roleCode: string,
    grantedSiteId: string | null,
    cedula: string,
  ): Promise<string> {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Rosa',
        lastName: 'Cedeño',
        cedula,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: grantedSiteId },
    });
    const response = await api()
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  async function uploadCertificate(): Promise<void> {
    const p12 = createTestPkcs12({ now: new Date() });
    await api()
      .post('/api/v1/sri/certificates')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        pkcs12Base64: p12.pkcs12.toString('base64'),
        password: p12.password,
      }) // prettier-ignore
      .expect(201);
  }

  /** An invoice of one consultation for `patientId`, made out to `buyer`. */
  async function issue(
    patientId = maria,
    buyer = { identification: '1710034065', name: 'Contreras Pablo' },
  ): Promise<Issued> {
    const account = await api()
      .post(`/api/v1/billing/sites/${siteId}/accounts`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ patientId, payerId })
      .expect(201);
    const accountId = (account.body as { id: string }).id;
    await api()
      .post(`/api/v1/billing/sites/${siteId}/accounts/${accountId}/charges`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ serviceId, serviceDate: clinicalDateOf(new Date()) })
      .expect(201);
    const invoice = await api()
      .post(`/api/v1/billing/sites/${siteId}/invoices`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({
        accountId,
        emissionPointId,
        paymentMethod: '20',
        receiver: { identificationType: '05', ...buyer },
      })
      .expect(201);
    return invoice.body as Issued;
  }

  async function voucherTo(
    invoice: Issued,
    status: 'RECEIVED' | 'RETURNED' | 'NOT_AUTHORISED' | 'AUTHORISED',
    documentStatus: 'ISSUED' | 'REJECTED' | 'AUTHORISED',
  ): Promise<void> {
    await prisma.$executeRaw`
      UPDATE electronic_voucher
         SET status = ${status},
             authorisation_number = CASE WHEN ${status} = 'AUTHORISED' THEN access_key END,
             authorised_at = CASE WHEN ${status} = 'AUTHORISED' THEN CURRENT_TIMESTAMP END,
             authorised_xml = CASE WHEN ${status} = 'AUTHORISED' THEN '<autorizacion/>' END
       WHERE id = ${invoice.electronic!.voucherId}::uuid`;
    await prisma.$executeRaw`
      UPDATE invoice
         SET status = ${documentStatus},
             authorised_at = CASE WHEN ${documentStatus} = 'AUTHORISED' THEN CURRENT_TIMESTAMP END
       WHERE id = ${invoice.id}::uuid`;
  }

  /** SRI-062. The SRI took it in at `at` and has not answered since. */
  async function receivedAt(invoice: Issued, at: Date): Promise<void> {
    await voucherTo(invoice, 'RECEIVED', 'ISSUED');
    await prisma.$executeRaw`
      INSERT INTO electronic_voucher_attempt
        (voucher_id, access_key, operation, started_at, duration_ms, outcome)
      SELECT id, access_key, 'RECEPTION', ${at}, 120, 'RECIBIDA'
        FROM electronic_voucher WHERE id = ${invoice.electronic!.voucherId}::uuid`;
  }

  async function creditNote(invoiceId: string): Promise<{
    id: string;
    electronic: { voucherId: string } | null;
  }> {
    const issued = await api()
      .post(
        `/api/v1/billing/sites/${siteId}/invoices/${invoiceId}/credit-notes`,
      ) // prettier-ignore
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ reasonCode: 'AMOUNT' })
      .expect(201);
    return (issued.body as { creditNote: { id: string; electronic: { voucherId: string } | null } }).creditNote; // prettier-ignore
  }

  /** The site can issue vouchers and sign them. */
  async function ready(): Promise<void> {
    await giveSiteAnIssuer(prisma, siteId);
    await uploadCertificate();
  }

  /** BI-091. Only an authorised invoice is credited. */
  async function authorisedInvoice(
    patientId = maria,
    buyer?: { identification: string; name: string },
  ): Promise<Issued> {
    const invoice = await issue(patientId, buyer);
    await voucherTo(invoice, 'AUTHORISED', 'AUTHORISED');
    return invoice;
  }

  function list(query = '', token = cashierToken, site = siteId) {
    return api()
      .get(`/api/v1/billing/sites/${site}/issued-documents${query}`)
      .set('Authorization', `Bearer ${token}`);
  }
  async function page(query = ''): Promise<Page> {
    return (await list(query).expect(200)).body as Page;
  }
  const ids = async (query: string) =>
    (await page(query)).items.map((doc) => doc.id);

  describe('SRI-116 «necesitan atención» es lo que el monitor marca', () => {
    /** One document per state of SRI-062, and the ids that need a person. */
    async function oneOfEach() {
      // Before the site has an issuer: the invoice cannot have a voucher.
      const noVoucher = await issue();
      await giveSiteAnIssuer(prisma, siteId);
      // Before a certificate: the voucher waits PREPARED.
      const prepared = await issue();
      await uploadCertificate();
      const signed = await issue();
      const receivedRecently = await issue();
      await receivedAt(receivedRecently, new Date(Date.now() - 30 * HOUR_MS));
      // Returned and sent again: the LAST reception counts, an hour ago.
      await prisma.$executeRaw`
        INSERT INTO electronic_voucher_attempt
          (voucher_id, access_key, operation, started_at, duration_ms, outcome)
        SELECT id, access_key, 'RECEPTION', ${new Date(Date.now() - HOUR_MS)}, 120, 'RECIBIDA'
          FROM electronic_voucher WHERE id = ${receivedRecently.electronic!.voucherId}::uuid`;
      const receivedLongAgo = await issue();
      await receivedAt(receivedLongAgo, new Date(Date.now() - 30 * HOUR_MS));
      // RECEIVED with no reception recorded: counted from the issuance.
      const receivedUnrecorded = await issue();
      await voucherTo(receivedUnrecorded, 'RECEIVED', 'ISSUED');
      const receivedUnrecordedLongAgo = await issue();
      await voucherTo(receivedUnrecordedLongAgo, 'RECEIVED', 'ISSUED');
      await prisma.$executeRaw`UPDATE invoice SET issued_at = ${new Date(Date.now() - 30 * HOUR_MS)} WHERE id = ${receivedUnrecordedLongAgo.id}::uuid`; // prettier-ignore
      // DEVUELTA after RECIBIDA: the last reception counts, a day old.
      const answeredLate = await issue();
      await receivedAt(answeredLate, new Date(Date.now() - 30 * HOUR_MS));
      await prisma.$executeRaw`
        INSERT INTO electronic_voucher_attempt
          (voucher_id, access_key, operation, started_at, duration_ms, outcome)
        SELECT id, access_key, 'RECEPTION', ${new Date(Date.now() - HOUR_MS)}, 120, 'DEVUELTA'
          FROM electronic_voucher WHERE id = ${answeredLate.electronic!.voucherId}::uuid`;
      const returned = await issue();
      await voucherTo(returned, 'RETURNED', 'REJECTED');
      const notAuthorised = await issue();
      await voucherTo(notAuthorised, 'NOT_AUTHORISED', 'REJECTED');
      const authorised = await issue();
      await voucherTo(authorised, 'AUTHORISED', 'AUTHORISED');
      const note = await creditNote(authorised.id);
      await prisma.$executeRaw`UPDATE electronic_voucher SET status = 'RETURNED' WHERE id = ${note.electronic!.voucherId}::uuid`; // prettier-ignore
      await prisma.$executeRaw`UPDATE credit_note SET status = 'REJECTED' WHERE id = ${note.id}::uuid`; // prettier-ignore

      expect(noVoucher.electronic).toBeNull();
      expect(prepared.electronic?.state).toBe('PREPARED');
      expect(signed.electronic?.state).toBe('SIGNED');
      return {
        needing: [
          noVoucher.id,
          prepared.id,
          receivedLongAgo.id,
          receivedUnrecordedLongAgo.id,
          returned.id,
          notAuthorised.id,
          note.id,
        ],
        notNeeding: [
          signed.id,
          receivedRecently.id,
          receivedUnrecorded.id,
          answeredLate.id,
          authorised.id,
        ],
        signed,
        receivedRecently,
      };
    }

    it('SRI-116 BI-322 la lista con «attention» da exactamente los que el monitor marca needsAPerson, y su número', async () => {
      const { needing, notNeeding } = await oneOfEach();

      const attention = await page('?attention=true');
      const monitor = (
        await api()
          .get('/api/v1/sri/vouchers')
          .set('Authorization', `Bearer ${cashierToken}`)
          .expect(200)
      ).body as {
        rows: { invoiceId: string; creditNoteId: string | null; needsAPerson: boolean }[]; // prettier-ignore
      };
      const monitorNeeding = monitor.rows
        .filter((row) => row.needsAPerson)
        .map((row) => row.creditNoteId ?? row.invoiceId);

      expect([...attention.items.map((doc) => doc.id)].sort()).toEqual([...needing].sort()); // prettier-ignore
      expect([...monitorNeeding].sort()).toEqual([...needing].sort());
      expect(attention.counts.needsAttention).toBe(needing.length);
      expect(attention.items.every((doc) => doc.needsAttention)).toBe(true);
      // Control: without the filter the others are there, not marked.
      const all = await page();
      expect(all.total).toBe(needing.length + notNeeding.length);
      expect(all.items.filter((doc) => !doc.needsAttention).map((doc) => doc.id).sort()).toEqual([...notNeeding].sort()); // prettier-ignore
    });

    it('SRI-116 SRI-062 el reloj de la aplicación y el ambiente configurado deciden: 24 h después lo recibido necesita a alguien, y una clave de otro ambiente también', async () => {
      const { signed, receivedRecently } = await oneOfEach();
      const settings = { softwareProviderRuc: null };
      const predicateIds = async (attention: SqlVoucherAttention) =>
        (
          await prisma.$queryRaw<{ id: string }[]>`
            SELECT i.id FROM invoice i
             WHERE i.site_id = ${siteId}::uuid
               AND ${attention.needsAPerson({
                 kind: 'INVOICE',
                 id: Prisma.sql`i.id`,
                 status: Prisma.sql`i.status`,
                 issuedAt: Prisma.sql`i.issued_at`,
               })}`
        ).map((row) => row.id);

      const nowAttention = new SqlVoucherAttention(() => new Date(), { environment: '1', ...settings }); // prettier-ignore
      const tomorrow = new SqlVoucherAttention(() => new Date(Date.now() + 24 * HOUR_MS), { environment: '1', ...settings }); // prettier-ignore
      const production = new SqlVoucherAttention(() => new Date(), { environment: '2', ...settings }); // prettier-ignore

      expect(await predicateIds(nowAttention)).not.toContain(
        receivedRecently.id,
      );
      expect(await predicateIds(tomorrow)).toContain(receivedRecently.id);
      expect(await predicateIds(nowAttention)).not.toContain(signed.id);
      expect(await predicateIds(production)).toContain(signed.id);
    });
  });

  it('BI-320 facturas y notas de crédito juntas, de la más reciente, con su número, comprador, paciente, saldo y la factura que acredita', async () => {
    await ready();
    const first = await authorisedInvoice(maria);
    const second = await issue(juan, { identification: '0912345675', name: 'Pérez Juan' }); // prettier-ignore
    const note = await creditNote(first.id);

    const body = await page();

    expect(body.items.map((doc) => [doc.type, doc.id])).toEqual([
      ['CREDIT_NOTE', note.id],
      ['INVOICE', second.id],
      ['INVOICE', first.id],
    ]);
    const [credit, invoice] = body.items;
    expect(credit!.creditedInvoice).toEqual({ id: first.id, documentNumber: first.documentNumber }); // prettier-ignore
    expect(credit!.balance).toBeNull();
    expect(credit!.patient.id).toBe(maria);
    expect(invoice).toMatchObject({
      documentNumber: second.documentNumber,
      buyer: { identification: '0912345675', name: 'Pérez Juan' },
      patient: { id: juan, familyName: 'Pérez' },
      status: 'ISSUED',
      electronic: { state: 'SIGNED' },
    });
    expect(invoice!.balance).toBe(invoice!.total);
    expect(body.counts.byType).toEqual({ INVOICE: 2, CREDIT_NOTE: 1 });

    // BI-103. A voided invoice owes nothing, whatever was not paid of it.
    await prisma.$executeRaw`UPDATE invoice SET status = 'VOIDED' WHERE id = ${second.id}::uuid`; // prettier-ignore
    const voided = (await page('?type=INVOICE')).items.find((doc) => doc.id === second.id); // prettier-ignore
    expect(voided).toMatchObject({ status: 'VOIDED', balance: '0.00' });
  });

  it('BI-320 dos páginas seguidas no repiten ni saltan comprobantes', async () => {
    const issued = [await issue(), await issue(), await issue()];

    const seen = [
      ...(await ids('?pageSize=2&page=1')),
      ...(await ids('?pageSize=2&page=2')),
    ];

    expect(seen).toEqual(issued.map((doc) => doc.id).reverse());
  });

  it('BI-321 tipo, estado, número, comprador, paciente, con saldo y ficha filtran; cada uno con su control', async () => {
    await ready();
    const ofMaria = await authorisedInvoice(maria);
    const ofJuan = await issue(juan, { identification: '0912345675', name: 'Pérez Juan' }); // prettier-ignore
    const note = await creditNote(ofMaria.id);

    expect(await ids('?type=CREDIT_NOTE')).toEqual([note.id]);
    expect(await ids('?type=INVOICE')).toEqual([ofJuan.id, ofMaria.id]);
    expect(await ids('?status=AUTHORISED')).toEqual([ofMaria.id]);
    expect(await ids('?status=ISSUED')).toEqual([note.id, ofJuan.id]);
    expect(await ids(`?search=${ofJuan.documentNumber}`)).toEqual([ofJuan.id]);
    expect(await ids('?search=0912')).toEqual([ofJuan.id]);
    // The buyer's name, and the PATIENT's name (María is not the buyer).
    expect(await ids('?search=contreras')).toEqual([note.id, ofMaria.id]);
    expect(await ids('?search=maria%20guaman')).toEqual([note.id, ofMaria.id]);
    // BI-259. Only an invoice still owed: María's was credited whole, and a
    // credit note never owes.
    expect(await ids('?owed=true')).toEqual([ofJuan.id]);
    const transfer = await prisma.paymentMethod.create({
      data: { name: 'Transferencia Pichincha', sriCode: '20', displayOrder: 9 },
    });
    const owedByJuan = (await page(`?patientId=${juan}`)).items[0]!.balance!;
    await api()
      .post(`/api/v1/billing/sites/${siteId}/invoices/${ofJuan.id}/payments`)
      .set('Authorization', `Bearer ${cashierToken}`)
      .send({ paymentMethodId: transfer.id, amount: owedByJuan })
      .expect(201);
    expect(await ids('?owed=true')).toEqual([]);
    expect(await ids(`?patientId=${juan}`)).toEqual([ofJuan.id]);
    expect(await ids(`?patientId=${maria}`)).toEqual([note.id, ofMaria.id]);
  });

  it('BI-321 PA-055 la búsqueda y la ficha de la superviviente encuentran los comprobantes de la ficha que absorbió', async () => {
    await ready();
    const survivor = await prisma.patient.update({
      where: { id: juan },
      data: { familyName: 'Zambrano' },
    });
    const ofAbsorbed = await issue(maria, { identification: '0912345675', name: 'Pérez Juan' }); // prettier-ignore
    // Control: before the merge, neither the survivor's name nor its chart
    // reaches the other chart's document — and by María's own name it does.
    expect(await ids('?search=zambrano')).toEqual([]);
    expect(await ids(`?patientId=${survivor.id}`)).toEqual([]);
    expect(await ids('?search=maria%20guaman')).toEqual([ofAbsorbed.id]);

    await prisma.$executeRaw`
      UPDATE patient SET merged_into_id = ${survivor.id}::uuid, merged_at = ${new Date()}
       WHERE id = ${maria}::uuid`;

    expect(await ids('?search=zambrano')).toEqual([ofAbsorbed.id]);
    expect(await ids(`?search=${survivor.mrn}`)).toEqual([ofAbsorbed.id]);
    expect(await ids(`?patientId=${survivor.id}`)).toEqual([ofAbsorbed.id]);
  });

  it('BI-321 BI-002 las fechas son días de Ecuador, ambos incluidos', async () => {
    const today = clinicalDateOf(new Date());
    const yesterday = addDays(today, -1);
    const late = await issue();
    const lateYesterday = new Date(startOfClinicalDay(yesterday).getTime() + 21.5 * HOUR_MS); // prettier-ignore
    await prisma.$executeRaw`UPDATE invoice SET issued_at = ${lateYesterday} WHERE id = ${late.id}::uuid`; // prettier-ignore
    const todays = await issue();

    expect(await ids(`?from=${yesterday}&to=${yesterday}`)).toEqual([late.id]);
    expect(await ids(`?from=${today}&to=${today}`)).toEqual([todays.id]);
  });

  it('BI-322 los conteos por tipo respetan «necesitan atención», y el de atención respeta el tipo', async () => {
    const noVoucher = await issue();
    await ready();
    const authorised = await authorisedInvoice();
    await creditNote(authorised.id);

    const attention = await page('?attention=true');
    expect(attention.counts.byType).toEqual({ INVOICE: 1, CREDIT_NOTE: 0 });
    expect(attention.items.map((doc) => doc.id)).toEqual([noVoucher.id]);
    // The signed credit note does not need anybody; the type filter keeps it.
    const notes = await page('?type=CREDIT_NOTE');
    expect(notes.counts.needsAttention).toBe(0);
    expect(notes.counts.byType).toEqual({ INVOICE: 2, CREDIT_NOTE: 1 });
  });

  it('BI-320 BI-133 cerrado por defecto y sin bitácora: otra sede responde 403, la suya lista (control), y listar no deja accesos', async () => {
    await issue();
    const before = await prisma.accessAudit.count();
    expect((await page()).items).toHaveLength(1);
    expect(await prisma.accessAudit.count()).toBe(before);

    await list('', otherCashierToken).expect(403);
    await list('', otherCashierToken, otherSiteId).expect(200);
  });

  it('BI-325 las rutas que la pantalla de hoy lee siguen respondiendo con su contrato', async () => {
    await ready();
    const invoice = await authorisedInvoice();
    await creditNote(invoice.id);
    const get = (path: string) =>
      api().get(`/api/v1${path}`).set('Authorization', `Bearer ${cashierToken}`).expect(200); // prettier-ignore
    const site = `/billing/sites/${siteId}`;

    // BI-369 pages it: `items` keeps its shape, the paging keys are added.
    expect(Object.keys((await get(`${site}/accounts`)).body as object).sort()).toEqual(['items', 'page', 'pageSize', 'total']); // prettier-ignore
    expect(Object.keys((await get(`${site}/encounters/awaiting-checkout`)).body as object).sort()).toEqual(['items', 'olderCount']); // prettier-ignore
    const invoices = (await get(`${site}/invoices`)).body as {
      items: unknown[];
      total: number;
    };
    expect(Object.keys(invoices).sort()).toEqual(['items', 'page', 'pageSize', 'total']); // prettier-ignore
    expect(invoices.total).toBe(1);
    const notes = (await get(`${site}/credit-notes`)).body as { total: number };
    expect(Object.keys(notes).sort()).toEqual(['items', 'page', 'pageSize', 'total']); // prettier-ignore
    expect(notes.total).toBe(1);
    expect(Object.keys((await get(`${site}/cash-sessions`)).body as object).sort()).toEqual(['date', 'sessions']); // prettier-ignore
    expect((await get('/sri/vouchers')).body).toHaveProperty('rows');
  });
});

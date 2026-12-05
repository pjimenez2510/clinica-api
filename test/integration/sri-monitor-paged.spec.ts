import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { seedBilling } from '../../prisma/seed-billing.mts';
import { seedSpecialties } from '../../prisma/seed-specialties.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import type { SigningCertificateService } from '../../src/modules/sri/application/signing-certificate.service';
import type { VoucherDispatchService } from '../../src/modules/sri/application/voucher-dispatch.service';
import type { VoucherPreparationService } from '../../src/modules/sri/application/voucher-preparation.service';
import { VoucherMonitorService } from '../../src/modules/sri/application/voucher-monitor.service';
import type { SriWebService } from '../../src/modules/sri/domain/sri-web-service';
import { PrismaVoucherDocuments } from '../../src/modules/billing/infrastructure/prisma-voucher-documents';
import { PrismaElectronicVoucherRepository } from '../../src/modules/sri/infrastructure/prisma-electronic-voucher.repository';
import { SqlVoucherAttention } from '../../src/modules/sri/infrastructure/sql-voucher-attention';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import { createPgAdapter } from '../../src/shared/infrastructure/prisma/pg-adapter';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import { createPatient, createSite } from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';
import { authoriseVoucher, insertVoucher } from './setup/sri-fixtures';

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EL MONITOR DEL SRI, PAGINADO Y EN LOTE (S14: SRI-117, SRI-118)
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Auditoría M12. Más de 500 facturas sin comprobante en una sede sin los
 * datos del emisor —el día malo del SRI—: el monitor las da todas, página a
 * página, en el orden de SRI-062, sin el tope de 500 por tipo de antes; y una
 * carga hace las mismas consultas con 10 filas que con 100.
 */

const PASSWORD = 'el caballo come alfalfa';
const MINUTE_MS = 60_000;
/** More than the 500 per type the monitor used to stop at. */
const MANY = 610;

interface MonitorRow {
  document: 'INVOICE' | 'CREDIT_NOTE';
  invoiceId: string;
  creditNoteId: string | null;
  siteId: string;
  status: string;
  issuedAt: string;
  needsAPerson: boolean;
  missingData: string[];
}
interface MonitorPage {
  rows: MonitorRow[];
  total: number;
  page: number;
  pageSize: number;
  certificate: unknown;
}

describe('SRI-117 SRI-118 el monitor del SRI paginado y en lote', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let cashierToken: string;
  let adminToken: string;
  let siteId: string;
  let otherSiteId: string;
  let maria: string;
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

    // No issuer data on purpose: its invoices cannot have a voucher (SRI-008).
    siteId = (await createSite(prisma)).id;
    otherSiteId = (await createSite(prisma, 'Sede Sur')).id;
    maria = (await createPatient(prisma)).id;
    payerId = (await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' } })).id; // prettier-ignore
    serviceId = (await prisma.service.findUniqueOrThrow({ where: { code: 'CONS-MG-PV' } })).id; // prettier-ignore
    emissionPointId = (await prisma.emissionPoint.create({ data: { siteId, code: '001' } })).id; // prettier-ignore

    cashierToken = await signIn('caja@clinica.ec', 'CAJA', siteId, '1710034065'); // prettier-ignore
    adminToken = await signIn('admin@clinica.ec', 'ADMIN', null, '1712345675'); // prettier-ignore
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

  /** An issued invoice of one consultation, through the API. */
  async function issue(
    where: { site?: string; point?: string; token?: string } = {},
  ): Promise<string> {
    const site = where.site ?? siteId;
    const token = where.token ?? cashierToken;
    const account = await api()
      .post(`/api/v1/billing/sites/${site}/accounts`)
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId: maria, payerId })
      .expect(201);
    const accountId = (account.body as { id: string }).id;
    await api()
      .post(`/api/v1/billing/sites/${site}/accounts/${accountId}/charges`)
      .set('Authorization', `Bearer ${token}`)
      .send({ serviceId, serviceDate: clinicalDateOf(new Date()) })
      .expect(201);
    const invoice = await api()
      .post(`/api/v1/billing/sites/${site}/invoices`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        accountId,
        emissionPointId: where.point ?? emissionPointId,
        paymentMethod: '20',
        receiver: {
          identificationType: '05',
          identification: '1710034065',
          name: 'Contreras Pablo',
        },
      })
      .expect(201);
    return (invoice.body as { id: string }).id;
  }

  /**
   * BI-091. A credit note of a whole invoice the SRI authorised; the site has
   * no issuer data, so the note waits without a voucher.
   */
  async function creditNote(
    where: { site?: string; point?: string; token?: string } = {},
  ): Promise<{ id: string; issuedAt: Date }> {
    const invoiceId = await issue(where);
    await authoriseVoucher(prisma, invoiceId);
    const issued = await api()
      .post(
        `/api/v1/billing/sites/${where.site ?? siteId}/invoices/${invoiceId}/credit-notes`,
      )
      .set('Authorization', `Bearer ${where.token ?? cashierToken}`)
      .send({ reasonCode: 'AMOUNT' })
      .expect(201);
    const { id } = (issued.body as { creditNote: { id: string } }).creditNote;
    const { issuedAt } = await prisma.creditNote.findUniqueOrThrow({
      where: { id },
      select: { issuedAt: true },
    });
    return { id, issuedAt: issuedAt! };
  }

  /**
   * `count` more issued invoices like `templateId`, by SQL, each a minute
   * older than the one before, with their own sequential. Without a
   * voucher: the day the SRI or the issuer's data fail.
   */
  async function cloneInvoices(
    templateId: string,
    count: number,
    options: { site?: string; emissionPoint?: string; from?: number } = {},
  ): Promise<void> {
    const from = options.from ?? 1;
    await prisma.$executeRaw`
      INSERT INTO invoice
        (account_id, site_id, emission_point_id, sequential,
         buyer_identification_type, buyer_identification, buyer_name,
         subtotal_taxed, subtotal_untaxed, discount_total, tax_total, total,
         status, issued_at, issued_by_id, updated_at, payment_method,
         chart_of_record_id)
      SELECT t.account_id, COALESCE(${options.site ?? null}::uuid, t.site_id),
             COALESCE(${options.emissionPoint ?? null}::uuid, t.emission_point_id),
             lpad((100000 + n)::text, 9, '0'),
             t.buyer_identification_type, t.buyer_identification, t.buyer_name,
             t.subtotal_taxed, t.subtotal_untaxed, t.discount_total,
             t.tax_total, t.total, 'ISSUED',
             t.issued_at - n * ${MINUTE_MS} * interval '1 millisecond',
             t.issued_by_id, t.updated_at, t.payment_method, t.chart_of_record_id
        FROM invoice t, generate_series(${from}::int, ${from + count - 1}::int) n
       WHERE t.id = ${templateId}::uuid`;
  }

  function monitor(query: string, token = cashierToken) {
    return api()
      .get(`/api/v1/sri/vouchers${query}`)
      .set('Authorization', `Bearer ${token}`);
  }
  async function page(query: string, token = cashierToken) {
    return (await monitor(query, token).expect(200)).body as MonitorPage;
  }
  /** Every page, a hundred at a time, as the client would walk them. */
  async function everyPage(token = cashierToken): Promise<MonitorRow[]> {
    const rows: MonitorRow[] = [];
    for (let next = 1; next < 20; next += 1) {
      const chunk = await page(`?page=${next}&pageSize=100`, token);
      rows.push(...chunk.rows);
      if (chunk.rows.length < 100) break;
    }
    return rows;
  }

  it('SRI-117 con más de 500 sin comprobante, todas están, una vez, en el orden de SRI-062', async () => {
    const template = await issue();
    await cloneInvoices(template, MANY - 1);

    // The queue's own work: newer than all of them, and still after them.
    const signed = await issue();
    await insertVoucher(prisma, signed, { signed: true });
    // Returned, older than every one: first group, last place in it.
    const returned = await issue();
    const voucher = await insertVoucher(prisma, returned, { signed: true });
    await prisma.$executeRaw`UPDATE electronic_voucher SET status = 'RETURNED' WHERE id = ${voucher.id}::uuid`; // prettier-ignore
    await prisma.$executeRaw`UPDATE invoice SET status = 'REJECTED', issued_at = issued_at - interval '30 days' WHERE id = ${returned}::uuid`; // prettier-ignore
    // Control: an authorised one is never in the monitor.
    const authorised = await issue();
    const done = await insertVoucher(prisma, authorised, { signed: true });
    await prisma.$executeRaw`UPDATE electronic_voucher SET status = 'AUTHORISED', authorisation_number = access_key, authorised_at = CURRENT_TIMESTAMP, authorised_xml = '<autorizacion/>' WHERE id = ${done.id}::uuid`; // prettier-ignore

    const first = await page('');
    expect(first).toMatchObject({ total: MANY + 2, page: 1, pageSize: 100 });
    expect(first.rows).toHaveLength(100);

    const rows = await everyPage();
    expect(rows).toHaveLength(MANY + 2);
    const ids = rows.map((row) => row.invoiceId);
    expect(new Set(ids).size).toBe(MANY + 2);
    expect(ids).not.toContain(authorised);
    // Before: 500 of a type, and the rest nowhere.
    expect(ids).toContain(template);

    // SRI-062: people first, then the queue's; the newest first in each.
    const flags = rows.map((row) => row.needsAPerson);
    expect(flags.slice(0, MANY + 1).every(Boolean)).toBe(true);
    expect(flags.at(-1)).toBe(false);
    expect(ids.at(-1)).toBe(signed);
    expect(ids.at(-2)).toBe(returned);
    const firstGroup = rows.slice(0, MANY + 1).map((row) => row.issuedAt);
    expect(firstGroup).toEqual([...firstGroup].sort().reverse());

    // SRI-008: the missing data, on every page — read with the page.
    const last = rows.find((row) => row.invoiceId === template)!;
    expect(last.missingData).toContain('ISSUER_RUC');
    expect(rows.slice(-200).filter((row) => row.status === 'NO_VOUCHER').every((row) => row.missingData.length > 0)).toBe(true); // prettier-ignore

    // Past the last page: nothing, and still how many there are.
    expect(await page('?page=99&pageSize=100')).toMatchObject({
      rows: [],
      total: MANY + 2,
    });
  });

  it('SRI-117 el alcance de sedes y los documentos pedidos limitan la página, con su control', async () => {
    const template = await issue();
    await cloneInvoices(template, 4);
    const otherPoint = (await prisma.emissionPoint.create({ data: { siteId: otherSiteId, code: '002' } })).id; // prettier-ignore
    await cloneInvoices(template, 1, {
      site: otherSiteId,
      emissionPoint: otherPoint,
      from: 50,
    });
    const elsewhere = (await prisma.invoice.findFirstOrThrow({ where: { siteId: otherSiteId } })).id; // prettier-ignore

    // The cashier's site only; the administrator sees both (control).
    expect((await page('')).total).toBe(5);
    expect((await page('', adminToken)).total).toBe(6);

    // Only these documents: the page's own, never more.
    const asked = await page(
      `?documentIds=${template}&documentIds=${elsewhere}`,
      adminToken,
    );
    expect(asked.total).toBe(2);
    expect(asked.rows.map((row) => row.invoiceId).sort()).toEqual(
      [template, elsewhere].sort(),
    );
    // The repeated parameter as the web sends it, past the 20 a query
    // parser might fold into an object: still a list.
    const repeated = Array.from({ length: 30 }, () => `documentIds=${template}`).join('&'); // prettier-ignore
    expect((await page(`?${repeated}`)).rows.map((row) => row.invoiceId)).toEqual([template]); // prettier-ignore
    // Comma-separated is the same question.
    expect((await page(`?documentIds=${template},${elsewhere}`, adminToken)).total).toBe(2); // prettier-ignore
    // Out of the cashier's sites it is not there, even asked by id.
    expect(
      (await page(`?documentIds=${template},${elsewhere}`)).rows.map(
        (row) => row.invoiceId,
      ),
    ).toEqual([template]);

    // Out of the contract: a size not offered, a malformed id, too many ids.
    await monitor('?pageSize=30').expect(422);
    await monitor('?page=0').expect(422);
    await monitor('?documentIds=no-es-un-id').expect(422);
    const tooMany = Array.from({ length: 101 }, () => template).join(',');
    await monitor(`?documentIds=${tooMany}`).expect(422);
  });

  it('SRI-117 facturas y notas de crédito en las mismas páginas, sin huecos ni repetidos, la nota de otra sede fuera', async () => {
    const template = await issue();
    await cloneInvoices(template, MANY - 1);
    const notes = [];
    for (let k = 0; k < 5; k += 1) notes.push(await creditNote());
    // A tie in the instant between the two kinds: the invoice goes first,
    // on every read, so no page boundary can move it.
    const tied = await prisma.invoice.findMany({
      where: { id: { not: template }, electronicVoucher: null },
      select: { id: true },
      take: notes.length,
    });
    for (const [k, note] of notes.entries()) {
      await prisma.$executeRaw`UPDATE invoice SET issued_at = ${note.issuedAt} WHERE id = ${tied[k]!.id}::uuid`; // prettier-ignore
    }
    // Control: a note of a site the cashier does not work at.
    const otherPoint = (await prisma.emissionPoint.create({ data: { siteId: otherSiteId, code: '002' } })).id; // prettier-ignore
    const elsewhere = await creditNote({
      site: otherSiteId,
      point: otherPoint,
      token: await signIn('caja.sur@clinica.ec', 'CAJA', otherSiteId, '0912345675'), // prettier-ignore
    });

    const rows: MonitorRow[] = [];
    let total = 0;
    for (let next = 1; next < 50; next += 1) {
      const chunk = await page(`?page=${next}&pageSize=20`);
      total = chunk.total;
      rows.push(...chunk.rows);
      if (chunk.rows.length < 20) break;
    }
    const key = (row: MonitorRow) => row.creditNoteId ?? row.invoiceId;
    expect(total).toBe(MANY + notes.length);
    expect(rows).toHaveLength(total);
    expect(new Set(rows.map(key)).size).toBe(total);
    expect(rows.map(key)).not.toContain(elsewhere.id);
    expect((await page('', adminToken)).total).toBe(total + 1);

    const noteRows = rows.filter((row) => row.document === 'CREDIT_NOTE');
    expect(noteRows.map(key).sort()).toEqual(
      notes.map((note) => note.id).sort(),
    );
    // SRI-008: the note's issuer, read with the page, lacks its RUC too.
    for (const row of noteRows) {
      expect(row).toMatchObject({ status: 'NO_VOUCHER', needsAPerson: true });
      expect(row.missingData).toContain('ISSUER_RUC');
    }
    for (const [k, note] of notes.entries()) {
      const at = rows.findIndex((row) => key(row) === note.id);
      expect(key(rows[at - 1]!)).toBe(tied[k]!.id);
    }
  });

  it('SRI-118 una carga hace las mismas consultas con 10 filas que con 100; el contador sí ve la lectura por fila', async () => {
    let statements = 0;
    const counted = new PrismaClient({
      adapter: createPgAdapter(inject('databaseUrl')),
      log: [{ emit: 'event', level: 'query' }],
    });
    (
      counted as unknown as {
        $on(event: 'query', listener: () => void): void;
      }
    ).$on('query', () => {
      statements += 1;
    });
    try {
      const vouchers = new PrismaElectronicVoucherRepository(
        counted as unknown as PrismaService,
        new SqlVoucherAttention(() => new Date(), {
          environment: '1',
          softwareProviderRuc: null,
        }),
        new PrismaVoucherDocuments(),
      );
      const service = new VoucherMonitorService(
        vouchers,
        { isConfigured: () => false } as unknown as SriWebService,
        { record: () => Promise.resolve() },
        {} as unknown as VoucherPreparationService,
        {
          health: () =>
            Promise.resolve({
              active: null,
              aboutToExpire: false,
              expired: false,
            }),
        } as unknown as SigningCertificateService,
        () => new Date(),
        { environment: '1', softwareProviderRuc: null },
        {} as unknown as VoucherDispatchService,
      );
      const load = async () => {
        await counted.$connect();
        statements = 0;
        const view = await service.monitor('all', {
          page: 1,
          pageSize: 100,
          documentIds: null,
        });
        return { rows: view.rows.length, statements };
      };

      const template = await issue();
      await cloneInvoices(template, 9);
      const few = await load();
      expect(few.rows).toBe(10);

      await cloneInvoices(template, MANY - 10, { from: 100 });
      const many = await load();
      expect(many.rows).toBe(100);
      expect(many.statements).toBe(few.statements);
      expect(many.statements).toBeLessThan(10);

      // Control: the same counter, one read per row the way it used to go.
      const ids = (
        await prisma.invoice.findMany({ select: { id: true }, take: 50 })
      ).map((row) => row.id);
      statements = 0;
      for (const id of ids) await vouchers.preparationSource(id);
      expect(statements).toBeGreaterThanOrEqual(ids.length);
    } finally {
      await counted.$disconnect();
    }
  });
});

import { RequestMethod } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { ModulesContainer } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, type TestingModule } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import * as z from 'zod';

import { syncAuthorisation } from '../../../prisma/seed-authorisation.mts';
import { seedBilling } from '../../../prisma/seed-billing.mts';
import { seedDocumentTemplates } from '../../../prisma/seed-document-templates.mts';
import { seedSpecialties } from '../../../prisma/seed-specialties.mts';
import { AppModule } from '../../../src/app.module';
import { configureApp } from '../../../src/bootstrap';
import { PASSWORD_HASHING } from '../../../src/modules/auth/domain/password-hashing';
import { PERMISSIONS } from '../../../src/shared/authorisation/permission.catalogue';
import { enableBigIntSerialisation } from '../../../src/shared/bigint-json';
import {
  type ClinicalDate,
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../src/shared/domain/clinic-time';
import {
  REQUIRED_PERMISSION_KEY,
  SITE_SCOPE_KEY,
} from '../../../src/shared/http/auth.decorators';
import { PrismaService } from '../../../src/shared/infrastructure/prisma/prisma.service';

import {
  closeThroughCashier,
  createDiagnosis,
  createEncounter,
  createIssuedPrescription,
  createPatient,
  createPractitioner,
  createRoom,
  createSite,
  enableAssistant,
  linkPractitionerToSite,
} from './fixtures';
import { listenForTests } from './http-server';
import { authoriseVoucher } from './sri-fixtures';

/**
 * TWO SITES WITH THE SAME DAY IN EACH, for the site-isolation walks (AU-070
 * lists, AU-072/AU-073 objects and writes).
 *
 * Norte and Sur hold the same kinds of rows —appointments, a waiting list,
 * attentions with a diagnosis, a receta, an order with a critical result, a
 * certificate, a settled account— for ONE shared patient and ONE practitioner
 * who works at both (the D-361 «Ana Torres» case: her role is only at Norte).
 * Accounts hold a role with EVERY permission of the catalogue: `norte` only at
 * Norte, `clinica` clinic-wide; `split` reads at both and writes only at Norte.
 */
export const PASSWORD = 'el caballo come alfalfa';
export const MINUTE = 60_000;
const ROLE_ALL = 'TODO_PRUEBA_SEDES';
const ROLE_READ = 'LEER_PRUEBA_SEDES';
const ROLE_WRITE = 'ESCRIBIR_PRUEBA_SEDES';

/** A permission that only reads: the `split` account holds these at both sites. */
export const isReadPermission = (permission: string): boolean =>
  permission.endsWith(':read');

export interface Route {
  /** `Controller.handler`. */
  route: string;
  method: RequestMethod;
  path: string;
  siteScope: unknown;
  permission: unknown;
  queryDto: unknown;
  bodyDto: unknown;
}

export interface TwoSites {
  app: NestExpressApplication;
  prisma: PrismaClient;
  routes: Route[];
  norteId: string;
  surId: string;
  patientId: string;
  practitionerId: string;
  /** Yesterday in Guayaquil: every instant of the data is in the past. */
  day: ClinicalDate;
  norteToken: string;
  clinicToken: string;
  /** Only with `{ split: true }`: its grants at Sur show in the user lists. */
  splitToken: string;
  /** Identifiers of rows of Sur, and the table each one is in. */
  surRows: Map<string, string>;
}

/** `'agenda/sites/:siteId'` + `'availability'` → `/agenda/sites/:siteId/availability`. */
function joinPath(controller: unknown, handler: unknown): string {
  const segments = [controller, handler]
    .map((part) => (typeof part === 'string' ? part : ''))
    .flatMap((part) => part.split('/'))
    .filter((segment) => segment !== '' && segment !== '/');
  return `/${segments.join('/')}`;
}

/** The DTO class of the whole-`@Query()` or whole-`@Body()` parameter. */
function dtoOf(
  controller: new (...args: never[]) => object,
  handlerName: string,
  kind: RouteParamtypes,
): unknown {
  const args: unknown = Reflect.getMetadata(
    ROUTE_ARGS_METADATA,
    controller,
    handlerName,
  );
  const parameters: unknown = Reflect.getMetadata(
    'design:paramtypes',
    controller.prototype as object,
    handlerName,
  );
  if (typeof args !== 'object' || args === null) return undefined;
  if (!Array.isArray(parameters)) return undefined;
  const entry = Object.entries(
    args as Record<string, { index: number; data?: unknown }>,
  ).find(
    ([key, value]) => key.startsWith(`${kind}:`) && value.data === undefined,
  );
  return entry ? (parameters as unknown[])[entry[1].index] : undefined;
}

function discover(moduleRef: TestingModule): Route[] {
  const routes: Route[] = [];
  const modules = moduleRef.get(ModulesContainer, { strict: false });
  for (const module of modules.values()) {
    for (const wrapper of module.controllers.values()) {
      const metatype = wrapper.metatype as (new () => object) | undefined;
      if (!metatype) continue;
      for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
        if (name === 'constructor') continue;
        const handler = (metatype.prototype as Record<string, unknown>)[name];
        if (typeof handler !== 'function') continue;
        const path: unknown = Reflect.getMetadata('path', handler);
        if (path === undefined) continue;
        routes.push({
          route: `${metatype.name}.${name}`,
          method: Reflect.getMetadata('method', handler) as RequestMethod,
          path: joinPath(Reflect.getMetadata('path', metatype), path),
          siteScope:
            Reflect.getMetadata(SITE_SCOPE_KEY, handler) ??
            Reflect.getMetadata(SITE_SCOPE_KEY, metatype),
          permission:
            Reflect.getMetadata(REQUIRED_PERMISSION_KEY, handler) ??
            Reflect.getMetadata(REQUIRED_PERMISSION_KEY, metatype),
          queryDto: dtoOf(metatype, name, RouteParamtypes.QUERY),
          bodyDto: dtoOf(metatype, name, RouteParamtypes.BODY),
        });
      }
    }
  }
  return routes.sort((a, b) => a.route.localeCompare(b.route));
}

let cedulaSeed = 0;
function syntheticCedula(): string {
  cedulaSeed += 1;
  const base = `17${String(2_000_000 + cedulaSeed).slice(-7)}`;
  let sum = 0;
  for (let i = 0; i < 9; i += 1) {
    const doubled = Number(base[i]) * (i % 2 === 0 ? 2 : 1);
    sum += doubled > 9 ? doubled - 9 : doubled;
  }
  return `${base}${(10 - (sum % 10)) % 10}`;
}

/** An account holding `grants` (role code → site, null: everywhere), signed in. */
async function signIn(
  app: NestExpressApplication,
  prisma: PrismaClient,
  email: string,
  grants: [string, string | null][],
  userId?: string,
): Promise<string> {
  const passwordHash = await argon2.hash(PASSWORD, {
    type: argon2.argon2id,
    memoryCost: PASSWORD_HASHING.memoryCost,
    timeCost: PASSWORD_HASHING.timeCost,
    parallelism: PASSWORD_HASHING.parallelism,
  });
  const user = userId
    ? await prisma.user.update({
        where: { id: userId },
        data: { email, passwordHash, cedula: syntheticCedula() },
      })
    : await prisma.user.create({
        data: {
          email,
          firstName: 'Luis',
          lastName: 'Paredes',
          cedula: syntheticCedula(),
          passwordHash,
        },
      });
  for (const [code, siteId] of grants) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId },
    });
  }
  const response = await request(app.getHttpServer())
    .post('/api/v1/auth/login')
    .send({ email, password: PASSWORD })
    .expect(200);
  return (response.body as { accessToken: string }).accessToken;
}

/** The same rows at one site: what a day of that site leaves behind. */
async function aDayAt(
  prisma: PrismaClient,
  world: { day: ClinicalDate; patientId: string; practitionerId: string },
  siteId: string,
  minutesOffset: number,
) {
  const { day, patientId, practitionerId } = world;
  const room = await createRoom(prisma, siteId);
  const dayStart = clinicalDayBounds(day).startsAt.getTime();
  const at = (minutes: number) =>
    new Date(dayStart + (minutesOffset + minutes) * MINUTE);

  const booked = await prisma.agendaEntry.create({
    data: {
      kind: 'APPOINTMENT',
      siteId,
      practitionerId,
      roomId: room.id,
      patientId,
      startsAt: at(9 * 60),
      endsAt: at(9 * 60 + 20),
      status: 'BOOKED',
      bookingChannel: 'PHONE',
    },
  });
  await prisma.agendaStatusHistory.create({
    data: {
      agendaEntryId: booked.id,
      fromStatus: null,
      toStatus: 'BOOKED',
      changedAt: at(8 * 60),
    },
  });
  await prisma.waitlistEntry.create({
    data: {
      siteId,
      patientId,
      // Still waiting: the range reaches two weeks past the day.
      preferredFrom: new Date(`${day}T00:00:00Z`),
      preferredTo: new Date(
        new Date(`${day}T00:00:00Z`).getTime() + 14 * 24 * 60 * MINUTE,
      ),
    },
  });

  // An attention still open, and one closed by caja.
  const open = await createEncounter(prisma, {
    siteId,
    practitionerId,
    patientId,
    startedAt: at(7 * 60),
  });
  await createDiagnosis(prisma, open.id, 'J02.9');
  // Its note, still a draft.
  const noteId = randomUUID();
  await prisma.clinicalNote.create({
    data: {
      id: noteId,
      chainId: noteId,
      version: 1,
      encounterId: open.id,
      formCode: '002',
      formVersion: '1',
      status: 'DRAFT',
      content: { motivoConsulta: 'Dolor de garganta' },
      authorId: practitionerId,
    },
  });
  // An issued laboratory order with a critical result (ORD-060): the
  // pending worklist and the critical tray of the site.
  const order = await prisma.serviceOrder.create({
    data: {
      encounterId: open.id,
      siteId,
      orderedById: practitionerId,
      category: 'LABORATORY',
      items: { create: { testCode: 'GLU', testDisplay: 'Glucosa' } },
    },
  });
  await prisma.serviceOrder.update({
    where: { id: order.id },
    data: { status: 'ISSUED' },
  });
  const author = await prisma.practitioner.findUniqueOrThrow({
    where: { id: practitionerId },
    select: { userId: true },
  });
  await prisma.encounterVitals.create({
    data: {
      encounterId: open.id,
      weightKg: '70.000',
      recordedById: author.userId,
    },
  });
  await prisma.medicalCertificate.create({
    data: {
      encounterId: open.id,
      siteId,
      patientId,
      issuedById: practitionerId,
      type: 'ATTENDANCE',
      verificationCode: `V${siteId.slice(-8)}`,
    },
  });
  await prisma.referral.create({
    data: {
      encounterId: open.id,
      patientId,
      issuedById: practitionerId,
      direction: 'REFERRAL',
      reason: 'Valoración por especialidad',
      destinationMspUnicode: '05176',
      destinationName: 'Hospital General de Chone',
    },
  });
  await prisma.diagnosticReport.create({
    data: {
      serviceOrderId: order.id,
      status: 'FINAL',
      conclusion: 'Hiperglucemia',
      issuedAt: at(8 * 60),
      recordedById: author.userId,
      results: {
        create: [
          {
            analyteDisplay: 'Glucosa',
            valueNumeric: '450',
            unit: 'mg/dL',
            referenceLow: '70',
            referenceHigh: '100',
            criticalHigh: '400',
            abnormalFlag: 'CRITICAL_HIGH',
          },
        ],
      },
    },
  });
  await createIssuedPrescription(prisma, {
    siteId,
    prescriberId: practitionerId,
    encounterId: open.id,
    issuedAt: at(7 * 60 + 30),
    items: {
      create: [
        {
          genericName: 'Paracetamol',
          concentration: '500 mg',
          doseText: '1 tableta',
          frequencyText: 'Cada 8 horas',
          durationDays: 3,
          offFormulary: true,
        },
      ],
    },
  });
  const closed = await createEncounter(prisma, {
    siteId,
    practitionerId,
    patientId,
    startedAt: at(6 * 60),
  });
  await createDiagnosis(prisma, closed.id, 'I10.X');
  await closeThroughCashier(prisma, closed.id);
}

/**
 * What caja, the archive and the agenda leave at a site: an authorised
 * invoice with its payment and a closed turn, a credit note, the emitted PDF
 * of the receta, a holiday of the site, a schedule rule and an emergency
 * alert. The invoice and the turn are written as their adapters leave them;
 * the credit note and the PDF go through the API, as the clinic-wide account.
 */
async function cashAndPapersAt(
  app: NestExpressApplication,
  prisma: PrismaClient,
  world: {
    day: ClinicalDate;
    patientId: string;
    practitionerId: string;
    clinicToken: string;
  },
  siteId: string,
  /** The practitioner works at both: one weekday each, never overlapping. */
  weekday: number,
) {
  const { day, patientId, practitionerId, clinicToken } = world;
  const api = () => request(app.getHttpServer());
  const cashier = await prisma.user.findUniqueOrThrow({
    where: { email: 'clinica@clinica.ec' },
  });
  const payer = await prisma.payer.findUniqueOrThrow({
    where: { code: 'PARTICULAR' },
  });
  const priceList = await prisma.priceList.findFirstOrThrow({
    where: { payerId: payer.id },
  });
  const service = await prisma.service.findUniqueOrThrow({
    where: { code: 'CONS-MG-PV' },
  });
  const emissionPoint = await prisma.emissionPoint.create({
    data: { siteId, code: '001', description: 'Caja principal' },
  });
  const account = await prisma.patientAccount.create({
    data: { patientId, siteId, payerId: payer.id, priceListId: priceList.id },
  });
  await prisma.chargeItem.create({
    data: {
      accountId: account.id,
      serviceId: service.id,
      serviceDate: new Date(`${day}T00:00:00Z`),
      unitAmount: 30,
      serviceDisplay: 'Consulta de medicina general',
      taxSriCode: '0',
      taxPercentage: 0,
      status: 'BILLABLE',
      createdById: cashier.id,
    },
  });
  const invoice = await prisma.invoice.create({
    data: {
      accountId: account.id,
      siteId,
      emissionPointId: emissionPoint.id,
      sequential: '000000001',
      buyerIdentificationType: '05',
      buyerIdentification: syntheticCedula(),
      buyerName: 'Guamán Andrade, María José',
      paymentMethod: '01',
      subtotalTaxed: 0,
      subtotalUntaxed: 30,
      taxTotal: 0,
      discountTotal: 0,
      total: 30,
      status: 'ISSUED',
      issuedAt: new Date(),
      issuedById: cashier.id,
    },
  });
  await prisma.chargeItem.updateMany({
    where: { accountId: account.id },
    data: { status: 'BILLED', invoiceId: invoice.id },
  });
  await authoriseVoucher(prisma, invoice.id);
  // The migration's catalogue, unless an earlier file truncated it.
  const method =
    (await prisma.paymentMethod.findFirst({
      where: { sriCode: '01' },
      orderBy: { displayOrder: 'asc' },
    })) ??
    (await prisma.paymentMethod.create({
      data: { name: 'Efectivo', sriCode: '01', displayOrder: 1 },
    }));
  const receivedAt = new Date(Date.now() - 2 * MINUTE);
  await prisma.payment.create({
    data: {
      invoiceId: invoice.id,
      siteId,
      paymentMethodId: method.id,
      amount: 30,
      receivedAt,
      receivedById: cashier.id,
      cashDate: receivedAt,
    },
  });
  // The close goes through the API: its row must add up to the payments.
  const closed = await api()
    .post(`/api/v1/billing/sites/${siteId}/cash-sessions/close`)
    .set('Authorization', `Bearer ${clinicToken}`)
    .send({ declaredCash: '30.00', previousSessionId: null });
  if (closed.status !== 201 && closed.status !== 200) {
    throw new Error(`cash close at ${siteId}: ${closed.status} ${closed.text}`);
  }

  const corrected = await api()
    .post(`/api/v1/billing/sites/${siteId}/invoices/${invoice.id}/credit-notes`)
    .set('Authorization', `Bearer ${clinicToken}`)
    .send({ reasonCode: 'RECEIVER_DATA' });
  if (corrected.status !== 201) {
    throw new Error(
      `credit note at ${siteId}: ${corrected.status} ${corrected.text}`,
    );
  }
  const prescription = await prisma.prescription.findFirstOrThrow({
    where: { siteId },
  });
  const emitted = await api()
    .post('/api/v1/documents/renders')
    .set('Authorization', `Bearer ${clinicToken}`)
    .send({ kind: 'PRESCRIPTION', subjectId: prescription.id });
  if (emitted.status !== 201) {
    throw new Error(`render at ${siteId}: ${emitted.status} ${emitted.text}`);
  }
  const ride = await api()
    .post(`/api/v1/documents/ride/invoices/${invoice.id}`)
    .set('Authorization', `Bearer ${clinicToken}`)
    .send({});
  if (ride.status !== 201) {
    throw new Error(`RIDE at ${siteId}: ${ride.status} ${ride.text}`);
  }

  await prisma.holiday.create({
    data: {
      siteId,
      date: new Date(`${day}T00:00:00Z`),
      name: 'Fiesta de la sede',
    },
  });
  await prisma.practitionerScheduleRule.create({
    data: {
      practitionerId,
      siteId,
      weekday,
      startTime: new Date('1970-01-01T08:00:00Z'), // fecha-fija: hora de pared, la fecha no se usa
      endTime: new Date('1970-01-01T12:00:00Z'), // fecha-fija: hora de pared, la fecha no se usa
      validFrom: new Date(`${day}T00:00:00Z`),
    },
  });
  const entry = await prisma.agendaEntry.findFirstOrThrow({
    where: { siteId, kind: 'APPOINTMENT' },
  });
  // A block of the practitioner's agenda, later in the day.
  await prisma.agendaEntry.create({
    data: {
      kind: 'BLOCK',
      status: 'BLOCKED',
      siteId,
      practitionerId,
      // Hours apart at each site: the practitioner is the same.
      startsAt: new Date(
        entry.startsAt.getTime() + (4 + 3 * weekday) * 60 * MINUTE,
      ),
      endsAt: new Date(
        entry.startsAt.getTime() + (5 + 3 * weekday) * 60 * MINUTE,
      ),
      reason: 'Capacitación',
      createdById: cashier.id,
    },
  });
  // Addressed to the clinic-wide account: an alert reaches its recipient at
  // any site (AG-175), so the shared practitioner would be its owner, and
  // Norte must be a third party to it.
  await prisma.agendaEmergencyAlert.create({
    data: {
      agendaEntryId: entry.id,
      siteId,
      recipientId: cashier.id,
      raisedById: cashier.id,
      alertedAt: new Date(Date.now() - MINUTE),
    },
  });
}

/** Every row of a site, and every row that hangs off one, by the catalogue. */
async function rowsOf(
  prisma: PrismaClient,
  siteId: string,
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const withSite = await prisma.$queryRaw<{ table: string }[]>`
    SELECT c.table_name AS table
      FROM information_schema.columns c
      JOIN information_schema.columns k
        ON k.table_schema = c.table_schema AND k.table_name = c.table_name
       AND k.column_name = 'id'
     WHERE c.table_schema = 'public' AND c.column_name = 'site_id'`;
  for (const { table } of withSite) {
    const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
      `SELECT id::text AS id FROM "${table}" WHERE site_id = $1::uuid`,
      siteId,
    );
    for (const row of rows) found.set(row.id, table);
  }

  // Single-column foreign keys into a table with an `id`, child → parent.
  const links = await prisma.$queryRaw<
    { child: string; column: string; parent: string }[]
  >`
    SELECT cl.relname AS child, a.attname AS column, pl.relname AS parent
      FROM pg_constraint co
      JOIN pg_class cl ON cl.oid = co.conrelid
      JOIN pg_class pl ON pl.oid = co.confrelid
      JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = co.conkey[1]
     WHERE co.contype = 'f' AND array_length(co.conkey, 1) = 1
       AND a.atttypid = 'uuid'::regtype
       AND EXISTS (SELECT 1 FROM information_schema.columns k
                    WHERE k.table_schema = 'public' AND k.table_name = cl.relname
                      AND k.column_name = 'id')`;

  // Until nothing new hangs off what was found. `site` itself is not
  // followed: its children are exactly the `site_id` rows read above.
  for (let grew = true; grew;) {
    grew = false;
    for (const link of links) {
      if (link.parent === 'site') continue;
      const parents = [...found]
        .filter(([, table]) => table === link.parent)
        .map(([id]) => id);
      if (parents.length === 0) continue;
      const rows = await prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id::text AS id FROM "${link.child}" WHERE "${link.column}" = ANY($1::uuid[])`,
        parents,
      );
      for (const row of rows) {
        if (!found.has(row.id)) {
          found.set(row.id, link.child);
          grew = true;
        }
      }
    }
  }
  // The site row itself stays watched: a selector of sites, a report by
  // site or a site's parameters shown to Norte are Sur's too.
  found.set(siteId, 'site');
  return found;
}

/** Builds the app, the two sites with their day, and the three accounts. */
export async function twoSites(
  prisma: PrismaClient,
  options: { split?: boolean } = {},
): Promise<TwoSites> {
  enableBigIntSerialisation();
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
  const app = moduleRef.createNestApplication<NestExpressApplication>({
    bodyParser: false,
  });
  configureApp(app);
  await listenForTests(app);
  const routes = discover(moduleRef);

  // The catalogue, one role that holds all of it, and its two halves.
  await syncAuthorisation(prisma);
  await seedSpecialties(prisma);
  await seedBilling(prisma);
  const roles: [string, string, readonly string[]][] = [
    [ROLE_ALL, 'Todo (pruebas de sede)', PERMISSIONS],
    [
      ROLE_READ,
      'Leer (pruebas de sede)',
      PERMISSIONS.filter((p) => isReadPermission(p)),
    ],
    [
      ROLE_WRITE,
      'Escribir (pruebas de sede)',
      PERMISSIONS.filter((p) => !isReadPermission(p)),
    ],
  ];
  for (const [code, name, permissions] of roles) {
    await prisma.role.create({
      data: {
        code,
        name,
        permissions: {
          create: permissions.map((permissionCode) => ({ permissionCode })),
        },
      },
    });
  }

  const day = clinicalDateOf(new Date(Date.now() - 24 * 60 * MINUTE));
  const norteId = (await createSite(prisma, 'Sede Norte')).id;
  const surId = (await createSite(prisma, 'Sede Sur')).id;
  const patientId = (await createPatient(prisma)).id;

  // D-361: works at both, holds her role only at Norte.
  const practitioner = await createPractitioner(prisma);
  const practitionerId = practitioner.id;
  await linkPractitionerToSite(prisma, practitionerId, norteId, {
    canAttend: true,
  });
  await linkPractitionerToSite(prisma, practitionerId, surId, {
    canAttend: false,
  });

  const world = { day, patientId, practitionerId };
  await aDayAt(prisma, world, norteId, 0);
  await aDayAt(prisma, world, surId, 30);

  const norteToken = await signIn(
    app,
    prisma,
    'norte@clinica.ec',
    [[ROLE_ALL, norteId]],
    practitioner.userId,
  );
  // The clinic-wide account is a practitioner too, at both sites: the
  // control of a clinical write must get past «only a practitioner writes
  // here» to reach the attention it names.
  const colleague = await createPractitioner(prisma);
  for (const siteId of [norteId, surId]) {
    await linkPractitionerToSite(prisma, colleague.id, siteId, {
      canAttend: true,
    });
    await enableAssistant(prisma, siteId);
  }
  const clinicToken = await signIn(
    app,
    prisma,
    'clinica@clinica.ec',
    [[ROLE_ALL, null]],
    colleague.userId,
  );
  // A practitioner too, attending only at Norte: a clinical write at Sur
  // must be refused for the site, not for «you are not a practitioner».
  let splitToken = '';
  if (options.split) {
    const split = await createPractitioner(prisma);
    await linkPractitionerToSite(prisma, split.id, norteId, {
      canAttend: true,
    });
    await linkPractitionerToSite(prisma, split.id, surId, { canAttend: false });
    splitToken = await signIn(
      app,
      prisma,
      'repartida@clinica.ec',
      [
        [ROLE_READ, norteId],
        [ROLE_READ, surId],
        [ROLE_WRITE, norteId],
      ],
      split.userId,
    );
  }
  const admin = await prisma.user.findUniqueOrThrow({
    where: { email: 'clinica@clinica.ec' },
  });
  await seedDocumentTemplates(prisma, admin.id);
  for (const [index, siteId] of [norteId, surId].entries()) {
    await cashAndPapersAt(
      app,
      prisma,
      { ...world, clinicToken },
      siteId,
      index + 1,
    );
  }
  const surRows = await rowsOf(prisma, surId);
  return {
    app,
    prisma,
    routes,
    norteId,
    surId,
    patientId,
    practitionerId,
    day,
    norteToken,
    clinicToken,
    splitToken,
    surRows,
  };
}

export interface JsonSchema {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  minLength?: number;
  pattern?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  items?: JsonSchema;
  minItems?: number;
  default?: unknown;
}

/** The JSON schema of a nestjs-zod DTO class, as its input. */
export function schemaOf(dto: unknown): JsonSchema | undefined {
  const schema = (dto as { schema?: unknown } | undefined)?.schema;
  if (!(schema instanceof z.ZodType)) return undefined;
  return z.toJSONSchema(schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema;
}

/** A value the schema accepts, for a required field. */
export function sample(
  world: Pick<TwoSites, 'day' | 'patientId' | 'practitionerId'>,
  name: string,
  schema: JsonSchema,
  site: string,
): unknown {
  const { day, patientId, practitionerId } = world;
  const options = schema.anyOf ?? schema.oneOf;
  if (options) {
    const first = options.find((option) => option.type !== 'null');
    return first ? sample(world, name, first, site) : undefined;
  }
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (schema.enum?.length) return schema.enum[0];
  if (/site_?id$/i.test(name)) return site;
  if (/(patient|chart)_?id$/i.test(name)) return patientId;
  if (/practitioner_?id$/i.test(name)) return practitionerId;
  if (/year/i.test(name)) return Number(day.slice(0, 4));
  if (/month/i.test(name)) return day.slice(0, 7);
  const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
  if (type === 'integer' || type === 'number') return schema.minimum ?? 1;
  if (type === 'boolean') return false;
  if (type === 'array') {
    return Array.from({ length: Math.max(1, schema.minItems ?? 1) }, () =>
      sample(world, name, schema.items ?? {}, site),
    );
  }
  if (type === 'object') return objectOf(world, schema, site);
  if (schema.format === 'date-time') return new Date().toISOString();
  if (schema.format === 'uuid') return site;
  // A range starts a month before the day of the data.
  if (/^from$|since|start/i.test(name)) {
    return clinicalDateOf(new Date(Date.now() - 30 * 24 * 60 * MINUTE));
  }
  // A range ends today (it includes the day of the data); a date is the day.
  if (/^to$|until|end/i.test(name)) return clinicalDateOf(new Date());
  if (schema.format === 'date' || /date|day/i.test(name)) return day;
  return 'Guamán Pilco, motivo de prueba';
}

/** The required fields of an object schema (and the site one, if any). */
export function objectOf(
  world: Pick<TwoSites, 'day' | 'patientId' | 'practitionerId'>,
  schema: JsonSchema | undefined,
  site: string,
  /** Also the optional `…Id`/`…Ids` fields: a body may name an object in one. */
  { optionalIds = false }: { optionalIds?: boolean } = {},
): Record<string, unknown> {
  const value: Record<string, unknown> = {};
  for (const [name, property] of Object.entries(schema?.properties ?? {})) {
    const wanted =
      schema?.required?.includes(name) ||
      /site_?id$/i.test(name) ||
      (optionalIds && /Ids?$/.test(name));
    if (!wanted) continue;
    value[name] = sample(world, name, property, site);
  }
  return value;
}

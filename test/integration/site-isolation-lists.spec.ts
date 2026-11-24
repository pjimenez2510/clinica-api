import { RequestMethod } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { ModulesContainer } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import { writeFileSync } from 'node:fs';
import request from 'supertest';
import * as z from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { PERMISSIONS } from '../../src/shared/authorisation/permission.catalogue';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import {
  type ClinicalDate,
  clinicalDateOf,
  clinicalDayBounds,
} from '../../src/shared/domain/clinic-time';
import { SITE_SCOPE_KEY } from '../../src/shared/http/auth.decorators';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  closeThroughCashier,
  createDiagnosis,
  createEncounter,
  createIssuedPrescription,
  createPatient,
  createPractitioner,
  createRoom,
  createSite,
  linkPractitionerToSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * AU-070 (D-361 §8, audit M1 and BT-09). ONE SITE DOES NOT SEE ANOTHER'S
 * ROWS, ROUTE BY ROUTE.
 *
 * The site scope lives in the application, in the `where` of each query: there
 * is no row-level security yet (D-361 §8 leaves it for before production), so
 * a query that forgets its filter shows another site's data and nothing in the
 * database stops it. `route-authorisation.spec.ts` proves every route DECLARES
 * how the site is checked; this proves the answers keep to it.
 *
 * HOW. Two sites, Norte and Sur, with the same kinds of rows in each —
 * appointments, a waiting list, attentions with a diagnosis and a receta, a
 * settled account— for ONE shared patient and ONE practitioner who works at
 * both (the D-361 «Ana Torres» case: her role is only at Norte). Two accounts
 * hold a role with EVERY permission of the catalogue: `norte` only at Norte,
 * `clinica` clinic-wide.
 *
 * Every GET route NestJS registered is called — discovered from the module
 * container, never listed by hand, so a new route enters on its own — with
 * its site parameter set to Norte, the shared patient for a patient
 * parameter, and its required query filled from its own DTO. A route whose
 * path names another object (`:encounterId`, `:id`) is the single-object case,
 * which the 404 of each module already covers; it is counted, not called.
 *
 * WHAT FAILS. The answer of `norte` carries an identifier of a row of Sur.
 * The rows of Sur are not listed by hand either: they are every row of every
 * table with a `site_id` at Sur, and every row hanging off one of those by a
 * foreign key, read from the catalogue after the data is written.
 *
 * AND WHAT KEEPS IT HONEST. A route that is clinic-wide on purpose is in
 * `NETWORK`, with its reason; one that cannot be called this way is in
 * `NOT_CALLABLE`, with its reason; every other one must answer 2xx — a 400
 * would prove nothing. The positive control: the `clinica` account, on the
 * same routes, DOES see rows of Sur.
 */
const PASSWORD = 'el caballo come alfalfa';
const MINUTE = 60_000;
const ROLE = 'TODO_PRUEBA_SEDES';

/**
 * Clinic-wide ON PURPOSE. Each entry is a decision someone can read in the
 * diff: the row belongs to the person or to the clinic's configuration, not to
 * the visit at one site.
 */
const NETWORK: Record<string, string> = {};

/** Routes that cannot be exercised by a plain GET with this data. */
const NOT_CALLABLE: Record<string, string> = {
  'LiveEventsController.stream':
    'flujo SSE que no termina; su alcance por sede lo prueban las de avisos en vivo (AU-04x)',
  'HealthController.check':
    'sonda interna sin datos de ninguna sede (AU-067); con el cliente de prueba responde 503',
  'PublicTariffController.onTheWall':
    'tarifario público sin sede ni paciente: 404 mientras no haya publicación',
};

/**
 * A query the DTO alone cannot tell: the ones whose fields are each optional
 * and a refinement asks for one of them.
 */
const QUERIES: Record<string, (today: string) => Record<string, string>> = {
  'AgendaController.dailyAgenda': (today) => ({ date: today }),
};

/**
 * The routes this data reaches: asked for Sur by the clinic-wide account,
 * they answer rows of Sur. Grow it with the data, never shrink it to pass.
 */
const PROVEN_WITH_DATA = [
  'AgendaController.dailyAgenda',
  'AssistantHistoryController.read',
  'BillingController.listAccounts',
  'BoardController.staffBoard',
  'CashDeskController.accounts',
  'EncounterController.history',
  'EncounterController.stillOpen',
  'PatientVitalsController.list',
  'SiteResourcesController.listRooms',
  'WaitlistController.waiting',
];

interface GetRoute {
  route: string;
  path: string;
  siteScope: unknown;
  queryDto: unknown;
}

/** `'agenda/sites/:siteId'` + `'availability'` → `/agenda/sites/:siteId/availability`. */
function joinPath(controller: unknown, handler: unknown): string {
  const segments = [controller, handler]
    .map((part) => (typeof part === 'string' ? part : ''))
    .flatMap((part) => part.split('/'))
    .filter((segment) => segment !== '' && segment !== '/');
  return `/${segments.join('/')}`;
}

/** The DTO class of the `@Query()` parameter, read as NestJS reads it. */
function queryDtoOf(
  controller: new (...args: never[]) => object,
  handlerName: string,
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
    ([key, value]) =>
      key.startsWith(`${RouteParamtypes.QUERY}:`) && value.data === undefined,
  );
  return entry ? (parameters as unknown[])[entry[1].index] : undefined;
}

interface JsonSchema {
  type?: string | string[];
  format?: string;
  enum?: unknown[];
  const?: unknown;
  minimum?: number;
  pattern?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  items?: JsonSchema;
  default?: unknown;
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

describe('AU-070 una sede no ve lo de otra, ruta por ruta', () => {
  const db = useDatabase();
  let app: NestExpressApplication | undefined;
  let prisma: PrismaClient;

  let norteId: string;
  let surId: string;
  let patientId: string;
  let practitionerId: string;
  let today: ClinicalDate;
  let norteToken: string;
  let clinicToken: string;
  let routes: GetRoute[];
  /** Identifiers of rows of Sur, and the table each one is in. */
  let surRows: Map<string, string>;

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

  /** An account holding ROLE at `siteId` (null: everywhere), signed in. */
  async function signIn(
    email: string,
    siteId: string | null,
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
    const role = await prisma.role.findUniqueOrThrow({ where: { code: ROLE } });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId },
    });
    const response = await request(app!.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  /** The same rows at one site: what a day of that site leaves behind. */
  async function aDayAt(siteId: string, minutesOffset: number) {
    const room = await createRoom(prisma, siteId);
    const dayStart = clinicalDayBounds(today).startsAt.getTime();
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
        preferredFrom: new Date(`${today}T00:00:00Z`),
        preferredTo: new Date(`${today}T00:00:00Z`),
      },
    });

    // An attention still open today, and one closed by caja.
    const open = await createEncounter(prisma, {
      siteId,
      practitionerId,
      patientId,
      startedAt: at(7 * 60),
    });
    await createDiagnosis(prisma, open.id, 'J02.9');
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

  /** Every row of Sur, and every row that hangs off one, by the catalogue. */
  async function rowsOf(siteId: string): Promise<Map<string, string>> {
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
    // The site row itself is a name in a selector, not data of a visit.
    found.delete(siteId);
    return found;
  }

  /** A value the schema accepts, for a required query parameter. */
  function sample(name: string, schema: JsonSchema, site: string): unknown {
    const options = schema.anyOf ?? schema.oneOf;
    if (options) {
      const first = options.find((option) => option.type !== 'null');
      return first ? sample(name, first, site) : undefined;
    }
    if (schema.const !== undefined) return schema.const;
    if (schema.default !== undefined) return schema.default;
    if (schema.enum?.length) return schema.enum[0];
    if (/site_?id$/i.test(name)) return site;
    if (/(patient|chart)_?id$/i.test(name)) return patientId;
    if (/practitioner_?id$/i.test(name)) return practitionerId;
    if (/year/i.test(name)) return Number(today.slice(0, 4));
    if (/month/i.test(name)) return today.slice(0, 7);
    const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
    if (type === 'integer' || type === 'number') return schema.minimum ?? 1;
    if (type === 'boolean') return false;
    if (type === 'array') return [sample(name, schema.items ?? {}, site)];
    if (schema.format === 'date-time') return new Date().toISOString();
    if (schema.format === 'uuid') return site;
    // A range ends today and starts a month back; a single day is today.
    if (/^from$|since|start/i.test(name)) {
      return clinicalDateOf(new Date(Date.now() - 30 * 24 * 60 * MINUTE));
    }
    if (schema.format === 'date' || /date|day|^to$|until|end/i.test(name)) {
      return today;
    }
    return 'Guamán';
  }

  /** The required query of a route, from its own DTO. */
  function queryOf(dto: unknown, site: string): Record<string, unknown> {
    const schema = (dto as { schema?: unknown } | undefined)?.schema;
    if (!(schema instanceof z.ZodType)) return {};
    const json = z.toJSONSchema(schema, {
      io: 'input',
      unrepresentable: 'any',
    }) as JsonSchema;
    const query: Record<string, unknown> = {};
    for (const [name, property] of Object.entries(json.properties ?? {})) {
      if (!json.required?.includes(name) && !/site_?id$/i.test(name)) continue;
      query[name] = sample(name, property, site);
    }
    return query;
  }

  /** The URL to call, or why the route is not a list this test can call. */
  function urlOf(
    route: GetRoute,
    site: string,
  ): { url: string } | { skip: string } {
    const segments = route.path.split('/');
    const filled: string[] = [];
    for (const [index, segment] of segments.entries()) {
      if (!segment.startsWith(':')) {
        filled.push(segment);
        continue;
      }
      const name = segment.slice(1);
      const before = segments[index - 1];
      if (/^site(_?id)?$/i.test(name) || before === 'sites') {
        filled.push(site);
      } else if (
        /^(patient|chart)(_?id)?$/i.test(name) ||
        before === 'patients'
      ) {
        filled.push(patientId);
      } else if (/date|day/i.test(name)) {
        filled.push(today);
      } else {
        return { skip: `objeto (${name})` };
      }
    }
    const query = new URLSearchParams();
    const fixed =
      QUERIES[route.route]?.(today) ?? queryOf(route.queryDto, site);
    for (const [name, value] of Object.entries(fixed)) {
      const items: unknown[] = Array.isArray(value) ? value : [value];
      for (const item of items) {
        if (typeof item === 'string') query.append(name, item);
        else if (typeof item === 'number' || typeof item === 'boolean') {
          query.append(name, item.toString());
        }
      }
    }
    if (route.siteScope === 'query' && !query.has('siteId')) {
      query.set('siteId', site);
    }
    const search = query.toString();
    return { url: `/api/v1${filled.join('/')}${search ? `?${search}` : ''}` };
  }

  interface Answer {
    status: number;
    sur: string[];
    error?: string;
  }

  async function call(url: string, token: string): Promise<Answer> {
    try {
      const response = await request(app!.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${token}`)
        .buffer(true)
        .parse((res, done) => {
          let text = '';
          res.setEncoding('latin1');
          res.on('data', (chunk: string) => (text += chunk));
          res.on('end', () => done(null, text));
        })
        .timeout(15_000);
      const text = String(response.body ?? '');
      const sur = [...new Set(text.match(UUID) ?? [])]
        .filter((id) => surRows.has(id))
        .map((id) => `${surRows.get(id)}:${id}`);
      return { status: response.status, sur };
    } catch (error) {
      return { status: 0, sur: [], error: String(error) };
    }
  }

  beforeAll(async () => {
    enableBigIntSerialisation();
    prisma = db();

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

    routes = [];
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
          if (Reflect.getMetadata('method', handler) !== RequestMethod.GET) {
            continue;
          }
          routes.push({
            route: `${metatype.name}.${name}`,
            path: joinPath(Reflect.getMetadata('path', metatype), path),
            siteScope:
              Reflect.getMetadata(SITE_SCOPE_KEY, handler) ??
              Reflect.getMetadata(SITE_SCOPE_KEY, metatype),
            queryDto: queryDtoOf(metatype, name),
          });
        }
      }
    }

    // The catalogue, and one role that holds all of it.
    await syncAuthorisation(prisma);
    await prisma.role.create({
      data: {
        code: ROLE,
        name: 'Todo (pruebas de sede)',
        permissions: {
          create: PERMISSIONS.map((permissionCode) => ({ permissionCode })),
        },
      },
    });

    today = clinicalDateOf(new Date());
    const norte = await createSite(prisma, 'Sede Norte');
    const sur = await createSite(prisma, 'Sede Sur');
    norteId = norte.id;
    surId = sur.id;
    patientId = (await createPatient(prisma)).id;

    // D-361: works at both, holds her role only at Norte.
    const practitioner = await createPractitioner(prisma);
    practitionerId = practitioner.id;
    await linkPractitionerToSite(prisma, practitionerId, norteId);
    await linkPractitionerToSite(prisma, practitionerId, surId, {
      canAttend: false,
    });

    await aDayAt(norteId, 0);
    await aDayAt(surId, 30);

    norteToken = await signIn('norte@clinica.ec', norteId, practitioner.userId);
    clinicToken = await signIn('clinica@clinica.ec', null);
    surRows = await rowsOf(surId);
  }, 120_000);

  afterAll(async () => {
    await closeApp(app);
  });

  it('AU-070 ninguna lista que la cuenta de Norte puede pedir trae filas de Sur', async () => {
    // The walk and the data are real, or everything below passes vacuously.
    expect(routes.length).toBeGreaterThan(100);
    expect(surRows.size).toBeGreaterThan(10);

    const report: string[] = [];
    const leaks: string[] = [];
    const notAnswered: string[] = [];
    const proven: string[] = [];
    let objects = 0;

    for (const route of [...routes].sort((a, b) =>
      a.route.localeCompare(b.route),
    )) {
      if (route.route in NOT_CALLABLE) continue;
      const target = urlOf(route, norteId);
      if ('skip' in target) {
        objects += 1;
        continue;
      }
      // The control: the SAME route, asked for Sur by the clinic-wide account.
      const control = urlOf(route, surId);
      const norte = await call(target.url, norteToken);
      // And Norte naming Sur: the guard's half, refused or empty.
      const asked =
        'url' in control ? await call(control.url, norteToken) : norte;
      const clinic =
        'url' in control ? await call(control.url, clinicToken) : norte;
      report.push(
        `${route.route} ${target.url} → norte ${norte.status} (${norte.sur.length}) · norte en Sur ${asked.status} (${asked.sur.length}) · clínica en Sur ${clinic.status} (${clinic.sur.length})${norte.error ? ` ${norte.error}` : ''}`,
      );
      if (route.route in NETWORK) continue;
      if (norte.status < 200 || norte.status >= 300) {
        notAnswered.push(`${route.route} ${target.url} → ${norte.status}`);
        continue;
      }
      if (norte.sur.length > 0) {
        leaks.push(`${route.route} ${target.url}: ${norte.sur.join(', ')}`);
      }
      if (asked.sur.length > 0 && 'url' in control) {
        leaks.push(`${route.route} ${control.url}: ${asked.sur.join(', ')}`);
      }
      if (clinic.sur.length > 0) proven.push(route.route);
    }

    // The whole walk, for whoever reads why a route is or is not proven.
    const reportPath = process.env.SITE_ISOLATION_REPORT;
    if (reportPath) {
      writeFileSync(
        reportPath,
        [`${objects} rutas de objeto no llamadas`, ...report].join('\n'),
      );
    }

    expect(leaks, 'filas de Sur en una respuesta a Norte').toEqual([]);
    expect(notAnswered, 'rutas sin clasificar que no respondieron 2xx').toEqual(
      [],
    );
    // The positive control: with the same data, these routes DO show Sur to
    // whoever may see it. If one drops out of this list, the walk stopped
    // reaching it (a 4xx, a renamed route, data that no longer lands) and its
    // «nothing from Sur» above stopped meaning anything.
    expect(proven).toEqual(expect.arrayContaining(PROVEN_WITH_DATA));
  }, 600_000);
});

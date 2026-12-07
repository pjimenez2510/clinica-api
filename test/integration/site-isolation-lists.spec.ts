import { RequestMethod } from '@nestjs/common';
import { writeFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import { closeApp } from './setup/http-server';
import {
  objectOf,
  type Route,
  schemaOf,
  type TwoSites,
  twoSites,
} from './setup/two-sites';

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
/**
 * Clinic-wide ON PURPOSE. Each entry is a decision someone can read in the
 * diff: the row belongs to the person or to the clinic's configuration, not to
 * the visit at one site.
 */
const NETWORK: Record<string, string> = {
  'StaffController.listPractitioners':
    'ST-053: la plantilla de toda la clínica (staff:read, global) dice en qué sedes atiende cada profesional; ' +
    'es configuración, no una visita de esa sede',
  'StaffScheduleController.listClinic':
    'ST-053: los horarios de toda la plantilla (staff:read, global); la regla no se solapa entre sedes y quien la arma ve todas',
  'ConfigurationController.listHolidays':
    'CF-060: el calendario de feriados de la clínica (settings:read, global), con el de cada sede; es configuración, no una visita',
};

/**
 * A route whose answer to Norte may NAME Sur's site (its id, nothing of its
 * rows) on purpose. Only the `site` row is excused; any other row of Sur is a
 * leak as anywhere else.
 */
const NAMES_SITE: Record<string, string> = {
  'AuthAdminController.listUsers':
    'AU-077: una cuenta que Norte ve lleva todas sus concesiones, también la de Sur; dice dónde vale su rol y nada de lo que pasa en esa sede',
};

/** Routes that cannot be exercised by a plain GET with this data. */
const NOT_CALLABLE: Record<string, string> = {
  'LiveEventsController.stream':
    'flujo SSE que no termina; su alcance por sede lo prueban las de avisos en vivo (AU-04x)',
  'HealthController.check':
    'sonda interna sin datos de ninguna sede (AU-067); con el cliente de prueba responde 503',
  'PublicTariffController.onTheWall':
    'tarifario público sin sede ni paciente: 404 mientras no haya publicación',
  'DocumentIdentityController.ownSeal':
    'DOC-148: el sello de la propia ficha, sin sede; 404 mientras no suba uno, 403 sin ficha profesional',
  'PractitionerSigningController.mine':
    'el certificado de firma de la propia cuenta, sin sede; 404 mientras la cuenta no suba uno',
  'MetricsController.scrape':
    'AU-087: medición de Prometheus con su propio token, sin filas de ninguna sede; 404 sin METRICS_TOKEN',
};

/**
 * A query the DTO alone cannot tell: the ones whose fields are each optional
 * and a refinement asks for one of them.
 */
const QUERIES: Record<
  string,
  (world: Pick<TwoSites, 'day' | 'practitionerId'>) => Record<string, string>
> = {
  'AgendaCalendarController.dailyAgenda': ({ day }) => ({ date: day }),
  // AG-227: the DTO's range is any; the route admits seven days at most.
  'AgendaCalendarController.availabilities': ({ day, practitionerId }) => ({
    practitionerIds: practitionerId,
    from: day,
    to: day,
  }),
};

/**
 * The routes this data reaches: asked for Sur by the clinic-wide account,
 * they answer rows of Sur. Grow it with the data, never shrink it to pass.
 */
const PROVEN_WITH_DATA = [
  // AU-077 (D-375 §4): the account with roles only at Sur, sown below.
  'AuthAdminController.listUsers',
  'AgendaCalendarController.availability',
  'AgendaCalendarController.availabilities',
  'AgendaCalendarController.dailyAgenda',
  'AgendaMetricsController.noShowRate',
  'AgendaReferenceController.sites',
  'AssistantHistoryController.read',
  'AssistantQualityController.week',
  'BillingController.listAccounts',
  'BillingController.listInvoices',
  'BillingNumberingController.list',
  'BoardController.publicBoard',
  'BoardController.publicSites',
  'BoardController.staffBoard',
  'CashController.closeHistory',
  'CashController.closesOfDay',
  'CashController.openTurn',
  'CashDeskController.accounts',
  'CashDeskController.issuedDocuments',
  'CashReportsController.receivables',
  'CashReviewController.daySummary',
  'CashReviewController.sessions',
  'ConfigurationController.assistantSites',
  'ConfigurationController.getParameters',
  'CreditNoteController.list',
  'DiagnosticReportController.critical',
  'DiagnosticReportController.unmatched',
  'EncounterController.history',
  'EncounterController.stillOpen',
  'OrganizationController.getSite',
  'OrganizationController.listHeldSites',
  'OrganizationController.listSites',
  'PatientVitalsController.list',
  'ServiceOrderController.pending',
  'SiteResourcesController.listEmissionPoints',
  'SiteResourcesController.listRooms',
  'SriVouchersController.monitor',
  'WaitlistController.waiting',
];

/**
 * Called, answered, and NO row of Sur can be in the answer: what they list has
 * no site. Proven by nothing here, and needs nothing.
 */
const SIN_SEDE: Record<string, string> = {
  'AuthAdminController.listPermissions':
    'catálogo o configuración de toda la clínica, sin sede',
  'AuthAdminController.listRoles':
    'catálogo o configuración de toda la clínica, sin sede',
  'BillingCatalogueController.listPayers':
    'catálogo o configuración de toda la clínica, sin sede',
  'BillingCatalogueController.listServices':
    'catálogo o configuración de toda la clínica, sin sede',
  'BillingCatalogueController.taxRates':
    'catálogo o configuración de toda la clínica, sin sede',
  'BillingParametersController.listDiscountLimits':
    'catálogo o configuración de toda la clínica, sin sede',
  'BillingParametersController.listPaymentMethods':
    'catálogo o configuración de toda la clínica, sin sede',
  'BoardController.boardViews':
    'catálogo o configuración de toda la clínica, sin sede',
  'ConfigurationController.recordRetention':
    'catálogo o configuración de toda la clínica, sin sede',
  'DocumentTemplatesController.list':
    'catálogo o configuración de toda la clínica, sin sede',
  'ExamAdministrationController.analytes':
    'catálogo o configuración de toda la clínica, sin sede',
  'ExamCatalogueController.active':
    'catálogo o configuración de toda la clínica, sin sede',
  'IdentityLookupController.settings':
    'catálogo o configuración de toda la clínica, sin sede',
  'LivenessController.ping':
    'catálogo o configuración de toda la clínica, sin sede',
  'NoteTemplateController.current':
    'catálogo o configuración de toda la clínica, sin sede',
  'NoteTemplateController.list':
    'catálogo o configuración de toda la clínica, sin sede',
  'OrganizationController.getEstablishment':
    'catálogo o configuración de toda la clínica, sin sede',
  'PrescriptionController.vocabulary':
    'catálogo o configuración de toda la clínica, sin sede',
  'PrivacyController.noticeVersions':
    'catálogo o configuración de toda la clínica, sin sede',
  'SpecialtiesController.listSpecialties':
    'catálogo o configuración de toda la clínica, sin sede',
  'SriCertificatesController.list':
    'catálogo o configuración de toda la clínica, sin sede',
  'StaffController.listAcessExpiring':
    'catálogo o configuración de toda la clínica, sin sede',
  'TariffPublicationController.overview':
    'catálogo o configuración de toda la clínica, sin sede',
  'PatientAllergyController.list':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'PatientPriorityController.list':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'PatientSexualOrientationController.read':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'PatientsController.byId':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'PatientsController.changeHistory':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'PatientsController.search':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'PrivacyController.authorizationsOf':
    'de la persona y no de una visita: la ficha y lo que cuelga de ella no llevan sede',
  'AssistantVoiceprintController.view': 'de la propia cuenta',
};

/**
 * Called, answered, and NOT YET PROVEN: they can hold rows of Sur, but this
 * data does not reach them, so «nothing from Sur» says nothing. Seeding what
 * they list moves them to `PROVEN_WITH_DATA` — and the test makes that move
 * compulsory, because the two lists must match what the walk finds.
 */
const SIN_DATOS: Record<string, string> = {
  'AgendaUnattendedController.list':
    'AG-220: toda cita sembrada tiene quien la atienda; no hay citas huérfanas en ninguna sede',
  'BillingController.awaitingCheckout':
    'caja: ninguna atención sembrada está dada de alta sin liquidar',
  'CashReportsController.collections':
    'reporte agregado: trae sumas, no identificadores (las fugas sin id quedan fuera de AU-070)',
  'CashReportsController.collectionsCsv':
    'reporte agregado: trae sumas, no identificadores (las fugas sin id quedan fuera de AU-070)',
  'CashReportsController.receivablesCsv':
    'reporte agregado: trae sumas, no identificadores (las fugas sin id quedan fuera de AU-070)',
  'AgendaAlertsController.mine':
    'la bandeja trae sólo alertas de citas en sala o en atención (AG-175), y la cita sembrada está reservada',
  'AgendaCalendarController.duration':
    'agenda: sin llegadas tarde ni duraciones propias sembradas; lo que listan son profesionales, que no llevan sede como fila',
  'AgendaController.walkInPractitioners':
    'agenda: sin llegadas tarde ni duraciones propias sembradas; lo que listan son profesionales, que no llevan sede como fila',
  'AgendaMetricsController.lateArrival':
    'agenda: sin llegadas tarde ni duraciones propias sembradas; lo que listan son profesionales, que no llevan sede como fila',
  'AgendaReferenceController.notBookingPractitioners':
    'agenda: sin llegadas tarde ni duraciones propias sembradas; lo que listan son profesionales, que no llevan sede como fila',
  'AgendaReferenceController.practitioners':
    'agenda: sin llegadas tarde ni duraciones propias sembradas; lo que listan son profesionales, que no llevan sede como fila',
  'VisitSequenceProposalController.proposal':
    'agenda: sin llegadas tarde ni duraciones propias sembradas; lo que listan son profesionales, que no llevan sede como fila',
  'AssistantQualityController.csv':
    'asistente, avisos, órdenes en borrador y correcciones: sin transcripciones, borradores ni informes corregidos sembrados',
  'AssistantTranscriptsController.stored':
    'asistente, avisos, órdenes en borrador y correcciones: sin transcripciones, borradores ni informes corregidos sembrados',
  'DiagnosticReportController.corrections':
    'asistente, avisos, órdenes en borrador y correcciones: sin transcripciones, borradores ni informes corregidos sembrados',
  'NoticesController.list':
    'asistente, avisos, órdenes en borrador y correcciones: sin transcripciones, borradores ni informes corregidos sembrados',
  'ServiceOrderController.staleDrafts':
    'asistente, avisos, órdenes en borrador y correcciones: sin transcripciones, borradores ni informes corregidos sembrados',
  'PatientHistoryController.list':
    'historia, fusiones y privacidad: son de la persona y no llevan sede en el esquema; no hay antecedentes, fusiones ni solicitudes sembradas',
  'PatientMergeController.classifiedWhileMerged':
    'historia, fusiones y privacidad: son de la persona y no llevan sede en el esquema; no hay antecedentes, fusiones ni solicitudes sembradas',
  'PrivacyController.open':
    'historia, fusiones y privacidad: son de la persona y no llevan sede en el esquema; no hay antecedentes, fusiones ni solicitudes sembradas',
  'PrivacyController.pendingCopies':
    'historia, fusiones y privacidad: son de la persona y no llevan sede en el esquema; no hay antecedentes, fusiones ni solicitudes sembradas',
  'PrivacyController.requestsOf':
    'historia, fusiones y privacidad: son de la persona y no llevan sede en el esquema; no hay antecedentes, fusiones ni solicitudes sembradas',
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

describe('AU-070 una sede no ve lo de otra, ruta por ruta', () => {
  const db = useDatabase();
  let world: TwoSites;
  let routes: Route[];

  /** The required query of a route, from its own DTO. */
  function queryOf(dto: unknown, site: string): Record<string, unknown> {
    return objectOf(world, schemaOf(dto), site);
  }

  /** The URL to call, or why the route is not a list this test can call. */
  function urlOf(
    route: Route,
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
        filled.push(world.patientId);
      } else if (/date|day/i.test(name)) {
        filled.push(world.day);
      } else {
        return { skip: `objeto (${name})` };
      }
    }
    const query = new URLSearchParams();
    const fixed =
      QUERIES[route.route]?.(world) ?? queryOf(route.queryDto, site);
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
      const response = await request(world.app.getHttpServer())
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
        .filter((id) => world.surRows.has(id))
        .map((id) => `${world.surRows.get(id)}:${id}`);
      return { status: response.status, sur };
    } catch (error) {
      return { status: 0, sur: [], error: String(error) };
    }
  }

  beforeAll(async () => {
    world = await twoSites(db());
    // AU-077. An account whose only role is at Sur is Sur's staff: the list
    // of accounts keeps it from Norte and shows it to the clinic. It has no
    // `site_id` of its own, so it is added to Sur's rows by hand.
    const surStaff = await world.prisma.user.create({
      data: {
        email: 'solo-sur@clinica.ec',
        passwordHash: 'not-a-real-hash',
        firstName: 'Marta',
        lastName: 'Quiroz',
      },
    });
    const surRole = await world.prisma.role.create({
      data: { code: 'SOLO_SUR_PRUEBA', name: 'Sólo Sur (prueba)' },
    });
    await world.prisma.userRoleGrant.create({
      data: { userId: surStaff.id, roleId: surRole.id, siteId: world.surId },
    });
    world.surRows.set(surStaff.id, 'app_user');
    routes = world.routes.filter((route) => route.method === RequestMethod.GET);
  }, 120_000);

  afterAll(async () => {
    await closeApp(world?.app);
  });

  it('AU-070 ninguna lista que la cuenta de Norte puede pedir trae filas de Sur', async () => {
    // Every exception names a route that exists: a renamed route must not
    // leave its entry behind, silently excusing nothing.
    const names = new Set(routes.map((route) => route.route));
    for (const listed of [
      ...Object.keys(NETWORK),
      ...Object.keys(NAMES_SITE),
      ...Object.keys(NOT_CALLABLE),
      ...Object.keys(QUERIES),
      ...Object.keys(SIN_SEDE),
      ...Object.keys(SIN_DATOS),
      ...PROVEN_WITH_DATA,
    ]) {
      expect(names.has(listed), listed).toBe(true);
    }

    // The walk and the data are real, or everything below passes vacuously.
    expect(routes.length).toBeGreaterThan(100);
    expect(world.surRows.size).toBeGreaterThan(10);

    const report: string[] = [];
    const leaks: string[] = [];
    const notAnswered: string[] = [];
    const proven: string[] = [];
    const unproven: string[] = [];
    let objects = 0;

    for (const route of [...routes].sort((a, b) =>
      a.route.localeCompare(b.route),
    )) {
      if (route.route in NOT_CALLABLE) continue;
      const target = urlOf(route, world.norteId);
      if ('skip' in target) {
        objects += 1;
        continue;
      }
      // The control: the SAME route, asked for Sur by the clinic-wide account.
      const control = urlOf(route, world.surId);
      const norte = await call(target.url, world.norteToken);
      // And Norte naming Sur: the guard's half, refused or empty.
      const asked =
        'url' in control ? await call(control.url, world.norteToken) : norte;
      const clinic =
        'url' in control ? await call(control.url, world.clinicToken) : norte;
      report.push(
        `${route.route} ${target.url} → norte ${norte.status} (${norte.sur.length}) · norte en Sur ${asked.status} (${asked.sur.length}) · clínica en Sur ${clinic.status} (${clinic.sur.length})${norte.error ? ` ${norte.error}` : ''}`,
      );
      if (route.route in NETWORK) continue;
      if (norte.status < 200 || norte.status >= 300) {
        notAnswered.push(`${route.route} ${target.url} → ${norte.status}`);
        continue;
      }
      const shown = norte.sur.filter(
        (row) => !(route.route in NAMES_SITE && row.startsWith('site:')),
      );
      if (shown.length > 0) {
        leaks.push(`${route.route} ${target.url}: ${shown.join(', ')}`);
      }
      // Norte naming Sur: a refusal echoes the URL it was given, and that URL
      // holds Sur's id, so only an ANSWER counts, and the site Norte named is
      // not a row it was shown.
      const answeredSur = asked.sur.filter(
        (row) => row !== `site:${world.surId}`,
      );
      if (
        'url' in control &&
        asked.status >= 200 &&
        asked.status < 300 &&
        answeredSur.length > 0
      ) {
        leaks.push(`${route.route} ${control.url}: ${answeredSur.join(', ')}`);
      }
      if (clinic.sur.length > 0) proven.push(route.route);
      else unproven.push(route.route);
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
    expect(proven.sort()).toEqual([...PROVEN_WITH_DATA].sort());
    // And what is not proven is exactly what is written down as such.
    expect(unproven.sort()).toEqual(
      [...Object.keys(SIN_SEDE), ...Object.keys(SIN_DATOS)].sort(),
    );
  }, 600_000);
});

/**
 * ORD-195. The paper report's cedula travels in the body of a POST, which the
 * walk above (GETs) never calls. Its own world: the database is emptied after
 * every test.
 */
describe('AU-070 la cola por la cédula del papel, en el cuerpo', () => {
  const db = useDatabase();
  let world: TwoSites;

  beforeAll(async () => {
    world = await twoSites(db());
  }, 120_000);

  afterAll(async () => {
    await closeApp(world?.app);
  });

  it('AU-070 ORD-195 la cola por la cédula del papel (POST, fuera del recorrido de GET) no trae a Norte las órdenes de Sur de la misma persona', async () => {
    // La persona compartida tiene una orden pendiente en cada sede.
    const cedula = '0912345675';
    await world.prisma.patientIdentifier.create({
      data: { patientId: world.patientId, type: 'CEDULA', value: cedula },
    });
    const ask = async (token: string) => {
      const response = await request(world.app.getHttpServer())
        .post('/api/v1/orders/pending/by-cedula')
        .set('Authorization', `Bearer ${token}`)
        .send({ cedula })
        .expect(200);
      const text = JSON.stringify(response.body);
      return {
        items: (response.body as { items: { siteId: string }[] }).items,
        sur: [...new Set(text.match(UUID) ?? [])].filter((id) =>
          world.surRows.has(id),
        ),
      };
    };

    const norte = await ask(world.norteToken);
    expect(norte.items.length).toBeGreaterThan(0);
    expect(norte.items.every((item) => item.siteId === world.norteId)).toBe(
      true,
    );
    expect(norte.sur).toEqual([]);

    // Control positivo: quien tiene toda la clínica sí ve la de Sur.
    const clinic = await ask(world.clinicToken);
    expect(clinic.items.some((item) => item.siteId === world.surId)).toBe(true);
    expect(clinic.sur.length).toBeGreaterThan(0);
  });
});

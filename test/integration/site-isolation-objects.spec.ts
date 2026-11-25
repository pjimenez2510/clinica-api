import { RequestMethod } from '@nestjs/common';
import { writeFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { useDatabase } from './setup/database';
import { closeApp } from './setup/http-server';
import {
  isReadPermission,
  objectOf,
  type Route,
  schemaOf,
  type TwoSites,
  twoSites,
} from './setup/two-sites';

/**
 * AU-072, AU-073 (OWASP API1:2023, BOLA; D-361 §8). AN ID OF ANOTHER SITE
 * NEITHER READS NOR CHANGES ANYTHING.
 *
 * AU-070 walks the lists. This walks everything else: every route NestJS
 * registered that receives the identifier of an object —in its path or in its
 * body— is called with the identifier of a row of Sur by an account that
 * holds every permission only at Norte. The answer must be 403 or 404 and the
 * database must be exactly as it was (a digest of every table, before and
 * after each call).
 *
 * WHICH ID. The rows of Sur are read from the catalogue (`two-sites.ts`), so
 * each table has its Sur rows. A path parameter is matched to its table by its
 * name (`encounterId` → `encounter`) or by the segment before it
 * (`/service-orders/:id` → `service_order`); `PARAM_TABLES` says the rest. A
 * child is picked among the Sur rows that point at the parent already chosen,
 * so `/encounters/:encounterId/diagnoses/:diagnosisId` asks for a diagnosis OF
 * that attention. A body is filled from its DTO, its `…Id` fields resolved the
 * same way and its `siteId` set to Sur.
 *
 * WHAT KEEPS IT HONEST.
 *   - The positive control: the clinic-wide account, with the SAME url and
 *     body, reaches the object (anything but 401/403/404). A refusal that the
 *     clinic-wide account also gets says nothing, and the route must be in
 *     `SIN_CONTROL` with its reason.
 *   - A route whose call names nothing of Sur (only the person, a catalogue,
 *     the configuration) is network on purpose: each table it names must be
 *     in `NETWORK_TABLES` with its reason.
 *   - A route Norte is not refused on (a 400 before the site is checked, a
 *     file upload) is in `NOT_REFUSED` with its reason; one that answered 2xx
 *     or changed the database is a leak, whatever the lists say.
 *   - Every list must match what the walk finds, so a new route enters on its
 *     own and a route that becomes proven must move.
 *
 * AU-073. A third account, `split`, reads (`*:read`) at both sites and writes
 * only at Norte. Every write it sends with an id of Sur is refused the same
 * way, and nothing changes; a read of the same object is answered.
 */

/** Tables an id of which is network on purpose: they carry no site. */
const NETWORK_TABLES: Record<string, string> = {
  'sin objeto':
    'escritura sin id de objeto ni de sede en la ruta ni en el cuerpo: la cubre la comprobación de permiso',
  patient:
    'la ficha es de la persona en toda la red (D-361); lo de la visita cuelga de la atención, que sí lleva sede',
  patient_allergy:
    'las alergias son de red por seguridad del paciente (D-361 §4)',
  patient_history:
    'los antecedentes son de la persona; D-361 §4 los abre en las sedes donde tiene cita o atención (criterio PA-055), y aquí la tiene en las dos',
  patient_priority_group:
    'el grupo prioritario es de la persona, no de una visita',
  patient_authorization:
    'las autorizaciones de tratamiento de datos son del titular (LOPDP), no de una sede',
  data_subject_request:
    'las solicitudes del titular (LOPDP) son de la persona; no llevan sede en el esquema',
  app_user:
    'administración de cuentas de toda la clínica (user:read/user:manage, global); la sede va en cada concesión',
  role: 'catálogo de roles de toda la clínica',
  practitioner:
    'la ficha del profesional es de toda la clínica (ST-053); dónde atiende lo dice practitioner_site',
  establishment: 'el establecimiento es uno para toda la clínica',
  specialty: 'catálogo de especialidades de toda la clínica',
  service: 'catálogo de prestaciones de toda la clínica (ADR-013)',
  payer: 'catálogo de pagadores de toda la clínica',
  payment_method: 'catálogo de medios de pago de toda la clínica',
  catalog_concept: 'catálogos oficiales (CIE-10, CNMB…), sin sede',
  analyte_definition: 'catálogo de analitos de toda la clínica',
};

/** A parameter name whose table the name alone does not tell. */
const PARAM_NAMES: Record<string, string> = {
  entryId: 'agenda_entry',
  releasedEntryId: 'agenda_entry',
  alertId: 'agenda_emergency_alert',
  accountId: 'patient_account',
  orderId: 'service_order',
  suggestionId: 'ai_suggestion',
  requestId: 'data_subject_request',
  voucherId: 'electronic_voucher',
  resultId: 'observation_result',
  noteId: 'clinical_note',
  diagnosisId: 'encounter_diagnosis',
  procedureId: 'encounter_procedure',
  renderId: 'document_render',
  historyId: 'patient_history',
  allergyId: 'patient_allergy',
  certificateId: 'medical_certificate',
  analyteId: 'analyte_definition',
  sessionId: 'cash_session',
  ruleId: 'practitioner_schedule_rule',
  reportId: 'diagnostic_report',
  recordId: 'patient_priority_group',
  authorizationId: 'patient_authorization',
  chargeId: 'charge_item',
  noticeId: 'critical_result_notice',
  itemId: 'service_order_item',
  consentId: 'procedure_consent',
  interconsultationId: 'interconsultation',
  publicationId: 'tariff_publication',
};

/** A path parameter whose table the route alone tells. Key: `Controller.handler:param`. */
const PARAM_TABLES: Record<string, string> = {
  'AttendanceImpactController.previewAttendanceImpact:id': 'app_user',
  'AuthAdminController.activateUser:id': 'app_user',
  'AuthAdminController.deactivateUser:id': 'app_user',
  'AuthAdminController.getUser:id': 'app_user',
  'AuthAdminController.listUserRoles:id': 'app_user',
  'AuthAdminController.replaceUserRoles:id': 'app_user',
  'AuthAdminController.resendInvitation:id': 'app_user',
  'AuthAdminController.resetUserMfa:id': 'app_user',
  'AuthAdminController.updateUser:id': 'app_user',
  'CatalogsController.byId:id': 'catalog_concept',
  'CatalogsController.children:id': 'catalog_concept',
  'SiteResourcesController.deleteRoom:id': 'site_room',
  'SiteResourcesController.updateRoom:id': 'site_room',
  'DocumentsController.history:subjectId': 'prescription',
  'WaitlistController.convert:entryId': 'waitlist_entry',
  'WaitlistController.editLastContact:entryId': 'waitlist_entry',
  'WaitlistController.recordContact:entryId': 'waitlist_entry',
};

/** A path parameter that is not an id. Key: `Controller.handler:param`. */
const PARAM_VALUES: Record<string, string> = {
  'AssistantTranscriptSpeakerController.consultation:startMs': '0',
  'AssistantTranscriptSpeakerController.preparationLine:startMs': '0',
  'CatalogsController.byCode:system': 'CIE10',
  'CatalogsController.byCode:code': 'J02.9',
  'CatalogsController.roots:system': 'CIE10',
  'CatalogsController.search:system': 'CIE10',
  'DocumentsController.history:kind': 'PRESCRIPTION',
  'SriVouchersController.xml:kind': 'firmado',
  'BillingNumberingController.fix:documentType': '01',
};

/**
 * A body the DTO accepts, where the one built from it does not: merged over
 * it. Without one, a 422 of the DTO answers before the site is looked at, and
 * the call proves nothing.
 */
const BODIES: Record<string, (ids: { exam: string }) => object> = {
  'ClinicalCodingController.correctEncounterCoding': () => ({
    careModality: 'MORBIDITY',
  }),
  'ClinicalCodingController.editDiagnosis': () => ({ certainty: 'DEFINITIVE' }),
  'ClinicalNoteController.draft': () => ({ formCode: '002', content: {} }),
  'DentalIndexController.recordDentalIndex': () => ({ extracted: 0 }),
  'EncounterOrderController.place': ({ exam }) => ({
    items: [{ serviceId: exam }],
  }),
  'ServiceOrderController.rewrite': ({ exam }) => ({
    items: [{ serviceId: exam }],
  }),
  'EncounterPrescriptionsController.compose': () => ({
    items: [PRESCRIPTION_LINE],
  }),
  'PrescriptionController.rewrite': () => ({ items: [PRESCRIPTION_LINE] }),
  'ProgramBlocksController.recordVaccination': () => ({
    doses: [{ code: '1', dose: 'FIRST' }],
  }),
  'ReferralController.issueReferral': () => ({
    destination: { mspUnicode: '05176', name: 'Hospital General de Chone' },
  }),
  'SiteResourcesController.updateEmissionPoint': () => ({
    description: 'Caja de prueba',
  }),
  'SiteResourcesController.updateRoom': () => ({ name: 'Consultorio 9' }),
  'SriVouchersController.resend': () => ({ email: 'caja@example.com' }),
  'StaffScheduleController.create': () => ({
    startTime: '14:00',
    endTime: '18:00',
  }),
};

const PRESCRIPTION_LINE = {
  genericName: 'Paracetamol',
  dosageForm: 'TABLET',
  concentration: '500 mg',
  routeCode: 'ORAL',
  quantity: 1,
  doseAmount: 1,
  doseUnit: 'TABLET',
  frequency: 'EVERY_8_HOURS',
  durationDays: 3,
};

/** Hangs off a site, and this data has no row of it at Sur: why. */
const SIN_DATOS: Record<string, string> = {
  'AssistantChartController.accept':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantChartController.discard':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantDiagnosisController.accept':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantDiagnosisController.discard':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantNoteDraftController.accept':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantNoteDraftController.discard':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantNoteQuestionsController.discard':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantOrdersController.discard':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'AssistantPrescriptionController.discard':
    'asistente: sin sugerencias, transcripciones ni borradores sembrados en Sur',
  'BillingCatalogueController.correctPrice':
    'tarifario: sin listas de precios por sede ni precios sembrados en Sur',
  'TariffPublicationController.find': 'tarifario: sin publicaciones sembradas',
  'ClinicalCodingController.editProcedure':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ClinicalCodingController.procedureVersions':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ClinicalCodingController.restoreProcedure':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ClinicalCodingController.retractProcedure':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ProcedureConsentController.revoke':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'DiagnosticReportController.editNotice':
    'resultado crítico sin aviso registrado (ORD-060) en Sur',
  'DiagnosticReportController.noticeVersions':
    'resultado crítico sin aviso registrado (ORD-060) en Sur',
  'ReferralController.cancelInterconsultation':
    'sin interconsultas sembradas en Sur',
};

/** Routes that cannot be exercised by one call with this data. */
const NOT_CALLABLE: Record<string, string> = {
  'AuthController.checkCredential':
    'pública: comprueba un enlace de invitación por su token, sin sesión ni sede',
  'DocumentVerificationController.verify':
    'pública: verifica un documento impreso por su código (DOC-0xx), sin sesión ni sede',
  'LiveEventsController.stream':
    'flujo SSE que no termina; su alcance por sede lo prueban las de avisos en vivo (AU-04x)',
};

/** Norte is not refused (403/404) and nothing leaked: why. */
const NOT_REFUSED: Record<string, string> = {};

/** Refused to Norte, but the clinic-wide account is refused too: why. */
const SIN_CONTROL: Record<string, string> = {
  'AgendaController.editBlock':
    'la entrada de agenda sembrada es una cita, no un bloqueo',
  'AgendaController.releaseBlock':
    'la entrada de agenda sembrada es una cita, no un bloqueo',
  'AgendaController.restoreBlock':
    'la entrada de agenda sembrada es una cita, no un bloqueo',
  'ArrivalReferralController.read': 'la cita sembrada llega sin referencia',
  'ArrivalReferralController.sheet': 'la cita sembrada llega sin referencia',
  'AssistantConsultationVitalsController.read':
    'sin signos dictados al asistente en la atención de Sur',
  'AssistantTranscriptSpeakerController.preparationLine':
    'sin transcripción de la preparación en la atención de Sur',
  'BillingController.issueInvoice':
    'la cuenta elegida de Sur ya está facturada; emitir otra factura no la encuentra abierta',
  'BillingController.previewRepricing':
    'el cuerpo de prueba nombra un pagador que no existe',
  'ClinicalCodingController.restoreDiagnosis':
    'el diagnóstico sembrado no está retirado',
  'ConfigurationController.unmarkHolidayWorkedBy':
    'el feriado sembrado no tiene a nadie marcado como trabajado',
  'DocumentsController.clinicalForm':
    'la nota sembrada no es de una referencia ni interconsulta (formularios 053/007)',
  'DocumentsController.patientInstructions':
    'sin indicaciones al paciente entregadas en la atención de Sur',
  'EncounterExitController.holdByEntry':
    'la cita sembrada no tiene atención en curso',
  'EncounterExitController.resumeByEntry':
    'la cita sembrada no tiene atención en curso',
  'InvoiceDocumentsController.content':
    'el documento elegido es el PDF de la receta, no un RIDE',
  'InvoiceDocumentsController.metadata':
    'el documento elegido es el PDF de la receta, no un RIDE',
  'WaitlistController.convert':
    'el cuerpo de prueba no nombra una cita liberada de Sur',
};

/**
 * A 403 that is not about the site: the object was read, and the rule that
 * refused is about who wrote it. For the control, it counts as reaching it.
 */
const AUTHOR_RULES = new Set([
  'ORDER_DRAFT_OF_ANOTHER_PRACTITIONER',
  'ORDER_OF_ANOTHER_PRACTITIONER',
  'PRESCRIPTION_DRAFT_OF_ANOTHER_PRESCRIBER',
  'PRESCRIPTION_OF_ANOTHER_PRESCRIBER',
  'CRITICAL_NOTICE_OF_ANOTHER_USER',
  'ASSISTANT_NOT_ENCOUNTER_OWNER',
]);

/**
 * A write the split account is refused at Sur for something other than the
 * site (the order is another practitioner's): why it cannot prove AU-073.
 */
const SPLIT_NOT_PROVEN: Record<string, string> = {};

/** A refusal about the actor, not the site. */
const NOT_ABOUT_THE_SITE =
  /_PROFILE_REQUIRED$|_OF_ANOTHER_|NOT_ENCOUNTER_OWNER$/;

/** Read at Sur by the clinic-wide account and not by the split one: why. */
const SPLIT_CANNOT_READ: Record<string, string> = {
  'CashController.closeDetail':
    'BI-324: sólo el cierre propio, y el sembrado es de la cuenta de toda la clínica',
};

/** Statuses that mean «you do not reach this object». */
const REFUSED = new Set([403, 404]);
const UNREACHED = new Set([401, 403, 404]);

/** An id no row has: for a network parameter this data has no row of. */
const NO_ROW = '00000000-0000-7000-8000-000000000000';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Call {
  route: Route;
  url: string;
  body?: unknown;
  /** The tables of Sur this call names. */
  sur: string[];
}

interface Answer {
  status: number;
  /** The problem's `code`, when there is one. */
  code?: string;
  changed: string[];
  error?: string;
}

const METHODS: Partial<
  Record<RequestMethod, 'get' | 'post' | 'put' | 'patch' | 'delete'>
> = {
  [RequestMethod.GET]: 'get',
  [RequestMethod.POST]: 'post',
  [RequestMethod.PUT]: 'put',
  [RequestMethod.PATCH]: 'patch',
  [RequestMethod.DELETE]: 'delete',
};

describe('AU-072 una ruta de objeto o una escritura con el id de otra sede no lee ni cambia nada', () => {
  const db = useDatabase();
  let world: TwoSites;
  let tables: Set<string>;
  /** Sur rows by table. */
  let surByTable: Map<string, string[]>;
  /** One row of each network table, for its parameters. */
  let anyRow: Map<string, string>;
  let digestSql: string;
  /** A laboratory exam in force, for the order bodies. */
  let examId: string;
  /** Tables with a `site_id`: an id of one is never network. */
  let siteTables: Set<string>;

  /** `service-orders` → `service_order`; `encounterId` → `encounter`. */
  function tableNamed(word: string): string | undefined {
    const snake = word
      .replace(/Id$/, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/-/g, '_')
      .toLowerCase();
    const candidates = [
      snake,
      snake.replace(/ies$/, 'y'),
      snake.replace(/ses$/, 'sis'),
      snake.replace(/es$/, ''),
      snake.replace(/s$/, ''),
    ];
    return candidates.find((candidate) => tables.has(candidate));
  }

  function tableOfParam(
    route: Route,
    name: string,
    before: string | undefined,
  ) {
    const key = `${route.route}:${name}`;
    if (key in PARAM_TABLES) return PARAM_TABLES[key];
    if (/^site(_?id)?$/i.test(name) || before === 'sites') return 'site';
    if (/^(patient|chart)(_?id)?$/i.test(name) || before === 'patients') {
      return 'patient';
    }
    if (name in PARAM_NAMES) return PARAM_NAMES[name];
    if (name !== 'id') {
      const own = tableNamed(name);
      if (own) return own;
    }
    return before ? tableNamed(before) : undefined;
  }

  /** A Sur row of `table`, a child of `parent` when one is. */
  async function surRowOf(
    table: string,
    parents: string[],
  ): Promise<string | undefined> {
    const rows = surByTable.get(table) ?? [];
    for (const parent of [...parents].reverse()) {
      const children = await world.prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id::text AS id FROM "${table}" t
          WHERE id = ANY($1::uuid[]) AND to_jsonb(t)::text LIKE $2`,
        rows,
        `%${parent}%`,
      );
      if (children[0]) return children[0].id;
    }
    return rows[0];
  }

  /** The call that names Sur, or why this route has none. */
  async function callOf(route: Route): Promise<Call | { skip: string }> {
    const segments = route.path.split('/');
    const filled: string[] = [];
    const chosen: string[] = [];
    const sur = new Set<string>();
    const named = new Set<string>();
    for (const [index, segment] of segments.entries()) {
      if (!segment.startsWith(':')) {
        filled.push(segment);
        continue;
      }
      const name = segment.slice(1);
      const value = PARAM_VALUES[`${route.route}:${name}`];
      if (value !== undefined) {
        filled.push(value);
        continue;
      }
      if (/date|day/i.test(name)) {
        filled.push(world.day);
        continue;
      }
      const table = tableOfParam(route, name, segments[index - 1]);
      if (!table) return { skip: `sin tabla para :${name}` };
      named.add(table);
      if (table === 'site') {
        filled.push(world.surId);
        sur.add('site');
        continue;
      }
      if (surByTable.has(table) || siteTables.has(table)) {
        const id = await surRowOf(table, chosen);
        if (!id) return { skip: `sin fila de Sur en ${table}` };
        filled.push(id);
        chosen.push(id);
        sur.add(table);
        continue;
      }
      // A network row this data lacks: any id names nothing of Sur.
      const id =
        table === 'patient' ? world.patientId : (anyRow.get(table) ?? NO_ROW);
      filled.push(id);
      chosen.push(id);
    }

    let body: unknown;
    if (
      route.method !== RequestMethod.GET &&
      route.method !== RequestMethod.DELETE
    ) {
      body = {
        ...objectOf(world, schemaOf(route.bodyDto), world.surId),
        ...BODIES[route.route]?.({ exam: examId }),
      };
      body = await withSurIds(body, chosen, sur);
    }
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries(
      objectOf(world, schemaOf(route.queryDto), world.surId),
    )) {
      if (typeof value === 'string') query.append(name, value);
      else if (typeof value === 'number' || typeof value === 'boolean') {
        query.append(name, value.toString());
      }
    }
    if (query.has('siteId') || query.has('site_id')) sur.add('site');
    const search = query.toString();
    if (sur.size === 0) {
      return { skip: `red: ${[...named].sort().join(', ') || 'sin objeto'}` };
    }
    return {
      route,
      url: `/api/v1${filled.join('/')}${search ? `?${search}` : ''}`,
      body,
      sur: [...sur].sort(),
    };
  }

  /** The `…Id` fields of a body, pointed at rows of Sur. */
  async function withSurIds(
    value: unknown,
    parents: string[],
    sur: Set<string>,
  ): Promise<unknown> {
    if (Array.isArray(value)) {
      return Promise.all(value.map((item) => withSurIds(item, parents, sur)));
    }
    if (typeof value !== 'object' || value === null) return value;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      if (
        typeof field === 'string' &&
        /Id$/.test(key) &&
        // Generated ids only (`sample` fills a uuid with the site): one a
        // body in BODIES names on purpose is kept.
        field === world.surId &&
        UUID_RE.test(field)
      ) {
        if (/^siteId$/.test(key)) {
          out[key] = world.surId;
          sur.add('site');
          continue;
        }
        const table = tableNamed(key);
        if (table && surByTable.has(table)) {
          const id = await surRowOf(table, parents);
          if (id) {
            out[key] = id;
            sur.add(table);
            continue;
          }
        }
        if (table === 'patient') {
          out[key] = world.patientId;
          continue;
        }
        out[key] = (table && anyRow.get(table)) ?? field;
        continue;
      }
      out[key] = await withSurIds(field, parents, sur);
    }
    return out;
  }

  /** A digest of every table: what «nothing changed» is checked against. */
  async function digest(): Promise<Map<string, string>> {
    const rows =
      await world.prisma.$queryRawUnsafe<{ t: string; h: string }[]>(digestSql);
    return new Map(rows.map((row) => [row.t, row.h]));
  }

  async function send(call: Call, token: string): Promise<Answer> {
    const before = await digest();
    let status = 0;
    let error: string | undefined;
    let code: string | undefined;
    try {
      const method = METHODS[call.route.method] ?? 'get';
      let pending = request(world.app.getHttpServer())
        [method](call.url)
        .set('Authorization', `Bearer ${token}`)
        // A revision, so a write that asks for one (EN-281) reaches its object.
        .set('If-Match', '"1"')
        .timeout(15_000);
      if (call.body !== undefined) pending = pending.send(call.body as object);
      const response = await pending;
      status = response.status;
      // `application/problem+json` is not parsed by supertest.
      let body: unknown = response.body;
      if (
        (typeof body !== 'object' || body === null || !('code' in body)) &&
        response.text?.startsWith('{')
      ) {
        body = JSON.parse(response.text) as unknown;
      }
      if (typeof body === 'object' && body !== null && 'code' in body) {
        code = String(body.code);
        if (status === 422 && 'errors' in body) {
          code += ` ${JSON.stringify(body.errors)} con ${JSON.stringify(call.body)}`;
        }
      }
    } catch (caught) {
      error = String(caught);
    }
    const after = await digest();
    const changed = [...after]
      .filter(([table, hash]) => before.get(table) !== hash)
      .map(([table]) => table);
    return { status, code, changed, error };
  }

  beforeAll(async () => {
    world = await twoSites(db(), { split: true });
    const all = await world.prisma.$queryRaw<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables
       WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    tables = new Set(all.map((row) => row.name));
    const [exam] = await world.prisma.$queryRaw<{ id: string }[]>`
      SELECT s.id::text AS id FROM service s
        JOIN service_exam e ON e.service_id = s.id
       WHERE s.active AND s.kind = 'LAB_EXAM'
       ORDER BY s.code LIMIT 1`;
    examId = exam!.id;
    const withSite = await world.prisma.$queryRaw<{ name: string }[]>`
      SELECT table_name AS name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'site_id'`;
    siteTables = new Set(withSite.map((row) => row.name));
    // And what hangs off one of them by a NOT NULL foreign key: an attention's
    // note is of the attention's site even before there is a note.
    const links = await world.prisma.$queryRaw<
      { child: string; parent: string }[]
    >`
      SELECT cl.relname AS child, pl.relname AS parent
        FROM pg_constraint co
        JOIN pg_class cl ON cl.oid = co.conrelid
        JOIN pg_class pl ON pl.oid = co.confrelid
        JOIN pg_namespace n ON n.oid = cl.relnamespace AND n.nspname = 'public'
        JOIN pg_attribute a ON a.attrelid = co.conrelid AND a.attnum = co.conkey[1]
       WHERE co.contype = 'f' AND array_length(co.conkey, 1) = 1 AND a.attnotnull`;
    for (let grew = true; grew;) {
      grew = false;
      for (const { child, parent } of links) {
        if (parent === 'site' || !siteTables.has(parent)) continue;
        if (siteTables.has(child)) continue;
        siteTables.add(child);
        grew = true;
      }
    }
    surByTable = new Map();
    for (const [id, table] of world.surRows) {
      surByTable.set(table, [...(surByTable.get(table) ?? []), id]);
    }
    anyRow = new Map();
    for (const table of tables) {
      if (surByTable.has(table)) continue;
      const hasId = await world.prisma
        .$queryRawUnsafe<{ id: string }[]>(
          `SELECT id::text AS id FROM "${table}"
          WHERE EXISTS (SELECT 1 FROM information_schema.columns
                         WHERE table_schema = 'public' AND table_name = $1 AND column_name = 'id')
          LIMIT 1`,
          table,
        )
        .catch(() => []);
      if (hasId[0]) anyRow.set(table, hasId[0].id);
    }
    // `access_audit` is checked apart: a read the split account may do writes
    // its row after answering, and it would land in Norte's next call.
    digestSql = [...tables]
      .filter((table) => table !== 'access_audit')
      .sort()
      .map(
        (table) =>
          `SELECT '${table}' AS t, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS h FROM "${table}" x`,
      )
      .join(' UNION ALL ');
  }, 180_000);

  afterAll(async () => {
    await closeApp(world?.app);
  });

  it('AU-072 AU-073 ninguna ruta con el id de una fila de Sur responde ni cambia nada a quien no tiene Sur', async () => {
    const names = new Set(world.routes.map((route) => route.route));
    for (const listed of [
      ...Object.keys(NOT_CALLABLE),
      ...Object.keys(NOT_REFUSED),
      ...Object.keys(SIN_CONTROL),
      ...Object.keys(SIN_DATOS),
      ...Object.keys(BODIES),
      ...Object.keys(SPLIT_CANNOT_READ),
      ...Object.keys(SPLIT_NOT_PROVEN),
      ...Object.keys(PARAM_TABLES).map((key) => key.split(':')[0] ?? key),
      ...Object.keys(PARAM_VALUES).map((key) => key.split(':')[0] ?? key),
    ]) {
      expect(names.has(listed), listed).toBe(true);
    }
    expect(world.surRows.size).toBeGreaterThan(10);

    // What names an object: a path parameter other than the date, or a write
    // (whose body may name one).
    const candidates = world.routes.filter(
      (route) =>
        !(route.route in NOT_CALLABLE) &&
        route.method in METHODS &&
        (route.method !== RequestMethod.GET ||
          route.path
            .split('/')
            .some((s) => s.startsWith(':') && !/date|day/i.test(s))),
    );
    expect(candidates.length).toBeGreaterThan(200);

    const calls: Call[] = [];
    const network = new Map<string, string[]>();
    const unresolved: string[] = [];
    const noData: string[] = [];
    for (const route of candidates) {
      const call = await callOf(route);
      if ('skip' in call) {
        if (call.skip.startsWith('sin fila de Sur')) noData.push(route.route);
        else if (call.skip.startsWith('red: ')) {
          for (const table of call.skip.slice(5).split(', ')) {
            network.set(table, [...(network.get(table) ?? []), route.route]);
          }
        } else unresolved.push(`${route.route} ${route.path}: ${call.skip}`);
        continue;
      }
      calls.push(call);
    }

    const report: string[] = [];
    const leaks: string[] = [];
    const notRefused: string[] = [];
    const splitLeaks: string[] = [];
    const splitReadRefused = new Map<string, number>();
    const splitNotRefused: string[] = [];
    const norte = new Map<string, Answer>();
    const walkStart = new Date();

    // Norte and the split account first: the database must not move.
    for (const call of calls) {
      const answer = await send(call, world.norteToken);
      norte.set(call.route.route, answer);
      if (
        answer.changed.length > 0 ||
        (answer.status >= 200 && answer.status < 300)
      ) {
        leaks.push(
          `${call.route.route} ${call.url} → ${answer.status}${answer.changed.length ? ` cambió ${answer.changed.join(', ')}` : ''}`,
        );
      } else if (
        !REFUSED.has(answer.status) ||
        NOT_ABOUT_THE_SITE.test(answer.code ?? '')
      ) {
        notRefused.push(call.route.route);
      }

      const permissions = [call.route.permission].flat().map(String);
      const reads = permissions.some((p) => isReadPermission(p));
      const split = await send(call, world.splitToken);
      // AU-073 is about the WRITE permissions: what a read permission allows
      // at Sur (printing a RIDE files its PDF, DOC-076) the split account may
      // do there, and it is the same route the clinic-wide control proves.
      if (!reads && split.changed.length > 0) {
        splitLeaks.push(
          `${call.route.route} ${call.url} cambió ${split.changed.join(', ')}`,
        );
      } else if (!reads && split.status >= 200 && split.status < 300) {
        splitLeaks.push(`${call.route.route} ${call.url} → ${split.status}`);
      } else if (
        !reads &&
        (!REFUSED.has(split.status) ||
          NOT_ABOUT_THE_SITE.test(split.code ?? ''))
      ) {
        // Refused, but by who wrote it or what profile is missing: the site
        // was never the reason, and the call proves nothing about AU-073.
        splitNotRefused.push(
          `${call.route.route} → ${split.status} ${split.code ?? ''}`,
        );
      } else if (
        reads &&
        call.route.method === RequestMethod.GET &&
        UNREACHED.has(split.status)
      ) {
        splitReadRefused.set(call.route.route, split.status);
      }
      report.push(
        `${METHODS[call.route.method]?.toUpperCase()} ${call.route.route} ${call.url} [${call.sur.join(',')}] → norte ${answer.status} ${answer.code ?? ''} · repartida ${split.status}${answer.error ? ` ${answer.error}` : ''}`,
      );
    }

    // The control, after: GETs, then writes, then deletes, since the
    // clinic-wide account DOES change Sur.
    const order = (call: Call) =>
      call.route.method === RequestMethod.GET
        ? 0
        : call.route.method === RequestMethod.DELETE
          ? 2
          : 1;
    const proven: string[] = [];
    const unproven: string[] = [];
    const splitCannotRead: string[] = [];
    for (const call of [...calls].sort((a, b) => order(a) - order(b))) {
      const answer = norte.get(call.route.route);
      if (!answer || !REFUSED.has(answer.status)) continue;
      const clinic = await send(call, world.clinicToken);
      report.push(
        `  control ${call.route.route} → clínica ${clinic.status} ${clinic.code ?? ''}`,
      );
      const reached =
        !UNREACHED.has(clinic.status) ||
        (clinic.status === 403 && AUTHOR_RULES.has(clinic.code ?? ''));
      if (reached) proven.push(call.route.route);
      else unproven.push(call.route.route);
      // AU-073's other half: what the clinic-wide account reads, the split
      // account (which reads at Sur too) reads as well.
      const refusedToSplit = splitReadRefused.get(call.route.route);
      if (
        refusedToSplit !== undefined &&
        reached &&
        !(call.route.route in SPLIT_CANNOT_READ)
      ) {
        splitCannotRead.push(`${call.route.route} → ${refusedToSplit}`);
      }
    }

    // AU-072. Nothing of Sur in Norte's trail: a refused read leaves no row
    // saying it was read.
    const norteUser = await world.prisma.user.findUniqueOrThrow({
      where: { email: 'norte@clinica.ec' },
    });
    const trail = await world.prisma.accessAudit.findMany({
      where: { userId: norteUser.id, occurredAt: { gte: walkStart } },
      select: { resourceType: true, resourceId: true, action: true },
    });
    const auditedSur = trail
      .filter((row) => world.surRows.has(row.resourceId))
      .map((row) => `${row.action} ${row.resourceType} ${row.resourceId}`);

    const reportPath = process.env.SITE_ISOLATION_REPORT;
    if (reportPath) {
      writeFileSync(
        reportPath,
        [
          `${calls.length} llamadas · ${proven.length} con control`,
          ...[...network].map(([t, r]) => `red ${t}: ${r.length} rutas`),
          ...unresolved.map((u) => `sin resolver ${u}`),
          ...report,
        ].join('\n'),
      );
    }

    expect.soft(leaks, 'Norte leyó o cambió algo de Sur').toEqual([]);
    expect.soft(splitLeaks, 'la cuenta repartida escribió en Sur').toEqual([]);
    expect
      .soft(auditedSur, 'la bitácora de Norte nombra filas de Sur')
      .toEqual([]);
    expect
      .soft(unresolved, 'rutas cuyo objeto no se sabe rellenar')
      .toEqual([]);
    expect
      .soft(
        [...network.keys()].filter((table) => !(table in NETWORK_TABLES)),
        'tablas de red sin motivo',
      )
      .toEqual([]);
    expect.soft(noData.sort()).toEqual(Object.keys(SIN_DATOS).sort());
    expect.soft(notRefused.sort()).toEqual(Object.keys(NOT_REFUSED).sort());
    expect.soft(unproven.sort()).toEqual(Object.keys(SIN_CONTROL).sort());
    expect.soft(splitCannotRead, 'la cuenta repartida no lee Sur').toEqual([]);
    // What the split account is not refused on is what Norte is not either.
    expect
      .soft(
        splitNotRefused.filter(
          (entry) => !((entry.split(' ')[0] ?? '') in SPLIT_NOT_PROVEN),
        ),
        'escrituras de la cuenta repartida en Sur que no se rechazan',
      )
      .toEqual([]);
    expect(proven.length).toBeGreaterThan(50);
  }, 1_800_000);
});

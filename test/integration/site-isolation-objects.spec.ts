import { RequestMethod } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { GEMINI_MODELS } from '../../src/modules/ai-gateway/infrastructure/model-routing';
import { sayLines } from '../support/transcript-words';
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
    'la cuenta es de la persona; quién la administra lo deciden las sedes de sus concesiones (AU-076, AU-077), que prueba site-administration.spec.ts',
  role: 'catálogo de roles de toda la clínica; cambiarlo exige user:manage en toda la clínica (AU-076, site-administration.spec.ts)',
  practitioner:
    'la ficha del profesional es de toda la clínica (ST-053); cambiarla exige staff:manage en todas sus sedes, y su sello en toda la clínica (ST-057, DOC-128, DOC-148 el propio, site-administration.spec.ts)',
  establishment: 'el establecimiento es uno para toda la clínica',
  specialty: 'catálogo de especialidades de toda la clínica',
  service: 'catálogo de prestaciones de toda la clínica (ADR-013)',
  payer: 'catálogo de pagadores de toda la clínica',
  payment_method: 'catálogo de medios de pago de toda la clínica',
  catalog_concept: 'catálogos oficiales (CIE-10, CNMB…), sin sede',
  analyte_definition: 'catálogo de analitos de toda la clínica',
  tax_rate: 'catálogo de tarifas de IVA del SRI, sin sede',
};

/**
 * The routes the walk finds naming nothing of Sur: every table they name is
 * in `NETWORK_TABLES`. Listed so a route that falls in here is seen.
 */
const NETWORK_ROUTES: readonly string[] = [
  'AssistantHistoryController.read',
  'AssistantVoiceprintController.register',
  'AssistantVoiceprintController.remove',
  'AssistantVoiceprintController.setAttribution',
  'AttendanceImpactController.previewRoleAttendanceImpact',
  'AuthAdminController.activateUser',
  'AuthAdminController.createRole',
  'AuthAdminController.createUser',
  'AuthAdminController.deactivateUser',
  'AuthAdminController.deleteRole',
  'AuthAdminController.getUser',
  'AuthAdminController.listRolePermissions',
  'AuthAdminController.listUserRoles',
  'AuthAdminController.replaceRolePermissions',
  'AuthAdminController.resendInvitation',
  'AuthAdminController.resetUserMfa',
  'AuthAdminController.updateRole',
  'AuthAdminController.updateUser',
  'AuthController.changeMfa',
  'AuthController.changePassword',
  'AuthController.confirmMfa',
  'AuthController.confirmMfaChange',
  'AuthController.enrollMfa',
  'AuthController.login',
  'AuthController.logout',
  'AuthController.refresh',
  'AuthController.setCredential',
  'AuthController.verifyMfa',
  'BillingCatalogueController.createPayer',
  'BillingCatalogueController.createService',
  'BillingCatalogueController.deleteService',
  'BillingCatalogueController.listPrices',
  'BillingCatalogueController.markTaxReviewed',
  'BillingCatalogueController.markWrittenConsent',
  'BillingCatalogueController.serviceDetail',
  'BillingCatalogueController.servicePrices',
  'BillingCatalogueController.setPrice',
  'BillingCatalogueController.updatePayer',
  'BillingCatalogueController.updateService',
  'BillingParametersController.createPaymentMethod',
  'BillingParametersController.setDiscountLimit',
  'BillingParametersController.updatePaymentMethod',
  'BoardController.replaceBoardView',
  'CatalogsController.byCode',
  'CatalogsController.byId',
  'CatalogsController.children',
  'CatalogsController.roots',
  'CatalogsController.search',
  'ClinicalRecordCopyController.clinicalRecordCopy',
  'DocumentIdentityController.logo',
  'DocumentIdentityController.removeLogo',
  'DocumentIdentityController.removeSeal',
  'DocumentIdentityController.seal',
  'DocumentIdentityController.setLogo',
  'DocumentIdentityController.setSeal',
  'DocumentTemplatesController.preview',
  'DocumentTemplatesController.publish',
  'DocumentTemplatesController.publishAllKinds',
  'ExamAdministrationController.createAnalyte',
  'ExamAdministrationController.rangeHistory',
  'ExamAdministrationController.setRanges',
  'ExamAdministrationController.setStructure',
  'ExamAdministrationController.updateAnalyte',
  'IdentityLookupController.propose',
  'IdentityLookupController.update',
  'NoKnownAllergiesController.assertNoKnownAllergies',
  'NoKnownAllergiesController.assertRefuting',
  'NoKnownAllergiesController.confirmNoKnownAllergies',
  'NoKnownAllergiesController.retractNoKnownAllergies',
  'NoteTemplateController.publish',
  'NoticesController.markRead',
  'OrganizationController.createSite',
  'OrganizationController.saveDocumentIdentity',
  'OrganizationController.saveEstablishment',
  'PatientAllergyController.confirm',
  'PatientAllergyController.edit',
  'PatientAllergyController.list',
  'PatientAllergyController.reactivate',
  'PatientAllergyController.record',
  'PatientAllergyController.refute',
  'PatientAllergyController.versions',
  'PatientHistoryController.edit',
  'PatientHistoryController.list',
  'PatientHistoryController.reactivate',
  'PatientHistoryController.record',
  'PatientHistoryController.refute',
  'PatientHistoryController.versions',
  'PatientMergeController.classifiedWhileMerged',
  'PatientMergeController.merge',
  'PatientMergeController.undo',
  'PatientPriorityController.close',
  'PatientPriorityController.edit',
  'PatientPriorityController.list',
  'PatientPriorityController.record',
  'PatientSexualOrientationController.read',
  'PatientVitalsController.list',
  'PatientsController.addIdentifier',
  'PatientsController.byId',
  'PatientsController.changeHistory',
  'PatientsController.correct',
  'PatientsController.correctContact',
  'PatientsController.create',
  // DOC-148. One's own seal: no object id, no site.
  'DocumentIdentityController.removeOwnSeal',
  'DocumentIdentityController.setOwnSeal',
  // The signing certificate of one's own account: no object id, no site.
  'PractitionerSigningController.retire',
  'PractitionerSigningController.upload',
  'PrivacyController.answer',
  'PrivacyController.answerProposal',
  'PrivacyController.authorizationsOf',
  'PrivacyController.correctAnswer',
  'PrivacyController.edit',
  'PrivacyController.export',
  'PrivacyController.grantAuthorization',
  'PrivacyController.pendingCopies',
  'PrivacyController.publishNotice',
  'PrivacyController.register',
  'PrivacyController.requestsOf',
  'PrivacyController.reviewCopy',
  'PrivacyController.revokeAuthorization',
  // ORD-195. La cédula del papel va en el cuerpo y no es un id: la cola se
  // filtra por las sedes de quien consulta (AU-070 lo prueba con datos).
  'ServiceOrderController.pendingByCedula',
  'SpecialtiesController.createSpecialty',
  'SpecialtiesController.deleteSpecialty',
  'SpecialtiesController.updateSpecialty',
  'SriCertificatesController.upload',
  'StaffController.createPractitioner',
  'StaffController.deletePractitioner',
  'StaffController.futureAppointments',
  'StaffController.getPractitioner',
  'StaffController.listDurations',
  'StaffController.listSites',
  'StaffController.listSpecialties',
  'StaffController.removeDurationException',
  'StaffController.replaceSpecialties',
  'StaffController.setDurationException',
  'StaffController.signingEligibility',
  'StaffController.updatePractitioner',
  // ST-061: the id is the practitioner's (network); the handler clears only
  // at the sites of the appointments where the caller holds staff:manage
  // (D-385 §1), and its probe with its positive control is
  // staff-attendance-withdrawal.spec.ts (AU-072 ST-061).
  'StaffController.withdrawAttendanceConfirmations',
  'StaffScheduleController.list',
  'TariffPublicationController.publish',
];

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
  previousSessionId: 'cash_session',
  conceptId: 'catalog_concept',
  orderItemId: 'service_order_item',
  supersedesId: 'document_render',
  userId: 'app_user',
  appointmentId: 'agenda_entry',
  roomId: 'site_room',
  respondsToId: 'referral',
};

/** By the end of a body field's name: whose ids they are. */
const FIELD_SUFFIXES: [RegExp, string][] = [
  [/ConceptId$/, 'catalog_concept'],
  [/(UserId|ById)$/, 'app_user'],
  [/RoleId$/, 'role'],
];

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
  // DOC-144. Like the history: the subject is looked up within the caller's sites.
  'DocumentsController.signability:subjectId': 'prescription',
  'WaitlistController.convert:entryId': 'waitlist_entry',
  'WaitlistController.editLastContact:entryId': 'waitlist_entry',
  'WaitlistController.recordContact:entryId': 'waitlist_entry',
};

/** A body field whose table the name alone does not tell. Key: `Controller.handler:field`. */
const BODY_TABLES: Record<string, string> = {
  // AS-625, AS-630: the chart's record the proposal is linked to, of its
  // kind (a family history, an allergy).
  'AssistantPreparationController.acceptChart:recordId': 'patient_history',
  'AssistantPreparationController.acceptPreparationAllergy:recordId':
    'patient_allergy',
  'DocumentsController.draft:subjectId': 'prescription',
  'DocumentsController.emit:subjectId': 'prescription',
  'DocumentsController.supersede:subjectId': 'prescription',
};

/**
 * Which Sur row a parameter takes when the table holds several kinds: an
 * SQL condition on the row. Key: `Controller.handler:param`.
 */
const ROW_WHERE: Record<string, string> = {
  'AgendaBlockController.editBlock:entryId': `kind = 'BLOCK'`,
  'AgendaBlockController.releaseBlock:entryId': `kind = 'BLOCK'`,
  'AgendaBlockController.restoreBlock:entryId': `kind = 'BLOCK'`,
  // AS-625, AS-630: each its own proposal of the preparation, so the control
  // of one does not decide the proposal the next one is asked about.
  'AssistantPreparationController.acceptChart:suggestionId': `kind = 'chart-history'`, // prettier-ignore
  'AssistantPreparationController.acceptPreparationAllergy:suggestionId': `proposal->>'substance' = 'Penicilina'`, // prettier-ignore
  'AssistantPreparationController.discardChart:suggestionId': `proposal->>'substance' = 'Ibuprofeno'`, // prettier-ignore
  'AssistantPreparationController.discardPreparationAllergy:suggestionId': `proposal->>'substance' = 'Sulfas'`, // prettier-ignore
  'InvoiceDocumentsController.content:renderId': `kind = 'INVOICE_RIDE'`,
  'InvoiceDocumentsController.metadata:renderId': `kind = 'INVOICE_RIDE'`,
};

/**
 * A route with a read permission that WRITES something at the site it reads
 * at: what the split account may do at Sur. Any other change by it at Sur is
 * a leak of AU-073.
 */
const READ_THAT_WRITES: Record<string, string> = {
  'InvoiceDocumentsController.emit':
    'DOC-076: imprimir el RIDE archiva su PDF; lo hace quien lee la facturación de la sede',
  'InvoiceDocumentsController.emitCreditNote':
    'SRI-089: el RIDE de la nota de crédito, con el mismo permiso que el de la factura',
  'DocumentsController.emit':
    'DOC-002: emitir el PDF de una receta, orden o certificado lo archiva; lo hace quien lee la historia',
  'DocumentsController.draft':
    'DOC-001: la vista previa del PDF, que no se archiva; lo hace quien lee la historia',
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
  'DocumentsController.signability:kind': 'PRESCRIPTION',
  'SriVouchersController.xml:kind': 'firmado',
  'BillingNumberingController.fix:documentType': '01',
};

/**
 * A body the DTO accepts, where the one built from it does not: merged over
 * it. Without one, a 422 of the DTO answers before the site is looked at, and
 * the call proves nothing.
 */
const BODIES: Record<string, (ids: { exam: string; day: string }) => object> = {
  // An hour of the evening of the day of the data, in Guayaquil (UTC−5).
  'AgendaBlockController.blockAgenda': ({ day }) => ({
    startsAt: `${day}T23:00:00.000Z`,
    endsAt: `${nextDay(day)}T00:00:00.000Z`,
  }),
  // A booking is never in the past: two days ahead of the clock.
  'BookingController.book': () => ({
    startsAt: inTwoDays(0),
    endsAt: inTwoDays(20),
    bookingChannel: 'PHONE',
    overbookingAuthorisedById: undefined,
  }),
  'BillingController.applyDiscount': () => ({
    amount: '1.00',
    authorisedById: undefined,
  }),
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
    respondsToId: undefined,
  }),
  'SiteResourcesController.updateEmissionPoint': () => ({
    description: 'Caja de prueba',
  }),
  'SiteResourcesController.updateRoom': () => ({ name: 'Consultorio 9' }),
  'SriVouchersController.resend': () => ({ email: 'caja@example.com' }),
  'AgendaController.registerArrival': () => ({ emergency: false }),
  'CashController.close': () => ({ declaredCash: '0.00' }),
  'StaffScheduleController.create': () => ({
    startTime: '14:00',
    endTime: '18:00',
  }),
};

/** Two days from now, plus `minutes`, on the minute. */
function inTwoDays(minutes: number): string {
  const at = new Date(Date.now() + 2 * 24 * 3_600_000 + minutes * 60_000);
  at.setUTCSeconds(0, 0);
  return at.toISOString();
}

/** The calendar day after `day` (`YYYY-MM-DD`). */
function nextDay(day: string): string {
  const next = new Date(`${day}T12:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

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

/**
 * AS-623 to AS-630. What the preparation of Sur's open attention heard, and
 * what its reading proposed of the chart from it: one proposal per route that
 * decides one (`ROW_WHERE`).
 */
const PREPARATION_HEARD = [
  { startMs: 0, endMs: 3_000, text: 'Soy alérgica a la penicilina.', speaker: 'PATIENT' }, // prettier-ignore
  { startMs: 3_500, endMs: 6_000, text: 'Mi mamá es hipertensa.', speaker: 'PATIENT' }, // prettier-ignore
  { startMs: 6_500, endMs: 9_000, text: 'El ibuprofeno me da ronchas.', speaker: 'PATIENT' }, // prettier-ignore
  { startMs: 9_500, endMs: 12_000, text: 'También soy alérgica a las sulfas.', speaker: 'PATIENT' }, // prettier-ignore
];
type HeardProposal = { kind: string; fromMs: number; toMs: number } & Record<
  string,
  string | number | null
>;
const PREPARATION_PROPOSALS: HeardProposal[] = [
  { kind: 'chart-allergy', text: 'Alergia a penicilina', substance: 'Penicilina', reaction: null, fromMs: 0, toMs: 3_000 }, // prettier-ignore
  { kind: 'chart-history', text: 'Hipertensión arterial · Madre', history: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', fromMs: 3_500, toMs: 6_000 }, // prettier-ignore
  { kind: 'chart-allergy', text: 'Alergia a ibuprofeno', substance: 'Ibuprofeno', reaction: 'Ronchas', fromMs: 6_500, toMs: 9_000 }, // prettier-ignore
  { kind: 'chart-allergy', text: 'Alergia a sulfas', substance: 'Sulfas', reaction: null, fromMs: 9_500, toMs: 12_000 }, // prettier-ignore
];

/** Hangs off a site, and this data has no row of it at Sur: why. */
const SIN_DATOS: Record<string, string> = {
  'BillingCatalogueController.correctPrice':
    'tarifario: sin listas de precios por sede ni precios sembrados en Sur',
  'ClinicalCodingController.editProcedure':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ClinicalCodingController.procedureVersions':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ClinicalCodingController.restoreProcedure':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ClinicalCodingController.retractProcedure':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'DiagnosticReportController.editNotice':
    'resultado crítico sin aviso registrado (ORD-060) en Sur',
  'DiagnosticReportController.noticeVersions':
    'resultado crítico sin aviso registrado (ORD-060) en Sur',
  'ProcedureConsentController.revoke':
    'procedimientos y consentimientos: sin procedimientos registrados (necesitan un concepto del catálogo de procedimientos)',
  'ReferralController.cancelInterconsultation':
    'sin interconsultas sembradas en Sur',
  'TariffPublicationController.find': 'tarifario: sin publicaciones sembradas',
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
const NOT_REFUSED: Record<string, string> = {
  'ArrivalReferralController.attach (cruzada)':
    'subida de archivo: el cuerpo JSON no pasa la validación del adjunto; la sede de la cita la prueba la lectura de la referencia',
  'AgendaBlockController.blockAgenda (cruzada)':
    'AG-071: el consultorio de Sur se rechaza con ROOM_NOT_IN_SITE (422) y nada cambia; distingue «de otra sede» de «no existe» (seguimiento menor, como las salas)',
  'BookingController.book (cruzada)':
    'AG-071: el consultorio de Sur se rechaza con ROOM_NOT_IN_SITE (422) y nada cambia; distingue «de otra sede» de «no existe» (seguimiento menor, como las salas)',
  'BillingController.openAccount (cruzada)':
    'responde INTEGRITY_RULE_FAILED (422), lo mismo que a una atención que no existe: la base refusa abrir en Norte la cuenta de una atención de Sur (AU-072) sin decir que existe',
  'CashController.close (cruzada)':
    'el cierre es del cajón propio (sede de la ruta y cuenta de la sesión): un previousSessionId de Sur no es su último cierre y responde 409 como cualquier id ajeno, sin cambiar nada',
  'EncounterController.open (cruzada)':
    'responde INTEGRITY_RULE_FAILED (422), lo mismo que a una cita que no existe: la base refusa la cita de otra sede (AU-072) sin decir que existe',
};

/**
 * A query the DTO accepts, where the one built from it does not: merged over
 * it, as `BODIES` is for bodies.
 */
const QUERIES: Record<
  string,
  (ids: { day: string; practitionerId: string }) => Record<string, string>
> = {
  // AG-227: the DTO's range is any; the route admits seven days at most. The
  // practitioners are a list, which the generic query leaves out.
  'AgendaCalendarController.availabilities': ({ day, practitionerId }) => ({
    practitionerIds: practitionerId,
    from: day,
    to: day,
  }),
};

/** Refused to Norte, but the clinic-wide account is refused too: why. */
const SIN_CONTROL: Record<string, string> = {
  'BookingController.book':
    'el control de toda la clínica responde 422 PRACTITIONER_CANNOT_ATTEND_AT_SITE; con eso no basta para saber que llegó al objeto',
  'AgendaCalendarController.dailyAgenda':
    'el control de toda la clínica responde 422 VALIDATION_FAILED; con eso no basta para saber que llegó al objeto',
  'BookingController.editEntry':
    'el control de toda la clínica responde 422 BOOKING_IN_THE_PAST; con eso no basta para saber que llegó al objeto',
  'AgendaController.registerWalkIn':
    'el control de toda la clínica responde 422 EMERGENCY_ASSESSMENT_REQUIRED; con eso no basta para saber que llegó al objeto',
  'AgendaUnattendedController.confirm':
    'el control de toda la clínica responde 422 ATTENDANCE_CONFIRMATION_NOT_OPEN: la cita sembrada de Sur ya no está pendiente; la sonda con control positivo (cita de Sur confirmada que Norte no toca) está en agenda-unattended.spec.ts (AG-221)',
  'AgendaUnattendedController.withdraw':
    'el control de toda la clínica responde 422 ATTENDANCE_CONFIRMATION_NOT_OPEN: la cita sembrada de Sur ya no está pendiente; la sonda con control positivo (cita de Sur confirmada que Norte no toca) está en agenda-unattended.spec.ts (AG-221)',
  'ArrivalReferralController.attach':
    'el control de toda la clínica responde 422 REFERRAL_ATTACHMENT_INVALID; con eso no basta para saber que llegó al objeto',
  'ArrivalReferralController.read': 'la cita sembrada llega sin referencia',
  'ArrivalReferralController.sheet': 'la cita sembrada llega sin referencia',
  'AssistantConsultationVitalsController.read':
    'sin signos dictados al asistente en la atención de Sur',
  'AssistantVitalsDictationController.dictate':
    'el control de toda la clínica responde 422 ASSISTANT_DICTATION_NOT_HEARD; con eso no basta para saber que llegó al objeto',
  'BillingController.issueInvoice':
    'la cuenta elegida de Sur ya está facturada; emitir otra factura no la encuentra abierta',
  'BillingController.previewRepricing':
    'el cuerpo de prueba nombra un pagador que no existe',
  'BillingNumberingController.fix':
    'el control de toda la clínica responde 422 NUMBERING_REASON_REQUIRED; con eso no basta para saber que llegó al objeto',
  'CashController.close':
    'el control de toda la clínica responde 422 CASH_SESSION_EMPTY; con eso no basta para saber que llegó al objeto',
  'CashController.collect':
    'el control de toda la clínica responde 422 PAYMENT_EXCEEDS_BALANCE; con eso no basta para saber que llegó al objeto',
  'CashReviewController.signOff':
    'el control de toda la clínica responde 422 CASH_REVIEW_OWN_CLOSE; con eso no basta para saber que llegó al objeto',
  'CertificateController.correct':
    'el control de toda la clínica responde 422 CERTIFICATE_ISSUER_REASON_REQUIRED; con eso no basta para saber que llegó al objeto',
  'ChartSummaryController.occurrenceProposal':
    'el control de toda la clínica responde 422 CONCEPT_WRONG_CATALOGUE; con eso no basta para saber que llegó al objeto',
  'ClinicalCodingController.recordProcedure':
    'el control de toda la clínica responde 422 CONCEPT_WRONG_CATALOGUE; con eso no basta para saber que llegó al objeto',
  'ClinicalCodingController.restoreDiagnosis':
    'el diagnóstico sembrado no está retirado',
  'ClinicalCodingController.retractDiagnosis':
    'el control de toda la clínica responde 422 DIAGNOSIS_RETRACTION_REASON_REQUIRED; con eso no basta para saber que llegó al objeto',
  'ClinicalNoteController.sign':
    'el control de toda la clínica responde 422 NOTE_CONTENT_INCOMPLETE; con eso no basta para saber que llegó al objeto',
  'ConfigurationController.unmarkHolidayWorkedBy':
    'el feriado sembrado no tiene a nadie marcado como trabajado',
  'ConfigurationController.updateParameters':
    'el control de toda la clínica responde 422 ROLE_CANNOT_WORK_RESULTS; con eso no basta para saber que llegó al objeto',
  'DentalIndexController.recordDentalIndex':
    'el control de toda la clínica responde 422 DENTAL_INDEX_NOT_APPLICABLE; con eso no basta para saber que llegó al objeto',
  'DiagnosticReportController.correct':
    'el control de toda la clínica responde 422 RESULT_VALUE_TYPE_MISMATCH; con eso no basta para saber que llegó al objeto',
  'DiagnosticReportController.register':
    'el control de toda la clínica responde 422 RESULT_VALUE_TYPE_MISMATCH; con eso no basta para saber que llegó al objeto',
  'DocumentsController.clinicalForm':
    'la nota sembrada no es de una referencia ni interconsulta (formularios 053/007)',
  'DocumentsController.content':
    'el control de toda la clínica responde 404 DOCUMENT_RENDER_NOT_FOUND; con eso no basta para saber que llegó al objeto',
  'DocumentsController.metadata':
    'el control de toda la clínica responde 404 DOCUMENT_RENDER_NOT_FOUND; con eso no basta para saber que llegó al objeto',
  'DocumentsController.patientInstructions':
    'sin indicaciones al paciente entregadas en la atención de Sur',
  'DocumentsController.supersede':
    'el control de toda la clínica responde 422 CHECK_FAILED; con eso no basta para saber que llegó al objeto',
  'EncounterCertificatesController.issue':
    'el control de toda la clínica responde 422 CERTIFICATE_ISSUER_REASON_REQUIRED; con eso no basta para saber que llegó al objeto',
  'EncounterExitController.discontinue':
    'el control de toda la clínica responde 422 ENCOUNTER_INTERRUPTION_REASON_REQUIRED; con eso no basta para saber que llegó al objeto',
  'EncounterExitController.hold':
    'el control de toda la clínica responde 422 ENCOUNTER_HOLD_REASON_REQUIRED; con eso no basta para saber que llegó al objeto',
  'EncounterExitController.holdByEntry':
    'la cita sembrada no tiene atención en curso',
  'ProcedureConsentController.recordRefusal':
    'el control de toda la clínica responde 422 CONCEPT_WRONG_CATALOGUE; con eso no basta para saber que llegó al objeto',
  'ProgramBlocksController.recordObstetric':
    'el control de toda la clínica responde 422 PROGRAM_BLOCK_NOT_APPLICABLE; con eso no basta para saber que llegó al objeto',
  'ProgramBlocksController.recordVaccination':
    'el control de toda la clínica responde 422 VALIDATION_FAILED; con eso no basta para saber que llegó al objeto',
  'SiteResourcesController.createEmissionPoint':
    'el control de toda la clínica responde 422 VALIDATION_FAILED; con eso no basta para saber que llegó al objeto',
  'SiteResourcesController.deleteEmissionPoint':
    'el control responde 500: borrar un punto de emisión con facturas no se traduce a 409 (defecto previo, anotado en el plan como seguimiento)',
  'SriVouchersController.resend':
    'el control responde 503 SRI_RESEND_FAILED: el correo de prueba no tiene servidor; llega al comprobante, pero un 503 no lo distingue de una caída',
  'WaitlistController.candidates':
    'el control de toda la clínica responde 422 SLOT_NOT_RELEASED; con eso no basta para saber que llegó al objeto',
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

const ANY_UUID =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * A network route that shows Norte something of Sur, on purpose: why.
 * Read like AU-070's `NETWORK`.
 */
const NETWORK_SHOWS_SUR: Record<string, string> = {
  'StaffController.getPractitioner':
    'ST-053: la ficha del profesional dice en qué sedes atiende (staff:read, global)',
  'StaffController.listSites':
    'ST-053: las sedes del profesional, que administra quien arma la plantilla de toda la clínica',
  'StaffScheduleController.list':
    'ST-053: sus reglas de horario en todas las sedes; no se solapan entre sedes y quien las arma ve todas',
};

/** An id no row has: for a network parameter this data has no row of. */
const NO_ROW = '00000000-0000-7000-8000-000000000000';

interface Call {
  route: Route;
  url: string;
  body?: unknown;
  /** The tables of Sur this call names. */
  sur: string[];
  /** Whether it names a site (path, query or body). */
  namesSite: boolean;
}

interface Answer {
  status: number;
  /** Rows of Sur whose id is in the answer. */
  shown: string[];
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
    where?: string,
  ): Promise<string | undefined> {
    let rows = surByTable.get(table) ?? [];
    if (where && rows.length > 0) {
      const kept = await world.prisma.$queryRawUnsafe<{ id: string }[]>(
        `SELECT id::text AS id FROM "${table}" WHERE id = ANY($1::uuid[]) AND ${where}`,
        rows,
      );
      rows = kept.map((row) => row.id);
    }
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

  /**
   * The call that names Sur, or why this route has none.
   *
   * `site` is the site the call NAMES (its `:siteId`, its `siteId` in the
   * query or the body); the objects are always Sur's. With Sur it is the
   * guard's half; with Norte —the caller's own site and Sur's object— it is
   * the handler's, the BOLA case proper: a guard that passes and an object
   * that must still not be found.
   */
  async function callOf(
    route: Route,
    site: string,
  ): Promise<Call | { skip: string; network?: Call }> {
    const segments = route.path.split('/');
    const filled: string[] = [];
    const chosen: string[] = [];
    const sur = new Set<string>();
    const named = new Set<string>();
    let namesSite = false;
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
        filled.push(site);
        namesSite = true;
        continue;
      }
      const id = await idFor(
        table,
        chosen,
        sur,
        ROW_WHERE[`${route.route}:${name}`],
      );
      if (id === undefined) return { skip: `sin fila de Sur en ${table}` };
      filled.push(id);
      chosen.push(id);
    }

    const problems: string[] = [];
    let body: unknown;
    if (
      route.method !== RequestMethod.GET &&
      route.method !== RequestMethod.DELETE
    ) {
      const fields = new Set<string>();
      body = {
        ...objectOf(world, schemaOf(route.bodyDto), site, {
          optionalIds: true,
        }),
        ...BODIES[route.route]?.({ exam: examId, day: world.day }),
      };
      body = await withSurIds(route, body, site, chosen, sur, fields, problems);
      if (fields.has('site')) namesSite = true;
      for (const table of fields) if (table !== 'site') named.add(table);
    }
    if (problems.length > 0) return { skip: problems.join('; ') };
    const query = new URLSearchParams();
    for (const [name, value] of Object.entries({
      ...objectOf(world, schemaOf(route.queryDto), site),
      ...QUERIES[route.route]?.(world),
    })) {
      if (typeof value === 'string') query.append(name, value);
      else if (typeof value === 'number' || typeof value === 'boolean') {
        query.append(name, value.toString());
      }
    }
    if (query.has('siteId') || query.has('site_id')) namesSite = true;
    if (namesSite && site === world.surId) sur.add('site');
    const search = query.toString();
    const call: Call = {
      route,
      url: `/api/v1${filled.join('/')}${search ? `?${search}` : ''}`,
      body,
      sur: [...sur].sort(),
      namesSite,
    };
    if (sur.size === 0) {
      return {
        skip: `red: ${[...named].sort().join(', ') || 'sin objeto'}`,
        network: call,
      };
    }
    return call;
  }

  /**
   * The id to send for a row of `table`: one of Sur's if the table hangs off
   * a site (undefined if this data has none), the shared patient, or any row
   * of a network table (`NO_ROW` if it has none).
   */
  async function idFor(
    table: string,
    parents: string[],
    sur: Set<string>,
    where?: string,
  ): Promise<string | undefined> {
    if (table === 'patient') return world.patientId;
    if (surByTable.has(table) || siteTables.has(table)) {
      const id = await surRowOf(table, parents, where);
      if (id !== undefined) sur.add(table);
      return id;
    }
    return anyRow.get(table) ?? NO_ROW;
  }

  /**
   * The ids of a body, pointed at rows of Sur. Only what `sample` generated
   * (it fills a uuid with the site) is rewritten; what `BODIES` names on
   * purpose is kept. A `…Id` field whose table cannot be told is a problem,
   * never left holding the site's id.
   */
  async function withSurIds(
    route: Route,
    value: unknown,
    site: string,
    parents: string[],
    sur: Set<string>,
    fields: Set<string>,
    problems: string[],
  ): Promise<unknown> {
    const resolve = async (key: string): Promise<string | undefined> => {
      if (/^siteId$/.test(key)) {
        fields.add('site');
        return site;
      }
      const table =
        BODY_TABLES[`${route.route}:${key}`] ??
        PARAM_NAMES[key] ??
        FIELD_SUFFIXES.find(([pattern]) => pattern.test(key))?.[1] ??
        tableNamed(key);
      if (!table) {
        problems.push(`sin tabla para el campo ${key}`);
        return undefined;
      }
      fields.add(table);
      const id = await idFor(table, parents, sur);
      if (id === undefined) problems.push(`sin fila de Sur en ${table}`);
      return id;
    };
    if (Array.isArray(value)) {
      return Promise.all(
        value.map((item) =>
          withSurIds(route, item, site, parents, sur, fields, problems),
        ),
      );
    }
    if (typeof value !== 'object' || value === null) return value;
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(value)) {
      if (typeof field === 'string' && /Id$/.test(key) && field === site) {
        out[key] = (await resolve(key)) ?? field;
        continue;
      }
      if (
        Array.isArray(field) &&
        /Ids$/.test(key) &&
        field.length > 0 &&
        field.every((item) => item === site)
      ) {
        const one = await resolve(key.slice(0, -1));
        out[key] = field.map(() => one ?? site);
        continue;
      }
      out[key] = await withSurIds(
        route,
        field,
        site,
        parents,
        sur,
        fields,
        problems,
      );
    }
    return out;
  }

  /**
   * AS-623 to AS-630. The preparation of Sur's open attention, heard and read
   * into proposals of the chart: without them the routes that decide those
   * proposals have no row of Sur to be asked about. They join Sur's rows, so
   * the answers and the trail are searched for them too. The final pass of
   * that listening, done: its words are the transcript the proposals are
   * shown against (AS-644). And an allergy and a family history the
   * clinic-wide account recorded after the reading: the records its controls
   * link (AS-625 links only a record of whoever links it, one each).
   */
  async function preparationReadAtSur(): Promise<void> {
    const { prisma } = world;
    const [open] = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e.id::text AS id FROM encounter e
        JOIN clinical_note n ON n.encounter_id = e.id AND n.status = 'DRAFT'
       WHERE e.site_id = ${world.surId}::uuid`;
    const encounterId = open!.id;
    const proposedAt = new Date(Date.now() - 10 * 60_000);
    await sayLines(prisma, encounterId, PREPARATION_HEARD, {
      scope: 'PREPARATION',
      createdAt: proposedAt,
    });
    await prisma.listeningFinalPass.create({
      data: { encounterId, scope: 'PREPARATION', phase: 'DONE', confirmedUntilMs: 12_000, resumeFromMs: 12_000, heardUntilMs: 12_000, updatedAt: proposedAt }, // prettier-ignore
    });
    const run = await prisma.aiRun.create({
      data: {
        requestId: randomUUID(),
        attempt: 1,
        provider: 'gemini',
        model: GEMINI_MODELS.quality,
        tier: 'quality',
        purpose: 'chart',
        promptVersion: 'v1',
        outcome: 'ok',
        worstCaseUsd: 0,
        priceValidFrom: proposedAt,
        latencyMs: 1,
        startedAt: proposedAt,
        encounterId,
      },
    });
    world.surRows.set(run.id, 'ai_run');
    for (const proposal of PREPARATION_PROPOSALS) {
      const suggestion = await prisma.aiSuggestion.create({
        data: {
          encounterId,
          aiRunId: run.id,
          kind: proposal.kind,
          proposal: { ...proposal, scope: 'PREPARATION' },
          sources: [{ kind: 'transcript', fromMs: proposal.fromMs, toMs: proposal.toMs }], // prettier-ignore
          proposedAt,
        },
      });
      world.surRows.set(suggestion.id, 'ai_suggestion');
    }
    const words = await prisma.transcriptWord.findMany({
      where: { encounterId },
      select: { id: true },
    });
    for (const word of words) world.surRows.set(word.id, 'transcript_word');
    const clinic = await prisma.user.findUniqueOrThrow({
      where: { email: 'clinica@clinica.ec' },
    });
    const recordedAt = new Date(proposedAt.getTime() + 5 * 60_000);
    await prisma.patientAllergy.create({
      data: { patientId: world.patientId, substanceText: 'Látex', recordedById: clinic.id, recordedAt }, // prettier-ignore
    });
    await prisma.patientHistory.create({
      data: { patientId: world.patientId, kind: 'FAMILY', description: 'Diabetes mellitus tipo 2', relative: 'Padre', recordedById: clinic.id, recordedAt }, // prettier-ignore
    });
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
    let shown: string[] = [];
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
      shown = [...new Set(response.text?.match(ANY_UUID) ?? [])]
        .filter((id) => world.surRows.has(id))
        .map((id) => `${world.surRows.get(id)}:${id}`);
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
    return { status, code, shown, changed, error };
  }

  beforeAll(async () => {
    world = await twoSites(db(), { split: true });
    await preparationReadAtSur();
    // Not the partitions of `access_audit` (audit M13): its rows are read
    // through the parent, which is checked apart below.
    const all = await world.prisma.$queryRaw<{ name: string }[]>`
      SELECT c.relname AS name FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
         AND NOT c.relispartition AND c.relname <> '_prisma_migrations'`;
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
      ...Object.keys(READ_THAT_WRITES),
      ...NETWORK_ROUTES,
      ...Object.keys(BODY_TABLES).map((key) => key.split(':')[0] ?? key),
      ...Object.keys(ROW_WHERE).map((key) => key.split(':')[0] ?? key),
      ...Object.keys(NETWORK_SHOWS_SUR),
      ...Object.keys(PARAM_TABLES).map((key) => key.split(':')[0] ?? key),
      ...Object.keys(PARAM_VALUES).map((key) => key.split(':')[0] ?? key),
    ]) {
      expect(names.has(listed.replace(/ \(cruzada\)$/, '')), listed).toBe(true);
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
    /** Norte's own site named with Sur's object: the handler's half. */
    const crosses: Call[] = [];
    const network = new Map<string, string[]>();
    const networkRoutes: string[] = [];
    /** Network reads: called too, and their answers searched for Sur. */
    const networkGets: Call[] = [];
    const unresolved: string[] = [];
    const noData: string[] = [];
    for (const route of candidates) {
      const call = await callOf(route, world.surId);
      if (
        !('skip' in call) &&
        call.namesSite &&
        call.sur.some((t) => t !== 'site')
      ) {
        const cross = await callOf(route, world.norteId);
        if ('skip' in cross)
          unresolved.push(`${route.route} cruzada: ${cross.skip}`);
        else crosses.push(cross);
      }
      if ('skip' in call) {
        if (call.skip.startsWith('sin fila de Sur')) noData.push(route.route);
        else if (call.skip.startsWith('red: ')) {
          networkRoutes.push(route.route);
          if (call.network && route.method === RequestMethod.GET) {
            networkGets.push(call.network);
          }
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

    // Norte and the split account first: the database must not move. The
    // crossed calls (Norte's site, Sur's object) go through the same checks.
    for (const call of [...calls, ...crosses]) {
      const crossed = crosses.includes(call);
      const answer = await send(call, world.norteToken);
      if (!crossed) norte.set(call.route.route, answer);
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
        notRefused.push(`${call.route.route}${crossed ? ' (cruzada)' : ''}`);
      }

      const permissions = [call.route.permission].flat().map(String);
      // Exempt from AU-073 only when every alternative permission reads, and
      // the route either reads (GET) or is named as one that writes on read.
      const reads =
        call.route.method === RequestMethod.GET
          ? permissions.some((p) => isReadPermission(p))
          : permissions.every((p) => isReadPermission(p)) &&
            call.route.route in READ_THAT_WRITES;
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
          `${call.route.route}${crossed ? ' (cruzada)' : ''} → ${split.status} ${split.code ?? ''}`,
        );
      } else if (
        !crossed &&
        reads &&
        call.route.method === RequestMethod.GET &&
        UNREACHED.has(split.status)
      ) {
        splitReadRefused.set(call.route.route, split.status);
      }
      report.push(
        `${crossed ? 'cruzada ' : ''}${METHODS[call.route.method]?.toUpperCase()} ${call.route.route} ${call.url} [${call.sur.join(',')}] → norte ${answer.status} ${answer.code ?? ''} · repartida ${split.status}${answer.error ? ` ${answer.error}` : ''}`,
      );
    }

    // AU-072 for what is network by its parameters: what it ANSWERS must not
    // be Sur's (a practitioner's appointments by site, a copy of the record).
    const networkShowsSur: string[] = [];
    for (const call of networkGets) {
      const answer = await send(call, world.norteToken);
      if (answer.status >= 200 && answer.status < 300 && answer.shown.length) {
        networkShowsSur.push(call.route.route);
        report.push(
          `red ${call.route.route} ${call.url} → ${answer.status} enseña ${answer.shown.join(', ')}`,
        );
      }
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
      // Reached: answered, or refused for the object's own state (409, 412) or
      // its author. A timeout, a 5xx or a 400/422 of the pipe proves nothing.
      const reached =
        (clinic.status >= 200 && clinic.status < 300) ||
        clinic.status === 409 ||
        clinic.status === 412 ||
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
    // The split account only writes at Norte: its trail of Sur reads, never
    // a write.
    const splitUser = await world.prisma.user.findUniqueOrThrow({
      where: { email: 'repartida@clinica.ec' },
    });
    const splitWrites = (
      await world.prisma.accessAudit.findMany({
        where: {
          userId: splitUser.id,
          occurredAt: { gte: walkStart },
          action: { notIn: ['READ', 'PRINT', 'EXPORT'] },
        },
        select: { resourceType: true, resourceId: true, action: true },
      })
    )
      .filter((row) => world.surRows.has(row.resourceId))
      .map((row) => `${row.action} ${row.resourceType} ${row.resourceId}`);
    const auditedSur = trail
      .filter((row) => world.surRows.has(row.resourceId))
      .map((row) => `${row.action} ${row.resourceType} ${row.resourceId}`);

    const reportPath = process.env.SITE_ISOLATION_REPORT;
    if (reportPath) {
      writeFileSync(
        reportPath,
        [
          `${calls.length} llamadas · ${crosses.length} cruzadas · ${proven.length} con control`,
          `red: ${JSON.stringify(networkRoutes.sort())}`,
          `sin datos: ${JSON.stringify(noData.sort())}`,
          `sin control: ${JSON.stringify(unproven.sort())}`,
          `no rechazadas: ${JSON.stringify(notRefused.sort())}`,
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
      .soft(splitWrites, 'la bitácora de la cuenta repartida escribe en Sur')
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
    // Network, route by route: a route that starts naming only network rows
    // (a renamed parameter, a segment that now reads as a catalogue) moves.
    expect.soft(networkRoutes.sort()).toEqual([...NETWORK_ROUTES].sort());
    expect
      .soft(networkShowsSur.sort(), 'rutas de red que enseñan filas de Sur')
      .toEqual(Object.keys(NETWORK_SHOWS_SUR).sort());
    // And no reason is left behind that nothing uses.
    expect
      .soft(Object.keys(NETWORK_TABLES).filter((t) => !network.has(t)))
      .toEqual([]);
    expect.soft(crosses.length).toBeGreaterThan(40);
    expect.soft(notRefused.sort()).toEqual(Object.keys(NOT_REFUSED).sort());
    expect.soft(unproven.sort()).toEqual(Object.keys(SIN_CONTROL).sort());
    expect.soft(splitCannotRead, 'la cuenta repartida no lee Sur').toEqual([]);
    // What the split account is not refused on is what Norte is not either.
    expect
      .soft(
        splitNotRefused.filter((entry) => {
          const key = entry.slice(0, entry.indexOf(' →'));
          return !(key in NOT_REFUSED) && !(key in SPLIT_NOT_PROVEN);
        }),
        'escrituras de la cuenta repartida en Sur que no se rechazan',
      )
      .toEqual([]);
    expect(proven.length).toBeGreaterThan(150);
  }, 1_800_000);
});

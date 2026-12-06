import { NestFactory } from '@nestjs/core';
import { createRequire } from 'node:module';

import type { AppModule as AppModuleType } from '../../src/app.module.ts';
import type { AgendaFlowService as AgendaType } from '../../src/modules/agenda/application/agenda-flow.service.ts';
import type { BookingService as BookingType } from '../../src/modules/agenda/application/booking.service.ts';
import type { EncounterCheckoutService as CheckoutType } from '../../src/modules/billing/application/encounter-checkout.service.ts';
import type { InvoicingService as InvoicingType } from '../../src/modules/billing/application/invoicing.service.ts';
import type { PatientAccountService as AccountsType } from '../../src/modules/billing/application/patient-account.service.ts';
import type { CertificateService as CertificatesType } from '../../src/modules/certificates/application/certificate.service.ts';
import type { ClinicalCodingService as CodingType } from '../../src/modules/encounter/application/clinical-coding.service.ts';
import type { ClinicalNoteService as NotesType } from '../../src/modules/encounter/application/clinical-note.service.ts';
import type { EncounterService as EncounterType } from '../../src/modules/encounter/application/encounter.service.ts';
import type { NoKnownAllergiesService as NoAllergiesType } from '../../src/modules/clinical-record/application/no-known-allergies.service.ts';
import type { PatientAllergyService as AllergiesType } from '../../src/modules/clinical-record/application/patient-allergy.service.ts';
import type { PatientHistoryService as HistoryType } from '../../src/modules/clinical-record/application/patient-history.service.ts';
import type { ViolenceScreeningService as ScreeningType } from '../../src/modules/encounter/application/violence-screening.service.ts';
import type { DiagnosticReportService as ReportsType } from '../../src/modules/orders/application/diagnostic-report.service.ts';
import type { ServiceOrderService as OrdersType } from '../../src/modules/orders/application/service-order.service.ts';
import type { PatientsService as PatientsType } from '../../src/modules/patients/application/patients.service.ts';
import type { PrescriptionService as PrescriptionsType } from '../../src/modules/prescription/application/prescription.service.ts';
import type { WrittenItem } from '../../src/modules/prescription/domain/written-item.ts';
import type { ClinicalDate as BrandedDate } from '../../src/shared/domain/clinic-time.ts';
import type { PrismaService as PrismaType } from '../../src/shared/infrastructure/prisma/prisma.service.ts';

import {
  childDose,
  resultsFor,
  SCENARIOS,
  vitalsFor,
} from './clinical-content.mts';
import { installMovableClock } from './movable-clock.mts';
import {
  addDays,
  clinicalDateOf,
  setHolidays,
  planAgenda,
  planPatients,
  planVisits,
  SLOT_MINUTES,
  type PlannedPatient,
  type Scenario,
} from './plan.mts';

/**
 * The patients, their months of history and the doctor's agenda, seeded
 * THROUGH THE APPLICATION SERVICES so every invariant they guard holds (a
 * signed 002 discharges, an issued receta checks the allergies, the laboratory
 * flags its own results, an invoice takes its sequential…). The process clock
 * is moved to each visit's hour so the services stamp it then.
 *
 * Run by `pnpm db:evaluacion` after the catalogues; needs `dist/`.
 */
const clock = installMovableClock();
const realNow = new Date();

const compiled = createRequire(import.meta.url);
const load = <T,>(path: string, name: string): T =>
  (compiled(`../../dist/${path}.js`) as Record<string, T>)[name]!;
// AU-102 (D-439 §1). A writer with no person behind it: as `clinica_app`
// (DB_SESSION_ROLE of the development `.env`) with no site scope, the five
// tables of each site read empty and refuse its rows. It writes as the owner,
// like the seeds. Before AppModule is loaded: its configuration reads it then.
process.env.DB_SESSION_ROLE = '';
const AppModule = load<typeof AppModuleType>('app.module', 'AppModule');

const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] }); // prettier-ignore
const get = <T,>(path: string, name: string): T =>
  app.get(load<new (...args: never[]) => T>(path, name), { strict: false });

const prisma = get<PrismaType>('shared/infrastructure/prisma/prisma.service', 'PrismaService'); // prettier-ignore
const booking = get<BookingType>('modules/agenda/application/booking.service', 'BookingService'); // prettier-ignore
const agenda = get<AgendaType>('modules/agenda/application/agenda-flow.service', 'AgendaFlowService'); // prettier-ignore
const encounters = get<EncounterType>('modules/encounter/application/encounter.service', 'EncounterService'); // prettier-ignore
const notes = get<NotesType>('modules/encounter/application/clinical-note.service', 'ClinicalNoteService'); // prettier-ignore
const coding = get<CodingType>('modules/encounter/application/clinical-coding.service', 'ClinicalCodingService'); // prettier-ignore
const screening = get<ScreeningType>('modules/encounter/application/violence-screening.service', 'ViolenceScreeningService'); // prettier-ignore
const allergies = get<AllergiesType>('modules/clinical-record/application/patient-allergy.service', 'PatientAllergyService'); // prettier-ignore
const noAllergies = get<NoAllergiesType>('modules/clinical-record/application/no-known-allergies.service', 'NoKnownAllergiesService'); // prettier-ignore
const histories = get<HistoryType>('modules/clinical-record/application/patient-history.service', 'PatientHistoryService'); // prettier-ignore
const prescriptions = get<PrescriptionsType>('modules/prescription/application/prescription.service', 'PrescriptionService'); // prettier-ignore
const orders = get<OrdersType>('modules/orders/application/service-order.service', 'ServiceOrderService'); // prettier-ignore
const reports = get<ReportsType>('modules/orders/application/diagnostic-report.service', 'DiagnosticReportService'); // prettier-ignore
const certificates = get<CertificatesType>('modules/certificates/application/certificate.service', 'CertificateService'); // prettier-ignore
const checkout = get<CheckoutType>('modules/billing/application/encounter-checkout.service', 'EncounterCheckoutService'); // prettier-ignore
const invoicing = get<InvoicingType>('modules/billing/application/invoicing.service', 'InvoicingService'); // prettier-ignore
const accounts = get<AccountsType>('modules/billing/application/patient-account.service', 'PatientAccountService'); // prettier-ignore
const patientsService = get<PatientsType>('modules/patients/application/patients.service', 'PatientsService'); // prettier-ignore

const MINUTE = 60_000;
const DAY = 86_400_000;
const userId = async (email: string) =>
  (await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id; // prettier-ignore
const DOCTOR = await prisma.practitioner.findFirstOrThrow({
  where: { user: { email: 'medico@clinica.ec' } },
  select: { id: true, userId: true, user: { select: { firstName: true, lastName: true } } }, // prettier-ignore
});
const NURSE = await userId('enfermeria@clinica.ec');
const RECEPTION = await userId('recepcion@clinica.ec');
const CASHIER = await userId('caja@clinica.ec');
// The site where medico@ attends 08–12 and 14–18 (seed-agenda).
const SITE = (
  await prisma.practitionerScheduleRule.findFirstOrThrow({
    where: {
      practitionerId: DOCTOR.id,
      startTime: new Date('1970-01-01T08:00:00Z'),
    }, // fecha-fija: hora de pared 08:00
    select: { siteId: true },
  })
).siteId;
const EMISSION_POINT =
  (await prisma.emissionPoint.findFirstOrThrow({ where: { siteId: SITE, code: '001' }, select: { id: true } })) // prettier-ignore
  .id;
const CASH = (await prisma.paymentMethod.findFirstOrThrow({ where: { sriCode: '01' }, select: { id: true } })).id; // prettier-ignore
const SELF_PAY = (await prisma.payer.findUniqueOrThrow({ where: { code: 'PARTICULAR' }, select: { id: true } })).id; // prettier-ignore
const as = (id: string) => ({ userId: id, sites: 'all' as const, signSites: 'all' as const }); // prettier-ignore

async function concept(system: string, code: string): Promise<string> {
  const row = await prisma.catalogConcept.findFirst({
    where: { code, system: { code: system }, validTo: null },
    select: { id: true },
  });
  if (!row) throw new Error(`Falta en el catálogo ${system}: ${code}`);
  return row.id;
}
const serviceId = async (code: string) =>
  (await prisma.service.findUniqueOrThrow({ where: { code }, select: { id: true } })).id; // prettier-ignore
const analyteId = async (code: string) =>
  (await prisma.analyteDefinition.findUniqueOrThrow({ where: { code }, select: { id: true } })).id; // prettier-ignore

// --- The run ------------------------------------------------------------

const started = performance.now();
const planned = planPatients(realNow);
// History starts when the catalogues it uses came into force (CNMB 2026).
const inForce = await prisma.catalogConcept.aggregate({
  where: { system: { code: { in: ['CNMB', 'CIE10', 'DPA'] } } },
  _max: { validFrom: true },
});
// No visit on a national holiday (the `holiday` table the seeds loaded).
setHolidays(
  (await prisma.holiday.findMany({ where: { siteId: null }, select: { date: true } })).map((h) => h.date.toISOString().slice(0, 10)), // prettier-ignore
);
const visits = planVisits(planned, realNow, addDays(inForce._max.validFrom!.toISOString().slice(0, 10), 1)); // prettier-ignore
const firstVisitAt = new Map<number, Date>();
for (const v of visits) if (!firstVisitAt.has(v.patient)) firstVisitAt.set(v.patient, v.at); // prettier-ignore
const SCENARIO_OF = new Map(visits.map((v) => [`${v.patient}:${v.ordinal}`, v.scenario])); // prettier-ignore
const consultation = {
  first: await serviceId('CONS-MG-PV'),
  subsequent: await serviceId('CONS-MG-SUB'),
};
const cache = new Map<string, string>();
const cached = async (key: string, find: () => Promise<string>) => {
  if (!cache.has(key)) cache.set(key, await find());
  return cache.get(key)!;
};

// Patients, registered by reception a year ago.
const mestizo = await concept('ETHNICITY', '6');
const parishes = await prisma.catalogConcept.findMany({
  where: {
    system: { code: 'DPA' },
    code: { startsWith: '1701' },
    validTo: null,
  },
  select: { id: true, code: true },
  orderBy: { code: 'asc' },
});
const patientIds: string[] = [];
const STREETS = ['Av. 10 de Agosto', 'Calle Bolívar', 'Av. América', 'Calle García Moreno', 'Av. Mariscal Sucre', 'Calle Rocafuerte']; // prettier-ignore
for (const p of planned) {
  clock.moveTo(new Date(firstVisitAt.get(p.index)!.getTime() - 3 * DAY));
  const created = await patientsService.create(
    {
      familyName: p.familyName,
      secondFamilyName: p.secondFamilyName,
      givenName: p.givenName,
      secondGivenName: p.secondGivenName,
      sex: p.sex,
      birthDate: new Date(`${p.birthDate}T00:00:00Z`),
      birthDateEstimated: false,
      phone: p.phone,
      residenceAddressLine: `${STREETS[p.index % STREETS.length]} N${10 + p.index}-${20 + p.index * 3}`, // prettier-ignore
      residenceParishConceptId: parishes[(p.index * 7) % parishes.length]!.id,
      countryOfNationalityCode: 'ECU',
      identifier: { type: 'CEDULA', issuingCountry: 'ECU', value: p.cedula },
    },
    { userId: RECEPTION },
    new Date(),
  );
  patientIds.push(created.id);
}
step(`${planned.length} pacientes`);

// Allergies and history, taken by the doctor at the first visit's date.
async function chartBackground(p: PlannedPatient, at: Date) {
  clock.moveTo(at);
  const patientId = patientIds[p.index]!;
  if (p.allergies === null) {
    await noAllergies.assertNoKnownAllergies(patientId, as(DOCTOR.userId), {
      prescribes: true,
    });
  } else {
    for (const a of p.allergies) {
      await allergies.record({ patientId, substanceText: a.substance, reaction: a.reaction, criticality: a.criticality, prescribes: true }, as(DOCTOR.userId)); // prettier-ignore
    }
  }
  for (const h of p.history) {
    await histories.record({ patientId, kind: h.kind, description: h.description, relative: h.relative }, as(DOCTOR.userId)); // prettier-ignore
  }
}

let encountersSigned = 0;
let invoicesIssued = 0;
let resultsRegistered = 0;
const pendingResults: { at: Date; orderId: string; service: string; patient: PlannedPatient; ordinal: number }[] = []; // prettier-ignore

/** A whole visit: booked, arrived, prepared, attended, signed, paid. */
async function attend(
  p: PlannedPatient,
  ordinal: number,
  at: Date,
  scenario: Scenario,
  entryId?: string,
) {
  const patientId = patientIds[p.index]!;
  const content = SCENARIOS[scenario];
  const t = (minutes: number) =>
    clock.moveTo(new Date(at.getTime() + minutes * MINUTE));

  let entry = entryId;
  if (!entry) {
    t(-3 * 24 * 60);
    entry = (await book(patientId, at, ordinal === 1 ? consultation.first : consultation.subsequent)).entry.id; // prettier-ignore
  }
  t(-12);
  await agenda.transition({ siteId: SITE, entryId: entry, to: 'CHECKED_IN', emergency: false }, { userId: RECEPTION }); // prettier-ignore
  const encounter = await prepare(patientId, entry, at, p, ordinal, content.complaint, true, content.temperatureC); // prettier-ignore

  t(2);
  const doctor = as(DOCTOR.userId);
  const draft = await notes.draft(
    {
      encounterId: encounter.id,
      formCode: '002',
      formVersion: '1',
      content: {
        motivoConsulta: content.complaint,
        antecedentes: p.history.map((h) => (h.relative ? `${h.relative}: ${h.description}` : h.description)).join('. '), // prettier-ignore
        enfermedadActual: content.illness,
        revisionOrganosSistemas: 'Resto de sistemas sin particularidades',
        examenFisico: content.exam,
        planTratamiento: content.plan,
      },
    },
    doctor,
  );
  t(6);
  for (const [rank, code] of content.codes.entries()) {
    await coding.recordDiagnosis(
      {
        encounterId: encounter.id,
        conceptId: await cached(`CIE10:${code}`, () => concept('CIE10', code)),
        certainty: 'DEFINITIVE',
        occurrence: ordinal === 1 || !['I10.X', 'E11.9', 'E78.5', 'J45.9', 'E03.9', 'Z34.9'].includes(code) ? 'FIRST_TIME' : 'SUBSEQUENT', // prettier-ignore
        rank: rank + 1,
      },
      doctor,
    );
  }
  t(8);
  await screening.record(
    encounter.id,
    {
      result: 'NO_SIGNS',
      types: [],
      actionTaken: null,
      screeningTool: null,
      notification: null,
    },
    doctor,
  );

  if (content.drugs.length > 0) {
    t(10);
    const items: WrittenItem[] = [];
    for (const d of content.drugs) {
      items.push({
        conceptId: await cached(`CNMB:${d.cnmb}`, () =>
          concept('CNMB', d.cnmb),
        ),
        genericName: null,
        dosageForm: d.dosageForm,
        concentration: d.concentration,
        routeCode: d.routeCode,
        quantity: d.quantity,
        doseAmount: d.doseAmount,
        doseUnit: d.doseUnit,
        frequency: d.frequency,
        frequencyText: null,
        durationDays: d.durationDays,
        instructions: d.instructions,
        offFormularyJustification: null,
        ...childDose(d, p, ordinal, at),
      });
    }
    const { prescription: rx } = await prescriptions.compose({ encounterId: encounter.id, warningSigns: 'Acudir a emergencia si hay fiebre persistente, dificultad para respirar o empeoramiento.', nonPharmacologicalAdvice: content.plan, items }, doctor); // prettier-ignore
    t(11);
    await prescriptions.issue(rx.id, rx.revision, doctor);
  }

  if (content.labs.length > 0) {
    t(12);
    const lines = [];
    for (const code of content.labs) lines.push({ serviceId: await cached(`SVC:${code}`, () => serviceId(code)) }); // prettier-ignore
    const order = await orders.compose({ encounterId: encounter.id, category: 'LABORATORY', priority: 'ROUTINE', lines }, doctor); // prettier-ignore
    const issued = await orders.issue(order.id, order.revision, doctor);
    for (const code of content.labs) {
      pendingResults.push({ at: new Date(at.getTime() + DAY + 2 * 3_600_000), orderId: issued.id, service: code, patient: p, ordinal }); // prettier-ignore
    }
  }

  if (content.restDays) {
    t(13);
    const today = clinicalDateOf(new Date());
    await certificates.issue(
      {
        encounterId: encounter.id,
        type: 'MEDICAL_REST',
        restFrom: today as BrandedDate,
        restTo: addDays(today, content.restDays - 1) as BrandedDate,
        includeDiagnosis: true,
        contingencyType: 'GENERAL_ILLNESS',
        maternityAdmissionOn: null,
        birthOn: null,
        maternityDischargeOn: null,
        backdatingReason: null,
        issuedByOtherReason: null,
      },
      doctor,
    );
  }

  t(15);
  // EN-313. The doctor confirms both at the signature that discharges.
  await notes.sign({ encounterId: encounter.id, noteId: draft.id, revision: draft.revision, dischargeCondition: 'ALIVE', visitSequence: ordinal === 1 ? 'FIRST_TIME' : 'SUBSEQUENT', careModality: 'MORBIDITY' }, doctor); // prettier-ignore
  encountersSigned += 1;
  await finishAgenda(entry);

  // Caja.
  t(22);
  const sent = await checkout.sendToCashier({ siteId: SITE, encounterId: encounter.id, payerId: SELF_PAY, userId: CASHIER }); // prettier-ignore
  if (
    sent.raisedChargeIds.length === 0 &&
    sent.statement.charges.length === 0
  ) {
    throw new Error(`Caja no propuso cargos: ${JSON.stringify(sent.skipped)}`);
  }
  const accountId = sent.statement.account.id;
  // The cashier confirms the proposed lines (BI-152) before issuing.
  for (const charge of sent.statement.charges.filter(
    (c) => c.status === 'PLANNED',
  )) {
    await accounts.confirmCharge({
      accountId,
      siteId: SITE,
      chargeId: charge.id,
    });
  }
  await invoicing.issueInvoice(
    { accountId, siteId: SITE, emissionPointId: EMISSION_POINT, receiver: { identificationType: '05', identification: p.cedula, name: `${p.familyName} ${p.secondFamilyName} ${p.givenName} ${p.secondGivenName}` }, paymentMethod: '01', payment: { paymentMethodId: CASH } }, // prettier-ignore
    { userId: CASHIER },
  );
  invoicesIssued += 1;
  const account = await prisma.patientAccount.findUniqueOrThrow({ where: { id: accountId }, select: { status: true } }); // prettier-ignore
  if (account.status === 'OPEN') {
    await accounts.closeAccount({
      accountId,
      siteId: SITE,
      closedById: CASHIER,
    });
  }
}

async function book(patientId: string, at: Date, service: string) {
  return booking.book(
    { siteId: SITE, practitionerId: DOCTOR.id, patientId, startsAt: at, endsAt: new Date(at.getTime() + SLOT_MINUTES * MINUTE), bookingChannel: 'PHONE', serviceId: service, reason: 'Consulta' }, // prettier-ignore
    { userId: RECEPTION },
  );
}

/** Nursing: opens the attention from the appointment and takes the vitals. */
async function prepare(
  patientId: string,
  entryId: string,
  at: Date,
  p: PlannedPatient,
  ordinal: number,
  complaint: string,
  finish = true,
  feverC?: number,
) {
  // prettier-ignore
  clock.moveTo(new Date(at.getTime() - 10 * MINUTE));
  const nurse = as(NURSE);
  const encounter = await encounters.open(
    { siteId: SITE, practitionerId: DOCTOR.id, patientId, agendaEntryId: entryId, startedAt: new Date() }, // prettier-ignore
    nurse,
  );
  await encounters.startVitals(encounter.id, nurse);
  if (finish) {
    clock.moveTo(new Date(at.getTime() - 4 * MINUTE));
    await encounters.recordVitals(encounter.id, { ...vitalsFor(p, ordinal, at, complaint, feverC), measuredAt: new Date() }, nurse); // prettier-ignore
  }
  return encounter;
}

async function finishAgenda(entryId: string) {
  const entry = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entryId }, select: { status: true } }); // prettier-ignore
  if (entry.status === 'CHECKED_IN') {
    await agenda.transition({ siteId: SITE, entryId, to: 'IN_PROGRESS' }, { userId: DOCTOR.userId }); // prettier-ignore
  }
  const again = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entryId }, select: { status: true } }); // prettier-ignore
  if (again.status === 'IN_PROGRESS') {
    await agenda.transition({ siteId: SITE, entryId, to: 'FULFILLED' }, { userId: DOCTOR.userId }); // prettier-ignore
  }
}

async function registerResultsUpTo(limit: Date) {
  pendingResults.sort((a, b) => a.at.getTime() - b.at.getTime());
  while (
    pendingResults.length > 0 &&
    pendingResults[0]!.at.getTime() <= limit.getTime()
  ) {
    const r = pendingResults.shift()!;
    clock.moveTo(r.at);
    const results = [];
    for (const v of resultsFor(
      r.service,
      r.patient,
      r.ordinal,
      SCENARIO_OF.get(`${r.patient.index}:${r.ordinal}`)!,
    )) {
      // prettier-ignore
      const { code, ...value } = v;
      results.push({ analyteDefinitionId: await cached(`AN:${code}`, () => analyteId(code)), ...value }); // prettier-ignore
    }
    const now = new Date();
    const report = await reports.register(
      { orderId: r.orderId, performedById: null, issuedAt: new Date(now.getTime() - 30 * MINUTE), results }, // prettier-ignore
      { userId: NURSE, sites: 'all' },
      now,
    );
    resultsRegistered += 1;
    // A critical value is phoned to the doctor within minutes, with read-back.
    const criticals = await prisma.observationResult.findMany({
      where: { reportId: report.id, abnormalFlag: { in: ['CRITICAL_HIGH', 'CRITICAL_LOW'] } }, // prettier-ignore
      select: { id: true },
    });
    for (const c of criticals) {
      clock.moveTo(new Date(now.getTime() + 15 * MINUTE));
      await reports.notify(
        { resultId: String(c.id), outcome: 'NOTIFIED', readBack: true, recipientKind: 'ORDERING_PRACTITIONER', recipientName: `${DOCTOR.user.firstName} ${DOCTOR.user.lastName}`, channel: 'PHONE', notifiedAt: new Date(now.getTime() + 10 * MINUTE), callerName: 'Laboratorio', callerUserId: NURSE }, // prettier-ignore
        { userId: NURSE, sites: 'all' },
        new Date(),
      );
    }
  }
}

// Past visits, in time order, with the results that came back in between.
for (const p of planned) await chartBackground(p, new Date(firstVisitAt.get(p.index)!.getTime() - 30 * MINUTE)); // prettier-ignore
step('alergias y antecedentes');

for (const [i, v] of visits.entries()) {
  await registerResultsUpTo(v.at);
  await attend(planned[v.patient]!, v.ordinal, v.at, v.scenario);
  if ((i + 1) % 25 === 0) step(`${i + 1}/${visits.length} atenciones`);
}

// Today and the week ahead.
const appointments = planAgenda(planned, realNow);
const lastOrdinal = new Map<number, number>();
for (const v of visits) lastOrdinal.set(v.patient, Math.max(lastOrdinal.get(v.patient) ?? 0, v.ordinal)); // prettier-ignore
const counts: Record<string, number> = {};
for (const a of appointments) {
  const p = planned[a.patient]!;
  const patientId = patientIds[p.index]!;
  clock.moveTo(new Date(Math.min(a.at.getTime(), realNow.getTime()) - 2 * DAY));
  const { entry } = await book(patientId, a.at, consultation.subsequent);
  counts[a.state] = (counts[a.state] ?? 0) + 1;
  if (a.state === 'CONFIRMED') {
    await agenda.transition({ siteId: SITE, entryId: entry.id, to: 'CONFIRMED' }, { userId: RECEPTION }); // prettier-ignore
  } else if (a.state === 'FULFILLED') {
    await registerResultsUpTo(a.at);
    const ordinal = (lastOrdinal.get(p.index) ?? 0) + 1;
    lastOrdinal.set(p.index, ordinal);
    await attend(p, ordinal, a.at, scenarioFor(p), entry.id);
  } else if (a.state === 'CHECKED_IN' || a.state === 'IN_PREPARATION') {
    clock.moveTo(
      new Date(Math.min(a.at.getTime(), realNow.getTime()) - 15 * MINUTE),
    );
    await agenda.transition({ siteId: SITE, entryId: entry.id, to: 'CHECKED_IN', emergency: false }, { userId: RECEPTION }); // prettier-ignore
    if (a.state === 'IN_PREPARATION') {
      await prepare(patientId, entry.id, new Date(Math.min(a.at.getTime(), realNow.getTime())), p, 99, 'Control', false); // prettier-ignore
    }
  }
}
await registerResultsUpTo(realNow);
clock.reset();
// RDACAA self-identification, asked again with today's catalogue.
for (const id of patientIds) {
  await patientsService.correct(id, { ethnicityConceptId: mestizo }, { userId: RECEPTION }); // prettier-ignore
}
step(
  `agenda: ${Object.entries(counts)
    .map(([k, n]) => `${n} ${k}`)
    .join(', ')}`,
);

/** Today's visit repeats the patient's usual reason. */
function scenarioFor(p: PlannedPatient): Scenario {
  return [...visits].reverse().find((v) => v.patient === p.index)!.scenario;
}

const totals = {
  pacientes: await prisma.patient.count(),
  atenciones: await prisma.encounter.count(),
  firmadas: encountersSigned,
  recetas: await prisma.prescription.count({
    where: { status: { not: 'DRAFT' } },
  }),
  resultados: resultsRegistered,
  certificados: await prisma.medicalCertificate.count(),
  facturas: invoicesIssued,
  citas: await prisma.agendaEntry.count(),
  cuentas: await prisma.user.count({ where: { active: true } }),
};
console.log(`\nResumen: ${Object.entries(totals).map(([k, n]) => `${k} ${n}`).join(' · ')}`); // prettier-ignore
await app.close();
clock.uninstall();

function step(label: string) {
  console.log(
    `  · ${label} (${Math.round((performance.now() - started) / 1000)} s)`,
  );
}

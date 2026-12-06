import type { AgendaFlowService } from '../../src/modules/agenda/application/agenda-flow.service.ts';
import type { BookingService } from '../../src/modules/agenda/application/booking.service.ts';
import type { BoardService } from '../../src/modules/agenda/application/board.service.ts';
import type { CashService } from '../../src/modules/billing/application/cash.service.ts';
import type { CreditNoteService } from '../../src/modules/billing/application/credit-note.service.ts';
import type { EncounterCheckoutService } from '../../src/modules/billing/application/encounter-checkout.service.ts';
import type { InvoicingService } from '../../src/modules/billing/application/invoicing.service.ts';
import type { PatientAccountService } from '../../src/modules/billing/application/patient-account.service.ts';
import type { CertificateService } from '../../src/modules/certificates/application/certificate.service.ts';
import type { ClinicalCodingService } from '../../src/modules/encounter/application/clinical-coding.service.ts';
import type { ClinicalNoteService } from '../../src/modules/encounter/application/clinical-note.service.ts';
import type { EncounterExitService } from '../../src/modules/encounter/application/encounter-exit.service.ts';
import type { EncounterService } from '../../src/modules/encounter/application/encounter.service.ts';
import type { NoKnownAllergiesService } from '../../src/modules/clinical-record/application/no-known-allergies.service.ts';
import type { PatientAllergyService } from '../../src/modules/clinical-record/application/patient-allergy.service.ts';
import type { PatientHistoryService } from '../../src/modules/clinical-record/application/patient-history.service.ts';
import type { ReferralService } from '../../src/modules/encounter/application/referral.service.ts';
import type { ViolenceScreeningService } from '../../src/modules/encounter/application/violence-screening.service.ts';
import type { DiagnosticReportService } from '../../src/modules/orders/application/diagnostic-report.service.ts';
import type { ServiceOrderService } from '../../src/modules/orders/application/service-order.service.ts';
import type { PatientsService } from '../../src/modules/patients/application/patients.service.ts';
import type { PrescriptionService } from '../../src/modules/prescription/application/prescription.service.ts';
import type { WrittenItem } from '../../src/modules/prescription/domain/written-item.ts';
import type { Money as MoneyType } from '../../src/modules/billing/domain/money.ts';
import type { ClinicalDate as BrandedDate } from '../../src/shared/domain/clinic-time.ts';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service.ts';
import {
  childDose,
  resultsFor,
  SCENARIOS,
  vitalsFor,
} from '../evaluation/clinical-content.mts';
import type {
  ATTEND_PERMISSION,
  canAttendAt,
} from '../../src/shared/authorisation/attendance.ts';
import type { MovableClock } from '../evaluation/movable-clock.mts';
import {
  scenarioOf,
  type PlannedPatient,
  type Scenario,
} from '../evaluation/plan.mts';

import {
  addDays,
  clinicalDateOf,
  planDay,
  planDemoPatients,
  planToday,
  SLOT_MINUTES,
  slotsOf,
  type DemoVisit,
  type PayerKind,
  type ScheduleRule,
  type TodayAppointment,
} from './plan.mts';

/**
 * `pnpm db:seed:demo` (planes/feat-semilla-demo.md): months of a busy clinic,
 * written THROUGH THE APPLICATION SERVICES with the process clock moved to
 * each instant, as `db:evaluacion` does — so every trigger, version, trail,
 * sequential and laboratory flag is the application's own.
 *
 * ADDS, NEVER DELETES, AND REPEATS WITHOUT DUPLICATING. A day that already has
 * an appointment of a demo patient is skipped; demo patients are found by
 * cédula. A larger `days` only adds the days still missing.
 *
 * Receives the services (and the `Money` class) so the integration suite can
 * hand it the ones of its own Nest context; the script loads them from `dist/`.
 */
export interface DemoServices {
  prisma: PrismaService;
  money: typeof MoneyType;
  booking: BookingService;
  agenda: AgendaFlowService;
  board: BoardService;
  encounters: EncounterService;
  exits: EncounterExitService;
  notes: ClinicalNoteService;
  coding: ClinicalCodingService;
  screening: ViolenceScreeningService;
  allergies: PatientAllergyService;
  noAllergies: NoKnownAllergiesService;
  histories: PatientHistoryService;
  referrals: ReferralService;
  prescriptions: PrescriptionService;
  orders: ServiceOrderService;
  reports: DiagnosticReportService;
  certificates: CertificateService;
  checkout: EncounterCheckoutService;
  invoicing: InvoicingService;
  accounts: PatientAccountService;
  cash: CashService;
  creditNotes: CreditNoteService;
  dispatch: { sweep(limit?: number): Promise<void> };
  patients: PatientsService;
}

export interface DemoOptions {
  /** Past days to fill, counted back from yesterday. */
  days: number;
  clock: MovableClock;
  /** How many demo patients (all of them by default). */
  patients?: number;
  /** Seed today's board too. */
  today?: boolean;
  log?: (line: string) => void;
  /** The hash no password produces (auth's `UNUSABLE_PASSWORD_HASH`). */
  passwordHashing: { UNUSABLE_PASSWORD_HASH: string };
  /** Where a practitioner can attend (D-367): the agenda's own rule, from `dist/`. */
  attendance: {
    ATTEND_PERMISSION: typeof ATTEND_PERMISSION;
    canAttendAt: typeof canAttendAt;
  };
  /** Sign the invented invoices with an active certificate that is not the development one. */
  signWithActiveCertificate?: boolean;
  /** Only for the integration: «now» this far from the real clock. */
  shiftMs?: number;
  /** How long to wait for the SRI to authorise the invoices to credit. */
  authorisationWaitMs?: number;
}

export interface DemoSummary {
  patientsCreated: number;
  daysSeeded: number;
  daysSkipped: number;
  visits: Record<string, number>;
  signed: number;
  invoices: number;
  payments: number;
  results: number;
  referrals: number;
  certificates: number;
  cashCloses: number;
  creditNotes: number;
  today: Record<string, number>;
  /** Visits the application refused, with the first reasons. */
  refused: number;
  refusals: string[];
  /** Parts of a visit the application refused (a prescription, an order…), by reason. */
  omitted: Record<string, number>;
}

const MINUTE = 60_000;
const DAY = 86_400_000;

export async function seedDemo(
  s: DemoServices,
  options: DemoOptions,
): Promise<DemoSummary> {
  const { prisma } = s;
  const { clock } = options;
  const log = options.log ?? (() => undefined);
  // The integration moves «now» a day ahead to see an earlier run's today end.
  const shiftMs = options.shiftMs ?? 0;
  const realNow = new Date(Date.now() + shiftMs);
  const today = clinicalDateOf(realNow);
  const summary: DemoSummary = {
    patientsCreated: 0,
    daysSeeded: 0,
    daysSkipped: 0,
    visits: {},
    signed: 0,
    invoices: 0,
    payments: 0,
    results: 0,
    referrals: 0,
    certificates: 0,
    cashCloses: 0,
    creditNotes: 0,
    today: {},
    refused: 0,
    refusals: [],
    omitted: {},
  };
  const moveTo = (instant: Date) => clock.moveTo(instant);
  const bump = (record: Record<string, number>, key: string) => {
    record[key] = (record[key] ?? 0) + 1;
  };

  // --- What the development seeds left ------------------------------------
  const userId = async (email: string) =>
    (await prisma.user.findUnique({ where: { email }, select: { id: true } }))?.id; // prettier-ignore
  const RECEPTION = await userId('recepcion@clinica.ec');
  async function demoCashier(): Promise<string> {
    const email = 'caja-demo@clinica.ec';
    const found = await userId(email);
    if (found) return found;
    const role = await prisma.role.findUnique({ where: { code: 'CAJA' }, select: { id: true } }); // prettier-ignore
    if (!role) throw new Error('Falta el rol CAJA: corra antes pnpm db:seed.');
    const { UNUSABLE_PASSWORD_HASH } = options.passwordHashing;
    const user = await prisma.user.create({ data: { email, firstName: 'Lucía', lastName: 'Andrade (demostración)', passwordHash: UNUSABLE_PASSWORD_HASH }, select: { id: true } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId: null } }); // prettier-ignore
    return user.id;
  }
  // The invoices' vouchers are signed with the active certificate. One that
  // is not the disposable one of `db:seed:sri-demo` is somebody's real
  // electronic signature: it does not sign invented invoices unless asked.
  const signer = await prisma.signingCertificate.findFirst({ where: { active: true }, select: { subject: true, issuer: true } }); // prettier-ignore
  if (
    signer &&
    !signer.issuer.includes('O=ENTIDAD DE PRUEBA') &&
    !options.signWithActiveCertificate
  ) {
    throw new Error('El certificado de firma activo no es el de desarrollo (db:seed:sri-demo): las facturas de la demostración se firmarían con él. Active el de desarrollo en Administración → Firma electrónica, o confirme con --firmar-con-el-certificado-activo.'); // prettier-ignore
  }
  // The demo's own cashier. An open turn takes every payment of its cashier
  // at the site (BI-251): with the author's `caja@` —or the walk's `caja2@`,
  // which a development database may have used too— the demo's money would
  // land in somebody's drawer. Created as `pnpm db:seed` creates accounts,
  // with a password nobody can type and the CAJA role.
  const CASHIER = await demoCashier();
  const NURSE = (await userId('enfermeria@clinica.ec')) ?? RECEPTION;
  if (!RECEPTION || !NURSE) {
    throw new Error('Falta recepcion@: corra antes pnpm db:seed.');
  }
  const ruleRows = await prisma.practitionerScheduleRule.findMany({
    where: { active: true },
    select: { practitionerId: true, siteId: true, weekday: true, startTime: true, endTime: true, validFrom: true, validTo: true }, // prettier-ignore
  });
  const minuteOf = (time: Date) => time.getUTCHours() * 60 + time.getUTCMinutes(); // prettier-ignore
  // AG-014, AG-218 (D-367). The agenda books a practitioner only at a site
  // linked in `practitioner_site` whose account holds a live grant carrying
  // the permission to attend there or clinic-wide — the same reading as the
  // agenda's repository. A rule it would refuse is left out and counted: who
  // attends where is the clinic's, not the demo's, so no role is granted.
  const attendance = new Map(
    (await prisma.practitioner.findMany({ select: { id: true, active: true, schedulable: true, sites: { select: { siteId: true } }, user: { select: { active: true, roleGrants: { where: { revokedAt: null, role: { active: true, permissions: { some: { permissionCode: options.attendance.ATTEND_PERMISSION } } } }, select: { siteId: true } } } } } })).map((x) => [x.id, x]), // prettier-ignore
  );
  const attendsAt = (practitionerId: string, siteId: string) => {
    const p = attendance.get(practitionerId);
    return !!p && p.active && p.schedulable && p.user.active && p.sites.some((x) => x.siteId === siteId) && options.attendance.canAttendAt(p.user.roleGrants.map((g) => g.siteId), siteId); // prettier-ignore
  };
  const attended = ruleRows.filter((r) => attendsAt(r.practitionerId, r.siteId)); // prettier-ignore
  const unattended = ruleRows.length - attended.length;
  if (unattended > 0) summary.omitted['regla de horario donde el profesional no puede atender (no se agenda en ella)'] = unattended; // prettier-ignore
  const rules: ScheduleRule[] = attended.map((r) => ({
    practitionerId: r.practitionerId,
    siteId: r.siteId,
    weekday: r.weekday,
    startMinute: minuteOf(r.startTime),
    endMinute: minuteOf(r.endTime),
    validFrom: r.validFrom.toISOString().slice(0, 10),
    validTo: r.validTo?.toISOString().slice(0, 10) ?? null,
  }));
  if (ruleRows.length === 0) {
    throw new Error('No hay horarios de profesionales: corra antes pnpm db:seed:agenda.'); // prettier-ignore
  }
  if (rules.length === 0) {
    throw new Error('Ningún profesional puede atender donde tiene horario: su cuenta necesita un rol clínico en esa sede (Administración → Personal).'); // prettier-ignore
  }
  const practitioners = new Map(
    (
      await prisma.practitioner.findMany({
        where: { id: { in: [...new Set(rules.map((r) => r.practitionerId))] } },
        select: { id: true, userId: true, user: { select: { firstName: true, lastName: true } } }, // prettier-ignore
      })
    ).map((p) => [p.id, p]),
  );
  const holidays = new Set(
    (await prisma.holiday.findMany({ where: { siteId: null }, select: { date: true } })).map((h) => h.date.toISOString().slice(0, 10)), // prettier-ignore
  );
  const emissionPoints = new Map(
    (
      await prisma.emissionPoint.findMany({
        where: { active: true },
        orderBy: { code: 'asc' },
        select: { id: true, siteId: true },
      })
    ).map((e) => [e.siteId, e.id]),
  );
  const service = async (code: string) =>
    (await prisma.service.findUniqueOrThrow({ where: { code }, select: { id: true } })).id; // prettier-ignore
  const consultation = {
    first: await service('CONS-MG-PV'),
    subsequent: await service('CONS-MG-SUB'),
  };
  // Each kind of payer by the first ACTIVE one of its codes; the public
  // network is inactive until a clinic signs with it, and then its patients
  // come through an agreement, or pay themselves.
  const activePayers = new Map(
    (await prisma.payer.findMany({ where: { active: true }, select: { code: true, id: true } })).map((x) => [x.code, x.id]), // prettier-ignore
  );
  const firstActive = (...codes: string[]) => codes.map((c) => activePayers.get(c)).find(Boolean); // prettier-ignore
  const particular = firstActive('PARTICULAR');
  if (!particular) throw new Error('Falta el pagador PARTICULAR activo: corra antes pnpm db:seed.'); // prettier-ignore
  const PAYERS: Record<PayerKind, string> = {
    PARTICULAR: particular,
    INSURER: firstActive('SEGURO-PRIVADO-EJEMPLO') ?? particular,
    AGREEMENT: firstActive('CONVENIO-EMPRESA-EJEMPLO') ?? particular,
    PUBLIC: firstActive('IESS', 'MSP', 'ISSFA', 'ISSPOL', 'CONVENIO-EMPRESA-EJEMPLO') ?? particular, // prettier-ignore
  };
  const methodId = async (sriCode: string) => {
    const method = await prisma.paymentMethod.findFirst({ where: { sriCode, active: true }, select: { id: true } }); // prettier-ignore
    if (!method) throw new Error(`Falta una forma de pago activa con el código SRI ${sriCode}: actívela en Administración → Formas de pago.`); // prettier-ignore
    return method.id;
  };
  const METHODS = {
    CASH: { id: await methodId('01'), sri: '01' as const },
    CARD: { id: await methodId('19'), sri: '19' as const },
    TRANSFER: { id: await methodId('20'), sri: '20' as const },
  };
  // A prescription prints the prescriber's ACESS registration in force and the
  // site's city (PR-034), a certificate its canton (CER-036). A site without a
  // parish would leave every visit there without either: it takes the parish
  // of another site of the clinic or, when none has one, a parish of Quito,
  // where the development seed puts its sites. Only what is missing.
  const sites = await prisma.site.findMany({ where: { active: true }, select: { id: true, name: true, parishConceptId: true }, orderBy: { createdAt: 'asc' } }); // prettier-ignore
  const withoutParish = sites.filter((x) => !x.parishConceptId);
  if (withoutParish.length > 0) {
    const parish =
      sites.find((x) => x.parishConceptId)?.parishConceptId ??
      (await prisma.catalogConcept.findFirst({ where: { system: { code: 'DPA' }, code: { startsWith: '1701', not: '1701' } }, orderBy: { code: 'asc' }, select: { id: true } }))?.id; // prettier-ignore
    if (parish) {
      for (const site of withoutParish) {
        await prisma.site.update({ where: { id: site.id }, data: { parishConceptId: parish } }); // prettier-ignore
        log(`${site.name} no tenía parroquia: toma la de la clínica para recetas y certificados`); // prettier-ignore
      }
    }
  }
  const parishOf = new Map(
    (await prisma.site.findMany({ select: { id: true, parishConceptId: true } })).map((x) => [x.id, x.parishConceptId]), // prettier-ignore
  );
  const licence = new Map(
    (await prisma.practitioner.findMany({ select: { id: true, user: { select: { acessRegistration: true, acessExpiresOn: true } } } })).map((x) => [x.id, x.user]), // prettier-ignore
  );
  /** Only who holds an ACESS registration in force that day attends and signs (EN-029, ST-002: a number and its expiry date). */
  const attendsOn = (practitionerId: string, date: string) => {
    const acess = licence.get(practitionerId);
    if (!acess?.acessRegistration?.trim()) return false;
    return !!acess.acessExpiresOn && acess.acessExpiresOn.toISOString().slice(0, 10) >= date; // prettier-ignore
  };
  const openSlots = (date: string) =>
    slotsOf(date, rules).filter((slot) => attendsOn(slot.practitionerId, date));

  const cache = new Map<string, string>();
  const cached = async (key: string, find: () => Promise<string>) => {
    if (!cache.has(key)) cache.set(key, await find());
    return cache.get(key)!;
  };
  const concept = (system: string, code: string) =>
    cached(`${system}:${code}`, async () => {
      const row = await prisma.catalogConcept.findFirst({
        where: { code, system: { code: system }, validTo: null },
        select: { id: true },
      });
      if (!row) throw new Error(`Falta en el catálogo ${system}: ${code}`);
      return row.id;
    });
  const specialty = await prisma.specialty.findFirst({
    where: { name: 'Medicina Interna' },
    select: { id: true },
  });
  const as = (id: string) => ({ userId: id, sites: 'all' as const, signSites: 'all' as const }); // prettier-ignore

  // --- Patients -------------------------------------------------------------
  const planned = planDemoPatients(realNow).slice(0, options.patients);
  const firstDay = addDays(today, -options.days);
  const patientIds = new Map<number, string>();
  const created: string[] = [];
  const parishes = await prisma.catalogConcept.findMany({
    where: { system: { code: 'DPA' }, code: { startsWith: '1701' }, validTo: null }, // prettier-ignore
    select: { id: true },
    orderBy: { code: 'asc' },
  });
  const STREETS = ['Av. 10 de Agosto', 'Calle Bolívar', 'Av. América', 'Calle García Moreno', 'Av. Mariscal Sucre', 'Calle Rocafuerte', 'Av. de la Prensa', 'Calle Olmedo']; // prettier-ignore
  const known = new Map(
    (
      await prisma.patientIdentifier.findMany({
        where: { type: 'CEDULA', issuingCountry: 'ECU', value: { in: planned.map((p) => p.cedula) } }, // prettier-ignore
        select: { value: true, patientId: true },
      })
    ).map((i) => [i.value, i.patientId]),
  );
  for (const p of planned) {
    const existing = known.get(p.cedula);
    if (existing) {
      patientIds.set(p.index, existing);
      continue;
    }
    // Registered by reception a week before the first day, with the history
    // the doctor took at that first visit.
    moveTo(new Date(Date.parse(`${firstDay}T09:00:00-05:00`) - 7 * DAY + p.index * MINUTE)); // prettier-ignore
    const patient = await s.patients.create(
      {
        familyName: p.familyName,
        secondFamilyName: p.secondFamilyName,
        givenName: p.givenName,
        secondGivenName: p.secondGivenName,
        sex: p.sex,
        birthDate: new Date(`${p.birthDate}T00:00:00Z`),
        birthDateEstimated: false,
        phone: p.phone,
        residenceAddressLine: `${STREETS[p.index % STREETS.length]} N${10 + (p.index % 80)}-${20 + p.index}`, // prettier-ignore
        residenceParishConceptId: parishes[(p.index * 7) % parishes.length]?.id,
        countryOfNationalityCode: 'ECU',
        identifier: { type: 'CEDULA', issuingCountry: 'ECU', value: p.cedula },
      },
      { userId: RECEPTION },
      new Date(),
    );
    patientIds.set(p.index, patient.id);
    created.push(patient.id);
    const doctor = as([...practitioners.values()][0]!.userId);
    if (p.allergies === null) {
      await s.noAllergies.assertNoKnownAllergies(patient.id, doctor, { prescribes: true }); // prettier-ignore
    } else {
      for (const a of p.allergies) {
        await s.allergies.record({ patientId: patient.id, substanceText: a.substance, reaction: a.reaction, criticality: a.criticality, prescribes: true }, doctor); // prettier-ignore
      }
    }
    for (const h of p.history) {
      await s.histories.record({ patientId: patient.id, kind: h.kind, description: h.description, relative: h.relative }, doctor); // prettier-ignore
    }
  }
  summary.patientsCreated = created.length;
  log(
    `${planned.length} pacientes de la demostración (${created.length} nuevos)`,
  );

  // How many attentions each already has: the next one's ordinal.
  const ordinals = new Map<string, number>(
    (
      await prisma.encounter.groupBy({
        by: ['patientId'],
        where: { patientId: { in: [...patientIds.values()] } },
        _count: { _all: true },
      })
    ).map((g) => [g.patientId, g._count._all]),
  );

  // The days a demo patient already has an appointment: those are skipped.
  const seededDays = new Set(
    (
      await prisma.agendaEntry.findMany({
        where: {
          patientId: { in: [...patientIds.values()] },
        },
        select: { startsAt: true },
      })
    ).map((e) => clinicalDateOf(e.startsAt)),
  );

  // The story goes forward: a day before the first one seeded would come after
  // its patients' first visit, registration and history. To go further back,
  // seed a new database.
  const earliestSeeded = [...seededDays].sort()[0];

  // --- One visit --------------------------------------------------------------
  const pendingResults: { at: Date; orderId: string; service: string; patient: PlannedPatient; ordinal: number; scenario: Scenario }[] = []; // prettier-ignore
  const laterPayments: { at: Date; siteId: string; invoiceId: string }[] = [];
  const toCredit: { siteId: string; invoiceId: string }[] = [];
  const openTurns = new Set<string>();

  async function book(visit: { siteId: string; practitionerId: string; at: Date }, patientId: string, first: boolean, channel: 'PHONE' | 'WEB') {
    return s.booking.book(
      { siteId: visit.siteId, practitionerId: visit.practitionerId, patientId, startsAt: visit.at, endsAt: new Date(visit.at.getTime() + SLOT_MINUTES * MINUTE), bookingChannel: channel, serviceId: first ? consultation.first : consultation.subsequent, reason: 'Consulta' }, // prettier-ignore
      { userId: RECEPTION! },
    );
  } // prettier-ignore

  async function arrive(siteId: string, entryId: string, triageLevel?: 'RED' | 'YELLOW' | 'GREEN') {
    await s.agenda.transition({ siteId, entryId, to: 'CHECKED_IN', emergency: false, ...(triageLevel ? { triageLevel } : {}) }, { userId: RECEPTION! }); // prettier-ignore
  } // prettier-ignore

  /** Nursing opens the attention from the appointment and, if `finish`, takes the vitals. */
  async function prepare(visit: { siteId: string; practitionerId: string }, patientId: string, entryId: string, measuredAt: Date, p: PlannedPatient, ordinal: number, complaint: string, finish: boolean, feverC?: number) {
    const nurse = as(NURSE!);
    moveTo(new Date(measuredAt.getTime() - 6 * MINUTE));
    const encounter = await s.encounters.open({ siteId: visit.siteId, practitionerId: visit.practitionerId, patientId, agendaEntryId: entryId, startedAt: new Date() }, nurse); // prettier-ignore
    await s.encounters.startVitals(encounter.id, nurse);
    if (finish) {
      moveTo(measuredAt);
      await s.encounters.recordVitals(encounter.id, { ...vitalsFor(p, ordinal, measuredAt, complaint, feverC), measuredAt: new Date() }, nurse); // prettier-ignore
    }
    return encounter;
  } // prettier-ignore

  async function toInProgress(siteId: string, entryId: string, doctorUserId: string) {
    const entry = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: entryId }, select: { status: true } }); // prettier-ignore
    if (entry.status === 'CHECKED_IN') {
      // The doctor lets a late patient in: AG-120's permission, held.
      await s.agenda.transition({ siteId, entryId, to: 'IN_PROGRESS', holds: () => true }, { userId: doctorUserId }); // prettier-ignore
    }
  } // prettier-ignore

  function mayPrescribe(siteId: string, practitionerId: string) {
    const acess = licence.get(practitionerId);
    const today = clinicalDateOf(new Date());
    const reason = !parishOf.get(siteId) ? 'receta: sede sin parroquia'
      : !acess?.acessRegistration?.trim() ? 'receta: profesional sin ACESS'
      : !acess.acessExpiresOn ? 'receta: ACESS sin caducidad'
      : acess.acessExpiresOn.toISOString().slice(0, 10) < today ? 'receta: ACESS vencido'
      : null; // prettier-ignore
    if (reason) bump(summary.omitted, reason);
    return reason === null;
  }

  /** A part of the visit the application may refuse; the visit goes on without it. */
  async function extra(label: string, write: () => Promise<void>) {
    try {
      await write();
    } catch (error) {
      bump(summary.omitted, `${label}: ${why(error)}`);
    }
  }

  /**
   * The consultation proper, from the draft to the signature. `sign: false`
   * leaves it half written, as a doctor in the middle of it.
   */
  async function consult(input: {
    visit: { siteId: string; practitionerId: string; at: Date };
    p: PlannedPatient;
    ordinal: number;
    scenario: Scenario;
    encounterId: string;
    entryId: string;
    start: Date;
    sign: boolean;
    referral: boolean;
  }): Promise<void> {
    const { visit, p, ordinal, scenario, encounterId, start } = input;
    const content = SCENARIOS[scenario];
    const doctorUser = practitioners.get(visit.practitionerId)!.userId;
    const doctor = as(doctorUser);
    const t = (minutes: number) => moveTo(new Date(start.getTime() + minutes * MINUTE)); // prettier-ignore

    t(0);
    await toInProgress(visit.siteId, input.entryId, doctorUser);
    t(2);
    const draft = await s.notes.draft(
      {
        encounterId,
        formCode: '002',
        formVersion: '1',
        content: input.sign
          ? {
              motivoConsulta: content.complaint,
              antecedentes: p.history.map((h) => (h.relative ? `${h.relative}: ${h.description}` : h.description)).join('. '), // prettier-ignore
              enfermedadActual: content.illness,
              revisionOrganosSistemas: 'Resto de sistemas sin particularidades',
              examenFisico: content.exam,
              planTratamiento: content.plan,
            }
          : { motivoConsulta: content.complaint, enfermedadActual: content.illness }, // prettier-ignore
      },
      doctor,
    );
    t(6);
    const chronic = ['I10.X', 'E11.9', 'E78.5', 'J45.9', 'E03.9', 'Z34.9'];
    for (const [rank, code] of content.codes.entries()) {
      if (!input.sign && rank > 0) break;
      await s.coding.recordDiagnosis(
        {
          encounterId,
          conceptId: await concept('CIE10', code),
          certainty: input.sign ? 'DEFINITIVE' : 'PRESUMPTIVE',
          occurrence: ordinal === 1 || !chronic.includes(code) ? 'FIRST_TIME' : 'SUBSEQUENT', // prettier-ignore
          rank: rank + 1,
        },
        doctor,
      );
    }
    if (!input.sign) return;

    t(8);
    await s.screening.record(encounterId, { result: 'NO_SIGNS', types: [], actionTaken: null, screeningTool: null, notification: null }, doctor); // prettier-ignore

    if (
      content.drugs.length > 0 &&
      mayPrescribe(visit.siteId, visit.practitionerId)
    ) {
      t(10);
      await extra('receta', async () => {
        const items: WrittenItem[] = [];
        for (const d of content.drugs) {
          items.push({
            conceptId: await concept('CNMB', d.cnmb),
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
            ...childDose(d, p, ordinal, start),
          });
        }
        const { prescription } = await s.prescriptions.compose({ encounterId, warningSigns: 'Acudir a emergencia si hay fiebre persistente, dificultad para respirar o empeoramiento.', nonPharmacologicalAdvice: content.plan, items }, doctor); // prettier-ignore
        t(11);
        await s.prescriptions.issue(
          prescription.id,
          prescription.revision,
          doctor,
        );
      });
    }

    if (content.labs.length > 0) {
      t(12);
      await extra('orden de laboratorio', async () => {
        const lines = [];
        for (const code of content.labs) lines.push({ serviceId: await cached(`SVC:${code}`, () => service(code)) }); // prettier-ignore
        const order = await s.orders.compose({ encounterId, category: 'LABORATORY', priority: 'ROUTINE', lines }, doctor); // prettier-ignore
        const issued = await s.orders.issue(order.id, order.revision, doctor);
        for (const code of content.labs) {
          pendingResults.push({ at: new Date(start.getTime() + DAY + 2 * 3_600_000), orderId: issued.id, service: code, patient: p, ordinal, scenario }); // prettier-ignore
        }
      });
    }

    const restDays = content.restDays;
    // A certificate prints its city of issue, the site's canton (CER-036).
    if (restDays && !parishOf.get(visit.siteId))
      bump(summary.omitted, 'certificado: sede sin parroquia'); // prettier-ignore
    else if (restDays) {
      t(13);
      await extra('certificado', async () => {
        const day = clinicalDateOf(new Date());
        await s.certificates.issue(
          { encounterId, type: 'MEDICAL_REST', restFrom: day as BrandedDate, restTo: addDays(day, restDays - 1) as BrandedDate, includeDiagnosis: true, contingencyType: 'GENERAL_ILLNESS', maternityAdmissionOn: null, birthOn: null, maternityDischargeOn: null, backdatingReason: null, issuedByOtherReason: null }, // prettier-ignore
          doctor,
        );
        summary.certificates += 1;
      });
    }

    let referred = false;
    // Internal medicine for a chronic patient whose control is not enough.
    if (
      input.referral &&
      specialty &&
      ['HTA', 'DM2', 'HTA_DM2'].includes(input.p.profile)
    ) {
      t(14);
      await extra('referencia', async () => {
        await s.referrals.issueReferral(
          encounterId,
          { direction: 'REFERRAL', destination: { mspUnicode: '99999', name: 'Hospital de especialidades (demostración)' }, specialtyId: specialty.id, priority: 'ROUTINE', reason: 'Valoración por medicina interna por control insuficiente', summary: content.plan, respondsToId: null }, // prettier-ignore
          doctor,
        );
        summary.referrals += 1;
        referred = true;
      });
    }

    t(15);
    await s.notes.sign({ encounterId, noteId: draft.id, revision: draft.revision, dischargeCondition: referred ? 'REFERRED' : 'ALIVE', visitSequence: ordinal === 1 ? 'FIRST_TIME' : 'SUBSEQUENT', careModality: 'MORBIDITY' }, doctor); // prettier-ignore
    summary.signed += 1;
    const entry = await prisma.agendaEntry.findUniqueOrThrow({ where: { id: input.entryId }, select: { status: true } }); // prettier-ignore
    if (entry.status === 'IN_PROGRESS') {
      await s.agenda.transition({ siteId: visit.siteId, entryId: input.entryId, to: 'FULFILLED' }, { userId: doctorUser }); // prettier-ignore
    }
  }

  /** Caja: the account, its invoice and how it is paid. */
  async function settle(visit: DemoVisit | (TodayAppointment & { payer: PayerKind; payment: DemoVisit['payment']; creditNote: boolean }), encounterId: string, p: PlannedPatient, at: Date) {
    moveTo(at);
    const sent = await s.checkout.sendToCashier({ siteId: visit.siteId, encounterId, payerId: PAYERS[visit.payer], userId: CASHIER }); // prettier-ignore
    const accountId = sent.statement.account.id;
    for (const charge of sent.statement.charges.filter((c) => c.status === 'PLANNED')) {
      await s.accounts.confirmCharge({ accountId, siteId: visit.siteId, chargeId: charge.id }); // prettier-ignore
    }
    const emissionPointId = emissionPoints.get(visit.siteId);
    // A site without an emission point keeps the account open: owed, not invoiced.
    if (!emissionPointId) return;
    const paidNow = visit.payment === 'CASH' || visit.payment === 'CARD' || visit.payment === 'TRANSFER'; // prettier-ignore
    // BI-254: the invoice declares the form the money will come in with; the
    // half paid at the counter is cash, the rest of the debts a transfer.
    const method = paidNow ? METHODS[visit.payment as 'CASH' | 'CARD' | 'TRANSFER'] : visit.payment === 'PARTIAL' ? METHODS.CASH : METHODS.TRANSFER; // prettier-ignore
    const invoice = await s.invoicing.issueInvoice(
      { accountId, siteId: visit.siteId, emissionPointId, receiver: { identificationType: '05', identification: p.cedula, name: `${p.familyName} ${p.secondFamilyName} ${p.givenName} ${p.secondGivenName}` }, paymentMethod: method.sri, ...(paidNow ? { payment: { paymentMethodId: method.id } } : {}) }, // prettier-ignore
      { userId: CASHIER },
    );
    summary.invoices += 1;
    if (paidNow) {
      summary.payments += 1;
      openTurns.add(visit.siteId);
    }
    if (visit.payment === 'PARTIAL') {
      moveTo(new Date(at.getTime() + 2 * MINUTE));
      const half = s.money.parse(invoice.totals.total.toString()).dividedBy(2);
      await s.cash.collect({ siteId: visit.siteId, invoiceId: invoice.id, paymentMethodId: METHODS.CASH.id, amount: half }, { userId: CASHIER }); // prettier-ignore
      summary.payments += 1;
      openTurns.add(visit.siteId);
    }
    if (visit.payment === 'PAID_LATER') {
      laterPayments.push({ at: new Date(at.getTime() + (20 + (p.index % 25)) * DAY), siteId: visit.siteId, invoiceId: invoice.id }); // prettier-ignore
    }
    if (visit.creditNote) toCredit.push({ siteId: visit.siteId, invoiceId: invoice.id }); // prettier-ignore
    const account = await prisma.patientAccount.findUniqueOrThrow({ where: { id: accountId }, select: { status: true } }); // prettier-ignore
    if (account.status === 'OPEN') {
      await s.accounts.closeAccount({ accountId, siteId: visit.siteId, closedById: CASHIER }); // prettier-ignore
    }
  } // prettier-ignore

  /** Laboratory results and the payers' transfers whose day has come. */
  async function catchUp(limit: Date) {
    pendingResults.sort((a, b) => a.at.getTime() - b.at.getTime());
    while (pendingResults.length > 0 && pendingResults[0]!.at.getTime() <= limit.getTime()) {
      const r = pendingResults.shift()!;
      moveTo(r.at);
      await extra('resultado', async () => {
      const results = [];
      for (const v of resultsFor(r.service, r.patient, r.ordinal, r.scenario)) {
        const { code, ...value } = v;
        results.push({ analyteDefinitionId: await cached(`AN:${code}`, async () => (await prisma.analyteDefinition.findUniqueOrThrow({ where: { code }, select: { id: true } })).id), ...value }); // prettier-ignore
      }
      const now = new Date();
      await s.reports.register({ orderId: r.orderId, performedById: null, issuedAt: new Date(now.getTime() - 30 * MINUTE), results }, { userId: NURSE!, sites: 'all' }, now); // prettier-ignore
      summary.results += 1;
      });
    }
    laterPayments.sort((a, b) => a.at.getTime() - b.at.getTime());
    while (laterPayments.length > 0 && laterPayments[0]!.at.getTime() <= limit.getTime()) {
      const pay = laterPayments.shift()!;
      moveTo(pay.at);
      await extra('pago diferido', async () => {
        await s.cash.collect({ siteId: pay.siteId, invoiceId: pay.invoiceId, paymentMethodId: METHODS.TRANSFER.id, reference: `TRF-${pay.invoiceId.slice(-6).toUpperCase()}` }, { userId: CASHIER }); // prettier-ignore
        summary.payments += 1;
        openTurns.add(pay.siteId);
      });
    }
  } // prettier-ignore

  /** End of the day: caja closes each turn it opened, now and then a little short. */
  async function closeTurns(date: string) {
    for (const siteId of openTurns) {
      moveTo(new Date(`${date}T20:30:00-05:00`));
      let turn: Awaited<ReturnType<typeof s.cash.openTurn>>;
      try {
        turn = await s.cash.openTurn({ siteId }, { userId: CASHIER });
      } catch (error) {
        bump(summary.omitted, `cierre de caja: ${why(error)}`);
        continue;
      }
      if (turn.payments.length === 0) continue;
      // A day seeded behind later ones (a rerun with more days): its turn is
      // mixed with later money, and a close cannot go back in time.
      const close = new Date();
      if ((turn.previousSession && turn.previousSession.closedAt > close) || turn.payments.some((p) => new Date(p.receivedAt) > close)) {
        bump(summary.omitted, 'cierre de caja: día sembrado detrás de otros ya cerrados');
        continue;
      } // prettier-ignore
      // Now and then the drawer is two dollars short, never below zero.
      const expected = turn.summary.expectedCash;
      const short = s.money.parse(date.endsWith('5') ? '2' : '0');
      const declared = expected.isGreaterThan(short) ? expected.minus(short) : expected; // prettier-ignore
      try {
        await s.cash.close({ siteId, declaredCash: declared, previousSessionId: turn.previousSession?.id ?? null, seenExpectedCash: expected, note: declared.equals(expected) ? null : 'Faltaron dos dólares de vuelto' }, { userId: CASHIER }); // prettier-ignore
        summary.cashCloses += 1;
      } catch (error) {
        bump(summary.omitted, `cierre de caja: ${why(error)}`);
      }
    }
    openTurns.clear();
  } // prettier-ignore

  async function pastVisit(v: DemoVisit) {
    const p = planned[v.patient]!;
    const patientId = patientIds.get(v.patient)!;
    const ordinal = (ordinals.get(patientId) ?? 0) + 1;
    moveTo(new Date(v.at.getTime() - (2 + (p.index % 4)) * DAY));
    const { entry } = await book(v, patientId, ordinal === 1, p.index % 4 === 0 ? 'WEB' : 'PHONE'); // prettier-ignore
    bump(summary.visits, v.outcome);
    if (v.outcome === 'CANCELLED') {
      moveTo(new Date(v.at.getTime() - DAY));
      await s.agenda.transition({ siteId: v.siteId, entryId: entry.id, to: 'CANCELLED', reason: 'El paciente pidió cambiar la fecha' }, { userId: RECEPTION! }); // prettier-ignore
      return;
    }
    if (v.outcome === 'NO_SHOW') {
      moveTo(new Date(v.at.getTime() + 30 * MINUTE));
      await s.agenda.transition({ siteId: v.siteId, entryId: entry.id, to: 'NO_SHOW' }, { userId: RECEPTION! }); // prettier-ignore
      return;
    }
    const arrival = new Date(v.at.getTime() + v.delayMinutes * MINUTE);
    moveTo(arrival);
    await arrive(v.siteId, entry.id);
    if (v.outcome === 'LEFT') {
      moveTo(new Date(arrival.getTime() + 35 * MINUTE));
      await s.agenda.transition({ siteId: v.siteId, entryId: entry.id, to: 'LEFT_WITHOUT_BEING_SEEN', reason: 'No quiso esperar' }, { userId: RECEPTION! }); // prettier-ignore
      return;
    }
    const scenario = scenarioOf(p, ordinal);
    const content = SCENARIOS[scenario];
    const start = new Date(Math.max(v.at.getTime(), arrival.getTime()) + 8 * MINUTE);
    // Nursing opens 6 min before measuring, never before the check-in.
    const encounter = await prepare(v, patientId, entry.id, new Date(start.getTime() - 1 * MINUTE), p, ordinal, content.complaint, true, content.temperatureC); // prettier-ignore
    ordinals.set(patientId, ordinal);
    if (v.outcome === 'INTERRUPTED') {
      const doctorUser = practitioners.get(v.practitionerId)!.userId;
      moveTo(new Date(start.getTime() + 5 * MINUTE));
      await toInProgress(v.siteId, entry.id, doctorUser);
      await s.exits.discontinue({ encounterId: encounter.id, reason: 'Se retiró antes de terminar la consulta por una urgencia familiar', origin: 'PATIENT', canSignRecords: true }, as(doctorUser)); // prettier-ignore
      return;
    }
    await signedOrAnnulled(encounter.id, v.practitionerId, () => consult({ visit: v, p, ordinal, scenario, encounterId: encounter.id, entryId: entry.id, start, sign: true, referral: v.referral })); // prettier-ignore
    await settle(v, encounter.id, p, new Date(start.getTime() + 22 * MINUTE));
  } // prettier-ignore

  // --- What an earlier run left alive ----------------------------------------
  // An earlier run's «today» left people in the waiting room, a consultation
  // half written and accounts at the counter. The day ends as days end: who
  // never came is a no-show, who waited left, the open attention is
  // discontinued, the signed one is charged, and caja closes that day.
  const startOfToday = new Date(`${today}T00:00:00-05:00`);
  const demoIds = [...patientIds.values()];
  const endOf = (instant: Date) => new Date(`${clinicalDateOf(instant)}T19:30:00-05:00`); // prettier-ignore
  for (const e of await prisma.agendaEntry.findMany({
    where: {
      patientId: { in: demoIds },
      startsAt: { lt: startOfToday },
      status: { in: ['BOOKED', 'CONFIRMED', 'CHECKED_IN'] },
    },
    select: {
      id: true,
      siteId: true,
      startsAt: true,
      status: true,
      encounters: { where: { status: 'OPEN' }, select: { id: true } },
    },
  })) {
    if (e.encounters.length > 0) continue;
    moveTo(endOf(e.startsAt));
    await extra('cierre de un día anterior', async () => {
      await s.agenda.transition(e.status === 'CHECKED_IN' ? { siteId: e.siteId, entryId: e.id, to: 'LEFT_WITHOUT_BEING_SEEN', reason: 'Se fue antes de ser atendido' } : { siteId: e.siteId, entryId: e.id, to: 'NO_SHOW' }, { userId: RECEPTION }); // prettier-ignore
    });
  }
  for (const enc of await prisma.encounter.findMany({
    where: {
      patientId: { in: demoIds },
      startedAt: { lt: startOfToday },
      status: 'OPEN',
    },
    select: { id: true, startedAt: true, practitionerId: true },
  })) {
    moveTo(endOf(enc.startedAt));
    await extra('cierre de un día anterior', async () => {
      await s.exits.discontinue({ encounterId: enc.id, reason: 'Se retiró antes de terminar la atención', origin: 'PATIENT', canSignRecords: true }, as(practitioners.get(enc.practitionerId)?.userId ?? NURSE)); // prettier-ignore
    });
  }
  for (const enc of await prisma.encounter.findMany({
    where: {
      patientId: { in: demoIds },
      startedAt: { lt: startOfToday },
      status: { in: ['COMPLETED', 'DISCHARGED'] },
      accounts: { none: {} },
    },
    select: { id: true, siteId: true, startedAt: true, patientId: true },
  })) {
    const p = planned.find((x) => patientIds.get(x.index) === enc.patientId);
    if (!p) continue;
    await extra('cobro de un día anterior', () => settle({ siteId: enc.siteId, payer: 'PARTICULAR', payment: 'CASH', creditNote: false } as never, enc.id, p, endOf(enc.startedAt))); // prettier-ignore
  }
  // And caja closes each day whose money is still in an open turn.
  for (const siteId of new Set(rules.map((r) => r.siteId))) {
    const turn = await s.cash.openTurn({ siteId }, { userId: CASHIER });
    const days = [...new Set(turn.payments.map((x) => clinicalDateOf(new Date(x.receivedAt))))].filter((d) => d < today).sort(); // prettier-ignore
    for (const d of days) {
      openTurns.add(siteId);
      await closeTurns(d);
    }
  }

  // --- The past, day by day ---------------------------------------------------
  for (let d = options.days; d >= 1; d -= 1) {
    const date = addDays(today, -d);
    if (seededDays.has(date)) {
      summary.daysSkipped += 1;
      continue;
    }
    if (earliestSeeded && date < earliestSeeded) {
      bump(summary.omitted, 'día anterior al primero sembrado (siembre una base nueva)'); // prettier-ignore
      continue;
    }
    const visits = planDay(date, openSlots(date), planned, holidays);
    if (visits.length === 0) continue;
    for (const v of visits) {
      await catchUp(v.at);
      try {
        await pastVisit(v);
      } catch (error) {
        refuse(date, v.outcome, error);
      }
    }
    await catchUp(new Date(`${date}T20:00:00-05:00`));
    await closeTurns(date);
    summary.daysSeeded += 1;
    if (summary.daysSeeded % 10 === 0) log(`${summary.daysSeeded} días sembrados (hasta ${date})`); // prettier-ignore
  }
  // Yesterday's close takes what fell due until then; today's results and
  // transfers come in after the board. Whatever falls due later stays as it
  // would in the clinic: a result not back yet, an invoice still owed.
  const yesterday = addDays(today, -1);
  if (options.days >= 1 && !seededDays.has(yesterday)) {
    await catchUp(new Date(`${yesterday}T20:00:00-05:00`));
    await closeTurns(yesterday);
  }

  // --- Today ------------------------------------------------------------------
  if (options.today !== false && !seededDays.has(today)) {
    const appointments = planToday(
      realNow,
      openSlots(today),
      planned,
      holidays,
    );
    const notAfterNow = (instant: Date) => new Date(Math.min(instant.getTime(), realNow.getTime() - 2 * MINUTE)); // prettier-ignore
    for (const a of appointments) {
      try {
        await todayVisit(a, notAfterNow);
        bump(summary.today, a.state);
      } catch (error) {
        refuse(today, a.state, error);
      }
    }
  }
  await catchUp(new Date(realNow.getTime() - 30 * MINUTE));

  async function todayVisit(a: TodayAppointment, notAfterNow: (i: Date) => Date) {
    const p = planned[a.patient]!;
    const patientId = patientIds.get(a.patient)!;
    const ordinal = (ordinals.get(patientId) ?? 0) + 1;
    moveTo(new Date(Math.min(a.at.getTime(), realNow.getTime()) - 2 * DAY));
    const { entry } = await book(a, patientId, ordinal === 1, 'PHONE');
    const setNote = async () => {
      if (!a.boardNote) return;
      moveTo(notAfterNow(new Date(realNow.getTime() - 3 * MINUTE)));
      await s.board.setBoardNote({ siteId: a.siteId, entryId: entry.id, boardNote: a.boardNote }, { userId: RECEPTION! }); // prettier-ignore
    };
    switch (a.state) {
      case 'BOOKED':
        return setNote();
      case 'CONFIRMED':
        moveTo(new Date(realNow.getTime() - 3 * 3_600_000));
        await s.agenda.transition({ siteId: a.siteId, entryId: entry.id, to: 'CONFIRMED' }, { userId: RECEPTION! }); // prettier-ignore
        return setNote();
      case 'CANCELLED':
        moveTo(new Date(realNow.getTime() - 3 * 3_600_000));
        await s.agenda.transition({ siteId: a.siteId, entryId: entry.id, to: 'CANCELLED', reason: 'Viaje imprevisto' }, { userId: RECEPTION! }); // prettier-ignore
        return;
      case 'NO_SHOW':
        moveTo(notAfterNow(new Date(a.at.getTime() + 30 * MINUTE)));
        await s.agenda.transition({ siteId: a.siteId, entryId: entry.id, to: 'NO_SHOW' }, { userId: RECEPTION! }); // prettier-ignore
        return;
    }
    // Everyone else came. Who is still in the building arrived just now or early.
    const live = a.state === 'IN_PREPARATION' || a.state === 'IN_CONSULTATION';
    // Who is in preparation or consultation arrived early enough for nursing
    // to open the attention after the check-in.
    const arrival = notAfterNow(new Date(Math.min(a.at.getTime() - 5 * MINUTE, live ? realNow.getTime() - 30 * MINUTE : Infinity))); // prettier-ignore
    moveTo(arrival);
    await arrive(a.siteId, entry.id, a.state === 'WAITING' ? a.triage : undefined);
    if (a.state === 'WAITING') return setNote();
    const scenario = scenarioOf(p, ordinal);
    const content = SCENARIOS[scenario];
    const start = live ? new Date(arrival.getTime() + 15 * MINUTE) : new Date(a.at.getTime() + 5 * MINUTE); // prettier-ignore
    const encounter = await prepare(a, patientId, entry.id, live ? new Date(start.getTime() - 1 * MINUTE) : new Date(start.getTime() - 3 * MINUTE), p, ordinal, content.complaint, a.state !== 'IN_PREPARATION', content.temperatureC); // prettier-ignore
    ordinals.set(patientId, ordinal);
    if (a.state === 'IN_PREPARATION') return setNote();
    if (a.state === 'IN_CONSULTATION') {
      await consult({ visit: a, p, ordinal, scenario, encounterId: encounter.id, entryId: entry.id, start, sign: false, referral: false }); // prettier-ignore
      return setNote();
    }
    await consult({ visit: a, p, ordinal, scenario, encounterId: encounter.id, entryId: entry.id, start, sign: true, referral: false }); // prettier-ignore
    if (a.state === 'COMPLETED') {
      await settle({ ...a, payer: 'PARTICULAR', payment: a.patient % 2 === 0 ? 'CASH' : 'CARD', creditNote: false }, encounter.id, p, notAfterNow(new Date(start.getTime() + 22 * MINUTE))); // prettier-ignore
    }
    return setNote();
  } // prettier-ignore

  /**
   * If the signature never comes, the attention is annulled with its reason
   * rather than left open on somebody's board for ever.
   */
  async function signedOrAnnulled(encounterId: string, practitionerId: string, write: () => Promise<void>) {
    try {
      await write();
    } catch (error) {
      const row = await prisma.encounter.findUnique({ where: { id: encounterId }, select: { status: true } }); // prettier-ignore
      if (row?.status === 'OPEN') {
        await s.exits.annul({ encounterId, reason: 'Registro de demostración incompleto: la aplicación rechazó un paso', signSites: 'all' }, as(practitioners.get(practitionerId)!.userId)).catch(() => undefined); // prettier-ignore
      }
      throw error;
    }
  } // prettier-ignore

  /** The error's class and, for a database refusal, the rule it broke. */
  function why(error: unknown): string {
    if (!(error instanceof Error)) return 'error';
    const rule = /([a-z_]+): /.exec(error.message.split('\n').filter(Boolean).at(-1) ?? '')?.[1]; // prettier-ignore
    if (process.env.DEMO_DEBUG) console.error(error);
    return error.constructor.name.startsWith('Prisma') && rule ? `${error.constructor.name} (${rule})` : error.constructor.name; // prettier-ignore
  }

  function refuse(date: string, what: string, error: unknown) {
    summary.refused += 1;
    const reason = error instanceof Error ? `${error.constructor.name}: ${error.message}` : String(error); // prettier-ignore
    if (summary.refusals.length < 10) summary.refusals.push(`${date} ${what}: ${reason}`); // prettier-ignore
    bump(summary.omitted, `visita entera: ${why(error)}`);
  }

  // --- Back to now ------------------------------------------------------------
  clock.reset();
  if (shiftMs) clock.moveTo(new Date(Date.now() + shiftMs));
  // A few invoices go back with a credit note — once the SRI authorised them.
  // A credit note needs its invoice AUTHORISED (BI-120): sign and send what
  // is pending now, and give the SRI of this database a while to answer.
  if (toCredit.length > 0) {
    await s.dispatch.sweep();
    const ids = toCredit.map((c) => c.invoiceId);
    const deadline = Date.now() + (options.authorisationWaitMs ?? 90_000);
    for (;;) {
      const waiting = await prisma.invoice.count({ where: { id: { in: ids }, status: 'ISSUED' } }); // prettier-ignore
      if (waiting === 0 || Date.now() > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
  for (const c of toCredit) {
    const { status } = await prisma.invoice.findUniqueOrThrow({ where: { id: c.invoiceId }, select: { status: true } }); // prettier-ignore
    if (status !== 'AUTHORISED') {
      bump(
        summary.omitted,
        'nota de crédito: el SRI aún no autoriza la factura',
      );
      continue;
    }
    try {
      await s.creditNotes.issue({ invoiceId: c.invoiceId, siteId: c.siteId, reasonCode: 'OTHER', reasonText: 'Devolución acordada con el paciente' }, { userId: CASHIER }); // prettier-ignore
      summary.creditNotes += 1;
    } catch (error) {
      bump(summary.omitted, `nota de crédito: ${why(error)}`);
    }
  }
  return summary;
}

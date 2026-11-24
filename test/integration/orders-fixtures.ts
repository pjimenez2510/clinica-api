import type { PrismaClient } from '@prisma/client';

import type {
  NewServiceOrder,
  ServiceOrderRepository,
  ServiceOrderView,
} from '../../src/modules/orders/domain/service-order.repository';

import {
  createEncounter,
  createExamService,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';
import { orderAudit } from './setup/write-audit';

/**
 * The rows an order needs before it can exist, WITH THE VALUES OF THE REAL
 * SEED.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY THE SEED AND NOT ROUND NUMBERS
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * `prisma/seed-billing.mts` ships three complete exams, eighteen analytes and
 * twenty-one ranges, and two of those rows are the ones that decide whether
 * this module is correct: `HB`, whose reference range DIFFERS BY SEX
 * (13,0–17,0 `MALE`, 12,0–15,5 `FEMALE`), and `GLU`, which carries a CRITICAL
 * band (below 40, above 400). A fixture with `low: 10, high: 20` would test
 * the comparison operator and stop testing the case the clinic actually meets.
 *
 * ⚠️ THE SEED ITSELF IS NOT LOADED, and it cannot be: `useDatabase` truncates
 * every table between tests, which is what keeps a failure reproducible. So
 * the VALUES are copied and the file says so — if the seed's ranges change,
 * these must too, and the comment is where whoever changes them will look.
 *
 * ⚠️ SHARED BETWEEN THE TWO SUITES ON PURPOSE. A copy in each is two copies
 * that drift, and the one that drifts is the one nobody re-checks.
 */

/** A tariff concept, which `service_order_item.concept_id` names when there is one (ORD-004). */
export async function aTariffConcept(
  prisma: PrismaClient,
  options: {
    code?: string;
    systemCode?: string;
    validFrom?: Date;
    validTo?: Date;
  } = {},
) {
  const systemCode = options.systemCode ?? 'TARIFF';
  const system = await prisma.catalogSystem.upsert({
    where: { code: systemCode },
    create: { code: systemCode, name: `Catálogo ${systemCode}` },
    update: {},
  });

  return prisma.catalogConcept.create({
    data: {
      systemId: system.id,
      code: options.code ?? `T-${Math.floor(Math.random() * 1e6)}`,
      display: 'Biometría hemática',
      // Vigente desde mucho antes de cualquier atención de los fixtures; las
      // pruebas que miran la vigencia pasan la suya.
      validFrom: options.validFrom ?? new Date('2020-01-01'), // fecha-fija: vigente desde siempre
      validTo: options.validTo ?? null,
    },
  });
}

/** ORD-004, BI-285. The MSP codes of the two seeded exams. */
export const BH_MSP_CODE = 'MSP-BH';
export const GLUCOSE_MSP_CODE = 'MSP-GLUCOSA-AYUNAS';

/**
 * The exam and its analytes, WITH THE VALUES OF THE REAL SEED: `HB` split by
 * sex, `GLU` with a critical band. Round numbers would stop testing the case
 * the clinic will actually meet.
 */
export async function seedExams(prisma: PrismaClient) {
  const hb = await prisma.analyteDefinition.create({
    data: {
      code: 'HB',
      name: 'Hemoglobina',
      loincCode: '718-7',
      unit: 'g/dL',
      valueType: 'NUMERIC',
      decimals: 1,
      referenceRanges: {
        create: [
          {
            sex: 'MALE',
            rangeKind: 'REFERENCE',
            low: '13.0',
            high: '17.0',
            validFrom: new Date(),
          },
          {
            sex: 'FEMALE',
            rangeKind: 'REFERENCE',
            low: '12.0',
            high: '15.5',
            validFrom: new Date(),
          },
        ],
      },
    },
  });

  const glu = await prisma.analyteDefinition.create({
    data: {
      code: 'GLU',
      name: 'Glucosa en ayunas',
      loincCode: '2345-7',
      unit: 'mg/dL',
      valueType: 'NUMERIC',
      decimals: 0,
      referenceRanges: {
        create: [
          {
            rangeKind: 'REFERENCE',
            low: '70',
            high: '100',
            validFrom: new Date(),
          },
          {
            rangeKind: 'CRITICAL',
            low: '40',
            high: '400',
            validFrom: new Date(),
          },
        ],
      },
    },
  });

  // BI-284 (ADR-013). The exam IS a service with an order extension; the
  // line freezes the SERVICE's code. ORD-004: its MSP code resolves a TARIFF
  // concept when one is in force, and is no condition to order.
  const bh = await createExamService(prisma, {
    code: 'LAB-BH',
    name: 'Biometría hemática completa',
    mspCode: BH_MSP_CODE,
    exam: {
      form010Section: 'HEMATOLOGÍA',
      specimenType: 'Sangre total con EDTA',
      patientPreparation: 'No requiere ayuno.',
      turnaroundHours: 4,
    },
  });
  await prisma.serviceExamAnalyte.create({
    data: { serviceId: bh.id, analyteDefinitionId: hb.id, position: 1 },
  });

  const glucose = await createExamService(prisma, {
    code: 'LAB-GLUCOSA-AYUNAS',
    name: 'Glucosa en ayunas',
    mspCode: GLUCOSE_MSP_CODE,
    exam: {
      form010Section: 'BIOQUÍMICA',
      patientPreparation: 'Ayuno de 8 a 12 horas.',
      // Deliberately WITHOUT a turnaround: ORD-022's third answer.
    },
  });
  await prisma.serviceExamAnalyte.create({
    data: { serviceId: glucose.id, analyteDefinitionId: glu.id, position: 1 },
  });

  return { hb, glu, bh, glucose };
}

export async function aScene(
  prisma: PrismaClient,
  options: { sex?: 'MALE' | 'FEMALE' } = {},
) {
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma, { sex: options.sex ?? 'FEMALE' });
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
  });
  const exams = await seedExams(prisma);
  // ORD-004. A TARIFF concept in force for each exam's MSP code.
  const concept = await aTariffConcept(prisma, { code: BH_MSP_CODE });
  await aTariffConcept(prisma, { code: GLUCOSE_MSP_CODE });

  return { site, practitioner, patient, encounter, ...exams, concept };
}

export { createSite, createPatient };

/**
 * ORD-095, ORD-098. An ISSUED order, the way the screen gets one: composed as
 * a draft and issued. Most suites need an order that already left the
 * consultation —the only kind a result comes back for (ORD-100)— and taking
 * both steps keeps them on the production path instead of a shortcut.
 */
export async function placeIssued(
  orders: Pick<ServiceOrderRepository, 'compose' | 'issue'>,
  order: Omit<NewServiceOrder, 'audit'>,
): Promise<ServiceOrderView> {
  // ORD-191. Each act with its row; whose it is does not matter here.
  const draft = await orders.compose({ ...order, audit: orderAudit('CREATE') });
  return orders.issue({
    orderId: draft.id,
    revision: draft.revision,
    sites: order.sites,
    audit: orderAudit('UPDATE'),
  });
}

/**
 * ORD-065, ORD-167. The site's on-call role, as a site really has it: with
 * `record:read` and somebody holding it. A role nobody can answer for is no
 * on-call role at all, and the worklist does not escalate to it.
 */
export async function anOnCallRole(prisma: PrismaClient) {
  await aRecordReadPermission(prisma);
  const role = await prisma.role.create({
    data: {
      code: 'GUARDIA_CLINICA',
      name: 'Responsable clínico de guardia',
      permissions: { create: [{ permissionCode: 'record:read' }] },
    },
  });
  const holder = await createUser(prisma);
  await prisma.userRoleGrant.create({
    data: { userId: holder.id, roleId: role.id, siteId: null },
  });
  return role;
}

/**
 * The catalogue row of `record:read`, which the application writes on boot
 * and these suites, built without the application, do not have.
 */
export async function aRecordReadPermission(prisma: PrismaClient) {
  await prisma.permission.upsert({
    where: { code: 'record:read' },
    update: {},
    create: {
      code: 'record:read',
      resource: 'record',
      description: 'Leer la historia clínica',
    },
  });
}

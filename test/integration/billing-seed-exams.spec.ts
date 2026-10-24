import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  seedBilling,
  seedExamCatalogue,
  servicesWithoutExam,
} from '../../prisma/seed-billing.mts';
import { seedSpecialties } from '../../prisma/seed-specialties.mts';

import { useDatabase } from './setup/database';

/**
 * AS-478. Every laboratory and imaging service the seed charges for is an
 * exam the physician —and the assistant— can order; `db:seed:exams` adds
 * only that, on a base that already has its services. Against the real
 * seeds and the real base.
 */
const db = useDatabase();

let prisma: PrismaClient;

beforeEach(() => {
  prisma = db();
});

const SEEDED = [
  'LAB-CREATININA',
  'LAB-ELECTROLITOS',
  'LAB-MICROALBUMINURIA',
  'LAB-TSH',
  'LAB-HBA1C',
  'LAB-PERFIL-LIPIDICO',
  'LAB-QUIMICA',
  'LAB-COPROPARASITARIO',
  'IMG-RX-SIMPLE',
  'IMG-ECO-OBSTETRICA',
];

const examsOf = (codes: readonly string[]) =>
  prisma.serviceExam.findMany({
    where: { service: { code: { in: [...codes] } } },
    select: {
      service: { select: { code: true } },
      _count: { select: { analytes: true } },
    },
  });

describe('AS-478 los exámenes que la semilla cobra, ordenables', () => {
  it('AS-478 ningún servicio de laboratorio o imagen sembrado queda sin su examen', () => {
    expect(servicesWithoutExam()).toEqual([]);
  });

  it('AS-478 la semilla completa deja los diez con su ficha y sus determinaciones', async () => {
    await seedSpecialties(prisma);
    await seedBilling(prisma);

    const exams = await examsOf(SEEDED);
    expect(exams.map((each) => each.service.code).sort()).toEqual([...SEEDED].sort()); // prettier-ignore
    for (const exam of exams) {
      expect(exam._count.analytes, exam.service.code).toBeGreaterThan(0);
    }
    // No invented reference range on the new analytes (AS-478).
    const ranges = await prisma.analyteReferenceRange.count({
      where: { analyteDefinition: { code: { in: ['TSH', 'HBA1C', 'COL-TOTAL', 'CREATININA'] } } }, // prettier-ignore
    });
    expect(ranges).toBe(0);
  });

  it('AS-478 db:seed:exams sólo crea las fichas que faltan: precios, servicios y fichas editadas quedan como estaban', async () => {
    await seedSpecialties(prisma);
    await seedBilling(prisma);
    // A base from before: the TSH without its exam, and the clinic's own edits.
    const tsh = await prisma.service.findUniqueOrThrow({ where: { code: 'LAB-TSH' } }); // prettier-ignore
    await prisma.serviceExamAnalyte.deleteMany({
      where: { serviceId: tsh.id },
    });
    await prisma.serviceExam.delete({ where: { serviceId: tsh.id } });
    await prisma.serviceExam.update({
      where: { serviceId: (await prisma.service.findUniqueOrThrow({ where: { code: 'LAB-BH' } })).id }, // prettier-ignore
      data: { patientPreparation: 'La de la clínica.' },
    });
    const pricesBefore = await prisma.price.findMany({
      orderBy: { id: 'asc' },
    });
    const servicesBefore = await prisma.service.findMany({ orderBy: { id: 'asc' } }); // prettier-ignore

    await seedExamCatalogue(prisma);
    await seedExamCatalogue(prisma);

    expect((await examsOf(['LAB-TSH']))[0]?._count.analytes).toBe(1);
    expect(
      (await prisma.serviceExam.findFirstOrThrow({ where: { service: { code: 'LAB-BH' } } })).patientPreparation, // prettier-ignore
    ).toBe('La de la clínica.');
    expect(await prisma.price.findMany({ orderBy: { id: 'asc' } })).toEqual(pricesBefore); // prettier-ignore
    expect(await prisma.service.findMany({ orderBy: { id: 'asc' } })).toEqual(servicesBefore); // prettier-ignore
  });

  it('AS-478 (revisiones G5, M3, M4) db:seed:exams no recompone un examen que existía, ni repone su código MSP ni rangos', async () => {
    await seedSpecialties(prisma);
    await seedBilling(prisma);
    const bh = await prisma.service.findUniqueOrThrow({ where: { code: 'LAB-BH' } }); // prettier-ignore
    const hb = await prisma.analyteDefinition.findUniqueOrThrow({ where: { code: 'HB' } }); // prettier-ignore
    const glucose = await prisma.analyteDefinition.findUniqueOrThrow({ where: { code: 'GLU' } }); // prettier-ignore
    // Control positivo: the seed gives the glucose its ranges.
    expect(await prisma.analyteReferenceRange.count({ where: { analyteDefinitionId: glucose.id } })).toBeGreaterThan(0); // prettier-ignore
    // The clinic's own decisions.
    await prisma.serviceExamAnalyte.delete({ where: { serviceId_analyteDefinitionId: { serviceId: bh.id, analyteDefinitionId: hb.id } } }); // prettier-ignore
    await prisma.service.update({ where: { id: bh.id }, data: { mspCode: null } }); // prettier-ignore
    const ranges = await prisma.analyteReferenceRange.count();

    await seedExamCatalogue(prisma);

    expect(await prisma.serviceExamAnalyte.count({ where: { serviceId: bh.id, analyteDefinitionId: hb.id } })).toBe(0); // prettier-ignore
    expect((await prisma.service.findUniqueOrThrow({ where: { id: bh.id } })).mspCode).toBeNull(); // prettier-ignore
    // Ranges keep their history (no DELETE): none is added either.
    expect(await prisma.analyteReferenceRange.count()).toBe(ranges);
  });

  it('AS-478 (ronda final M3) el perfil lipídico pide 12 h de ayuno y la química 8 h; una ficha sembrada sin ayuno se pone al día, la editada por la clínica no', async () => {
    await seedSpecialties(prisma);
    await seedBilling(prisma);
    const fasting = async (code: string) => prisma.serviceExam.findFirstOrThrow({ where: { service: { code } }, select: { requiresFasting: true, fastingHours: true, patientPreparation: true } }); // prettier-ignore
    expect(await fasting('LAB-PERFIL-LIPIDICO')).toMatchObject({ requiresFasting: true, fastingHours: 12 }); // prettier-ignore
    expect(await fasting('LAB-QUIMICA')).toMatchObject({ requiresFasting: true, fastingHours: 8 }); // prettier-ignore
    // A base seeded before (the author's): the generic fixture, no fast; and one the clinic edited.
    const lipid = await prisma.service.findUniqueOrThrow({ where: { code: 'LAB-PERFIL-LIPIDICO' } }); // prettier-ignore
    const chemistry = await prisma.service.findUniqueOrThrow({ where: { code: 'LAB-QUIMICA' } }); // prettier-ignore
    await prisma.serviceExam.update({ where: { serviceId: lipid.id }, data: { requiresFasting: false, fastingHours: null, patientPreparation: 'Consulte la preparación con el laboratorio.' } }); // prettier-ignore
    await prisma.serviceExam.update({ where: { serviceId: chemistry.id }, data: { requiresFasting: false, fastingHours: null, patientPreparation: 'La de la clínica.' } }); // prettier-ignore

    await seedExamCatalogue(prisma);

    expect(await fasting('LAB-PERFIL-LIPIDICO')).toMatchObject({ requiresFasting: true, fastingHours: 12 }); // prettier-ignore
    expect(await fasting('LAB-QUIMICA')).toMatchObject({ requiresFasting: false, patientPreparation: 'La de la clínica.' }); // prettier-ignore
  });

  it('AS-478 db:seed:exams omite, y lo dice, el servicio que la base no tiene o que la clínica renombró; el resto sí', async () => {
    await seedSpecialties(prisma);
    await seedBilling(prisma);
    const unlink = async (code: string) => {
      const service = await prisma.service.findUniqueOrThrow({
        where: { code },
      });
      await prisma.serviceExamAnalyte.deleteMany({
        where: { serviceId: service.id },
      });
      await prisma.serviceExam.delete({ where: { serviceId: service.id } });
      return service;
    };
    await unlink('LAB-TSH');
    await unlink('LAB-HBA1C');
    const created = await unlink('LAB-CREATININA');
    await prisma.service.update({ where: { code: 'LAB-TSH' }, data: { name: 'TSH ultrasensible' } }); // prettier-ignore
    // A base from before the creatinine existed.
    await prisma.price.deleteMany({ where: { serviceId: created.id } });
    await prisma.service.delete({ where: { id: created.id } });
    const said = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    await seedExamCatalogue(prisma);

    expect(await examsOf(['LAB-TSH'])).toEqual([]);
    expect(await examsOf(['LAB-HBA1C'])).toHaveLength(1);
    expect(said.mock.calls.flat().join(' ')).toMatch(/LAB-TSH, .*LAB-CREATININA|LAB-CREATININA.*LAB-TSH/s); // prettier-ignore
    said.mockRestore();
  });
});

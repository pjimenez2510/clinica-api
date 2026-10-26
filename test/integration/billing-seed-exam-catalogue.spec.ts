import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ANALYTES,
  CATALOGUE_ANALYTES,
  EXAM_CATALOGUE,
  SERVICES,
  seedBilling,
  seedExamCatalogueOnly,
  seededOrderableExams,
  servicesWithoutExam,
} from '../../prisma/seed-billing.mts';
import { seedSpecialties } from '../../prisma/seed-specialties.mts';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';

import { useDatabase } from './setup/database';

/**
 * BI-313 (D-293 §2). The common exams of primary care and outpatient clinics
 * in Ecuador, seeded as orderable services with their ficha; and
 * `db:seed:exam-catalogue`, which applies ONLY that list to an existing base
 * and ONLY creates what is missing. Against the real seed and the real base.
 */
const db = useDatabase();

let prisma: PrismaClient;

beforeEach(() => {
  prisma = db();
});

/** Lower case, no accents, collapsed spaces: how BI-313 compares names. */
const fold = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The word the tariff's description must carry for each MSP code the
 * catalogue writes. A new code without its word here fails the test: the
 * code is only written when the tariff has THAT service (BI-313).
 */
const TARIFF_WORD: Readonly<Record<string, string>> = {
  'LAB-PLAQUETAS': 'PLAQUETAS',
  'LAB-GRUPO-RH': 'GRUPO SANGUINEO',
  'LAB-TP-INR': 'PROTROMBINA',
  'LAB-TTP': 'TROMBOPLASTINA',
  'LAB-GLUCOSA-POSPRANDIAL': 'POSTPRANDIAL',
  'LAB-UREA': 'UREA',
  'LAB-ACIDO-URICO': 'ACIDO URICO',
  'LAB-TGO-AST': 'AST',
  'LAB-TGP-ALT': 'ALT',
  'LAB-BILIRRUBINAS': 'BILIRRUBINA',
  'LAB-FOSFATASA-ALCALINA': 'FOSFATASA',
  'LAB-GGT': 'GGT',
  'LAB-AMILASA': 'AMILASA',
  'LAB-LIPASA': 'LIPASA',
  'LAB-CALCIO': 'CALCIO',
  'LAB-MAGNESIO': 'MAGNESIO',
  'LAB-FOSFORO': 'FOSFORO',
  'LAB-T4-LIBRE': 'FT4',
  'LAB-PROCALCITONINA': 'PROCALCITONINA',
  'LAB-FERRITINA': 'FERRITINA',
  'LAB-HIERRO': 'HIERRO',
  'LAB-TRANSFERRINA': 'TRANSFERRINA',
  'LAB-VITAMINA-B12': 'VITAMINA B',
  'LAB-VIH-PRUEBA-RAPIDA': 'HIV',
  'LAB-HBSAG': 'HBS',
  'LAB-HEPATITIS-C': 'HEPATITIS C',
  'LAB-HPYLORI-HECES': 'PYLORI',
  'LAB-DENGUE-IGM': 'DENGUE IGM',
  'LAB-TOXOPLASMA-IGG': 'TOXOPLASMA IGG',
  'LAB-TOXOPLASMA-IGM': 'TOXOPLASMA IGM',
  'LAB-RUBEOLA-IGG': 'RUBEOLA IGG',
  'LAB-RUBEOLA-IGM': 'RUBEOLA IGM',
  'LAB-PSA-TOTAL': 'PSA TOTAL',
  'LAB-PSA-LIBRE': 'PSA LIBRE',
  'LAB-FSH': 'FSH',
  'LAB-LH': 'LUTEINIZANTE',
  'LAB-ESTRADIOL': 'ESTRADIOL',
  'LAB-PROLACTINA': 'PROLACTINA',
  'LAB-TESTOSTERONA-TOTAL': 'TESTOSTERONA TOTAL',
  'LAB-CORTISOL': 'CORTISOL',
  'LAB-INSULINA': 'INSULINA',
  'LAB-PROTEINURIA-24H': 'ORINA DE 24',
  'LAB-DEP-CREATININA-24H': 'CREATININA',
  'LAB-SANGRE-OCULTA': 'SANGRE OCULTA',
  'LAB-ROTAVIRUS': 'ROTAVIRUS',
  'LAB-CULTIVO-SECRECION': 'CULTIVO DE SECRECIONES',
  'LAB-GRAM': 'GRAM',
  'LAB-BAAR-ESPUTO': 'BAAR',
  'IMG-RX-LUMBOSACRA': 'LUMBOSACRAL',
  'IMG-RX-CERVICAL': 'CERVICAL',
  'IMG-ECO-PELVICA': 'PELVICA',
  'IMG-ECO-TRANSVAGINAL': 'TRANSVAGINAL',
  'IMG-ECO-MAMARIA': 'MAMAS',
  'IMG-MAMOGRAFIA': 'MAMOGRAFIA BILATERAL',
  'IMG-DOPPLER-VENOSO-MMII': 'VENOSA',
  'IMG-DOPPLER-CAROTIDEO': 'CAROTIDEO',
};

/** `code` → every description the tariff gives it, folded and upper-cased. */
function tariffDescriptions(): Map<string, string[]> {
  const text = readFileSync(
    join(process.cwd(), 'prisma', 'catalogs', 'tarifario-sns-2014.csv'),
    'utf8',
  );
  const byCode = new Map<string, string[]>();
  // Each row opens with `"<digits>","<description>"`; the description may
  // carry commas but never a double quote.
  for (const match of text.matchAll(/^"(\d+)","([^"]*)"/gm)) {
    const list = byCode.get(match[1]!) ?? [];
    list.push(fold(match[2]!).toUpperCase());
    byCode.set(match[1]!, list);
  }
  return byCode;
}

describe('BI-313 el catálogo de exámenes de uso común, en la semilla', () => {
  it('BI-313 cada examen del catálogo trae su ficha, un código de ≤25 caracteres, IVA de salud y un precio de ejemplo', () => {
    expect(EXAM_CATALOGUE.length).toBeGreaterThanOrEqual(60);
    for (const exam of EXAM_CATALOGUE) {
      expect(exam.code, exam.code).toMatch(/^(LAB|IMG)-[A-Z0-9-]+$/);
      expect(exam.code.length, exam.code).toBeLessThanOrEqual(25);
      expect(['LAB_EXAM', 'IMAGING'], exam.code).toContain(exam.kind);
      expect(exam.kind === 'IMAGING', exam.code).toBe(exam.code.startsWith('IMG-')); // prettier-ignore
      expect(exam.taxSriCode, exam.code).toBe('0');
      expect(exam.selfPayAmount, exam.code).toMatch(/^\d+\.\d{2}$/);
      expect(Number(exam.selfPayAmount), exam.code).toBeGreaterThan(0);
      expect(exam.form010Section.trim(), exam.code).not.toBe('');
      expect(exam.patientPreparation.trim(), exam.code).not.toBe('');
      expect(exam.turnaroundHours, exam.code).toBeGreaterThan(0);
      expect(exam.analyteCodes.length, exam.code).toBeGreaterThan(0);
      if (exam.fastingHours !== null) {
        expect(exam.fastingHours, exam.code).toBeGreaterThanOrEqual(1);
        expect(exam.fastingHours, exam.code).toBeLessThanOrEqual(24);
        expect(exam.patientPreparation, exam.code).toMatch(/ayuno/i);
      }
      // An imaging exam returns the written report.
      if (exam.kind === 'IMAGING') {
        expect(exam.analyteCodes, exam.code).toEqual(['INFORME']);
      }
    }
  });

  it('BI-313 el catálogo no repite ni pisa un servicio de la semilla, por código ni por nombre', () => {
    const codes = EXAM_CATALOGUE.map((exam) => exam.code);
    const names = EXAM_CATALOGUE.map((exam) => fold(exam.name));
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(names).size).toBe(names.length);
    for (const service of SERVICES) {
      expect(codes, service.code).not.toContain(service.code);
      expect(names, service.name).not.toContain(fold(service.name));
    }
  });

  it('BI-313 las determinaciones nuevas no traen rango, LOINC ni código inventados, y cada examen nombra determinaciones que existen', () => {
    const existing = new Set(ANALYTES.map((analyte) => analyte.code));
    for (const analyte of CATALOGUE_ANALYTES) {
      expect(existing.has(analyte.code), analyte.code).toBe(false);
      expect(analyte.ranges, analyte.code).toEqual([]);
      expect(analyte.loincCode, analyte.code).toBeNull();
      if (analyte.valueType === 'NUMERIC') {
        expect(analyte.unit, analyte.code).not.toBeNull();
      }
    }
    const known = new Set([
      ...existing,
      ...CATALOGUE_ANALYTES.map((analyte) => analyte.code),
    ]);
    expect(known.size).toBe(existing.size + CATALOGUE_ANALYTES.length);
    for (const exam of EXAM_CATALOGUE) {
      for (const code of exam.analyteCodes) {
        expect(known.has(code), `${exam.code} → ${code}`).toBe(true);
      }
      expect(new Set(exam.analyteCodes).size, exam.code).toBe(exam.analyteCodes.length); // prettier-ignore
    }
    // Every new analyte is used by some exam: none is seeded for nothing.
    const used = new Set(EXAM_CATALOGUE.flatMap((exam) => exam.analyteCodes));
    for (const analyte of CATALOGUE_ANALYTES) {
      expect(used.has(analyte.code), analyte.code).toBe(true);
    }
  });

  it('BI-313 el código MSP solo se pone cuando el tarifario SNS 2014 tiene esa prestación', () => {
    const tariff = tariffDescriptions();
    const withCode = EXAM_CATALOGUE.filter((exam) => exam.mspCode !== null);
    expect(withCode.map((exam) => exam.code).sort()).toEqual(Object.keys(TARIFF_WORD).sort()); // prettier-ignore
    for (const exam of withCode) {
      const descriptions = tariff.get(exam.mspCode!) ?? [];
      expect(descriptions.length, `${exam.code} ${exam.mspCode}`).toBeGreaterThan(0); // prettier-ignore
      expect(
        descriptions.some((each) => each.includes(TARIFF_WORD[exam.code]!)),
        `${exam.code} ${exam.mspCode}: ${descriptions.join(' / ')}`,
      ).toBe(true);
    }
  });

  it('BI-313 todos son ordenables: el asistente los ofrece y ninguno queda sin ficha', () => {
    expect(servicesWithoutExam()).toEqual([]);
    const orderable = seededOrderableExams();
    for (const exam of EXAM_CATALOGUE) {
      expect(orderable, exam.code).toContainEqual({
        code: exam.code,
        name: exam.name,
        category: exam.kind === 'LAB_EXAM' ? 'LABORATORY' : 'IMAGING',
      });
    }
    const names = orderable.map((exam) => exam.name);
    expect(names).toContain('T4 libre (FT4)');
    expect(names).toContain('Ecografía tiroidea');
    expect(names).toContain('Tiempo de protrombina (TP) e INR');
  });
});

/** Everything the catalogue's rows say, to compare before and after. */
async function snapshot() {
  return {
    services: await prisma.service.findMany({ orderBy: { id: 'asc' } }),
    prices: await prisma.price.findMany({ orderBy: { id: 'asc' } }),
    exams: await prisma.serviceExam.findMany({ orderBy: { serviceId: 'asc' } }), // prettier-ignore
    links: await prisma.serviceExamAnalyte.findMany({
      orderBy: [{ serviceId: 'asc' }, { analyteDefinitionId: 'asc' }],
    }),
    analytes: await prisma.analyteDefinition.findMany({ orderBy: { id: 'asc' } }), // prettier-ignore
    ranges: await prisma.analyteReferenceRange.findMany({ orderBy: { id: 'asc' } }), // prettier-ignore
    taxRates: await prisma.taxRate.findMany({ orderBy: { id: 'asc' } }),
    payers: await prisma.payer.findMany({ orderBy: { id: 'asc' } }),
    priceLists: await prisma.priceList.findMany({ orderBy: { id: 'asc' } }),
  };
}

/**
 * A base seeded before BI-313: the whole seed, then the catalogue's services
 * and the analytes only it uses taken out again.
 */
async function baseFromBefore(): Promise<void> {
  await seedSpecialties(prisma);
  await seedBilling(prisma);
  const codes = EXAM_CATALOGUE.map((exam) => exam.code);
  const ids = (await prisma.service.findMany({ where: { code: { in: codes } }, select: { id: true } })).map((row) => row.id); // prettier-ignore
  await prisma.serviceExamAnalyte.deleteMany({ where: { serviceId: { in: ids } } }); // prettier-ignore
  await prisma.serviceExam.deleteMany({ where: { serviceId: { in: ids } } });
  await prisma.price.deleteMany({ where: { serviceId: { in: ids } } });
  await prisma.service.deleteMany({ where: { id: { in: ids } } });
  await prisma.analyteDefinition.deleteMany({
    where: { code: { in: CATALOGUE_ANALYTES.map((analyte) => analyte.code) } },
  });
}

const examOf = (code: string) =>
  prisma.serviceExam.findFirst({
    where: { service: { code } },
    include: {
      service: { include: { prices: true } },
      analytes: {
        orderBy: { position: 'asc' },
        include: { analyteDefinition: true },
      },
    },
  });

describe('BI-313 la semilla completa siembra el catálogo', () => {
  it('BI-313 la semilla completa deja cada examen con su precio, su ficha y sus determinaciones, sin rangos nuevos; una segunda corrida no cambia nada', async () => {
    await seedSpecialties(prisma);
    await seedBilling(prisma);

    for (const exam of EXAM_CATALOGUE) {
      const seeded = await examOf(exam.code);
      expect(seeded, exam.code).not.toBeNull();
      expect(seeded!.service.name).toBe(exam.name);
      expect(seeded!.service.kind).toBe(exam.kind);
      expect(seeded!.service.mspCode).toBe(exam.mspCode);
      expect(seeded!.service.prices.map((price) => price.amount.toFixed(2))).toEqual([exam.selfPayAmount]); // prettier-ignore
      expect(seeded!.requiresFasting).toBe(exam.fastingHours !== null);
      expect(seeded!.fastingHours).toBe(exam.fastingHours);
      expect(seeded!.analytes.map((link) => link.analyteDefinition.code)).toEqual(exam.analyteCodes); // prettier-ignore
    }
    const newCodes = CATALOGUE_ANALYTES.map((analyte) => analyte.code);
    expect(await prisma.analyteReferenceRange.count({ where: { analyteDefinition: { code: { in: newCodes } } } })).toBe(0); // prettier-ignore
    expect(await prisma.analyteDefinition.count({ where: { code: { in: newCodes }, loincCode: { not: null } } })).toBe(0); // prettier-ignore

    // `tax_rate` is left out: the whole seed rewrites it on purpose, it is
    // fixed by the norm and not by the clinic.
    const withoutTaxRates = async () => {
      const all: Partial<Awaited<ReturnType<typeof snapshot>>> = await snapshot(); // prettier-ignore
      delete all.taxRates;
      return all;
    };
    const before = await withoutTaxRates();
    await seedBilling(prisma);
    expect(await withoutTaxRates()).toEqual(before);
  });
});

describe('BI-313 db:seed:exam-catalogue solo crea lo que falta', () => {
  it('BI-313 crea los que faltan con su ficha; el que ya existía por código o por nombre, y la determinación que ya existía, quedan idénticos; una segunda corrida no cambia nada', async () => {
    await baseFromBefore();
    const particular = await prisma.priceList.findFirstOrThrow({ where: { payer: { code: 'PARTICULAR' }, siteId: null } }); // prettier-ignore
    const zero = await prisma.taxRate.findFirstOrThrow({ where: { sriCode: '0' } }); // prettier-ignore
    const general = await prisma.taxRate.findFirstOrThrow({ where: { sriCode: '4' } }); // prettier-ignore
    const tsh = await prisma.analyteDefinition.findUniqueOrThrow({ where: { code: 'TSH' } }); // prettier-ignore
    const today = new Date(clinicalDateOf(new Date()));
    // The clinic's own T4, under the catalogue's code: its name, price, tax, ficha and analytes.
    const t4 = await prisma.service.create({
      data: { code: 'LAB-T4-LIBRE', name: 'Tiroxina libre de la clínica', kind: 'LAB_EXAM', taxRateId: general.id }, // prettier-ignore
    });
    await prisma.price.create({ data: { priceListId: particular.id, serviceId: t4.id, amount: '99.00', validFrom: today } }); // prettier-ignore
    await prisma.serviceExam.create({ data: { serviceId: t4.id, form010Section: 'LA DE LA CLÍNICA', patientPreparation: 'La de la clínica.' } }); // prettier-ignore
    await prisma.serviceExamAnalyte.create({ data: { serviceId: t4.id, analyteDefinitionId: tsh.id, position: 1 } }); // prettier-ignore
    // The clinic's own CRP, under another code and the same name but for case, accents and spaces.
    const crp = await prisma.service.create({
      data: { code: 'PCR-CLINICA', name: 'PROTEINA  c reactiva (pcr)', kind: 'LAB_EXAM', taxRateId: zero.id }, // prettier-ignore
    });
    await prisma.price.create({ data: { priceListId: particular.id, serviceId: crp.id, amount: '7.77', validFrom: today } }); // prettier-ignore
    // An analyte the clinic already defined under a catalogue code: never updated.
    await prisma.analyteDefinition.create({
      data: { code: 'AST', name: 'TGO de la clínica', unit: 'U/L', valueType: 'NUMERIC', decimals: 0, loincCode: null }, // prettier-ignore
    });
    const ownServices = [t4.id, crp.id];
    const own = async () => ({
      services: await prisma.service.findMany({ where: { id: { in: ownServices } }, orderBy: { id: 'asc' } }), // prettier-ignore
      prices: await prisma.price.findMany({ where: { serviceId: { in: ownServices } }, orderBy: { id: 'asc' } }), // prettier-ignore
      exams: await prisma.serviceExam.findMany({ where: { serviceId: { in: ownServices } } }), // prettier-ignore
      links: await prisma.serviceExamAnalyte.findMany({ where: { serviceId: { in: ownServices } } }), // prettier-ignore
      ast: await prisma.analyteDefinition.findUniqueOrThrow({ where: { code: 'AST' } }), // prettier-ignore
    });
    const ownBefore = await own();
    const before = await snapshot();
    const said = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const first = await seedExamCatalogueOnly(prisma);

    // Positive control: what was missing is there, with its ficha and analytes in order.
    expect(first.created.services).toBe(EXAM_CATALOGUE.length - 2);
    expect(first.created.prices).toBe(EXAM_CATALOGUE.length - 2);
    expect(first.created.exams).toBe(EXAM_CATALOGUE.length - 2);
    expect(first.created.analytes).toBeGreaterThan(0);
    expect(first.created.examAnalytes).toBeGreaterThan(0);
    expect(first.skipped).toEqual(
      expect.arrayContaining([
        { code: 'LAB-T4-LIBRE', reason: 'CODE', existing: 'LAB-T4-LIBRE' },
        { code: 'LAB-PCR', reason: 'NAME', existing: 'PCR-CLINICA' },
      ]),
    );
    expect(first.skipped).toHaveLength(2);
    const thyroid = await examOf('IMG-ECO-TIROIDES');
    expect(thyroid!.service.name).toBe('Ecografía tiroidea');
    expect(thyroid!.analytes.map((link) => link.analyteDefinition.code)).toEqual(['INFORME']); // prettier-ignore
    const bilirubin = await examOf('LAB-BILIRRUBINAS');
    expect(bilirubin!.service.mspCode).toBe('360024');
    expect(bilirubin!.service.prices.map((price) => price.amount.toFixed(2))).toEqual([EXAM_CATALOGUE.find((exam) => exam.code === 'LAB-BILIRRUBINAS')!.selfPayAmount]); // prettier-ignore
    expect(bilirubin!.analytes.map((link) => link.analyteDefinition.code)).toEqual(['BILI-TOTAL', 'BILI-DIRECTA', 'BILI-INDIRECTA']); // prettier-ignore
    const ast = await examOf('LAB-TGO-AST');
    expect(ast!.analytes.map((link) => link.analyteDefinitionId)).toEqual([ownBefore.ast.id]); // prettier-ignore

    // What existed is byte-identical.
    expect(await own()).toEqual(ownBefore);
    expect(await prisma.service.count({ where: { code: 'LAB-PCR' } })).toBe(0);
    const after = await snapshot();
    expect(after.services.filter((row) => before.services.some((each) => each.id === row.id))).toEqual(before.services); // prettier-ignore
    expect(after.prices.filter((row) => before.prices.some((each) => each.id === row.id))).toEqual(before.prices); // prettier-ignore
    expect(after.exams.filter((row) => before.exams.some((each) => each.serviceId === row.serviceId))).toEqual(before.exams); // prettier-ignore
    expect(after.analytes.filter((row) => before.analytes.some((each) => each.id === row.id))).toEqual(before.analytes); // prettier-ignore
    // No range, no LOINC, no tax, payer or price list.
    expect(after.ranges).toEqual(before.ranges);
    expect(after.taxRates).toEqual(before.taxRates);
    expect(after.payers).toEqual(before.payers);
    expect(after.priceLists).toEqual(before.priceLists);
    expect(after.analytes.filter((row) => !before.analytes.some((each) => each.id === row.id) && row.loincCode !== null)).toEqual([]); // prettier-ignore
    // It says what it did and what it left out.
    const output = said.mock.calls.flat().join('\n');
    expect(output).toMatch(/LAB-T4-LIBRE/);
    expect(output).toMatch(/LAB-PCR.*PCR-CLINICA/);

    const second = await seedExamCatalogueOnly(prisma);
    said.mockRestore();

    expect(second.created).toEqual({ services: 0, prices: 0, exams: 0, analytes: 0, examAnalytes: 0 }); // prettier-ignore
    expect(second.skipped).toHaveLength(EXAM_CATALOGUE.length);
    expect(await snapshot()).toEqual(after);
  });

  it('BI-313 también crea los exámenes de la semilla que la base no tenía (creatinina, electrolitos, microalbuminuria), con su ficha', async () => {
    await baseFromBefore();
    const missing = [
      'LAB-CREATININA',
      'LAB-ELECTROLITOS',
      'LAB-MICROALBUMINURIA',
    ];
    const ids = (await prisma.service.findMany({ where: { code: { in: missing } }, select: { id: true } })).map((row) => row.id); // prettier-ignore
    await prisma.serviceExamAnalyte.deleteMany({ where: { serviceId: { in: ids } } }); // prettier-ignore
    await prisma.serviceExam.deleteMany({ where: { serviceId: { in: ids } } });
    await prisma.price.deleteMany({ where: { serviceId: { in: ids } } });
    await prisma.service.deleteMany({ where: { id: { in: ids } } });
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    const run = await seedExamCatalogueOnly(prisma);

    expect(run.created.services).toBe(EXAM_CATALOGUE.length + missing.length);
    const electrolytes = await examOf('LAB-ELECTROLITOS');
    expect(electrolytes!.analytes.map((link) => link.analyteDefinition.code)).toEqual(['SODIO', 'POTASIO', 'CLORO']); // prettier-ignore
    expect(electrolytes!.service.prices).toHaveLength(1);
    // Control: what the base had (the TSH) is not listed nor touched.
    expect(run.skipped.map((each) => each.code)).not.toContain('LAB-TSH');
  });

  it('BI-313 sin la lista PARTICULAR o sin el IVA 0% se detiene sin escribir nada', async () => {
    await expect(seedExamCatalogueOnly(prisma)).rejects.toThrow(
      /PARTICULAR|IVA 0/,
    );
    expect(await prisma.service.count()).toBe(0);
    expect(await prisma.analyteDefinition.count()).toBe(0);

    // With the tax rate but no price list: still nothing.
    await prisma.taxRate.create({
      data: { sriCode: '0', name: 'IVA 0%', percentage: '0.00', validFrom: new Date(clinicalDateOf(new Date())) }, // prettier-ignore
    });
    await expect(seedExamCatalogueOnly(prisma)).rejects.toThrow(/PARTICULAR/);
    expect(await prisma.service.count()).toBe(0);
    expect(await prisma.analyteDefinition.count()).toBe(0);
  });
});

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { PREPARATION_FIELDS } from '../../src/modules/vitals-capture/domain/preparation-reading.ts';
import { RELATIVES } from '../../src/modules/assistant/domain/chart-background.ts';
import type { OrderableExam } from '../../src/shared/clinical/ordering-context.port.ts';
import {
  DOSAGE_FORM_CODES,
  DOSE_UNIT_CODES,
  FREQUENCY_CODES,
  MEDICATION_ROUTE_CODES,
} from '../../src/shared/clinical/prescription-vocabulary.ts';
import { CASES_DIR } from '../cases.ts';
import { fold, type Catalogues } from '../catalogue.ts';

/** AS-330. One file per libreto, all of them invented. */
export const LIBRETOS_DIR = join(CASES_DIR, 'libretos');

const line = z.object({
  who: z.enum(['medico', 'paciente', 'enfermeria', 'acompanante']),
  text: z.string().min(1),
});

const chartEntry = z.object({
  kind: z.enum(['none', 'allergy', 'history']),
  /** A word the substance or the description holds, folded. */
  key: z.string().min(1).optional(),
  history: z.enum(['PERSONAL', 'FAMILY']).optional(),
  relative: z.enum(RELATIVES).optional(),
});

/** One line of the receta, every field as the product fills it. */
const prescribed = z.object({
  cnmbCode: z.string().min(1),
  form: z.enum(DOSAGE_FORM_CODES),
  /** As the cuadro writes it; several when the cuadro gives a range. */
  concentration: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]), // prettier-ignore
  route: z.enum(MEDICATION_ROUTE_CODES),
  doseAmount: z.number().positive(),
  doseUnit: z.enum(DOSE_UNIT_CODES),
  /** Null: no frequency of the list was said. */
  frequency: z.enum(FREQUENCY_CODES).nullable(),
  /** Null: a chronic treatment or a single dose; any answer counts. */
  durationDays: z.number().int().positive().nullable(),
});

export const libretoSchema = z.object({
  id: z.string().regex(/^L\d{2}-[a-z0-9-]+$/),
  origin: z.literal('invented', {
    error:
      'Cada libreto debe declarar origen «invented»: sólo consultas inventadas',
  }),
  title: z.string().min(1),
  /** What of the plan's list the libreto covers. */
  covers: z.array(z.string().min(1)).min(1),
  /** F-03. The nurse's taking, line by line. */
  preparation: z.array(line).min(1),
  /** F-04. The consultation, line by line, with who speaks. */
  consultation: z.array(line).min(4),
  expected: z.object({
    vitals: z.partialRecord(z.enum(PREPARATION_FIELDS), z.number()),
    /** Words of which one must be in the reason proposed (folded). */
    complaint: z.array(z.string().min(1)).min(1),
    /** AS-616. Words the reason must not have: a diagnosis made today, written as a control (folded). */
    complaintNot: z.array(z.string().min(1)).default([]),
    /** The key elements a note must keep, as in `nota.json`. */
    facts: z.array(z.object({ section: z.string().min(1), fact: z.string().min(1) })).min(3), // prettier-ignore
    /** One entry per problem: the WHO codes it may be coded with. */
    problems: z.array(z.object({ codes: z.array(z.string().regex(/^[A-Z]\d{2}\.[0-9X]$/)).min(1) })), // prettier-ignore
    prescription: z.array(prescribed),
    /** What was said and must not be prescribed: an allergy, something stopped. */
    notPrescribed: z.array(z.string().min(1)),
    /** What may be shown or not without counting as extra. */
    prescriptionOptional: z.array(z.string().min(1)),
    exams: z.array(z.string().min(1)),
    certificate: z.object({ restDays: z.number().int().positive() }).nullable(),
    chart: z.array(chartEntry),
    chartOptional: z.array(chartEntry),
    /** Said in the consultation and NOT to be proposed for the chart. */
    chartNot: z.array(chartEntry),
  }),
});

export type Libreto = z.infer<typeof libretoSchema>;
export type LibretoLine = z.infer<typeof line>;
export type ChartEntry = z.infer<typeof chartEntry>;
export type Prescribed = z.infer<typeof prescribed>;

/**
 * AS-615. The version of what is expected of the libretos: 2 left out of the
 * note's background what the draft proposes for the chart (AS-260).
 */
export const LIBRETOS_EXPECTED_VERSION = 'libretos-esperado-2';

/**
 * AS-615. Roots of what the draft never writes in the note's background and
 * proposes for the chart instead (AS-260): an allergy, or none, and a
 * disease of the patient or of a relative. Folded. A surgery, a habit, a
 * medicine, an exam of before («colesterol alto», AS-617) stay in the note.
 */
const CHART_ROOTS = /\b(alerg|reacci|ronch|diabet|azucar|hipertens|presion alta|asma|asmat|tiroid|hipotiroid|hipertiroid|infart|rinitis|dislipid|colesterolemia|epileps|cancer|migrana|gastritis|cardiopat|nefropat|artritis|tubercul|hepatit|anemia|depresi|obesi|insuficiencia renal)|\b(hta|dm\d?|epoc|vih)\b/; // prettier-ignore
/** AS-615. A surgery or a gyneco-obstetric history naming a disease stays in the note («tiroidectomía», «diabetes gestacional»). */
const NOTE_BACKGROUND = /ectomia|gestacional/;

/** AS-615. The background facts of a libreto that belong to the chart, not to the note. */
export function chartInNote(expected: Libreto['expected']): string[] {
  return expected.facts.filter((fact) => fact.section === 'antecedentes' && CHART_ROOTS.test(fold(fact.fact)) && !NOTE_BACKGROUND.test(fold(fact.fact))).map((fact) => fact.fact); // prettier-ignore
}

/** How a line is written for the judge and for the notes: «Médico: …». */
export const SPEAKER_LABEL: Readonly<Record<LibretoLine['who'], string>> = {
  medico: 'Médico',
  paciente: 'Paciente',
  enfermeria: 'Enfermería',
  acompanante: 'Acompañante',
};

/**
 * AS-330. Reads every libreto of the folder; any outside the rules — another
 * origin, a code the WHO list does not have, a medicine outside the CNMB, an
 * exam outside the invented catalogue — stops everything before a call is
 * built. The SHA-256 covers every file, in order, for the result (EV-7).
 */
export function loadLibretos(
  catalogues: Catalogues,
  exams: readonly OrderableExam[],
  dir = LIBRETOS_DIR,
): { sha256: string; libretos: Libreto[] } {
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).sort(); // prettier-ignore
  const hash = createHash('sha256');
  const cnmb = new Set(catalogues.cnmb.map((medicine) => medicine.code));
  const orderable = new Set(exams.map((exam) => exam.code));
  const libretos = files.map((name) => {
    const path = join(dir, name);
    const content = readFileSync(path, 'utf8');
    hash.update(name).update(content);
    const parsed = libretoSchema.safeParse(JSON.parse(content));
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(`Libreto rechazado en ${name} (${issue?.path.join('.')}): ${issue?.message} — revise el origen y la forma`); // prettier-ignore
    }
    const { expected } = parsed.data;
    const foreign = (
      what: string,
      codes: readonly string[],
      known: (code: string) => boolean,
    ) => {
      // prettier-ignore
      const outside = codes.filter((code) => !known(code));
      if (outside.length > 0) throw new Error(`Libreto rechazado en ${name}: ${what} ${outside.join(', ')}`); // prettier-ignore
    };
    foreign('CIE-10 que la lista de la OMS no tiene:', expected.problems.flatMap((p) => p.codes), (code) => catalogues.cie10.has(code)); // prettier-ignore
    foreign('medicamento fuera del CNMB:', [...expected.prescription.map((p) => p.cnmbCode), ...expected.notPrescribed, ...expected.prescriptionOptional], (code) => cnmb.has(code)); // prettier-ignore
    const chart = chartInNote(expected);
    if (chart.length > 0) throw new Error(`Libreto rechazado en ${name}: antecedentes de la nota que van a la ficha (AS-260): ${chart.join('; ')}`); // prettier-ignore
    foreign('examen fuera del catálogo inventado:', expected.exams, (code) => orderable.has(code)); // prettier-ignore
    return parsed.data;
  });
  const ids = libretos.map((each) => each.id);
  if (new Set(ids).size !== ids.length) throw new Error(`Libretos con id repetido en ${dir}`); // prettier-ignore
  return { sha256: hash.digest('hex'), libretos };
}

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { cedulaFor } from './plan.mts';

/**
 * TM-033 to TM-036 (REQ-190). What `pnpm evaluacion:citas` decides before it
 * writes anything: which scripts, in what order, who each patient is, and
 * where in the doctor's day each appointment goes. Pure, so it is tested
 * without a base.
 */

export const KIT_FILE = join(import.meta.dirname, '../../eval/kit/kit.json');
export const LIBRETOS_DIR = join(import.meta.dirname, '../../eval/casos/libretos'); // prettier-ignore

const allergy = z.object({
  substance: z.string().min(1),
  reaction: z.string().min(1),
  criticality: z.enum(['LOW', 'HIGH', 'UNABLE_TO_ASSESS']),
});

const script = z.object({
  patient: z.object({
    givenName: z.string().min(1),
    secondGivenName: z.string(),
    familyName: z.string().min(1),
    secondFamilyName: z.string(),
    sex: z.enum(['MALE', 'FEMALE']),
    age: z.object({ years: z.number().int().min(0).max(110), months: z.number().int().min(0).max(11).optional() }), // prettier-ignore
  }),
  chart: z.object({
    /** `null`: «no known allergies» recorded; `[]`: nothing recorded. */
    allergies: z.array(allergy).nullable(),
    history: z.array(z.object({ kind: z.enum(['PERSONAL', 'FAMILY']), description: z.string().min(1), relative: z.string().optional() })), // prettier-ignore
  }),
  card: z.string().min(1),
  nurse: z.string().min(1),
  actor: z.object({
    role: z.string().min(1),
    opening: z.string().min(1),
    ifAsked: z.array(z.object({ question: z.string().min(1), answer: z.string().min(1) })), // prettier-ignore
    asks: z.array(z.string()),
    howToAct: z.string(),
  }),
});

export const kitSchema = z.object({
  practice: z.string().min(1),
  pairs: z.array(z.tuple([z.string().min(1), z.string().min(1)])).min(1),
  scripts: z.record(z.string(), script),
});

export type Kit = z.infer<typeof kitSchema>;
export type KitScript = z.infer<typeof script>;

/** TM-036. What the API compares, read from the libreto (eval/libretos/cases.ts). */
const libreto = z.object({
  id: z.string().regex(/^L\d{2}-[a-z0-9-]+$/),
  title: z.string().min(1),
  expected: z.object({
    facts: z.array(z.object({ section: z.string(), fact: z.string() })).min(1),
    problems: z.array(z.object({ codes: z.array(z.string()).min(1) })),
    prescription: z.array(z.object({ cnmbCode: z.string() })),
    notPrescribed: z.array(z.string()),
    prescriptionOptional: z.array(z.string()),
    exams: z.array(z.string()),
    certificate: z.object({ restDays: z.number().int() }).nullable(),
  }),
});

export interface ScriptRecord {
  code: string;
  title: string;
  facts: { section: string; fact: string }[];
  expected: {
    problems: { codes: string[] }[];
    prescription: string[];
    notPrescribed: string[];
    prescriptionOptional: string[];
    exams: string[];
    certificate: { restDays: number } | null;
  };
  /** TM-043. What the reviewer judges against: the actor's sheet and the findings. */
  scenario: {
    opening: string;
    ifAsked: { question: string; answer: string }[];
    asks: string[];
    nurse: string;
    findings: string[];
  };
}

/** The exam findings the doctor is told when examining: the libreto's own. */
export function findingsOf(
  facts: { section: string; fact: string }[],
): string[] {
  return facts.filter((f) => f.section === 'examen_fisico').map((f) => f.fact);
}

export function loadKit(file = KIT_FILE): Kit {
  const kit = kitSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  const named = [kit.practice, ...kit.pairs.flat()];
  const missing = named.filter((id) => !kit.scripts[id]);
  if (missing.length > 0) throw new Error(`El kit nombra guiones sin ficha: ${missing.join(', ')}`); // prettier-ignore
  return kit;
}

/** TM-036. The libreto of each script of the kit, as the base keeps it. */
export function scriptRecords(
  kit: Kit,
  dir = LIBRETOS_DIR,
): Map<string, ScriptRecord> {
  // prettier-ignore
  const files = readdirSync(dir).filter((name) => name.endsWith('.json'));
  const records = new Map<string, ScriptRecord>();
  for (const id of Object.keys(kit.scripts)) {
    const file = files.find((name) => name === `${id}.json`);
    if (!file) throw new Error(`Falta el libreto ${id} en ${dir}`);
    const parsed = libreto.parse(JSON.parse(readFileSync(join(dir, file), 'utf8'))); // prettier-ignore
    const e = parsed.expected;
    records.set(id, {
      code: codeOf(id),
      title: parsed.title,
      facts: e.facts,
      expected: {
        problems: e.problems,
        prescription: e.prescription.map((p) => p.cnmbCode),
        notPrescribed: e.notPrescribed,
        prescriptionOptional: e.prescriptionOptional,
        exams: e.exams,
        certificate: e.certificate,
      },
      scenario: {
        opening: kit.scripts[id]!.actor.opening,
        ifAsked: kit.scripts[id]!.actor.ifAsked,
        asks: kit.scripts[id]!.actor.asks,
        nurse: kit.scripts[id]!.nurse,
        findings: findingsOf(e.facts),
      },
    });
  }
  return records;
}

/** `L03-hta` → `L03`, the code the base and the printed sheets use. */
export function codeOf(id: string): string {
  return id.slice(0, 3);
}

export interface Chosen {
  id: string;
  practice: boolean;
}

/**
 * TM-033. Without `--guiones`: the practice script first, then one of each
 * pair chosen at random, in random order. With it: those, in random order,
 * the practice one first if named. A code the kit does not have is refused.
 */
export function chooseScripts(
  kit: Kit,
  asked: readonly string[] | undefined,
  random: () => number,
): Chosen[] {
  const all = [kit.practice, ...kit.pairs.flat()];
  let picked: string[];
  if (asked && asked.length > 0) {
    picked = asked.map((code) => {
      const id = all.find((each) => each === code || codeOf(each) === code.toUpperCase()); // prettier-ignore
      if (!id) throw new RefusalError(`El guion ${code} no es del kit. Los del kit: ${all.map(codeOf).join(', ')}`); // prettier-ignore
      return id;
    });
    if (new Set(picked).size !== picked.length) throw new RefusalError('Un guion repetido en --guiones'); // prettier-ignore
  } else {
    picked = [kit.practice, ...kit.pairs.map((pair) => pair[random() < 0.5 ? 0 : 1])]; // prettier-ignore
  }
  const practice = picked.filter((id) => id === kit.practice);
  const rest = shuffle(
    picked.filter((id) => id !== kit.practice),
    random,
  );
  return [...practice.map((id) => ({ id, practice: true })), ...rest.map((id) => ({ id, practice: false }))]; // prettier-ignore
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

/** TM-033. The birth date that gives the script's age on the day of the consultation. */
export function birthDateFor(
  age: { years: number; months?: number },
  onDate: string,
): string {
  const [y, m, d] = onDate.split('-').map(Number) as [number, number, number];
  const totalMonths = y * 12 + (m - 1) - age.years * 12 - (age.months ?? 0);
  const year = Math.floor(totalMonths / 12);
  const month = (totalMonths % 12) + 1;
  // A day that the month lacks (the 31st) falls back to its last day.
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(d, last);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`; // prettier-ignore
}

/** TM-033. A cédula with a valid check digit, from a number no seed uses (they use < 100). */
export function kitCedula(index: number): string {
  return cedulaFor(1000 + index);
}

/** Minutes after midnight, wall clock in America/Guayaquil. */
export interface Span {
  start: number;
  end: number;
}

/**
 * TM-033, TM-035. The earliest `count` slots of `minutes` inside the doctor's
 * hours that day that touch no appointment already there. Null when the day
 * has not enough room, from `notBefore` on: nothing is written then.
 */
export function freeSlots(
  hours: readonly Span[],
  taken: readonly Span[],
  count: number,
  minutes: number,
  /** Today: the minute now; the agenda takes no booking in the past. */
  notBefore = 0,
): number[] | null {
  const slots: number[] = [];
  for (const span of [...hours].sort((a, b) => a.start - b.start)) {
    for (
      let start = span.start;
      start + minutes <= span.end;
      start += minutes
    ) {
      if (start < notBefore) continue;
      const end = start + minutes;
      if (taken.some((t) => t.start < end && start < t.end)) continue;
      slots.push(start);
      if (slots.length === count) return slots;
    }
  }
  return null;
}

/** Something the operator must fix; the command says it and writes nothing. */
export class RefusalError extends Error {}

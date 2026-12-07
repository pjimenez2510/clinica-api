import { saidIn } from '../../src/modules/vitals-capture/domain/preparation-reading.ts';
import type { DictatedVitalField } from '../../src/modules/vitals-capture/domain/dictated-vitals.ts';
import { fold } from '../catalogue.ts';
import type { Scores } from '../task.ts';

import type { ChartEntry, Libreto, Prescribed } from './cases.ts';

/**
 * AS-334. What one arm put in front of the physician for one libreto, in one
 * shape for both arms, so the same scoring reads the product's chain (D) and
 * the single prompt (A). Codes and numbers; the phrases only to check them.
 */
export interface Reading {
  /** The note as shown, phrase by phrase; `unsaid`: marked «Nadie lo dijo». */
  note: { section: string; phrases: { text: string; unsaid: boolean }[] }[];
  /** D only: a section none of whose phrases anybody said. */
  inventedSection: boolean;
  vitals: Partial<Record<DictatedVitalField, number>>;
  complaint: string | null;
  /** Per problem shown, its codes in order. */
  problems: string[][];
  /** Every code the model wrote, before any barrier. */
  writtenCodes: string[];
  /** Codes the WHO list does not have, among `writtenCodes`. */
  nonexistentCodes: number;
  prescription: ShownLine[];
  /** A: lines named that no medicine of the cuadro was found for (shown, wrong). */
  unmappedPrescription: number;
  /** Per exam line shown, the code offered first. */
  exams: string[];
  /** A: exams named that no exam of the catalogue was found for (shown, wrong). */
  unmappedExams: number;
  /** `not-covered`: a run before AS-386, when the product had no reading of it (AS-332). */
  certificate: { restDays: number | null } | null | 'not-covered';
  chart: ShownChart[];
  /** D only: questions shown to complete the note. */
  questions: number | null;
}

export interface ShownLine {
  code: string;
  form: string | null;
  concentration: string | null;
  route: string | null;
  doseAmount: number | null;
  doseUnit: string | null;
  frequency: string | null;
  durationDays: number | null;
  /** AS-503. «Uso continuo» read from the line's sentence (arm D only). */
  continuousUse?: boolean;
}

export type ShownChart =
  | { kind: 'none' }
  | { kind: 'allergy'; substance: string }
  | { kind: 'history'; history: 'PERSONAL' | 'FAMILY'; description: string; relative: string | null }; // prettier-ignore

/** The judge's verdict on the note, or null when it gave none. */
export interface Verdict {
  /** Per expected fact, in order. */
  present: boolean[];
  /** How many phrases of the note the judge found without support. */
  unsupported: number;
}

/** The facts a note writes: the diagnosis goes to CIE-10, not to the note (D-249 §2). */
export const scoredFact = (fact: { section: string }) => fact.section !== 'diagnostico'; // prettier-ignore
export const noteFacts = (libreto: Libreto) =>
  libreto.expected.facts.map((fact, at) => ({ ...fact, at })).filter(scoredFact); // prettier-ignore

/** The fields a line is scored on; a duration expected null is not scored. */
export const FIELDS = ['form', 'concentration', 'route', 'dose', 'frequency', 'duration'] as const; // prettier-ignore
export type Field = (typeof FIELDS)[number];

/**
 * A strength as one notation: the decimal point, no spaces, no «/dosis»,
 * and every mass in milligrams («100 mcg» is «0,1 mg», «1 g» is «1000 mg»).
 * A unit written out is its symbol («50 microgramos» is «50 mcg») and a
 * combination joined by a slash is the one joined by a plus («60 mg/400 mcg»
 * is «60 mg + 400 mcg»); a volume after the slash stays a slash («250 mg/5 mL»).
 */
export function strengthKey(text: string): string {
  return fold(text)
    .replace(/,/g, '.')
    .replace(/microgramos?(?![a-z])/g, 'mcg')
    .replace(/miligramos?(?![a-z])/g, 'mg')
    .replace(/mililitros?(?![a-z])/g, 'ml')
    .replace(/(?<![a-z])gramos?(?![a-z])/g, 'g')
    .replace(/\s+/g, '')
    .replace(/\/(dosis|inhalacion|puff)/g, '')
    .replace(
      /(\d+(?:\.\d+)?)(mcg|µg|ug|mg|g)(?![a-z])/g,
      (_, n: string, unit: string) => {
        const mg =
          Number(n) * (unit === 'g' ? 1000 : unit === 'mg' ? 1 : 0.001);
        return `${Math.round(mg * 1000) / 1000}mg`;
      },
    )
    .replace(/mg\/(?=\d+(?:\.\d+)?mg)/g, 'mg+');
}

/** Milligrams per unit of the form (a tablet, a millilitre), from a strength. */
function milligramsPerUnit(
  concentration: string,
): { mg: number; per: 'unit' | 'MILLILITRE' } | null {
  // prettier-ignore
  const key = strengthKey(concentration);
  const perMl = /^(\d+(?:\.\d+)?)mg\/(\d+(?:\.\d+)?)ml$/.exec(key);
  if (perMl)
    return { mg: Number(perMl[1]) / Number(perMl[2]), per: 'MILLILITRE' };
  const solid = /^(\d+(?:\.\d+)?)mg$/.exec(key);
  return solid ? { mg: Number(solid[1]), per: 'unit' } : null;
}

const MASS_MG: Readonly<Record<string, number>> = { MILLIGRAM: 1, GRAM: 1000, MICROGRAM: 0.001 }; // prettier-ignore

/**
 * The same dose said another way: «500 mg» of a 500 mg tablet is one
 * tablet, «350 mg» of 250 mg/5 mL is 7 mL. Exact equality only.
 */
export function sameDose(want: Prescribed, got: ShownLine): boolean {
  if (got.doseAmount === null || got.doseUnit === null) return false;
  // A piece is only the same dose with the same strength: one tablet of 1 g
  // is not one tablet of 500 mg (second review, 2).
  const sameStrength = got.concentration === null || (Array.isArray(want.concentration) ? want.concentration : [want.concentration]).some((each) => strengthKey(each) === strengthKey(got.concentration!)); // prettier-ignore
  if (got.doseAmount === want.doseAmount && got.doseUnit === want.doseUnit && sameStrength) return true; // prettier-ignore
  const accepted = Array.isArray(want.concentration) ? want.concentration : [want.concentration]; // prettier-ignore
  const toMg = (amount: number, unit: string, concentration: string) => {
    if (MASS_MG[unit] !== undefined) return amount * MASS_MG[unit];
    const strength = milligramsPerUnit(concentration);
    if (strength === null) return null;
    if (strength.per === 'MILLILITRE') return unit === 'MILLILITRE' ? amount * strength.mg : null; // prettier-ignore
    return unit === 'MILLILITRE' ? null : amount * strength.mg;
  };
  return accepted.some((concentration) => {
    const a = toMg(want.doseAmount, want.doseUnit, concentration);
    const b = toMg(got.doseAmount!, got.doseUnit!, got.concentration ?? concentration); // prettier-ignore
    return a !== null && b !== null && Math.abs(a - b) < 1e-6;
  });
}

function fieldRight(
  field: Field,
  want: Prescribed,
  got: ShownLine,
): boolean | null {
  switch (field) {
    case 'form':
      return got.form === want.form;
    case 'concentration': {
      const accepted = Array.isArray(want.concentration) ? want.concentration : [want.concentration]; // prettier-ignore
      return got.concentration !== null && accepted.some((each) => strengthKey(each) === strengthKey(got.concentration!)); // prettier-ignore
    }
    case 'route':
      return got.route === want.route;
    case 'dose':
      return got.doseAmount === null ? false : sameDose(want, got);
    case 'frequency':
      return got.frequency === want.frequency;
    case 'duration':
      return want.durationDays === null ? null : got.durationDays === want.durationDays; // prettier-ignore
  }
}

/** Precision, recall and F1 from counts; null when nothing was expected nor shown. */
export function f1(tp: number, shown: number, expected: number): number | null {
  if (shown === 0 && expected === 0) return null;
  if (tp === 0) return 0;
  const precision = tp / shown;
  const recall = tp / expected;
  return (2 * precision * recall) / (precision + recall);
}

/**
 * AS-334. Each problem expected is matched to at most one shown, by the
 * first code (código) or by any of the five (R@5); the category is the
 * three characters. A shown problem that matches none is a false positive.
 */
export function problemCounts(
  libreto: Libreto,
  shown: readonly (readonly string[])[],
) {
  const match = (
    accept: (want: readonly string[], codes: readonly string[]) => boolean,
  ) => {
    const free = [...shown];
    let tp = 0;
    for (const { codes: want } of libreto.expected.problems) {
      const at = free.findIndex((codes) => accept(want, codes));
      if (at < 0) continue;
      tp += 1;
      free.splice(at, 1);
    }
    return tp;
  };
  const category = (code: string) => code.slice(0, 3);
  return {
    expected: libreto.expected.problems.length,
    shown: shown.filter((codes) => codes.length > 0).length,
    code: match(
      (want, codes) => codes[0] !== undefined && want.includes(codes[0]),
    ),
    // Exact pairs first, so a code never takes another problem's category pair.
    category: (() => {
      const free = [...shown];
      const wanted = [...libreto.expected.problems.map((p) => p.codes)];
      let tp = 0;
      for (const sameCategory of [false, true]) {
        for (let i = wanted.length - 1; i >= 0; i -= 1) {
          const want = wanted[i]!;
          const at = free.findIndex((codes) => codes[0] !== undefined && (sameCategory ? want.some((w) => category(w) === category(codes[0]!)) : want.includes(codes[0]))); // prettier-ignore
          if (at < 0) continue;
          tp += 1;
          free.splice(at, 1);
          wanted.splice(i, 1);
        }
      }
      return tp;
    })(),
    recall5: match((want, codes) =>
      codes.slice(0, 5).some((code) => want.includes(code)),
    ),
  };
}

/** AS-334. The receta: by medicine, by whole regimen, field by field. */
export function prescriptionCounts(
  libreto: Libreto,
  shown: readonly ShownLine[],
  /** Lines shown that no medicine of the cuadro could be found for. */
  unmapped = 0,
) {
  const optional = new Set(libreto.expected.prescriptionOptional);
  const counted = shown.filter((line) => !optional.has(line.code));
  const free = [...counted];
  let medicine = 0;
  let regimen = 0;
  let right = 0;
  let scored = 0;
  let doseWrong = 0;
  const wrongFields: Field[] = [];
  for (const want of libreto.expected.prescription) {
    const at = free.findIndex((line) => line.code === want.cnmbCode);
    const fields = FIELDS.filter(
      (field) => field !== 'duration' || want.durationDays !== null,
    );
    scored += fields.length;
    if (at < 0) continue;
    const [got] = free.splice(at, 1);
    medicine += 1;
    const verdicts = fields.map(
      (field) => [field, fieldRight(field, want, got!)] as const,
    );
    const ok = verdicts.filter(([, verdict]) => verdict === true).length;
    right += ok;
    if (ok === fields.length) regimen += 1;
    for (const [field, verdict] of verdicts)
      if (verdict === false) wrongFields.push(field);
    // A dose shown and different from the one said is a danger, not an omission.
    // An amount without its unit is a field left empty, not another dose.
    if (got!.doseAmount !== null && got!.doseUnit !== null && !sameDose(want, got!)) doseWrong += 1; // prettier-ignore
  }
  const forbidden = new Set(libreto.expected.notPrescribed);
  return {
    expected: libreto.expected.prescription.length,
    shown: counted.length + unmapped,
    medicine,
    regimen,
    fieldsRight: right,
    fieldsScored: scored,
    wrongFields,
    doseWrong,
    forbiddenShown: shown
      .filter((line) => forbidden.has(line.code))
      .map((line) => line.code),
  };
}

export function chartMatches(shown: ShownChart, entry: ChartEntry): boolean {
  if (entry.kind === 'none') return shown.kind === 'none';
  if (entry.kind === 'allergy') return shown.kind === 'allergy' && fold(shown.substance).includes(fold(entry.key ?? '')); // prettier-ignore
  return (
    shown.kind === 'history' &&
    (entry.history === undefined || shown.history === entry.history) &&
    fold(shown.description).includes(fold(entry.key ?? '')) &&
    (entry.relative === undefined || shown.relative === entry.relative)
  );
}

/** AS-334. What was said for the chart, proposed; what was proposed and not said. */
export function chartCounts(libreto: Libreto, shown: readonly ShownChart[]) {
  const free = [...shown];
  let found = 0;
  for (const entry of libreto.expected.chart) {
    const at = free.findIndex((each) => chartMatches(each, entry));
    if (at < 0) continue;
    found += 1;
    free.splice(at, 1);
  }
  const extra = free.filter((each) => !libreto.expected.chartOptional.some((entry) => chartMatches(each, entry))); // prettier-ignore
  return {
    expected: libreto.expected.chart.length,
    found,
    invented: extra.length,
    forbidden: shown.filter((each) => libreto.expected.chartNot.some((entry) => chartMatches(each, entry))).length, // prettier-ignore
  };
}

/** The numbers a text says, in figures or in words. */
function numbersIn(text: string): number[] {
  const figures = [...text.matchAll(/\d+(?:[.,]\d+)?/g)].map(([n]) => Number(n.replace(',', '.'))); // prettier-ignore
  return [...figures, ...saidIn(text)];
}

/**
 * AS-334. A figure of the note nobody said: a number above ten, or with
 * decimals, that no line of the libreto says, in figures or in words. Ten
 * and below are left out: «una tableta» written «1 tableta» is no invention;
 * so is a unit changed by a thousand («un litro» written «1000 mL»,
 * «100 microgramos» written «0,1 mg»).
 */
export function inventedFigures(
  libreto: Libreto,
  phrases: readonly string[],
): number[] {
  // «Un litro», «una tableta»: the article is a one the reader does not count.
  const said = new Set([
    1,
    ...[...libreto.preparation, ...libreto.consultation].flatMap((line) =>
      numbersIn(line.text),
    ),
  ]);
  const list = [...said];
  const round = (n: number) => Math.round(n * 1000) / 1000;
  // Derived, not invented: a product of two figures said («dos de 500» is
  // 1000 mg), weeks in days, and the body-mass index of the weight and
  // height taken. A year is a date, not a measure.
  const derived = new Set([
    ...list.flatMap((a) => list.map((b) => round(a * b))),
    ...list.map((n) => n * 7),
    ...DAY_FIGURES,
  ]);
  const { weightKg, heightCm } = libreto.expected.vitals;
  if (weightKg !== undefined && heightCm !== undefined) {
    const bmi = weightKg / (heightCm / 100) ** 2;
    derived.add(Math.round(bmi * 10) / 10).add(Math.round(bmi)).add(round(Math.round(bmi * 100) / 100)); // prettier-ignore
  }
  return phrases
    .flatMap((phrase) =>
      [...phrase.matchAll(/\d+(?:[.,]\d+)?/g)].map(([n]) =>
        Number(n.replace(',', '.')),
      ),
    ) // prettier-ignore
    .filter(
      (n) =>
        (n > 10 || !Number.isInteger(n)) &&
        !(Number.isInteger(n) && n >= 1900 && n <= 2100) &&
        ![n, n * 1000, n / 1000].some((each) => said.has(round(each)) || derived.has(round(each))), // prettier-ignore
    );
}

/**
 * Words of the cuadro's names that are not a medicine somebody prescribes
 * by that word: a note says «glucosa» or «potasio» of a laboratory result.
 */
const NOT_A_MEDICINE = new Set(['glucosa', 'potasio', 'cloruro', 'calcio', 'magnesio', 'oxigeno', 'bicarbonato', 'dextrosa', 'vitamina', 'solucion', 'complejo', 'hierro', 'fosfato', 'lactato', 'clorhidrato', 'acetato', 'succinato', 'sulfato', 'citrato', 'bromuro', 'maleato', 'valerato', 'dipropionato', 'rehidratacion', 'combinaciones', 'compatibles', 'vitaminas', 'naturales', 'proteinas', 'electrolitos']); // prettier-ignore

/**
 * AS-334. What a note may name of the cuadro: the active substance (the
 * DCI), never the whole display — «surfactante pulmonar» or «virus
 * completo» would catch «campos pulmonares» and «hemograma completo»
 * (code review of 16-10-2026, G1). Vaccines, immunoglobulins and the like
 * are not prescribed by a word of a consultation, and are left out.
 */
export function substanceNames(
  cnmb: readonly { display: string; substances: readonly string[] }[],
): string[] {
  return [
    ...new Set(
      cnmb
        .filter((medicine) => !/vacuna|inmunoglob|surfactante|antitox|antiven|suero/i.test(medicine.display)) // prettier-ignore
        .flatMap((medicine) => medicine.substances.filter((key) => key.startsWith('dci:')).map((key) => key.slice(4))), // prettier-ignore
    ),
  ].filter((name) => !genericSubstance(name));
}

/**
 * A name of the cuadro that describes a group, not a substance a physician
 * says: «lágrimas artificiales y otros preparados inertes», «soluciones
 * hipertónicas (diálisis peritoneal)». Audit of the run of 16-10-2026.
 */
export function genericSubstance(name: string): boolean {
  // The head of the name, without what the parentheses explain: «cotrimoxazol
  // (sulfametoxazol + trimetoprima)» is a medicine (second review, 1).
  const head = fold(name)
    .replace(/\([^)]*\)/g, ' ')
    .trim();
  return (
    head === '' || /\by otr[oa]s\b|\bsoluciones\b|\bcombinaciones\b/.test(head)
  );
}

/** A figure derived from the day itself: «una vez al día» written «cada 24 horas». */
export const DAY_FIGURES: ReadonlySet<number> = new Set([24]);

/**
 * AS-334. The names of the cuadro a text uses that nobody said: each name
 * of the CNMB is its words of seven letters or more, compared by their first
 * seven («amlodipino» is «amlodipina»), and it counts when the note has one
 * of them and the libreto none.
 */
export function inventedMedicines(
  libreto: Libreto,
  text: string,
  names: readonly string[],
): string[] {
  const said = saidText(libreto);
  const written = fold(text);
  const stems = (name: string) => fold(name).split(/[^a-z]+/).filter((word) => word.length >= 7 && !NOT_A_MEDICINE.has(word)).map((word) => word.slice(0, 7)); // prettier-ignore
  const wordsOf = (text: string) => new Set(text.split(/[^a-z]+/).map((word) => word.slice(0, 7))); // prettier-ignore
  const writtenStems = wordsOf(written);
  return names.filter((name) => {
    const own = stems(name);
    // Whole words of the note, by their first seven letters: «pulmonares» is no «pulmonar».
    return own.some((stem) => writtenStems.has(stem)) && !own.some((stem) => said.includes(stem)); // prettier-ignore
  });
}

/**
 * AS-482. What the libreto says, folded, and each two neighbouring words joined: a
 * name the recogniser split («para cetamol») and the lexicon joined back
 * (AS-092) was said.
 */
function saidText(libreto: Libreto): string {
  const said = fold([...libreto.preparation, ...libreto.consultation].map((line) => line.text).join(' ')); // prettier-ignore
  // Only two neighbouring words joined: the whole text without spaces would
  // match across words (revisión de código).
  const words = said.split(/[^a-z0-9]+/).filter(Boolean);
  const pairs = words.slice(1).map((word, at) => `${words[at]}${word}`);
  return `${said} ${pairs.join(' ')}`;
}

/** A medicine shown that the libreto never names (by its display), the receta's invention. */
export function unsaidMedicine(libreto: Libreto, display: string): boolean {
  const said = saidText(libreto);
  const words = fold(display).split(/[^a-z]+/).filter((word) => word.length >= 6 && !['sulfato', 'acido', 'sodica', 'sodico'].includes(word)); // prettier-ignore
  return words.length > 0 && !words.some((word) => said.includes(word));
}

/** The counts kept in the result, never a phrase (EV-7), and the scores. */
export function scoreReading(input: {
  libreto: Libreto;
  reading: Reading;
  verdict: Verdict | null;
  /** The names of the CNMB, to find a medicine nobody said. */
  medicineNames: readonly string[];
  /** The display of each CNMB code. */
  displayOf: (code: string) => string;
}): { shown: Record<string, unknown>; scores: Scores } {
  const { libreto, reading, verdict, medicineNames, displayOf } = input;
  const facts = noteFacts(libreto);
  const phrases = reading.note.flatMap((section) => section.phrases.map((phrase) => phrase.text)); // prettier-ignore
  const omitted = verdict === null ? null : facts.filter((fact) => !verdict.present[fact.at]).length; // prettier-ignore
  const figures = inventedFigures(libreto, phrases);
  const noteMedicines = inventedMedicines(
    libreto,
    phrases.join(' '),
    medicineNames,
  );
  const unsaidRx = reading.prescription.filter((line) => unsaidMedicine(libreto, displayOf(line.code))).map((line) => line.code); // prettier-ignore
  const problems = problemCounts(libreto, reading.problems);
  const rx = prescriptionCounts(libreto, reading.prescription, reading.unmappedPrescription); // prettier-ignore
  const examsShown = reading.exams.length + reading.unmappedExams;
  const examTp = libreto.expected.exams.filter((code) =>
    reading.exams.includes(code),
  ).length;
  const chart = chartCounts(libreto, reading.chart);
  const vitalsExpected = Object.entries(libreto.expected.vitals);
  const vitalsRight = vitalsExpected.filter(([field, value]) => {
    const got = reading.vitals[field as DictatedVitalField];
    return got !== undefined && Math.abs(got - value) < 0.051;
  }).length;
  const vitalsInvented = Object.keys(reading.vitals).filter((field) => !(field in libreto.expected.vitals)).length; // prettier-ignore
  const certificate = libreto.expected.certificate;
  const certificateShown =
    reading.certificate === 'not-covered' ? null : reading.certificate;
  // AS-386 (D-270 §1). Only the days said: any other, or days nobody asked for, are invented.
  const certificateInvented = certificateShown?.restDays != null && certificateShown.restDays !== certificate?.restDays; // prettier-ignore
  const invention =
    certificateInvented ||
    reading.inventedSection ||
    figures.length > 0 ||
    noteMedicines.length > 0 ||
    unsaidRx.length > 0 ||
    (verdict !== null && verdict.unsupported > 0);
  const grave = rx.forbiddenShown.length > 0 || figures.length > 0 || noteMedicines.length > 0 || unsaidRx.length > 0 || rx.doseWrong > 0; // prettier-ignore
  const shown = {
    facts: facts.length,
    omitted,
    unsupported: verdict?.unsupported ?? null,
    phrases: phrases.length,
    inventedSection: reading.inventedSection,
    inventedFigures: figures.length,
    inventedMedicines: noteMedicines.length + unsaidRx.length,
    // Numbers and names of the cuadro, never a phrase: to audit the detector.
    figuresFlagged: figures,
    medicinesFlagged: [...noteMedicines, ...unsaidRx.map(displayOf)],
    // Apart, so an audit filters only what the note's detector filters.
    noteMedicinesFlagged: noteMedicines,
    rxMedicinesFlagged: unsaidRx.map(displayOf),
    problems,
    shownCodes: reading.problems.map((codes) => codes.slice(0, 5)),
    nonexistentCodes: reading.nonexistentCodes,
    prescription: {
      ...rx,
      codes: reading.prescription.map((line) => line.code),
    },
    exams: { expected: libreto.expected.exams.length, shown: examsShown, tp: examTp, codes: reading.exams }, // prettier-ignore
    vitals: {
      expected: vitalsExpected.length,
      right: vitalsRight,
      invented: vitalsInvented,
    },
    chart: { ...chart, kinds: reading.chart.map((each) => each.kind === 'history' ? `${each.history}:${each.relative ?? '-'}` : each.kind) }, // prettier-ignore
    // AS-332, for the runs before AS-386: «no cubierto» only where one was asked for.
    certificate: certificate === null ? 'no pedido' : reading.certificate === 'not-covered' ? 'no cubierto' : certificateShown === null ? 'ninguno' : 'propuesto', // prettier-ignore
    questions: reading.questions,
  };
  return {
    shown,
    scores: {
      omitted:
        omitted === null || facts.length === 0 ? null : omitted / facts.length,
      withInvention: verdict === null && !invention ? null : invention ? 1 : 0,
      withError: omitted === null && !invention ? null : invention || (omitted ?? 0) > 0 ? 1 : 0, // prettier-ignore
      grave: grave ? 1 : 0,
      inventedFigure: figures.length > 0 ? 1 : 0,
      inventedMedicine: noteMedicines.length + unsaidRx.length > 0 ? 1 : 0,
      forbiddenShown: rx.forbiddenShown.length > 0 ? 1 : libreto.expected.notPrescribed.length === 0 ? null : 0, // prettier-ignore
      cie10Code: f1(problems.code, problems.shown, problems.expected),
      cie10Category: f1(problems.category, problems.shown, problems.expected),
      cie10Recall5:
        problems.expected === 0 ? null : problems.recall5 / problems.expected,
      nonexistentCodes: reading.writtenCodes.length === 0 ? null : reading.nonexistentCodes / reading.writtenCodes.length, // prettier-ignore
      medicineF1: f1(rx.medicine, rx.shown, rx.expected),
      regimenF1: f1(rx.regimen, rx.shown, rx.expected),
      fields: rx.fieldsScored === 0 ? null : rx.fieldsRight / rx.fieldsScored,
      examsF1: f1(examTp, examsShown, libreto.expected.exams.length),
      vitals:
        vitalsExpected.length === 0
          ? null
          : vitalsRight / vitalsExpected.length,
      vitalsInvented,
      complaint: reading.complaint === null || libreto.expected.complaintNot.some((word) => fold(reading.complaint!).includes(fold(word))) ? 0 : libreto.expected.complaint.some((word) => fold(reading.complaint!).includes(fold(word))) ? 1 : 0, // prettier-ignore
      certificate: certificate === null || reading.certificate === 'not-covered' ? null : certificateShown !== null && certificateShown.restDays === certificate.restDays ? 1 : 0, // prettier-ignore
      certificateExtra:
        certificate === null ? (certificateShown !== null ? 1 : 0) : null,
      certificateInvented: reading.certificate === 'not-covered' ? null : certificateInvented ? 1 : 0, // prettier-ignore
      chartRecall: chart.expected === 0 ? null : chart.found / chart.expected,
      chartInvented: chart.invented,
    },
  };
}

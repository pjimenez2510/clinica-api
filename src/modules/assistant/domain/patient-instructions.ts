/**
 * AS-405 to AS-407 (D-270 §6). The sheet the patient takes home, as data.
 *
 * Ported from SIGMAI (`sigmai-api/src/modules/patient-instructions/
 * sheet-wording.ts`): every word of a medicine comes from a column of its
 * issued line and nothing is worked out from another column, so a line
 * without days says no days. Here the receta already stores its dose and its
 * frequency in words (`doseText`, `frequencyText`), so they are COPIED, never
 * composed: what the sheet says is what the receta says (P1).
 *
 * ⚠️ NO MODEL TOUCHES A MEDICINE. The model writes the four prose sections
 * (AS-411); this file is the only author of «Sus medicamentos».
 */

import {
  asWritten,
  type SheetText,
} from '../../../shared/clinical/patient-sheet';

// The sections and what the physician wrote are said as the proposal says
// them (A11, second cut): `shared/clinical/patient-sheet.ts`.
export type { SheetText };

/** One line of an issued receta (`ACTIVE` or `COMPLETED`), as it is stored. */
export interface IssuedLine {
  genericName: string;
  concentration: string | null;
  presentation: string | null;
  doseText: string;
  frequencyText: string;
  routeCode: string | null;
  durationDays: number | null;
  /** AS-507, PR-125. «Uso continuo» instead of days; absent is days. */
  continuousUse?: boolean;
  quantity: number | null;
  instructions: string | null;
}

/** One medicine of the sheet: each part a line of the receta, or `null`. */
export interface SheetMedication {
  drug: string;
  dose: string | null;
  frequency: string | null;
  route: string | null;
  days: string | null;
  total: string | null;
  instructions: string | null;
}

/**
 * Art. 13 forbids abbreviations, and the list is closed: a code this system
 * cannot name is not printed. The same labels as the printed receta
 * (`documents/domain/prescription-wording.ts`), written again because no
 * module imports another (CLAUDE.md §3).
 */
const ROUTE_LABEL: Readonly<Record<string, string>> = {
  ORAL: 'Vía oral',
  SUBLINGUAL: 'Vía sublingual',
  INTRAVENOUS: 'Vía intravenosa',
  INTRAMUSCULAR: 'Vía intramuscular',
  SUBCUTANEOUS: 'Vía subcutánea',
  TOPICAL: 'Vía tópica',
  OPHTHALMIC: 'Vía oftálmica',
  OTIC: 'Vía ótica',
  NASAL: 'Vía nasal',
  INHALATION: 'Vía inhalatoria',
  RECTAL: 'Vía rectal',
  VAGINAL: 'Vía vaginal',
};

/**
 * The presentations a quantity counts in. «2 suspensiones orales» would be
 * two bottles or two doses depending on who reads it, so an uncountable one
 * says the figure alone, beside the medicine that names its presentation.
 */
const COUNTABLE = new Set([
  'tableta',
  'cápsula',
  'comprimido',
  'gragea',
  'sobre',
  'ampolla',
  'óvulo',
  'óvulo vaginal',
  'parche',
  'supositorio',
]);

const ACCENTED_LAST = /([áéíóú])(n|s|l)$/u;
const UNACCENT: Readonly<Record<string, string>> = {
  á: 'a',
  é: 'e',
  í: 'i',
  ó: 'o',
  ú: 'u',
};

function pluralOfWord(word: string): string {
  if (/[aeiouáéíóú]$/u.test(word)) return `${word}s`;
  return `${word.replace(ACCENTED_LAST, (_, vowel: string, last: string) => `${UNACCENT[vowel]}${last}`)}es`; // prettier-ignore
}

/**
 * «1 tableta», «21 cápsulas», «3 óvulos vaginales»: the unit agrees with the
 * amount. `null` for a presentation that is not counted in units.
 */
export function measureFor(
  amount: number,
  presentation: string,
): string | null {
  const singular = presentation.trim().replace(/\s+/gu, ' ').toLowerCase();
  if (!COUNTABLE.has(singular)) return null;
  if (amount <= 1) return singular;
  return singular.split(' ').map(pluralOfWord).join(' ');
}

/** A half is said as a half; any other fraction keeps the decimal comma. */
export function amountOf(amount: number): string {
  if (amount === 0.5) return '½';
  return Number.isInteger(amount) ? String(amount) : String(amount).replace('.', ','); // prettier-ignore
}

/** AS-406. One issued line, part by part, as the receta says it. */
export function medicationOf(line: IssuedLine): SheetMedication {
  // AS-507. A chronic treatment says so, never a number of days.
  const days = line.continuousUse
    ? 'De uso continuo'
    : line.durationDays !== null && line.durationDays > 0
      ? `Durante ${line.durationDays} ${line.durationDays === 1 ? 'día' : 'días'}`
      : null;
  const measure =
    line.quantity !== null && line.quantity > 0
      ? measureFor(line.quantity, line.presentation ?? '')
      : null;
  const total =
    line.quantity !== null && line.quantity > 0
      ? [amountOf(line.quantity), measure].filter(Boolean).join(' ')
      : null;

  return {
    // AS-406 (review M2): DCI, concentration and presentation.
    drug: [
      line.genericName,
      line.concentration,
      line.presentation?.trim() ? `(${line.presentation.trim().toLowerCase()})` : null, // prettier-ignore
    ]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(' '),
    dose: asWritten(line.doseText),
    frequency: asWritten(line.frequencyText),
    route: line.routeCode === null ? null : (ROUTE_LABEL[line.routeCode] ?? null), // prettier-ignore
    days,
    total,
    instructions: asWritten(line.instructions),
  };
}

/**
 * AS-409. The sheet as one text per section, in its order, for the
 * readability: each part of a medicine on its own line, as it is printed.
 */
export function sheetSentences(
  text: SheetText,
  medications: readonly SheetMedication[],
): string[] {
  const medicines = medications
    .map((medication) =>
      [
        medication.drug,
        medication.dose,
        medication.frequency,
        medication.route,
        medication.days,
        medication.total,
        medication.instructions,
      ]
        .filter((part): part is string => part !== null && part !== '')
        .join('\n'),
    )
    .join('\n');

  return [
    text.condition,
    medicines,
    text.avoid,
    text.warningSigns,
    text.returnWhen,
  ];
}

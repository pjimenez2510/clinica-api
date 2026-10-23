import type { Libreto, LibretoLine } from './cases.ts';

/**
 * AS-482. The demonstration scripts of the evaluation kit
 * (`clinica-docs/evaluacion/kit/demo/`) as libretos: the dialogue read
 * line by line with who speaks, and a noisy copy of it — what the recogniser
 * did in the test consultations of 20 and 22-10-2026: short answers lost,
 * long sentences cut in two, and words misheard.
 *
 * Everything here is pure: the generator (`write-guiones.ts`) reads the
 * scripts and writes the cases, and these functions are tested apart.
 */

const SPEAKERS: Readonly<Record<string, LibretoLine['who']>> = {
  médico: 'medico',
  médica: 'medico',
  paciente: 'paciente',
  madre: 'acompanante',
  padre: 'acompanante',
  enfermera: 'enfermeria',
  enfermero: 'enfermeria',
};

/**
 * The lines `**Médico:** …` of the stretch that starts at the heading
 * `from` and ends at the next heading of the same level or higher. Stage
 * directions (`**[PANTALLA: …]**`) are not said.
 */
export function dialogueOf(markdown: string, from: RegExp): LibretoLine[] {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => from.test(line));
  if (start < 0) return [];
  const level = /^#+/.exec(lines[start]!)?.[0].length ?? 2;
  const said: LibretoLine[] = [];
  for (const line of lines.slice(start + 1)) {
    const heading = /^(#+)\s/.exec(line);
    if (heading && heading[1]!.length <= level) break;
    const spoken = /^\*\*([^*[\]]+):\*\*\s*(.+)$/.exec(line.trim());
    if (!spoken) continue;
    const who = SPEAKERS[spoken[1]!.trim().toLowerCase()];
    if (!who) continue;
    said.push({ who, text: spoken[2]!.trim() });
  }
  return said;
}

/** What the recogniser heard wrong, as it did: each word, whole, folded on both sides. */
export const MISHEARD: readonly (readonly [RegExp, string])[] = [
  [/\bTSH\b/g, 'TCH'],
  [/\blevotiroxina\b/gi, 'legotiroxina'],
  [/\bmicrogramos\b/gi, 'gramos'],
  [/\blosartán\b/gi, 'lo sartán'],
  [/\bamlodipina\b/gi, 'amlo dipina'],
  [/\bmetformina\b/gi, 'met formina'],
  [/\bglicosilada\b/gi, 'glucosilada'],
  [/\bmicroalbuminuria\b/gi, 'micro albuminuria'],
  [/\bparacetamol\b/gi, 'para cetamol'],
  [/\bazitromicina\b/gi, 'azitro micina'],
  [/\bloratadina\b/gi, 'lorata dina'],
  [/\bhidrocortisona\b/gi, 'hidro cortisona'],
  [/\balbendazol\b/gi, 'alben dazol'],
  [/\bcoproparasitario\b/gi, 'copro parasitario'],
  [/\bamoxicilina\b/gi, 'amoxi cilina'],
  [/\bmiligramos\b/gi, 'mili gramos'],
];

/** A question of the physician that asks why the patient came. */
const ASKS_THE_REASON =
  /qué le trae|a qué viene|qué le pasa|en qué le (?:puedo )?ayud|cuénteme|qué le ha traído|qué los trae|qué la trae/i;

/** A short answer: what the recogniser loses when the patient speaks low. */
const shortAnswer = (line: LibretoLine) =>
  line.who !== 'medico' && line.text.split(/\s+/).length <= 3;

/**
 * AS-482. The noisy copy of a dialogue, the same every time:
 *
 * - the answer to «¿qué le trae?» is lost (the test consultation of
 *   22-10-2026), and every second short answer of the patient after it;
 * - a line of more than 24 words is cut at its middle comma, the second
 *   half starting in lower case, as the recogniser cuts at a pause;
 * - the words of `MISHEARD` are heard wrong.
 */
export function noisy(lines: readonly LibretoLine[]): LibretoLine[] {
  const out: LibretoLine[] = [];
  let lostReason = false;
  let shortSeen = 0;
  lines.forEach((line, at) => {
    const previous = lines[at - 1];
    if (
      !lostReason &&
      line.who !== 'medico' &&
      previous?.who === 'medico' &&
      ASKS_THE_REASON.test(previous.text)
    ) {
      // prettier-ignore
      lostReason = true;
      return;
    }
    if (shortAnswer(line)) {
      shortSeen += 1;
      if (shortSeen % 2 === 0) return;
    }
    const text = MISHEARD.reduce((each, [word, heard]) => each.replace(word, heard), line.text); // prettier-ignore
    out.push(...cut({ ...line, text }));
  });
  return out;
}

/** A long line cut at the comma nearest its middle. */
function cut(line: LibretoLine): LibretoLine[] {
  const words = line.text.split(/\s+/);
  if (words.length <= 24) return [line];
  const middle = line.text.length / 2;
  const commas = [...line.text.matchAll(/,\s+/g)].map((match) => match.index);
  if (commas.length === 0) return [line];
  const at = commas.reduce((best, each) => (Math.abs(each - middle) < Math.abs(best - middle) ? each : best)); // prettier-ignore
  const first = line.text.slice(0, at).trim();
  const rest = line.text.slice(at + 1).trim();
  return [
    { who: line.who, text: first },
    { who: line.who, text: rest.charAt(0).toLocaleLowerCase('es') + rest.slice(1) }, // prettier-ignore
  ];
}

/** The libreto's exam codes in the clinic's catalogue, as the seed names them. */
export const SEED_EXAM_CODES: Readonly<Record<string, string>> = {
  'LAB-CREAT': 'LAB-CREATININA',
  'LAB-MICROALB': 'LAB-MICROALBUMINURIA',
  'LAB-PERFIL-LIP': 'LAB-PERFIL-LIPIDICO',
  'LAB-COPRO': 'LAB-COPROPARASITARIO',
};

/**
 * AS-482. A guion as a libreto: its own dialogue, the libreto's expected
 * with the clinic's exam codes, and the libreto's preparation unless the
 * guion has its own (L13 with Lucía, where Signos is taken by voice).
 */
export function guionLibreto(input: {
  id: string;
  title: string;
  base: Libreto;
  consultation: readonly LibretoLine[];
  preparation: readonly LibretoLine[];
  noise: boolean;
  /** The vitals the guion's own Signos takes beyond the libreto's. */
  vitals?: Libreto['expected']['vitals'];
}): Libreto {
  const consultation = input.noise ? noisy(input.consultation) : [...input.consultation]; // prettier-ignore
  const preparation = input.preparation.length > 0 ? [...input.preparation] : [...input.base.preparation]; // prettier-ignore
  return {
    id: input.noise ? `${input.id}-ruido` : input.id,
    origin: 'invented',
    title: input.noise ? `${input.title} (con ruido)` : input.title,
    covers: [input.noise ? 'guion-ruidoso' : 'guion'],
    preparation: input.noise ? noisy(preparation) : preparation,
    consultation,
    expected: {
      ...input.base.expected,
      vitals: { ...input.base.expected.vitals, ...input.vitals },
      exams: input.base.expected.exams.map((code) => SEED_EXAM_CODES[code] ?? code), // prettier-ignore
    },
  };
}

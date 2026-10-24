/**
 * AS-260 to AS-264. What the conversation said of the patient's chart —
 * «sin alergias conocidas», each allergy, each personal or family history
 * entry —, checked against the line the model cited, and what of it the
 * screen shows against what the chart already has. No model, no database, no
 * clock.
 *
 * D-261 (the author, 13-10-2026, changing D-249 §1): what is said of the
 * chart goes to the chart as records, not to the note as prose. The chart
 * itself still never goes to the model: what it already has is taken out
 * here, afterwards.
 */
import {
  chartRecordText,
  NO_KNOWN_ALLERGIES,
  type ChartHistoryEntry,
} from '../../../shared/clinical/chart-background.port';

import { lineOf, type TranscriptLine } from './note-draft';
import { spokenIn } from './order-reading';
import { foldText } from './problem-coding';

/** AS-262. The relatives a family entry may name: the chart's own words. */
export const RELATIVES = [
  'Madre',
  'Padre',
  'Hermano',
  'Hermana',
  'Hijo',
  'Hija',
  'Abuelo',
  'Abuela',
  'Tío',
  'Tía',
] as const;
export type Relative = (typeof RELATIVES)[number];

/** AS-262. How each relative is said, folded: «mamá» says `Madre`. */
const SAID_AS: Readonly<Record<Relative, RegExp>> = {
  Madre: /\b(?:madre|mama|mami|mamita)s?\b/,
  Padre: /\b(?:padre|papa|papi|papito)s?\b/,
  Hermano: /\bhermanos?\b/,
  Hermana: /\bhermanas?\b/,
  Hijo: /\bhijos?\b/,
  Hija: /\bhijas?\b/,
  Abuelo: /\babuel(?:o|os|ito)\b/,
  Abuela: /\babuel(?:a|as|ita)\b/,
  Tío: /\btios?\b/,
  Tía: /\btias?\b/,
};

/** AS-260. The answer of the model, every text still unchecked. */
export interface ChartAnswer {
  noKnownAllergies: { source: string | null } | null;
  allergies: {
    substance: string;
    reaction: string | null;
    source: string | null;
  }[];
  history: {
    kind: 'PERSONAL' | 'FAMILY';
    description: string;
    relative: string | null;
    source: string | null;
  }[];
}

/** The stretch of the line a proposal comes from (P2): the line is read again, never kept. */
interface Stretch {
  fromMs: number;
  toMs: number;
}

/** AS-260. A proposal of the chart, as `ai_suggestion.proposal` keeps it. */
export type ChartProposal =
  | ({ kind: 'chart-no-allergy'; text: string } & Stretch)
  | ({
      kind: 'chart-allergy';
      text: string;
      substance: string;
      reaction: string | null;
      /**
       * EN-084. The CNMB medicine the substance IS, when it is one: without
       * it the receta cannot check the allergy (PR-064). Null otherwise.
       */
      substanceConceptId?: string | null;
    } & Stretch)
  | ({
      kind: 'chart-history';
      text: string;
      history: 'PERSONAL' | 'FAMILY';
      description: string;
      relative: Relative | null;
    } & Stretch);

/** The limits of the chart's own columns: what does not fit is no proposal. */
const SUBSTANCE_LIMIT = 240;
const REACTION_LIMIT = 512;
const DESCRIPTION_LIMIT = 500;

/** A bidi or zero-width character shows one text and says another (security review of C3). */
const plain = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The longest word of a name: what its line has to say. */
function headWord(name: string): string {
  return (
    foldText(name)
      .split(/[^\p{L}]+/u)
      .filter((word) => word.length >= 3)
      .sort((a, b) => b.length - a.length)[0] ?? ''
  );
}

const says = (line: string, word: string) =>
  word !== '' && new RegExp(`(^|[^\\p{L}])${word}`, 'u').test(foldText(line));

/** The sentences of a line; a question («¿…?») is never what the patient states. */
function statements(line: string): string[] {
  return line
    .split(/(?<=[.!?])\s+|(?=¿)/)
    .map((sentence) => sentence.trim())
    .filter(
      (sentence) =>
        sentence !== '' && !sentence.includes('?') && !sentence.startsWith('¿'),
    ) // prettier-ignore
    .map(foldText);
}

/** AS-262. An allergy denied in the sentence: «no soy alérgico», «niega alergias». */
const DENIED_ALLERGY = /\b(?:no|nunca|ni)\s+(?:\p{L}+\s+){0,2}alergi|\bniega/u;
/** AS-262. «Sin alergias» as the patient says it, naming the allergies. */
const NO_ALLERGY =
  /\b(?:no tengo alergi|no soy alergic|sin alergi|niega alergi|ningun\p{L}* alergi)\p{L}*/u;
/**
 * AS-389 (revisión clínica G-A, G-C). What, after «no tengo alergias», makes
 * it not every allergy: «solo a la penicilina», «salvo al…», «a los mariscos
 * sí», «me cae mal…»; «a nada» and «a ningún medicamento» are every one.
 */
const NOT_EVERY =
  /\b(?:solo|salvo|menos|excepto|aunque|pero|si)\b|\ba (?:la|el|los|las|lo)\b|\bal\b|cae mal/u;
/** AS-389. «Alergias, no.», «Alergias no tiene.»: the whole sentence, nothing after. */
const NO_ALLERGY_SENTENCE =
  /^alergias?,?\s+(?:no|ningun[ao]?)(?:\s+(?:tengo|tiene|tenemos))?\W*$/;
/**
 * AS-389. A bare answer that says none: «No.», «No tengo.», «Ninguna.», «No
 * que sepamos». It says «sin alergias» only answering a question about them.
 */
const NONE_ANSWER =
  /^(?:no|nada|ningun[ao]?|no tengo|no tiene|no que sepa(?:mos)?|que yo sepa,? (?:no|ningun[ao]?))(?:,?\s+(?:que yo sepa|a ningun[ao]?|ningun[ao]?|a nada|nada|doctora?|senora?|senor))*\W*$/;
/**
 * AS-389 (revisión clínica G2, I-D). The words of the general question about
 * allergies, as it is asked: «¿Alergias?», «¿Es alérgica a algún
 * medicamento?», «¿Algún tipo de alergia?», «¿Y alergias, señora?». A word
 * outside them («la penicilina», «empeora», «otra», «será») makes it another.
 */
const GENERAL_WORDS = new Set(['es', 'eres', 'son', 'tiene', 'tienes', 'tienen', 'alguna', 'algun', 'alguno', 'algunos', 'algunas', 'y', 'a', 'de', 'al', 'algo', 'nada', 'medicamento', 'medicamentos', 'medicina', 'medicinas', 'comida', 'comidas', 'alimento', 'alimentos', 'tipo', 'le', 'han', 'dicho', 'que', 'usted', 'senora', 'senor', 'doctor', 'doctora', 'sabe', 'conocida', 'conocidas', 'da', 'alergia', 'alergias', 'alergico', 'alergica', 'alergicos', 'alergicas']); // prettier-ignore

function isGeneralAllergyQuestion(sentence: string): boolean {
  if (!/^¿.*\?$/su.test(sentence.trim()) || !/alergi/.test(sentence)) return false; // prettier-ignore
  return wordsOf(sentence).every((word) => GENERAL_WORDS.has(word));
}
/**
 * AS-389 (revisión clínica G-B). What, after the answer, takes it back: an
 * allergy or a reaction named, «sí, a…», «a esa sí» — also after a question.
 */
const TAKES_IT_BACK =
  /alergi|alergic|ronchas?\b|hinch|picaz|brot[oa]|urticaria|\bsi,? a\b|a esa si|cae mal/u;
/** AS-485 (ronda 2). A reaction told, only in what is said, not in a question («¿…como asma…?»). */
const REACTION_TOLD =
  /asma\b|manchas?\b|reacci|\bme (?:dio|hizo|hace|cayo|salieron|salio|cerro)\b|se me cerro|\bpica\b|\broj[oa]\b|hace mal|^si\b|\bsi\W*$/u;
const takesItBack = (sentence: string) => TAKES_IT_BACK.test(sentence) || (!isQuestion(sentence) && REACTION_TOLD.test(sentence)); // prettier-ignore
/** AS-262. An allergy stated: «soy alérgica a…», «alergia a…». */
const STATED_ALLERGY = /\balergi(?:c[oa]s?|as?)\s+a\b/;
/** AS-262 (revisión clínica G-A). The clauses of a sentence: an allergy is denied in its own. */
const ALLERGY_CLAUSES = /[,;:]|\b(?:solo|salvo|menos|excepto|aunque|pero)\b/u;

/**
 * AS-390. Words of a name that say nothing of the disease by themselves:
 * «Infarto agudo», «Rinitis alérgica», «Hipertensión arterial».
 */
const QUALIFIER =
  /^(?:agud|cronic|leve|grave|sever|tipo|arteri|alergic|bronqui|esencial|primari|secundari|mellitus$)/;
/** AS-390. Words that only say WHICH disease with the words after them («Cáncer de mama»). */
const GENERIC_HEAD = /^(?:cancer|enfermedad|insuficiencia|accidente|sindrome|trastorno|tumor|problema|presion)/; // prettier-ignore
const LINKS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'con', 'por', 'al', 'en']); // prettier-ignore
/**
 * AS-390 (revisión clínica G3). Organs that name different diseases with the
 * same head: an «infarto cerebral» is no «Infarto agudo de miocardio».
 */
const ORGANS: readonly RegExp[] = [
  /^(?:miocard|corazon|cardi|coronar)/,
  /^(?:cerebr|encefal)/,
  /^pulmon/,
  /^(?:renal|rinon|nefr)/,
  /^(?:higad|hepat)/,
  /^prostat/,
  /^(?:intestin|colon|recto)/,
  /^(?:estomag|gastr)/,
  /^(?:utero|ovari|cervi)/,
  /^tiroid/,
];
/** The relatives' words: a «mama» of a name is «Cáncer de mama» only after «de». */
const RELATIVE_WORD = /^(?:mama|papa)$/;
/** AS-390 (revisión clínica G-D). The «de mama» of a name is no mother. */
const NAME_NOT_RELATIVE = /\bde (?:la )?(?:mama|papa)\b/gu;
/** AS-390 (revisión clínica I-C). Someone else, though not a relative of the chart's list. */
const SOMEONE_ELSE =
  /\b(?:mi|su|tu)\s+(?:esposo|esposa|marido|primo|prima|suegro|suegra|nieto|nieta|sobrino|sobrina|vecino|vecina|cunado|cunada|amigo|amiga|novio|novia|pareja|companer\p{L}*)\b/u;
/** AS-390 (revisión clínica I-C). Said of a disease that is not had: ruled out, to look for, a vaccine. */
const NOT_AFFIRMED = /descart|\bver si\b|\bexamen(?:es)?\b|\bvacuna|\bprueba/u;

/** AS-390. Two words are one when they share six letters and most of the shorter. */
function sameWord(a: string, b: string): boolean {
  let common = 0;
  while (common < a.length && common < b.length && a[common] === b[common]) common += 1; // prettier-ignore
  const shorter = Math.min(a.length, b.length);
  return shorter >= 4 && common >= Math.min(6, shorter) && common >= 0.6 * shorter; // prettier-ignore
}

const wordsOf = (text: string) => foldText(text).split(/[^\p{L}]+/u).filter(Boolean); // prettier-ignore

/** AS-390. Where in the text a word of the name is said, or -1. */
function saidAt(text: string, word: string): number {
  if (RELATIVE_WORD.test(word)) {
    return text.search(new RegExp(`\\bde (?:la )?${word}\\b`, 'u'));
  }
  const words = text.split(/[^\p{L}]+/u);
  let at = 0;
  for (const each of words) {
    const found = text.indexOf(each, at);
    if (each !== '' && sameWord(word, each)) return found;
    if (found >= 0) at = found + each.length;
  }
  return -1;
}

/**
 * AS-390 (revisión clínica G4, I-B, I-E). A denial in the disease's clause,
 * before or after it («Diabetes no tiene mi mamá»), but not one of how it
 * is looked after («no me controlo bien la diabetes») nor «sin falta».
 */
const DENIAL = /\b(?:no|nunca|ni|nadie|ningun\p{L}*|niega|tampoco)\b/u;
const LOOKED_AFTER = /\bno\s+(?:me\s+|se\s+|lo\s+|la\s+)?(?:control|cuid|tom|olvid|falt)\p{L}*/gu; // prettier-ignore
const CLAUSES = /[,;:]|\b(?:y|pero|aunque)\b/u;
/** AS-390 (I-B). A clause that only adds a relative to the one before: «y mi hermana también». */
const ALSO = /\b(?:tambien|igual)\b/u;

/** AS-390. The clauses of a sentence, folded. */
const clausesOf = (sentence: string) => sentence.split(CLAUSES).map((each) => each.trim()).filter(Boolean); // prettier-ignore

/**
 * AS-262, AS-390. The disease said, and not denied: its first word that is
 * not a qualifier; for a word that only says which with the words after it
 * («Cáncer de…», «Enfermedad…»), those too; and no organ said that the name
 * contradicts («infarto cerebral» for an infarct of the heart). Answers the
 * clause it is said in, or null.
 */
function diseaseClause(sentence: string, description: string): string | null {
  const words = wordsOf(description).filter((word) => !LINKS.has(word) && !QUALIFIER.test(word)); // prettier-ignore
  const [head, ...rest] = words;
  if (head === undefined) return null;
  const clause = clausesOf(sentence).find((each) => saidAt(each, head) >= 0);
  if (clause === undefined) return null;
  if (GENERIC_HEAD.test(head) && rest.some((word) => saidAt(sentence, word) < 0)) return null; // prettier-ignore
  const named = (word: string) => ORGANS.findIndex((organ) => organ.test(word));
  const own = new Set(words.map(named).filter((index) => index >= 0));
  if (own.size > 0 && wordsOf(sentence).some((word) => { const organ = named(word); return organ >= 0 && !own.has(organ); })) return null; // prettier-ignore
  return clause;
}

/** AS-262, AS-390. The disease said, as `diseaseClause`, for the quote. */
function saysDisease(sentence: string, description: string): boolean {
  return diseaseClause(sentence, description) !== null;
}

/**
 * AS-262, AS-390 (revisión clínica G3, G-D, I-B, I-C). Whose the disease is:
 * a family entry's relative in the disease's clause, or in a later one that
 * only adds it («y mi hermana también»), never in the «de mama» of a name;
 * a personal one with no relative nor anyone else in its clause, and said as
 * had — not ruled out, looked for, nor a vaccine.
 */
function saysWhose(
  sentence: string,
  description: string,
  relative: Relative | null,
): boolean {
  const clause = diseaseClause(sentence, description);
  if (clause === null) return false;
  const without = (text: string) => text.replace(NAME_NOT_RELATIVE, ' ');
  const deniedFrom = (text: string, from: number) => DENIAL.test(text.slice(Math.max(0, from)).replace(LOOKED_AFTER, '')); // prettier-ignore
  if (relative === null) {
    const plain = without(clause);
    return !deniedFrom(clause, 0) && !Object.values(SAID_AS).some((said) => said.test(plain)) && !SOMEONE_ELSE.test(plain) && !NOT_AFFIRMED.test(clause); // prettier-ignore
  }
  const plain = without(clause);
  const at = plain.search(SAID_AS[relative]);
  if (at >= 0) {
    // A denial before both the relative and the disease is someone else's
    // («yo no, mi mamá es hipertensa», unpunctuated by the recogniser).
    const head = wordsOf(description).find((word) => !LINKS.has(word) && !QUALIFIER.test(word)) ?? ''; // prettier-ignore
    return !deniedFrom(plain, Math.min(at, saidAt(plain, head)));
  }
  const clauses = clausesOf(sentence);
  const after = clauses.slice(clauses.indexOf(clause) + 1);
  return after.some((each) => ALSO.test(each) && SAID_AS[relative].test(each) && !DENIAL.test(each)); // prettier-ignore
}

/** Every sentence of a line, folded, questions included («¿…?» opens one). */
function sentencesIn(line: string): string[] {
  return foldText(line)
    .split(/(?<=[.!?])\s+|(?=¿)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
}

const isQuestion = (sentence: string) => sentence.includes('?') || sentence.startsWith('¿'); // prettier-ignore

/** AS-485. An answer that says every one: «a ninguno», «ninguna», «a nada». */
const EVERY_ONE = /\b(?:ningun[ao]?|nada)\b/;

/**
 * AS-485. The last question of a line, only with statements after it that
 * neither state an allergy nor answer it (revisión clínica C1: «¿Es alérgico
 * a algún medicamento? Sí, a la penicilina.» and then «No, a ninguno»).
 */
function lastQuestion(sentences: readonly string[]): string | null {
  const at = sentences.findLastIndex(isQuestion);
  if (at < 0) return null;
  // Ronda 2: only the physician's own clarification may come after it
  // («Se lo pregunto especialmente por la penicilina»): any answer between
  // —«Al diclofenaco.», «La sulfa, doctor.»— keeps «Sin alergias» out.
  const after = sentences.slice(at + 1);
  if (after.some((each) => !/^(?:se lo|le|lo) pregunt\p{L}*/u.test(each) || takesItBack(each))) return null; // prettier-ignore
  return sentences[at]!;
}

/** AS-485. «…y no es alérgico a ningún medicamento»: every allergy denied again, by anyone. */
const DENIES_EVERY_AGAIN =
  /\b(?:no|sin)\s+(?:es\s+|soy\s+|tiene\s+|tengo\s+)?alergi\p{L}*(?:\s+a)?\s+(?:ningun\p{L}*|nada)(?:\s+medicamento\p{L}*)?/u;

/**
 * AS-485. Saying again that there is no allergy confirms the answer, never
 * takes it back — unless the sentence narrows it anywhere («…, solo a la
 * penicilina», «pero…»): then it takes it back, as before.
 */
function confirmsNone(sentence: string): boolean {
  const match = DENIES_EVERY_AGAIN.exec(sentence);
  if (!match) return false;
  const rest = sentence.slice(0, match.index) + sentence.slice(match.index + match[0].length); // prettier-ignore
  return !NOT_EVERY.test(rest) && !takesItBack(rest);
}

/** AS-389. «No tengo alergias» said of every allergy: nothing after it narrows it. */
function deniesEvery(sentence: string): boolean {
  const match = NO_ALLERGY.exec(sentence);
  if (match) return !NOT_EVERY.test(sentence.slice(match.index + match[0].length)); // prettier-ignore
  return NO_ALLERGY_SENTENCE.test(sentence);
}

/**
 * AS-262, AS-389 (P5, revisión clínica G1, G2, G-A, G-B). Where a line says
 * «sin alergias», sentence by sentence (the recogniser joins up to 20 s of
 * talk in one line): in the patient's own words, of every allergy («No tengo
 * alergias», «Alergias, no.»), or as a bare answer («No.») to the general
 * question right before it, in the line or at the end of the one before.
 * Nothing after it — in the line and the two after, questions included —
 * names an allergy or a reaction. `null`: none.
 */
function noAllergyBacking(
  line: TranscriptLine,
  previous: TranscriptLine | null,
  after: readonly (TranscriptLine | null)[],
): 'own' | 'answer-here' | 'answer-before' | null {
  const own = sentencesIn(line.text);
  const before = previous ? sentencesIn(previous.text) : [];
  const later = after.flatMap((each) => (each ? sentencesIn(each.text) : []));
  if (own.some((sentence) => !isQuestion(sentence) && STATED_ALLERGY.test(sentence) && !DENIED_ALLERGY.test(sentence))) return null; // prettier-ignore
  for (let at = 0; at < own.length; at += 1) {
    const sentence = own[at]!;
    if (isQuestion(sentence)) continue;
    const says = deniesEvery(sentence);
    const asked = at > 0 ? own[at - 1]! : (before.at(-1) ?? null);
    // AS-485. «No, a ninguno» says every one: it answers the general question
    // even when the physician added which ones worry him, as long as no other
    // question came after it.
    const generalBefore = EVERY_ONE.test(sentence) && at === 0 ? lastQuestion(before) : null; // prettier-ignore
    const answers = !says && NONE_ANSWER.test(sentence) && ((asked !== null && isGeneralAllergyQuestion(asked)) || (generalBefore !== null && isGeneralAllergyQuestion(generalBefore))); // prettier-ignore
    if (!says && !answers) continue;
    // AS-485. Saying again that there is none confirms it, never takes it back.
    if ([...own.slice(at + 1), ...later].some((each) => takesItBack(each) && !confirmsNone(each))) return null; // prettier-ignore
    if (says) return 'own';
    return at > 0 ? 'answer-here' : 'answer-before';
  }
  return null;
}

/** AS-389. The line `offset` lines from the one cited: the question before it, the ones after. */
function lineAt(
  source: string | null,
  offset: number,
  markers: ReadonlyMap<string, TranscriptLine>,
): TranscriptLine | null {
  const at = /(\d+)/.exec(source ?? '')?.[1];
  return at === undefined ? null : lineOf(`L${Number(at) + offset}`, markers);
}

/**
 * AS-260, AS-262. The proposals the answer backs: each with a line the
 * model was given; an allergy whose substance that line names; a family
 * entry whose relative is of the list and said in that line; and no «sin
 * alergias» beside an allergy of the same reading. Restored (names, dates),
 * each once. `dropped` counts what had nothing behind it.
 */
export function backedChart(input: {
  answer: ChartAnswer;
  markers: ReadonlyMap<string, TranscriptLine>;
  restore: (text: string) => string;
}): { kept: ChartProposal[]; dropped: number } {
  const kept: ChartProposal[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  const keep = (proposal: ChartProposal) => {
    // One allergy per substance, whatever reaction each mention gave it.
    const said =
      proposal.kind === 'chart-allergy' ? proposal.substance : proposal.text;
    const key = `${proposal.kind}\u0000${foldText(said)}`;
    if (seen.has(key)) return;
    seen.add(key);
    kept.push(proposal);
  };
  const restored = (text: string | null) =>
    text === null ? null : plain(input.restore(text)) || null;

  const allergies: ChartProposal[] = [];
  for (const each of input.answer.allergies) {
    const line = lineOf(each.source, input.markers);
    const substance = restored(each.substance);
    const reaction = restored(each.reaction);
    if (
      !line ||
      substance === null ||
      substance.length > SUBSTANCE_LIMIT ||
      (reaction?.length ?? 0) > REACTION_LIMIT ||
      // Stated, not asked and not denied: «¿Es alérgica a la penicilina?» —
      // «No» names the penicillin too (clinical review I2).
      // Revisión clínica G-A: denied in its own clause («No tengo alergias, solo a la penicilina»).
      !statements(line.text).some(
        (sentence) =>
        sentence
          .split(ALLERGY_CLAUSES)
          .some((clause) => says(clause, headWord(substance)) && !DENIED_ALLERGY.test(clause)), // prettier-ignore
      )
    ) {
      dropped += 1;
      continue;
    }
    allergies.push({
      kind: 'chart-allergy',
      text: chartRecordText({ kind: 'allergy', substance, reaction }),
      substance,
      reaction,
      fromMs: line.startMs,
      toMs: line.endMs,
    });
  }

  const none = input.answer.noKnownAllergies;
  if (none) {
    const line = lineOf(none.source, input.markers);
    const question = line ? lineAt(none.source, -1, input.markers) : null;
    const backing = line ? noAllergyBacking(line, question, [lineAt(none.source, 1, input.markers), lineAt(none.source, 2, input.markers)]) : null; // prettier-ignore
    if (!line || backing === null || allergies.length > 0) dropped += 1;
    else {
      // AS-389. A bare answer is read with its question: the quote shows both.
      keep({ kind: 'chart-no-allergy', text: NO_KNOWN_ALLERGIES, fromMs: backing === 'answer-before' ? question!.startMs : line.startMs, toMs: line.endMs }); // prettier-ignore
    }
  }
  allergies.forEach(keep);

  for (const each of input.answer.history) {
    const line = lineOf(each.source, input.markers);
    const description = restored(each.description);
    const relative =
      each.kind === 'FAMILY'
        ? (RELATIVES.find((known) => known === each.relative?.trim()) ?? null)
        : null;
    // The disease said, not denied, in a sentence that is no question; and a
    // family one with its relative in that same sentence (clinical review I2).
    const backed =
      line !== null &&
      description !== null &&
      description.length <= DESCRIPTION_LIMIT &&
      (each.kind === 'PERSONAL' || relative !== null) &&
      statements(line.text).some((sentence) =>
        saysWhose(sentence, description, relative),
      );
    if (!backed) {
      dropped += 1;
      continue;
    }
    keep({
      kind: 'chart-history',
      text: chartRecordText({ kind: 'history', description, relative }),
      history: each.kind,
      description,
      relative,
      fromMs: line.startMs,
      toMs: line.endMs,
    });
  }
  return { kept, dropped };
}

/** A stored proposal of the chart, as this module reads it back. */
export interface StoredChartProposal {
  id: string;
  status: 'PROPOSED' | 'ACCEPTED' | 'ACCEPTED_WITH_CHANGES' | 'DISCARDED';
  proposal: Readonly<Record<string, unknown>>;
}

/** What the chart holds now, as the proposals are compared with it. */
export interface ChartNow {
  /** The substances of the active allergies, as recorded. */
  allergies: readonly string[];
  /** A standing «sin alergias conocidas» (EN-087). */
  absence: boolean;
  history: readonly ChartHistoryEntry[];
}

/** AS-263. A proposal of the chart on screen. */
export type ChartProposalView = ChartProposal & {
  id: string;
  /** AS-263 (P2). Its line, read again from the transcript. */
  quote: string;
  /** AS-264. Why it cannot be recorded as it is. */
  conflict: 'active-allergy' | null;
  /** AS-292. The chart's own words for it, when the chart has it said otherwise. */
  alreadyAs: string | null;
};

const sameText = (left: string, right: string) =>
  foldText(left).replace(/\s+/g, ' ').trim() ===
  foldText(right).replace(/\s+/g, ' ').trim();

/** AS-292. Words of a disease that say nothing of which one it is. */
const GENERIC = new Set(['enfermedad', 'arterial', 'cronica', 'cronico', 'aguda', 'agudo', 'mellitus', 'tipo', 'desde', 'hace', 'anos', 'tiene', 'sufre', 'padece']); // prettier-ignore

/**
 * AS-292. The roots of the disease words: their first seven letters, so
 * «hipertenso» and «hipertensión» share one and «hipertiroidismo» does not;
 * short words count too, so «mama» and «pulmón» tell two cancers apart.
 */
function rootsOf(description: string): Set<string> {
  return new Set(
    foldText(description)
      .split(/[^\p{L}]+/u)
      .filter((word) => word.length >= 4 && !GENERIC.has(word))
      .map((word) => word.slice(0, 7)),
  );
}

/**
 * AS-292. «HIPERTENSO» and «Hipertensión arterial»: the same kind, the same
 * relative and the same disease words by root, every one of them (revisión
 * G1: «diabetes gestacional» is not «Diabetes mellitus»). In doubt, it is
 * offered to register.
 */
function sameDisease(
  entry: ChartHistoryEntry,
  proposal: Extract<ChartProposal, { kind: 'chart-history' }>,
): boolean {
  if (entry.kind !== proposal.history) return false;
  if (!sameText(entry.relative ?? '', proposal.relative ?? '')) return false;
  const roots = rootsOf(entry.description);
  const proposed = rootsOf(proposal.description);
  return (
    roots.size > 0 &&
    roots.size === proposed.size &&
    [...proposed].every((root) => roots.has(root))
  );
}

/**
 * AS-263, AS-264. What Antecedentes shows of the current reading: the
 * undecided proposals whose line the transcript still has, less what the
 * chart already has and what was discarded in this attention; «sin
 * alergias» against an active allergy carries its conflict.
 */
export function shownChart(
  stored: readonly StoredChartProposal[],
  discarded: readonly string[],
  chart: ChartNow,
  transcript: readonly TranscriptLine[],
): ChartProposalView[] {
  const views = stored.flatMap((each): ChartProposalView[] => {
    if (each.status !== 'PROPOSED') return [];
    const proposal = each.proposal as unknown as ChartProposal;
    if (typeof proposal.text !== 'string') return [];
    if (discarded.some((text) => sameText(text, proposal.text))) return [];
    let conflict: ChartProposalView['conflict'] = null;
    if (proposal.kind === 'chart-no-allergy') {
      if (chart.absence) return [];
      if (chart.allergies.length > 0) conflict = 'active-allergy';
    }
    if (
      proposal.kind === 'chart-allergy' &&
      chart.allergies.some((substance) => sameText(substance, proposal.substance)) // prettier-ignore
    ) {
      return [];
    }
    if (
      proposal.kind === 'chart-history' &&
      chart.history.some(
        (entry) =>
          entry.kind === proposal.history &&
          sameText(entry.description, proposal.description) &&
          sameText(entry.relative ?? '', proposal.relative ?? ''),
      )
    ) {
      return [];
    }
    const said = spokenIn(proposal, transcript);
    if (said === '') return [];
    const alreadyAs = proposal.kind === 'chart-history' ? chart.history.find((entry) => sameDisease(entry, proposal)) : undefined; // prettier-ignore
    return [{ ...proposal, id: each.id, quote: sentenceOf(proposal, said), conflict, alreadyAs: alreadyAs ? chartRecordText({ kind: 'history', description: alreadyAs.description, relative: alreadyAs.relative }) : null }]; // prettier-ignore
  });
  // P5 (clinical review G1). An allergy said and not yet decided, of this
  // reading or an earlier one, and «sin alergias» is never offered beside it.
  return views.some((view) => view.kind === 'chart-allergy')
    ? views.filter((view) => view.kind !== 'chart-no-allergy')
    : views;
}

/**
 * AS-263 (clinical review G1). The proposals of the latest reading, and the
 * allergies of an earlier one still undecided: a later reading that missed
 * an allergy said earlier does not make it disappear.
 */
export function currentChartReading<
  S extends StoredChartProposal & {
    aiRunId: string;
    proposedAt: Date;
    kind: string;
  },
>(stored: readonly S[]): S[] {
  const latest = stored.reduce<S | null>(
    (last, each) => (last === null || each.proposedAt > last.proposedAt ? each : last), // prettier-ignore
    null,
  );
  if (!latest) return [];
  const current = stored.filter((each) => each.aiRunId === latest.aiRunId);
  const substances = new Set(
    current.flatMap(
      (each) =>
      typeof each.proposal.substance === 'string' ? [foldText(each.proposal.substance)] : [], // prettier-ignore
    ),
  );
  const earlier = stored.filter(
    (each) =>
      each.aiRunId !== latest.aiRunId &&
      each.kind === 'chart-allergy' &&
      each.status === 'PROPOSED' &&
      typeof each.proposal.substance === 'string' &&
      !substances.has(foldText(each.proposal.substance)),
  );
  return [...current, ...earlier];
}

/** AS-261. What, in a sentence, says the proposal: the words it is checked by. */
function saysIt(proposal: ChartProposal, folded: string): boolean {
  if (proposal.kind === 'chart-no-allergy') {
    return deniesEvery(folded) || NONE_ANSWER.test(folded) || /\b(?:ningun[ao]?|que yo sepa)/.test(folded); // prettier-ignore
  }
  if (proposal.kind === 'chart-allergy') return says(folded, headWord(proposal.substance)); // prettier-ignore
  if (proposal.relative !== null)
    return SAID_AS[proposal.relative].test(folded);
  return saysDisease(folded, proposal.description);
}

/**
 * AS-261 (P2). The sentence of the line that says it: the recogniser cuts
 * the conversation in stretches of up to 20 s, and the whole stretch under a
 * proposal reads as noise. Without a sentence that says it, the stretch.
 */
export function sentenceOf(proposal: ChartProposal, said: string): string {
  const sentences = said
    .split(/(?<=[.!?¿])\s+|(?=¿)/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
  // AS-389 (revisión clínica I-A). A bare «No.» is the one that answers the
  // allergy question, and shows it.
  const answer = proposal.kind === 'chart-no-allergy' ? sentences.findIndex((each, index) => index > 0 && NONE_ANSWER.test(foldText(each)) && isGeneralAllergyQuestion(foldText(sentences[index - 1]!))) : -1; // prettier-ignore
  const at = answer > 0 ? answer : sentences.findIndex((each) => saysIt(proposal, foldText(each))); // prettier-ignore
  const sentence = at < 0 ? undefined : sentences[at];
  const asked = answer > 0 ? `${sentences[answer - 1]} ` : '';
  if (sentence !== undefined && sentence.split(/\s+/).length <= LONGEST_QUOTE) {
    return `${asked}${sentence}`;
  }
  // Unpunctuated, or one long sentence: the words around what says it.
  const words = (sentence ?? said).split(/\s+/);
  const saysIn = (from: number, to: number) =>
    saysIt(proposal, foldText(words.slice(from, to).join(' ')));
  for (let at = 0; at < words.length; at += 1) {
    if (!saysIn(at, at + WINDOW)) continue;
    let end = at;
    while (end < at + WINDOW && !saysIn(at, end + 1)) end += 1;
    const from = Math.max(0, end - WINDOW);
    const to = Math.min(words.length, end + WINDOW);
    return `${from > 0 ? '…' : ''}${words.slice(from, to).join(' ')}${to < words.length ? '…' : ''}`; // prettier-ignore
  }
  return sentence ?? said;
}

/** AS-261. A quote longer than this many words reads as noise. */
const LONGEST_QUOTE = 16;
/** The words around what says it, when the sentence is too long or missing. */
const WINDOW = 6;

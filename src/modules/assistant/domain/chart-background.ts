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

import { citedLine } from '../../../shared/listening/citation';
import { type UnheardStretch } from '../../../shared/listening/transcript';
import { spokenIn } from './order-reading';
import { foldText } from './problem-coding';
import {
  lineOf,
  type TranscriptLine,
} from '../../../shared/listening/marked-lines';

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

/**
 * AS-497 (D-293). Why a proposal is in ámbar — what the rule did not back:
 * - `not-stated`: the line names the substance, but not as an allergy stated
 *   (only asked, or answered without saying it).
 * - `renamed`: the line names it in other words — «la amoxi» for
 *   «Amoxicilina», «infarto cerebral» for «Infarto agudo de miocardio».
 * - `not-affirmed`: the line names the disease, but not as had (to look for,
 *   a vaccine, only asked).
 * - `relative-not-said`: a relative of the list, not said with the disease.
 * - `relative-unknown`: a relative out of the list («Primo»), or none given.
 * - `unbacked`: «sin alergias» the rule does not back; never recorded from
 *   the proposal.
 * - `unheard` (AS-664, D-425 B): a denial read from a conversation with a
 *   stretch the pass did not hear: what was said there may undo it.
 */
export const CHART_DOUBTS = ['not-stated', 'renamed', 'not-affirmed', 'relative-not-said', 'relative-unknown', 'unbacked', 'unheard'] as const; // prettier-ignore
export type ChartDoubt = (typeof CHART_DOUBTS)[number];

/** AS-497. How sure the reading is; absent when the rule backs it, and in readings before AS-497. */
interface Certainty {
  /** In ámbar, and why: recorded only with the physician's own confirmation. */
  doubt?: ChartDoubt;
  /** Denied or ruled out in its line: seen, never recorded. */
  withdrawn?: true;
}

/** AS-260. A proposal of the chart, as `ai_suggestion.proposal` keeps it. */
export type ChartProposal =
  | ({
      kind: 'chart-no-allergy';
      text: string;
      /** AS-497. `false`: not backed; the physician asks and records it in the chart. */
      registrable?: false;
    } & Stretch &
      Certainty)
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
    } & Stretch &
      Certainty)
  | ({
      kind: 'chart-history';
      text: string;
      history: 'PERSONAL' | 'FAMILY';
      description: string;
      /** A relative of `RELATIVES`; AS-497: in ámbar (`relative-unknown`), as the model wrote it. */
      relative: string | null;
    } & Stretch &
      Certainty);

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

/** AS-497. A bare «No.» to a question; «No sé», «No recuerdo» deny nothing. */
const NO_ANSWERED = /^(?:no|nunca|tampoco)\b/u;
const UNSURE_ANSWER = /^no\s+(?:se|sabe\p{L}*|recuerd\p{L}*|me acuerd\p{L}*|estoy segur\p{L}*)\b/u; // prettier-ignore
/** AS-497. «No sé si…» inside a clause is doubt, not a denial. */
const UNSURE = /\bno\s+(?:se|sabe\p{L}*|recuerd\p{L}*|me acuerd\p{L}*|estoy segur\p{L}*)\b/gu; // prettier-ignore
/** AS-497. Ruled out, not to be looked for: «descartamos», «me descartaron»; never «vamos a descartar». */
const RULED_OUT = /\b(?:descartamos|descartad[oa]s?|descartaron|descarto|se descarta)\b/u; // prettier-ignore
/** AS-497. Someone who is no relative: their disease is no family history either. */
const NOT_FAMILY = /\b(?:esposo|esposa|marido|vecin[oa]|amig[oa]|novi[oa]|pareja|companer\p{L}*|suegr[oa]|cunad[oa])s?\b/u; // prettier-ignore
/** AS-497. The whole family denied: «nadie en mi familia…». */
const WHOLE_FAMILY = /\b(?:familia|nadie)\b/u;

/**
 * AS-497. Where the question at `at` is answered «No»: in the line, or as
 * the first sentence of the next one. `null`: not answered so.
 */
function answeredNo(
  sentences: readonly string[],
  at: number,
  next: TranscriptLine | null,
): 'here' | 'next' | null {
  const here = sentences[at + 1];
  const answer = here ?? (next ? sentencesIn(next.text)[0] : undefined);
  if (answer === undefined || isQuestion(answer)) return null;
  if (!NO_ANSWERED.test(answer) || UNSURE_ANSWER.test(answer) || takesItBack(answer)) return null; // prettier-ignore
  return here !== undefined ? 'here' : 'next';
}

/**
 * AS-497. An allergy the rule did not back, read again in its line: denied
 * («¿Es alérgica a la penicilina? No.», «No soy alérgico a la penicilina»),
 * named but not stated, or named in other words («la amoxi»). `null`: the
 * line does not name it. In doubt between ámbar and denied, ámbar: an
 * allergy recorded wrongly is the safe error.
 */
function allergyReading(
  line: TranscriptLine,
  next: TranscriptLine | null,
  head: string,
): { withdrawn: 'here' | 'next' } | { doubt: ChartDoubt } | null {
  const sentences = sentencesIn(line.text);
  if (sentences.some((sentence) => says(sentence, head))) {
    for (let at = 0; at < sentences.length; at += 1) {
      const sentence = sentences[at]!;
      if (!says(sentence, head)) continue;
      if (isQuestion(sentence)) {
        const answered = answeredNo(sentences, at, next);
        if (answered) return { withdrawn: answered };
      } else if (
        sentence
          .split(ALLERGY_CLAUSES)
          .some(
            (clause) =>
              says(clause, head) &&
              DENIED_ALLERGY.test(clause.replace(UNSURE, ' ')),
          )
      ) {
        // prettier-ignore
        return { withdrawn: 'here' };
      }
    }
    return { doubt: 'not-stated' };
  }
  return saysNearly(line.text, head) ? { doubt: 'renamed' } : null;
}

/** AS-497. A word of the text near the name: «amoxi» for «amoxicilina»; five letters at least, «para» is no «paracetamol». */
function saysNearly(text: string, head: string): boolean {
  return wordsOf(text).some((word) => word.length >= 5 && sameWord(head, word)); // prettier-ignore
}

/**
 * AS-497. A history entry the rule did not back, read again in its line:
 * denied or ruled out for its own person, in ámbar with why, or `null` —
 * the line does not name the disease, or it is someone else's that is no
 * family history («mi esposo es diabético»; a relative's, given as the
 * patient's own): there is no record to propose for it.
 */
function historyReading(
  line: TranscriptLine,
  next: TranscriptLine | null,
  entry: { kind: 'PERSONAL' | 'FAMILY'; description: string; relative: Relative | null; said: string | null }, // prettier-ignore
):
  | { withdrawn: 'here' | 'next' }
  | { doubt: ChartDoubt; relative: string | null }
  | null {
  // prettier-ignore
  const head = wordsOf(entry.description).find((word) => !LINKS.has(word) && !QUALIFIER.test(word)); // prettier-ignore
  if (head === undefined) return null;
  const sentences = sentencesIn(line.text);
  const naming = sentences.flatMap((sentence, at) => (saidAt(sentence, head) >= 0 ? [at] : [])); // prettier-ignore
  if (naming.length === 0) return null;
  const without = (text: string) => text.replace(NAME_NOT_RELATIVE, ' ');
  const denies = (text: string) => DENIAL.test(text.replace(LOOKED_AFTER, ' ').replace(UNSURE, ' ')); // prettier-ignore
  const relativesIn = (text: string) => RELATIVES.filter((relative) => SAID_AS[relative].test(without(text))); // prettier-ignore
  const clauseOf = (sentence: string) => diseaseClause(sentence, entry.description) ?? clausesOf(sentence).find((clause) => saidAt(clause, head) >= 0) ?? sentence; // prettier-ignore
  const stated = naming.filter((at) => !isQuestion(sentences[at]!));
  const clauses = stated.map((at) => clauseOf(sentences[at]!));

  for (const at of naming) {
    const sentence = sentences[at]!;
    if (isQuestion(sentence)) {
      const answered = answeredNo(sentences, at, next);
      if (answered) return { withdrawn: answered };
      continue;
    }
    const clause = clauseOf(sentence);
    const plain = without(clause);
    if (entry.kind === 'PERSONAL') {
      // The patient's own: no one else in the clause.
      const own = relativesIn(clause).length === 0 && !SOMEONE_ELSE.test(plain);
      if (own && (RULED_OUT.test(clause) || denies(clause))) return { withdrawn: 'here' }; // prettier-ignore
      continue;
    }
    const relative = entry.relative;
    if (relative !== null) {
      const relativeAt = plain.search(SAID_AS[relative]);
      // In the disease's clause, denied from the relative or the disease on
      // («Diabetes no tiene mi mamá»), as AS-390 reads it.
      if (relativeAt >= 0 && (RULED_OUT.test(plain) || denies(plain.slice(Math.min(relativeAt, saidAt(plain, head)))))) return { withdrawn: 'here' }; // prettier-ignore
      // Or a short clause of its own that only denies it: «…, mi mamá no».
      if (clausesOf(sentence).some((each) => each !== clause && wordsOf(each).length <= 3 && SAID_AS[relative].test(without(each)) && denies(each))) return { withdrawn: 'here' }; // prettier-ignore
    }
    // The whole family denied: «Nadie en mi familia es diabético».
    if (relativesIn(clause).length === 0 && WHOLE_FAMILY.test(clause) && denies(clause)) return { withdrawn: 'here' }; // prettier-ignore
  }

  const disease: ChartDoubt = naming.some((at) => diseaseClause(sentences[at]!, entry.description) !== null) ? 'not-affirmed' : 'renamed'; // prettier-ignore
  if (entry.kind === 'PERSONAL') {
    // Said only of someone else — a relative or anyone — it is not the patient's.
    const others = clauses.length > 0 && clauses.every((clause) => relativesIn(clause).length > 0 || SOMEONE_ELSE.test(without(clause))); // prettier-ignore
    return others ? null : { doubt: disease, relative: null };
  }
  const strangers = clauses.length > 0 && clauses.every((clause) => NOT_FAMILY.test(without(clause)) && relativesIn(clause).length === 0); // prettier-ignore
  if (entry.relative === null) {
    const said = entry.said?.trim() || null;
    if (strangers || (said !== null && NOT_FAMILY.test(foldText(said)))) return null; // prettier-ignore
    return { doubt: 'relative-unknown', relative: said };
  }
  if (strangers) return null;
  const relative = entry.relative;
  const withIt = clauses.some((clause) => SAID_AS[relative].test(without(clause))); // prettier-ignore
  return { doubt: withIt ? disease : 'relative-not-said', relative };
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

/** The chart's column for a relative (`patient_history.relative`). */
const RELATIVE_LIMIT = 80;

/** AS-260, AS-262, AS-497. A reading of the chart, checked against its lines. */
export interface BackedChart {
  /** What the rule backs: proposed as it is. */
  kept: ChartProposal[];
  /** AS-497. Named in its line but not fully backed: in ámbar, each with its `doubt`. */
  doubtful: ChartProposal[];
  /** AS-497. Denied or ruled out in its line: seen, never recorded. */
  withdrawn: ChartProposal[];
  /** What is in none of them: a count, never the entries. */
  dropped: number;
}

/**
 * AS-260, AS-262. The proposals the answer backs: each with a line the
 * model was given; an allergy whose substance that line names; a family
 * entry whose relative is of the list and said in that line; and no «sin
 * alergias» beside an allergy of the same reading. Restored (names, dates),
 * each once.
 *
 * AS-497 (D-293). What that rule does not back but its line names is not
 * lost: it is proposed in ámbar with why, or seen as denied when its line
 * denies it. `dropped` counts only what has nothing to show: no line the
 * model was given, nothing named, a text past the chart's columns, a line
 * that does not name it, or someone else's that is no family history.
 */
export function backedChart(input: {
  answer: ChartAnswer;
  markers: ReadonlyMap<string, TranscriptLine>;
  restore: (text: string) => string;
}): BackedChart {
  const kept: ChartProposal[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  const into = (to: ChartProposal[]) => (proposal: ChartProposal) => {
    // One allergy per substance, whatever reaction each mention gave it.
    const said =
      proposal.kind === 'chart-allergy' ? proposal.substance : proposal.text;
    const key = `${proposal.kind}\u0000${foldText(said)}`;
    if (seen.has(key)) return;
    seen.add(key);
    to.push(proposal);
  };
  const keep = into(kept);
  const restored = (text: string | null) =>
    text === null ? null : plain(input.restore(text)) || null;
  // AS-497. Added after every sure one, so the sure one of a twice-said entry wins.
  const doubtfulRead: ChartProposal[] = [];
  const withdrawnRead: ChartProposal[] = [];
  const reach = (line: TranscriptLine, next: TranscriptLine | null, where: 'here' | 'next') => ({ fromMs: line.startMs, toMs: where === 'next' && next ? next.endMs : line.endMs }); // prettier-ignore

  const allergies: ChartProposal[] = [];
  let allergiesInDoubt = 0;
  for (const each of input.answer.allergies) {
    const line = lineOf(each.source, input.markers);
    const substance = restored(each.substance);
    const reaction = restored(each.reaction);
    // Still dropped (AS-497): no line, no substance, or past the chart's
    // columns — nothing to show, and nothing the chart could take.
    if (
      !line ||
      substance === null ||
      substance.length > SUBSTANCE_LIMIT ||
      (reaction?.length ?? 0) > REACTION_LIMIT
    ) {
      dropped += 1;
      continue;
    }
    const proposal = {
      kind: 'chart-allergy' as const,
      text: chartRecordText({ kind: 'allergy', substance, reaction }),
      substance,
      reaction,
      fromMs: line.startMs,
      toMs: line.endMs,
    };
    if (
      // Stated, not asked and not denied: «¿Es alérgica a la penicilina?» —
      // «No» names the penicillin too (clinical review I2).
      // Revisión clínica G-A: denied in its own clause («No tengo alergias, solo a la penicilina»).
      statements(line.text).some(
        (sentence) =>
        sentence
          .split(ALLERGY_CLAUSES)
          .some((clause) => says(clause, headWord(substance)) && !DENIED_ALLERGY.test(clause)), // prettier-ignore
      )
    ) {
      allergies.push(proposal);
      continue;
    }
    const next = lineAt(each.source, 1, input.markers);
    const read = allergyReading(line, next, headWord(substance));
    // Still dropped (AS-497): the line does not name it, not even nearly.
    if (read === null) dropped += 1;
    else if ('withdrawn' in read)
      withdrawnRead.push({ ...proposal, ...reach(line, next, read.withdrawn), withdrawn: true }); // prettier-ignore
    else {
      allergiesInDoubt += 1;
      doubtfulRead.push({ ...proposal, doubt: read.doubt });
    }
  }

  const none = input.answer.noKnownAllergies;
  let noneInDoubt: ChartProposal | null = null;
  if (none) {
    const line = lineOf(none.source, input.markers);
    const question = line ? lineAt(none.source, -1, input.markers) : null;
    const backing = line ? noAllergyBacking(line, question, [lineAt(none.source, 1, input.markers), lineAt(none.source, 2, input.markers)]) : null; // prettier-ignore
    // Revisión clínica: never sure beside an allergy in ámbar of the same reading.
    if (
      line &&
      backing !== null &&
      allergies.length === 0 &&
      allergiesInDoubt === 0
    ) {
      // AS-389. A bare answer is read with its question: the quote shows both.
      keep({ kind: 'chart-no-allergy', text: NO_KNOWN_ALLERGIES, fromMs: backing === 'answer-before' ? question!.startMs : line.startMs, toMs: line.endMs }); // prettier-ignore
    } else if (!line || allergies.length > 0 || allergiesInDoubt > 0) {
      // Still dropped (AS-497): no line to show; or an allergy said in this
      // reading, sure or in ámbar — «sin alergias» is never beside it.
      dropped += 1;
    } else {
      // AS-497. Not backed: seen in ámbar, never recorded from here (the
      // physician asks and records it in the chart): believing it wrongly
      // lets the receta give what causes the allergy. A bare answer shows
      // the line before it, where its question is.
      const bare = question !== null && !sentencesIn(line.text).some(isQuestion); // prettier-ignore
      noneInDoubt = { kind: 'chart-no-allergy', text: NO_KNOWN_ALLERGIES, fromMs: bare ? question.startMs : line.startMs, toMs: line.endMs, doubt: 'unbacked', registrable: false }; // prettier-ignore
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
    // Still dropped (AS-497): no line, nothing said, or past the chart's column.
    if (
      line === null ||
      description === null ||
      description.length > DESCRIPTION_LIMIT
    ) {
      // prettier-ignore
      dropped += 1;
      continue;
    }
    // The disease said, not denied, in a sentence that is no question; and a
    // family one with its relative in that same sentence (clinical review I2).
    const backed =
      (each.kind === 'PERSONAL' || relative !== null) &&
      statements(line.text).some((sentence) =>
        saysWhose(sentence, description, relative),
      );
    const entry = (who: string | null) => ({
      kind: 'chart-history' as const,
      text: chartRecordText({ kind: 'history', description, relative: who }),
      history: each.kind,
      description,
      relative: who,
      fromMs: line.startMs,
      toMs: line.endMs,
    });
    if (backed) {
      keep(entry(relative));
      continue;
    }
    const said = each.kind === 'FAMILY' ? restored(each.relative) : null;
    const next = lineAt(each.source, 1, input.markers);
    const read = historyReading(line, next, { kind: each.kind, description, relative, said: said !== null && said.length <= RELATIVE_LIMIT ? said : null }); // prettier-ignore
    if (read === null) dropped += 1;
    else if ('withdrawn' in read)
      withdrawnRead.push({ ...entry(relative ?? said), ...reach(line, next, read.withdrawn), withdrawn: true }); // prettier-ignore
    else doubtfulRead.push({ ...entry(read.relative), doubt: read.doubt });
  }

  const doubtful: ChartProposal[] = [];
  const withdrawn: ChartProposal[] = [];
  // «Sin alergias» first, as among the sure ones; an entry in ámbar wins over the same one denied.
  [...(noneInDoubt ? [noneInDoubt] : []), ...doubtfulRead].forEach(into(doubtful)); // prettier-ignore
  withdrawnRead.forEach(into(withdrawn));
  return { kept, doubtful, withdrawn, dropped };
}

/**
 * AS-664 (D-425 B). With a stretch the pass did not hear, a denial is never
 * sure, however the rule backs it: «sin alergias» goes to ámbar (`unheard`,
 * recorded only with the physician's confirmation) and what is denied keeps
 * being denied but says why it may not be. A doubt already there stays;
 * what is affirmed is not touched. Without stretches, the reading as it was.
 * Rule, not instruction: the harness applies this same function (AS-277).
 */
export function withUnheardDoubt(
  backed: BackedChart,
  unheard: readonly UnheardStretch[],
): BackedChart {
  if (unheard.length === 0) return backed;
  const sureNone = backed.kept.filter((each) => each.kind === 'chart-no-allergy'); // prettier-ignore
  return {
    ...backed,
    kept: backed.kept.filter((each) => each.kind !== 'chart-no-allergy'),
    doubtful: [...sureNone.map((each) => ({ ...each, doubt: 'unheard' as const })), ...backed.doubtful], // prettier-ignore
    withdrawn: backed.withdrawn.map((each) => ({ ...each, doubt: each.doubt ?? 'unheard' })), // prettier-ignore
  };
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
  /** AS-510. What was accepted in this attention, as it was proposed. */
  accepted?: readonly ChartProposal[];
}

/** AS-263. A proposal of the chart on screen. */
/** AS-497. A proposal less how sure it was stored, which the view says on every one. */
type Unrated<P> = P extends unknown
  ? Omit<P, 'doubt' | 'withdrawn' | 'registrable'>
  : never;

export type ChartProposalView = Unrated<ChartProposal> & {
  id: string;
  /** AS-263 (P2). Its line, read again from the transcript. */
  quote: string;
  /** AS-264. Why it cannot be recorded as it is. */
  conflict: 'active-allergy' | null;
  /** AS-292. The chart's own words for it, when the chart has it said otherwise. */
  alreadyAs: string | null;
  /** AS-497. In ámbar, and why; null when the rule backs it. */
  doubt: ChartDoubt | null;
  /** AS-497. Denied or ruled out in its line: seen, never recorded. */
  withdrawn: boolean;
  /** AS-497. Whether accepting may link it: never a denied one, nor «sin alergias» not backed. */
  registrable: boolean;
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
 * AS-510 (AS-263). What a reading need not propose: what the chart has in
 * the same words —the standing «sin alergias», the same allergy, the same
 * entry of the same relative—, or a «sin alergias» or a history entry
 * accepted in this attention as it was proposed, however it was then
 * recorded. Only the same words: «Hepatitis C» is not the chart's
 * «Hepatitis B» (revisión G1), and the same disease in other words is shown
 * with «Ya consta como» (AS-292). An allergy is weighed against the chart
 * alone: one recorded otherwise is not the one said (revisión clínica M1).
 */
export function heldAlready(proposal: ChartProposal, chart: ChartNow): boolean {
  const accepted = (chart.accepted ?? []).filter((each) => each.kind === proposal.kind); // prettier-ignore
  switch (proposal.kind) {
    case 'chart-no-allergy':
      return chart.absence || accepted.length > 0;
    case 'chart-allergy':
      return chart.allergies.some((substance) => sameText(substance, proposal.substance)); // prettier-ignore
    case 'chart-history': {
      const entries: ChartHistoryEntry[] = [...chart.history, ...accepted.map((each) => { const said = each as typeof proposal; return { kind: said.history, description: said.description, relative: said.relative }; })]; // prettier-ignore
      return entries.some((entry) => entry.kind === proposal.history && sameText(entry.description, proposal.description) && sameText(entry.relative ?? '', proposal.relative ?? '')); // prettier-ignore
    }
  }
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
    if (heldAlready(proposal, chart)) return [];
    const conflict: ChartProposalView['conflict'] =
      proposal.kind === 'chart-no-allergy' && chart.allergies.length > 0 ? 'active-allergy' : null; // prettier-ignore
    const said = spokenIn(proposal, transcript);
    if (said === '') return [];
    const alreadyAs = proposal.kind === 'chart-history' ? chart.history.find((entry) => sameDisease(entry, proposal)) : undefined; // prettier-ignore
    // AS-497. Readings before it carry none of these: sure, and registrable.
    const doubt = CHART_DOUBTS.find((known) => known === proposal.doubt) ?? null; // prettier-ignore
    const withdrawn = proposal.withdrawn === true;
    const registrable = !withdrawn && !(proposal.kind === 'chart-no-allergy' && proposal.registrable === false); // prettier-ignore
    return [{ ...proposal, id: each.id, quote: sentenceOf(proposal, said), conflict, alreadyAs: alreadyAs ? chartRecordText({ kind: 'history', description: alreadyAs.description, relative: alreadyAs.relative }) : null, doubt, withdrawn, registrable }]; // prettier-ignore
  });
  // P5 (clinical review G1). An allergy said and not yet decided, of this
  // reading or an earlier one, and «sin alergias» is never offered beside it;
  // AS-497: one in ámbar counts, a denied one does not.
  return views.some((view) => view.kind === 'chart-allergy' && !view.withdrawn)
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
  // AS-497. An allergy the latest reading only saw denied does not hide an
  // earlier one still undecided; an earlier denied one is not carried.
  const said = (each: S) => each.proposal.withdrawn !== true;
  const substances = new Set(
    current.flatMap(
      (each) =>
      typeof each.proposal.substance === 'string' && said(each) ? [foldText(each.proposal.substance)] : [], // prettier-ignore
    ),
  );
  const earlier = stored.filter(
    (each) =>
      each.aiRunId !== latest.aiRunId &&
      each.kind === 'chart-allergy' &&
      each.status === 'PROPOSED' &&
      said(each) &&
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
  if (proposal.kind === 'chart-allergy') {
    const head = headWord(proposal.substance);
    return says(folded, head) || (proposal.doubt === 'renamed' && saysNearly(folded, head)); // prettier-ignore
  }
  const relative = RELATIVES.find((known) => known === proposal.relative);
  if (relative !== undefined) return SAID_AS[relative].test(folded);
  // AS-497. A relative out of the list, in ámbar: its own word says it.
  if (proposal.relative !== null) return says(folded, headWord(proposal.relative)); // prettier-ignore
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
  // AS-497. A denied one shows the «No.» that answers its question.
  const reply = proposal.withdrawn === true && at >= 0 && isQuestion(sentences[at]!) && sentences[at + 1] !== undefined ? ` ${sentences[at + 1]}` : ''; // prettier-ignore
  const sentence = at < 0 ? undefined : `${sentences[at]}${reply}`;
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

/**
 * AS-623. Which listening a reading of the chart heard: the consultation's,
 * or —marked `scope: 'PREPARATION'` in the stored proposal— the
 * preparation's. Absent in every proposal before it: the consultation.
 */
export type ChartScope = 'CONSULTATION' | 'PREPARATION';

export const scopeOf = (stored: {
  proposal: Readonly<Record<string, unknown>>;
}): ChartScope =>
  stored.proposal.scope === 'PREPARATION' ? 'PREPARATION' : 'CONSULTATION';

/**
 * AS-623. The current reading of EACH listening: a reading of the
 * preparation replaces the preparation's, never the consultation's, and the
 * other way round.
 */
export function currentChartReadings<
  S extends StoredChartProposal & {
    aiRunId: string;
    proposedAt: Date;
    kind: string;
  },
>(stored: readonly S[]): S[] {
  return [
    ...currentChartReading(stored.filter((each) => scopeOf(each) === 'CONSULTATION')), // prettier-ignore
    ...currentChartReading(stored.filter((each) => scopeOf(each) === 'PREPARATION')), // prettier-ignore
  ];
}

/**
 * AS-624, AS-650. Who said the line a proposal comes from, as the listening
 * heard it: the line its stretch overlaps the most.
 */
export function speakerAt<Speaker>(
  stretch: Stretch,
  transcript: readonly (Pick<TranscriptLine, 'startMs' | 'endMs'> & { speaker?: Speaker | null })[], // prettier-ignore
): Speaker | null {
  return citedLine(stretch, transcript)?.speaker ?? null;
}

/** AS-626. Two proposals that would become the same record. */
function sameRecord(
  left: ChartProposalView,
  right: ChartProposalView,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === 'chart-no-allergy') return true;
  if (left.kind === 'chart-allergy' && right.kind === 'chart-allergy') {
    // A denial against an affirmation, or another reaction, is not the same:
    // both are shown, so the physician sees what each listening heard.
    return (
      sameText(left.substance, right.substance) &&
      sameText(left.reaction ?? '', right.reaction ?? '') &&
      (left.withdrawn === true) === (right.withdrawn === true)
    );
  }
  return (
    left.kind === 'chart-history' &&
    right.kind === 'chart-history' &&
    left.history === right.history &&
    sameText(left.description, right.description) &&
    sameText(left.relative ?? '', right.relative ?? '')
  );
}

/**
 * AS-626. What Antecedentes shows: the consultation's, then the
 * preparation's still undecided that the consultation does not also propose
 * (the consultation's is the one seen). P5 holds across both: an allergy
 * said hides «sin alergias», whichever listening heard either.
 */
export function withPreparation<V extends ChartProposalView>(
  consultation: readonly V[],
  preparation: readonly V[],
): V[] {
  // AS-676 (D-427 B): what both propose keeps the stronger doubt of the two,
  // so a stretch the preparation did not hear is not lost by joining.
  const shown = consultation.map((view) => {
    const twin = preparation.find((each) => sameRecord(view, each));
    return twin ? withStrongerDoubt(view, twin) : view;
  });
  const all = [
    ...shown,
    ...preparation.filter(
      (each) => !consultation.some((seen) => sameRecord(seen, each)),
    ),
  ];
  return all.some((view) => view.kind === 'chart-allergy' && !view.withdrawn)
    ? all.filter((view) => view.kind !== 'chart-no-allergy')
    : all;
}

/**
 * AS-676. The doubt a proposal of the consultation shows once joined with the
 * preparation's undecided ones: what the screen shows is what accepting asks.
 */
export function joinedDoubt(
  view: ChartProposalView,
  preparation: readonly ChartProposalView[],
): ChartDoubt | null {
  const twin = preparation.find((each) => sameRecord(view, each));
  return (twin ? withStrongerDoubt(view, twin) : view).doubt ?? null;
}

/** AS-676. `unheard` over another doubt over none; between two others, the first. */
function withStrongerDoubt<V extends ChartProposalView>(view: V, other: V): V {
  const doubt =
    view.doubt === 'unheard' || other.doubt === 'unheard'
      ? 'unheard'
      : (view.doubt ?? other.doubt ?? null);
  return doubt === (view.doubt ?? null) ? view : { ...view, doubt };
}

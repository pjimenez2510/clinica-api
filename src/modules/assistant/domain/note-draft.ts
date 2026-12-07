import type { Speaker, SpeakerSource } from './listening';
import { type ChartFact, chartNotSaid } from './chart-context';
import { neutralisedData } from '../../../shared/language-model/data-blocks';
import { datesNotSaid } from '../../../shared/language-model/date-restore';
import { unsaidKinds } from './figures-said';
import type {
  SuggestionSource,
  SuggestionStatus,
  SuggestionView,
} from './suggestion';
import type { UnheardStretch } from '../../../shared/listening/transcript';
// The contract of the listening (A11, third cut): re-exported where it was.
export type { UnheardStretch } from '../../../shared/listening/transcript';

/**
 * AS-087 to AS-090, AS-095. The draft of the consultation note, without any
 * model: how the transcript is put to it, what backs each phrase it writes,
 * what nobody said and which sections are on screen. Adapted from SigmAI `note-writer.adapter.ts`
 * (`sourceRefOf`, `withoutLabel`, `closed`) and `drafting.service.ts`.
 */

/** The states of `note_draft.status`. */
export type NoteDraftStatus = 'QUEUED' | 'RUNNING' | 'DONE' | 'FAILED';

export interface TranscriptLine {
  startMs: number;
  endMs: number;
  text: string;
  /** AS-596. A turn of the definitive transcript (no look-back of AS-247). */
  definitive?: true;
  /** AS-596. The start of the turn it is of: its sentences share it. */
  turnStartMs?: number;
  /** AS-596. Who said it, by the voice of its turn (AS-315 on a live line). */
  speaker?: Speaker | null;
  speakerSource?: SpeakerSource | null;
  /** AS-596 (D-339 §1). Words whose voice was not clear: nobody's dictation. */
  unsure?: true;
}

/** One phrase of a proposed section and the line that backs it, if any. */
export interface DraftPhrase {
  text: string;
  /** The stretch of the line that backs it; null when nothing does. */
  fromMs: number | null;
  toMs: number | null;
  /** AS-089. «Nadie lo dijo»: shown marked, never hidden. */
  unsaid: boolean;
  /** AS-480. Heard in the preparation's listening (Signos), not in the consultation. */
  heardIn?: 'preparation';
  /** AS-499. Why a phrase is amber; null when somebody said it. */
  doubt: DraftDoubt | null;
}

/**
 * AS-499 (D-293). Why a phrase is proposed in amber: no line backs it, the
 * impression is not said as written (AS-462, AS-483), only the chart says it
 * (AS-472), a date nobody said, or heard in Signos outside the reason (AS-480).
 * AS-568: a figure, a side or a period its line does not say (AS-561).
 * AS-569: a side its line says that the phrase leaves out.
 */
export const DRAFT_DOUBTS = ['not-said', 'impression', 'chart-only', 'date', 'signos', 'figure', 'side', 'period', 'side-left-out'] as const; // prettier-ignore
export type DraftDoubt = (typeof DRAFT_DOUBTS)[number];

/** AS-480. Figures, also in words: a vital sign is never a reason. Folded. */
const FIGURE_WORDS =
  /\d|\b(?:uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|veinte|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|doscientos|trescientos|grados?|sobre|kilos?|centimetros?|metros?|por ciento)\b/;
/** AS-480. Words of a reason that say nothing by themselves. */
const REASON_FILLER = new Set(['control', 'consulta', 'paciente', 'acude', 'refiere', 'viene', 'chequeo', 'revision', 'seguimiento']); // prettier-ignore

/**
 * AS-480 (revisiones G3, M2). A reason heard in Signos: no figure, and every
 * word of five letters or more —but the generic ones— said in its own line,
 * by its first five letters. «Control de hipotiroidismo» cited to «vengo al
 * control» is the chart's, not heard.
 */
function reasonHeard(text: string, line: string): boolean {
  const reason = folded(text);
  if (FIGURE_WORDS.test(reason)) return false;
  const said = folded(line)
    .split(/[^\p{L}]+/u)
    .filter(Boolean);
  const heard = (word: string) => {
    const stem = word.slice(0, Math.min(5, word.length));
    return said.some((each) => each.startsWith(stem) || (SAID_AS[word] ?? []).some((other) => each.startsWith(other))); // prettier-ignore
  };
  // Ronda 2 (m1): every word that says something —short ones and acronyms
  // too: «HTA», «tos»—; with only generic ones («Control.»), one of them.
  const words = reason.split(/[^\p{L}]+/u).filter((word) => word.length >= 3 && !REASON_STOPWORDS.has(word)); // prettier-ignore
  const content = words.filter((word) => !REASON_FILLER.has(word));
  return content.length > 0 ? content.every(heard) : words.some(heard);
}

/** Ronda 2. Function words of a reason. */
const REASON_STOPWORDS = new Set(['del', 'las', 'los', 'por', 'con', 'una', 'uno', 'para', 'desde', 'que']); // prettier-ignore
/** Ronda 2. How a patient says the word of the reason: «me duele» is «dolor». */
const SAID_AS: Readonly<Record<string, readonly string[]>> = { dolor: ['duel', 'dolid'] }; // prettier-ignore

/**
 * AS-480 (ronda final, G4). A line of Signos the reason may come from: the
 * patient's own —not a question of the nurse («¿Tiene dolor de cabeza?»),
 * not a denial («Fiebre no tengo»), not someone else's («Mi hermana viene a
 * control de embarazo»), and, labelled, the patient's.
 */
function reasonInLine(text: string, line: TranscriptLine): boolean {
  // AS-315. The listening store labels a line PROFESSIONAL or PATIENT.
  const speaker = (line as { speaker?: unknown }).speaker;
  if (speaker != null && speaker !== 'PATIENT') return false;
  // The recogniser joins 20 s in a line: the sentence that says it is judged.
  return line.text
    .split(/(?<=[.!?])\s+|(?=¿)/)
    .some((sentence) => reasonHeard(text, sentence) && patientSays(sentence));
}

function patientSays(sentence: string): boolean {
  const said = folded(sentence);
  if (/[¿?]/.test(sentence)) return false;
  if (/\b(?:no|ni|nunca|tampoco|nada)\b/.test(said)) return false;
  return !/\bmi (?:hermana|hermano|mama|madre|papa|padre|hij[oa]|espos[oa]|abuel[oa]|ti[oa]|nin[oa]|bebe)\b|\bacompan/.test(said); // prettier-ignore
}

/** AS-480. The one section a phrase heard in Signos may write. */
export const REASON_SECTION = 'motivoConsulta';

/** A section of the draft, as it is kept in `ai_suggestion.proposal`. */
export interface DraftSection {
  section: string;
  title: string;
  /**
   * What «Aceptar» writes into the note: the phrases somebody said, one after
   * another. A «Nadie lo dijo» is shown, never copied (clinical review of
   * 12-10-2026: once in the box it lost its mark before the signature).
   */
  text: string;
  phrases: DraftPhrase[];
  sources: SuggestionSource[];
}

/** What the model answers for one section (`note-draft.prompts.ts`). */
export interface AnsweredSection {
  section: string;
  segments: { text: string; source: string | null }[];
}

/** AS-661. «0:41», «12:05»: minutes and seconds of the conversation. */
export function stretchClock(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * AS-666, AS-667. The stretches not heard as a version: a reading kept for
 * the same transcript is not reused once the pass marks another stretch.
 */
export function unheardVersion(unheard: readonly UnheardStretch[]): string {
  return unheard.map((each) => `${each.startMs}-${each.endMs}`).join(',');
}

/** AS-661. The line, with no marker, that says a stretch was not heard. */
export function unheardLine(stretch: UnheardStretch): string {
  return `[no se oyó: ${stretchClock(stretch.startMs)} a ${stretchClock(stretch.endMs)}]`; // prettier-ignore
}

/**
 * AS-596. Whether a draft up to `upToMs` reads the line. A definitive turn
 * grows as its words are confirmed: one begun within the stretch goes whole,
 * or the end of a consultation whose last turn grew after the draft was
 * asked would be left out.
 */
export function draftReads(line: TranscriptLine, upToMs: number): boolean {
  return line.definitive ? line.startMs < upToMs : line.endMs <= upToMs;
}

/**
 * AS-661. The stretches not heard that belong to a draft up to `upToMs`:
 * every one before the first line it leaves out —the last one too, though
 * nothing was said after it—, none after.
 */
export function unheardWithin(
  lines: readonly TranscriptLine[],
  unheard: readonly UnheardStretch[],
  upToMs: number,
): UnheardStretch[] {
  const after = lines.find((line) => !draftReads(line, upToMs))?.startMs ?? Infinity; // prettier-ignore
  return unheard.filter((stretch) => stretch.startMs < after);
}

/**
 * AS-095, AS-661. Lines behind their markers, each stretch not heard in its
 * place: before the first line that starts at or after it, or last. The
 * stretch has no marker, so nothing can cite it.
 */
/** The lines as the model reads them, and whether a stretch the pass did not hear is among them (AS-661). */
export interface MarkedText {
  text: string;
  markers: ReadonlyMap<string, TranscriptLine>;
  marksUnheard: boolean;
}

function markedLines(
  lines: readonly TranscriptLine[],
  unheard: readonly UnheardStretch[],
  prefix: 'L' | 'P',
): { body: string[]; markers: Map<string, TranscriptLine> } {
  const markers = new Map<string, TranscriptLine>();
  const holes = [...unheard].sort((a, b) => a.startMs - b.startMs);
  const body: string[] = [];
  let next = 0;
  lines.forEach((line, index) => {
    while (next < holes.length && holes[next]!.startMs <= line.startMs) {
      body.push(unheardLine(holes[next++]!));
    }
    const marker = `${prefix}${index + 1}`;
    markers.set(marker, line);
    body.push(`[${marker}] ${neutralisedData(line.text.replace(/[\r\n]+/g, ' '))}`); // prettier-ignore
  });
  while (next < holes.length) body.push(unheardLine(holes[next++]!));
  return { body, markers };
}

/**
 * AS-095. The transcript as the model reads it: each line behind a marker it
 * copies (`[L3]`), the whole between the marks of the data. Markers are line
 * numbers and not milliseconds: a seven-digit number in brackets could read
 * as a telephone to the pseudonymizer. A transcript that says the marks
 * itself has them broken, so the data cannot close its own delimiter.
 * AS-661: what the pass did not hear goes in its place, with no marker.
 */
export function conversationOf(
  lines: readonly TranscriptLine[],
  unheard: readonly UnheardStretch[] = [],
): MarkedText {
  const { body, markers } = markedLines(lines, unheard, 'L');
  return {
    text: ['<conversacion>', ...body, '</conversacion>'].join('\n'),
    markers,
    marksUnheard: unheard.length > 0,
  };
}

/**
 * AS-480. What was heard in the preparation (Signos), as the model reads it:
 * each line behind its `P` marker, between its own marks, after the
 * conversation. Its lines are on the preparation's clock, never the
 * consultation's. AS-661: its stretches not heard, in their place.
 */
export function preparationOf(
  lines: readonly TranscriptLine[],
  unheard: readonly UnheardStretch[] = [],
): MarkedText {
  if (lines.length === 0) return { text: '', markers: new Map(), marksUnheard: false }; // prettier-ignore
  const { body, markers } = markedLines(lines, unheard, 'P');
  return {
    text: ['<preparacion>', ...body, '</preparacion>'].join('\n'),
    markers,
    marksUnheard: unheard.length > 0,
  };
}

/** AS-297. «Impresión diagnóstica: cistitis aguda.»: what follows the label. */
const IMPRESSION = /^impresi[oó]n\s+diagn[oó]stica\s*:\s*([^.]+)/iu;

const folded = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * AS-297 (revisión M2), AS-462. An impression is believed only when every word
 * of it that names something —five letters or more— is a WHOLE word of the
 * line it cites («inestable» is not «estable»), or of the next one when the
 * recogniser cut the sentence there (`cutLines`), never further; and nothing
 * in its stretch denies or doubts it (`doubted`). Else it is «Nadie lo
 * dijo». Who said it, the transcript does not tell (D-249 §2).
 */
function impressionNotSaid(text: string, said: string): boolean {
  const impression = IMPRESSION.exec(text.trim())?.[1];
  if (!impression) return false;
  const tokens: string[] = folded(said).match(/\p{L}+|[.;:!?]/gu) ?? [];
  const wanted = folded(impression)
    .split(/[^\p{L}]+/u)
    .filter((word) => word.length >= 5);
  if (wanted.length === 0) return false;
  if (wanted.some((word) => !tokens.includes(word))) return true;
  const first = Math.min(...wanted.map((word) => tokens.indexOf(word)));
  return doubted(tokens, first);
}

/**
 * AS-462 (cuarta revisión). A CONSERVATIVE rule, on purpose: it fails towards
 * amber —the physician confirms— and never towards believing. The stretch of
 * the impression runs from the last restart of the summary before its first
 * word («le resumo», «en resumen», «entonces», «impresión», «diagnóstico», a
 * «.» or a «;») to the end of the sentence; any sign of denial or doubt in
 * it («no», «ni», «sin», «descart…», «nada», «tampoco», «nunca», «parece»,
 * «creo», «impresiona», «probable», «posible», «sospech…», «quizá», «tal
 * vez») doubts it. Only the «no espere», «no deje», «no olvide» of a warning
 * sign do not.
 */
const RESTARTS = new Set(['.', ';', 'resumo', 'resumen', 'entonces', 'impresion', 'diagnostico']); // prettier-ignore
const SENTENCE_END = new Set(['.', ';', '!', '?']);
const DOUBTS = new Set(['no', 'ni', 'sin', 'nada', 'tampoco', 'nunca', 'parece', 'creo', 'impresiona', 'probable', 'posible', 'quiza', 'quizas']); // prettier-ignore
const WARNING_VERBS = new Set(['espere', 'deje', 'olvide']);

/** AS-483. «no controlada», «no compensada»: the state the impression names, not a doubt. */
const NOT_A_DOUBT_AFTER_NO = /^(?:controlad|compensad)/;

function doubted(tokens: readonly string[], first: number): boolean {
  let from = first;
  while (from > 0 && !RESTARTS.has(tokens[from - 1]!)) from -= 1;
  let to = first;
  // AS-483 (revisiones): a colon does NOT end it — «Neumonía: hay que
  // descartarla» stays amber.
  while (to < tokens.length && !SENTENCE_END.has(tokens[to]!)) to += 1;
  const stretch = tokens.slice(from, to);
  return stretch.some(
    (word, at) =>
      (DOUBTS.has(word) && !(word === 'no' && WARNING_VERBS.has(stretch[at + 1] ?? '')) && !(word === 'no' && NOT_A_DOUBT_AFTER_NO.test(stretch[at + 1] ?? ''))) || // prettier-ignore
      word.startsWith('descart') ||
      word.startsWith('sospech') ||
      (word === 'tal' && stretch[at + 1] === 'vez'),
  );
}

/**
 * AS-462 (revisión clínica), AS-472. The cited line, and the next one only when the
 * recogniser cut a sentence in two: the cited line ends without closing it
 * and the next begins in lower case («…le resumo entonces hipotiroidismo» /
 * «estable»). A closed line and a new one are two things said.
 */
export function cutLines(
  line: TranscriptLine,
  markers: ReadonlyMap<string, TranscriptLine>,
): string {
  const lines = [...markers.values()];
  const next = lines[lines.indexOf(line) + 1]?.text.trim() ?? '';
  const cut = !/[.!?…]$/.test(line.text.trim()) && /^\p{Ll}/u.test(next);
  return cut ? `${line.text} ${next}` : line.text;
}

/**
 * AS-088, AS-089, AS-091. The sections of the answer as the physician will
 * see them: in the template's order, a section named twice merged, every
 * phrase restored (names, dates), closed, without the label the model copied,
 * and backed only by a line it was given — or marked «Nadie lo dijo».
 */
export function readDraft(input: {
  sections: readonly AnsweredSection[];
  markers: ReadonlyMap<string, TranscriptLine>;
  /** AS-470. The data of the chart that were sent, by their marker; none if none. */
  chart?: ReadonlyMap<string, ChartFact>;
  /** AS-480. The lines heard in Signos that were sent, by their `P` marker. */
  preparation?: ReadonlyMap<string, TranscriptLine>;
  template: readonly { key: string; title: string }[];
  /** Names and dates back, as the pseudonymizer took them out. */
  restore: (text: string) => string;
  /** What was said, to check the dates of each phrase against. */
  said: string;
}): DraftSection[] {
  const chart = input.chart ?? new Map<string, ChartFact>();
  const facts = [...chart.values()];
  return input.template.flatMap(({ key, title }) => {
    const phrases = input.sections
      .filter((answered) => answered.section === key)
      .flatMap((answered) => answered.segments)
      .map((segment): DraftPhrase | null => {
        const text = closed(withoutLabel(input.restore(segment.text), title));
        if (text === '') return null;
        const amber = (doubt: DraftDoubt): DraftPhrase => ({ text, fromMs: null, toMs: null, unsaid: true, doubt }); // prettier-ignore
        // AS-472, AS-499. The note never cites the chart: proposed in amber.
        if (chartOf(segment.source, chart)) return amber('chart-only');
        // AS-480, AS-499. Signos backs the reason of the visit and nothing
        // else; anything else of it, and a figure, is amber, never said.
        const heard = lineOf(segment.source, input.preparation ?? new Map());
        if (heard || /^\[?P\d+\]?$/i.test(segment.source?.trim() ?? '')) {
          if (!heard) return amber('not-said');
          if (key !== REASON_SECTION) return amber('signos');
          // A figure is Signos' own reason for amber, whatever the chart has.
          if (FIGURE_WORDS.test(folded(text))) return amber('signos');
          if (chartNotSaid(text, heard.text, facts)) return amber('chart-only');
          if (!reasonInLine(text, heard)) return amber('signos');
          return {
            text,
            fromMs: null,
            toMs: null,
            unsaid: false,
            heardIn: 'preparation',
            doubt: null,
          };
        }
        const line = lineOf(segment.source, input.markers);
        if (!line) return amber('not-said');
        // AS-561. The cited line, and the next one only when the recogniser
        // cut the sentence there, back the phrase as written.
        const cut = cutLines(line, input.markers);
        // AS-561. A figure or a side its line does not say is nobody's, and
        // AS-569 a side it says that the phrase leaves out is amber too;
        // AS-568, said as what it is when it is one thing alone: with a date
        // or another thing unsaid it is «Nadie lo dijo» (revisión clínica
        // I-1, I-2; D-328).
        // AS-614 (revisión). And the line heard after it, which may take a
        // copied denied clause back.
        const heardLines = [...input.markers.values()];
        const after = heardLines[heardLines.indexOf(line) + (cut === line.text ? 1 : 2)]?.text ?? ''; // prettier-ignore
        const unsaid = unsaidKinds(text, cut, after);
        if (datesNotSaid(text, input.said, ownLines(line, input.markers)).length > 0) return amber(unsaid.length > 0 ? 'not-said' : 'date'); // prettier-ignore
        if (impressionNotSaid(text, cut)) return amber('impression');
        // AS-472. What only the chart says is «Nadie lo dijo», whole.
        if (chartNotSaid(text, cut, facts)) return amber('chart-only');
        if (unsaid.length === 1) return amber(unsaid[0]!);
        if (unsaid.length > 1) return amber('not-said');
        return { text, fromMs: line.startMs, toMs: line.endMs, unsaid: false, doubt: null }; // prettier-ignore
      })
      .filter((phrase): phrase is DraftPhrase => phrase !== null);
    if (phrases.length === 0) return [];
    return [
      {
        section: key,
        title,
        text: phrases
          .filter((phrase) => !phrase.unsaid)
          .map((phrase) => phrase.text)
          .join(' '),
        phrases,
        sources: sourcesOf(phrases),
      },
    ];
  });
}

/** AS-470. A marker of the chart that was sent, or null: `F1`, `[F1]`. */
function chartOf(
  source: string | null,
  chart: ReadonlyMap<string, ChartFact>,
): ChartFact | null {
  if (source === null) return null;
  const marker = source
    .trim()
    .replace(/^\[|\]$/g, '')
    .toUpperCase();
  return chart.get(marker) ?? null;
}

/** SC-091. A section none of whose phrases anybody said. */
export function inventedSection(section: DraftSection): boolean {
  return section.phrases.every((phrase) => phrase.unsaid);
}

/** A section of a draft as it was kept, with what the physician did with it. */
export interface StoredDraftSection {
  id: string;
  draftId: string;
  /** The run of the attempt that wrote it (AS-147). */
  aiRunId: string;
  section: string;
  text: string;
  status: SuggestionStatus;
  proposedAt: Date;
}

/** AS-090, AS-144. A kept proposal of a section, read back from `ai_suggestion`. */
export function asStoredSection(view: SuggestionView): StoredDraftSection {
  const proposal = view.proposal as Partial<Record<'draftId' | 'section' | 'text', string>>; // prettier-ignore
  return {
    id: view.id,
    draftId: String(proposal.draftId ?? ''),
    aiRunId: view.aiRunId,
    section: String(proposal.section ?? ''),
    text: String(proposal.text ?? ''),
    status: view.status,
    proposedAt: view.proposedAt,
  };
}

/** A section on screen, and what was accepted for it before, if anything. */
export interface ShownSection<S> {
  section: S;
  /** The text of the latest proposal of this section accepted earlier: «Actualizar» swaps it. */
  acceptedBefore: string | null;
}

/**
 * AS-090. What the screen shows, section by section, among the sections the
 * run that finished each draft wrote — an attempt cancelled after keeping its
 * sections, the draft asked again, shows none of them (AS-147). The newest
 * proposal of each section — so a later draft that leaves a section out does
 * not hide the one still waiting —, none when the
 * newest was discarded, and none when it says what an earlier one the
 * physician already decided said.
 */
export function shownSections<S extends StoredDraftSection>(
  stored: readonly S[],
  doneRunIds: ReadonlySet<string>,
): ShownSection<S>[] {
  const bySection = new Map<string, S[]>();
  for (const each of stored) {
    if (!doneRunIds.has(each.aiRunId)) continue;
    bySection.set(each.section, [...(bySection.get(each.section) ?? []), each]);
  }
  return [...bySection.values()].flatMap((all) => {
    const ordered = [...all].sort(
      (a, b) =>
        b.proposedAt.getTime() - a.proposedAt.getTime() || b.id.localeCompare(a.id), // prettier-ignore
    );
    const [newest, ...earlier] = ordered;
    if (!newest || newest.status === 'DISCARDED') return [];
    const decided = earlier.filter((each) => each.status !== 'PROPOSED');
    if (newest.status === 'PROPOSED' && decided.some((each) => each.text === newest.text)) {
      return [];
    } // prettier-ignore
    const accepted = newest.status === 'PROPOSED'
      ? (earlier.find((each) => each.status === 'ACCEPTED' || each.status === 'ACCEPTED_WITH_CHANGES') ?? null)
      : null; // prettier-ignore
    return [{ section: newest, acceptedBefore: accepted?.text ?? null }];
  });
}

/** A marker the model was never given is not a citation (SigmAI `sourceRefOf`). */
export function lineOf(
  source: string | null,
  markers: ReadonlyMap<string, TranscriptLine>,
): TranscriptLine | null {
  if (source === null) return null;
  const marker = source
    .trim()
    .replace(/^\[|\]$/g, '')
    .toUpperCase();
  return markers.get(marker) ?? null;
}

/**
 * AS-368. A cited line and the one after it: a sentence the recogniser cut in
 * two («…como» / «un 3 de 10.») is still the phrase's own.
 */
function ownLines(
  line: TranscriptLine,
  markers: ReadonlyMap<string, TranscriptLine>,
): string {
  const lines = [...markers.values()];
  const at = lines.indexOf(line);
  return [line.text, lines[at + 1]?.text ?? ''].join('\n');
}

/** Each line cited once, in order of the conversation. */
function sourcesOf(phrases: readonly DraftPhrase[]): SuggestionSource[] {
  const seen = new Map<number, SuggestionSource>();
  for (const phrase of phrases) {
    if (phrase.fromMs === null || phrase.toMs === null) continue;
    if (!seen.has(phrase.fromMs)) {
      seen.set(phrase.fromMs, { kind: 'transcript', fromMs: phrase.fromMs, toMs: phrase.toMs }); // prettier-ignore
    }
  }
  return [...seen.values()].sort((a, b) =>
    a.kind === 'transcript' && b.kind === 'transcript'
      ? a.fromMs - b.fromMs
      : 0,
  );
}

/**
 * A sentence ends in a full stop: the phrases are joined with a space, and an
 * open one would run into the next.
 */
function closed(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (trimmed === '') return '';
  const capital = trimmed.charAt(0).toLocaleUpperCase('es') + trimmed.slice(1);
  return /[.?!:;]$/.test(capital) ? capital : `${capital}.`;
}

/** The screen writes the label; a model that copied it would have it twice. */
function withoutLabel(text: string, title: string): string {
  const folded = (value: string) =>
    value.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
  const prefix = `${folded(title)}:`;
  // Cut at the colon of the original, not at the folded length: folding
  // changes the length of «ß» and of decomposed accents.
  return folded(text).trimStart().startsWith(prefix)
    ? text.slice(text.indexOf(':') + 1).trim()
    : text.trim();
}

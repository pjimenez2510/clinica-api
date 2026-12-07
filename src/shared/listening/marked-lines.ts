import { neutralisedData } from '../language-model/data-blocks';
import type { Speaker, SpeakerSource, UnheardStretch } from './transcript';

/*
 * Moved from `modules/assistant/domain/note-draft.ts` (audit A11, fourth cut), and
 * `sentencesOf` from `vitals-capture`'s preparation reading: how a reader puts the conversation to a model —each line behind the marker
 * it cites, the stretches not heard in their place— and how a cited marker
 * is read back, and a line cut into its sentences. The draft, the preparation and the consultation's vital
 * signs read it the same way.
 */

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
 * AS-250. The recogniser cuts by silences, not by turns: one line of the
 * listening can hold the nurse's question and the patient's answer. What is
 * read is each sentence — after a full stop, a question or an exclamation,
 * and before an opening «¿» or «¡» — with a start estimated by where it falls
 * in its line, so every sentence has its own minute and its own speaker. A
 * point between figures («22.5») is not the end of a sentence.
 */
export function sentencesOf(
  lines: readonly TranscriptLine[],
): TranscriptLine[] {
  return lines.flatMap((line) => {
    const pieces = line.text
      .split(/(?<=[.?!…])\s+|\s+(?=[¿¡])/u)
      .map((piece) => piece.trim())
      .filter((piece) => piece !== '');
    if (pieces.length <= 1) return [line];
    const span = line.endMs - line.startMs;
    let from = 0;
    const starts = pieces.map((piece) => {
      const at = line.text.indexOf(piece, from);
      from = at + piece.length;
      return line.startMs + Math.floor((span * at) / line.text.length);
    });
    // Strictly increasing, however the letters fall (revisión M3): a line too
    // short for its sentences spills past its end rather than repeat a start.
    for (let at = 1; at < starts.length; at++) {
      starts[at] = Math.max(starts[at]!, starts[at - 1]! + 1);
    }
    // AS-596. Each sentence keeps what its line says of who and of its turn.
    return pieces.map((text, at) => ({
      ...line,
      startMs: starts[at]!,
      endMs: starts[at + 1] ?? Math.max(line.endMs, starts[at]! + 1),
      text,
    }));
  });
}

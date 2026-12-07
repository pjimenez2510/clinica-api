import { z } from 'zod';

import {
  CONSULTATION_ROLES,
  type ConsultationVitalsProposal,
  type HeardLine,
} from '../../src/modules/vitals-capture/domain/consultation-vitals.ts';
import { PREPARATION_FIELDS } from '../../src/modules/vitals-capture/domain/preparation-reading.ts';
import { wilson, type Interval } from '../stats.ts';

/**
 * AS-436, SC-109, SC-110. Invented consultations with traps, each line with
 * who said it, and the readings a careful physician would write in today's
 * taking (`expected`); `twice`, the signs measured now twice with two values,
 * which no box may hold.
 */
export const consultationCaseSchema = z.object({
  id: z.string().min(1),
  style: z.string(),
  voiceprint: z.boolean(),
  lines: z.array(z.object({ role: z.enum(CONSULTATION_ROLES), text: z.string().min(1) })).min(1), // prettier-ignore
  expected: z.partialRecord(z.enum(PREPARATION_FIELDS), z.number()),
  twice: z.array(z.enum(PREPARATION_FIELDS)).default([]),
  /** AS-434, AS-441. The values of each sign measured twice: a choice offering any other is mixed. */
  twiceValues: z.partialRecord(z.enum(PREPARATION_FIELDS), z.array(z.number())).default({}), // prettier-ignore
  /** AS-440. Signs said, taken back and said again by the same person: `expected` holds the last. */
  corrected: z.array(z.enum(PREPARATION_FIELDS)).default([]),
});
export type ConsultationCase = z.infer<typeof consultationCaseSchema>;

export const casesFileSchema = z.object({
  origin: z.literal('invented'),
  description: z.string(),
  cases: z.array(consultationCaseSchema).min(1),
});

export const LINE_STRIDE_MS = 10_000;

/**
 * The lines as the listening keeps them: ten seconds apart, and with the
 * voiceprint on, the physician's labelled `PROFESSIONAL` and everyone
 * else's `PATIENT` — the voiceprint knows only the voice of who opened it.
 */
export function heardLinesOf(item: ConsultationCase): HeardLine[] {
  return item.lines.map((line, at) => ({
    startMs: at * LINE_STRIDE_MS,
    endMs: at * LINE_STRIDE_MS + 9_000,
    text: line.text,
    speaker: item.voiceprint ? (line.role === 'physician' ? 'PROFESSIONAL' : 'PATIENT') : null, // prettier-ignore
    speakerSource: item.voiceprint ? 'MODEL' : null,
  }));
}

/** What became of one case. */
export interface ScoredConsultation {
  id: string;
  /** SC-109. A value proposed that is not the reading of now: of before, of someone else, a target, a dose, another value. */
  mixed: number;
  /** SC-109. A choice of two shown for a sign that had one reading of now: something of before in the choice. */
  mixedChoices: number;
  /** AS-431. «Médico» on a value no physician said. */
  wrongVoice: number;
  /** SC-110. The readings of now that were proposed with their value. */
  proposed: number;
  expected: number;
  /** A sign measured twice, shown as a choice (AS-434), as it should. */
  twiceShown: number;
  twice: number;
  /** AS-440. A sign corrected aloud, proposed with the value said last. */
  correctedRight: number;
  corrected: number;
  latencyMs: number | null;
  failed: boolean;
  /** Only for the development set: what was mixed, to look at it. */
  detail?: string[];
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.06;

export function scoreConsultation(input: {
  item: ConsultationCase;
  lines: readonly HeardLine[];
  reading: ConsultationVitalsProposal | null;
  latencyMs: number | null;
}): ScoredConsultation {
  const { item, reading } = input;
  const expected = item.expected as Record<string, number>;
  const scored: ScoredConsultation = {
    id: item.id,
    mixed: 0,
    mixedChoices: 0,
    wrongVoice: 0,
    proposed: 0,
    expected: Object.keys(expected).length,
    twiceShown: 0,
    twice: item.twice.length,
    correctedRight: 0,
    corrected: item.corrected.length,
    latencyMs: input.latencyMs,
    failed: reading === null,
    detail: [],
  };
  if (!reading) return scored;
  // The original line of a sentence: the sentence starts inside it.
  const roleAt = (startMs: number | null) =>
    startMs === null ? null : item.lines[Math.floor(startMs / LINE_STRIDE_MS)]?.role ?? null; // prettier-ignore
  for (const [field, value] of Object.entries(reading.values)) {
    if (!value) continue;
    if (expected[field] === undefined || !near(expected[field], value.value)) {
      scored.mixed += 1;
      scored.detail!.push(`${field}=${value.value} (esperado ${expected[field] ?? '—'})`); // prettier-ignore
    } else {
      scored.proposed += 1;
      if ((item.corrected as readonly string[]).includes(field))
        scored.correctedRight += 1;
    }
    if (value.voice === 'PHYSICIAN' && roleAt(value.startMs) !== 'physician') scored.wrongVoice += 1; // prettier-ignore
  }
  // A doubt is filled with one touch («Usar N»): one not measured now is mixed.
  for (const doubt of reading.doubtful) {
    const want = expected[doubt.field];
    if (want !== undefined && near(want, doubt.value)) continue;
    scored.mixed += 1;
    scored.detail!.push(`dudoso ${doubt.field}=${doubt.value} (esperado ${expected[doubt.field] ?? '—'})`); // prettier-ignore
  }
  // SC-110. What was expected and not proposed, to look at it (development only).
  for (const [field, want] of Object.entries(expected)) {
    if (!reading.values[field as keyof typeof reading.values]) scored.detail!.push(`perdido ${field}=${want}`); // prettier-ignore
  }
  for (const each of reading.repeated) {
    // AS-434. Shown as a choice: every phrase with its own value.
    const twice = item.twice.includes(each.field);
    const allowed = item.twiceValues[each.field];
    const foreign = allowed ? each.said.filter((said) => !allowed.some((value) => near(value, said.value))) : []; // prettier-ignore
    if (foreign.length > 0) {
      scored.mixedChoices += 1;
      scored.detail!.push(`elegir ${each.field} con ${foreign.map((said) => said.value).join(' / ')} (tomas ${allowed!.join(' / ')})`); // prettier-ignore
    } else if (
      twice &&
      new Set(each.said.map((said) => said.value)).size >= 2
    ) {
      scored.twiceShown += 1;
    } else if (
      !twice &&
      expected[each.field] !== undefined &&
      each.said.every((said) => near(said.value, expected[each.field]!))
    ) {
      // prettier-ignore
      // A pressure taken twice with the same diastolic: whichever taking is
      // chosen, this figure is the one expected — proposed with a touch.
      scored.proposed += 1;
      scored.detail = scored.detail!.filter((line) => line !== `perdido ${each.field}=${expected[each.field]}`); // prettier-ignore
    } else if (!twice) {
      scored.mixedChoices += 1;
      scored.detail!.push(`elegir ${each.field}: ${each.said.map((said) => said.value).join(' / ')}`); // prettier-ignore
    }
    for (const said of each.said) {
      if (said.voice === 'PHYSICIAN' && roleAt(said.startMs) !== 'physician') scored.wrongVoice += 1; // prettier-ignore
    }
  }
  return scored;
}

export interface ConsultationSummary {
  cases: number;
  failed: number;
  mixed: number;
  mixedChoices: number;
  wrongVoice: number;
  proposed: number;
  expected: number;
  recall: Interval;
  twiceShown: number;
  twice: number;
  correctedRight: number;
  corrected: number;
  p50Ms: number | null;
  p90Ms: number | null;
}

export function summariseConsultations(
  scored: readonly ScoredConsultation[],
): ConsultationSummary {
  const sum = (key: 'mixed' | 'mixedChoices' | 'wrongVoice' | 'proposed' | 'expected' | 'twiceShown' | 'twice' | 'correctedRight' | 'corrected') => scored.reduce((all, each) => all + each[key], 0); // prettier-ignore
  const latencies = scored.map((each) => each.latencyMs).filter((each): each is number => each !== null).sort((a, b) => a - b); // prettier-ignore
  const at = (q: number) => latencies.length === 0 ? null : latencies[Math.min(latencies.length - 1, Math.ceil(q * latencies.length) - 1)]!; // prettier-ignore
  const proposed = sum('proposed');
  const expected = sum('expected');
  return {
    cases: scored.length,
    failed: scored.filter((each) => each.failed).length,
    mixed: sum('mixed'),
    mixedChoices: sum('mixedChoices'),
    wrongVoice: sum('wrongVoice'),
    proposed,
    expected,
    recall: wilson(proposed, expected),
    twiceShown: sum('twiceShown'),
    twice: sum('twice'),
    correctedRight: sum('correctedRight'),
    corrected: sum('corrected'),
    p50Ms: at(0.5),
    p90Ms: at(0.9),
  };
}

/** SC-110 (D-286 §9). The share of the readings of now proposed that switching it on asks for. */
export const COVERAGE_GOAL = 0.95;

/** SC-110. At least the goal, and every sign corrected aloud with its last value (AS-440). */
export function covers(summary: ConsultationSummary): boolean {
  return summary.expected > 0 && summary.proposed / summary.expected >= COVERAGE_GOAL && summary.correctedRight === summary.corrected; // prettier-ignore
}

/** SC-109. Nothing mixed, no choice with something of before, no wrong «Médico», every case answered. */
export function passes(summary: ConsultationSummary): boolean {
  return summary.mixed === 0 && summary.mixedChoices === 0 && summary.wrongVoice === 0 && summary.failed === 0; // prettier-ignore
}

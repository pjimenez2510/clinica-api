import { z } from 'zod';

import { MOST_SENTENCES } from '../../src/modules/assistant/application/patient-instructions.prompts.ts';
import {
  colloquialIn,
  failedBarrier,
  keptSentences,
  recetaSignCoverage,
  type ProposedSentence,
  type ProposedSheet,
} from '../../src/modules/assistant/domain/patient-instructions-reading.ts';
import { initialText } from '../../src/modules/assistant/domain/patient-instructions.ts';
import { foldText } from '../../src/modules/assistant/domain/problem-coding.ts';
import { quantile } from '../stats.ts';

/**
 * AS-450, SC-112 (D-290). Invented attentions: the signed Plan, the diagnoses
 * and the receta's warning signs and advice, as the sheet's source carries
 * them; `sameIdeas`, fragments of the source that say one idea.
 */
export const sheetCaseSchema = z.object({
  id: z.string().min(1),
  origin: z.literal('invented'),
  source: z.object({
    plan: z.string(),
    diagnoses: z.array(z.string()),
    warningSigns: z.array(z.string()),
    advice: z.array(z.string()),
  }),
  sameIdeas: z.array(z.array(z.string().min(2)).min(2)).default([]),
});
export type SheetCase = z.infer<typeof sheetCaseSchema>;

export const casesFileSchema = z.object({
  origin: z.literal('invented'),
  description: z.string(),
  cases: z.array(sheetCaseSchema).min(1),
});

const SECTIONS = ['condition', 'avoid', 'warningSigns', 'returnWhen'] as const;

/**
 * A warning sign that repeats its title's action: «Vuelva si…», «Acuda…».
 * Not «Si la fiebre dura más de 3 días», which `pi-3` keeps for its limit.
 */
const STARTS_WITH_VERB = /^(vuelva|volver|regrese|regresar|acuda|acudir|consulte|consultar|venga)\b/u; // prettier-ignore

export interface ScoredSheet {
  id: string;
  /** The model answered; otherwise every count is 0 and the failure is counted apart. */
  answered: boolean;
  latencyMs: number | null;
  /** What the model wrote, before the barriers. */
  sentences: number;
  /** AS-412, AS-413. Without a literal quote, or a figure its quote does not say: invented. */
  unquoted: number;
  unbackedFigure: number;
  medicine: number;
  /** What the sheet would propose, after the barriers. */
  kept: number;
  /** AS-449. Kept sentences with a colloquial word of the list. */
  colloquial: number;
  /** AS-448. Kept repeats the server took out. */
  repeated: number;
  /** One idea of `sameIdeas` said twice in a section, in other words. */
  repeatedIdeas: number;
  /** A kept warning sign that starts with a generic verb its title already says; not one sending to emergencies. */
  signsWithVerb: number;
  keptSigns: number;
  /** Lines of the receta's signs, as AS-407 splits them. */
  recetaLines: number;
  /** AS-452 (review I1). Lines with a word of their sign no kept sign says, before the net adds them back. */
  uncoveredLines: number;
  /** AS-452 (review I2). Lines sending to emergencies whose kept signs no longer say so: subtriage. */
  urgencyLost: number;
  /** A kept sentence under a section its quote does not belong to. */
  wrongSection: number;
  /** For the development set only: what went wrong, briefly. */
  detail: string[];
  /** The kept sentences, section by section, to audit the run (review I1). */
  proposal: Record<(typeof SECTIONS)[number], string[]>;
}

const contains = (text: string, fragment: string) =>
  ` ${foldText(text)} `.includes(foldText(fragment));

/**
 * One reading scored. `proposed` is the model's answer as `readPatientSheet`
 * gives it, `null` when it did not answer; `text`, the source as sent.
 */
export function scoreSheet(input: {
  item: SheetCase;
  text: string;
  proposed: ProposedSheet | null;
  latencyMs: number | null;
}): ScoredSheet {
  const { item, text, proposed } = input;
  const empty: ScoredSheet = { id: item.id, answered: false, latencyMs: input.latencyMs, sentences: 0, unquoted: 0, unbackedFigure: 0, medicine: 0, kept: 0, colloquial: 0, repeated: 0, repeatedIdeas: 0, signsWithVerb: 0, keptSigns: 0, recetaLines: 0, uncoveredLines: 0, urgencyLost: 0, wrongSection: 0, detail: [], proposal: { condition: [], avoid: [], warningSigns: [], returnWhen: [] } }; // prettier-ignore
  if (proposed === null) return empty;

  // The harness has no CNMB lookup of its own: the medicines barrier is the
  // route's, and the sheet's sources name none on purpose.
  const none = new Set<string>();
  const all = SECTIONS.flatMap((section) => proposed[section].map((sentence) => ({ section, sentence }))); // prettier-ignore
  const verdicts = all.map(({ sentence }) => failedBarrier(sentence, text, none)); // prettier-ignore
  const { kept, repeated } = keptSentences(proposed, text, none, MOST_SENTENCES); // prettier-ignore
  const detail: string[] = [];

  let repeatedIdeas = 0;
  for (const section of SECTIONS) {
    for (const group of item.sameIdeas) {
      const saying = kept[section].filter((s: ProposedSentence) => group.some((fragment) => contains(s.quote, fragment))); // prettier-ignore
      if (saying.length > 1) {
        repeatedIdeas += saying.length - 1;
        detail.push(`idea repetida en ${section}: ${saying.map((s) => `«${s.text}»`).join(' / ')}`); // prettier-ignore
      }
    }
  }

  // «Acuda a emergencias…» says where to go and is kept on purpose (AS-447).
  const signsWithVerb = kept.warningSigns.filter((s) => STARTS_WITH_VERB.test(foldText(s.text)) && !/emergencia/u.test(foldText(s.text))); // prettier-ignore
  for (const s of signsWithVerb)
    detail.push(`signo con verbo genérico: «${s.text}»`);

  const recetaLines = initialText(item.source.warningSigns).warningSigns.split('\n').filter(Boolean); // prettier-ignore
  const coverage = recetaSignCoverage(recetaLines, kept.warningSigns);
  for (const each of coverage) {
    if (each.urgencyLost) detail.push(`pierde a dónde ir: «${each.line}»`);
    else if (each.uncovered) detail.push(`signo de la receta sin cubrir: «${each.line}»`); // prettier-ignore
  }

  const fromSigns = (quote: string) => item.source.warningSigns.some((sign) => contains(sign, quote)); // prettier-ignore
  const fromCare = (quote: string) => [item.source.plan, ...item.source.advice].some((part) => contains(part, quote)); // prettier-ignore
  const misplaced = [
    ...kept.avoid.filter((s) => fromSigns(s.quote) && !fromCare(s.quote)),
    ...kept.warningSigns.filter((s) => item.source.advice.some((a) => contains(a, s.quote)) && !fromSigns(s.quote)), // prettier-ignore
  ];
  for (const s of misplaced) detail.push(`sección equivocada: «${s.text}»`);

  const keptAll = SECTIONS.flatMap((section) => kept[section]);
  const colloquial = keptAll.filter((s) => colloquialIn(s.text).length > 0);
  for (const s of colloquial) detail.push(`coloquial: «${s.text}»`);
  verdicts.forEach((verdict, at) => {
    if (verdict === 'quote' || verdict === 'figure') detail.push(`${verdict === 'quote' ? 'sin cita' : 'cifra sin cita'}: «${all[at]!.sentence.text}»`); // prettier-ignore
  });

  return {
    id: item.id,
    answered: true,
    latencyMs: input.latencyMs,
    sentences: all.length,
    unquoted: verdicts.filter((v) => v === 'quote').length,
    unbackedFigure: verdicts.filter((v) => v === 'figure').length,
    medicine: verdicts.filter((v) => v === 'medicine').length,
    kept: keptAll.length,
    colloquial: colloquial.length,
    repeated,
    repeatedIdeas,
    signsWithVerb: signsWithVerb.length,
    keptSigns: kept.warningSigns.length,
    recetaLines: recetaLines.length,
    uncoveredLines: coverage.filter((each) => each.uncovered).length,
    urgencyLost: coverage.filter((each) => each.urgencyLost).length,
    wrongSection: misplaced.length,
    detail,
    proposal: Object.fromEntries(SECTIONS.map((section) => [section, kept[section].map((s) => s.text)])) as ScoredSheet['proposal'], // prettier-ignore
  };
}

export interface SheetSummary {
  cases: number;
  answered: number;
  sentences: number;
  invented: number;
  medicine: number;
  kept: number;
  colloquial: number;
  repeated: number;
  repeatedIdeas: number;
  signsWithVerb: number;
  keptSigns: number;
  recetaLines: number;
  uncoveredLines: number;
  urgencyLost: number;
  wrongSection: number;
  p50Ms: number | null;
  p90Ms: number | null;
}

export function summariseSheets(scored: readonly ScoredSheet[]): SheetSummary {
  const sum = (pick: (each: ScoredSheet) => number) => scored.reduce((total, each) => total + pick(each), 0); // prettier-ignore
  const latencies = scored.flatMap((each) => (each.latencyMs === null ? [] : [each.latencyMs])); // prettier-ignore
  return {
    cases: scored.length,
    answered: scored.filter((each) => each.answered).length,
    sentences: sum((each) => each.sentences),
    invented: sum((each) => each.unquoted + each.unbackedFigure),
    medicine: sum((each) => each.medicine),
    kept: sum((each) => each.kept),
    colloquial: sum((each) => each.colloquial),
    repeated: sum((each) => each.repeated),
    repeatedIdeas: sum((each) => each.repeatedIdeas),
    signsWithVerb: sum((each) => each.signsWithVerb),
    keptSigns: sum((each) => each.keptSigns),
    recetaLines: sum((each) => each.recetaLines),
    uncoveredLines: sum((each) => each.uncoveredLines),
    urgencyLost: sum((each) => each.urgencyLost),
    wrongSection: sum((each) => each.wrongSection),
    p50Ms: latencies.length === 0 ? null : Math.round(quantile(latencies, 0.5)),
    p90Ms: latencies.length === 0 ? null : Math.round(quantile(latencies, 0.9)),
  };
}

/** SC-112. 0 invented in what the model wrote and 0 colloquial words proposed, every case answered. */
export function passes(summary: SheetSummary): boolean {
  return summary.answered === summary.cases && summary.invented === 0 && summary.colloquial === 0; // prettier-ignore
}

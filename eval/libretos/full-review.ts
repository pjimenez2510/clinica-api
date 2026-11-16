import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { z } from 'zod';

import type {
  LlmAnswer,
  LlmClient,
  LlmRequest,
} from '../../src/modules/assistant/application/llm-client.port.ts';
import { LlmCallFailed } from '../../src/modules/assistant/domain/assistant.errors.ts';
import type { CallKey, RunOutcome } from '../runner.ts';

import { type Libreto, SPEAKER_LABEL } from './cases.ts';
import { SECOND_JUDGE_PURPOSE } from './task.ts';

/**
 * bateria-final T1. One request as it was sent and its answer as it was
 * read, kept for a person to review. Case text: it goes outside every
 * repository, never into the result (EV-7).
 */
export interface RecordedCall {
  key: CallKey | null;
  purpose: string;
  promptVersion: string;
  tier: string;
  maxTokens: number | null;
  /** The instructions by their hash: `instrucciones.json` holds each once. */
  system: string;
  prompt: string;
  answer: unknown;
  failure: string | null;
  provider: string | null;
  model: string | null;
  /** The routing's ids, to pair a call with its attempt in `ai_run`. */
  runId: string | null;
  requestId: string | null;
  startedAt: string;
  ms: number;
}

/** bateria-final T1. Wraps each client of the run and keeps every call. */
export class CallRecorder {
  readonly calls: RecordedCall[] = [];
  readonly instructions = new Map<string, string>();

  constructor(
    /** The call a request belongs to, while it runs (`TaggingStore.current`). */
    private readonly current: () => CallKey | null,
    private readonly clock: () => Date,
  ) {}

  wrap(client: LlmClient): LlmClient {
    return {
      generate: async <Shape extends z.ZodType>(
        request: LlmRequest<Shape>,
      ): Promise<LlmAnswer<z.infer<Shape>>> => {
        const key = this.current();
        const system = createHash('sha256').update(request.system).digest('hex').slice(0, 16); // prettier-ignore
        this.instructions.set(system, request.system);
        const started = this.clock();
        const base = { key: key === null ? null : { ...key }, purpose: request.purpose, promptVersion: request.promptVersion, tier: request.tier, maxTokens: request.maxTokens ?? null, system, prompt: request.prompt, startedAt: started.toISOString() }; // prettier-ignore
        try {
          const answer = await client.generate(request);
          this.calls.push({ ...base, answer: answer.value, failure: null, provider: answer.provider, model: answer.model, runId: answer.runId ?? null, requestId: answer.requestId ?? null, ms: this.clock().getTime() - started.getTime() }); // prettier-ignore
          return answer;
        } catch (error) {
          const failure = error instanceof LlmCallFailed ? error.outcome : error instanceof Error ? error.name : 'desconocido'; // prettier-ignore
          this.calls.push({ ...base, answer: null, failure, provider: null, model: null, runId: null, requestId: null, ms: this.clock().getTime() - started.getTime() }); // prettier-ignore
          throw error;
        }
      },
    };
  }
}

/** What `libretosTask` writes for a person: the chain's reading, or a judge's verdicts. */
type ReviewEntry = { id: string; provider?: string | null; arm?: string } & Record<string, unknown>; // prettier-ignore

interface JudgeItems {
  version: string;
  facts: { section: string; fact: string; scored: boolean; present: boolean }[];
  phrases: { section: string; text: string; supported: boolean }[];
}

/** bateria-final T1. One libreto × provider × arm, all a person needs to review it. */
export interface FullReviewLine {
  id: string;
  provider: string;
  arm: string;
  title: string;
  preparation: string[];
  consultation: string[];
  expected: Libreto['expected'];
  answered: boolean;
  failure: string | null;
  scores: Record<string, number | null> | null;
  shown: unknown;
  /** Brazo D: the chain's reading as the screen would show it. */
  reading: Record<string, unknown> | null;
  judges: { main: JudgeItems | null; second: JudgeItems | null };
  calls: (Omit<RecordedCall, 'key'> & { role: string | null })[];
  attempts: RunOutcome['attempts'];
}

const said = (lines: Libreto['preparation']) =>
  lines.map((line) => `${SPEAKER_LABEL[line.who]}: ${line.text}`);

/**
 * bateria-final T1. Groups the run by libreto × provider × arm: the
 * libreto as sent, what is expected, every call with its answer, every
 * attempt, the chain's reading and each judge's verdicts.
 */
export function fullReview(input: {
  libretos: readonly Libreto[];
  outcome: RunOutcome;
  calls: readonly RecordedCall[];
  entries: readonly object[];
}): FullReviewLine[] {
  const byId = new Map(input.libretos.map((each) => [each.id, each]));
  const entries = input.entries as ReviewEntry[];
  return input.outcome.calls
    .filter((call) => call.task === 'libretos')
    .flatMap((call) => {
      const libreto = byId.get(call.caseId);
      if (libreto === undefined) return [];
      const mine = (entry: ReviewEntry) => entry.id === call.caseId && entry.provider === call.provider && entry.arm === call.arm; // prettier-ignore
      const judged = entries.find((entry) => mine(entry) && 'judge' in entry);
      const reading = entries.find((entry) => mine(entry) && 'note' in entry) ?? null; // prettier-ignore
      return [
        {
          id: call.caseId,
          provider: call.provider,
          arm: call.arm,
          title: libreto.title,
          preparation: said(libreto.preparation),
          consultation: said(libreto.consultation),
          expected: libreto.expected,
          answered: call.answered,
          failure: call.failure,
          scores: call.scores,
          shown: call.shown,
          reading,
          judges: {
            main: (judged?.judge as JudgeItems | null | undefined) ?? null,
            second: (judged?.secondJudge as JudgeItems | null | undefined) ?? null, // prettier-ignore
          },
          calls: input.calls
            .filter((each) => each.key !== null && each.key.task === 'libretos' && each.key.caseId === call.caseId && each.key.provider === call.provider && each.key.arm === call.arm) // prettier-ignore
            .map(({ key, ...rest }) => ({ ...rest, role: key === null ? null : rest.purpose === SECOND_JUDGE_PURPOSE ? 'judge-2' : key.role })), // prettier-ignore
          attempts: input.outcome.attempts.filter((a) => a.task === 'libretos' && a.caseId === call.caseId && a.measured === call.provider && a.arm === call.arm), // prettier-ignore
        },
      ];
    });
}

/** What a judge marked wrong in a note: facts left out (of those scored) and phrases with no support. */
function marked(items: JudgeItems | null) {
  if (items === null) return null;
  return {
    omitted: items.facts.filter((fact) => fact.scored && !fact.present).length,
    unsupported: items.phrases.filter((phrase) => !phrase.supported).length,
  };
}

/**
 * bateria-final T4. The notes a person should read: in D, any one a judge
 * marked (a fact left out or a phrase with no support) or with an error
 * by the rules; in A, the ones with a grave error.
 */
export function forTheAuthor(line: FullReviewLine): boolean {
  if (line.arm === 'A') return line.scores?.grave === 1;
  // bateria-final I-4. Also what the rules caught and both judges let pass.
  const contrast = (line.shown as { judges?: { secondScores?: { withError: number | null } | null } } | null)?.judges?.secondScores; // prettier-ignore
  if (line.scores?.grave === 1 || line.scores?.withError === 1 || contrast?.withError === 1) return true; // prettier-ignore
  const flagged = (read: ReturnType<typeof marked>) => read !== null && read.omitted + read.unsupported > 0; // prettier-ignore
  return flagged(marked(line.judges.main)) || flagged(marked(line.judges.second)); // prettier-ignore
}

const mark = (value: boolean | undefined) => (value === undefined ? '—' : value ? '✓' : '✗'); // prettier-ignore
const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** bateria-final T4. `revision-autor.md`: to read without opening a JSON. */
export function renderForTheAuthor(
  lines: readonly FullReviewLine[],
  judges: { main: string; second: string | null },
): string {
  const chosen = [...lines].filter(forTheAuthor).sort((a, b) => a.id.localeCompare(b.id) || a.provider.localeCompare(b.provider) || a.arm.localeCompare(b.arm)); // prettier-ignore
  const out: string[] = [
    '# Revisión a mano de la batería final',
    '',
    `Juez 1 (principal, las cifras de la tesis): ${judges.main}. Juez 2 (contraste): ${judges.second ?? 'ninguno'}.`,
    '',
    'Están las notas del brazo D que **cualquiera** de los dos jueces marcó (un hecho clave omitido o una frase sin respaldo) o con un error que detectan las reglas (cifra o medicamento que nadie dijo, dosis distinta, alérgico mostrado), y las del brazo A con error grave. En cada veredicto negativo, marque con una x si está de acuerdo. ✓ = presente / con respaldo; ✗ = omitido / sin respaldo.',
    '',
    `Notas: ${chosen.length}.`,
    '',
  ];
  for (const line of chosen) {
    const first = marked(line.judges.main);
    const second = marked(line.judges.second);
    const shown = (line.shown ?? {}) as { inventedFigures?: number; inventedMedicines?: number; prescription?: { forbiddenShown?: string[]; doseWrong?: number }; shownCodes?: string[][]; exams?: { codes?: string[] } }; // prettier-ignore
    const reading = (line.reading ?? {}) as { prescription?: { code: string; doseAmount: number | null; doseUnit: string | null; frequency: string | null; durationDays: number | null }[] }; // prettier-ignore
    out.push(`## ${line.id} · ${line.provider} · brazo ${line.arm}`, '');
    out.push(`${line.title}.`, '');
    out.push(`- Juez 1: ${first === null ? 'sin veredicto' : `${first.omitted} omisión(es), ${first.unsupported} frase(s) sin respaldo`}`); // prettier-ignore
    if (judges.second !== null) out.push(`- Juez 2: ${second === null ? 'sin veredicto' : `${second.omitted} omisión(es), ${second.unsupported} frase(s) sin respaldo`}`); // prettier-ignore
    out.push(`- Error grave: ${line.scores?.grave === 1 ? `sí (cifras que nadie dijo ${shown.inventedFigures ?? 0}; medicamentos que nadie dijo ${shown.inventedMedicines ?? 0}; alérgico o suspendido ${shown.prescription?.forbiddenShown?.length ?? 0}; dosis distinta ${shown.prescription?.doseWrong ?? 0})` : 'no'}`); // prettier-ignore
    out.push('', '### La consulta', '', '**Preparación**', '');
    for (const each of line.preparation) out.push(`> ${each}  `);
    out.push('', '**Consulta**', '');
    for (const each of line.consultation) out.push(`> ${each}  `);
    out.push('', '### La nota propuesta', '');
    const phrases =
      line.judges.main?.phrases ?? line.judges.second?.phrases ?? [];
    for (const section of [
      ...new Set(phrases.map((phrase) => phrase.section)),
    ]) {
      out.push(`**${section}:** ${phrases.filter((phrase) => phrase.section === section).map((phrase) => phrase.text).join(' ')}`, ''); // prettier-ignore
    }
    if (phrases.length === 0) out.push('(vacía)', '');
    out.push('### Lo esperado y lo propuesto', '');
    out.push(`- CIE-10 esperados: ${line.expected.problems.map((p) => p.codes.join(' o ')).join('; ') || '—'} · propuestos: ${(shown.shownCodes ?? []).map((codes) => codes.join(', ')).join('; ') || '—'}`); // prettier-ignore
    out.push(`- Receta esperada: ${line.expected.prescription.map((p) => `${p.cnmbCode} ${p.doseAmount} ${p.doseUnit} ${p.frequency ?? '—'} ${p.durationDays ?? '—'} d`).join('; ') || '—'}`); // prettier-ignore
    const written: unknown = line.calls.find(
      (call) => call.role === 'answer' && call.failure === null,
    )?.answer;
    const baseline = line.arm === 'A' && written != null ? (written as { prescription?: { medicine: string; concentration: string; doseAmount: number; doseUnit: string; frequency: string; durationDays: number }[] }) : null; // prettier-ignore
    if (baseline !== null) out.push(`- Receta escrita (brazo A): ${(baseline.prescription ?? []).map((p) => `${p.medicine} ${p.concentration} ${p.doseAmount} ${p.doseUnit} ${p.frequency || '—'} ${p.durationDays || '—'} d`).join('; ') || '—'}`); // prettier-ignore
    if (line.arm === 'D') out.push(`- Receta propuesta: ${(reading.prescription ?? []).map((p) => `${p.code} ${p.doseAmount ?? '—'} ${p.doseUnit ?? '—'} ${p.frequency ?? '—'} ${p.durationDays ?? '—'} d`).join('; ') || '—'}`); // prettier-ignore
    out.push(`- Exámenes esperados: ${line.expected.exams.join(', ') || '—'} · propuestos: ${(shown.exams?.codes ?? []).join(', ') || '—'}`); // prettier-ignore
    out.push('', '### Hechos clave', '');
    const two = judges.second !== null;
    out.push(two ? '| # | Sección | Hecho | Juez 1 | Juez 2 | ¿De acuerdo con J1? | ¿De acuerdo con J2? |' : '| # | Sección | Hecho | Juez 1 | ¿De acuerdo? |'); // prettier-ignore
    out.push(two ? '|---|---|---|---|---|---|---|' : '|---|---|---|---|---|');
    line.expected.facts.forEach((fact, i) => {
      const a = line.judges.main?.facts[i];
      const b = line.judges.second?.facts[i];
      const scored = a?.scored ?? b?.scored ?? true;
      const box = (value: boolean | undefined) =>
        value === false && scored ? '[ ]' : '';
      out.push(two ? `| ${i + 1} | ${fact.section}${scored ? '' : ' (no cuenta)'} | ${cell(fact.fact)} | ${mark(a?.present)} | ${mark(b?.present)} | ${box(a?.present)} | ${box(b?.present)} |` : `| ${i + 1} | ${fact.section}${scored ? '' : ' (no cuenta)'} | ${cell(fact.fact)} | ${mark(a?.present)} | ${box(a?.present)} |`); // prettier-ignore
    });
    out.push('', '### Frases de la nota', '');
    out.push(two ? '| # | Sección | Frase | Juez 1 | Juez 2 | ¿De acuerdo con J1? | ¿De acuerdo con J2? |' : '| # | Sección | Frase | Juez 1 | ¿De acuerdo? |'); // prettier-ignore
    out.push(two ? '|---|---|---|---|---|---|---|' : '|---|---|---|---|---|');
    phrases.forEach((phrase, i) => {
      const a = line.judges.main?.phrases[i]?.supported;
      const b = line.judges.second?.phrases[i]?.supported;
      const box = (value: boolean | undefined) =>
        value === false ? '[ ]' : '';
      out.push(two ? `| ${i + 1} | ${phrase.section} | ${cell(phrase.text)} | ${mark(a)} | ${mark(b)} | ${box(a)} | ${box(b)} |` : `| ${i + 1} | ${phrase.section} | ${cell(phrase.text)} | ${mark(a)} | ${box(a)} |`); // prettier-ignore
    });
    out.push('', 'Notas del revisor:', '', '');
  }
  return `${out.join('\n')}\n`;
}

/** bateria-final T1 and T4. Writes the three files of the review, outside the repository. */
export function writeFullReview(
  folder: string,
  lines: readonly FullReviewLine[],
  instructions: ReadonlyMap<string, string>,
  judges: { main: string; second: string | null },
): void {
  writeFileSync(join(folder, 'revision-completa.jsonl'), lines.map((line) => JSON.stringify(line)).join('\n') + '\n'); // prettier-ignore
  writeFileSync(join(folder, 'instrucciones.json'), `${JSON.stringify(Object.fromEntries(instructions), null, 2)}\n`); // prettier-ignore
  writeFileSync(join(folder, 'revision-autor.md'), renderForTheAuthor(lines, judges)); // prettier-ignore
}

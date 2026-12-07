import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

import type { LlmClient } from '../../src/shared/language-model/llm-client.port.ts';
import type { Pseudonymizer } from '../../src/shared/language-model/pseudonymizer.port.ts';
import { readConsultationVitals } from '../../src/modules/vitals-capture/application/read-consultation-vitals.ts';
import { AssistantSpendingCeilingReachedError } from '../../src/modules/assistant/domain/assistant.errors.ts';
import {
  heardSentencesOf,
  readConsultationAnswer,
  readConsultationByRules,
  type AnsweredConsultation,
  type ConsultationVitalsProposal,
} from '../../src/modules/vitals-capture/domain/consultation-vitals.ts';
import { DemoLlmProvider } from '../../src/modules/assistant/infrastructure/demo/demo-llm.provider.ts';
import { VITALS_DEMO_ANSWERS } from '../../src/modules/vitals-capture/infrastructure/demo/vitals-demo-answers.ts';
import { DEMO_PRICES } from '../../src/modules/ai-gateway/infrastructure/llm-pricing.ts';
import { caseText } from '../case-text.ts';
import { CASES_DIR } from '../cases.ts';
import {
  EVAL_PROVIDER_CAP_USD,
  FileAiRunStore,
  ledgerDirFrom,
  ProviderCapStore,
} from '../ledger.ts';
import { ceilingFrom, clientFor, realProviders } from '../providers.ts';

import { oracleAnswer } from './oracle.ts';
import {
  casesFileSchema,
  covers,
  heardLinesOf,
  passes,
  scoreConsultation,
  summariseConsultations,
  type ConsultationCase,
  type ScoredConsultation,
} from './score.ts';
import { conversationOf } from '../../src/shared/listening/marked-lines';

export const USAGE = `Los signos dichos en la consulta (D-286, AS-436): SC-109 y SC-110

  pnpm eval:signos-consulta -- --falso        sin red: el demostrador, para probar el arnés
  pnpm eval:signos-consulta                   con el proveedor (Gemini), las claves del .env de este worktree

Opciones:
  --sets desarrollo,reservado,reservado-2,reservado-3,reservado-4   qué casos (por defecto el desarrollo y el primer reservado)
  --lector modelo|reglas|oraculo|repeticion
                                  la lectura del modelo (por defecto), la de las reglas sin él (AS-432),
                                  el oráculo —un modelo perfecto sacado del caso, para ver qué pierde
                                  el servidor (D-286 §9)— o la repetición de las respuestas que el modelo
                                  dio en una corrida anterior (--respuestas); estas dos, sólo el desarrollo
  --respuestas <archivo>          las respuestas guardadas (respuestas-desarrollo.json de una corrida)
  --ids D01,D07                   sólo esos casos del desarrollo (la llamada de prueba)
  --gasto-maximo <usd>            lo más que gasta ESTA corrida (por defecto 0,20; D-241)
  --proveedor gemini              el proveedor medido
  --etiqueta <texto>              nombre de la carpeta de resultados

El reservado se informa sólo en totales: ni sus frases ni sus valores salen de aquí.`;

export const DEVELOPMENT = join(CASES_DIR, 'signos-consulta.json');
export const RESERVED = join(CASES_DIR, 'signos-consulta-reservado.json');
/** Written blind after the first was looked at twice in totals: the final measurement. */
export const RESERVED_2 = join(CASES_DIR, 'signos-consulta-reservado-2.json');
/** D-286 §7: written blind, committed before the one run with Gemini. */
export const RESERVED_3 = join(CASES_DIR, 'signos-consulta-reservado-3.json');
/** D-286 §9: written blind, committed before the one run with Gemini; with corrections and two takings. */
export const RESERVED_4 = join(CASES_DIR, 'signos-consulta-reservado-4.json');

const print = (line: string): void => void process.stdout.write(`${line}\n`);

/** EV-2. The cases are invented: nothing to clear. */
const invented: Pseudonymizer = {
  pseudonymize: ({ text }) =>
    Promise.resolve({ cleared: caseText(text), replacements: [], dateShiftDays: 0 }), // prettier-ignore
};

export function loadConsultationCases(file: string) {
  const content = readFileSync(file, 'utf8');
  const { cases } = casesFileSchema.parse(JSON.parse(content));
  if (new Set(cases.map((item) => item.id)).size !== cases.length) {
    throw new Error(`Casos con id repetido en ${file}`);
  }
  return { cases, sha256: createHash('sha256').update(content).digest('hex') };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== '--'),
    options: {
      falso: { type: 'boolean', default: false },
      sets: { type: 'string', default: 'desarrollo,reservado' },
      lector: { type: 'string', default: 'modelo' },
      'gasto-maximo': { type: 'string', default: '0.20' },
      proveedor: { type: 'string', default: 'gemini' },
      etiqueta: { type: 'string' },
      respuestas: { type: 'string' },
      ids: { type: 'string' },
      ayuda: { type: 'boolean', default: false },
    },
  });
  if (values.ayuda) return print(USAGE);
  const sets = values.sets.split(',');
  const runs: { set: string; item: ConsultationCase; sha256: string }[] = [];
  if (sets.includes('desarrollo')) {
    const { cases, sha256 } = loadConsultationCases(DEVELOPMENT);
    const ids = values.ids?.split(',');
    runs.push(...cases.filter((item) => !ids || ids.includes(item.id)).map((item) => ({ set: 'desarrollo', item, sha256 }))); // prettier-ignore
  }
  for (const [set, file] of [
    ['reservado', RESERVED],
    ['reservado-2', RESERVED_2],
    ['reservado-3', RESERVED_3],
    ['reservado-4', RESERVED_4],
  ] as const) {
    // prettier-ignore
    if (!sets.includes(set)) continue;
    const { cases, sha256 } = loadConsultationCases(file);
    runs.push(...cases.map((item) => ({ set, item, sha256 })));
  }

  const byRules = values.lector === 'reglas';
  const byOracle = values.lector === 'oraculo';
  const byReplay = values.lector === 'repeticion';
  // The oracle reads what each case expects, and a replay what the model said
  // of each one: a reserved set must never meet either.
  if ((byOracle || byReplay) && runs.some((run) => run.set !== 'desarrollo')) throw new Error('--lector oraculo|repeticion: sólo con --sets desarrollo'); // prettier-ignore
  if (values.ids && runs.some((run) => run.set !== 'desarrollo')) throw new Error('--ids: sólo con --sets desarrollo'); // prettier-ignore
  const replayed: Record<string, AnsweredConsultation> = byReplay ? JSON.parse(readFileSync(values.respuestas ?? '', 'utf8')) as Record<string, AnsweredConsultation> : {}; // prettier-ignore
  /** D-286 §9. What the model answered for each development case, to replay without paying again. */
  const answers: Record<string, unknown> = {};
  let llm: LlmClient | null = null;
  let provider = 'reglas';
  if (byOracle) provider = 'oráculo';
  else if (byReplay) provider = 'repetición';
  else if (!byRules && values.falso) {
    const ledger = new FileAiRunStore(mkdtempSync(join(tmpdir(), 'signos-consulta-falso-'))); // prettier-ignore
    llm = clientFor(new DemoLlmProvider(VITALS_DEMO_ANSWERS), { store: ledger, ceilingUsd: 1, timeoutMs: 60_000, clock: () => new Date(), prices: DEMO_PRICES }); // prettier-ignore
    provider = 'demostración';
  } else if (!byRules) {
    const budget = Number(values['gasto-maximo']);
    if (!Number.isFinite(budget) || budget <= 0) throw new Error('--gasto-maximo: un importe en USD'); // prettier-ignore
    const measured = realProviders(process.env).measured.find((each) => each.name === values.proveedor); // prettier-ignore
    if (!measured) throw new Error(`«${values.proveedor}» no tiene clave en el .env de este worktree`); // prettier-ignore
    const ceilingUsd = ceilingFrom(process.env.ASSISTANT_MONTHLY_SPEND_CEILING_USD); // prettier-ignore
    if (ceilingUsd === undefined) throw new Error('Sin ASSISTANT_MONTHLY_SPEND_CEILING_USD no hay ninguna llamada (AS-017)'); // prettier-ignore
    const ledger = new FileAiRunStore(ledgerDirFrom(process.env));
    const before = new ProviderCapStore(ledger, ledger, measured.name, 0, 0).spentByProvider(); // prettier-ignore
    // D-241. D-286 §7 and §9 gave Gemini one dollar more for one branch each
    // (4.39 USD, d96a68b7; 4.48 USD, the reservado-4 run of
    // feat/ia-signos-cobertura); back to the cap since.
    const providerCap = EVAL_PROVIDER_CAP_USD;
    if (before >= providerCap) throw new Error(`${measured.name} ya gastó su tope de ${providerCap} USD (D-241, D-286 §7)`); // prettier-ignore
    const cap = Math.min(before + budget, providerCap);
    const store = new ProviderCapStore(ledger, ledger, measured.name, cap, ceilingUsd); // prettier-ignore
    llm = clientFor(measured, { store, ceilingUsd, timeoutMs: Number(process.env.ASSISTANT_PROVIDER_TIMEOUT_MS) || 60_000, clock: () => new Date() }); // prettier-ignore
    provider = measured.name;
    print(`${measured.name} llevaba ${before.toFixed(3)} USD en el registro; esta corrida, como mucho ${budget.toFixed(2)} USD.`); // prettier-ignore
  }

  const scored: (ScoredConsultation & { set: string })[] = [];
  const failures: Record<string, number> = {};
  let stopped: string | null = null;
  for (const [index, run] of runs.entries()) {
    const lines = heardLinesOf(run.item);
    let reading: ConsultationVitalsProposal | null = null;
    let latencyMs: number | null = null;
    const started = Date.now();
    try {
      const kept = run.set === 'desarrollo' ? (value: unknown) => void (answers[run.item.id] = value) : () => undefined; // prettier-ignore
      reading = byOracle
        ? byTheOracle(run.item, lines)
        : byReplay
          ? replay(replayed[run.item.id], lines)
          : llm
            ? (await readConsultationVitals({ pseudonymizer: invented, llm: keeping(llm, kept) }, { subject: run.item.id, names: [], staff: [], lines })).proposal // prettier-ignore
            : readConsultationByRules(heardSentencesOf(lines));
      latencyMs = Date.now() - started;
    } catch (error) {
      if (error instanceof AssistantSpendingCeilingReachedError) {
        stopped = 'el tope de gasto de la corrida';
        break;
      }
      // A code, never a message: a provider's error can quote the input.
      const code = (error as { code?: string }).code ?? (error as Error).name;
      failures[code] = (failures[code] ?? 0) + 1;
    }
    scored.push({ set: run.set, ...scoreConsultation({ item: run.item, lines, reading, latencyMs }) }); // prettier-ignore
    process.stderr.write(`\r${index + 1}/${runs.length}`);
  }
  process.stderr.write('\n');

  const summaries = Object.fromEntries(
    [...new Set(scored.map((each) => each.set))].map((set) => [set, summariseConsultations(scored.filter((each) => each.set === set))]), // prettier-ignore
  );
  const label = values.etiqueta ?? `d286-signos-consulta-${byRules ? 'reglas' : byOracle ? 'oraculo' : byReplay ? 'repeticion' : values.falso ? 'falso' : provider}`; // prettier-ignore
  const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replace(/[: ]/g, '-'); // prettier-ignore
  const base = join(process.cwd(), 'eval', 'resultados', `${stamp}-${label}`);
  let folder = base;
  for (let n = 2; existsSync(folder); n += 1) folder = `${base}-${n}`;
  mkdirSync(folder, { recursive: true });
  // The reserved set leaves only figures: no id, no detail to tune on.
  const rows = scored.map((each) => (each.set.startsWith('reservado') ? { ...each, id: undefined, detail: undefined } : each)); // prettier-ignore
  const shas = Object.fromEntries([...new Set(runs.map((run) => [run.set, run.sha256] as const))]); // prettier-ignore
  if (Object.keys(answers).length > 0) writeFileSync(join(folder, 'respuestas-desarrollo.json'), `${JSON.stringify(answers, null, 2)}\n`); // prettier-ignore
  writeFileSync(join(folder, 'resultado.json'), `${JSON.stringify({ label, provider, shas, stopped, failures, summaries, scored: rows }, null, 2)}\n`); // prettier-ignore

  for (const [set, summary] of Object.entries(summaries)) {
    const rate =
      summary.expected === 0 ? 0 : summary.proposed / summary.expected;
    print(`${set}: ${summary.cases} consultas · mezclados ${summary.mixed} · elecciones con algo de antes ${summary.mixedChoices} · «Médico» mal puesto ${summary.wrongVoice} · sin respuesta ${summary.failed} · propuestos ${summary.proposed}/${summary.expected} (${(rate * 100).toFixed(1)} %, IC ${(summary.recall.low * 100).toFixed(1)}–${(summary.recall.high * 100).toFixed(1)} %) · repetidos mostrados ${summary.twiceShown}/${summary.twice} · autocorregidos con el último ${summary.correctedRight}/${summary.corrected} · p50 ${summary.p50Ms ?? '—'} ms, p90 ${summary.p90Ms ?? '—'} ms · SC-109 ${passes(summary) ? '✓' : '✗'} · SC-110 ${covers(summary) ? '✓' : '✗'}`); // prettier-ignore
  }
  for (const each of scored) {
    if (each.set === 'desarrollo' && each.detail && each.detail.length > 0) print(`  ${each.id}: ${each.detail.join('; ')}`); // prettier-ignore
  }
  if (Object.keys(failures).length > 0) print(`Sin respuesta, por código: ${JSON.stringify(failures)}`); // prettier-ignore
  if (stopped)
    print(`Detenida por ${stopped}: ${scored.length}/${runs.length}.`);
  print(`→ ${folder}`);
}

/** D-286 §9. The client as it is, keeping what each development case was answered. */
function keeping(llm: LlmClient, kept: (value: unknown) => void): LlmClient {
  return {
    generate: async (request) => {
      const answer = await llm.generate(request);
      kept(answer.value);
      return answer;
    },
  };
}

/** D-286 §9. The server's reading of what the model answered in an earlier run. */
function replay(
  answer: AnsweredConsultation | undefined,
  lines: ReturnType<typeof heardLinesOf>,
): ConsultationVitalsProposal {
  // prettier-ignore
  if (!answer) throw new Error('Sin respuesta guardada para este caso');
  const sentences = heardSentencesOf(lines);
  const { markers } = conversationOf(sentences);
  return readConsultationAnswer({ answer, lines: sentences, markers, restore: (text) => text }); // prettier-ignore
}

/** D-286 §9. The server's reading of what a perfect model would answer. */
function byTheOracle(
  item: ConsultationCase,
  lines: ReturnType<typeof heardLinesOf>,
): ConsultationVitalsProposal {
  const sentences = heardSentencesOf(lines);
  const { markers } = conversationOf(sentences);
  return readConsultationAnswer({ answer: oracleAnswer(item, sentences), lines: sentences, markers, restore: (text) => text }); // prettier-ignore
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); // prettier-ignore
  process.exitCode = 1;
});

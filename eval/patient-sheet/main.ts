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
import { PATIENT_INSTRUCTIONS_PROMPT_VERSION } from '../../src/modules/assistant/application/patient-instructions.prompts.ts';
import type { Pseudonymizer } from '../../src/shared/language-model/pseudonymizer.port.ts';
import { readPatientSheet } from '../../src/modules/assistant/application/read-patient-sheet.ts';
import { AssistantSpendingCeilingReachedError } from '../../src/modules/assistant/domain/assistant.errors.ts';
import type { ProposedSheet } from '../../src/modules/assistant/domain/patient-instructions-reading.ts';
import { DemoLlmProvider } from '../../src/modules/assistant/infrastructure/demo/demo-llm.provider.ts';
import { VITALS_DEMO_ANSWERS } from '../../src/modules/vitals-capture/infrastructure/demo/vitals-demo-answers.ts';
import { DEMO_PRICES } from '../../src/modules/ai-gateway/infrastructure/llm-pricing.ts';
import { PROVIDER_CHAIN } from '../../src/modules/ai-gateway/infrastructure/model-routing.ts';
import { caseText } from '../case-text.ts';
import { CASES_DIR } from '../cases.ts';
import {
  EVAL_PROVIDER_CAP_USD,
  FileAiRunStore,
  ledgerDirFrom,
  ProviderCapStore,
} from '../ledger.ts';
import { ceilingFrom, clientFor, realProviders } from '../providers.ts';

import {
  casesFileSchema,
  passes,
  scoreSheet,
  summariseSheets,
  type ScoredSheet,
} from './score.ts';

export const USAGE = `La hoja para el paciente (D-290, AS-450): SC-112

  pnpm eval:hoja-paciente -- --falso        sin red: el demostrador, para probar el arnés
  pnpm eval:hoja-paciente                   con el principal (PROVIDER_CHAIN[0]), la clave del .env.local de este worktree

Opciones:
  --casos <n>                     sólo los n primeros (una llamada de prueba: --casos 1)
  --gasto-maximo <usd>            lo más que gasta ESTA corrida (por defecto 0,15; D-241)
  --proveedor gemini              el proveedor medido
  --etiqueta <texto>              nombre de la carpeta de resultados`;

export const DEVELOPMENT = join(CASES_DIR, 'hoja-paciente.json');

const print = (line: string): void => void process.stdout.write(`${line}\n`);

/** EV-2. The cases are invented: nothing to clear. */
const invented: Pseudonymizer = {
  pseudonymize: ({ text }) =>
    Promise.resolve({ cleared: caseText(text), replacements: [], dateShiftDays: 0 }), // prettier-ignore
};

function loadSheetCases(file: string) {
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
      casos: { type: 'string' },
      'gasto-maximo': { type: 'string', default: '0.15' },
      proveedor: { type: 'string', default: PROVIDER_CHAIN[0] },
      etiqueta: { type: 'string' },
      ayuda: { type: 'boolean', default: false },
    },
  });
  if (values.ayuda) return print(USAGE);
  const loaded = loadSheetCases(DEVELOPMENT);
  const first = values.casos === undefined ? Infinity : Number(values.casos);
  if (!Number.isInteger(first) && first !== Infinity) throw new Error('--casos espera un número entero: --casos 1'); // prettier-ignore
  if (first < 1) throw new Error('--casos espera al menos 1');
  const cases = loaded.cases.slice(0, first);

  let llm: LlmClient;
  let provider: string;
  if (values.falso) {
    const ledger = new FileAiRunStore(mkdtempSync(join(tmpdir(), 'hoja-paciente-falso-'))); // prettier-ignore
    llm = clientFor(new DemoLlmProvider(VITALS_DEMO_ANSWERS), { store: ledger, ceilingUsd: 1, timeoutMs: 60_000, clock: () => new Date(), prices: DEMO_PRICES }); // prettier-ignore
    provider = 'demostración';
  } else {
    const budget = Number(values['gasto-maximo']);
    if (!Number.isFinite(budget) || budget <= 0) throw new Error('--gasto-maximo: un importe en USD'); // prettier-ignore
    const measured = realProviders(process.env).measured.find((each) => each.name === values.proveedor); // prettier-ignore
    if (!measured) throw new Error(`«${values.proveedor}» no tiene clave en el .env de este worktree`); // prettier-ignore
    const ceilingUsd = ceilingFrom(process.env.ASSISTANT_MONTHLY_SPEND_CEILING_USD); // prettier-ignore
    if (ceilingUsd === undefined) throw new Error('Sin ASSISTANT_MONTHLY_SPEND_CEILING_USD no hay ninguna llamada (AS-017)'); // prettier-ignore
    const ledger = new FileAiRunStore(ledgerDirFrom(process.env));
    const before = new ProviderCapStore(ledger, ledger, measured.name, 0, 0).spentByProvider(); // prettier-ignore
    // D-241. D-290 gave Gemini 4.48 USD in total for ONE run of this harness,
    // shared with `feat/ia-signos-cobertura` (19 calls, 0.038 USD, commit
    // ba483291); back to the cap since.
    const providerCap = EVAL_PROVIDER_CAP_USD;
    if (before >= providerCap) throw new Error(`${measured.name} ya gastó su tope de ${providerCap} USD (D-241, D-290)`); // prettier-ignore
    const cap = Math.min(before + budget, providerCap);
    const store = new ProviderCapStore(ledger, ledger, measured.name, cap, ceilingUsd); // prettier-ignore
    llm = clientFor(measured, { store, ceilingUsd, timeoutMs: Number(process.env.ASSISTANT_PROVIDER_TIMEOUT_MS) || 60_000, clock: () => new Date() }); // prettier-ignore
    provider = measured.name;
    print(`${measured.name} llevaba ${before.toFixed(3)} USD en el registro (tope ${providerCap}); esta corrida, como mucho ${budget.toFixed(2)} USD.`); // prettier-ignore
  }

  const scored: ScoredSheet[] = [];
  const failures: Record<string, number> = {};
  let stopped: string | null = null;
  for (const [index, item] of cases.entries()) {
    let proposed: ProposedSheet | null = null;
    let text = '';
    let latencyMs: number | null = null;
    const started = Date.now();
    try {
      const read = await readPatientSheet({ pseudonymizer: invented, llm }, { source: item.source, subject: item.id, names: [], staff: [] }); // prettier-ignore
      proposed = read.proposed;
      text = read.text;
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
    scored.push(scoreSheet({ item, text, proposed, latencyMs }));
    process.stderr.write(`\r${index + 1}/${cases.length}`);
  }
  process.stderr.write('\n');

  const summary = summariseSheets(scored);
  const label = values.etiqueta ?? `d290-hoja-paciente-${values.falso ? 'falso' : provider}`; // prettier-ignore
  const stamp = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Guayaquil', dateStyle: 'short', timeStyle: 'short' }).format(new Date()).replace(/[: ]/g, '-'); // prettier-ignore
  const base = join(process.cwd(), 'eval', 'resultados', `${stamp}-${label}`);
  let folder = base;
  for (let n = 2; existsSync(folder); n += 1) folder = `${base}-${n}`;
  mkdirSync(folder, { recursive: true });
  const result = { label, provider, promptVersion: PATIENT_INSTRUCTIONS_PROMPT_VERSION, casesSha256: loaded.sha256, stopped, failures, summary, sc112: passes(summary), scored }; // prettier-ignore
  writeFileSync(join(folder, 'resultado.json'), `${JSON.stringify(result, null, 2)}\n`); // prettier-ignore

  const line = `${summary.answered}/${summary.cases} hojas · frases ${summary.sentences} · inventadas ${summary.invented} · con medicamento ${summary.medicine} · propuestas ${summary.kept} · coloquiales ${summary.colloquial} · repetidas exactas ${summary.repeated} · ideas repetidas ${summary.repeatedIdeas} · signos con verbo ${summary.signsWithVerb}/${summary.keptSigns} · líneas de la receta sin cubrir ${summary.uncoveredLines}/${summary.recetaLines} · pierden a dónde ir ${summary.urgencyLost} · sección equivocada ${summary.wrongSection} · p50 ${summary.p50Ms ?? '—'} ms, p90 ${summary.p90Ms ?? '—'} ms · SC-112 ${passes(summary) ? '✓' : '✗'}`; // prettier-ignore
  const details = scored.filter((each) => each.detail.length > 0).map((each) => `- ${each.id}: ${each.detail.join('; ')}`); // prettier-ignore
  writeFileSync(join(folder, 'informe.md'), `# Hoja para el paciente (${label})\n\nProveedor: ${provider} · instrucción ${PATIENT_INSTRUCTIONS_PROMPT_VERSION} · casos ${loaded.sha256.slice(0, 12)}\n\n${line}\n\n${details.join('\n')}\n`); // prettier-ignore
  print(line);
  for (const detail of details) print(`  ${detail}`);
  if (Object.keys(failures).length > 0) print(`Sin respuesta, por código: ${JSON.stringify(failures)}`); // prettier-ignore
  if (stopped) print(`Detenida por ${stopped}: ${scored.length}/${cases.length}.`); // prettier-ignore
  print(`→ ${folder}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`); // prettier-ignore
  process.exitCode = 1;
});

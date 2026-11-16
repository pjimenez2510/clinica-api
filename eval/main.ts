import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { Logger } from '@nestjs/common';

import {
  priceAt,
  worstCaseOf,
} from '../src/modules/assistant/domain/pricing.ts';
import { spendingMonthStart } from '../src/modules/assistant/domain/spending.ts';
import { DEFAULT_MAX_TOKENS } from '../src/modules/assistant/application/llm-client.port.ts';
import { LLM_PRICES } from '../src/modules/assistant/infrastructure/llm-pricing.ts';

import {
  CASES_DIR,
  loadExamCatalogue,
  seededExamCatalogue,
  loadInventedCases,
  readCodiEsp,
  verifyCodiEsp,
} from './cases.ts';
import { loadCatalogues } from './catalogue.ts';
import { FakeWorld } from './fake-world.ts';
import { FileAiRunStore, ledgerDirFrom } from './ledger.ts';
import {
  ceilingFrom,
  clientFor,
  replaying,
  EVAL_CEILING_CAP_USD,
  FAKE_PRICES,
  realProviders,
  SECOND_JUDGE_PRICES,
  secondJudgeFrom,
} from './providers.ts';
import { type RunMetadata, writeResult } from './report.ts';
import {
  type AnyTask,
  type MeasuredProvider,
  runEvaluation,
  TaggingStore,
  type TaskRun,
} from './runner.ts';
import type { EvalCase } from './task.ts';
import { cie10Task, codiEspCases, inventedCie10Cases } from './tasks/cie10.ts';
import { cie10ByProblemTask } from './tasks/cie10-by-problem.ts';
import { JUDGE_PROMPT_VERSION, noteTask } from './tasks/note.ts';
import { prescriptionTask } from './tasks/prescription.ts';
import { draftTask } from './tasks/draft.ts';
import { questionsCases, questionsTask } from './tasks/questions.ts';
import { EVAL_PROVIDER_CAP_USD, ProviderCapStore } from './ledger.ts';
import { ordersFromNoteTask } from './tasks/orders-from-note.ts';
import { loadLibretos } from './libretos/cases.ts';
import { libretosManifest } from './libretos/manifest.ts';
import { appendLibretosReport } from './libretos/report.ts';
import { libretosTask, SECOND_JUDGE_PURPOSE } from './libretos/task.ts';
import {
  CallRecorder,
  fullReview,
  writeFullReview,
} from './libretos/full-review.ts';
import type { Libreto } from './libretos/cases.ts';
import type { LlmClient } from '../src/modules/assistant/application/llm-client.port.ts';
import { prescriptionFromNoteTask } from './tasks/prescription-from-note.ts';
import {
  chartTask,
  prescriptionFieldsTask,
  symptomsTask,
} from './tasks/physician-fill.ts';
import {
  historyProblemsCases,
  historyProblemsTask,
} from './tasks/history-problems.ts';
import { presumptiveTask } from './tasks/presumptive.ts';

export const USAGE = `Arnés de evaluación del asistente (PLAN-ASISTENTE-IA §5, D-239 §5)

  pnpm eval -- --falso                       corrida completa con el proveedor falso, sin red
  pnpm eval -- --codiesp <carpeta train_dev> corrida real con las claves del .env

Opciones:
  --tareas cie10,receta,nota   qué tareas (por defecto, las tres); libretos mide la consulta completa contra el modelo a pelo (AS-331…AS-337); cie10-problema mide D1 (AS-042), problemas-historia mide D1 con y sin el resumen de la historia (AS-547), presuntivo mide el diagnóstico sugerido y sus resultados (AS-601 a AS-604), receta-nota mide D2 (AS-079), borrador mide C2 (AS-098), examenes-nota mide D3 (AS-114), preguntas mide C3 (AS-126), receta-campos, sintomas y ficha miden SC-102 a SC-104 (AS-277)
  --codiesp <carpeta>          CodiEsp train_dev (CC BY 4.0, Zenodo 3837305); sin ella, la CIE-10 usa sólo el set propio
  --muestra <n>                frases de CodiEsp (por defecto 200)
  --casos <n>                  como mucho n casos de cada set propio (por defecto, todos)
  --proveedores <a,b>          filtra gemini, anthropic, openai
  --juez <proveedor>           quién juzga las notas (por defecto anthropic)
  --intentos <n>               peticiones por caso si el proveedor no está disponible (por defecto 3)
  --etiqueta <texto>           nombre de la carpeta del resultado
  --semilla <n>                semilla de la muestra y del bootstrap (por defecto 42)
  --salida <carpeta>           por defecto eval/resultados
  --estimar                    sólo dice cuántas llamadas y el peor caso de gasto, sin llamar
  --tope-proveedor <usd>       lo más que cada proveedor puede llevar gastado en el registro, contando el intento (D-241)
  --set-borrador <nota|reservado|ficha|historia>  casos del borrador y de las preguntas: nota.json (por defecto), nota-reservada.json, que no se usa para ajustar el prompt, nota-ficha.json, consultas cuya ficha registra lo que no se dice (AS-475), o nota-historia.json, consultas cuyo resumen de la historia tiende trampas (AS-547)
  --con-ficha                  el borrador recibe la ficha de cada caso, como en el producto (AS-470); sin la opción, la misma consulta sin ficha
  --con-historia               con --set-borrador historia y en problemas-historia, va además el resumen de la historia (AS-547); sin la opción, la ficha sola
  --libretos L03-hta,L12-certificado  sólo esos libretos (AS-388); un id que no existe para la corrida antes de llamar
  --brazos A,D                 sólo esos brazos (por ejemplo, repetir la línea base A sin pagar otra vez la cadena D)
  --set-libretos <libretos|guiones>  guiones: los nueve guiones de demostración del kit, limpios y con ruido, contra el catálogo de exámenes de la semilla (AS-482)
  --cache <carpeta>            fuera del repositorio: una respuesta ya pagada a la misma petición se lee de allí y no se vuelve a pagar (AS-482)
  --sin-juez                   no llama al juez: los hechos de la nota quedan sin puntuar (AS-482)
  --revision <carpeta>         escribe, fuera del repositorio, cada frase del borrador y cada hecho con el veredicto del juez, para revisarlo a mano; en libretos, además, revision-completa.jsonl (cada llamada con lo enviado y lo respondido, cada intento, lo esperado y cada veredicto) y revision-autor.md
  --juez2 <proveedor>:<modelo> en libretos, un segundo juez con el mismo prompt, sólo como contraste: no cambia ninguna cifra (por ejemplo anthropic:claude-opus-5)
`;

type Env = Record<string, string | undefined>;

/**
 * SC-091. The manual review of the judge is case text: it goes to a folder
 * outside the repository, one JSON line per judged draft, never into the
 * result (EV-7).
 */
/** Whether a folder, or the nearest one of it that exists, is in a git working tree. */
function insideAnyRepository(folder: string): boolean {
  let at = folder;
  while (!existsSync(at) && dirname(at) !== at) at = dirname(at);
  try {
    execFileSync('git', ['-C', at, 'rev-parse', '--show-toplevel'], { stdio: 'ignore' }); // prettier-ignore
    return true;
  } catch {
    return false;
  }
}

/** A folder for case text: never inside the repository, nor any other (EV-7). */
function outsideRepository(option: string, dir: string): string {
  const folder = resolve(dir);
  const inside = relative(process.cwd(), folder);
  if (
    (!inside.startsWith('..') && !inside.startsWith('/')) ||
    insideAnyRepository(folder)
  ) {
    throw new Error(`${option}: la carpeta tiene que estar fuera del repositorio`); // prettier-ignore
  }
  return folder;
}

function reviewWriter(dir: string | undefined, kept?: object[]) {
  if (dir === undefined) return undefined;
  const folder = outsideRepository('--revision', dir);
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'revision.jsonl');
  return (entry: object) => {
    kept?.push(entry);
    appendFileSync(file, `${JSON.stringify(entry)}\n`);
  };
}
type TaskKey =
  | 'cie10'
  | 'cie10-problema'
  | 'receta'
  | 'receta-nota'
  | 'examenes-nota'
  | 'nota'
  | 'borrador'
  | 'preguntas'
  | 'receta-campos'
  | 'sintomas'
  | 'problemas-historia'
  | 'presuntivo'
  | 'ficha'
  | 'libretos';

export interface Dependencies {
  env: Env;
  now: () => Date;
  /** What the author reads in the terminal: counts, figures and paths, never case text. */
  print: (line: string) => void;
  /** Where the ledger lives: the shared one, or a test's own. */
  ledgerDir?: string;
  fetcher?: typeof fetch;
}

function gitCommit(): string {
  try {
    const head = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    const dirty = execFileSync(
      'git',
      ['status', '--porcelain', '--', 'eval', 'src/modules/assistant'],
      {
        encoding: 'utf8',
      },
    ).trim();
    return dirty ? `${head}+cambios` : head;
  } catch {
    return 'desconocido';
  }
}

/** The instant in America/Guayaquil, `2026-10-11 21:50:00`. */
const clinicStamp = (at: Date) =>
  new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Guayaquil',
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(at);

/** A whole number from the command line, or a clear error (`abc` is not 0 cases). */
function positiveInteger(
  name: string,
  value: string,
  { zero = false } = {},
): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < (zero ? 0 : 1)) {
    throw new Error(`${name}: se esperaba un entero ${zero ? '≥ 0' : '> 0'}`);
  }
  return parsed;
}

/** An amount of dollars from the command line, or a clear error. */
function positiveAmount(name: string, value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name}: se esperaba un monto en dólares > 0`);
  }
  return parsed;
}

/** EV-7. The prices the costs were computed with. */
function pricingVersion(): { file: string; sha256: string } {
  const file = join(
    process.cwd(),
    'src/modules/assistant/infrastructure/llm-pricing.json',
  );
  return {
    file: 'llm-pricing.json',
    sha256: createHash('sha256').update(readFileSync(file)).digest('hex'),
  };
}

/** Runs the harness as `pnpm eval` does; answers the folder of the result, or null. */
export async function runFromArgs(
  argv: readonly string[],
  deps: Dependencies,
): Promise<string | null> {
  const { values } = parseArgs({
    args: argv.filter((argument) => argument !== '--'),
    options: {
      falso: { type: 'boolean', default: false },
      tareas: { type: 'string', default: 'cie10,receta,nota' },
      codiesp: { type: 'string' },
      muestra: { type: 'string', default: '200' },
      casos: { type: 'string' },
      proveedores: { type: 'string' },
      juez: { type: 'string', default: 'anthropic' },
      intentos: { type: 'string', default: '3' },
      etiqueta: { type: 'string' },
      semilla: { type: 'string', default: '42' },
      salida: {
        type: 'string',
        default: join(process.cwd(), 'eval', 'resultados'),
      },
      estimar: { type: 'boolean', default: false },
      'tope-proveedor': { type: 'string' },
      'set-borrador': { type: 'string', default: 'nota' },
      'con-ficha': { type: 'boolean', default: false },
      'con-historia': { type: 'boolean', default: false },
      revision: { type: 'string' },
      brazos: { type: 'string' },
      libretos: { type: 'string' },
      'set-libretos': { type: 'string', default: 'libretos' },
      'sin-juez': { type: 'boolean', default: false },
      juez2: { type: 'string' },
      cache: { type: 'string' },
      ayuda: { type: 'boolean', default: false },
    },
  });
  if (values.ayuda) {
    deps.print(USAGE);
    return null;
  }
  const seed = positiveInteger('--semilla', values.semilla, { zero: true });
  const tries = positiveInteger('--intentos', values.intentos);
  const sample = positiveInteger('--muestra', values.muestra);
  const label = values.etiqueta ?? (values.falso ? 'falso' : 'real');
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(label)) {
    throw new Error('--etiqueta: sólo minúsculas, cifras y guiones');
  }
  const wanted = values.tareas.split(',').map((t) => t.trim()) as TaskKey[];
  const unknown = wanted.filter(
    (t) =>
      ![
        'cie10',
        'cie10-problema',
        'receta',
        'receta-nota',
        'examenes-nota',
        'nota',
        'borrador',
        'preguntas',
        'receta-campos',
        'sintomas',
        'problemas-historia',
        'presuntivo',
        'ficha',
        'libretos',
      ].includes(t),
  );
  if (unknown.length > 0)
    throw new Error(`Tarea desconocida: ${unknown.join(', ')}`);
  const limit =
    values.casos === undefined
      ? Infinity
      : positiveInteger('--casos', values.casos);
  const startedAt = deps.now();

  // EV-1. Cases first: a case outside the rules stops the run before a call is built.
  const catalogues = loadCatalogues();
  const invented = loadInventedCases(CASES_DIR);
  // EV-1. CodiEsp by its content, not by its file names.
  const codiesp = values.codiesp
    ? verifyCodiEsp(readCodiEsp(values.codiesp))
    : null;
  const sampled = codiesp
    ? codiEspCases(codiesp.rows, catalogues.cie10, {
        sample,
        seed,
      })
    : null;

  const tasks: TaskRun[] = [];
  const casesMeta: RunMetadata['cases'] = [];
  const casesById = new Map<string, EvalCase>();
  const add = (task: AnyTask, cases: readonly EvalCase[]) => {
    tasks.push({ task, cases });
    for (const item of cases) casesById.set(item.id, item);
  };
  if (wanted.includes('cie10')) {
    const own = inventedCie10Cases(invented.cie10.cases.slice(0, limit));
    add(cie10Task(catalogues), [...own, ...(sampled?.cases ?? [])]);
    casesMeta.push({
      task: 'cie10',
      source: 'cie10-propios.json',
      sha256: invented.cie10.sha256,
      n: own.length,
    });
    if (codiesp && sampled) {
      casesMeta.push({
        task: 'cie10',
        source: 'CodiEsp',
        sha256: codiesp.sha256,
        n: sampled.cases.length,
      });
    }
  }
  // AS-042 (D1). The product's prompt and barrier against the baseline, on
  // the same cases as `cie10`; the baseline counts within each source.
  if (wanted.includes('cie10-problema')) {
    const own = inventedCie10Cases(invented.cie10.cases.slice(0, limit));
    const fromCodiEsp = sampled?.cases ?? [];
    const task = cie10ByProblemTask(
      catalogues,
      [...own, ...fromCodiEsp],
      codiesp?.rows ?? [],
    );
    add(task, [...own, ...fromCodiEsp]);
    casesMeta.push({
      task: 'cie10-problema',
      source: 'cie10-propios.json',
      sha256: invented.cie10.sha256,
      n: own.length,
    });
    if (codiesp && sampled) {
      casesMeta.push({
        task: 'cie10-problema',
        source: 'CodiEsp',
        sha256: codiesp.sha256,
        n: fromCodiEsp.length,
      });
    }
  }
  if (wanted.includes('receta')) {
    const own = invented.prescription.cases.slice(0, limit);
    add(prescriptionTask(catalogues), own);
    casesMeta.push({
      task: 'prescription',
      source: 'receta.json',
      sha256: invented.prescription.sha256,
      n: own.length,
    });
  }
  // AS-079 (D2). The product's two calls, search and barriers, over notes.
  if (wanted.includes('receta-nota')) {
    const own = invented.prescriptionNote.cases.slice(0, limit);
    add(prescriptionFromNoteTask(catalogues), own);
    casesMeta.push({
      task: 'receta-nota',
      source: 'receta-notas.json',
      sha256: invented.prescriptionNote.sha256,
      n: own.length,
    });
  }
  // AS-277 (SC-102 to SC-104). What the author asked on 13-10-2026.
  if (wanted.includes('receta-campos')) {
    const own = invented.prescriptionFields.cases.slice(0, limit);
    add(prescriptionFieldsTask(catalogues), own);
    casesMeta.push({ task: 'receta-campos', source: 'receta-campos.json', sha256: invented.prescriptionFields.sha256, n: own.length }); // prettier-ignore
  }
  if (wanted.includes('sintomas')) {
    const own = invented.symptoms.cases.slice(0, limit);
    add(symptomsTask(catalogues), own);
    casesMeta.push({ task: 'sintomas', source: 'sintomas.json', sha256: invented.symptoms.sha256, n: own.length }); // prettier-ignore
  }
  if (wanted.includes('ficha')) {
    const own = invented.chart.cases.slice(0, limit);
    add(chartTask(), own);
    casesMeta.push({ task: 'ficha', source: 'ficha.json', sha256: invented.chart.sha256, n: own.length }); // prettier-ignore
  }
  // AS-114 (D3). The product's call and barriers over notes and talk.
  if (wanted.includes('examenes-nota')) {
    const own = invented.examNote.cases.slice(0, limit);
    const exams = loadExamCatalogue(CASES_DIR);
    add(ordersFromNoteTask(exams.exams), own);
    casesMeta.push({
      task: 'examenes-nota',
      source: 'examenes-notas.json',
      sha256: invented.examNote.sha256,
      n: own.length,
    });
    casesMeta.push({
      task: 'examenes-nota',
      source: 'catalogo-examenes.json',
      sha256: exams.sha256,
      n: exams.exams.length,
    });
  }
  if (wanted.includes('nota')) {
    const own = invented.note.cases.slice(0, limit);
    add(noteTask(), own);
    casesMeta.push({
      task: 'note',
      source: 'nota.json',
      sha256: invented.note.sha256,
      n: own.length,
    });
  }

  // AS-098 (C2). The product's writer on the same invented consultations,
  // or on the held-out ones the prompt was never tuned on (SC-091).
  if (wanted.includes('borrador')) {
    const sets = {
      nota: [invented.note, 'nota.json'],
      reservado: [invented.noteHeldOut, 'nota-reservada.json'],
      // AS-475. With and without `--con-ficha`, the same consultations.
      ficha: [invented.noteChart, 'nota-ficha.json'],
      // AS-547. With and without `--con-historia`; the chart goes in both.
      historia: [invented.noteHistory, 'nota-historia.json'],
    } as const;
    const chosen = sets[values['set-borrador'] as keyof typeof sets] as (typeof sets)[keyof typeof sets] | undefined; // prettier-ignore
    if (!chosen) throw new Error('--set-borrador: nota, reservado, ficha o historia'); // prettier-ignore
    const [set, source] = chosen;
    const own = set.cases.slice(0, limit);
    const history = values['set-borrador'] === 'historia' ? (values['con-historia'] ? 'with' : 'without') : undefined; // prettier-ignore
    add(draftTask(catalogues, { review: reviewWriter(values.revision), withChart: values['con-ficha'], history }), own); // prettier-ignore
    casesMeta.push({
      task: 'draft',
      source: history === 'with' ? `${source} con historia` : values['con-ficha'] || history ? `${source} con ficha` : source, // prettier-ignore
      sha256: set.sha256,
      n: own.length,
    });
  }

  // AS-547 (D1). Today's note of the same consultations, with the earlier
  // diagnoses in both arms and the summary only with `--con-historia`.
  if (wanted.includes('problemas-historia')) {
    const own = historyProblemsCases(invented.noteHistory.cases).slice(0, limit); // prettier-ignore
    add(historyProblemsTask({ withHistory: values['con-historia'] }), own);
    casesMeta.push({
      task: 'problemas-historia',
      source: values['con-historia'] ? 'nota-historia.json con historia' : 'nota-historia.json', // prettier-ignore
      sha256: invented.noteHistory.sha256,
      n: own.length,
    });
  }

  // AS-601 to AS-604 (D-350). Notes with no impression, and their results.
  if (wanted.includes('presuntivo')) {
    const own = invented.presumptive.cases.slice(0, limit);
    add(presumptiveTask(), own);
    casesMeta.push({ task: 'presuntivo', source: 'diagnostico-presuntivo.json', sha256: invented.presumptive.sha256, n: own.length }); // prettier-ignore
  }

  // AS-126 (C3). The product's review on the same consultations, each with
  // the note empty and with its reference note written (SC-093).
  if (wanted.includes('preguntas')) {
    const heldOut = values['set-borrador'] === 'reservado';
    if (!heldOut && values['set-borrador'] !== 'nota') {
      throw new Error('--set-borrador: nota o reservado');
    }
    const set = heldOut ? invented.noteHeldOut : invented.note;
    const own = questionsCases(set.cases.slice(0, limit));
    add(questionsTask(catalogues, { review: reviewWriter(values.revision) }), own); // prettier-ignore
    casesMeta.push({
      task: 'questions',
      source: heldOut ? 'nota-reservada.json' : 'nota.json',
      sha256: set.sha256,
      n: own.length,
    });
  }

  // AS-331 to AS-337. The whole consultation on the libretos, against the baseline.
  // bateria-final T1. What the libretos wrote for a person, kept for the full review.
  const reviewed: object[] = [];
  let libretosSet: readonly Libreto[] = [];
  if (wanted.includes('libretos')) {
    // AS-482. The guiones of the kit, against the catalogue the clinic's seed gives.
    const guiones = values['set-libretos'] === 'guiones';
    if (!guiones && values['set-libretos'] !== 'libretos') throw new Error('--set-libretos: libretos o guiones'); // prettier-ignore
    const exams = guiones
      ? seededExamCatalogue()
      : loadExamCatalogue(CASES_DIR);
    const set = loadLibretos(catalogues, exams.exams, guiones ? join(CASES_DIR, 'guiones') : undefined); // prettier-ignore
    // AS-388. Only the libretos asked for; an unknown one stops before any call.
    const only = values.libretos?.split(',').map((id) => id.trim()).filter(Boolean); // prettier-ignore
    const missing = only?.filter((id) => !set.libretos.some((each) => each.id === id)) ?? []; // prettier-ignore
    if (only?.length === 0)
      throw new Error('--libretos: diga al menos un libreto (L03-hta,…)');
    if (missing.length > 0) throw new Error(`--libretos: no existe ${missing.join(', ')}`); // prettier-ignore
    const own = set.libretos.filter((each) => only === undefined || only.includes(each.id)).slice(0, limit); // prettier-ignore
    // bateria-final M-5. A run's review never mixes with an earlier one's.
    if (values.revision !== undefined && !values.estimar && existsSync(join(resolve(values.revision), 'revision.jsonl'))) throw new Error('--revision: la carpeta ya tiene una revisión; use otra vacía'); // prettier-ignore
    add(libretosTask(catalogues, exams.exams, { review: reviewWriter(values.revision, reviewed) }), own); // prettier-ignore
    libretosSet = own;
    casesMeta.push({ task: 'libretos', source: guiones ? 'guiones/' : 'libretos/', sha256: set.sha256, n: own.length }); // prettier-ignore
    casesMeta.push({ task: 'libretos', source: guiones ? 'prisma/seed-billing.mts' : 'catalogo-examenes.json', sha256: exams.sha256, n: exams.exams.length }); // prettier-ignore
  }

  // Only the arms asked for: a task keeps its own order among them.
  if (values.brazos !== undefined) {
    const arms = values.brazos.split(',').map((arm) => arm.trim());
    if (arms.some((arm) => arm !== 'A' && arm !== 'D')) throw new Error('--brazos: A, D o A,D'); // prettier-ignore
    for (const run of tasks) run.task = { ...run.task, arms: run.task.arms.filter((arm) => arms.includes(arm)) }; // prettier-ignore
  }

  // EV-3. Providers: the fake world, or the real chain behind its switch.
  const world = values.falso
    ? new FakeWorld(catalogues, seed, startedAt)
    : null;
  // The fake spends fake money: in a ledger of its own, never against the real ceiling.
  const ledgerDir = deps.ledgerDir ?? ledgerDirFrom(deps.env);
  const ledger = new FileAiRunStore(world ? join(ledgerDir, 'falso') : ledgerDir); // prettier-ignore
  const store = new TaggingStore(ledger);
  const clock = world?.clock ?? deps.now;
  const ceilingUsd = values.falso
    ? EVAL_CEILING_CAP_USD
    : ceilingFrom(deps.env.ASSISTANT_MONTHLY_SPEND_CEILING_USD);
  const timeoutMs = Number(deps.env.ASSISTANT_PROVIDER_TIMEOUT_MS) || 60_000;
  const filter = values.proveedores?.split(',').map((p) => p.trim());
  const built = world
    ? {
        measured: (['gemini', 'anthropic', 'openai'] as const).map((n) =>
          world.provider(n),
        ),
        withoutKey: [] as string[],
      }
    : realProviders(deps.env, deps.fetcher);
  const measured = built.measured.filter(
    (p) => !filter || filter.includes(p.name),
  );
  if (measured.length === 0) throw new Error('Ningún proveedor que medir');
  // D-241 (author, 12-10-2026): 2 USD per provider IN TOTAL across every
  // delivery, in the shared ledger. A real run always has it; the flag only
  // lowers or raises it on purpose.
  const providerCap =
    values['tope-proveedor'] !== undefined
      ? positiveAmount('--tope-proveedor', values['tope-proveedor'])
      : world
        ? undefined
        : EVAL_PROVIDER_CAP_USD;
  // AS-098, D-241. Each provider's client checks its own total in the
  // shared ledger besides the month's ceiling.
  const optionsFor = (name: string) => ({
    store:
      providerCap === undefined || ceilingUsd === undefined
        ? store
        : new ProviderCapStore(store, ledger, name, providerCap, ceilingUsd),
    ceilingUsd,
    timeoutMs,
    clock,
  });
  // bateria-final T1. Every call of the libretos, as sent and as answered, for the full review.
  const recorder = values.revision !== undefined && wanted.includes('libretos') ? new CallRecorder(() => store.current, clock) : null; // prettier-ignore
  const recorded = (client: LlmClient) => recorder?.wrap(client) ?? client;
  const providers: MeasuredProvider[] = measured.map((provider) => ({
    name: provider.name,
    model: provider.modelFor('quality'),
    client: recorded(values.cache === undefined ? clientFor(provider, optionsFor(provider.name)) : replaying(clientFor(provider, optionsFor(provider.name)), provider.modelFor('quality'), outsideRepository('--cache', values.cache))), // prettier-ignore
  }));
  // AS-482. `--sin-juez`: the facts are left unscored, and no judge is paid.
  const judgeProvider = values['sin-juez']
    ? undefined
    : world
      ? world.judge()
      : built.measured.find((p) => p.name === values.juez);
  if (
    !values['sin-juez'] &&
    (wanted.includes('nota') ||
      wanted.includes('borrador') ||
      wanted.includes('libretos')) && // prettier-ignore
    !judgeProvider
  ) {
    throw new Error(
      `El juez «${values.juez}» no tiene clave: elija otro con --juez`,
    );
  }
  const judge: MeasuredProvider | null = judgeProvider
    ? {
        name: judgeProvider.name,
        model: judgeProvider.modelFor('quality'),
        client: recorded(clientFor(judgeProvider, optionsFor(judgeProvider.name))), // prettier-ignore
      }
    : null;
  // bateria-final T2. The second judge: only the libretos, only with the first.
  if (values.juez2 !== undefined && (!wanted.includes('libretos') || judge === null)) throw new Error('--juez2: sólo en libretos y con el juez principal'); // prettier-ignore
  // bateria-final I-1. In the fake, the second judge draws from its own world: the first's chance and clock stay as without it.
  const secondWorld = world !== null && values.juez2 !== undefined ? new FakeWorld(catalogues, seed + 1, startedAt) : null; // prettier-ignore
  const secondJudgeProvider = values.juez2 === undefined ? null : secondWorld !== null ? secondWorld.judge() : secondJudgeFrom(values.juez2, deps.env); // prettier-ignore
  const secondJudge: MeasuredProvider | null = secondJudgeProvider
    ? {
        name: secondJudgeProvider.name,
        model: secondJudgeProvider.modelFor('quality'),
        client: recorded(clientFor(secondJudgeProvider, { ...optionsFor(secondJudgeProvider.name), prices: [...LLM_PRICES, ...FAKE_PRICES, ...SECOND_JUDGE_PRICES] })), // prettier-ignore
      }
    : null;

  // The worst the run can cost, before any call (AS-017 counts each attempt the same way).
  const prices = [...LLM_PRICES, ...FAKE_PRICES, ...SECOND_JUDGE_PRICES];
  let calls = 0;
  let worst = 0;
  for (const { task, cases } of tasks) {
    for (const item of cases) {
      for (const arm of task.arms) {
        const request = task.request(item, arm);
        // The note is judged once per provider that wrote one.
        const judged = task.name === 'note' || task.name === 'draft' || task.name === 'libretos'; // prettier-ignore
        const judging = judged && judge ? providers.flatMap(() => (secondJudge ? [judge, secondJudge] : [judge])) : []; // prettier-ignore
        // AS-331. A task that runs a chain says each request; else each call is `request`.
        const own = task.estimateRequests?.(item, arm) ?? Array.from({ length: task.callsPerAnswer ?? 1 }, () => request); // prettier-ignore
        const asked = [
          ...providers.flatMap((p) => own.map((each) => ({ p, each }))),
          // The judge reads the whole conversation and the note: the largest request, as a bound.
          ...judging.map((p) => ({ p, each: own.reduce((big, each) => (each.prompt.length + (each.maxTokens ?? 0) * 4 > big.prompt.length + (big.maxTokens ?? 0) * 4 ? each : big), request) })), // prettier-ignore
        ];
        for (const { p, each } of asked) {
          const price = priceAt(prices, p.model, clock());
          calls += 1;
          if (price) {
            worst += worstCaseOf(
              {
                system: each.system,
                prompt: each.prompt,
                maxTokens: each.maxTokens ?? DEFAULT_MAX_TOKENS,
              },
              price,
            );
          }
        }
      }
    }
  }
  const spent = await store.spentSince(spendingMonthStart(clock()));
  deps.print(
    `${calls} llamadas (sin reintentos); peor caso ${worst.toFixed(2)} USD; techo ${ceilingUsd ?? 'ninguno'} USD al mes; gastado este mes en el registro del arnés: ${spent.toFixed(2)} USD`,
  );
  if (values.estimar) return null;

  const outcome = await runEvaluation({
    tasks,
    providers,
    judge,
    secondJudge,
    store,
    tries,
    backoffMs: 2_000,
    beforeCall:
      world === null
        ? undefined
        : (key, item) => {
            world.beforeCall(key, item);
            secondWorld?.beforeCall(key, item);
          },
    sleep: world?.sleep,
    log: deps.print,
  });

  const meta: RunMetadata = {
    label,
    // A versioned result names no local account: the home folder as «~».
    ledger: world
      ? 'propio de la corrida falsa'
      : ledgerDir.replace(homedir(), '~'),
    fake: world !== null,
    startedAt: clinicStamp(startedAt),
    finishedAt: clinicStamp(deps.now()),
    commit: gitCommit(),
    seed,
    ceilingUsd,
    providers: providers.map(({ name, model }) => ({ name, model })),
    withoutKey: built.withoutKey,
    judge:
      judge &&
      (wanted.includes('nota') ||
        wanted.includes('borrador') ||
        wanted.includes('libretos'))
        ? {
            name: judge.name,
            model: judge.model,
            promptVersion: JUDGE_PROMPT_VERSION,
          }
        : null,
    tasks: tasks.map(({ task }) => ({
      name: task.name,
      promptVersions: { ...task.promptVersions },
    })),
    catalogues: [...catalogues.versions, pricingVersion()],
    cases: casesMeta,
    codiesp:
      codiesp && sampled
        ? {
            sha256: codiesp.sha256,
            rows: sampled.total,
            withoutEquivalent: sampled.withoutEquivalent,
            sample: sampled.cases.length,
          }
        : null,
  };
  const folder = writeResult(
    values.salida,
    meta,
    outcome,
    tasks.map((t) => t.task),
    casesById,
  );
  if (wanted.includes('libretos')) {
    const run = tasks.find(({ task }) => task.name === 'libretos')!;
    const judges = { main: judge === null ? 'ninguno' : `${judge.name} ${judge.model}`, second: secondJudge === null ? null : `${secondJudge.name} ${secondJudge.model}` }; // prettier-ignore
    appendLibretosReport(folder, outcome, providers.map(({ name }) => name), { ...libretosManifest({ meta, task: run.task, cases: run.cases, providerCap }), juez2: secondJudge === null ? null : { name: secondJudge.name, model: secondJudge.model, promptVersion: JUDGE_PROMPT_VERSION, proposito: SECOND_JUDGE_PURPOSE, max_tokens: 2_000, nota: 'el mismo prompt del juez principal; no cambia ninguna cifra, sólo se compara' } }, judges); // prettier-ignore
    // bateria-final T1 and T4. Outside the repository, with the review.
    if (recorder !== null && values.revision !== undefined) {
      writeFullReview(resolve(values.revision), fullReview({ libretos: libretosSet, outcome, calls: recorder.calls, entries: reviewed }), recorder.instructions, judges); // prettier-ignore
    }
  }
  deps.print(`Resultado en ${folder}`);
  return folder;
}

// Run only as the entry point (`pnpm eval`), not when a test imports it.
if (process.argv[1]?.endsWith(join('eval', 'main.ts'))) {
  // The routing warns on every unavailable attempt; the report counts them all.
  Logger.overrideLogger(['error']);
  runFromArgs(process.argv.slice(2), {
    env: process.env,
    now: () => new Date(),
    print: (line) => process.stdout.write(`${line}\n`),
  }).catch((error: unknown) => {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  });
}

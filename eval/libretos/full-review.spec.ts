import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CASES_DIR, loadExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';
import { runFromArgs } from '../main.ts';
import type { Attempt } from '../runner.ts';
import type { Ask } from '../task.ts';

import { loadLibretos } from './cases.ts';
import {
  type FullReviewLine,
  forTheAuthor,
  renderForTheAuthor,
} from './full-review.ts';
import { cohenKappa, proposalTimes } from './report.ts';
import { z } from 'zod';
import { FakeLlmProvider } from '../../src/modules/ai-gateway/infrastructure/fake-llm.provider.ts';
import { FileAiRunStore } from '../ledger.ts';
import { clientFor } from '../providers.ts';
import { runEvaluation, TaggingStore } from '../runner.ts';
import type { EvalTask } from '../task.ts';
import { libretosTask, SECOND_JUDGE_PURPOSE } from './task.ts';

const scratch = (name: string) => mkdtempSync(join(tmpdir(), `eval-${name}-`));
const catalogues = loadCatalogues();
const exams = loadExamCatalogue(CASES_DIR).exams;
const libretos = loadLibretos(catalogues, exams).libretos;

afterEach(() => vi.restoreAllMocks());

/** A fake run of the libretos with the full review and the second judge. */
async function fakeRun(extra: string[] = []) {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const review = join(scratch('review'), 'revision');
  const lines: string[] = [];
  const folder = await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '2', '--revision', review, '--salida', scratch('out'), ...extra], { env: {}, now: () => new Date(), print: (line) => lines.push(line), ledgerDir: scratch('ledger') }); // prettier-ignore
  expect(fetchSpy).not.toHaveBeenCalled();
  const read = (name: string) => readFileSync(join(review, name), 'utf8');
  const full = read('revision-completa.jsonl').trim().split('\n').map((line) => JSON.parse(line) as FullReviewLine); // prettier-ignore
  return {
    full,
    author: read('revision-autor.md'),
    instructions: JSON.parse(read('instrucciones.json')) as Record<string, string>, // prettier-ignore
    report: readFileSync(join(folder!, 'informe.md'), 'utf8'),
    result: readFileSync(join(folder!, 'resultado.json'), 'utf8'),
    manifest: JSON.parse(readFileSync(join(folder!, 'manifiesto.json'), 'utf8')) as { juez2: { model: string; promptVersion: string } | null }, // prettier-ignore
    lines,
  };
}

describe('bateria-final la medición final guarda todo', () => {
  it('T1 una línea por libreto × proveedor × brazo con lo enviado, lo respondido, cada intento, lo esperado y cada veredicto', async () => {
    const { full, instructions } = await fakeRun(['--juez2', 'anthropic:claude-opus-5']); // prettier-ignore
    expect(full).toHaveLength(2 * 3 * 2);
    expect(new Set(full.map((line) => `${line.id}·${line.provider}·${line.arm}`)).size).toBe(full.length); // prettier-ignore
    for (const line of full) {
      const libreto = libretos.find((each) => each.id === line.id)!;
      // The libreto as sent, with who speaks, and what is expected of it.
      expect(line.consultation).toHaveLength(libreto.consultation.length);
      expect(line.consultation[0]).toMatch(/^(Médico|Paciente|Enfermería|Acompañante): /); // prettier-ignore
      expect(line.expected).toEqual(libreto.expected);
      // Every call: the request as sent and its answer as read, with its instructions kept once.
      for (const call of line.calls) {
        expect(instructions[call.system]).toBeTypeOf('string');
        expect(call.prompt.length).toBeGreaterThan(0);
        expect(call.failure === null ? call.answer : null).not.toBeUndefined();
      }
      // Every attempt of the ledger is a call recorded, the judges' included.
      expect(line.attempts.length).toBe(line.calls.length);
      if (!line.answered) continue;
      expect(line.calls.some((call) => call.role === 'judge')).toBe(true);
      expect(line.calls.some((call) => call.role === 'judge-2' && call.purpose === SECOND_JUDGE_PURPOSE)).toBe(true); // prettier-ignore
      expect(line.judges.main?.facts).toHaveLength(libreto.expected.facts.length); // prettier-ignore
      expect(line.judges.second?.facts).toHaveLength(libreto.expected.facts.length); // prettier-ignore
      if (line.arm === 'A') {
        expect(line.calls.find((call) => call.role === 'answer' && call.failure === null)!.answer).toHaveProperty('note'); // prettier-ignore
        continue;
      }
      // D: the chain's reading, with the codes written and discarded and the receta's candidates and choice.
      expect(line.reading).toMatchObject({ provider: line.provider, arm: 'D' });
      expect(line.reading!.coding).toBeInstanceOf(Array);
      expect(line.reading!.prescriptionRead).toBeInstanceOf(Array);
      for (const each of line.reading!.coding as {
        written: string[];
        shown: string[];
        discarded: string[];
      }[]) {
        // prettier-ignore
        expect(each.discarded.every((code) => each.written.includes(code))).toBe(true); // prettier-ignore
      }
    }
  });

  it('T1 EV-7 el resultado y el informe siguen sin ninguna línea de los libretos', async () => {
    const { result, report } = await fakeRun(['--juez2', 'anthropic:claude-opus-5']); // prettier-ignore
    for (const libreto of libretos.slice(0, 2)) {
      for (const line of [...libreto.preparation, ...libreto.consultation]) {
        expect(result).not.toContain(line.text);
        expect(report).not.toContain(line.text);
      }
      for (const fact of libreto.expected.facts) expect(report).not.toContain(fact.fact); // prettier-ignore
    }
  });

  it('T2 el segundo juez lee lo mismo que el primero y no cambia ninguna cifra', async () => {
    const [libreto] = libretos;
    const task = libretosTask(catalogues, exams);
    const answer = { note: { motivo: 'Ardor al orinar.', enfermedad_actual: 'Desde hace tres días.', antecedentes: '', examen_fisico: '', plan: 'Tomar agua.' }, vitals: [], diagnoses: [], prescription: [], exams: [], certificate: { given: false, restDays: 0 }, allergies: [], noKnownAllergies: false, history: [] }; // prettier-ignore
    const asked: { purpose: string; prompt: string }[] = [];
    const judgeSaying =
      (yes: boolean): Ask =>
      (request) => {
        asked.push({ purpose: request.purpose, prompt: request.prompt });
        const facts = libreto!.expected.facts.map((_, i) => ({ n: i + 1, present: yes })); // prettier-ignore
        return Promise.resolve({ facts, segments: Array.from({ length: 3 }, (_, i) => ({ n: i + 1, supported: yes })) } as never); // prettier-ignore
      };
    const alone = await task.evaluate(libreto!, 'A', answer, judgeSaying(true));
    const contrasted = await task.evaluate(libreto!, 'A', answer, judgeSaying(true), undefined, 'gemini', judgeSaying(false)); // prettier-ignore
    expect(contrasted.scores).toEqual(alone.scores);
    expect(asked.map((each) => each.purpose)).toEqual(['eval-juez', 'eval-juez', SECOND_JUDGE_PURPOSE]); // prettier-ignore
    expect(asked[2]!.prompt).toBe(asked[1]!.prompt);
    const judges = (contrasted.shown as { judges: { main: { present: boolean[] }; second: { present: boolean[] }; secondScores: { withError: number } } }).judges; // prettier-ignore
    expect(judges.main.present.every(Boolean)).toBe(true);
    expect(judges.second.present.some(Boolean)).toBe(false);
    expect(judges.secondScores.withError).toBe(1);
    expect((alone.shown as Record<string, unknown>).judges).toBeUndefined();
  });

  it('T2 el informe compara los jueces, el manifiesto nombra al segundo y la estimación lo cuenta', async () => {
    const { report, manifest } = await fakeRun(['--juez2', 'anthropic:claude-opus-5']); // prettier-ignore
    expect(report).toContain('## Acuerdo entre jueces');
    expect(report).toMatch(/\| gemini \| D \| \d+ \| \d+ \| \d+\/\d+/);
    expect(report).toContain(`| ${SECOND_JUDGE_PURPOSE} |`);
    expect(manifest.juez2).toMatchObject({ promptVersion: 'juez-nota-v2' });
    const estimate = async (extra: string[]) => {
      const lines: string[] = [];
      await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '2', '--estimar', ...extra], { env: {}, now: () => new Date(), print: (line) => lines.push(line), ledgerDir: scratch('ledger') }); // prettier-ignore
      return Number(/^(\d+) llamadas/.exec(lines[0]!)![1]);
    };
    // One more judging per provider, arm and libreto.
    expect(await estimate(['--juez2', 'anthropic:claude-opus-5'])).toBe((await estimate([])) + 2 * 2 * 3); // prettier-ignore
    const { report: plain } = await fakeRun();
    expect(plain).not.toContain('## Acuerdo entre jueces');
  });

  it('T2 --juez2 pide un modelo con precio, y sólo en libretos con el juez principal', async () => {
    const run = (args: string[]) => runFromArgs(['--falso', '--estimar', ...args], { env: {}, now: () => new Date(), print: () => undefined, ledgerDir: scratch('ledger') }); // prettier-ignore
    await expect(run(['--tareas', 'libretos', '--sin-juez', '--juez2', 'anthropic:claude-opus-5'])).rejects.toThrow('--juez2'); // prettier-ignore
    await expect(run(['--tareas', 'nota', '--juez2', 'anthropic:claude-opus-5'])).rejects.toThrow('--juez2'); // prettier-ignore
    await expect(runFromArgs(['--tareas', 'libretos', '--estimar', '--juez2', 'anthropic:modelo-sin-precio'], { env: { ASSISTANT_ALLOW_REMOTE: 'true', ASSISTANT_ANTHROPIC_API_KEY: 'k' }, now: () => new Date(), print: () => undefined, ledgerDir: scratch('ledger') })).rejects.toThrow('no tiene precio'); // prettier-ignore
  });

  it('T3 el tiempo por propuesta da las cifras de E-092 sobre la batería del 09-11', () => {
    const { attempts } = JSON.parse(readFileSync(join(process.cwd(), 'eval/resultados/2026-11-09-01-56-libretos-esperado-2-0911/resultado.json'), 'utf8')) as { attempts: Attempt[] }; // prettier-ignore
    const rows = proposalTimes(attempts.filter((a) => a.task === 'libretos'), ['gemini', 'anthropic', 'openai']); // prettier-ignore
    // E-092-tiempo-por-propuesta/resultado.txt, computed by calculo.py.
    expect(rows).toContain('| gemini | Diagnósticos | 25 | 4.9 s | 7.2 s | 8.6 s | 10 |'); // prettier-ignore
    expect(rows).toContain('| gemini | Receta | 25 | 6.1 s | 7.4 s | 9.4 s | 24 |'); // prettier-ignore
    expect(rows).toContain('| anthropic | Diagnósticos | 25 | 3.4 s | 4.6 s | 4.7 s | 0 |'); // prettier-ignore
    expect(rows).toContain('| anthropic | Receta | 25 | 5.0 s | 6.5 s | 10.5 s | 13 |'); // prettier-ignore
    expect(rows).toContain('| openai | Diagnósticos | 25 | 4.9 s | 7.6 s | 10.9 s | 12 |'); // prettier-ignore
    expect(rows).toContain('| openai | Receta | 25 | 5.1 s | 5.9 s | 9.0 s | 14 |'); // prettier-ignore
  });

  it('T2 κ de Cohen: 1 con acuerdo total, 0 con el acuerdo del azar', () => {
    expect(cohenKappa([[true, true], [false, false]])).toBe(1); // prettier-ignore
    expect(cohenKappa([[true, true], [true, false], [false, true], [false, false]])).toBe(0); // prettier-ignore
    expect(cohenKappa([[true, true]])).toBeNull();
  });

  it('T4 revision-autor.md: D marcada por cualquiera de los dos jueces, A solo con error grave; sin abrir un JSON', async () => {
    const line = (arm: 'A' | 'D', main: boolean, second: boolean, grave: number): FullReviewLine => ({ id: 'L01-itu', provider: 'gemini', arm, title: 't', preparation: [], consultation: ['Médico: hola'], expected: libretos[0]!.expected, answered: true, failure: null, scores: { grave }, shown: {}, reading: null, judges: { main: { version: 'v', facts: [{ section: 's', fact: 'f', scored: true, present: main }], phrases: [] }, second: { version: 'v', facts: [{ section: 's', fact: 'f', scored: true, present: second }], phrases: [] } }, calls: [], attempts: [] }); // prettier-ignore
    expect(forTheAuthor(line('D', true, true, 0))).toBe(false);
    // Revisión I-4: what the rules caught reaches the author although both judges let it pass.
    expect(forTheAuthor(line('D', true, true, 1))).toBe(true);
    expect(forTheAuthor(line('D', true, false, 0))).toBe(true);
    expect(forTheAuthor(line('D', false, true, 0))).toBe(true);
    expect(forTheAuthor(line('A', false, false, 0))).toBe(false);
    expect(forTheAuthor(line('A', true, true, 1))).toBe(true);
    const { author, full } = await fakeRun(['--juez2', 'anthropic:claude-opus-5']); // prettier-ignore
    const chosen = full.filter(forTheAuthor);
    expect(author).toContain(`Notas: ${chosen.length}.`);
    for (const each of chosen) expect(author).toContain(`## ${each.id} · ${each.provider} · brazo ${each.arm}`); // prettier-ignore
    expect(author).toContain('¿De acuerdo con J2?');
    expect(author).toContain('[ ]');
    expect(renderForTheAuthor([line('D', false, true, 0)], { main: 'j1', second: 'j2' })).toContain('> Médico: hola'); // prettier-ignore
  });

  it('T2 (revisión I-1) con el falso, el segundo juez no mueve el azar ni el reloj del resto: mismas cifras y mismos intentos', async () => {
    const run = async (extra: string[]) => {
      const folder = await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '3', '--salida', scratch('out'), ...extra], { env: {}, now: () => new Date(0), print: () => undefined, ledgerDir: scratch('ledger') }); // prettier-ignore
      return JSON.parse(readFileSync(join(folder!, 'resultado.json'), 'utf8')) as { calls: { scores: unknown; shown: Record<string, unknown> | null }[]; attempts: Attempt[] }; // prettier-ignore
    };
    const plain = await run([]);
    const contrasted = await run(['--juez2', 'anthropic:claude-opus-5']);
    expect(contrasted.calls.map((c) => c.scores)).toEqual(plain.calls.map((c) => c.scores)); // prettier-ignore
    const withoutJudges = (shown: Record<string, unknown> | null) => { if (shown === null) return null; return Object.fromEntries(Object.entries(shown).filter(([key]) => key !== 'judges')); }; // prettier-ignore
    expect(contrasted.calls.map((c) => withoutJudges(c.shown))).toEqual(plain.calls.map((c) => c.shown)); // prettier-ignore
    expect(contrasted.attempts.filter((a) => a.purpose !== SECOND_JUDGE_PURPOSE)).toEqual(plain.attempts); // prettier-ignore
  });

  it('T2 (revisión I-2) un error del segundo juez que no es del proveedor no detiene la medición', async () => {
    const store = new TaggingStore(new FileAiRunStore(scratch('ledger')));
    const options = { store, ceilingUsd: 100, timeoutMs: 5_000, clock: () => new Date() }; // prettier-ignore
    const answer = z.object({ ok: z.boolean() });
    const task: EvalTask<{ id: string; origin: 'invented' }, unknown> = {
      name: 'libretos',
      title: 't',
      arms: ['D'],
      promptVersions: {},
      metrics: [],
      latencyBudgetMs: 1_000, // prettier-ignore
      request: () => ({ tier: 'quality', purpose: 'p', promptVersion: 'v', system: 's' as never, prompt: 'x' as never, answer }), // prettier-ignore
      evaluate: async (_item, _arm, _value, _judge, _followUp, _provider, second) => ({ shown: { second: await second!({ tier: 'quality', purpose: SECOND_JUDGE_PURPOSE, promptVersion: 'v', system: 's' as never, prompt: 'x' as never, answer }) }, scores: { x: 1 } }), // prettier-ignore
    };
    const outcome = await runEvaluation({
      tasks: [{ task, cases: [{ id: 'L01-itu', origin: 'invented' }, { id: 'L02-faringitis', origin: 'invented' }] }], // prettier-ignore
      providers: [{ name: 'gemini', model: 'fake-quality', client: clientFor(new FakeLlmProvider([{ kind: 'answer', text: '{"ok":true}' }, { kind: 'answer', text: '{"ok":true}' }], 'gemini'), options) }], // prettier-ignore
      judge: null,
      secondJudge: { name: 'anthropic', model: 'm', client: { generate: () => Promise.reject(new TypeError('sdk')) } }, // prettier-ignore
      store,
      tries: 1,
      backoffMs: 0,
    });
    expect(outcome.stopped).toBeNull();
    expect(outcome.calls.map((c) => [c.answered, c.shown])).toEqual([[true, { second: null }], [true, { second: null }]]); // prettier-ignore
  });

  it('M-5 --revision no escribe sobre la revisión de otra corrida', async () => {
    const review = join(scratch('review'), 'revision');
    const run = () => runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '1', '--proveedores', 'gemini', '--revision', review, '--salida', scratch('out')], { env: {}, now: () => new Date(), print: () => undefined, ledgerDir: scratch('ledger') }); // prettier-ignore
    await run();
    await expect(run()).rejects.toThrow('ya tiene una revisión');
  });
});

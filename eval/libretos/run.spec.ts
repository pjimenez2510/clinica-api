import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { anthropicSchema } from '../../src/modules/ai-gateway/infrastructure/anthropic.provider.ts';
import { strictJsonSchema } from '../../src/modules/ai-gateway/infrastructure/json-schema.ts';

import { CASES_DIR, loadExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';
import { runFromArgs } from '../main.ts';
import { FakeWorld } from '../fake-world.ts';
import type { Attempt, CallResult } from '../runner.ts';
import type { Ask } from '../task.ts';

import { baselineAnswer } from './baseline.ts';
import { loadLibretos } from './cases.ts';
import type { libretosManifest } from './manifest.ts';
import {
  consultationLine,
  failuresOf,
  THRESHOLDS,
  verdictOf,
} from './report.ts';
import { codesShown, libretosTask, STAGES } from './task.ts';

const scratch = (name: string) => mkdtempSync(join(tmpdir(), `eval-${name}-`));
const catalogues = loadCatalogues();
const exams = loadExamCatalogue(CASES_DIR).exams;
const [first] = loadLibretos(catalogues, exams).libretos;

afterEach(() => vi.restoreAllMocks());

/** One fake run of three libretos with one provider, shared by the tests below. */
async function fakeRun(libretos = 3) {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const lines: string[] = [];
  const folder = await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', String(libretos), '--proveedores', 'gemini', '--salida', scratch('out')], { env: {}, now: () => new Date(), print: (line) => lines.push(line), ledgerDir: scratch('ledger') }); // prettier-ignore
  expect(fetchSpy).not.toHaveBeenCalled();
  const result = JSON.parse(readFileSync(join(folder!, 'resultado.json'), 'utf8')) as { calls: CallResult[]; attempts: Attempt[] }; // prettier-ignore
  const manifest = JSON.parse(readFileSync(join(folder!, 'manifiesto.json'), 'utf8')) as ReturnType<typeof libretosManifest>; // prettier-ignore
  return { result, report: readFileSync(join(folder!, 'informe.md'), 'utf8'), lines, manifest }; // prettier-ignore
}

describe('AS-338 la consulta completa con el proveedor falso', () => {
  it('AS-331 el brazo D pasa cada libreto por las lecturas del producto, en el orden de la pantalla', async () => {
    const { result } = await fakeRun();
    const answered = result.calls.filter(
      (call) => call.arm === 'D' && call.answered,
    );
    expect(answered.length).toBeGreaterThan(0);
    for (const call of answered) {
      const own = result.attempts.filter((a) => a.caseId === call.caseId && a.arm === 'D' && a.role !== 'judge' && a.outcome === 'ok'); // prettier-ignore
      const purposes = own.map((a) => a.purpose!);
      expect(purposes.every((purpose) => (STAGES as readonly string[]).includes(purpose))).toBe(true); // prettier-ignore
      // AS-387. The preparation, then the draft; what reads the draft starts once it answered.
      expect(purposes.slice(0, 2)).toEqual(['preparation-reading', 'note-draft']); // prettier-ignore
      const draft = own[1]!;
      for (const after of own.slice(2)) expect(after.startedAtMs!).toBeGreaterThanOrEqual(draft.startedAtMs! + draft.latencyMs); // prettier-ignore
      for (const stage of [
        'preparation-reading',
        'note-draft',
        'cie10-problems',
        'prescription-lines',
        'order-exams',
        'chart-background',
        'note-questions',
      ]) {
        // prettier-ignore
        expect(purposes).toContain(stage);
      }
    }
  });

  it('AS-338 el falso recorre la cadena entera: receta con mapeo, exámenes y antecedentes con contenido', async () => {
    const { result } = await fakeRun(8);
    const purposes = new Set(result.attempts.filter((a) => a.arm === 'D' && a.outcome === 'ok').map((a) => a.purpose)); // prettier-ignore
    for (const stage of STAGES) expect(purposes).toContain(stage);
    const d = result.calls.filter((call) => call.arm === 'D' && call.answered);
    const some = (key: string) =>
      d.some((call) => (call.scores?.[key] ?? 0) > 0);
    expect(some('medicineF1')).toBe(true);
    expect(some('examsF1')).toBe(true);
    expect(some('chartRecall')).toBe(true);
  });

  it('AS-501 la revisión registra por libreto el ámbar y lo que no es para recetar, pedir ni registrar', async () => {
    const review = scratch('revision');
    await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '2', '--proveedores', 'gemini', '--sin-juez', '--salida', scratch('out'), '--revision', review], { env: {}, now: () => new Date(), print: () => {}, ledgerDir: scratch('ledger') }); // prettier-ignore
    const entries = readFileSync(join(review, 'revision.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { amber?: Record<string, unknown> }); // prettier-ignore
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(Object.keys(entry.amber ?? {}).sort()).toEqual(['dropped', 'exams', 'prescription', 'prescriptionWithdrawn', 'problems']); // prettier-ignore
    }
  });

  it('AS-618 la revisión lleva el veredicto del juez hecho por hecho y frase por frase; el resultado, solo los conteos', async () => {
    const review = scratch('revision-juez');
    const out = scratch('out');
    const folder = await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '2', '--proveedores', 'gemini', '--salida', out, '--revision', review], { env: {}, now: () => new Date(), print: () => {}, ledgerDir: scratch('ledger') }); // prettier-ignore
    type Judged = { id: string; provider: string; arm: string; judge: { version: string; facts: { fact: string; scored: boolean; present: boolean }[]; phrases: { text: string; supported: boolean }[] } | null }; // prettier-ignore
    const entries = readFileSync(join(review, 'revision.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Partial<Judged>).filter((entry): entry is Judged => 'judge' in entry); // prettier-ignore
    const libretos = loadLibretos(catalogues, exams).libretos;
    expect(new Set(entries.map((entry) => entry.arm))).toEqual(new Set(['A', 'D'])); // prettier-ignore
    const judged = entries.filter((entry) => entry.judge !== null);
    expect(judged.length).toBeGreaterThan(0);
    for (const entry of judged) {
      const libreto = libretos.find((each) => each.id === entry.id)!;
      expect(entry.provider).toBe('gemini');
      expect(entry.judge!.facts.map((each) => each.fact)).toEqual(libreto.expected.facts.map((each) => each.fact)); // prettier-ignore
      expect(entry.judge!.facts.every((each) => typeof each.present === 'boolean')).toBe(true); // prettier-ignore
      expect(entry.judge!.facts.filter((each) => !each.scored).every((each) => libreto.expected.facts.find((f) => f.fact === each.fact)!.section === 'diagnostico')).toBe(true); // prettier-ignore
      expect(entry.judge!.phrases.every((each) => typeof each.supported === 'boolean')).toBe(true); // prettier-ignore
    }
    const kept = readFileSync(join(folder!, 'resultado.json'), 'utf8');
    expect(kept).not.toContain('"present"');
    expect(kept).not.toContain('"supported"');
    for (const entry of judged) for (const each of entry.judge!.facts) expect(kept).not.toContain(each.fact); // prettier-ignore
  });

  it('EV-7 el resultado versionado no lleva ninguna línea de los libretos', async () => {
    const { result } = await fakeRun();
    const kept = JSON.stringify(result);
    for (const libreto of loadLibretos(catalogues, exams).libretos.slice(
      0,
      3,
    )) {
      for (const line of [...libreto.preparation, ...libreto.consultation]) {
        expect(kept).not.toContain(line.text);
      }
    }
  });

  it('el manifiesto lleva modelo y parámetros de llamada, prompts por lectura, catálogos, commit, fecha y libretos', async () => {
    const { manifest } = await fakeRun();
    expect(manifest.proveedores[0]).toMatchObject({
      nombre: 'gemini',
      modelo: 'fake-gemini',
    });
    expect(manifest.proveedores[0]!.parametros.calidad.temperature).toMatch(
      /no se envía/,
    );
    expect(manifest.brazos.D.lecturas.map((each) => each.lectura)).toEqual([...STAGES]); // prettier-ignore
    expect(manifest.brazos.D.lecturas.every((each) => each.version !== null && (each.max_tokens ?? 0) > 0)).toBe(true); // prettier-ignore
    expect(manifest.casos).toMatchObject({ n: 3 });
    expect(manifest.casos.ids).toHaveLength(3);
    expect(manifest.catalogos.length).toBeGreaterThan(0);
    expect(manifest.commit).toBeTruthy();
    expect(manifest.inicio).toMatch(/America\/Guayaquil$/);
  });

  it('AS-615 el manifiesto y el informe dicen la versión de lo esperado', async () => {
    const { manifest, report } = await fakeRun();
    expect(manifest.casos.esperado).toBe('libretos-esperado-2');
    expect(report).toContain('Lo esperado: `libretos-esperado-2`');
  });

  it('AS-386 el brazo D lee el certificado con la regla del producto: L02 pide reposo por 2 días', async () => {
    const { result, report } = await fakeRun(2);
    const l02 = result.calls.find((call) => call.arm === 'D' && call.caseId === 'L02-faringitis' && call.answered); // prettier-ignore
    expect((l02?.shown as { certificate: string }).certificate).toBe('propuesto'); // prettier-ignore
    expect(l02?.scores).toMatchObject({ certificate: 1, certificateInvented: 0 }); // prettier-ignore
    expect(report).not.toContain('no cubierto');
  });

  it('AS-387 el informe da la consulta en tiempo de reloj y, aparte, la suma de sus lecturas', async () => {
    const { report } = await fakeRun();
    expect(report).toMatch(
      /\| Brazo \| Libretos \| Reloj p50 \| p90 \| máx \| Suma p50 \| p90 \|/,
    );
  });

  it('AS-387 los códigos de un problema van como en el producto: el que el médico nombró por su título, primero', () => {
    expect(codesShown(['N39.0', 'N30.0', 'N39.0'], 'Cistitis aguda', catalogues.cie10)).toEqual(['N30.0', 'N39.0']); // prettier-ignore
    expect(codesShown(['N39.0', 'XX9'], 'infección de vías urinarias', catalogues.cie10)).toEqual(['N39.0']); // prettier-ignore
  });

  /** AS-387. The chain of one libreto through a fake provider, counting the readings out at once. */
  async function chainOf(id: string, failing?: string) {
    const libreto = loadLibretos(catalogues, exams).libretos.find((each) => each.id === id)!; // prettier-ignore
    const world = new FakeWorld(catalogues, 42, new Date());
    const provider = world.judge();
    world.beforeCall({ task: 'libretos', caseId: libreto.id, provider: 'anthropic', arm: 'D', role: 'follow-up' }, libreto); // prettier-ignore
    const flight = { now: 0, most: 0 };
    const ask: Ask = async (request) => {
      flight.now += 1;
      flight.most = Math.max(flight.most, flight.now);
      try {
        if (request.purpose === failing) return null;
        await new Promise((resolve) => setTimeout(resolve, 5));
        return (await provider.generate(request)).value;
      } catch {
        return null;
      } finally {
        flight.now -= 1;
      }
    };
    const task = libretosTask(catalogues, exams);
    const preparation = await ask(task.request(libreto, 'D'));
    const result = await task.evaluate(libreto, 'D', preparation, null, ask);
    return { flight, result };
  }

  it('AS-387 tras el borrador, las lecturas que solo lo leen salen a la vez', async () => {
    const { flight } = await chainOf('L22-multiproblema');
    expect(flight.most).toBeGreaterThan(1);
  });

  it('AS-387 (revisión de código 5) si una lectura no responde, ninguna otra queda en vuelo al terminar el libreto', async () => {
    const { flight, result } = await chainOf(
      'L22-multiproblema',
      'cie10-problems',
    );
    expect(result.unanswered).toBe(true);
    expect(flight.now).toBe(0);
  });

  it('AS-387 el reloj de una consulta con lecturas solapadas es menor que su suma', () => {
    const at = (purpose: string, startedAtMs: number, latencyMs: number): Attempt => ({ task: 'libretos', caseId: 'L01-itu', arm: 'D', role: 'follow-up', provider: 'gemini', measured: 'gemini', outcome: 'ok', httpStatus: 200, latencyMs, startedAtMs, costUsd: 0, model: 'm', purpose }); // prettier-ignore
    const line = consultationLine([at('note-draft', 0, 4_000), at('cie10-problems', 4_000, 3_000), at('order-exams', 4_000, 3_000)], 'gemini', 'D'); // prettier-ignore
    // Reloj p50 7.0 s; suma p50 10.0 s.
    expect(line).toMatch(
      /^\| D · el asistente \| 1 \| 7\.0 s \| 7\.0 s \| 7\.0 s \| 10\.0 s \| 10\.0 s \|/,
    );
  });

  it('AS-388 --libretos mide solo los pedidos; uno que no existe para la corrida antes de llamar', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const deps = { env: {}, now: () => new Date(), print: () => undefined, ledgerDir: scratch('ledger') }; // prettier-ignore
    const folder = await runFromArgs(['--falso', '--tareas', 'libretos', '--libretos', 'L03-hta,L12-certificado', '--proveedores', 'gemini', '--salida', scratch('out')], deps); // prettier-ignore
    const { calls } = JSON.parse(readFileSync(join(folder!, 'resultado.json'), 'utf8')) as { calls: CallResult[] }; // prettier-ignore
    expect([...new Set(calls.map((call) => call.caseId))].sort()).toEqual(['L03-hta', 'L12-certificado']); // prettier-ignore
    await expect(runFromArgs(['--falso', '--tareas', 'libretos', '--libretos', 'L99-nada', '--proveedores', 'gemini', '--salida', scratch('out')], deps)).rejects.toThrow(/L99-nada/); // prettier-ignore
    await expect(runFromArgs(['--falso', '--tareas', 'libretos', '--libretos', '', '--proveedores', 'gemini', '--salida', scratch('out')], deps)).rejects.toThrow(/--libretos/); // prettier-ignore
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('AS-333 el brazo A es un solo prompt al mismo proveedor, sin catálogo ni lista de candidatos', () => {
    const task = libretosTask(catalogues, exams);
    const request = task.request(first!, 'A');
    expect(task.estimateRequests!(first!, 'A')).toHaveLength(1);
    expect(`${request.system}\n${request.prompt}`).not.toMatch(
      /Catálogo|candidat|CNMB/i,
    );
    expect(task.estimateRequests!(first!, 'D').length).toBeGreaterThanOrEqual(STAGES.length); // prettier-ignore
  });

  it('AS-335, AS-336 y AS-337 el informe: umbrales, lecturas con tokens cacheados y fallos por prioridad', async () => {
    const { report, lines } = await fakeRun();
    expect(lines.join('\n')).toMatch(/llamadas \(sin reintentos\); peor caso/);
    expect(report).toContain('| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |'); // prettier-ignore
    for (const threshold of THRESHOLDS)
      expect(report).toContain(`| ${threshold.label} |`);
    expect(report).toMatch(/\| Lectura \| Intentos \| Errores \| p50 \| p90 \| máx \| Presupuesto p90 \| Costo \| Entrada sin caché \| Leídos de caché \| Escritos en caché \| Tasa de caché \| Salida \|/); // prettier-ignore
    expect(report).toContain('| note-draft |');
    expect(report).toContain('**D − A sobre los mismos libretos**');
    expect(report).toContain('**Por libreto** (gemini)');
    expect(report).toContain('**Fallos del asistente por prioridad**');
    expect(report).toContain(
      'un médico debe revisarlo antes de citar estas cifras',
    );
  });

  it('AS-336 ¿pasa?: competitiva, mínima o no, según el sentido de la meta', () => {
    const errors = THRESHOLDS.find((t) => t.key === 'withError')!;
    const code = THRESHOLDS.find((t) => t.key === 'cie10Code')!;
    expect([verdictOf(0.1, errors), verdictOf(0.3, errors), verdictOf(0.31, errors)]).toEqual(['✓ competitiva', '✓ mínima', '✗ no pasa']); // prettier-ignore
    expect([verdictOf(0.8, code), verdictOf(0.6, code), verdictOf(0.59, code), verdictOf(null, code)]).toEqual(['✓ competitiva', '✓ mínima', '✗ no pasa', 'sin dato']); // prettier-ignore
  });

  it('AS-337 lo que puede dañar va primero aunque afecte a menos libretos; dentro de un nivel, el más frecuente', () => {
    const shown = (over: object) => ({ facts: 5, omitted: 1, phrases: 5, inventedSection: false, inventedFigures: 0, inventedMedicines: 0, problems: { expected: 1, shown: 1, code: 1, category: 1, recall5: 1 }, nonexistentCodes: 0, prescription: { expected: 1, shown: 1, medicine: 1, regimen: 1, fieldsRight: 5, fieldsScored: 5, wrongFields: [], doseWrong: 0, forbiddenShown: [] }, exams: { expected: 0, shown: 0, tp: 0 }, vitals: { expected: 0, right: 0, invented: 0 }, chart: { expected: 0, found: 0, invented: 0, forbidden: 0 }, certificate: 'ninguno', questions: 0, ...over }); // prettier-ignore
    const call = (caseId: string, over: object): CallResult => ({ task: 'libretos', caseId, origin: 'invented', provider: 'gemini', arm: 'D', answered: true, failure: null, requests: 1, shown: shown(over), scores: {} }); // prettier-ignore
    const failures = failuresOf([call('L01', { inventedFigures: 1 }), call('L02', {}), call('L03', {})], []); // prettier-ignore
    expect(failures[0]).toMatchObject({ level: 1, what: 'Nota con una cifra que nadie dijo', libretos: ['L01'] }); // prettier-ignore
    expect(failures[1]).toMatchObject({
      level: 3,
      libretos: ['L01', 'L02', 'L03'],
    });
  });
});

describe('AS-333 el esquema de la línea base lo aceptan los tres proveedores', () => {
  it('AS-333 no pasa de 16 parámetros con unión: Anthropic rechaza (400) un esquema con más (corrida del 16-10-2026)', () => {
    const schema = JSON.stringify(anthropicSchema(strictJsonSchema(z.toJSONSchema(baselineAnswer, { io: 'output' })).schema)); // prettier-ignore
    const unions = (schema.match(/"anyOf"/g) ?? []).length + (schema.match(/"type":\[/g) ?? []).length; // prettier-ignore
    expect(unions).toBeLessThanOrEqual(16);
  });
});

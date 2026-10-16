import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { CASES_DIR, loadExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';
import { runFromArgs } from '../main.ts';
import type { Attempt, CallResult } from '../runner.ts';

import { loadLibretos } from './cases.ts';
import { failuresOf, THRESHOLDS, verdictOf } from './report.ts';
import { libretosTask, STAGES } from './task.ts';

const scratch = (name: string) => mkdtempSync(join(tmpdir(), `eval-${name}-`));
const catalogues = loadCatalogues();
const exams = loadExamCatalogue(CASES_DIR).exams;
const [first] = loadLibretos(catalogues, exams).libretos;

afterEach(() => vi.restoreAllMocks());

/** One fake run of three libretos with one provider, shared by the tests below. */
async function fakeRun() {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');
  const lines: string[] = [];
  const folder = await runFromArgs(['--falso', '--tareas', 'libretos', '--casos', '3', '--proveedores', 'gemini', '--salida', scratch('out')], { env: {}, now: () => new Date(), print: (line) => lines.push(line), ledgerDir: scratch('ledger') }); // prettier-ignore
  expect(fetchSpy).not.toHaveBeenCalled();
  const result = JSON.parse(readFileSync(join(folder!, 'resultado.json'), 'utf8')) as { calls: CallResult[]; attempts: Attempt[] }; // prettier-ignore
  return {
    result,
    report: readFileSync(join(folder!, 'informe.md'), 'utf8'),
    lines,
  };
}

describe('AS-338 la consulta completa con el proveedor falso', () => {
  it('AS-331 el brazo D pasa cada libreto por las lecturas del producto, en el orden de la pantalla', async () => {
    const { result } = await fakeRun();
    const answered = result.calls.filter(
      (call) => call.arm === 'D' && call.answered,
    );
    expect(answered.length).toBeGreaterThan(0);
    for (const call of answered) {
      const purposes = result.attempts.filter((a) => a.caseId === call.caseId && a.arm === 'D' && a.role !== 'judge' && a.outcome === 'ok').map((a) => a.purpose!); // prettier-ignore
      const order = purposes.map((purpose) => STAGES.indexOf(purpose as (typeof STAGES)[number])); // prettier-ignore
      expect(order.every((at) => at >= 0)).toBe(true);
      expect([...order].sort((a, b) => a - b)).toEqual(order);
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

  it('AS-333 el brazo A es un solo prompt al mismo proveedor, sin catálogo ni lista de candidatos', () => {
    const task = libretosTask(catalogues, exams);
    const request = task.request(first!, 'A');
    expect(task.estimateRequests!(first!, 'A')).toHaveLength(1);
    expect(`${request.system}\n${request.prompt}`).not.toMatch(
      /Catálogo|candidat|CNMB/i,
    );
    expect(task.estimateRequests!(first!, 'D').length).toBeGreaterThanOrEqual(STAGES.length); // prettier-ignore
  });

  it('AS-332, AS-335, AS-336 y AS-337 el informe: umbrales, lecturas con tokens cacheados, certificado no cubierto y fallos por prioridad', async () => {
    const { report, lines } = await fakeRun();
    expect(lines.join('\n')).toMatch(/llamadas \(sin reintentos\); peor caso/);
    expect(report).toContain('| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |'); // prettier-ignore
    for (const threshold of THRESHOLDS)
      expect(report).toContain(`| ${threshold.label} |`);
    expect(report).toMatch(/\| Lectura \| Intentos \| Correctos \| p50 \| p90 \| Presupuesto p90 \| Costo \| Tokens entrada \| Cacheados \| Salida \|/); // prettier-ignore
    expect(report).toContain('| note-draft |');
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

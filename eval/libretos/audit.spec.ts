import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { CallResult } from '../runner.ts';

import { audited, writeCombined } from './audit.ts';

const call = (flags: { figures: number[]; medicines: string[]; unsupported?: number }): CallResult => ({ task: 'libretos', caseId: 'L03-hta', origin: 'invented', provider: 'gemini', arm: 'A', answered: true, failure: null, requests: 1, shown: { facts: 5, phrases: 5, inventedFigures: 0, inventedMedicines: 0, inventedSection: false, unsupported: flags.unsupported ?? 0, omitted: 0, figuresFlagged: flags.figures, medicinesFlagged: flags.medicines, problems: { expected: 1, shown: 1, code: 1, category: 1, recall5: 1 }, nonexistentCodes: 0, prescription: { expected: 1, shown: 1, medicine: 1, regimen: 1, fieldsRight: 5, fieldsScored: 5, wrongFields: [], forbiddenShown: [], doseWrong: 0 }, exams: { expected: 0, shown: 0, tp: 0 }, vitals: { expected: 0, right: 0, invented: 0 }, chart: { expected: 0, found: 0, invented: 0, forbidden: 0 }, certificate: 'no pedido', questions: 0 }, scores: { grave: 1, withInvention: 1, withError: 1 } }); // prettier-ignore

describe('AS-334 la auditoría del detector sobre lo guardado', () => {
  it('AS-334 «cada 24 horas» y un nombre de grupo del cuadro dejan de ser invención', () => {
    expect(audited(call({ figures: [24], medicines: ['lagrimas artificiales y otros preparados inertes'] })).scores).toMatchObject({ grave: 0, withInvention: 0, withError: 0 }); // prettier-ignore
  });

  it('AS-334 control positivo: una cifra y un fármaco que nadie dijo siguen siendo graves', () => {
    expect(audited(call({ figures: [24, 140], medicines: ['ciprofloxacino'] })).scores).toMatchObject({ grave: 1, withInvention: 1, inventedFigure: 1, inventedMedicine: 1 }); // prettier-ignore
  });

  it('AS-334 una frase sin respaldo según el juez sigue siendo invención, no grave', () => {
    expect(audited(call({ figures: [], medicines: [], unsupported: 2 })).scores).toMatchObject({ grave: 0, withInvention: 1 }); // prettier-ignore
  });
});

describe('la tabla combinada de varias corridas', () => {
  it('toma cada proveedor y brazo entero de la última corrida que lo respondió, y no sobrescribe', () => {
    const dir = mkdtempSync(join(tmpdir(), 'eval-combinar-'));
    const run = (name: string, arm: 'A' | 'D', caseId: string) => {
      const folder = join(dir, name);
      mkdirSync(folder);
      writeFileSync(join(folder, 'resultado.json'), JSON.stringify({ label: name, startedAt: '2026-10-16 02:00:00', commit: 'abc', providers: [{ name: 'gemini', model: 'm' }], tasks: [{ name: 'libretos', promptVersions: { A: arm === 'A' ? name : 'x', D: 'd' } }], calls: [{ ...call({ figures: [], medicines: [] }), arm, caseId }], attempts: [] })); // prettier-ignore
      return folder;
    };
    const out = join(dir, 'combinado');
    writeCombined(out, [run('d', 'D', 'L01'), run('a1', 'A', 'L01'), run('a2', 'A', 'L01')]); // prettier-ignore
    const sources = (JSON.parse(readFileSync(join(out, 'fuentes.json'), 'utf8')) as { fuentes: { brazo: string; carpeta: string }[] }).fuentes; // prettier-ignore
    expect(sources.map((each) => `${each.brazo}:${each.carpeta}`)).toEqual([
      'A:a2',
      'D:d',
    ]);
    expect(() => writeCombined(out, [join(dir, 'd')])).toThrow(
      /no se sobrescribe/,
    );
  });
});

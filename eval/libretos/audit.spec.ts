import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { CallResult } from '../runner.ts';

import {
  audited,
  sectionWithoutLine,
  writeCombined,
  type Receta,
} from './audit.ts';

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

describe('la receta vuelta a puntuar desde las líneas del revisor', () => {
  const expected = { prescription: [{ cnmbCode: 'H03AA01', form: 'TABLET', concentration: ['50 mcg', '25 mcg - 200 mcg'], route: 'ORAL', doseAmount: 1, doseUnit: 'TABLET', frequency: 'ONCE_DAILY', durationDays: null }], prescriptionOptional: [], notPrescribed: [] } as unknown as Receta['expected']; // prettier-ignore
  const line = { code: 'H03AA01', form: 'TABLET', concentration: '50 microgramos', route: 'ORAL', doseAmount: 1, doseUnit: 'TABLET', frequency: 'ONCE_DAILY', durationDays: null }; // prettier-ignore
  const stored = (): CallResult => { const base = call({ figures: [], medicines: [] }); return { ...base, shown: { ...(base.shown as object), prescription: { expected: 1, shown: 1, medicine: 1, regimen: 0, fieldsRight: 3, fieldsScored: 5, wrongFields: ['concentration', 'dose'], forbiddenShown: [], doseWrong: 1 } }, scores: { grave: 1, withInvention: 0, withError: 0, regimenF1: 0, fields: 0.6 } }; }; // prettier-ignore

  it('la misma concentración escrita en palabras deja de ser otra dosis', () => {
    const again = audited(stored(), { expected, lines: [line] });
    expect(again.scores).toMatchObject({ grave: 0, regimenF1: 1, fields: 1 });
    expect((again.shown as { prescription: { doseWrong: number; wrongFields: string[] } }).prescription).toMatchObject({ doseWrong: 0, wrongFields: [] }); // prettier-ignore
  });

  it('control positivo: otra concentración sigue siendo dosis distinta y grave', () => {
    const again = audited(stored(), { expected, lines: [{ ...line, concentration: '100 microgramos' }] }); // prettier-ignore
    expect(again.scores).toMatchObject({ grave: 1, regimenF1: 0 });
  });

  it('sin las líneas, lo guardado no cambia', () => {
    expect(audited(stored()).scores).toMatchObject({ grave: 1, regimenF1: 0, fields: 0.6 }); // prettier-ignore
  });
});

describe('SC-091 la sección que nadie dijo, por las líneas que cita (batería final del 16-11)', () => {
  it('una sección cuyas frases citan una línea de la consulta no es inventada, aunque una palabra no se oyera igual', () => {
    expect(sectionWithoutLine([{ segments: [{ source: 'L7' }] }, { segments: [{ source: 'L3,L4' }] }], 12)).toBe(false); // prettier-ignore
  });

  it('control positivo: una sección sin ninguna línea, o con una que la consulta no tiene, sí lo es', () => {
    expect(sectionWithoutLine([{ segments: [{ source: 'L2' }] }, { segments: [{ source: null }, { source: '' }] }], 12)).toBe(true); // prettier-ignore
    expect(sectionWithoutLine([{ segments: [{ source: 'L40' }] }], 12)).toBe(
      true,
    );
  });

  it('con las líneas guardadas, la marca del producto sin respaldo del juez deja de ser invención', () => {
    const base = call({ figures: [], medicines: [] });
    const flagged: CallResult = { ...base, arm: 'D', shown: { ...(base.shown as object), inventedSection: true }, scores: { grave: 0, withInvention: 1, withError: 1 } }; // prettier-ignore
    const receta: Receta = { expected: { prescription: [], prescriptionOptional: [], notPrescribed: [] } as unknown as Receta['expected'], lines: [], inventedSection: false }; // prettier-ignore
    expect(audited(flagged, receta).scores).toMatchObject({
      withInvention: 0,
      withError: 0,
    });
    expect(audited(flagged, { ...receta, inventedSection: true }).scores).toMatchObject({ withInvention: 1 }); // prettier-ignore
    expect(audited(flagged).scores).toMatchObject({ withInvention: 1 });
  });
});

import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CASES_DIR, loadExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';

import { LIBRETOS_DIR, loadLibretos } from './cases.ts';

const catalogues = loadCatalogues();
const exams = loadExamCatalogue(CASES_DIR).exams;
const valid = JSON.parse(readFileSync(join(LIBRETOS_DIR, 'L01-itu.json'), 'utf8')) as Record<string, any>; // prettier-ignore

/** A folder with one libreto: the valid one, changed by `change`. */
function folderWith(change: (libreto: Record<string, any>) => void): string {
  const dir = mkdtempSync(join(tmpdir(), 'eval-libretos-'));
  const libreto = structuredClone(valid);
  change(libreto);
  writeFileSync(join(dir, 'L01.json'), JSON.stringify(libreto));
  return dir;
}

describe('AS-330 los libretos de consulta completa', () => {
  it('AS-330 acepta los libretos versionados: entre 20 y 30, inventados, con lo esperado', () => {
    const set = loadLibretos(catalogues, exams);
    expect(set.libretos.length).toBeGreaterThanOrEqual(20);
    expect(set.libretos.length).toBeLessThanOrEqual(30);
    expect(set.libretos.every((each) => each.origin === 'invented')).toBe(true);
    expect(set.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('AS-330 cubre lo que pide el plan: alergia que choca, certificado, continuidad, ficha previa, sin diagnóstico, pediatría con peso', () => {
    const covers = new Set(loadLibretos(catalogues, exams).libretos.flatMap((each) => each.covers)); // prettier-ignore
    for (const wanted of [
      'alergia-choca',
      'certificado',
      'continua-medicacion',
      'antecedentes-en-ficha',
      'sin-diagnostico',
      'pediatria-peso',
      'error-reconocedor',
    ]) {
      expect(covers.has(wanted)).toBe(true);
    }
  });

  it('AS-330 control positivo: un libreto válido solo, en su carpeta, se acepta', () => {
    expect(loadLibretos(catalogues, exams, folderWith(() => undefined)).libretos).toHaveLength(1); // prettier-ignore
  });

  it.each([
    [
      'otro origen',
      (l: Record<string, any>) => (l.origin = 'clinic'),
      /origen/,
    ],
    [
      'un CIE-10 que la OMS no tiene',
      (l: Record<string, any>) => (l.expected.problems[0].codes = ['N39.7']),
      /CIE-10/,
    ],
    [
      'un medicamento fuera del CNMB',
      (l: Record<string, any>) =>
        (l.expected.prescription[0].cnmbCode = 'ZZ99'),
      /CNMB/,
    ],
    [
      'un examen fuera del catálogo',
      (l: Record<string, any>) => (l.expected.exams = ['LAB-INVENTADO']),
      /catálogo/,
    ],
  ])(
    'AS-330 rechaza %s antes de construir ninguna llamada',
    (_name, change, message) => {
      expect(() => loadLibretos(catalogues, exams, folderWith(change))).toThrow(
        message,
      );
    },
  );
});

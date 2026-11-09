import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CASES_DIR, loadExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';

import {
  LIBRETOS_DIR,
  LIBRETOS_EXPECTED_VERSION,
  loadLibretos,
} from './cases.ts';

const catalogues = loadCatalogues();
const exams = loadExamCatalogue(CASES_DIR).exams;
/** The fields a test changes; the rest is carried along. */
type Raw = {
  origin: string;
  expected: {
    problems: { codes: string[] }[];
    prescription: { cnmbCode: string }[];
    exams: string[];
    facts: { section: string; fact: string }[];
  };
};

const valid = JSON.parse(readFileSync(join(LIBRETOS_DIR, 'L01-itu.json'), 'utf8')) as Raw; // prettier-ignore

/** A folder with one libreto: the valid one, changed by `change`. */
function folderWith(change: (libreto: Raw) => void): string {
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
    ['otro origen', (l: Raw) => (l.origin = 'clinic'), /origen/],
    [
      'un CIE-10 que la OMS no tiene',
      (l: Raw) => (l.expected.problems = [{ codes: ['N39.7'] }]),
      /CIE-10/,
    ],
    [
      'un medicamento fuera del CNMB',
      (l: Raw) =>
        (l.expected.prescription = [
          { ...l.expected.prescription[0]!, cnmbCode: 'ZZ99' },
        ]),
      /CNMB/,
    ],
    [
      'un examen fuera del catálogo',
      (l: Raw) => (l.expected.exams = ['LAB-INVENTADO']),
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

describe('AS-615 lo esperado de la nota deja la ficha a la ficha (AS-260)', () => {
  const withBackground = (fact: string) =>
    folderWith((l) => {
      l.expected.facts = [...l.expected.facts.filter((f) => f.section !== 'antecedentes'), { section: 'antecedentes', fact }]; // prettier-ignore
    });

  it('AS-615 lo esperado lleva versión, para no compararlo a ciegas con corridas anteriores', () => {
    expect(LIBRETOS_EXPECTED_VERSION).toBe('libretos-esperado-2');
  });

  it.each([
    'niega alergias',
    'sin alergias ni medicación',
    'alergia a la penicilina con urticaria generalizada',
    'madre y hermana diabéticas',
    'padre fallecido por infarto a los 60 años',
    'asma desde la infancia',
    'hipertensión en tratamiento con enalapril 10 mg',
    'hipotiroidismo en tratamiento con levotiroxina 50 mcg',
    'padre con rinitis',
    'HTA en tratamiento',
    'DM2 desde hace cinco años',
    'presión alta desde hace años',
    'le dieron ronchas con la amoxicilina',
    'tuberculosis tratada en 2019',
  ])('AS-615 rechaza en los antecedentes de la nota «%s»', (fact) => {
    expect(() => loadLibretos(catalogues, exams, withBackground(fact))).toThrow(/ficha/); // prettier-ignore
  });

  it.each([
    'colecistectomía hace cinco años',
    'toma losartán 50 mg cada mañana',
    'consumo de alcohol los fines de semana',
    'tabaquismo de diez cigarrillos al día',
    'colesterol alto en control previo',
    'hermana con síntomas similares',
    'primigesta',
    'tiroidectomía hace tres años',
    'diabetes gestacional en el embarazo anterior',
    'migrante desde hace dos años',
  ])('AS-615 control positivo: acepta en los antecedentes «%s»', (fact) => {
    expect(loadLibretos(catalogues, exams, withBackground(fact)).libretos).toHaveLength(1); // prettier-ignore
  });

  it('AS-615 la misma enfermedad fuera de los antecedentes se acepta: el motivo de un control la nombra', () => {
    const dir = folderWith((l) => {
      l.expected.facts = [...l.expected.facts.filter((f) => f.section !== 'antecedentes'), { section: 'motivo', fact: 'control de diabetes' }]; // prettier-ignore
    });
    expect(loadLibretos(catalogues, exams, dir).libretos).toHaveLength(1);
  });
});

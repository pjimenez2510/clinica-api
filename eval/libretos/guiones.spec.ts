import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { CASES_DIR, seededExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';

import { loadLibretos } from './cases.ts';
import { dialogueOf, noisy } from './guiones.ts';

/** AS-482. The guiones of the kit as libretos, clean and noisy. */
const SCRIPT = [
  '## 2. Signos vitales por voz',
  '**Enfermera:** ¿A qué viene hoy?',
  '**Paciente:** Vengo al control de la tiroides.',
  '## 3. La consulta',
  '**[PANTALLA: el médico toca «Escuchar».]**',
  '**Médico:** Cuénteme, ¿qué le trae hoy por aquí?',
  '**Paciente:** Vengo al control de la tiroides, doctor.',
  '**Médico:** ¿Palpitaciones?',
  '**Paciente:** No.',
  '**Médico:** ¿Temblor?',
  '**Paciente:** No.',
  '**Médico:** Siga con la levotiroxina de 50 microgramos, una tableta al día, en ayunas, todos los días, como lo viene haciendo, tómela sola, con agua, antes del desayuno, y le pido una TSH de control.', // prettier-ignore
  '**Madre:** Gracias.',
  '## Después de escuchar',
  '**Médico:** esto no se dice',
].join('\n');

describe('AS-482 los guiones del kit como libretos', () => {
  it('AS-482 lee el diálogo de cada tramo con quién habla, sin las indicaciones de pantalla', () => {
    expect(dialogueOf(SCRIPT, /^## .*Signos vitales por voz/)).toEqual([
      { who: 'enfermeria', text: '¿A qué viene hoy?' },
      { who: 'paciente', text: 'Vengo al control de la tiroides.' },
    ]);
    const consultation = dialogueOf(SCRIPT, /^## .*La consulta/);
    expect(consultation).toHaveLength(8);
    expect(consultation.at(-1)).toEqual({ who: 'acompanante', text: 'Gracias.' }); // prettier-ignore
  });

  it('AS-482 el ruido pierde la respuesta del motivo y una de cada dos respuestas cortas, parte lo largo y oye mal', () => {
    const heard = noisy(dialogueOf(SCRIPT, /^## .*La consulta/));
    const texts = heard.map((line) => line.text);

    expect(texts).not.toContain('Vengo al control de la tiroides, doctor.');
    expect(texts.filter((text) => text === 'No.')).toHaveLength(1);
    expect(texts.join(' ')).toMatch(/legotiroxina de 50 gramos/);
    expect(texts.join(' ')).toMatch(/una TCH de control/);
    const cut = heard.findIndex((line) => line.text.startsWith('Siga con'));
    expect(heard[cut + 1]!.text).toMatch(/^\p{Ll}/u);
    // The same every time.
    expect(noisy(dialogueOf(SCRIPT, /^## .*La consulta/))).toEqual(heard);
  });

  it('AS-482 los dieciocho casos cargan contra el catálogo de exámenes de la semilla', () => {
    const files = readdirSync(join(CASES_DIR, 'guiones'));
    // AS-501. Besides the eighteen, the cases of each ámbar.
    expect(files.filter((name) => name.endsWith('.json'))).toHaveLength(21);
    const { libretos } = loadLibretos(loadCatalogues(), seededExamCatalogue().exams, join(CASES_DIR, 'guiones')); // prettier-ignore
    expect(libretos.filter((each) => each.id.endsWith('-ruido'))).toHaveLength(9); // prettier-ignore
    expect(libretos.find((each) => each.id === 'L13-guion-tiroides')?.expected.exams).toEqual(['LAB-TSH']); // prettier-ignore
  });
});

describe('AS-501 los casos de cada ámbar', () => {
  it('AS-501 cargan contra el catálogo de la semilla y cubren el medicamento mal oído, el examen fuera del catálogo, la retirada en la oración siguiente, la unidad imposible y el examen nuevo', () => {
    const { libretos } = loadLibretos(loadCatalogues(), seededExamCatalogue().exams, join(CASES_DIR, 'guiones')); // prettier-ignore
    const amber = libretos.filter((each) => each.covers.some((cover) => cover.startsWith('ambar-'))); // prettier-ignore
    expect(amber.map((each) => each.id).sort()).toEqual(['L90-ambar-retirada', 'L91-ambar-examenes', 'L92-ambar-mal-oido']); // prettier-ignore
    const covered = new Set(amber.flatMap((each) => each.covers));
    for (const kind of [
      'ambar-medicamento-mal-oido',
      'ambar-examen-fuera-catalogo',
      'ambar-retirada-siguiente',
      'ambar-unidad-imposible',
      'ambar-examen-nuevo',
    ]) {
      // prettier-ignore
      expect(covered, kind).toContain(kind);
    }
    // The new exams of the catalogue (BI-313) are the expected ones.
    expect(amber.find((each) => each.id === 'L91-ambar-examenes')?.expected.exams).toEqual(['LAB-T4-LIBRE', 'LAB-TSH', 'IMG-ECO-TIROIDES']); // prettier-ignore
  });
});

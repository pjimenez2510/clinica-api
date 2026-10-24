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
    expect(files.filter((name) => name.endsWith('.json'))).toHaveLength(18);
    const { libretos } = loadLibretos(loadCatalogues(), seededExamCatalogue().exams, join(CASES_DIR, 'guiones')); // prettier-ignore
    expect(libretos.filter((each) => each.id.endsWith('-ruido'))).toHaveLength(9); // prettier-ignore
    expect(libretos.find((each) => each.id === 'L13-guion-tiroides')?.expected.exams).toEqual(['LAB-TSH']); // prettier-ignore
  });
});

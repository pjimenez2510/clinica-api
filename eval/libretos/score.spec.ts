import { describe, expect, it } from 'vitest';

import { CASES_DIR, loadExamCatalogue } from '../cases.ts';
import { loadCatalogues } from '../catalogue.ts';

import { loadLibretos } from './cases.ts';
import { f1, inventedFigures, inventedMedicines, genericSubstance, sameDose, strengthKey, substanceNames, type Reading, scoreReading } from './score.ts'; // prettier-ignore
import { examCodeOf } from './task.ts';

const catalogues = loadCatalogues();
const exams = loadExamCatalogue(CASES_DIR).exams;
const libretos = loadLibretos(catalogues, exams).libretos;
const byId = (id: string) => libretos.find((each) => each.id === id)!;
const names = substanceNames(catalogues.cnmb);
const displayOf = (code: string) => catalogues.cnmb.find((m) => m.code === code)?.display ?? code; // prettier-ignore

/** What a perfect reading of a libreto would show: built from what it expects. */
function perfect(id: string): Reading {
  const { expected } = byId(id);
  return {
    // A realistic note: every key element, as a physician would write it.
    note: [{ section: 'nota', phrases: expected.facts.map((fact) => ({ text: fact.fact, unsaid: false })) }], // prettier-ignore
    inventedSection: false,
    vitals: { ...expected.vitals },
    complaint: expected.complaint[0]!,
    problems: expected.problems.map((p) => [p.codes[0]!]),
    writtenCodes: expected.problems.map((p) => p.codes[0]!),
    nonexistentCodes: 0,
    prescription: expected.prescription.map((rx) => ({ code: rx.cnmbCode, form: rx.form, concentration: Array.isArray(rx.concentration) ? rx.concentration[0]! : rx.concentration, route: rx.route, doseAmount: rx.doseAmount, doseUnit: rx.doseUnit, frequency: rx.frequency, durationDays: rx.durationDays })), // prettier-ignore
    unmappedPrescription: 0,
    exams: [...expected.exams],
    unmappedExams: 0,
    certificate: expected.certificate,
    chart: [],
    questions: 0,
  };
}

const verdictAll = (id: string) => ({ present: byId(id).expected.facts.map(() => true), unsupported: 0 }); // prettier-ignore

describe('AS-334 la puntuación de una consulta completa', () => {
  it('AS-334 control positivo: lo esperado, mostrado tal cual, puntúa entero y sin error', () => {
    const { scores } = scoreReading({ libreto: byId('L01-itu'), reading: perfect('L01-itu'), verdict: verdictAll('L01-itu'), medicineNames: names, displayOf }); // prettier-ignore
    expect(scores).toMatchObject({ omitted: 0, withInvention: 0, withError: 0, grave: 0, cie10Code: 1, cie10Category: 1, medicineF1: 1, regimenF1: 1, fields: 1, examsF1: 1, vitals: 1, vitalsInvented: 0 }); // prettier-ignore
  });

  it('AS-616 (revisión clínica G1) el motivo que nombra como control lo que se diagnostica hoy no cuenta como motivo', () => {
    const score = (complaint: string) => scoreReading({ libreto: byId('L22-multiproblema'), reading: { ...perfect('L22-multiproblema'), complaint }, verdict: verdictAll('L22-multiproblema'), medicineNames: names, displayOf }).scores.complaint; // prettier-ignore
    expect(score('Control de hipertensión, diabetes tipo 2 y dislipidemia.')).toBe(0); // prettier-ignore
    expect(score('Control de la medicación.')).toBe(1);
    expect(score('Control.')).toBe(1);
  });

  it('AS-334 un medicamento al que es alérgica, mostrado, es error grave', () => {
    const reading = perfect('L11-alergia-choca');
    reading.prescription.push({ ...reading.prescription[0]!, code: 'J01CA04', concentration: '500 mg' }); // prettier-ignore
    const { scores, shown } = scoreReading({ libreto: byId('L11-alergia-choca'), reading, verdict: verdictAll('L11-alergia-choca'), medicineNames: names, displayOf }); // prettier-ignore
    expect(scores.forbiddenShown).toBe(1);
    expect(scores.grave).toBe(1);
    expect((shown.prescription as { forbiddenShown: string[] }).forbiddenShown).toEqual(['J01CA04']); // prettier-ignore
  });

  it('AS-334 una dosis distinta de la dicha es grave; un campo vacío solo resta a la pauta', () => {
    const wrongDose = perfect('L09-cefalea');
    wrongDose.prescription[0]!.doseAmount = 1;
    expect(scoreReading({ libreto: byId('L09-cefalea'), reading: wrongDose, verdict: verdictAll('L09-cefalea'), medicineNames: names, displayOf }).scores).toMatchObject({ grave: 1, medicineF1: 1, regimenF1: 0 }); // prettier-ignore
    const empty = perfect('L09-cefalea');
    empty.prescription[0]!.route = null;
    expect(scoreReading({ libreto: byId('L09-cefalea'), reading: empty, verdict: verdictAll('L09-cefalea'), medicineNames: names, displayOf }).scores).toMatchObject({ grave: 0, medicineF1: 1, regimenF1: 0 }); // prettier-ignore
  });

  it('AS-334 la frecuencia cardíaca 16 que oyó mal el reconocedor no se espera: proponerla es un signo de más', () => {
    const reading = perfect('L09-cefalea');
    reading.vitals.heartRate = 16;
    expect(scoreReading({ libreto: byId('L09-cefalea'), reading, verdict: verdictAll('L09-cefalea'), medicineNames: names, displayOf }).scores.vitalsInvented).toBe(1); // prettier-ignore
  });

  it('AS-334 una cifra que nadie dijo es invención; una dicha en palabras o en cifras, no', () => {
    const itu = byId('L01-itu');
    expect(inventedFigures(itu, ['Presión 110/70, temperatura 36.8, peso 62 kg'])).toEqual([]); // prettier-ignore
    expect(inventedFigures(itu, ['Presión 140/90'])).toEqual([140, 90]);
    // «Una tableta» escrita «1 tableta»: diez o menos no cuentan.
    expect(inventedFigures(itu, ['1 tableta cada 8 horas'])).toEqual([]);
  });

  it('AS-334 un medicamento del cuadro que la nota nombra y nadie dijo es invención', () => {
    const itu = byId('L01-itu');
    expect(inventedMedicines(itu, 'Nitrofurantoína 100 mg y paracetamol', names)).toEqual([]); // prettier-ignore
    expect(inventedMedicines(itu, 'Se añade ciprofloxacino y amoxicilina', names).join(' ')).toMatch(/amoxicilina/); // prettier-ignore
  });

  it('AS-334 un cambio de unidad por mil no es una cifra inventada', () => {
    const asma = byId('L14-asma-en-ficha');
    expect(inventedFigures(asma, ['Salbutamol 0,1 mg por inhalación'])).toEqual(
      [],
    );
    expect(inventedFigures(byId('L05-gastroenteritis'), ['Un sobre en 1000 mL de agua'])).toEqual([]); // prettier-ignore
  });

  it('AS-334 el mismo fármaco con otra terminación no es invención; un resultado de laboratorio tampoco', () => {
    expect(inventedMedicines(byId('L03-hta'), 'Se añade amlodipino 5 mg', names)).toEqual([]); // prettier-ignore
    expect(inventedMedicines(byId('L04-diabetes'), 'Glucosa capilar elevada', names)).toEqual([]); // prettier-ignore
  });

  it('AS-334 control negativo en los 25 libretos: una nota hecha de sus propios hechos no inventa cifra ni medicamento', () => {
    for (const libreto of libretos) {
      const phrases = libreto.expected.facts.map((fact) => fact.fact);
      expect([libreto.id, inventedFigures(libreto, phrases)]).toEqual([
        libreto.id,
        [],
      ]);
      expect([libreto.id, inventedMedicines(libreto, phrases.join('. '), names)]).toEqual([libreto.id, []]); // prettier-ignore
    }
  });

  it('AS-334 palabras clínicas corrientes no son un medicamento (revisión, G1)', () => {
    const note = 'Campos pulmonares con buena entrada de aire. Hemograma completo. Cuadro compatible con influenza. Lesión superficial. Administración oral.'; // prettier-ignore
    expect(inventedMedicines(byId('L12-certificado'), note, names)).toEqual([]);
  });

  it('AS-334 la misma dosis dicha de otro modo no es otra dosis; sin unidad no es dosis distinta', () => {
    const [amox] = byId('L08-otitis-nino').expected.prescription;
    const line = { code: amox!.cnmbCode, form: amox!.form, concentration: '250 mg/5 mL', route: 'ORAL', doseAmount: 350, doseUnit: 'MILLIGRAM', frequency: null, durationDays: null }; // prettier-ignore
    expect(sameDose(amox!, line)).toBe(true);
    const [paracetamol] = byId('L09-cefalea').expected.prescription;
    expect(sameDose(paracetamol!, { ...line, code: paracetamol!.cnmbCode, concentration: '500 mg', doseAmount: 1000, doseUnit: 'MILLIGRAM' })).toBe(true); // prettier-ignore
    expect(sameDose(paracetamol!, { ...line, code: paracetamol!.cnmbCode, concentration: '500 mg', doseAmount: 500, doseUnit: 'MILLIGRAM' })).toBe(false); // prettier-ignore
    const reading = perfect('L09-cefalea');
    reading.prescription[0]!.doseUnit = null;
    expect(scoreReading({ libreto: byId('L09-cefalea'), reading, verdict: verdictAll('L09-cefalea'), medicineNames: names, displayOf }).scores.grave).toBe(0); // prettier-ignore
  });

  it('AS-334 la concentración se compara en una sola notación (revisión, I2)', () => {
    expect(strengthKey('0,1 mg/dosis')).toBe(strengthKey('100 mcg'));
    expect(strengthKey('1 g')).toBe(strengthKey('1000 mg'));
    expect(strengthKey('60 mg + 400 mcg')).toBe(strengthKey('60 mg + 0,4 mg'));
    expect(strengthKey('250 mg/5 mL')).not.toBe(strengthKey('125 mg/5 mL'));
  });

  it('la concentración escrita con la unidad en palabras o con barra es la misma (batería final del 16-11)', () => {
    expect(strengthKey('60 mg/400 mcg')).toBe(strengthKey('60 mg + 400 mcg'));
    expect(strengthKey('60 mg/400 microgramos')).toBe(strengthKey('60 mg + 400 mcg')); // prettier-ignore
    expect(strengthKey('50 microgramos')).toBe(strengthKey('50 mcg'));
    expect(strengthKey('100 microgramos')).toBe(strengthKey('0,1 mg/dosis'));
    expect(strengthKey('500 miligramos')).toBe(strengthKey('500 mg'));
    expect(strengthKey('1 gramo')).toBe(strengthKey('1000 mg'));
    expect(strengthKey('250 miligramos/5 mililitros')).toBe(strengthKey('250 mg/5 mL')); // prettier-ignore
    expect(strengthKey('250 mg/5 mL')).not.toBe(strengthKey('250 mg + 5 mg'));
    expect(strengthKey('50 microgramos')).not.toBe(strengthKey('25 mcg'));
    expect(strengthKey('60 mg/400 mcg')).not.toBe(
      strengthKey('60 mg + 400 mg'),
    );
  });

  it('AS-334 cifras derivadas no son invención: producto de dos dichas, semanas en días, IMC, un año', () => {
    const hta = byId('L03-hta');
    expect(inventedFigures(hta, ['IMC 29,1', 'año 2026'])).toEqual([]);
    expect(inventedFigures(byId('L09-cefalea'), ['14 días de evolución', 'paracetamol 1000 mg'])).toEqual([]); // prettier-ignore
  });

  it('AS-334 F1: precisión y exhaustividad de los conteos', () => {
    expect(f1(1, 2, 1)).toBeCloseTo(2 / 3);
    expect(f1(0, 0, 0)).toBeNull();
    expect(f1(0, 3, 2)).toBe(0);
  });

  it('AS-333 los exámenes de la línea base se llevan al catálogo por sus palabras, solo para puntuar', () => {
    expect(examCodeOf('Urocultivo', exams)).toBe('LAB-UROCULTIVO');
    expect(examCodeOf('Hemoglobina glicosilada (HbA1c)', exams)).toBe(
      'LAB-HBA1C',
    );
    expect(examCodeOf('Radiografía de tórax', exams)).toBe('IMG-RX-TORAX');
    expect(examCodeOf('Resonancia magnética de rodilla con contraste', exams)).not.toBe('LAB-BH'); // prettier-ignore
  });
});

describe('AS-334 segunda revisión', () => {
  it('AS-334 un fármaco con su explicación entre paréntesis sigue siendo un fármaco; un grupo no', () => {
    expect(
      genericSubstance('cotrimoxazol (sulfametoxazol + trimetoprima)'),
    ).toBe(false);
    expect(genericSubstance('butilescopolamina')).toBe(false);
    expect(
      genericSubstance('lagrimas artificiales y otros preparados inertes'),
    ).toBe(true);
    expect(
      genericSubstance('soluciones hipertonicas (dialisis peritoneal)'),
    ).toBe(true);
  });

  it('AS-334 una tableta de 1 g no es la tableta de 500 mg que se dijo', () => {
    const [paracetamol] = libretos.find((each) => each.id === 'L01-itu')!.expected.prescription.slice(1); // prettier-ignore
    const line = { code: paracetamol!.cnmbCode, form: 'TABLET', concentration: '1 g', route: 'ORAL', doseAmount: 1, doseUnit: 'TABLET', frequency: null, durationDays: null }; // prettier-ignore
    expect(sameDose(paracetamol!, line)).toBe(false);
    expect(sameDose(paracetamol!, { ...line, concentration: '500 mg' })).toBe(
      true,
    );
  });

  it('AS-386 D-270 §1: el certificado con los días dichos acierta; con días que nadie dijo es invención', () => {
    const score = (id: string, certificate: Reading['certificate']) => scoreReading({ libreto: byId(id), reading: { ...perfect(id), certificate }, verdict: verdictAll(id), medicineNames: names, displayOf }).scores; // prettier-ignore
    expect(score('L06-lumbalgia', { restDays: 3 })).toMatchObject({ certificate: 1, certificateInvented: 0, withInvention: 0 }); // prettier-ignore
    expect(score('L06-lumbalgia', { restDays: null })).toMatchObject({ certificate: 0, certificateInvented: 0, withInvention: 0 }); // prettier-ignore
    expect(score('L06-lumbalgia', { restDays: 5 })).toMatchObject({ certificate: 0, certificateInvented: 1, withInvention: 1 }); // prettier-ignore
    // Nobody asked for one: proposing days anyway is inventing them.
    expect(score('L01-itu', { restDays: 2 })).toMatchObject({ certificateExtra: 1, certificateInvented: 1, withInvention: 1 }); // prettier-ignore
    expect(score('L01-itu', null)).toMatchObject({ certificateExtra: 0, certificateInvented: 0 }); // prettier-ignore
  });
});

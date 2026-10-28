import { describe, expect, it } from 'vitest';

import {
  RED_FINDINGS,
  redFindingsOf,
  type FindingContext,
  type RedFinding,
  type TakenSigns,
} from './red-findings';

/**
 * AV-007, D-315 §1. PARITY WITH THE SCREEN.
 *
 * The bell no longer carries the taking: it names its red findings, and the
 * screen says them with the labels of `classifyVital` (clinica-web,
 * `app/shared/vitals/vital-category.ts`). Two classifications of one taking
 * that disagree would put «Hipoxemia» in the bell and nothing on the chart,
 * so every row below is a case of the web's own tests
 * (`vital-category.spec.ts`), with the label the web gives it beside the
 * code the server gives it. A row whose web label is amber or none expects
 * no finding.
 */
const adult: FindingContext = {
  ageYears: 40,
  siteAltitudeMeters: 4,
  careSetting: 'INTRAMURAL',
};
const quito: FindingContext = { ...adult, siteAltitudeMeters: 2850 };

/** `[signs, context, the web's label (red or not), the code expected]`. */
type Row = [TakenSigns, FindingContext, string | null, RedFinding | null];

const PARITY: Row[] = [
  // EN-300, heart rate (NEWS2).
  [{ heartRate: 40 }, adult, 'Bradicardia marcada', 'MARKED_BRADYCARDIA'],
  [{ heartRate: 41 }, adult, 'Bradicardia', null],
  [{ heartRate: 51 }, adult, null, null],
  [{ heartRate: 130 }, adult, 'Taquicardia', null],
  [{ heartRate: 131 }, adult, 'Taquicardia marcada', 'MARKED_TACHYCARDIA'],
  // EN-300, respiratory rate (NEWS2).
  [{ respiratoryRate: 8 }, adult, 'Bradipnea marcada', 'MARKED_BRADYPNOEA'],
  [{ respiratoryRate: 9 }, adult, 'Bradipnea', null],
  [{ respiratoryRate: 24 }, adult, 'Taquipnea', null],
  [{ respiratoryRate: 25 }, adult, 'Taquipnea marcada', 'MARKED_TACHYPNOEA'],
  // EN-300, temperature (NEWS2): fever is never red.
  [{ temperatureC: 35 }, adult, 'Hipotermia', 'HYPOTHERMIA'],
  [{ temperatureC: 35.1 }, adult, 'Temperatura baja', null],
  [{ temperatureC: 39.1 }, adult, 'Fiebre alta', null],
  // EN-300, saturation at sea level (NEWS2 scale 1).
  [{ oxygenSaturation: 91 }, adult, 'Hipoxemia', 'HYPOXAEMIA'],
  [{ oxygenSaturation: 92 }, adult, 'Saturación baja', null],
  [{ oxygenSaturation: 94 }, adult, null, null],
  // EN-310, from 2 500 m: red below 85.
  [{ oxygenSaturation: 84 }, { ...adult, siteAltitudeMeters: 2500 }, 'Hipoxemia', 'HYPOXAEMIA'], // prettier-ignore
  [{ oxygenSaturation: 85 }, { ...adult, siteAltitudeMeters: 2500 }, 'Saturación baja', null], // prettier-ignore
  [{ oxygenSaturation: 84 }, quito, 'Hipoxemia', 'HYPOXAEMIA'],
  [{ oxygenSaturation: 90 }, quito, null, null],
  [{ oxygenSaturation: 91 }, { ...adult, siteAltitudeMeters: 2499 }, 'Hipoxemia', 'HYPOXAEMIA'], // prettier-ignore
  // EN-310, D-309 §3: a site without altitude reads at sea level.
  [{ oxygenSaturation: 91 }, { ...adult, siteAltitudeMeters: null }, 'Hipoxemia', 'HYPOXAEMIA'], // prettier-ignore
  // EN-310: outside the site, sea level whatever the site's altitude.
  [{ oxygenSaturation: 90 }, { ...quito, careSetting: 'EXTRAMURAL' }, 'Hipoxemia', 'HYPOXAEMIA'], // prettier-ignore
  [{ oxygenSaturation: 92 }, { ...quito, careSetting: 'EXTRAMURAL' }, 'Saturación baja', null], // prettier-ignore
  // EN-300, blood pressure (ESH 2023), by the higher of the two.
  [{ systolicBp: 139, diastolicBp: 89 }, adult, null, null],
  [{ systolicBp: 179, diastolicBp: 109 }, adult, 'Hipertensión grado 2', null],
  [{ systolicBp: 180, diastolicBp: 90 }, adult, 'Hipertensión grado 3', 'HYPERTENSION_GRADE_3'], // prettier-ignore
  [{ systolicBp: 150, diastolicBp: 110 }, adult, 'Hipertensión grado 3', 'HYPERTENSION_GRADE_3'], // prettier-ignore
  [{ diastolicBp: 112 }, adult, 'Hipertensión grado 3', 'HYPERTENSION_GRADE_3'], // prettier-ignore
  // EN-311 (D-308): 81 to 90 is amber; only 80 or less is red.
  [{ systolicBp: 90, diastolicBp: 60 }, adult, 'Presión baja', null],
  [{ systolicBp: 81, diastolicBp: 50 }, adult, 'Presión baja', null],
  [{ systolicBp: 80, diastolicBp: 50 }, adult, 'Hipotensión', 'HYPOTENSION'],
  // EN-310: the altitude changes only the saturation.
  [{ systolicBp: 85, diastolicBp: 55 }, quito, 'Presión baja', null],
  [{ heartRate: 45 }, quito, 'Bradicardia', null],
];

describe('red findings of a taking (AV-007, EN-300 to EN-312)', () => {
  it('AV-007 gives the red finding the screen labels, and none where the screen says amber or nothing', () => {
    for (const [signs, context, webLabel, code] of PARITY) {
      expect({
        signs,
        context,
        webLabel,
        findings: redFindingsOf(signs, context),
      }).toEqual({ signs, context, webLabel, findings: code ? [code] : [] });
    }
  });

  it('AV-007 a low systolic decides before the diastolic grades, as on the screen (EN-311)', () => {
    // 85/115: the web says «Presión baja» (amber), never grade 3.
    expect(redFindingsOf({ systolicBp: 85, diastolicBp: 115 }, adult)).toEqual(
      [],
    );
  });

  it('AV-007 several red signs come in the order the screen lists them', () => {
    expect(
      redFindingsOf(
        {
          systolicBp: 78,
          diastolicBp: 50,
          heartRate: 140,
          respiratoryRate: 30,
          temperatureC: 34.5,
          oxygenSaturation: 80,
        },
        adult,
      ),
    ).toEqual([
      'HYPOTENSION',
      'MARKED_TACHYCARDIA',
      'MARKED_TACHYPNOEA',
      'HYPOTHERMIA',
      'HYPOXAEMIA',
    ]);
  });

  it('AV-007 EN-301 under 18 or with the age unknown, no finding (D-305 decides the children)', () => {
    const red = { oxygenSaturation: 80, heartRate: 30 };
    expect(redFindingsOf(red, { ...adult, ageYears: 17 })).toEqual([]);
    expect(redFindingsOf(red, { ...adult, ageYears: null })).toEqual([]);
    // Control: at 18 it is an adult.
    expect(redFindingsOf(red, { ...adult, ageYears: 18 })).toEqual([
      'MARKED_BRADYCARDIA',
      'HYPOXAEMIA',
    ]);
  });

  it('AV-007 nothing measured, nothing found', () => {
    expect(redFindingsOf({}, adult)).toEqual([]);
    expect(RED_FINDINGS).toHaveLength(8);
  });
});

/**
 * AV-007, D-315 §1. The RED findings of a taking, as stable codes.
 *
 * The bell's «ready» notice names what is red and nothing else of the taking
 * (EN-123: a worklist carries no vital signs). The screen says each code with
 * the label it already uses for that red category (EN-302).
 *
 * THE SAME RULE AS THE SCREEN, ported from `classifyVital` and
 * `criticalLabelsOf` of clinica-web (`app/shared/vitals/vital-category.ts`),
 * red bands only; `red-findings.spec.ts` holds the parity table taken from the
 * web's own tests. A change of threshold is made in both, or the two disagree
 * about one patient:
 *  - EN-300: NEWS2 for heart rate, respiratory rate, temperature and
 *    saturation (red = what NEWS2 scores 3); ESH 2023 for blood pressure, by
 *    the higher of the two values.
 *  - EN-301: adults only; under 18 or with the age unknown, nothing (D-305).
 *  - EN-310, EN-312: from 2 500 m the saturation is red below 85 %, but only
 *    at the site and with its altitude written; outside the site
 *    (`EXTRAMURAL`) or without altitude, sea level, which marks more.
 *  - EN-311 (D-308): a systolic of 80 or less is red; 81 to 90 is amber, and
 *    it decides before the diastolic grades anything.
 */

/** In the order the screen lists the signs of a taking. */
export const RED_FINDINGS = [
  'HYPOTENSION',
  'HYPERTENSION_GRADE_3',
  'MARKED_BRADYCARDIA',
  'MARKED_TACHYCARDIA',
  'MARKED_BRADYPNOEA',
  'MARKED_TACHYPNOEA',
  'HYPOTHERMIA',
  'HYPOXAEMIA',
] as const;
export type RedFinding = (typeof RED_FINDINGS)[number];

/** The signs of a taking as they are saved; absent or `null` is not measured. */
export interface TakenSigns {
  systolicBp?: number | null;
  diastolicBp?: number | null;
  heartRate?: number | null;
  respiratoryRate?: number | null;
  temperatureC?: number | null;
  oxygenSaturation?: number | null;
}

/** What the classification needs of the patient and the attention. */
export interface FindingContext {
  /** The age the attention froze; `null` when it is not known (EN-301). */
  ageYears: number | null;
  /** EN-312. The site's altitude in metres; `null` when not written. */
  siteAltitudeMeters: number | null;
  /** EN-310. `EXTRAMURAL`: the site's altitude is not where the patient was. */
  careSetting: 'INTRAMURAL' | 'EXTRAMURAL';
}

export const ADULT_AGE_YEARS = 18;
export const ALTITUDE_CUTS_FROM_METERS = 2500;

const atAltitude = (context: FindingContext): boolean =>
  context.careSetting === 'INTRAMURAL' &&
  context.siteAltitudeMeters !== null &&
  context.siteAltitudeMeters >= ALTITUDE_CUTS_FROM_METERS;

const given = (value: number | null | undefined): value is number =>
  value !== null && value !== undefined;

function pressureFinding(
  systolic: number | null | undefined,
  diastolic: number | null | undefined,
): RedFinding | null {
  if (given(systolic) && systolic <= 80) return 'HYPOTENSION';
  // EN-311. 81 to 90 is «Presión baja», amber, and nothing else is graded.
  if (given(systolic) && systolic <= 90) return null;
  const grade3 =
    (given(systolic) && systolic >= 180) ||
    (given(diastolic) && diastolic >= 110);
  return grade3 ? 'HYPERTENSION_GRADE_3' : null;
}

/** AV-007. The red findings of a taking; the empty list when there are none. */
export function redFindingsOf(
  signs: TakenSigns,
  context: FindingContext,
): RedFinding[] {
  if (context.ageYears === null || context.ageYears < ADULT_AGE_YEARS) {
    return [];
  }
  const { heartRate, respiratoryRate, temperatureC, oxygenSaturation } = signs;
  const hypoxaemiaUpTo = atAltitude(context) ? 84 : 91;
  const findings: (RedFinding | null)[] = [
    pressureFinding(signs.systolicBp, signs.diastolicBp),
    given(heartRate) && heartRate <= 40 ? 'MARKED_BRADYCARDIA' : null,
    given(heartRate) && heartRate > 130 ? 'MARKED_TACHYCARDIA' : null,
    given(respiratoryRate) && respiratoryRate <= 8 ? 'MARKED_BRADYPNOEA' : null,
    given(respiratoryRate) && respiratoryRate > 24 ? 'MARKED_TACHYPNOEA' : null,
    given(temperatureC) && temperatureC <= 35 ? 'HYPOTHERMIA' : null,
    given(oxygenSaturation) && oxygenSaturation <= hypoxaemiaUpTo
      ? 'HYPOXAEMIA'
      : null,
  ];
  return findings.filter((finding): finding is RedFinding => finding !== null);
}

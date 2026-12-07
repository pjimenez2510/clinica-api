import type { DictatedVitalField, DictatedVitals } from './dictated-vitals';
import type { PreparationProposal } from './preparation-reading';

/** The two halves of a pressure: one taking, so one source (revisión clínica G3). */
const PRESSURE: readonly DictatedVitalField[] = ['systolicBp', 'diastolicBp'];

/**
 * AS-457. The assistant's reading first, checked against the rules:
 * - a sign both read with different values is typed by hand (G3): «le late a
 *   setenta y dos, no, el pulso ochenta y dos» is 82 for the rules;
 * - a sign the assistant named but did not believe —unclear, said twice, or
 *   naming another sign— is typed by hand too: «setenta y dos kilos con
 *   quinientos» left unclear by the model is 72 for the rules, and 72.5 was
 *   said (real provider, 18-10-2026);
 * - a sign the assistant did not mention at all is the rules', unless the
 *   rules read it otherwise —or not at all— in what whoever measures said
 *   (`measured`): then it is typed by hand. «Pulso noventa. Doctor, anoche
 *   tuve treinta y nueve de temperatura» never proposes a temperature of 39.
 *   That reading only ever adds doubt: it never proposes nor changes a value
 *   (revisión del 25-10-2026: read alone, spliced around what it left out,
 *   it gave «Pulso. Antes, la temperatura. Treinta y ocho.» a pulse of 38);
 * - a pressure comes whole from one source, systolic above diastolic.
 */
export function mergeDictation(
  assistant: PreparationProposal,
  rules: DictatedVitals,
  measured?: DictatedVitals,
): DictatedVitals {
  const byModel: DictatedVitals['signs'] = {};
  for (const [field, proposed] of Object.entries(assistant.values)) {
    if (proposed) byModel[field as DictatedVitalField] = proposed.value;
  }
  const doubt = new Set<DictatedVitalField>([
    ...assistant.unclear,
    ...assistant.doubtful.map((each) => each.field),
    ...(assistant.repeated ?? []).map((each) => each.field),
    // AS-570. What the model gives the patient in a dictation: a doubt.
    ...(assistant.patientSaid ?? []),
    // The rules' doubt always counts: a hesitation or a second value the
    // model copied past is typed by hand (AS-182; revisión del 25-10-2026).
    // What they read only of before is no doubt on a reading of now (AS-514).
    ...rules.unclear.filter((field) => !rules.referred?.includes(field)),
  ]);
  for (const [field, value] of Object.entries(rules.signs)) {
    const key = field as DictatedVitalField;
    const model = byModel[key];
    if (model !== undefined && value !== undefined && Math.abs(model - value) > 0.05) doubt.add(key); // prettier-ignore
    if (model === undefined && value !== undefined && measured && measured.signs[key] !== value) doubt.add(key); // prettier-ignore
  }
  const signs: DictatedVitals['signs'] = {};
  for (const [field, value] of Object.entries(byModel)) {
    const key = field as DictatedVitalField;
    if (!doubt.has(key) && !PRESSURE.includes(key)) signs[key] = value;
  }
  for (const [field, value] of Object.entries(rules.signs)) {
    const key = field as DictatedVitalField;
    if (value !== undefined && !doubt.has(key) && !PRESSURE.includes(key) && signs[key] === undefined) signs[key] = value; // prettier-ignore
  }
  // The pressure: the model's pair, else the rules' pair, never one of each.
  const pressureDoubt = PRESSURE.some((each) => doubt.has(each));
  const pair = (from: DictatedVitals['signs']) =>
    from.systolicBp !== undefined && from.diastolicBp !== undefined && from.systolicBp > from.diastolicBp // prettier-ignore
      ? { systolicBp: from.systolicBp, diastolicBp: from.diastolicBp }
      : null;
  const named = PRESSURE.some((each) => byModel[each] !== undefined || rules.signs[each] !== undefined); // prettier-ignore
  const pressure = pressureDoubt ? null : (pair(byModel) ?? (PRESSURE.some((each) => byModel[each] !== undefined) ? null : pair(rules.signs))); // prettier-ignore
  if (pressure) Object.assign(signs, pressure);
  else if (named) for (const each of PRESSURE) doubt.add(each);
  // AS-514. Said only of before, and read of now by nobody: typed by hand.
  for (const field of rules.referred ?? []) doubt.add(field);
  const unclear = [...doubt].filter((field) => signs[field] === undefined);
  const heightPosition =
    assistant.heightPosition?.value ?? rules.heightPosition;
  return {
    signs,
    unclear,
    ...(heightPosition ? { heightPosition } : {}),
  };
}

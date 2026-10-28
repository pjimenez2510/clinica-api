import type { NewPatient } from './patient.repository';

/**
 * PA-084 (D-314 §1). What a chart may hold when it is opened by whoever only
 * registers arrivals (`agenda:arrival`, nursing at night): the names, the
 * document and the sex, and the birth date —exact or estimated— that the base
 * requires and the age of the attention is frozen from (EN-008). The RDACAA
 * and the contact are completed later by whoever holds `patient:write`; the
 * chart says what is missing meanwhile (PA-032).
 */
const MINIMAL_FIELDS: ReadonlySet<keyof NewPatient> = new Set([
  'familyName',
  'secondFamilyName',
  'givenName',
  'secondGivenName',
  'sex',
  'birthDate',
  'birthDateEstimated',
  'identifier',
]);

/** PA-084. The fields of `input` beyond the minimal registration, in order. */
export function fieldsBeyondMinimal(input: NewPatient): (keyof NewPatient)[] {
  return (
    (Object.keys(input) as (keyof NewPatient)[])
      .filter((field) => !MINIMAL_FIELDS.has(field))
      // `null` is an explicit «empty», not a datum (clean-context review).
      .filter((field) => input[field] != null)
      .sort()
  );
}

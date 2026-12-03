import type { AllergyInformant } from '../../../shared/clinical/patient-allergy.port';
import { AllergyInformantRequiredError } from './encounter.errors';
import type { NewVerification } from './patient-allergy.repository';

/**
 * EN-323 (D-388 D, NICE CG183 1.2.6). How what a person records is born:
 * confirmed when they prescribe (`record:write`, the permission that also
 * rules an allergy out), unconfirmed otherwise — and then it has to say who
 * said it, the patient or a companion (FHIR's *asserter*).
 */
export function newVerification(
  prescribes: boolean,
  informant: AllergyInformant | undefined,
): NewVerification {
  if (prescribes) return { status: 'CONFIRMED', informant: informant ?? null };
  if (informant === undefined) throw new AllergyInformantRequiredError();
  return { status: 'UNCONFIRMED', informant };
}

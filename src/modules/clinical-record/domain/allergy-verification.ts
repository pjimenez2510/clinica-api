import type { AllergyInformant } from '../../../shared/clinical/patient-allergy.port';
import { AllergyInformantRequiredError } from './clinical-record.errors';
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

/**
 * EN-330 (D-397 B). How a refuted allergy comes back. Whoever prescribes
 * brings it back as it was; whoever does not brings back a CONFIRMED one as
 * an assertion nobody confirmed again, with who said it now —the one sent or
 * the one it had—. `null`: the verification does not change.
 */
export function reactivatedVerification(
  current: { status: 'CONFIRMED' | 'UNCONFIRMED'; informant: AllergyInformant | null }, // prettier-ignore
  prescribes: boolean,
  informant: AllergyInformant | undefined,
): { status: 'UNCONFIRMED'; informant: AllergyInformant } | null {
  if (prescribes || current.status === 'UNCONFIRMED') return null;
  const said = informant ?? current.informant;
  if (said === null) throw new AllergyInformantRequiredError();
  return { status: 'UNCONFIRMED', informant: said };
}

import type { AllergyVerification } from './patient-allergy.port';

/**
 * For tests: an allergy or an assertion confirmed by whoever recorded it,
 * as every one was before EN-323, with nobody named.
 */
export const CONFIRMED_ON_RECORDING: AllergyVerification = {
  status: 'CONFIRMED',
  informant: null,
  confirmedBy: null,
  confirmedAt: null,
};

/** For tests: the fields EN-323 added to an active allergy. */
export const RECORDED_AND_CONFIRMED = {
  recordedBy: null,
  verification: CONFIRMED_ON_RECORDING,
} as const;

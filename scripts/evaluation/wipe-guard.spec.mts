import { describe, expect, it } from 'vitest';

import {
  EVALUATION_MARK,
  refusalToWipe,
  type DatabaseFacts,
} from './wipe-guard.mts';

const empty: DatabaseFacts = { tables: 0, clinicalRows: 0, mark: null, signingCertificates: 0, authorisedVouchers: 0 }; // prettier-ignore
const evaluation: DatabaseFacts = { tables: 300, clinicalRows: 157, mark: EVALUATION_MARK, signingCertificates: 0, authorisedVouchers: 0 }; // prettier-ignore
const ok = {
  database: 'clinica_x',
  confirmed: 'clinica_x',
  sriEnvironment: '1',
};

describe('db:evaluacion wipe guard', () => {
  it('DATA-EVAL-6 control: an empty base or one this command seeded, named exactly, is wiped', () => {
    expect(refusalToWipe(ok, empty)).toBeNull();
    expect(refusalToWipe(ok, evaluation)).toBeNull();
    expect(
      refusalToWipe({ ...ok, sriEnvironment: undefined }, evaluation),
    ).toBeNull();
  });

  it('DATA-EVAL-6 the base must be named exactly, and never clinica_sri', () => {
    expect(refusalToWipe({ ...ok, confirmed: undefined }, empty)).toMatch(
      /--si-borrar=clinica_x/,
    );
    expect(refusalToWipe({ ...ok, confirmed: 'clinica' }, empty)).toMatch(
      /--si-borrar=clinica_x/,
    );
    expect(refusalToWipe({ database: 'clinica_sri', confirmed: 'clinica_sri', sriEnvironment: '1' }, empty)).not.toBeNull(); // prettier-ignore
  });

  it('DATA-EVAL-6 refuses a base with clinical data it did not seed, a signing certificate or an authorised voucher', () => {
    expect(refusalToWipe(ok, { ...evaluation, mark: null })).toMatch(
      /no la sembró/,
    );
    expect(
      refusalToWipe(ok, { ...evaluation, signingCertificates: 1 }),
    ).toMatch(/certificado/);
    expect(refusalToWipe(ok, { ...evaluation, authorisedVouchers: 1 })).toMatch(
      /autorizad/,
    );
  });

  it('DATA-EVAL-6 refuses outside the SRI testing environment: its invoices are fictitious', () => {
    expect(refusalToWipe({ ...ok, sriEnvironment: '2' }, empty)).toMatch(
      /pruebas/,
    );
  });
});

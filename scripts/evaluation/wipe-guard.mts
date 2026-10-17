/**
 * When `pnpm db:evaluacion` may wipe a database. It seeds a fictitious clinic
 * with 156 invoices under the author's RUC, so it must never land on a base
 * that holds anything real: a mistyped command or a line taken from the shell
 * history on a server that has become the clinic's.
 */
export const EVALUATION_MARK = 'clinica:base-de-evaluacion';

export interface DatabaseFacts {
  tables: number;
  /** Patients plus attentions: anything somebody would miss. */
  clinicalRows: number;
  /** `COMMENT ON DATABASE`, written by this command when it finishes. */
  mark: string | null;
  signingCertificates: number;
  authorisedVouchers: number;
}

export function refusalToWipe(
  run: { database: string; confirmed: string | undefined; sriEnvironment: string | undefined }, // prettier-ignore
  facts: DatabaseFacts,
): string | null {
  if (run.database === 'clinica_sri') return 'Nunca sobre clinica_sri.';
  if (run.confirmed !== run.database) {
    return `Esto BORRA la base «${run.database}». Repita con --si-borrar=${run.database}.`;
  }
  // Its invoices are fictitious: they may only ever reach the SRI's testing
  // environment (D-275 §5).
  if ((run.sriEnvironment ?? '1') !== '1') {
    return 'SRI_ENVIRONMENT no es 1: la base de evaluación solo existe con el SRI en pruebas.';
  }
  if (facts.signingCertificates > 0) {
    return 'La base tiene un certificado de firma subido: no se borra.';
  }
  if (facts.authorisedVouchers > 0) {
    return 'La base tiene comprobantes autorizados por el SRI: no se borra.';
  }
  if (facts.clinicalRows > 0 && facts.mark !== EVALUATION_MARK) {
    return 'La base tiene pacientes o atenciones y este comando no la sembró: no se borra.';
  }
  return null;
}

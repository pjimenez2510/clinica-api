import { ConflictError } from './domain-error';

/**
 * «Esa ficha no está abierta», for the two modules that write on a chart they
 * do not own: `encounter` (opening an attention, the vitals history) and
 * `clinical-record` (an allergy, «sin alergias conocidas», a history entry).
 *
 * WHY IN `shared`: the `code` is a public contract, and which module emitted
 * it must not change the string a client branches on. Importing the class
 * across modules is what `sin-imports-entre-modulos` refuses — the same path
 * `patient-merged.error.ts` and `catalog-reference.errors.ts` took (BA-3).
 */

/**
 * EN-001. The chart named has no open history: it does not exist, or a merge
 * absorbed it.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY IT IS A CONFLICT AND NOT A «PACIENTE NO ENCONTRADO»
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Art. 4 of A.M. 00115-2021 requires the history to be OPEN BEFORE the
 * attention starts. What this refuses is the shortcut of opening the attention
 * first and inventing the chart afterwards with whatever the doctor remembers
 * — which is how the duplicates PA-043 exists to repair get created. The way
 * out is to register the patient, and the sentence says so.
 *
 * ⚠️ AN ABSORBED CHART LANDS HERE TOO AND ITS SURVIVING NUMBER IS *NOT* NAMED.
 * `PatientMergedError` publishes the surviving MRN, and that is right on a
 * route of the patient register, where the caller already holds the chart.
 * Here the caller may hold nothing at all, so the MRN of somebody else's chart
 * would be a datum this endpoint handed out one guess at a time.
 */
export class PatientChartNotOpenError extends ConflictError {
  readonly code = 'PATIENT_CHART_NOT_OPEN';
  override readonly userTitle =
    'Ese paciente no tiene historia clínica abierta. Regístrelo en el fichero antes de abrir la atención';

  constructor() {
    super('Patient chart does not exist or was absorbed by a merge', {}, [
      {
        field: 'patientId',
        code: 'PATIENT_CHART_NOT_OPEN',
        message: 'Seleccione un paciente con ficha vigente',
      },
    ]);
  }
}

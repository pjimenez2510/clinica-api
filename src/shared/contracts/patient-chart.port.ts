/**
 * EN-001, PA-045. «¿Existe esta ficha y no la absorbió una fusión?», asked by
 * the modules that write on a patient's chart without owning `patient`
 * (audit BA-2, BA-3; ADR-008 amendment of 23-11, rule 6).
 *
 * `patients` owns the table and answers. `clinical-record` asks before it
 * records an allergy or a history entry: an absorbed chart is not written on.
 *
 * NOT THE NAME, NOT THE DOCUMENT, NOT THE BIRTH DATE: the two facts a writer
 * needs and no more, so nothing else crosses the boundary or reaches a log.
 */
export interface PatientChartStatus {
  id: string;
  /** Non-null when a merge absorbed this chart: it no longer opens (PA-045). */
  mergedIntoId: string | null;
}

export interface PatientChartLookup {
  /** `null` when no chart has that id. */
  findPatientChart(patientId: string): Promise<PatientChartStatus | null>;
}

/** Injection token. No caller ever names the adapter. */
export const PATIENT_CHART_LOOKUP = Symbol('PatientChartLookup');

import type { SavedVitals } from '../domain/chart-context';

/**
 * AS-470. The vitals saved for an attention (`encounter_vitals`), which the
 * assistant reads to put them beside the conversation. `encounter` owns the
 * table; this module reads it through its own adapter, as the history does
 * (`ClinicalHistoryReader`), and never writes it.
 */
export interface EncounterVitalsReader {
  /** The attention's row, or null when nothing was saved. */
  savedFor(encounterId: string): Promise<SavedVitals | null>;
}

export const ENCOUNTER_VITALS_READER = Symbol('ENCOUNTER_VITALS_READER');

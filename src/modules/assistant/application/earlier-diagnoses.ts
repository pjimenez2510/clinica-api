import type { Cie10Lookup } from '../../../shared/clinical/cie10-lookup.port';
import type {
  CodingContextReader,
  CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import type { OfferedCode } from '../domain/problem-coding';

/** AS-470. The earlier diagnoses sent, most used first. */
export const EARLIER_DIAGNOSES = 5;

/**
 * AS-470, AS-474. The definitive codes of the person's earlier attentions within
 * `sites` (EN-121, the reach of EN-184's «subsecuente»), most used first,
 * each as the catalogue offers it on the attention's clinical date; a code
 * the catalogue no longer has in force is left out.
 */
export async function earlierDiagnoses(
  readers: { context: CodingContextReader; catalogue: Cie10Lookup },
  encounter: CodingEncounter,
  sites: 'all' | readonly string[],
): Promise<(OfferedCode & { times: number })[]> {
  // Revisión clínica I4. A presumptive diagnosis is not what the chart says.
  const used = await readers.context.patientHistory(encounter.patientId, encounter.id, sites, EARLIER_DIAGNOSES, { definitiveOnly: true }); // prettier-ignore
  if (used.length === 0) return [];
  const entries = await readers.catalogue.resolveWritten(
    used.map(({ code }) => code),
    encounter.clinicalDate,
  );
  return used.flatMap(({ code, times }, index) => {
    const entry = entries[index];
    return entry && entry.code === code ? [{ ...entry, times }] : [];
  });
}

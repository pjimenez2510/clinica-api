import { Inject, Injectable } from '@nestjs/common';

import {
  ALLERGY_ABSENCE_READER,
  type AllergyAbsenceReader,
} from '../../../shared/clinical/allergy-absence.port';
import {
  CHART_BACKGROUND_READER,
  type ChartBackgroundReader,
} from '../../../shared/clinical/chart-background.port';
import {
  CIE10_LOOKUP,
  type Cie10Lookup,
} from '../../../shared/clinical/cie10-lookup.port';
import {
  CODING_CONTEXT_READER,
  type CodingContextReader,
  type CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  SURVIVING_CHART_ALLERGY_READER,
  type SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import type { ChartContext } from '../domain/chart-context';

import {
  ENCOUNTER_VITALS_READER,
  type EncounterVitalsReader,
} from './encounter-vitals.reader';

/** AS-470. The earlier diagnoses sent, most used first. */
export const EARLIER_DIAGNOSES = 5;

/**
 * AS-470, AS-473, AS-474 (D-292 §4). What the chart records of an attention,
 * read for the assistant through the readers the chart's own screen uses:
 * the allergies, «sin alergias» and history of the surviving chart (D-169.2),
 * the vitals saved for this attention, and the codes of earlier attentions
 * named by the catalogue in force on its clinical date. It reads and never
 * writes; the pseudonymizer clears it with the text it goes with.
 */
@Injectable()
export class ChartContextService {
  constructor(
    @Inject(ENCOUNTER_VITALS_READER) private readonly vitals: EncounterVitalsReader, // prettier-ignore
    @Inject(SURVIVING_CHART_ALLERGY_READER) private readonly allergies: SurvivingChartAllergyReader, // prettier-ignore
    @Inject(ALLERGY_ABSENCE_READER) private readonly absences: AllergyAbsenceReader, // prettier-ignore
    @Inject(CHART_BACKGROUND_READER) private readonly chart: ChartBackgroundReader, // prettier-ignore
    @Inject(CODING_CONTEXT_READER) private readonly context: CodingContextReader, // prettier-ignore
    @Inject(CIE10_LOOKUP) private readonly catalogue: Cie10Lookup,
  ) {}

  /** AS-470. Everything the chart records; `sites` bound the earlier diagnoses (EN-121). */
  async read(
    encounter: CodingEncounter,
    sites: 'all' | readonly string[],
  ): Promise<ChartContext> {
    const survivor = await this.chart.survivorOf(encounter.patientId);
    const [vitals, allergies, absence, history, diagnoses] = await Promise.all([
      this.vitals.savedFor(encounter.id),
      this.allergies.activeForSurvivorOf(encounter.patientId),
      this.absences.standingAbsenceFor(survivor),
      this.chart.activeHistory(survivor),
      this.diagnoses(encounter, sites),
    ]);
    return {
      vitals: vitals && { encounterId: encounter.id, values: vitals },
      allergies: allergies.map((each) => ({
        substance: each.substanceText,
        reaction: each.reaction,
      })),
      noKnownAllergies: absence !== null,
      history: history.map(({ kind, description, relative }) => ({ kind, description, relative })), // prettier-ignore
      diagnoses,
    };
  }

  /**
   * AS-474. The codes of the person's earlier attentions within `sites`,
   * most used first, each with the catalogue's name; a code the catalogue
   * no longer has in force is left out.
   */
  async diagnoses(
    encounter: CodingEncounter,
    sites: 'all' | readonly string[],
  ): Promise<ChartContext['diagnoses']> {
    const used = await this.context.patientHistory(encounter.patientId, encounter.id, sites, EARLIER_DIAGNOSES); // prettier-ignore
    if (used.length === 0) return [];
    const entries = await this.catalogue.resolveWritten(
      used.map(({ code }) => code),
      encounter.clinicalDate,
    );
    return used.flatMap(({ code, times }, index) => {
      const entry = entries[index];
      return entry && entry.code === code
        ? [{ code, display: entry.display, times }]
        : [];
    });
  }
}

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
import {
  HISTORY_SUMMARY_SWITCH,
  type HistorySummarySwitch,
} from '../../../shared/clinical/history-summary-switch.port';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import type { ChartContext } from '../domain/chart-context';
import {
  historySummaryOf,
  type HistorySummary,
} from '../domain/history-summary';

import {
  CLINICAL_HISTORY_CLOCK,
  CLINICAL_HISTORY_READER,
  type ClinicalHistoryReader,
} from './clinical-history.reader';
import { HISTORY_LIMITS } from './clinical-history.service';

import { earlierDiagnoses } from './earlier-diagnoses';
import {
  ENCOUNTER_VITALS_READER,
  type EncounterVitalsReader,
} from './encounter-vitals.reader';

/** AS-470 (revisión clínica M2). The history entries sent, the most recent. */
export const HISTORY_SENT = 15;

/**
 * AS-539. The attentions read to find the three with a signed note: an
 * attention still open, or whose note was never signed, is passed over.
 */
export const ATTENTIONS_READ = 10;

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
    @Inject(HISTORY_SUMMARY_SWITCH) private readonly summarySwitch: HistorySummarySwitch, // prettier-ignore
    @Inject(CLINICAL_HISTORY_READER) private readonly history: ClinicalHistoryReader, // prettier-ignore
    @Inject(CLINICAL_HISTORY_CLOCK) private readonly clock: () => Date,
  ) {}

  /** AS-470. Everything the chart records; `sites` bound the earlier diagnoses (EN-121). */
  async read(
    encounter: CodingEncounter,
    sites: 'all' | readonly string[],
  ): Promise<ChartContext> {
    const survivor = await this.chart.survivorOf(encounter.patientId);
    const [vitals, allergies, absence, history, diagnoses, summary] = await Promise.all([
      this.vitals.savedFor(encounter.id),
      this.allergies.activeForSurvivorOf(encounter.patientId),
      this.absences.standingAbsenceFor(survivor),
      this.chart.activeHistory(survivor),
      this.diagnoses(encounter, sites),
      this.summaryOf(encounter, survivor),
    ]); // prettier-ignore
    return {
      // AS-537. Off, not even the key: the chart is the one of AS-470.
      ...(summary && { summary }),
      vitals: vitals && { encounterId: encounter.id, values: vitals },
      allergies: allergies.map((each) => ({
        substance: each.substanceText,
        reaction: each.reaction,
      })),
      noKnownAllergies: absence !== null,
      // M2. The most recent ones: the reader gives them oldest first (M1).
      history: history.slice(-HISTORY_SENT).map(({ kind, description, relative }) => ({ kind, description, relative })), // prettier-ignore
      diagnoses,
    };
  }

  /** AS-474. The codes of earlier attentions within `sites`, named by the catalogue. */
  diagnoses(
    encounter: CodingEncounter,
    sites: 'all' | readonly string[],
  ): Promise<ChartContext['diagnoses']> {
    return earlierDiagnoses({ context: this.context, catalogue: this.catalogue }, encounter, sites); // prettier-ignore
  }

  /** AS-545. The summary alone, for the reading of problems (D1). */
  async summary(encounter: CodingEncounter): Promise<HistorySummary | null> {
    return this.summaryOf(encounter, await this.chart.survivorOf(encounter.patientId)); // prettier-ignore
  }

  /**
   * AS-537 to AS-540. Null with the attention's site off. On, the surviving
   * chart (and what it absorbed) at the attention's site only (EN-121): the
   * draft is written in the background, without the practitioner's sites.
   */
  private async summaryOf(
    encounter: CodingEncounter,
    survivor: string,
  ): Promise<HistorySummary | null> {
    if (!(await this.summarySwitch.isOnAt(encounter.siteId))) return null;
    const query = { patientId: survivor, sites: [encounter.siteId] };
    const [lines, attentions, results] = await Promise.all([
      this.history.prescribedLines(query, HISTORY_LIMITS.prescriptions),
      this.history.summaryAttentions(query, ATTENTIONS_READ),
      this.history.results(query, HISTORY_LIMITS.results),
    ]);
    return historySummaryOf({
      lines,
      attentions: attentions.map((each) => ({
        ...each,
        // AS-544. What was prescribed in it, for the barrier.
        medicines: lines.filter((line) => line.encounterId === each.encounterId).map((line) => line.genericName), // prettier-ignore
      })),
      results,
      today: clinicalDateOf(this.clock()),
      currentEncounterId: encounter.id,
    });
  }
}

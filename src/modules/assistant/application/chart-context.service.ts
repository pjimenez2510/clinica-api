import { Inject, Injectable } from '@nestjs/common';

import {
  ALLERGY_ABSENCE_READER,
  type AllergyAbsenceReader,
} from '../../../shared/clinical/allergy-absence.port';
import {
  ARRIVAL_REFERRAL_READER,
  type ArrivalReferralReader,
} from '../../../shared/clinical/arrival-referral.port';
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

import { earlierDiagnoses } from './earlier-diagnoses';
import {
  ENCOUNTER_VITALS_READER,
  type EncounterVitalsReader,
} from './encounter-vitals.reader';

/** AS-470 (revisión clínica M2). The history entries sent, the most recent. */
export const HISTORY_SENT = 15;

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
    @Inject(ARRIVAL_REFERRAL_READER) private readonly referrals: ArrivalReferralReader, // prettier-ignore
  ) {}

  /** AS-470. Everything the chart records; `sites` bound the earlier diagnoses (EN-121). */
  async read(
    encounter: CodingEncounter,
    sites: 'all' | readonly string[],
  ): Promise<ChartContext> {
    const survivor = await this.chart.survivorOf(encounter.patientId);
    const [vitals, allergies, absence, history, diagnoses, referral] =
      await Promise.all([
        this.vitals.savedFor(encounter.id),
        this.allergies.activeForSurvivorOf(encounter.patientId),
        this.absences.standingAbsenceFor(survivor),
        this.chart.activeHistory(survivor),
        this.diagnoses(encounter, sites),
        // AS-536. The referral of the arrival the attention was born from.
        this.referrals.referralOfEncounter(encounter.id),
      ]);
    return {
      vitals: vitals && { encounterId: encounter.id, values: vitals },
      allergies: allergies.map((each) => ({
        substance: each.substanceText,
        reaction: each.reaction,
      })),
      noKnownAllergies: absence !== null,
      // M2. The most recent ones: the reader gives them oldest first (M1).
      history: history.slice(-HISTORY_SENT).map(({ kind, description, relative }) => ({ kind, description, relative })), // prettier-ignore
      diagnoses,
      // AS-536. The origin and the reason, field by field: whatever else a
      // reader handed over —never the sheet— stays here.
      arrivalReferral: referral && {
        origin: referral.origin,
        reason: referral.reason,
      },
    };
  }

  /** AS-474. The codes of earlier attentions within `sites`, named by the catalogue. */
  diagnoses(
    encounter: CodingEncounter,
    sites: 'all' | readonly string[],
  ): Promise<ChartContext['diagnoses']> {
    return earlierDiagnoses({ context: this.context, catalogue: this.catalogue }, encounter, sites); // prettier-ignore
  }
}

import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { writeAudit } from '../../../shared/audit/access-audit.port';
import {
  SURVIVING_CHART_ALLERGY_READER,
  type SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import type { ScopedRequester } from '../../../shared/kernel/requester';
import {
  ALLERGY_INQUIRY_REPOSITORY,
  type AllergyInquiryRepository,
  type AllergyInquiryView,
} from '../domain/allergy-inquiry.repository';
import {
  AllergyStatusKnownError,
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
} from '../domain/encounter.errors';
import {
  ENCOUNTER_REPOSITORY,
  type EncounterRepository,
} from '../domain/encounter.repository';
import { acceptsNewClinicalContent } from '../domain/encounter-state';
import {
  PATIENT_BACKGROUND_READER,
  type PatientBackgroundReader,
} from '../../../shared/contracts/patient-background.port';

/** The trail's name for the mark: a read of the attention's allergies. */
const RESOURCE_TYPE = 'encounter_allergy_inquiry';

/**
 * EN-326, D-391. «No se pudo preguntar» por las alergias, in an open
 * attention, once, and only while the chart does not already say.
 */
@Injectable()
export class AllergyInquiryService {
  constructor(
    @Inject(ENCOUNTER_REPOSITORY)
    private readonly encounters: EncounterRepository,
    @Inject(ALLERGY_INQUIRY_REPOSITORY)
    private readonly inquiries: AllergyInquiryRepository,
    @Inject(SURVIVING_CHART_ALLERGY_READER)
    private readonly allergies: SurvivingChartAllergyReader,
    @Inject(PATIENT_BACKGROUND_READER)
    private readonly absences: PatientBackgroundReader,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(AllergyInquiryService.name);
  }

  async markUnascertained(
    encounterId: string,
    reason: string | undefined,
    requester: ScopedRequester,
  ): Promise<AllergyInquiryView> {
    const encounter = await this.encounters.findById({
      encounterId,
      sites: requester.sites,
    });
    if (!encounter) throw new EncounterNotFoundError();
    if (!acceptsNewClinicalContent(encounter.status)) {
      throw new EncounterAlreadyClosedError(encounter.status);
    }
    if (await this.statusKnown(encounter.patientId)) {
      throw new AllergyStatusKnownError();
    }
    const inquiry = await this.inquiries.record({
      encounterId: encounter.id,
      recordedById: requester.userId,
      recordedAt: new Date(),
      reason: reason?.trim() || null,
      audit: writeAudit(requester, RESOURCE_TYPE, 'CREATE'),
    });
    this.logger.info(
      { action: 'ALLERGY_INQUIRY_UNASCERTAINED' },
      'allergy inquiry unascertained',
    );
    return inquiry;
  }

  private async statusKnown(patientId: string): Promise<boolean> {
    const [allergies, absence] = await Promise.all([
      this.allergies.activeForSurvivorOf(patientId),
      this.absences.standingAbsenceFor(patientId),
    ]);
    return allergies.length > 0 || absence !== null;
  }
}

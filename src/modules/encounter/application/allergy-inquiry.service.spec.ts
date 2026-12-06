import { PinoLogger } from 'nestjs-pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RECORDED_AND_CONFIRMED } from '../../../shared/clinical/allergy-verification.fixtures';
import type {
  ActiveAllergy,
  SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import type { ScopedRequester } from '../../../shared/kernel/requester';
import type {
  AllergyInquiryView,
  NewAllergyInquiry,
} from '../domain/allergy-inquiry.repository';
import {
  AllergyStatusKnownError,
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
} from '../domain/encounter.errors';
import type {
  EncounterRepository,
  EncounterView,
} from '../domain/encounter.repository';
import type {
  AllergyAbsenceAssertion,
  PatientBackgroundReader,
} from '../../../shared/contracts/patient-background.port';
import { AllergyInquiryService } from './allergy-inquiry.service';

/**
 * EN-326 against in-memory ports: which attentions take the mark and what is
 * written. That the database refuses a second one, and that it never changes,
 * is in the integration suite.
 */

const ENCOUNTER = 'encounter-1';
const PATIENT = 'patient-1';

const requester: ScopedRequester = {
  userId: 'user-nurse',
  sites: ['site-1'],
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

class FakeEncounters {
  status = 'OPEN';
  present = true;
  asked: unknown[] = [];

  findById(query: unknown): Promise<EncounterView | null> {
    this.asked.push(query);
    if (!this.present) return Promise.resolve(null);
    return Promise.resolve({
      id: ENCOUNTER,
      patientId: PATIENT,
      status: this.status,
    } as unknown as EncounterView);
  }
}

class FakeInquiries {
  written: NewAllergyInquiry[] = [];

  record(inquiry: NewAllergyInquiry): Promise<AllergyInquiryView> {
    this.written.push(inquiry);
    return Promise.resolve({
      recordedBy: { id: inquiry.recordedById, name: 'Carmen Salazar' },
      recordedAt: inquiry.recordedAt,
      reason: inquiry.reason,
    });
  }

  findFor(): Promise<AllergyInquiryView | null> {
    return Promise.resolve(null);
  }
}

class FakeAllergies implements SurvivingChartAllergyReader {
  rows: ActiveAllergy[] = [];

  activeForSurvivorOf(): Promise<readonly ActiveAllergy[]> {
    return Promise.resolve(this.rows);
  }
}

class FakeAbsences {
  standing: AllergyAbsenceAssertion | null = null;

  standingAbsenceFor(): Promise<AllergyAbsenceAssertion | null> {
    return Promise.resolve(this.standing);
  }
}

describe('«no se pudo preguntar» por las alergias (EN-326)', () => {
  let encounters: FakeEncounters;
  let inquiries: FakeInquiries;
  let allergies: FakeAllergies;
  let absences: FakeAbsences;
  let service: AllergyInquiryService;

  beforeEach(() => {
    encounters = new FakeEncounters();
    inquiries = new FakeInquiries();
    allergies = new FakeAllergies();
    absences = new FakeAbsences();
    const logger = {
      setContext: vi.fn(),
      info: vi.fn(),
    } as unknown as PinoLogger;
    service = new AllergyInquiryService(
      encounters as unknown as EncounterRepository,
      inquiries,
      allergies,
      absences as unknown as PatientBackgroundReader,
      logger,
    );
  });

  it('EN-326 lo registra en una atención abierta, con quién, el motivo recortado y su rastro', async () => {
    const mark = await service.markUnascertained(
      ENCOUNTER,
      '  Paciente inconsciente ',
      requester,
    );

    expect(mark.reason).toBe('Paciente inconsciente');
    expect(inquiries.written).toHaveLength(1);
    expect(inquiries.written[0]).toMatchObject({
      encounterId: ENCOUNTER,
      recordedById: 'user-nurse',
      reason: 'Paciente inconsciente',
      audit: { resourceType: 'encounter_allergy_inquiry', action: 'CREATE' },
    });
    // Within the caller's sites, never every site.
    expect(encounters.asked).toEqual([
      { encounterId: ENCOUNTER, sites: requester.sites },
    ]);
  });

  it('EN-326 sin motivo, o con uno en blanco, guarda `null` y no una cadena vacía', async () => {
    await service.markUnascertained(ENCOUNTER, undefined, requester);
    await service.markUnascertained(ENCOUNTER, '   ', requester);

    expect(inquiries.written.map((row) => row.reason)).toEqual([null, null]);
  });

  it('EN-326 rechaza la atención que no existe o está fuera de sus sedes', async () => {
    encounters.present = false;

    await expect(
      service.markUnascertained(ENCOUNTER, undefined, requester),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
    expect(inquiries.written).toHaveLength(0);
  });

  it('EN-326 rechaza la atención cerrada', async () => {
    encounters.status = 'COMPLETED';

    await expect(
      service.markUnascertained(ENCOUNTER, undefined, requester),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
    expect(inquiries.written).toHaveLength(0);
  });

  it('EN-326 rechaza la marca cuando la ficha ya responde: una alergia activa o «sin alergias conocidas»', async () => {
    allergies.rows = [
      {
        id: 'allergy-1',
        patientId: PATIENT,
        substanceConceptId: null,
        substanceText: 'Penicilina',
        reaction: null,
        criticality: 'HIGH',
        recordedAt: new Date(0),
        ...RECORDED_AND_CONFIRMED,
      },
    ];
    await expect(
      service.markUnascertained(ENCOUNTER, undefined, requester),
    ).rejects.toBeInstanceOf(AllergyStatusKnownError);

    allergies.rows = [];
    absences.standing = {
      id: 'absence-1',
      patientId: PATIENT,
      assertedById: 'user-9',
      assertedByName: 'Ana Villacís',
      assertedAt: new Date(0),
      verification: RECORDED_AND_CONFIRMED.verification,
    };
    await expect(
      service.markUnascertained(ENCOUNTER, undefined, requester),
    ).rejects.toBeInstanceOf(AllergyStatusKnownError);

    expect(inquiries.written).toHaveLength(0);
  });
});

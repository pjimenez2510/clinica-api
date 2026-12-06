import { beforeEach, describe, expect, it } from 'vitest';

import {
  CONFIRMED_ON_RECORDING,
  RECORDED_AND_CONFIRMED,
} from '../../../shared/clinical/allergy-verification.fixtures';
import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import type {
  ActiveAllergy,
  ActiveAllergyReader,
  SurvivingChartAllergyReader,
} from '../../../shared/clinical/patient-allergy.port';
import type {
  AppointmentForProposal,
  ChartSummaryQuery,
  ChartSummaryRepository,
  PreviousEncounterSummary,
  PriorAttention,
  PriorCategoryQuery,
  PriorDiagnosis,
} from '../domain/chart-summary.repository';
import type {
  EncounterQuery,
  EncounterRepository,
  EncounterView,
} from '../domain/encounter.repository';
import { EncounterNotFoundError } from '../domain/encounter.errors';
import type {
  AllergyAbsenceAssertion,
  HistoryView,
  PatientBackgroundReader,
} from '../../../shared/contracts/patient-background.port';

import type { AllergyInquiryView } from '../domain/allergy-inquiry.repository';
import { ChartSummaryService } from './chart-summary.service';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * EN-159 to EN-161. The history a doctor has in front of them, as a use case.
 *
 * WHAT A DOUBLE PROVES HERE: that the chart comes off the ATTENTION and never
 * off the request, that today's consultation is not listed as its own history,
 * that the list is bounded and says how much it left out, that ONE audit row
 * is written and not one per attention, and — the requirement that is an
 * absence — that no note text ever travels.
 *
 * ⚠️ NOT HERE: that the reads follow a merged chart (PA-055). A double answers
 * whatever it was told to; that one is exercised against a real PostgreSQL in
 * `test/integration/encounter-chart-summary.spec.ts`.
 */

const SITE = 'site-1';
const ENCOUNTER = 'encounter-today';
const PATIENT = 'patient-1';

const requester: ScopedRequester = {
  userId: 'user-1',
  sites: [SITE],
  ip: '10.0.0.9',
  userAgent: 'vitest',
};

const anEncounter = (
  overrides: Partial<EncounterView> = {},
): EncounterView => ({
  id: ENCOUNTER,
  siteId: SITE,
  practitionerId: 'practitioner-1',
  patientId: PATIENT,
  agendaEntryId: null,
  startedAt: new Date('2026-08-20T14:00:00Z'),
  endedAt: null,
  status: 'OPEN',
  careModality: 'MORBIDITY',
  careSetting: 'INTRAMURAL',
  carePlace: 1,
  medicoDelBarrio: false,
  visitSequence: 'SUBSEQUENT',
  ageYears: 36,
  ageMonths: 2,
  ageDays: 4,
  siteAltitudeMeters: 2850,
  dischargeCondition: null,
  closedById: null,
  closedAt: null,
  closedBySubstituteReason: null,
  annulment: null,
  interruption: null,
  hold: null,
  ...overrides,
});

const aPrevious = (
  overrides: Partial<PreviousEncounterSummary> = {},
): PreviousEncounterSummary => ({
  id: 'encounter-old',
  siteId: SITE,
  startedAt: new Date('2026-05-11T14:00:00Z'),
  status: 'COMPLETED',
  careModality: 'MORBIDITY',
  careSetting: 'INTRAMURAL',
  visitSequence: 'FIRST_TIME',
  dischargeCondition: 'ALIVE',
  diagnoses: [
    {
      cie10Code: 'J020',
      cie10Display: 'Faringitis estreptocócica',
      certainty: 'DEFINITIVE',
      rank: 1,
    },
  ],
  vitals: {
    weightKg: 68.4,
    heightCm: 165,
    bmi: 25.13,
    systolicBp: 120,
    diastolicBp: 80,
    temperatureC: 36.8,
    measuredAt: new Date('2026-05-11T14:05:00Z'),
  },
  ...overrides,
});

class FakeEncounters {
  stored: EncounterView | null = anEncounter();
  /** EN-237. The chart that absorbed the attention's own, when one did. */
  survivor: { id: string; mrn: string } | null = null;

  findSurvivingChart(): Promise<{ id: string; mrn: string } | null> {
    return Promise.resolve(this.survivor);
  }

  findById(query: EncounterQuery): Promise<EncounterView | null> {
    if (this.stored === null) return Promise.resolve(null);
    const inScope =
      query.sites === 'all' || query.sites.includes(this.stored.siteId);
    return Promise.resolve(
      query.encounterId === this.stored.id && inScope ? this.stored : null,
    );
  }
}

class FakeSummaries implements ChartSummaryRepository {
  queries: ChartSummaryQuery[] = [];
  rows: PreviousEncounterSummary[] = [aPrevious()];
  total = 1;

  previousEncounters(
    query: ChartSummaryQuery,
  ): Promise<PreviousEncounterSummary[]> {
    this.queries.push(query);
    return Promise.resolve(this.rows.slice(0, query.limit));
  }

  countEncounters(query: ChartSummaryQuery): Promise<number> {
    this.queries.push(query);
    return Promise.resolve(this.total);
  }

  priorCategory: PriorDiagnosis | null = null;
  categoryQueries: PriorCategoryQuery[] = [];
  code: string | null = 'E119';
  appointment: AppointmentForProposal | null = null;
  lastInService: PriorAttention | null = null;

  priorDiagnosisInCategory(
    query: PriorCategoryQuery,
  ): Promise<PriorDiagnosis | null> {
    this.categoryQueries.push(query);
    return Promise.resolve(this.priorCategory);
  }

  appointmentForProposal(): Promise<AppointmentForProposal | null> {
    return Promise.resolve(this.appointment);
  }

  latestAttentionPossiblyInService(): Promise<PriorAttention | null> {
    return Promise.resolve(this.lastInService);
  }

  anywhere = false;

  anyQueries: unknown[] = [];
  anyAttentionPossiblyInService(query: unknown): Promise<boolean> {
    this.anyQueries.push(query);
    return Promise.resolve(this.anywhere || this.lastInService !== null);
  }

  cie10CodeOf(): Promise<string | null> {
    return Promise.resolve(this.code);
  }
}

class FakeActiveReader
  implements ActiveAllergyReader, SurvivingChartAllergyReader
{
  asked: string[] = [];
  rows: ActiveAllergy[] = [
    {
      id: 'allergy-1',
      patientId: PATIENT,
      substanceConceptId: 'cnmb-1',
      substanceText: 'Penicilina',
      reaction: 'Anafilaxia',
      criticality: 'HIGH',
      recordedAt: new Date('2026-05-11T14:20:00Z'),
      ...RECORDED_AND_CONFIRMED,
    },
  ];

  activeFor(chartId: string): Promise<readonly ActiveAllergy[]> {
    this.asked.push(chartId);
    return Promise.resolve(this.rows);
  }

  /** EN-237. The same list, climbing to the survivor in its own statement. */
  activeForSurvivorOf(chartId: string): Promise<readonly ActiveAllergy[]> {
    this.asked.push(chartId);
    return Promise.resolve(this.rows);
  }
}

/**
 * EN-087. Only `standingAbsenceFor`, which is the one method this read model
 * calls.
 *
 * The four write methods throw rather than returning something plausible: a
 * read model that quietly wrote an allergy is a defect a double should make
 * loud, not absorb.
 */
/** EN-085. Only `listFor`, which is all the summary reads. */
class FakeHistory {
  rows: HistoryView[] = [];

  activeFor(): Promise<HistoryView[]> {
    // The adapter filters in the database; the fake does the same, so the
    // summary is tested for passing on what it is given.
    return Promise.resolve(this.rows.filter((row) => row.refutedAt === null));
  }
}

const anEntry = (overrides: Partial<HistoryView> = {}): HistoryView => ({
  id: 'history-1',
  patientId: PATIENT,
  kind: 'FAMILY',
  description: 'Diabetes tipo 2',
  relative: 'Madre',
  recordedAt: new Date(0),
  recordedBy: { id: 'user-nurse', name: 'Carmen Salazar' },
  refutedAt: null,
  refutedNotes: null,
  refutedBy: null,
  changedAt: null,
  ...overrides,
});

class FakeAllergyRecords {
  asked: string[] = [];
  standing: AllergyAbsenceAssertion | null = null;

  standingAbsenceFor(chartId: string): Promise<AllergyAbsenceAssertion | null> {
    this.asked.push(chartId);
    return Promise.resolve(this.standing);
  }
}

/** EN-326. The attention's «no se pudo preguntar», if any. */
class FakeInquiries {
  mark: AllergyInquiryView | null = null;
  asked: string[] = [];

  record(): Promise<AllergyInquiryView> {
    throw new Error('the summary never writes');
  }

  findFor(encounterId: string): Promise<AllergyInquiryView | null> {
    this.asked.push(encounterId);
    return Promise.resolve(this.mark);
  }
}

const anInquiry = (): AllergyInquiryView => ({
  recordedBy: { id: 'user-nurse', name: 'Carmen Salazar' },
  recordedAt: new Date(0),
  reason: 'Paciente inconsciente',
});

const anAssertion = (
  overrides: Partial<AllergyAbsenceAssertion> = {},
): AllergyAbsenceAssertion => ({
  id: 'absence-1',
  patientId: PATIENT,
  assertedById: 'user-9',
  assertedByName: 'Ana Villacís',
  assertedAt: new Date('2026-03-14T15:00:00Z'),
  verification: CONFIRMED_ON_RECORDING,
  ...overrides,
});

describe('la historia a la vista durante la consulta', () => {
  let encounters: FakeEncounters;
  let summaries: FakeSummaries;
  let reader: FakeActiveReader;
  let allergyRecords: FakeAllergyRecords;
  let audit: AccessAuditRecorder & { entries: AccessAuditEntry[] };
  let service: ChartSummaryService;
  let history: FakeHistory;
  let inquiries: FakeInquiries;

  beforeEach(() => {
    inquiries = new FakeInquiries();
    encounters = new FakeEncounters();
    summaries = new FakeSummaries();
    reader = new FakeActiveReader();
    allergyRecords = new FakeAllergyRecords();
    history = new FakeHistory();
    const entries: AccessAuditEntry[] = [];
    audit = {
      entries,
      record: (entry: AccessAuditEntry) => {
        entries.push(entry);
        return Promise.resolve();
      },
    };

    service = new ChartSummaryService(
      summaries,
      reader,
      {
        standingAbsenceFor: (chartId) =>
          allergyRecords.standingAbsenceFor(chartId),
        activeHistoryFor: () => history.activeFor(),
      } satisfies PatientBackgroundReader,
      encounters as unknown as EncounterRepository,
      audit,
      inquiries,
    );
  });

  it('EN-184 propone «subsecuente» con la atención que lo justifica, comparando la CATEGORÍA', async () => {
    summaries.code = 'E116';
    summaries.priorCategory = {
      encounterStartedAt: new Date(0),
      cie10Code: 'E119',
      cie10Display: 'Diabetes mellitus tipo 2 sin complicaciones',
    };

    const proposal = await service.occurrenceProposal(ENCOUNTER, 'concept-1', requester); // prettier-ignore

    expect(proposal.proposed).toBe('SUBSEQUENT');
    expect(proposal.basis?.cie10Code).toBe('E119');
    expect(summaries.categoryQueries[0]).toMatchObject({
      category: 'E11',
      encounterId: ENCOUNTER,
      patientId: PATIENT,
    });
    expect(audit.entries).toHaveLength(1);
  });

  it('EN-184 sin esa categoría antes, propone «primera vez» sin base', async () => {
    const proposal = await service.occurrenceProposal(ENCOUNTER, 'concept-1', requester); // prettier-ignore

    expect(proposal).toEqual({ proposed: 'FIRST_TIME', basis: null });
  });

  it('EN-185 sin ninguna atención que pueda ser del servicio, «primera vez» es cierta y se propone', async () => {
    summaries.appointment = { patientId: PATIENT, specialtyId: 'medicina' };

    const proposal = await service.visitSequenceProposal('entry-1', requester);

    expect(proposal).toEqual({ proposed: 'FIRST_TIME', specialtyKnown: true, last: null, elsewhere: false }); // prettier-ignore
    expect(audit.entries).toHaveLength(1);
  });

  it('EN-185 EN-007 con una atención anterior en el servicio NO propone: la devuelve para decidir', async () => {
    summaries.appointment = { patientId: PATIENT, specialtyId: 'medicina' };
    summaries.lastInService = {
      startedAt: new Date(0),
      sameSpecialty: true,
      principal: { cie10Code: 'J020', cie10Display: 'Faringitis' },
    };

    const proposal = await service.visitSequenceProposal('entry-1', requester);

    expect(proposal.proposed).toBeNull();
    expect(proposal.last?.principal?.cie10Code).toBe('J020');
  });

  it('EN-185 una atención del servicio en una sede que no ve quita la certeza: no propone y no dice cuál', async () => {
    summaries.appointment = { patientId: PATIENT, specialtyId: 'medicina' };
    summaries.anywhere = true;

    expect(await service.visitSequenceProposal('entry-1', requester)).toEqual({
      proposed: null,
      specialtyKnown: true,
      last: null,
      elsewhere: true,
    });
  });

  it('EN-185 EN-313 una llegada sin cita, sin ninguna atención en ninguna sede, propone «primera vez»: ninguna puede ser del servicio', async () => {
    summaries.appointment = { patientId: PATIENT, specialtyId: null };

    expect(await service.visitSequenceProposal('entry-1', requester)).toEqual({
      proposed: 'FIRST_TIME',
      specialtyKnown: false,
      last: null,
      elsewhere: false,
    });
    // Without a specialty every earlier attention counts, at every site.
    expect(summaries.anyQueries).toEqual([{ patientId: PATIENT, specialtyId: null, agendaEntryId: 'entry-1' }]); // prettier-ignore
    expect(audit.entries).toHaveLength(1);
  });

  it('EN-185 EN-313 una llegada sin cita con cualquier atención anterior no propone ni dice cuál', async () => {
    summaries.appointment = { patientId: PATIENT, specialtyId: null };
    summaries.anywhere = true;

    expect(await service.visitSequenceProposal('entry-1', requester)).toEqual({
      proposed: null,
      specialtyKnown: false,
      last: null,
      elsewhere: false,
    });
  });

  it('EN-185 una cita fuera del alcance no propone ni deja rastro', async () => {
    summaries.appointment = null;
    expect((await service.visitSequenceProposal('entry-2', requester)).proposed).toBeNull(); // prettier-ignore
    expect(summaries.anyQueries).toEqual([]);
    expect(audit.entries).toHaveLength(0);
  });

  it('EN-159 devuelve alergias, atenciones anteriores y sus signos vitales en UNA respuesta', async () => {
    /**
     * Paso 4 del flujo: «mientras atiende, tiene delante la historia entera…
     * eso no es una pantalla aparte a la que hay que ir: es parte de la
     * consulta». Una pantalla que tiene que acordarse de pedir cinco cosas es
     * una que un día pide cuatro, y la que falta es la alergia.
     */
    const summary = await service.forEncounter(ENCOUNTER, requester);

    expect(summary.allergies).toHaveLength(1);
    expect(summary.allergies[0]?.substanceText).toBe('Penicilina');
    expect(summary.previousEncounters[0]?.diagnoses[0]?.cie10Code).toBe('J020');
    expect(summary.previousEncounters[0]?.vitals?.weightKg).toBe(68.4);
  });

  it('EN-159 toma la ficha de la ATENCIÓN y nunca de la petición', async () => {
    // Un `patientId` que el llamante pudiera nombrar convertiría un
    // `record:read` de una sede en una forma de leer los diagnósticos de
    // cualquier ficha de la clínica.
    await service.forEncounter(ENCOUNTER, requester);

    expect(reader.asked).toEqual([PATIENT]);
    expect(summaries.queries.every((q) => q.patientId === PATIENT)).toBe(true);
  });

  it('EN-237 lee la historia desde la ficha superviviente cuando la de la atención se unificó, y audita la que divulgó', async () => {
    encounters.survivor = { id: 'surviving', mrn: 'HC0000000002' };

    await service.forEncounter(ENCOUNTER, requester);

    // The allergies in the band's own statement, from the attention's chart;
    // «sin alergias conocidas» of the attention's chart, as the receta asks it.
    expect(reader.asked).toEqual([PATIENT]);
    expect(allergyRecords.asked).toEqual([PATIENT]);
    expect(summaries.queries.every((q) => q.patientId === 'surviving')).toBe(
      true,
    );
    expect(audit.entries.map((entry) => entry.resourceId)).toEqual([
      'surviving',
    ]);
  });

  it('EN-159 excluye la atención en curso de «las anteriores»', async () => {
    await service.forEncounter(ENCOUNTER, requester);

    expect(
      summaries.queries.every((q) => q.excludeEncounterId === ENCOUNTER),
    ).toBe(true);
  });

  it('EN-159 acota la lista y dice cuántas hay en total, para que el recorte se vea', async () => {
    /**
     * §7 bis: el problema documentado no es falta de datos, es fragmentación,
     * y un recorte que el lector no ve es una historia que parece más corta de
     * lo que es.
     */
    summaries.rows = Array.from({ length: 9 }, (_unused, index) =>
      aPrevious({ id: `encounter-${String(index)}` }),
    );
    summaries.total = 23;

    const summary = await service.forEncounter(ENCOUNTER, requester);

    expect(summary.previousEncounters).toHaveLength(5);
    expect(summary.totalEncounters).toBe(23);
  });

  it('EN-160 no lleva el texto de ninguna nota anterior: enlaza, no pega', async () => {
    /**
     * De una nota clínica de hoy, el 18% lo escribió su autor; el 46% está
     * copiado y el 36% importado, y cada 1% de texto importado añade 1,5% de
     * longitud. Lo que viaja aquí es el identificador de la atención, que se
     * abre por su propia ruta y deja su propia fila de bitácora.
     */
    const summary = await service.forEncounter(ENCOUNTER, requester);
    const previous = summary.previousEncounters[0];

    expect(previous?.id).toBe('encounter-old');
    expect(Object.keys(previous ?? {})).not.toContain('notes');
    expect(Object.keys(previous ?? {})).not.toContain('content');
  });

  it('EN-085 lleva los antecedentes vigentes que le da el repositorio', async () => {
    history.rows = [
      anEntry(),
      anEntry({
        id: 'history-2',
        kind: 'PERSONAL',
        description: 'Asma',
        relative: null,
        refutedAt: new Date(0),
        refutedNotes: 'Espirometría normal',
        refutedBy: { id: 'user-doctor', name: 'Ana Torres' },
      }),
    ];

    const summary = await service.forEncounter(ENCOUNTER, requester);

    expect(summary.history.map((entry) => entry.id)).toEqual(['history-1']);
  });

  it('EN-161 deja UNA fila de bitácora y no una por atención listada', async () => {
    /**
     * Abrir la historia de un paciente es el acto que se registra (EN-122), y
     * esto lleva diagnósticos. Lo que no puede hacer es dejar cuarenta filas
     * que no dicen nada y enterrar los accesos que importan (EN-123).
     */
    summaries.rows = Array.from({ length: 5 }, (_unused, index) =>
      aPrevious({ id: `encounter-${String(index)}` }),
    );

    await service.forEncounter(ENCOUNTER, requester);

    expect(audit.entries).toEqual([
      expect.objectContaining({
        resourceType: 'patient_chart_summary',
        resourceId: PATIENT,
        action: 'READ',
      }),
    ]);
  });

  it('EN-121 no audita ni responde una atención fuera del alcance del llamante', async () => {
    // Nada se divulgó, así que no hay acceso del que responder — y una fila
    // por identificador adivinado dejaría llenar el rastro de ruido.
    encounters.stored = anEncounter({ siteId: 'site-2' });

    await expect(
      service.forEncounter(ENCOUNTER, requester),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
    expect(audit.entries).toHaveLength(0);
  });

  it('EN-087 sirve «sin alergias conocidas» con quién y cuándo, junto a la lista y no en su lugar', async () => {
    /**
     * Es lo que convierte dos estados en tres. La lista vacía sola no
     * distingue «no tiene» de «no se preguntó», y el estándar es literal: «una
     * afirmación positiva por parte de un usuario clínico, y no una posición
     * por defecto afirmada por un sistema informático a falta de otra
     * información».
     */
    reader.rows = [];
    allergyRecords.standing = anAssertion();

    const summary = await service.forEncounter(ENCOUNTER, requester);

    expect(summary.allergies).toHaveLength(0);
    expect(summary.noKnownAllergies).toMatchObject({
      assertedByName: 'Ana Villacís',
      assertedAt: new Date('2026-03-14T15:00:00Z'),
      verification: CONFIRMED_ON_RECORDING,
    });
    // Preguntado por la ficha de la ATENCIÓN, como todo lo demás de esta
    // respuesta, y nunca por un identificador que el llamante pudiera nombrar.
    expect(allergyRecords.asked).toEqual([PATIENT]);
  });

  it('EN-087 sirve `null` cuando nadie lo afirmó: es «no se preguntó», no «no tiene»', async () => {
    // El sistema no rellena el hueco. Una ficha sin alergias y sin afirmación
    // es exactamente «no lo sabemos», y afirmar lo contrario es el falso
    // negativo que hace daño.
    reader.rows = [];
    allergyRecords.standing = null;

    const summary = await service.forEncounter(ENCOUNTER, requester);

    expect(summary.allergies).toHaveLength(0);
    expect(summary.noKnownAllergies).toBeNull();
  });

  it('EN-326 sirve «no se pudo preguntar» de ESTA atención mientras la ficha no dice nada', async () => {
    reader.rows = [];
    allergyRecords.standing = null;
    inquiries.mark = anInquiry();

    const summary = await service.forEncounter(ENCOUNTER, requester);

    expect(summary.allergyInquiry).toEqual(anInquiry());
    expect(inquiries.asked).toEqual([ENCOUNTER]);
  });

  it('EN-326 deja de servirlo cuando la ficha ya responde: una alergia o «sin alergias conocidas»', async () => {
    inquiries.mark = anInquiry();

    // Control: la ficha trae alergias.
    const withAllergy = await service.forEncounter(ENCOUNTER, requester);
    expect(withAllergy.allergies).not.toHaveLength(0);
    expect(withAllergy.allergyInquiry).toBeNull();

    reader.rows = [];
    allergyRecords.standing = anAssertion();
    const withAbsence = await service.forEncounter(ENCOUNTER, requester);
    expect(withAbsence.allergyInquiry).toBeNull();
  });
});

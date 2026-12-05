import { PinoLogger } from 'nestjs-pino';
import { RECORDED_AND_CONFIRMED } from '../../../shared/clinical/allergy-verification.fixtures';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../../shared/domain/clinic-time';
import {
  ScreeningPendingError,
  ReferralRequiredOnDischargeError,
  AmendmentReasonRequiredError,
  DischargeConditionRequiredError,
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
  NoteAlreadySignedError,
  NoteSignWhileDraftingError,
  NoteSignWhileListeningError,
  NoteSignWhileOnHoldError,
  AnthropometryPendingError,
  NoteContentIncompleteError,
  NoteNotAmendableError,
  PractitionerNotLicensedError,
  PractitionerProfileRequiredError,
  UnknownClinicalFormError,
  VisitClassificationRequiredError,
} from '../domain/encounter.errors';
import type {
  AssistantActivity,
  AssistantAtSigning,
} from '../../../shared/clinical/assistant-at-signing.port';
import { contentHashOf } from '../domain/clinical-note';
import type {
  AmendmentDraft,
  ClinicalNoteRepository,
  ClinicalNoteView,
  NewClinicalNote,
  NoteEncounterRead,
  SigningEncounterRead,
  NoteWrite,
  SignaturePlan,
} from '../domain/clinical-note.repository';
import type {
  EncounterRepository,
  PractitionerIdentity,
} from '../domain/encounter.repository';
import type { NoteContent } from '../domain/clinical-note';
import { builtInTemplate, type NoteTemplate } from '../domain/note-template';
import type { NoteTemplateRepository } from '../domain/note-template.repository';
import { BackgroundSnapshotReader } from './background-snapshot.reader';
import { ClinicalNoteService } from './clinical-note.service';
import { RecordChangedError } from '../../../shared/domain/errors/record-changed.error';
import type { LiveEvent } from '../../../shared/events/live-event';
import { InProcessLiveEventBus } from '../../../shared/events/live-event-bus';
import type { ActiveAllergy } from '../../../shared/clinical/patient-allergy.port';
import {
  BACKGROUND_SNAPSHOT_KEY,
  backgroundSnapshotIn,
} from '../domain/background-snapshot';
import type {
  AllergyAbsenceAssertion,
  PatientAllergyRepository,
} from '../domain/patient-allergy.repository';
import type {
  HistoryView,
  PatientHistoryRepository,
} from '../domain/patient-history.repository';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * The note chain's use cases, against in-memory ports.
 *
 * ⚠️ THE IMMUTABILITY OF A SIGNED NOTE IS *NOT* PROVEN HERE and cannot be: it
 * is `trg_clinical_note_immutable`, and a double that refuses what we told it
 * to refuse demonstrates nothing. It is attacked directly in
 * `test/integration/encounter-notes.spec.ts`. What lives here is the order of
 * the refusals, the ACESS check at the instant of signing, and the shape of
 * what an amendment writes.
 */

const SITE = 'site-1';
const PRACTITIONER = 'practitioner-1';
const USER = 'user-1';
const ENCOUNTER = 'encounter-1';
const PATIENT = 'patient-1';

const requester: ScopedRequester = { userId: USER, sites: [SITE] };

const COMPLETE_002: NoteContent = {
  motivoConsulta: 'Dolor abdominal de dos días',
  antecedentes: 'Sin antecedentes patológicos de importancia',
  enfermedadActual: 'Dolor en epigastrio, sin irradiación',
  revisionOrganosSistemas: 'Resto de sistemas sin particularidades',
  examenFisico: 'Abdomen blando, doloroso a la palpación',
  planTratamiento: 'Dieta blanda y control en 72 horas',
};

/**
 * The same form MINUS one section, without a destructuring the linter reads as
 * a dead variable. Built by omission rather than by listing the survivors so
 * adding a mandatory section to the 002 does not silently make this a
 * different test.
 */
function without(section: keyof typeof COMPLETE_002) {
  return Object.fromEntries(
    Object.entries(COMPLETE_002).filter(([name]) => name !== section),
  );
}

const aNote = (
  overrides: Partial<ClinicalNoteView> = {},
): ClinicalNoteView => ({
  id: 'note-1',
  encounterId: ENCOUNTER,
  chainId: 'note-1',
  version: 1,
  revision: 1,
  formCode: '002',
  formVersion: '1',
  templateId: null,
  status: 'DRAFT',
  content: COMPLETE_002,
  authorId: PRACTITIONER,
  signedById: null,
  signedByName: null,
  signedAt: null,
  contentHash: null,
  signatureMethod: null,
  supersedesId: null,
  amendmentReason: null,
  createdAt: new Date('2026-09-14T14:10:00Z'),
  ...overrides,
});

/**
 * EN-313. What the doctor confirms in the body of the signature that
 * discharges — always. The same values the attention below already says, so
 * the tests that are not about the classification correct nothing.
 */
const CONFIRMED = {
  visitSequence: 'FIRST_TIME',
  careModality: 'MORBIDITY',
} as const;

const anEncounterRead = (
  overrides: Partial<SigningEncounterRead> = {},
): SigningEncounterRead => ({
  id: ENCOUNTER,
  status: 'OPEN',
  practitionerId: PRACTITIONER,
  endedAt: null,
  dischargeCondition: null,
  // EN-313. Classified, as `CONFIRMED`: the tests that are not about the
  // classification confirm the same and correct nothing.
  visitSequence: 'FIRST_TIME',
  careModality: 'MORBIDITY',
  diagnosisCount: 1,
  hasPrincipalDiagnosis: true,
  anthropometryPending: [],
  screeningAnswered: true,
  outgoingReferrals: 0,
  ...overrides,
});

class FakeNotes implements ClinicalNoteRepository {
  stored: ClinicalNoteView = aNote();
  encounter: SigningEncounterRead = anEncounterRead();
  drafted: NewClinicalNote[] = [];
  /** EN-319. Every write's query, with the trail row it carried. */
  writes: { method: string; query: NoteWrite }[] = [];
  signature?: SignaturePlan;
  /** EN-319. Every signature plan, one per `sign`. */
  signatures: SignaturePlan[] = [];
  amendment?: AmendmentDraft;

  createDraft(draft: NewClinicalNote): Promise<ClinicalNoteView> {
    this.drafted.push(draft);
    return Promise.resolve(this.stored);
  }

  findById(): Promise<ClinicalNoteView | null> {
    return Promise.resolve(this.stored);
  }

  listOfEncounter(): Promise<readonly ClinicalNoteView[]> {
    return Promise.resolve([this.stored]);
  }

  updateDraft(
    query: NoteWrite,
    content: NoteContent,
    decide: (note: ClinicalNoteView) => void,
  ): Promise<ClinicalNoteView> {
    this.writes.push({ method: 'updateDraft', query });
    decide(this.stored);
    this.stored = { ...this.stored, content };
    return Promise.resolve(this.stored);
  }

  sign(
    query: NoteWrite,
    decide: (
      note: ClinicalNoteView,
      encounter: SigningEncounterRead,
    ) => SignaturePlan,
  ): Promise<ClinicalNoteView> {
    this.writes.push({ method: 'sign', query });
    this.signature = decide(this.stored, this.encounter);
    this.signatures.push(this.signature);
    this.stored = {
      ...this.stored,
      status: 'SIGNED',
      content: this.signature.content,
      signedById: this.signature.signedById,
      signedAt: this.signature.signedAt,
      contentHash: this.signature.contentHash,
    };
    return Promise.resolve(this.stored);
  }

  amend(
    query: NoteWrite,
    decide: (
      previous: ClinicalNoteView,
      encounter: NoteEncounterRead,
    ) => AmendmentDraft,
  ): Promise<ClinicalNoteView> {
    this.writes.push({ method: 'amend', query });
    this.amendment = decide(this.stored, this.encounter);
    return Promise.resolve(
      aNote({
        id: 'note-2',
        chainId: this.amendment.chainId,
        version: this.amendment.version,
        status: 'SIGNED',
        content: this.amendment.content,
        supersedesId: this.amendment.supersedesId,
        amendmentReason: this.amendment.amendmentReason,
      }),
    );
  }

  retract(
    query: NoteWrite,
    decide: (note: ClinicalNoteView) => void,
  ): Promise<ClinicalNoteView> {
    this.writes.push({ method: 'retract', query });
    decide(this.stored);
    this.stored = { ...this.stored, status: 'ENTERED_IN_ERROR' };
    return Promise.resolve(this.stored);
  }
}

/** Only the one method the note service uses of the attention's port. */
class FakeEncounters {
  practitioner: PractitionerIdentity | null = {
    practitionerId: PRACTITIONER,
    acessRegistration: 'ACESS-1001',
    acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
  };

  findPractitionerByUser(): Promise<PractitionerIdentity | null> {
    return Promise.resolve(this.practitioner);
  }

  /** AU-072: false = the attention is outside the caller's sites. */
  inScope = true;

  readonly lookups: { encounterId: string; sites: unknown }[] = [];

  /** EN-206. The chart the snapshot is read from. */
  findById(query: { encounterId: string; sites: unknown }): Promise<{
    id: string;
    patientId: string;
    siteId: string;
  } | null> {
    this.lookups.push(query);
    return Promise.resolve(
      this.inScope ? { id: ENCOUNTER, patientId: PATIENT, siteId: SITE } : null,
    );
  }
}

/** EN-206. The three readers behind the snapshot, as the chart stands. */
class FakeBackground {
  allergies: ActiveAllergy[] = [];
  absence: AllergyAbsenceAssertion | null = null;
  history: HistoryView[] = [];

  activeFor(): Promise<ActiveAllergy[]> {
    return Promise.resolve(this.allergies);
  }
  activeForSurvivorOf(): Promise<ActiveAllergy[]> {
    return Promise.resolve(this.allergies);
  }
  standingAbsenceFor(): Promise<AllergyAbsenceAssertion | null> {
    return Promise.resolve(this.absence);
  }
}

/** EN-203. The published templates, and which specialty the attention is of. */
class FakeTemplates {
  published: NoteTemplate[] = [];
  specialtyId: string | null = null;

  latest(formCode: string, specialtyId: string | null) {
    const versions = this.published
      .filter((t) => t.formCode === formCode && t.specialtyId === specialtyId)
      .sort((a, b) => b.version - a.version);
    return Promise.resolve(versions[0] ?? null);
  }
  findById(id: string) {
    return Promise.resolve(this.published.find((t) => t.id === id) ?? null);
  }
  specialtyOfEncounter() {
    return Promise.resolve(this.specialtyId);
  }
}

class FakeHistory {
  constructor(private readonly background: FakeBackground) {}
  activeFor(): Promise<HistoryView[]> {
    return Promise.resolve(this.background.history);
  }
}

describe('los casos de uso de la nota clínica', () => {
  let notes: FakeNotes;
  let encounters: FakeEncounters;
  let background: FakeBackground;
  let templates: FakeTemplates;
  let audit: AccessAuditRecorder & { entries: AccessAuditEntry[] };
  let service: ClinicalNoteService;
  let heard: LiveEvent[];
  /** BI-203. What `billing` was asked to reprice after a correction. */
  let repriced: { encounterId: string; siteId: string; changedById: string }[];
  /** AS-140 to AS-143. What the assistant says it is doing, and the signatures it was told of. */
  let assistant: AssistantAtSigning & {
    now: AssistantActivity;
    told: string[];
    waited: string[];
  };

  beforeEach(() => {
    heard = [];
    repriced = [];
    assistant = {
      now: { listening: false, drafting: false },
      told: [],
      waited: [],
      activity: () => Promise.resolve(assistant.now),
      awaitTranscript: (encounterId) => {
        assistant.waited.push(encounterId);
        return Promise.resolve();
      },
      signed: (encounterId) => {
        assistant.told.push(encounterId);
        return Promise.resolve();
      },
    };
    const liveEvents = new InProcessLiveEventBus();
    liveEvents.subscribe((event) => heard.push(event));
    notes = new FakeNotes();
    encounters = new FakeEncounters();
    background = new FakeBackground();
    templates = new FakeTemplates();
    const entries: AccessAuditEntry[] = [];
    audit = {
      entries,
      record: (entry: AccessAuditEntry) => {
        entries.push(entry);
        return Promise.resolve();
      },
    };
    const logger = {
      setContext: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    } as unknown as PinoLogger;

    service = new ClinicalNoteService(
      notes,
      encounters as unknown as EncounterRepository,
      audit,
      new BackgroundSnapshotReader(
        background,
        background as unknown as PatientAllergyRepository,
        new FakeHistory(background) as unknown as PatientHistoryRepository,
        // EN-237: no chart here was merged.
        {
          findSurvivingChart: () => Promise.resolve(null),
        } as unknown as EncounterRepository,
      ),
      templates as unknown as NoteTemplateRepository,
      logger,
      liveEvents,
      assistant,
      {
        repriceConsultation: (command) => {
          repriced.push(command);
          return Promise.resolve();
        },
      },
    );
  });

  const draftRequest = {
    encounterId: ENCOUNTER,
    formCode: '002',
    formVersion: '1',
    content: COMPLETE_002,
  };

  it('EN-021 abre la nota identificándola por el código de formulario como dato', async () => {
    await service.draft(draftRequest, requester);

    expect(notes.drafted[0]).toMatchObject({
      formCode: '002',
      formVersion: '1',
      authorId: PRACTITIONER,
    });
  });

  it('EN-021 rechaza un formulario no configurado antes de escribir nada', async () => {
    await expect(
      service.draft({ ...draftRequest, formCode: '033' }, requester),
    ).rejects.toBeInstanceOf(UnknownClinicalFormError);
    expect(notes.drafted).toEqual([]);
  });

  it('EN-020 acepta un borrador incompleto: se exige el contenido mínimo al FIRMAR', async () => {
    /**
     * A doctor writes the motive at 09:02 and the plan at 09:20, and a form
     * that refused to save until it was complete is a form nobody saves. The
     * signature is the moment the note becomes the record.
     */
    await service.draft(
      { ...draftRequest, content: { motivoConsulta: 'Control' } },
      requester,
    );

    expect(notes.drafted).toHaveLength(1);
  });

  it('EN-020 rechaza firmar una nota sin una sección obligatoria del artículo 6', async () => {
    notes.stored = aNote({ content: without('planTratamiento') });

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(NoteContentIncompleteError);
  });

  it('EN-020 rechaza firmar la 002 en una atención sin diagnóstico, nombrándolo con lo que falte', async () => {
    notes.stored = aNote({ content: without('planTratamiento') });
    notes.encounter = anEncounterRead({ diagnosisCount: 0 });

    const refusal = await service
      .sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      )
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(NoteContentIncompleteError);
    expect(
      (refusal as NoteContentIncompleteError).fieldErrors?.map((e) => e.field),
    ).toEqual(['content.planTratamiento', 'diagnoses']);
  });

  it('EN-236 rechaza firmar la 002 que da el alta con diagnósticos y ninguno principal, nombrando principalDiagnosis', async () => {
    notes.encounter = anEncounterRead({ diagnosisCount: 1, hasPrincipalDiagnosis: false }); // prettier-ignore

    const refusal = await service
      .sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      )
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(NoteContentIncompleteError);
    expect((refusal as NoteContentIncompleteError).fieldErrors).toEqual([
      {
        field: 'principalDiagnosis',
        code: 'NOTE_CONTENT_INCOMPLETE',
        message: 'Registre la enfermedad o la lesión como diagnóstico principal antes de firmar', // prettier-ignore
      },
    ]);

    // Positive control: with the principal, the same note signs.
    notes.encounter = anEncounterRead();
    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).resolves.toBeDefined();
  });

  it('EN-240 rechaza firmar la 002 que da el alta con el tamizaje sin responder, y la firma con él respondido', async () => {
    notes.encounter = anEncounterRead({ screeningAnswered: false });

    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(ScreeningPendingError);

    // Positive control: answered — whatever the answer —, the same note signs.
    notes.encounter = anEncounterRead({ screeningAnswered: true });
    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).resolves.toMatchObject({ status: 'SIGNED' });
  });

  it('EN-105 rechaza firmar con «Referido» sin referencia emitida en la atención, y firma con una', async () => {
    notes.encounter = anEncounterRead({ outgoingReferrals: 0 });

    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'REFERRED', ...CONFIRMED }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(ReferralRequiredOnDischargeError);

    // Another outcome needs none.
    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).resolves.toMatchObject({ status: 'SIGNED' });

    // Positive control: with a referral standing, «Referido» signs.
    notes.stored = aNote();
    notes.encounter = anEncounterRead({ outgoingReferrals: 1 });
    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'REFERRED', ...CONFIRMED }, requester), // prettier-ignore
    ).resolves.toMatchObject({ status: 'SIGNED' });
  });

  it('EN-104 la ruta de notas no abre, no enmienda ni retracta un 053 ni un 007: los escribe y anula su acto', async () => {
    for (const formCode of ['053', '007']) {
      await expect(
        service.draft({ encounterId: ENCOUNTER, formCode, formVersion: '1', content: { motivo: 'x' } }, requester), // prettier-ignore
      ).rejects.toBeInstanceOf(UnknownClinicalFormError);

      notes.stored = aNote({ formCode, status: 'SIGNED' });
      await expect(
        service.amend({ encounterId: ENCOUNTER, noteId: 'note-1', content: { motivo: 'y' }, amendmentReason: 'Error' }, requester), // prettier-ignore
      ).rejects.toBeInstanceOf(UnknownClinicalFormError);
      await expect(
        service.retract(
          { encounterId: ENCOUNTER, noteId: 'note-1' },
          requester,
        ),
      ).rejects.toBeInstanceOf(UnknownClinicalFormError);
    }

    // Positive control: the same retraction of a signed 002 goes through.
    notes.stored = aNote({ status: 'SIGNED' });
    await expect(
      service.retract({ encounterId: ENCOUNTER, noteId: 'note-1' }, requester),
    ).resolves.toMatchObject({ status: 'ENTERED_IN_ERROR' });
  });

  it('EN-217 rechaza firmar la 002 mientras falte la antropometría obligatoria, nombrando cada medida', async () => {
    notes.encounter = anEncounterRead({
      anthropometryPending: ['weightKg', 'heightCm'],
    });

    const refusal = await service
      .sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      )
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(AnthropometryPendingError);
    expect(
      (refusal as AnthropometryPendingError).fieldErrors?.map((e) => e.field),
    ).toEqual(['weightKg', 'heightCm']);
    expect(notes.stored.status).toBe('DRAFT');
  });

  it('AS-140 no firma mientras el asistente escucha la consulta, y la nota sigue en borrador', async () => {
    assistant.now = { listening: true, drafting: false };

    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(NoteSignWhileListeningError);
    expect(notes.stored.status).toBe('DRAFT');
    expect(assistant.told).toEqual([]);
  });

  it('AS-141 no firma mientras se redacta el borrador de la nota', async () => {
    assistant.now = { listening: false, drafting: true };

    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(NoteSignWhileDraftingError);
    expect(notes.stored.status).toBe('DRAFT');
  });

  it('EN-317 no firma el 002 con la atención en espera: la nota sigue en borrador y nadie oye un alta', async () => {
    notes.encounter = anEncounterRead({ status: 'ON_HOLD' });

    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(NoteSignWhileOnHoldError);
    expect(notes.stored.status).toBe('DRAFT');
    expect(heard).toEqual([]);
    expect(assistant.told).toEqual([]);
  });

  it('EN-317 con la atención abierta, el mismo 002 se firma (control)', async () => {
    notes.encounter = anEncounterRead({ status: 'OPEN' });

    await service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester); // prettier-ignore

    expect(notes.stored.status).toBe('SIGNED');
  });

  it('EN-317 una nota que no da el alta se sigue firmando con la atención en espera', async () => {
    notes.encounter = anEncounterRead({ status: 'ON_HOLD' });
    notes.stored = aNote({ formCode: '005', content: { evolucion: 'Curación de la herida.' } }); // prettier-ignore

    await service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 }, requester); // prettier-ignore

    expect(notes.stored.status).toBe('SIGNED');
  });

  it('AS-597 la 002, que da el alta, espera la transcripción definitiva antes de firmar', async () => {
    let release: () => void = () => undefined;
    assistant.awaitTranscript = (encounterId) => {
      assistant.waited.push(encounterId);
      return new Promise<void>((resolve) => (release = resolve));
    };

    const signing = service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester); // prettier-ignore
    await vi.waitFor(() => expect(assistant.waited).toEqual([ENCOUNTER]));
    expect(notes.stored.status).toBe('DRAFT');

    release();
    await signing;
    expect(notes.stored.status).toBe('SIGNED');
  });

  it('AS-597 una nota que no da el alta no espera la transcripción', async () => {
    notes.stored = aNote({ formCode: '005', content: { evolucion: 'Curación de la herida.' } }); // prettier-ignore

    await service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 }, requester); // prettier-ignore

    expect(assistant.waited).toEqual([]);
    expect(notes.stored.status).toBe('SIGNED');
  });

  it('AS-143 firmada la 002, avisa al asistente una vez, después de guardar la firma', async () => {
    await service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester); // prettier-ignore

    expect(assistant.told).toEqual([ENCOUNTER]);
    expect(notes.stored.status).toBe('SIGNED');
  });

  it('AS-140 una nota ya firmada dice que está firmada, no lo que hace el asistente', async () => {
    assistant.now = { listening: true, drafting: true };
    notes.stored = aNote({ status: 'SIGNED' });

    await expect(
      service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(NoteAlreadySignedError);
  });

  it('AS-143 lo que el asistente hace tras la firma no retrasa la respuesta ni el aviso a caja', async () => {
    assistant.signed = (encounterId) => {
      assistant.told.push(encounterId);
      return new Promise(() => undefined);
    };

    const signed = await service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, requester); // prettier-ignore

    expect(signed.status).toBe('SIGNED');
    expect(assistant.told).toEqual([ENCOUNTER]);
    expect(heard.length).toBeGreaterThan(0);
  });

  it('AS-143 una nota que no da el alta no detiene al asistente', async () => {
    notes.stored = aNote({ formCode: '005', content: { evolucion: 'Curación de la herida.' } }); // prettier-ignore

    await service.sign({ encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 }, requester); // prettier-ignore

    expect(notes.stored.status).toBe('SIGNED');
    expect(assistant.told).toEqual([]);
  });

  it('EN-027 firma registrando quién, cuándo y el resumen del contenido', async () => {
    const signed = await service.sign(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        revision: 1,
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      },
      requester,
    );

    expect(signed.status).toBe('SIGNED');
    expect(signed.signedById).toBe(PRACTITIONER);
    expect(signed.signedAt).not.toBeNull();
    // The digest is the one the domain computes over the content, the signer
    // and the instant — recomputed here so the service cannot have invented it.
    expect(signed.contentHash).toBe(
      contentHashOf({
        content: signed.content,
        signedById: PRACTITIONER,
        signedAt: signed.signedAt as Date,
      }),
    );
  });

  it('EN-206 firma con la foto de alergias y antecedentes del instante de la firma', async () => {
    background.allergies = [
      {
        id: 'allergy-1',
        patientId: PATIENT,
        substanceConceptId: null,
        substanceText: 'Látex',
        reaction: null,
        criticality: 'UNABLE_TO_ASSESS',
        recordedAt: new Date(),
        ...RECORDED_AND_CONFIRMED,
      },
    ];

    const signed = await service.sign(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        revision: 1,
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      },
      requester,
    );

    const snapshot = backgroundSnapshotIn(signed.content);
    expect(snapshot?.allergies.map((allergy) => allergy.substance)).toEqual([
      'Látex',
    ]);
    expect(snapshot?.takenAt).toBe((signed.signedAt as Date).toISOString());
  });

  it('EN-207 firma sin texto en antecedentes si hay un antecedente registrado', async () => {
    notes.stored = aNote({ content: { ...COMPLETE_002, antecedentes: '' } });
    background.history = [
      {
        id: 'history-1',
        patientId: PATIENT,
        kind: 'PERSONAL',
        description: 'Hipertensión arterial',
        relative: null,
        recordedAt: new Date(),
        recordedBy: { id: USER, name: 'Dra. Villacís' },
        refutedAt: null,
        refutedNotes: null,
        refutedBy: null,
        changedAt: null,
      },
    ];

    const signed = await service.sign(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        revision: 1,
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      },
      requester,
    );

    expect(signed.status).toBe('SIGNED');
  });

  describe('la plantilla de la nota', () => {
    const template = (
      id: string,
      specialtyId: string | null,
      version: number,
      extraRequired = false,
    ): NoteTemplate => ({
      id,
      formCode: '002',
      specialtyId,
      version,
      sections: [
        ...builtInTemplate('002').sections,
        {
          key: 'extra1',
          title: `Propia de ${id}`,
          help: '',
          kind: 'TEXT',
          options: [],
          required: extraRequired,
          minimum: false,
        },
      ],
    });

    it('EN-203 abre la nota con la última versión de la plantilla de su especialidad', async () => {
      templates.specialtyId = 'odontologia';
      templates.published = [
        template('clinica-1', null, 1),
        template('odonto-1', 'odontologia', 1),
        template('odonto-2', 'odontologia', 2),
      ];

      const note = await service.draft(draftRequest, requester);

      expect(notes.drafted[0]?.templateId).toBe('odonto-2');
      expect(note.template.id).toBe('odonto-2');
    });

    it('EN-203 sin plantilla de su especialidad usa la de la clínica', async () => {
      templates.specialtyId = 'pediatria';
      templates.published = [template('clinica-1', null, 1)];

      await service.draft(draftRequest, requester);

      expect(notes.drafted[0]?.templateId).toBe('clinica-1');
    });

    it('EN-203 sin ninguna publicada usa la de serie y no guarda plantilla', async () => {
      const note = await service.draft(draftRequest, requester);

      expect(notes.drafted[0]?.templateId).toBeNull();
      expect(note.template.version).toBe(0);
    });

    it('EN-203 la evolución sigue con la de serie aunque la clínica tenga plantilla', async () => {
      templates.published = [template('clinica-1', null, 1)];

      await service.draft(
        { ...draftRequest, formCode: '005', content: {} },
        requester,
      );

      expect(notes.drafted[0]?.templateId).toBeNull();
    });

    it('EN-204 y EN-205 firma con la plantilla con que se abrió, aunque haya una más nueva', async () => {
      templates.published = [
        template('clinica-1', null, 1, true),
        template('clinica-2', null, 2, false),
      ];
      notes.stored = aNote({ templateId: 'clinica-1' });

      await expect(
        service.sign(
          {
            encounterId: ENCOUNTER,
            noteId: 'note-1',
            revision: 1,
            dischargeCondition: 'ALIVE',
            ...CONFIRMED,
          },
          requester,
        ),
      ).rejects.toBeInstanceOf(NoteContentIncompleteError);
    });
  });

  it('EN-206 no guarda en el borrador la foto que mande la pantalla', async () => {
    await service.draft(
      {
        ...draftRequest,
        content: { motivoConsulta: 'Control', [BACKGROUND_SNAPSHOT_KEY]: {} },
      },
      requester,
    );

    expect(notes.drafted[0]?.content).not.toHaveProperty(
      BACKGROUND_SNAPSHOT_KEY,
    );
  });

  it('EN-130 da el alta clínica al firmar la nota de consulta externa', async () => {
    await service.sign(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        revision: 1,
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      },
      requester,
    );

    expect(notes.signature?.dischargesTheEncounter).toBe(true);
    expect(notes.signature?.dischargeCondition).toBe('ALIVE');
  });

  it('AG-179, BI-238 firmar el alta avisa a la agenda, a la sala y a caja de la sede de la atención', async () => {
    await service.sign(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        revision: 1,
        dischargeCondition: 'ALIVE',
        ...CONFIRMED,
      },
      requester,
    );

    expect(heard).toEqual([
      { kind: 'agenda', siteId: SITE },
      { kind: 'waiting-room', siteId: SITE },
      { kind: 'encounter', siteId: SITE, encounterId: ENCOUNTER },
      { kind: 'billing', siteId: SITE },
    ]);
  });

  it('AG-179 abrir la nota avisa al tablero, y una firma rechazada no avisa', async () => {
    await service.draft(draftRequest, requester);
    expect(heard.map((event) => event.kind)).toEqual(['agenda', 'waiting-room', 'encounter']); // prettier-ignore

    heard.length = 0;
    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 },
        requester,
      ),
    ).rejects.toBeInstanceOf(DischargeConditionRequiredError);
    expect(heard).toEqual([]);
  });

  it('EN-009 rechaza firmar la consulta externa sin condición de egreso', async () => {
    /**
     * `encounter_discharge_states_a_condition` would refuse the discharge
     * anyway; refusing here is what turns it into a per-field sentence naming
     * the four admitted values, before the note has been written.
     */
    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 },
        requester,
      ),
    ).rejects.toBeInstanceOf(DischargeConditionRequiredError);
  });

  describe('EN-313 primera vez y modalidad se confirman al firmar el alta', () => {
    const discharging = {
      encounterId: ENCOUNTER,
      noteId: 'note-1',
      revision: 1,
      dischargeCondition: 'ALIVE' as const,
    };
    const evolution = () =>
      aNote({
        formCode: '005',
        content: { evolucion: 'Se retira el vendaje sin incidencias' },
      });

    it('EN-313 rechaza firmar el alta sin las dos en el cuerpo, nombrando los dos campos, sin firmar', async () => {
      notes.encounter = anEncounterRead({
        visitSequence: null,
        careModality: null,
      });

      const refusal = await service
        .sign(discharging, requester)
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(VisitClassificationRequiredError);
      expect(
        (refusal as VisitClassificationRequiredError).fieldErrors?.map(
          (error) => error.field,
        ),
      ).toEqual(['visitSequence', 'careModality']);
      expect(notes.stored.status).toBe('DRAFT');
      expect(heard).toEqual([]);
    });

    it('EN-313 las exige en el cuerpo aunque la atención ya las tenga (EN-215): la confirmación es del médico al firmar', async () => {
      // The attention is classified (`anEncounterRead`): still refused.
      const refusal = await service
        .sign(discharging, requester)
        .catch((error: unknown) => error);

      expect(
        (refusal as VisitClassificationRequiredError).fieldErrors?.map(
          (error) => error.field,
        ),
      ).toEqual(['visitSequence', 'careModality']);
      expect(notes.stored.status).toBe('DRAFT');
    });

    it('EN-313 pide sólo la que falta en el cuerpo', async () => {
      const refusal = await service
        .sign({ ...discharging, visitSequence: 'SUBSEQUENT' }, requester)
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(VisitClassificationRequiredError);
      expect(
        (refusal as VisitClassificationRequiredError).fieldErrors?.map(
          (error) => error.field,
        ),
      ).toEqual(['careModality']);
    });

    it('EN-313 con las dos en la firma, firma y las escribe en la atención con quien firma', async () => {
      notes.encounter = anEncounterRead({
        visitSequence: null,
        careModality: null,
      });

      await service.sign(
        {
          ...discharging,
          visitSequence: 'SUBSEQUENT',
          careModality: 'PREVENTION',
        },
        requester,
      );

      expect(notes.stored.status).toBe('SIGNED');
      expect(notes.signature?.classification).toEqual({
        visitSequence: 'SUBSEQUENT',
        careModality: 'PREVENTION',
        byUserId: USER,
      });
    });

    it('EN-313 la nota que no da el alta no las pide aunque la atención esté sin clasificar', async () => {
      notes.encounter = anEncounterRead({
        visitSequence: null,
        careModality: null,
      });
      notes.stored = evolution();

      await service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 },
        requester,
      );

      expect(notes.stored.status).toBe('SIGNED');
      expect(notes.signature?.dischargesTheEncounter).toBe(false);
      expect(notes.signature?.classification).toBeUndefined();
    });

    it('EN-313 la nota que no da el alta no escribe la clasificación: si el cuerpo la trae, se ignora', async () => {
      notes.encounter = anEncounterRead({
        visitSequence: null,
        careModality: null,
      });
      notes.stored = evolution();

      await service.sign(
        {
          encounterId: ENCOUNTER,
          noteId: 'note-1',
          revision: 1,
          ...CONFIRMED,
        },
        requester,
      );

      expect(notes.stored.status).toBe('SIGNED');
      expect(notes.signature?.classification).toBeUndefined();
      // EN-319. The note's row only, with the signature; none for the
      // attention, and nothing through the fail-open recorder.
      expect(notes.writes.map((w) => w.query.audit.resourceType)).toEqual([
        'clinical_note',
      ]);
      expect(notes.signature?.correctionAudit).toBeUndefined();
      expect(audit.entries).toEqual([]);
    });

    it('EN-313 EN-215 si la firma cambia un valor ya dicho, deja la fila UPDATE de la atención en la bitácora y recalcula la consulta', async () => {
      // The attention says FIRST_TIME / MORBIDITY (`anEncounterRead`).
      await service.sign(
        {
          ...discharging,
          visitSequence: 'SUBSEQUENT',
          careModality: 'MORBIDITY',
        },
        requester,
      );

      expect(notes.stored.status).toBe('SIGNED');
      // EN-319. In the signature's plan, for its transaction.
      expect(notes.signature?.correctionAudit).toEqual(
        expect.objectContaining({
          userId: USER,
          resourceType: 'encounter',
          resourceId: ENCOUNTER,
          action: 'UPDATE',
        }),
      );
      expect(audit.entries).toEqual([]);
      expect(repriced).toEqual([
        { encounterId: ENCOUNTER, siteId: SITE, changedById: USER },
      ]);
    });

    it('EN-313 cambiar sólo la modalidad ya dicha deja la fila UPDATE pero no recalcula: el precio no depende de ella', async () => {
      await service.sign(
        {
          ...discharging,
          visitSequence: 'FIRST_TIME',
          careModality: 'PREVENTION',
        },
        requester,
      );

      expect(notes.signature?.correctionAudit).toMatchObject({
        resourceType: 'encounter',
        action: 'UPDATE',
      });
      expect(repriced).toEqual([]);
    });

    it('EN-313 confirmar lo mismo que ya decía, o rellenar lo vacío, no es una corrección: ni fila UPDATE de la atención ni recálculo', async () => {
      await service.sign({ ...discharging, ...CONFIRMED }, requester);
      notes.stored = aNote();
      notes.encounter = anEncounterRead({
        visitSequence: null,
        careModality: null,
      });
      await service.sign(
        { ...discharging, visitSequence: 'SUBSEQUENT', careModality: 'PREVENTION' }, // prettier-ignore
        requester,
      );

      expect(notes.signatures).toHaveLength(2);
      expect(notes.signatures.map((plan) => plan.correctionAudit)).toEqual([
        undefined,
        undefined,
      ]);
      expect(repriced).toEqual([]);
    });
  });

  it('EN-130 no da el alta al firmar una nota de evolución', async () => {
    // A patient can have three evolution notes in one visit; discharging on
    // the first would end the attention before it had begun.
    notes.stored = aNote({
      formCode: '005',
      content: { evolucion: 'Se retira el vendaje sin incidencias' },
    });

    await service.sign(
      { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1 },
      requester,
    );

    expect(notes.signature?.dischargesTheEncounter).toBe(false);
    expect(notes.signature?.dischargeCondition).toBeNull();
  });

  it('EN-023 rechaza firmar una nota que ya está firmada', async () => {
    notes.stored = aNote({ status: 'SIGNED' });

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(NoteAlreadySignedError);
  });

  it('EN-281 rechaza guardar el borrador sobre una revisión que ya no es la vigente, sin escribir', async () => {
    notes.stored = aNote({ revision: 3 });

    await expect(
      service.updateDraft(
        { encounterId: ENCOUNTER, noteId: 'note-1', content: { motivoConsulta: 'Otra' }, revision: 2 }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(RecordChangedError);
    expect(notes.stored.content).toEqual(COMPLETE_002);

    // Control positivo: con la revisión vigente, guarda.
    await expect(
      service.updateDraft(
        { encounterId: ENCOUNTER, noteId: 'note-1', content: { motivoConsulta: 'Otra' }, revision: 3 }, // prettier-ignore
        requester,
      ),
    ).resolves.toMatchObject({ content: { motivoConsulta: 'Otra' } });
  });

  it('EN-281 a una nota ya firmada le dice que está firmada, no que cambió', async () => {
    notes.stored = aNote({ status: 'SIGNED', revision: 5 });

    await expect(
      service.updateDraft(
        { encounterId: ENCOUNTER, noteId: 'note-1', content: COMPLETE_002, revision: 1 }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(NoteAlreadySignedError);
  });

  it('EN-282 rechaza firmar sobre una revisión que no es la vigente, sin firmar ni avisar', async () => {
    notes.stored = aNote({ revision: 4 });
    heard.length = 0;

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 3, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(RecordChangedError);
    expect(notes.signature).toBeUndefined();
    expect(heard).toEqual([]);
  });

  it('EN-130 rechaza abrir contenido clínico nuevo sobre una atención ya cerrada', async () => {
    notes.encounter = anEncounterRead({
      status: 'COMPLETED',
      endedAt: new Date('2026-09-14T15:00:00Z'),
      dischargeCondition: 'ALIVE',
      ...CONFIRMED,
    });

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
  });

  it('EN-029 rechaza firmar con el registro ACESS vencido AYER', async () => {
    /**
     * Checked at the instant of SIGNING and never when the practitioner was
     * registered: a registration that lapses on Tuesday stops enabling on
     * Wednesday without anybody touching a row.
     */
    // Yesterday IN ECUADOR: from 19:00 in Guayaquil the UTC day before is
    // today, and the registration would still be in force.
    const yesterday = addDays(clinicalDateOf(new Date()), -1);
    encounters.practitioner = {
      practitionerId: PRACTITIONER,
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(`${yesterday}T00:00:00.000Z`),
    };

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(PractitionerNotLicensedError);
  });

  it('EN-029 admite firmar el mismo día en que caduca el registro, también a las 23:30 de Ecuador', async () => {
    // The registration is in force THROUGH its expiry date: a column of type
    // `date` names a whole day, and refusing on that day would withdraw a
    // licence twenty-four hours early. Signed at 23:30 in Guayaquil, when the
    // UTC date is already tomorrow: the hour at which judging against the UTC
    // date shows, fixed here from today rather than left to the run's hour.
    const today = clinicalDateOf(new Date());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(atWallClock(today, WallClockTime.of(23, 30)));
    try {
      encounters.practitioner = {
        practitionerId: PRACTITIONER,
        acessRegistration: 'ACESS-1001',
        acessExpiresOn: new Date(`${today}T00:00:00.000Z`),
      };

      await expect(
        service.sign(
          { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
          requester,
        ),
      ).resolves.toMatchObject({ status: 'SIGNED' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('EN-029 rechaza firmar sin fecha de caducidad del registro ACESS (ST-002)', async () => {
    /**
     * ST-002: without the number AND its expiry date the practitioner is not
     * qualified to sign. No signature passes through `staff`, so the refusal
     * is here, at the instant of signing.
     */
    encounters.practitioner = {
      practitionerId: PRACTITIONER,
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: null,
    };

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(PractitionerNotLicensedError);
    expect(notes.writes).toEqual([]);

    // Positive control: the same signature with an expiry date in force.
    encounters.practitioner = {
      practitionerId: PRACTITIONER,
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
    };
    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).resolves.toMatchObject({ status: 'SIGNED' });
  });

  it('EN-029 EN-025 rechaza enmendar sin fecha de caducidad del registro ACESS (ST-002)', async () => {
    notes.stored = aNote({
      status: 'SIGNED',
      signedById: PRACTITIONER,
      signedAt: new Date(Date.now() - 24 * 3_600_000),
      contentHash: 'a'.repeat(64),
    });
    const amendment = {
      encounterId: ENCOUNTER,
      noteId: 'note-1',
      content: { ...COMPLETE_002, planTratamiento: 'Dieta absoluta' },
      amendmentReason: 'Se anotó el plan de la paciente anterior',
    };
    encounters.practitioner = {
      practitionerId: PRACTITIONER,
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: null,
    };

    await expect(service.amend(amendment, requester)).rejects.toBeInstanceOf(
      PractitionerNotLicensedError,
    );
    expect(notes.amendment).toBeUndefined();

    // Positive control: the same amendment with an expiry date in force.
    encounters.practitioner = {
      practitionerId: PRACTITIONER,
      acessRegistration: 'ACESS-1001',
      acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
    };
    await expect(service.amend(amendment, requester)).resolves.toMatchObject({
      version: 2,
    });
  });

  it('EN-029 rechaza firmar sin número de registro ACESS anotado', async () => {
    encounters.practitioner = {
      practitionerId: PRACTITIONER,
      acessRegistration: null,
      acessExpiresOn: new Date(Date.now() + 30 * 24 * 3_600_000),
    };

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(PractitionerNotLicensedError);
  });

  it('EN-011 rechaza firmar desde una cuenta sin ficha profesional', async () => {
    encounters.practitioner = null;

    await expect(
      service.sign(
        { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
        requester,
      ),
    ).rejects.toBeInstanceOf(PractitionerProfileRequiredError);
  });

  it('EN-025 enmienda creando una versión NUEVA que apunta a la anterior', async () => {
    notes.stored = aNote({
      status: 'SIGNED',
      signedById: PRACTITIONER,
      signedAt: new Date('2026-09-14T15:00:00Z'),
      contentHash: 'a'.repeat(64),
    });

    const corrected = { ...COMPLETE_002, planTratamiento: 'Dieta absoluta' };
    const amended = await service.amend(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        content: corrected,
        amendmentReason: 'Se anotó el plan de la paciente anterior',
      },
      requester,
    );

    expect(amended.version).toBe(2);
    expect(amended.supersedesId).toBe('note-1');
    expect(amended.amendmentReason).toBe(
      'Se anotó el plan de la paciente anterior',
    );
    // BORN SIGNED: a correction left as a draft would leave the chain with no
    // current signed version at all.
    expect(notes.amendment?.signature.signedById).toBe(PRACTITIONER);
    // AND IT NEVER DISCHARGES: correcting a March note must not touch the
    // state of a March attention.
    expect(notes.amendment?.signature.dischargesTheEncounter).toBe(false);
  });

  it('EN-206 la enmienda hereda la foto de la versión que enmienda, no la de hoy', async () => {
    const thatDay = {
      takenAt: 'aquel día',
      allergies: [],
      noKnownAllergies: null,
      personalHistory: [],
      familyHistory: [],
    };
    notes.stored = aNote({
      status: 'SIGNED',
      content: { ...COMPLETE_002, [BACKGROUND_SNAPSHOT_KEY]: thatDay },
    });
    background.history = [];

    await service.amend(
      {
        encounterId: ENCOUNTER,
        noteId: 'note-1',
        content: {
          ...COMPLETE_002,
          [BACKGROUND_SNAPSHOT_KEY]: { forged: true },
        },
        amendmentReason: 'Se corrigió el plan',
      },
      requester,
    );

    expect(notes.amendment?.content[BACKGROUND_SNAPSHOT_KEY]).toEqual(thatDay);
  });

  it('EN-025 exige el motivo de la enmienda en el SERVICIO, no solo en el DTO', async () => {
    notes.stored = aNote({ status: 'SIGNED' });

    await expect(
      service.amend(
        { encounterId: ENCOUNTER, noteId: 'note-1', content: COMPLETE_002 },
        requester,
      ),
    ).rejects.toBeInstanceOf(AmendmentReasonRequiredError);
  });

  it('EN-025 admite enmendar una atención ya dada de alta', async () => {
    /**
     * ⚠️ DELIBERADO (EN-130): EN-025 no caduca porque la atención avance. Lo
     * que se rechaza tras el alta es contenido NUEVO, no la corrección de lo
     * que ya está escrito — una nota firmada con un error que no se puede
     * corregir es peor que la corrección.
     */
    notes.stored = aNote({ status: 'SIGNED' });
    notes.encounter = anEncounterRead({
      status: 'DISCHARGED',
      endedAt: new Date('2026-09-14T15:00:00Z'),
      dischargeCondition: 'ALIVE',
      ...CONFIRMED,
    });

    await expect(
      service.amend(
        {
          encounterId: ENCOUNTER,
          noteId: 'note-1',
          content: COMPLETE_002,
          amendmentReason: 'Se corrigió la dosis',
        },
        requester,
      ),
    ).resolves.toMatchObject({ version: 2 });
  });

  it('EN-025 rechaza enmendar un borrador: se edita y se firma', async () => {
    await expect(
      service.amend(
        {
          encounterId: ENCOUNTER,
          noteId: 'note-1',
          content: COMPLETE_002,
          amendmentReason: 'Da igual',
        },
        requester,
      ),
    ).rejects.toBeInstanceOf(NoteNotAmendableError);
  });

  it('EN-026 retracta una nota firmada sin reemplazo y sin borrarla', async () => {
    notes.stored = aNote({ status: 'SIGNED' });

    const retracted = await service.retract(
      { encounterId: ENCOUNTER, noteId: 'note-1' },
      requester,
    );

    expect(retracted.status).toBe('ENTERED_IN_ERROR');
    // The content, the signer and the instant survive: the row stays in the
    // history, which is what «no deberá desaparecer» means.
    expect(retracted.content).toEqual(COMPLETE_002);
    // AND IT POINTS AT NOTHING, which is how a client tells a retraction from
    // an amendment.
    expect(retracted.supersedesId).toBeNull();
  });

  it('EN-026 rechaza retractar una versión ya sustituida', async () => {
    notes.stored = aNote({ status: 'SUPERSEDED' });

    await expect(
      service.retract({ encounterId: ENCOUNTER, noteId: 'note-1' }, requester),
    ).rejects.toBeInstanceOf(NoteNotAmendableError);
  });

  it('EN-319 cada escritura de la nota entrega su fila al repositorio, para su transacción, y nada al registrador', async () => {
    await service.draft(
      {
        encounterId: ENCOUNTER,
        formCode: '002',
        formVersion: '1',
        content: {},
      },
      requester,
    );
    await service.updateDraft(
      { encounterId: ENCOUNTER, noteId: 'note-1', content: COMPLETE_002, revision: 1 }, // prettier-ignore
      requester,
    );
    await service.sign(
      { encounterId: ENCOUNTER, noteId: 'note-1', revision: 1, dischargeCondition: 'ALIVE', ...CONFIRMED }, // prettier-ignore
      requester,
    );
    await service.amend(
      { encounterId: ENCOUNTER, noteId: 'note-1', content: COMPLETE_002, amendmentReason: 'Dato mal escrito' }, // prettier-ignore
      requester,
    );
    await service.retract(
      { encounterId: ENCOUNTER, noteId: 'note-2' },
      requester,
    );

    const stamp = (action: string) => ({
      userId: USER,
      resourceType: 'clinical_note',
      action,
    });
    expect(notes.drafted[0]?.audit).toMatchObject(stamp('CREATE'));
    expect(notes.writes.map((w) => [w.method, w.query.audit] as const)).toEqual(
      [
        ['updateDraft', expect.objectContaining(stamp('UPDATE'))],
        ['sign', expect.objectContaining(stamp('UPDATE'))],
        ['amend', expect.objectContaining(stamp('CREATE'))],
        ['retract', expect.objectContaining(stamp('UPDATE'))],
      ],
    );
    expect(audit.entries).toEqual([]);
  });

  it('EN-122 deja UNA fila de bitácora al leer las notas de una atención, no una por nota', async () => {
    await service.listOf(ENCOUNTER, requester);

    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({
      resourceType: 'clinical_note',
      resourceId: ENCOUNTER,
      action: 'READ',
    });
  });

  it('AU-072 las notas de una atención fuera de las sedes de quien pide: no encontrada y sin fila de bitácora', async () => {
    encounters.inScope = false;

    await expect(service.listOf(ENCOUNTER, requester)).rejects.toBeInstanceOf(
      EncounterNotFoundError,
    );
    expect(audit.entries).toEqual([]);
    // Asked within the caller's sites, not the clinic's.
    expect(encounters.lookups.at(-1)).toEqual({
      encounterId: ENCOUNTER,
      sites: requester.sites,
    });
  });
});

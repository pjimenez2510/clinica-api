import { createHash } from 'node:crypto';

import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';

import type { AccessAuditRecorder } from '../../../shared/audit/access-audit.port';
import type {
  CodingContextReader,
  CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import type {
  DraftNote,
  NoteDraftContextReader,
} from '../../../shared/clinical/note-draft-context.port';
import { pruneToAllowlist } from '../../../shared/observability/log-privacy';
import {
  AssistantNoteNotOpenError,
  AssistantReadingInProgressError,
  LlmCallFailed,
  SuggestionNotFoundError,
} from '../domain/assistant.errors';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';
import {
  AssistantEncounterClosedError,
  AssistantEncounterNotFoundError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import { type ChartContext, EMPTY_CHART } from '../domain/chart-context';
import { noteDigestInput } from '../domain/note-questions';
import {
  decisionOf,
  type SuggestionVerdict,
  type SuggestionView,
} from '../domain/suggestion';

import type { ChartContextService } from './chart-context.service';
import type { ListeningConversation } from '../../../shared/listening/conversation.port';
import type {
  LlmAnswer,
  LlmClient,
  LlmRequest,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import type {
  NoteQuestionCheck,
  NoteQuestionCheckStore,
} from './note-question-check.store';
import {
  type QuestionRequester,
  NoteQuestionService,
} from './note-question.service';
import { QUESTIONS_PROMPT_VERSION } from './note-questions.prompts';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
import type { SuggestionService } from './suggestion.service';
import type { NewSuggestion } from './suggestion.store';
import { withStrictTrail } from '../../../shared/language-model/export-trail.fixtures';
import {
  AssistantTranscriptEmptyError,
  AssistantTranscriptNotSettledError,
} from '../../../shared/domain/errors/transcript-reading.errors';
import { type TranscriptLine } from '../../../shared/listening/marked-lines';

/**
 * AS-119, AS-121 to AS-125. The questions «Para completar la nota» with every
 * port faked: who may ask, what is sent, what is kept, when nothing is asked
 * again, what fails and what the log is told.
 */
const DOCTOR = 'user-doctor';
const OTHER = 'user-other';
const ENCOUNTER = 'enc-1';
const SITE = 'site-1';

const SAID: TranscriptLine[] = [
  { startMs: 0, endMs: 6_000, text: 'Me duele la garganta y tengo fiebre, dice Rosa Quishpe.' }, // prettier-ignore
  { startMs: 6_000, endMs: 11_000, text: 'Tomé paracetamol.' },
];
const ANSWER = {
  questions: [
    { text: '¿Hasta qué temperatura llegó la fiebre?', source: 'L1', section: 'enfermedadActual' }, // prettier-ignore
    { text: '¿Toma otro medicamento?', source: 'L2', section: 'enfermedadActual' }, // prettier-ignore
    { text: '¿Fuma?', source: 'L9', section: null },
  ],
};

class World {
  encounter: CodingEncounter = {
    id: ENCOUNTER,
    patientId: 'patient-1',
    siteId: SITE,
    practitionerUserId: DOCTOR,
    status: 'OPEN',
    clinicalDate: 'dia-de-la-atencion',
  };
  note: DraftNote | null = {
    id: 'note-1',
    written: { motivoConsulta: 'Dolor de garganta.' },
    sections: [
      { key: 'motivoConsulta', title: 'Motivo de consulta', help: '', kind: 'TEXT' }, // prettier-ignore
      { key: 'enfermedadActual', title: 'Enfermedad o problema actual', help: '', kind: 'TEXT' }, // prettier-ignore
    ],
  };
  lines: TranscriptLine[] = [...SAID];
  checks: NoteQuestionCheck[] = [];
  suggestions: SuggestionView[] = [];
  audits: { action: string; resourceType: string; userId: string | null }[] =
    [];
  prompts: string[] = [];
  /** AS-667. The instructions and the version of each call. */
  calls: { system: string; promptVersion: string }[] = [];
  /** AS-667. What the pass did not hear. */
  unheard: { startMs: number; endMs: number }[] = [];
  signals: (AbortSignal | undefined)[] = [];
  answer: unknown = ANSWER;
  llmFails: Error | null = null;
  gate: Promise<void> | null = null;
  clock = 1_000;

  context: CodingContextReader = {
    encounter: (id, sites) =>
      Promise.resolve(
        id === this.encounter.id && (sites === 'all' || sites.includes(SITE))
          ? this.encounter
          : null,
      ),
    people: () => Promise.resolve({ patient: ['Rosa', 'Quishpe'], staff: ['Ana', 'Ruiz'] }), // prettier-ignore
    consultationNote: () => Promise.reject(new Error('not used')),
    recordedCodes: () => Promise.reject(new Error('not used')),
    diagnosisOf: () => Promise.reject(new Error('not used')),
    patientHistory: () => Promise.reject(new Error('not used')),
    clinicFrequency: () => Promise.reject(new Error('not used')),
  };

  notes: NoteDraftContextReader = {
    consultationDraft: () => Promise.resolve(this.note),
    vocabulary: () => Promise.resolve({ principles: ['Paracetamol'], protectedWords: [] }), // prettier-ignore
  };

  /** AS-648. The listening is open, or its transcript still on the way. */
  settling = false;
  transcripts = {
    transcript: () => Promise.resolve(this.lines),
    settling: () => Promise.resolve(this.settling),
    unheard: () => Promise.resolve(this.unheard),
  } as unknown as ListeningConversation;

  store: NoteQuestionCheckStore = {
    // As the database: the review and its questions together, or neither.
    record: (check, questions) => {
      if (!this.note) return Promise.reject(new AssistantNoteNotOpenError());
      this.checks.push(check);
      return this.suggestionService
        .propose(questions, { userId: DOCTOR, sites: [SITE] })
        .then(() => undefined);
    },
    latest: (encounterId) =>
      Promise.resolve(this.checks.filter((each) => each.encounterId === encounterId).at(-1) ?? null), // prettier-ignore
  };

  pseudonymizer: Pseudonymizer = {
    pseudonymize: (input) =>
      Promise.resolve({
        cleared: input.text.split('Rosa Quishpe').join('[PERSONA_1]') as PseudonymizedText, // prettier-ignore
        replacements: [{ placeholder: '[PERSONA_1]', original: 'Rosa Quishpe', kind: 'name' }], // prettier-ignore
        dateShiftDays: 0,
      }),
  };

  llm: LlmClient = {
    generate: async <Shape extends z.ZodType>(
      request: LlmRequest<Shape>,
    ): Promise<LlmAnswer<z.infer<Shape>>> => {
      this.prompts.push(request.prompt);
      this.calls.push({ system: String(request.system), promptVersion: request.promptVersion }); // prettier-ignore
      this.signals.push(request.signal);
      if (this.gate) await this.gate;
      if (this.llmFails) throw this.llmFails;
      return {
        value: request.answer.parse(this.answer),
        provider: 'gemini',
        model: 'gemini-3.8-flash',
        requestId: 'request',
        runId: `run-${this.prompts.length}`,
      };
    },
  };

  suggestionService = {
    propose: (suggestions: NewSuggestion[]) => {
      const views = suggestions.map((each, index): SuggestionView => ({
        id: `q-${this.suggestions.length + index + 1}`,
        encounterId: each.encounterId,
        aiRunId: each.aiRunId,
        kind: each.kind,
        proposal: each.proposal,
        sources: each.sources,
        status: 'PROPOSED',
        distance: null,
        record: null,
        proposedAt: new Date(this.clock),
        decidedBy: null,
        decidedAt: null,
      }));
      this.suggestions.push(...views);
      return Promise.resolve(views);
    },
    ofEncounter: () => Promise.resolve(this.suggestions),
    discard: (suggestionId: string) =>
      this.decide(suggestionId, { outcome: 'discard' }),
  } as unknown as SuggestionService;

  private decide(id: string, verdict: SuggestionVerdict) {
    const index = this.suggestions.findIndex((s) => s.id === id);
    const decision = decisionOf(this.suggestions[index]!, verdict);
    this.suggestions[index] = { ...this.suggestions[index]!, ...decision, decidedBy: DOCTOR, decidedAt: new Date(this.clock) }; // prettier-ignore
    return Promise.resolve(this.suggestions[index]);
  }

  audit = withStrictTrail<AccessAuditRecorder>({
    record: (entry) => {
      this.audits.push(entry);
      return Promise.resolve();
    },
  });

  /** AS-169 (A3). The authorization to record. */
  authorized = true;

  /** AS-473. What the chart records, and the sites each read was bound to. */
  chartRecords: ChartContext = EMPTY_CHART;
  chartSites: unknown[] = [];
  charts = {
    read: (_encounter: unknown, sites: unknown) => {
      this.chartSites.push(sites);
      return Promise.resolve(this.chartRecords);
    },
  } as unknown as ChartContextService;

  service(demo = false) {
    return new NoteQuestionService(
      this.context,
      this.notes,
      this.transcripts,
      this.store,
      this.pseudonymizer,
      this.llm,
      this.suggestionService,
      this.audit,
      () => new Date(this.clock),
      demo,
      {
        isAuthorized: () => Promise.resolve(this.authorized),
        grant: () => Promise.resolve(),
      },
      this.charts,
    );
  }
}

const doctor: QuestionRequester = { userId: DOCTOR, writeSites: [SITE] };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('NoteQuestionService — asking (AS-119, AS-121)', () => {
  it('AS-119 AS-121 asks the model and keeps the review and each backed question with its stretch, never its line', async () => {
    const world = new World();

    const checked = await world.service().check(ENCOUNTER, doctor);

    expect(checked.questions.map((each) => [each.text, each.quote])).toEqual([
      ['¿Hasta qué temperatura llegó la fiebre?', 'Me duele la garganta y tengo fiebre, dice Rosa Quishpe.'], // prettier-ignore
      ['¿Toma otro medicamento?', 'Tomé paracetamol.'],
    ]);
    expect(checked).toMatchObject({ checkedAt: new Date(1_000), transcriptUpToMs: 11_000, demo: false }); // prettier-ignore
    expect(world.checks).toEqual([
      expect.objectContaining({ encounterId: ENCOUNTER, aiRunId: 'run-1', upToMs: 11_000, asked: 2, dropped: 1, requestedBy: DOCTOR }), // prettier-ignore
    ]);
    expect(world.checks[0]!.noteDigest).toMatch(/^[0-9a-f]{64}$/);
    const kept = world.suggestions[0]!;
    expect(kept.kind).toBe('note-question');
    expect(kept.sources).toEqual([{ kind: 'transcript', fromMs: 0, toMs: 6_000 }]); // prettier-ignore
    expect(JSON.stringify(world.suggestions)).not.toContain('Me duele la garganta'); // prettier-ignore
    expect(world.prompts[0]).toContain('- motivoConsulta · Motivo de consulta: Dolor de garganta.'); // prettier-ignore
    expect(world.signals[0]).toBeInstanceOf(AbortSignal);
  });

  it('AS-119 refuses without transcript, without a note open, and while another review of the attention is in flight', async () => {
    const world = new World();
    world.lines = [];
    await expect(world.service().check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(AssistantTranscriptEmptyError); // prettier-ignore

    world.lines = [...SAID];
    world.note = null;
    await expect(world.service().check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(AssistantNoteNotOpenError); // prettier-ignore

    world.note = new World().note;
    let release!: () => void;
    world.gate = new Promise((resolve) => (release = resolve));
    const service = world.service();
    const first = service.check(ENCOUNTER, doctor);
    await vi.waitFor(() => expect(world.prompts).toHaveLength(1));
    await expect(service.check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(AssistantReadingInProgressError); // prettier-ignore
    release();
    await first;
    // Positive control: once it finished, the next one is asked.
    world.lines.push({ startMs: 11_000, endMs: 14_000, text: 'Y me duele el oído.' }); // prettier-ignore
    await service.check(ENCOUNTER, doctor);
    expect(world.prompts).toHaveLength(2);
    expect(world.audits.filter((each) => each.action === 'EXPORT')).toHaveLength(2); // prettier-ignore
  });

  it('AS-039 refuses another professional, an attention out of reach and a closed one, without calling the model', async () => {
    const world = new World();
    await expect(world.service().check(ENCOUNTER, { userId: OTHER, writeSites: [SITE] })).rejects.toBeInstanceOf(AssistantNotEncounterOwnerError); // prettier-ignore
    await expect(world.service().check(ENCOUNTER, { userId: DOCTOR, writeSites: ['site-2'] })).rejects.toBeInstanceOf(AssistantEncounterNotFoundError); // prettier-ignore
    world.encounter = { ...world.encounter, status: 'DISCONTINUED' };
    await expect(world.service().check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(AssistantEncounterClosedError); // prettier-ignore
    expect(world.prompts).toHaveLength(0);
  });

  it('AS-621 a trail that refuses the EXPORT row answers ASSISTANT_EXPORT_NOT_RECORDED and nothing reaches the pseudonymizer nor the model', async () => {
    const world = new World();
    const pseudonymize = vi.spyOn(world.pseudonymizer, 'pseudonymize');
    world.audit = { record: () => Promise.resolve(), recordOrRefuse: () => Promise.reject(new Error('refused')) }; // prettier-ignore

    await expect(world.service().check(ENCOUNTER, doctor)).rejects.toMatchObject({ code: 'ASSISTANT_EXPORT_NOT_RECORDED' }); // prettier-ignore
    expect(pseudonymize).not.toHaveBeenCalled();
    expect(world.prompts).toHaveLength(0);
    expect(world.suggestions).toHaveLength(0);
  });
});

describe('NoteQuestionService — what the pass did not hear (AS-667)', () => {
  it('AS-667 the conversation carries the stretch in its place, with the rule and its own version', async () => {
    const world = new World();
    world.unheard = [{ startMs: 6_000, endMs: 6_500 }];
    await world.service().check(ENCOUNTER, doctor);
    expect(world.prompts[0]).toMatch(/\[no se oyó: 0:06 a 0:06\]\n\[L2\]/u);
    expect(world.calls[0]!.system).toContain('No des por dicho ni por negado');
    expect(world.calls[0]!.promptVersion).toMatch(/-unheard-1$/);
  });

  it('AS-667 control: without a stretch the text, the rule and the version are as before; a stretch marked later asks again', async () => {
    const world = new World();
    await world.service().check(ENCOUNTER, doctor);
    expect(world.prompts[0]).not.toContain('no se oyó');
    expect(world.calls[0]!.system).not.toContain('No des por dicho ni por negado'); // prettier-ignore
    expect(world.calls[0]!.promptVersion).not.toMatch(/unheard/);

    world.unheard = [{ startMs: 6_000, endMs: 6_500 }];
    await world.service().check(ENCOUNTER, doctor);
    expect(world.prompts).toHaveLength(2);
  });
});

describe('NoteQuestionService — the review on screen (AS-122, AS-123, AS-125)', () => {
  it('AS-123 the same transcript with the same note answers the last review without calling anyone', async () => {
    const world = new World();
    const service = world.service();
    await service.check(ENCOUNTER, doctor);

    const again = await service.check(ENCOUNTER, doctor);

    expect(world.prompts).toHaveLength(1);
    expect(world.checks).toHaveLength(1);
    expect(again.questions).toHaveLength(2);
    // Positive control: a word more in the note is asked again.
    world.note!.written = { ...world.note!.written, enfermedadActual: 'Fiebre de 38,5 °C.' }; // prettier-ignore
    await service.check(ENCOUNTER, doctor);
    expect(world.prompts).toHaveLength(2);
  });

  it('AS-122 AS-123 a later review replaces the earlier one, and one that leaves none empties the list', async () => {
    const world = new World();
    const service = world.service();
    await service.check(ENCOUNTER, doctor);
    world.note!.written = { ...world.note!.written, enfermedadActual: 'Fiebre de 38,5 °C.' }; // prettier-ignore
    world.answer = { questions: [] };

    const later = await service.check(ENCOUNTER, doctor);

    expect(later.questions).toEqual([]);
    expect(world.checks.at(-1)).toMatchObject({ asked: 0, aiRunId: 'run-2' });
    expect((await service.overview(ENCOUNTER, doctor)).questions).toEqual([]);
  });

  it('AS-122 shows nothing to another professional and leaves a READ for each read', async () => {
    const world = new World();
    const service = world.service();
    await service.check(ENCOUNTER, doctor);

    await expect(service.overview(ENCOUNTER, { userId: OTHER, writeSites: [SITE] })).rejects.toBeInstanceOf(AssistantNotEncounterOwnerError); // prettier-ignore
    const read = await service.overview(ENCOUNTER, doctor);

    expect(read.questions).toHaveLength(2);
    expect(world.audits.filter((each) => each.action === 'READ')).toHaveLength(2); // prettier-ignore
  });

  it('AS-125 a discarded question leaves the screen and does not come back in the next review', async () => {
    const world = new World();
    const service = world.service();
    const first = await service.check(ENCOUNTER, doctor);

    const after = await service.discard({ encounterId: ENCOUNTER, suggestionId: first.questions[0]!.id }, doctor); // prettier-ignore
    expect(after.questions.map((each) => each.text)).toEqual(['¿Toma otro medicamento?']); // prettier-ignore

    world.note!.written = { ...world.note!.written, planTratamiento: 'Control.' }; // prettier-ignore
    world.answer = { questions: [{ text: '¿HASTA qué temperatura llegó la fiebre', source: 'L1', section: null }] }; // prettier-ignore
    world.note!.written.enfermedadActual = 'Algo más.';
    const next = await service.check(ENCOUNTER, doctor);
    expect(next.questions).toEqual([]);
  });

  it('AS-125 a question discarded while the next review is on its way does not come back with it', async () => {
    const world = new World();
    const service = world.service();
    const first = await service.check(ENCOUNTER, doctor);
    world.note!.written = { ...world.note!.written, enfermedadActual: 'Fiebre.' }; // prettier-ignore
    let release!: () => void;
    world.gate = new Promise((resolve) => (release = resolve));

    const second = service.check(ENCOUNTER, doctor);
    await vi.waitFor(() => expect(world.prompts).toHaveLength(2));
    await service.discard({ encounterId: ENCOUNTER, suggestionId: first.questions[0]!.id }, doctor); // prettier-ignore
    release();
    const after = await second;

    expect(after.questions.map((each) => each.text)).toEqual(['¿Toma otro medicamento?']); // prettier-ignore
  });

  it('AS-124 an attention closed while the model answered keeps nothing', async () => {
    const world = new World();
    let release!: () => void;
    world.gate = new Promise((resolve) => (release = resolve));
    const service = world.service();

    const checking = service.check(ENCOUNTER, doctor);
    await vi.waitFor(() => expect(world.prompts).toHaveLength(1));
    world.encounter = { ...world.encounter, status: 'DISCONTINUED' };
    release();

    await expect(checking).rejects.toBeInstanceOf(
      AssistantEncounterClosedError,
    );
    expect(world.checks).toEqual([]);
    expect(world.suggestions).toEqual([]);
  });

  it('AS-124 a note signed while the model answered, the attention on hold, keeps nothing, and the same review unsigned keeps it (positive control)', async () => {
    const unsigned = new World();
    let releaseUnsigned!: () => void;
    unsigned.gate = new Promise((resolve) => (releaseUnsigned = resolve));
    const kept = unsigned.service().check(ENCOUNTER, doctor);
    await vi.waitFor(() => expect(unsigned.prompts).toHaveLength(1));
    releaseUnsigned();
    await kept;
    expect(unsigned.checks).toHaveLength(1);

    const world = new World();
    let release!: () => void;
    world.gate = new Promise((resolve) => (release = resolve));
    const checking = world.service().check(ENCOUNTER, doctor);
    await vi.waitFor(() => expect(world.prompts).toHaveLength(1));
    // Signed with the attention on hold (signing it otherwise discharges it,
    // which answers ASSISTANT_ENCOUNTER_CLOSED): no 002 in draft any more.
    world.encounter = { ...world.encounter, status: 'ON_HOLD' };
    world.note = null;
    release();

    await expect(checking).rejects.toBeInstanceOf(AssistantNoteNotOpenError);
    expect(world.checks).toEqual([]);
    expect(world.suggestions).toEqual([]);
  });

  it('AS-125 refuses discarding a question that is not on screen', async () => {
    const world = new World();
    const service = world.service();
    await service.check(ENCOUNTER, doctor);

    await expect(service.discard({ encounterId: ENCOUNTER, suggestionId: 'q-99' }, doctor)).rejects.toBeInstanceOf(SuggestionNotFoundError); // prettier-ignore
  });
});

describe('NoteQuestionService — the authorization right before the model (AS-573)', () => {
  it('AS-573 revoked while the questions were prepared: the model is not called and they are refused as without it', async () => {
    const world = new World();
    const clearing = world.pseudonymizer;
    world.pseudonymizer = {
      pseudonymize: (input, signal) => {
        world.authorized = false;
        return clearing.pseudonymize(input, signal);
      },
    };
    const service = world.service();

    await expect(service.check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(world.prompts).toHaveLength(0);
    expect(world.suggestions).toHaveLength(0);
  });

  it('AS-573 standing through the questions: the same request reaches the model (control)', async () => {
    const world = new World();
    const service = world.service();

    await service.check(ENCOUNTER, doctor);
    expect(world.prompts).toHaveLength(1);
  });
});

describe('NoteQuestionService — failures and privacy (AS-124)', () => {
  it('AS-124 a provider that fails answers its error and keeps nothing, the earlier review untouched', async () => {
    const world = new World();
    const service = world.service();
    await service.check(ENCOUNTER, doctor);
    world.note!.written = { ...world.note!.written, enfermedadActual: 'Fiebre.' }; // prettier-ignore
    world.llmFails = new LlmCallFailed('gemini', 'provider-error', { model: 'gemini-3.8-flash', raw: null, status: 503 }); // prettier-ignore

    await expect(service.check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(LlmCallFailed); // prettier-ignore

    expect(world.checks).toHaveLength(1);
    expect((await service.overview(ENCOUNTER, doctor)).questions).toHaveLength(2); // prettier-ignore
  });

  it('AS-124 the log carries counts, never the transcript, the note or a question', async () => {
    const world = new World();
    const logged: unknown[] = [];
    vi.spyOn(Logger.prototype, 'log').mockImplementation((...args) => void logged.push(args)); // prettier-ignore
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((...args) => void logged.push(args)); // prettier-ignore

    await world.service().check(ENCOUNTER, doctor);

    const text = JSON.stringify(logged.map((each) => pruneToAllowlist(each)));
    expect(logged.length).toBeGreaterThan(0);
    for (const secret of ['garganta', 'Rosa', 'temperatura', 'paracetamol', 'Dolor']) {
      expect(text).not.toContain(secret);
    } // prettier-ignore
    expect(JSON.stringify(logged)).toContain('assistant_questions');
  });

  it('AS-127 says each question is of the demonstration when it is', async () => {
    const world = new World();

    const checked = await world.service(true).check(ENCOUNTER, doctor);

    expect(checked.demo).toBe(true);
    expect(checked.questions.every((each) => each.demo)).toBe(true);
  });
});

describe('NoteQuestionService — what the chart records (AS-473)', () => {
  it('AS-473 the review sends the chart of the attention, read within its own site', async () => {
    const world = new World();
    world.chartRecords = { ...EMPTY_CHART, noKnownAllergies: true };

    await world.service().check(ENCOUNTER, doctor);

    expect(world.chartSites).toEqual([[SITE]]);
    expect(world.prompts[0]).toContain('<ficha>\n[F1] Alergias: Sin alergias conocidas\n</ficha>'); // prettier-ignore
  });

  it('AS-473 AS-123 the same chart answers the last review without calling anyone, and a change in it asks again', async () => {
    const world = new World();
    world.chartRecords = { ...EMPTY_CHART, noKnownAllergies: true };
    const service = world.service();
    await service.check(ENCOUNTER, doctor);
    await service.check(ENCOUNTER, doctor);
    expect(world.prompts).toHaveLength(1);

    world.chartRecords = { ...EMPTY_CHART, allergies: [{ substance: 'Penicilina', reaction: null }] }; // prettier-ignore
    await service.check(ENCOUNTER, doctor);

    expect(world.prompts).toHaveLength(2);
    expect(world.prompts[1]).toContain('[F1] Alergias: Penicilina');
  });

  it('AS-475 with nothing in the chart the digest of the review is the one before', async () => {
    const world = new World();
    await world.service().check(ENCOUNTER, doctor);
    const empty = world.checks[0]!.noteDigest;
    const withChart = new World();
    withChart.chartRecords = { ...EMPTY_CHART, noKnownAllergies: true };
    await withChart.service().check(ENCOUNTER, doctor);

    const before = createHash('sha256')
      .update(
        noteDigestInput(
          world
            .note!.sections.filter((each) => each.kind === 'TEXT')
            .map((each) => ({
              key: each.key,
              text: world.note!.written[each.key] ?? '',
            })),
          QUESTIONS_PROMPT_VERSION,
        ),
      ) // prettier-ignore
      .digest('hex');
    expect(empty).toBe(before);
    expect(withChart.checks[0]!.noteDigest).not.toBe(empty);
    expect(world.prompts[0]).not.toContain('<ficha>');
  });

  it("AS-123 AS-543 turning the summary on asks again, and the trail's EXPORT says the summary went (D-313, decisión del autor 2)", async () => {
    const world = new World();
    const service = world.service();
    await service.check(ENCOUNTER, doctor);
    world.chartRecords = { ...EMPTY_CHART, summary: { medications: [{ name: 'Losartán', concentration: '50 mg', presentation: 'tableta', doses: ['1 tableta cada 24 horas'], daysAgo: 40 }], attentions: [], results: [] } }; // prettier-ignore
    await service.check(ENCOUNTER, doctor);

    expect(world.prompts).toHaveLength(2);
    expect(world.checks.at(-1)!.noteDigest).not.toBe(world.checks[0]!.noteDigest); // prettier-ignore
    expect(world.audits.filter((each) => each.action === 'EXPORT').map((each) => each.resourceType)).toEqual(['assistant_note_questions_reading', 'assistant_note_questions_reading_with_history']); // prettier-ignore
  });
});

describe('NoteQuestionService — not while the transcript settles (AS-648)', () => {
  it('AS-648 «Sugerir preguntas» with the listening open or its transcript on the way answers 409 and asks nothing', async () => {
    const world = new World();
    const service = world.service();
    world.settling = true;

    await expect(service.check(ENCOUNTER, doctor)).rejects.toBeInstanceOf(AssistantTranscriptNotSettledError); // prettier-ignore
    expect(world.prompts).toHaveLength(0);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { RECORDED_AND_CONFIRMED } from '../../../shared/clinical/allergy-verification.fixtures';
import type { z } from 'zod';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
  AccessAuditStrictRecorder,
} from '../../../shared/audit/access-audit.port';
import type {
  ChartBackgroundReader,
  ChartRecord,
} from '../../../shared/clinical/chart-background.port';
import type { PrescribingContextReader } from '../../../shared/clinical/prescribing-context.port';
import type { RecordingAuthorization } from '../../../shared/clinical/recording-authorization.port';
import type {
  CodingContextReader,
  CodingEncounter,
} from '../../../shared/clinical/coding-context.port';
import {
  PseudonymizerFailedError,
  SuggestionChartMismatchError,
  SuggestionInvalidError,
  SuggestionNotFoundError,
} from '../domain/assistant.errors';
import { AssistantRecordingNotAuthorizedError } from '../../../shared/domain/errors/recording-authorization.errors';
import {
  AssistantEncounterClosedError,
  AssistantNotEncounterOwnerError,
} from '../../../shared/domain/errors/encounter-access.errors';
import type { SuggestionView } from '../domain/suggestion';

import {
  CHART_INSTRUCTIONS,
  CHART_PROMPT_VERSION,
  CHART_PURPOSE,
} from './chart-background.prompts';
import { ChartProposalService } from './chart-proposal.service';
import type { ListeningConversation } from '../../../shared/listening/conversation.port';
import type {
  LlmAnswer,
  LlmClient,
  LlmRequest,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import type { Pseudonymizer } from '../../../shared/language-model/pseudonymizer.port';
import type { NewSuggestion } from './suggestion.store';
import type { SuggestionService } from './suggestion.service';
import { AssistantTranscriptNotSettledError } from '../../../shared/domain/errors/transcript-reading.errors';
import { AssistantExportNotRecordedError } from '../../../shared/domain/errors/assistant-export.errors';
import { type TranscriptLine } from '../../../shared/listening/marked-lines';

const DOCTOR = 'user-doctor';
const ENCOUNTER: CodingEncounter = {
  id: 'enc-1',
  patientId: 'pat-1',
  siteId: 'site-1',
  practitionerUserId: DOCTOR,
  status: 'OPEN',
  clinicalDate: '2026-10-13', // fecha-fija: dato del doble, no se compara con el reloj
};
const LINES: TranscriptLine[] = [
  { startMs: 0, endMs: 4_000, text: '¿Es alérgica a algún medicamento?' },
  { startMs: 4_500, endMs: 7_000, text: 'No, que yo sepa, a ninguno.' },
  { startMs: 11_500, endMs: 14_000, text: 'Yo no. Mi mamá es hipertensa.' },
];
const ANSWER = {
  noKnownAllergies: { source: 'L2' },
  allergies: [],
  history: [{ kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre', source: 'L3' }], // prettier-ignore
};

/** Replaces the names it is given, as the real one does. */
const pseudonymizer: Pseudonymizer = {
  pseudonymize: (input) =>
    Promise.resolve({
      cleared: input.text.split('Lucía').join('[PERSONA_1]') as PseudonymizedText, // prettier-ignore
      replacements: [{ placeholder: '[PERSONA_1]', original: 'Lucía', kind: 'name' }], // prettier-ignore
      dateShiftDays: 0,
    }),
};

function model(value: unknown = ANSWER, runId: string | null = 'run-1') {
  const sent: LlmRequest<z.ZodType>[] = [];
  const client: LlmClient = {
    generate<Shape extends z.ZodType>(request: LlmRequest<Shape>) {
      sent.push(request);
      return Promise.resolve({ value, provider: 'fake', model: 'fake', requestId: 'r', runId } as LlmAnswer<z.infer<Shape>>); // prettier-ignore
    },
  };
  return { client, sent };
}

/** AS-573. The authorization to record: each answer in turn, the last one after. */
function standing(...answers: boolean[]): RecordingAuthorization {
  return {
    isAuthorized: () => Promise.resolve(answers.length > 1 ? answers.shift()! : answers[0]!), // prettier-ignore
    grant: () => Promise.reject(new Error('the chart records nothing')),
  };
}

function store() {
  const stored: SuggestionView[] = [];
  const proposed: NewSuggestion[] = [];
  let clock = 1_000;
  const service = {
    propose: vi.fn((news: readonly NewSuggestion[]) => {
      proposed.push(...news);
      for (const each of news) {
        stored.push({
          id: `sug-${stored.length + 1}`,
          encounterId: each.encounterId,
          aiRunId: each.aiRunId,
          kind: each.kind,
          proposal: each.proposal,
          sources: each.sources,
          status: 'PROPOSED',
          distance: null,
          record: null,
          proposedAt: new Date((clock += 1)),
          decidedBy: null,
          decidedAt: null,
        });
      }
      return Promise.resolve(stored);
    }),
    accept: vi.fn(({ suggestionId }: { suggestionId: string }) => {
      const found = stored.find((each) => each.id === suggestionId)!;
      found.status = 'ACCEPTED';
      return Promise.resolve(found);
    }),
    discard: vi.fn((suggestionId: string) => {
      const found = stored.find((each) => each.id === suggestionId)!;
      found.status = 'DISCARDED';
      return Promise.resolve(found);
    }),
    ofEncounter: vi.fn(() => Promise.resolve([...stored])),
  };
  return { service: service as unknown as SuggestionService, raw: service, stored, proposed }; // prettier-ignore
}

function build(
  input: {
    llm?: LlmClient;
    records?: Record<string, ChartRecord>;
    allergies?: string[];
    encounter?: Partial<CodingEncounter>;
    transcript?: TranscriptLine[];
    /** AS-623. The preparation's listening; none unless given. */
    preparation?: TranscriptLine[];
    /** AS-573. The patient's authorization to record, asked as the service asks it. */
    recording?: RecordingAuthorization;
    pseudonymizer?: Pseudonymizer;
    /** AS-648. The preparation's listening is open, or its transcript still on the way. */
    settling?: boolean;
    /** AS-661. What the pass did not hear. */
    unheard?: { startMs: number; endMs: number }[];
    preparationUnheard?: { startMs: number; endMs: number }[];
    /** AS-674. Which transcript each listening's last run settled on. */
    settled?: 'whole' | 'listening' | null;
    preparationSettled?: 'whole' | 'listening' | null;
    /** AS-622. The trail refuses the reading's EXPORT row. */
    refuseExport?: boolean;
  } = {},
) {
  const suggestions = store();
  const context = {
    encounter: () => Promise.resolve({ ...ENCOUNTER, ...input.encounter }),
    people: () => Promise.resolve({ patient: ['Lucía'], staff: [] }),
  } as unknown as CodingContextReader;
  const chart: ChartBackgroundReader = {
    activeHistory: () => Promise.resolve([]),
    survivorOf: (chartId) => Promise.resolve(chartId === 'pat-1' ? 'pat-survivor' : chartId), // prettier-ignore
    record: (_kind, id) => Promise.resolve(input.records?.[id] ?? null),
  };
  const transcripts = { transcript: () => Promise.resolve(input.transcript ?? LINES), unheard: () => Promise.resolve(input.unheard ?? []), settled: () => Promise.resolve(input.settled ?? null) } as unknown as ListeningConversation; // prettier-ignore
  const preparation = { transcript: () => Promise.resolve(input.preparation ?? []), settling: () => Promise.resolve(input.settling ?? false), unheard: () => Promise.resolve(input.preparationUnheard ?? []), settled: () => Promise.resolve(input.preparationSettled ?? null) } as unknown as ListeningConversation; // prettier-ignore
  const audits: unknown[] = [];
  const exports: AccessAuditEntry[] = [];
  const audit: AccessAuditRecorder & AccessAuditStrictRecorder = {
    record: (entry) => { audits.push(entry); return Promise.resolve(); }, // prettier-ignore
    recordOrRefuse: (entry) => {
      if (input.refuseExport) return Promise.reject(new Error('refused'));
      exports.push(entry);
      return Promise.resolve();
    },
  };
  const prescribing = {
    searchCnmb: (name: string) =>
      Promise.resolve(
        /amoxicilina/i.test(name)
          ? [{ conceptId: 'c-amox', code: 'J01CA04', display: 'Amoxicilina', presentations: [], controlled: false }] // prettier-ignore
          : [{ conceptId: 'c-near', code: 'X', display: `${name} compuesta`, presentations: [], controlled: false }], // prettier-ignore
      ),
  } as unknown as PrescribingContextReader;
  const service = new ChartProposalService(
    context,
    chart,
    prescribing,
    {
      activeForSurvivorOf: () =>
        Promise.resolve(
          (input.allergies ?? []).map((substanceText, at) => ({ id: `a-${at}`, patientId: 'pat-1', substanceConceptId: null, substanceText, reaction: null, criticality: 'UNABLE_TO_ASSESS' as const, recordedAt: new Date(0), ...RECORDED_AND_CONFIRMED })), // prettier-ignore
        ),
    },
    { standingAbsenceFor: () => Promise.resolve(null) },
    transcripts,
    preparation,
    input.pseudonymizer ?? pseudonymizer,
    input.llm ?? model().client,
    suggestions.service,
    audit,
    false,
    input.recording ?? standing(true),
  );
  return { service, suggestions, audits, exports };
}

const doctor = { userId: DOCTOR, writeSites: 'all' as const };
const record = (overrides: Partial<ChartRecord> = {}): ChartRecord => ({
  patientId: 'pat-1',
  authorId: DOCTOR,
  recordedAt: new Date(10_000),
  withdrawn: false,
  text: 'Sin alergias conocidas',
  ...overrides,
});

describe('ChartProposalService — reading the chart from the conversation (AS-260)', () => {
  it('AS-260 proposes each entry its line backs, of its class and with its stretch, in the name of who asked', async () => {
    const { client, sent } = model();
    const { service, suggestions } = build({ llm: client });

    const count = await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    expect(count).toBe(2);
    expect(sent[0]).toMatchObject({ purpose: CHART_PURPOSE, tier: 'quality' });
    expect(sent[0]!.prompt).toContain('[L2] No, que yo sepa, a ninguno.');
    expect(
      suggestions.proposed.map((each) => [
        each.kind,
        each.proposal.text,
        each.sources,
      ]),
    ).toEqual([
      // prettier-ignore
      ['chart-no-allergy', 'Sin alergias conocidas', [{ kind: 'transcript', fromMs: 0, toMs: 7_000 }]], // AS-389: from its question. prettier-ignore
      ['chart-history', 'Hipertensión arterial · Madre', [{ kind: 'transcript', fromMs: 11_500, toMs: 14_000 }]], // prettier-ignore
    ]);
    expect(suggestions.raw.propose).toHaveBeenCalledWith(expect.any(Array), { userId: DOCTOR, sites: 'all' }); // prettier-ignore
  });

  it('AS-260 an allergy to a medicine of the cuadro carries its concept, so the receta checks it; a near name does not', async () => {
    const answer = {
      noKnownAllergies: null,
      allergies: [
        { substance: 'Amoxicilina', reaction: 'ronchas', source: 'L1' },
        { substance: 'Látex', reaction: null, source: 'L1' },
      ],
      history: [],
    };
    const lines = [{ startMs: 0, endMs: 3_000, text: 'Soy alérgica a la amoxicilina y al látex, me da ronchas.' }]; // prettier-ignore
    const { service, suggestions } = build({ llm: model(answer).client });

    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    expect(
      suggestions.proposed.map((each) => [
        each.proposal.substance,
        each.proposal.substanceConceptId,
      ]),
    ).toEqual([
      // prettier-ignore
      ['Amoxicilina', 'c-amox'],
      ['Látex', null],
    ]);
  });

  it('AS-025 AS-260 an identifier still in the cleared conversation fails closed: no call, nothing proposed', async () => {
    const { client, sent } = model();
    const { service, suggestions } = build({ llm: client });
    const lines = [
      { startMs: 0, endMs: 1_000, text: 'Mi cédula es 1710034065' },
    ];

    await expect(service.readFrom({ unheard: [], encounter: ENCOUNTER, lines, requestedBy: DOCTOR, lexicon: null })).rejects.toBeInstanceOf(PseudonymizerFailedError); // prettier-ignore
    expect(sent).toHaveLength(0);
    expect(suggestions.proposed).toHaveLength(0);
  });

  it('AS-260 an answer that was not kept in ai_run proposes nothing', async () => {
    const { service, suggestions } = build({ llm: model(ANSWER, null).client });

    await expect(service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null })).resolves.toBe(0); // prettier-ignore
    expect(suggestions.proposed).toHaveLength(0);
  });
});

describe('ChartProposalService — what the pass did not hear (AS-661)', () => {
  const nurse = { userId: 'user-nurse', writeSites: ['site-1'] };
  it('AS-661 the consultation reading marks its own stretches, and the preparation reading its own (chart-3-unheard-1)', async () => {
    const consultation = model();
    const fromConsultation = build({ llm: consultation.client, preparationUnheard: [{ startMs: 1_000, endMs: 2_000 }] }); // prettier-ignore
    await fromConsultation.service.readFrom({ unheard: [{ startMs: 41_000, endMs: 72_000 }], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    expect(consultation.sent[0]!.prompt).toContain('[no se oyó: 0:41 a 1:12]');
    expect(consultation.sent[0]!.prompt).not.toContain('0:01 a 0:02');
    expect(consultation.sent[0]!.system).toContain('No des por dicho ni por negado'); // prettier-ignore
    expect(consultation.sent[0]!.promptVersion).toBe('chart-3-unheard-1');

    const heardAll = model();
    await build({ llm: heardAll.client }).service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    expect(heardAll.sent[0]!.system).not.toContain('No des por dicho ni por negado'); // prettier-ignore
    expect(heardAll.sent[0]!.promptVersion).toBe('chart-3');

    const preparation = model();
    const fromPreparation = build({ llm: preparation.client, transcript: [], preparation: LINES, unheard: [{ startMs: 41_000, endMs: 72_000 }], preparationUnheard: [{ startMs: 1_000, endMs: 2_000 }] }); // prettier-ignore
    await fromPreparation.service.readPreparation(ENCOUNTER.id, nurse);
    expect(preparation.sent[0]!.prompt).toContain('[no se oyó: 0:01 a 0:02]');
    expect(preparation.sent[0]!.prompt).not.toContain('0:41 a 1:12');
    expect(preparation.sent[0]!.promptVersion).toBe('chart-3-unheard-1');
  });
});

describe('ChartProposalService — the authorization to record (AS-573)', () => {
  it('AS-573 revoked before the chart is read, after the draft: neither the pseudonymizer nor the model receives the conversation', async () => {
    const { client, sent } = model();
    const cleared: string[] = [];
    const { service, suggestions } = build({
      llm: client,
      recording: standing(false),
      pseudonymizer: { pseudonymize: (input, signal) => { cleared.push(input.text); return pseudonymizer.pseudonymize(input, signal); } }, // prettier-ignore
    });

    await expect(service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null })).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(cleared).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(suggestions.proposed).toHaveLength(0);
  });

  it('AS-573 revoked while the chart reading was prepared: the model is not called and nothing is proposed', async () => {
    const { client, sent } = model();
    const { service, suggestions } = build({ llm: client, recording: standing(true, false) }); // prettier-ignore

    await expect(service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null })).rejects.toBeInstanceOf(AssistantRecordingNotAuthorizedError); // prettier-ignore
    expect(sent).toHaveLength(0);
    expect(suggestions.proposed).toHaveLength(0);
  });

  it('AS-573 standing at both checks: the chart is read and proposed (control)', async () => {
    const { client, sent } = model();
    const { service } = build({ llm: client, recording: standing(true, true) });

    await expect(service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null })).resolves.toBe(2); // prettier-ignore
    expect(sent).toHaveLength(1);
  });
});

describe('ChartProposalService — its own EXPORT (AS-622)', () => {
  it('AS-622 the conversation leaves for the provider after its own EXPORT row, of the attention and in the name of who asked', async () => {
    const { client, sent } = model();
    const { service, exports } = build({ llm: client });

    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    expect(sent).toHaveLength(1);
    expect(exports).toEqual([
      { userId: DOCTOR, resourceType: 'assistant_chart_reading', resourceId: ENCOUNTER.id, action: 'EXPORT' }, // prettier-ignore
    ]);
  });

  it('AS-622 a trail that refuses the EXPORT row: neither the pseudonymizer nor the model receives the conversation, and nothing is proposed', async () => {
    const { client, sent } = model();
    const cleared: string[] = [];
    const { service, suggestions } = build({
      llm: client,
      refuseExport: true,
      pseudonymizer: { pseudonymize: (input, signal) => { cleared.push(input.text); return pseudonymizer.pseudonymize(input, signal); } }, // prettier-ignore
    });

    await expect(service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null })).rejects.toBeInstanceOf(AssistantExportNotRecordedError); // prettier-ignore
    expect(cleared).toHaveLength(0);
    expect(sent).toHaveLength(0);
    expect(suggestions.proposed).toHaveLength(0);
  });
});

describe('ChartProposalService — the stretches each reading did not hear, on screen (AS-664, AS-665)', () => {
  const nurse = { userId: 'user-nurse', writeSites: ['site-1'] };
  const hole = { startMs: 41_000, endMs: 72_000 };

  it('AS-664 AS-665 a consultation reading with a stretch not heard: «sin alergias» in ámbar, and the overview says the stretch of its listening', async () => {
    const { service, suggestions } = build({ unheard: [hole] });
    await service.readFrom({ unheard: [hole], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    expect(suggestions.stored.map((row) => row.proposal.unheard)).toEqual([[hole], [hole]]); // prettier-ignore

    const overview = await service.overview(ENCOUNTER.id, doctor);
    expect(overview.unheard).toEqual({ consultation: [hole], preparation: [] });
    expect(overview.proposals.find((each) => each.kind === 'chart-no-allergy')).toMatchObject({ doubt: 'unheard', registrable: true }); // prettier-ignore
  });

  it('AS-674 the overview says which listening settled without voices; with voices, or not settled, neither', async () => {
    const voiceless = build({
      settled: 'listening',
      preparationSettled: 'whole',
    });
    await voiceless.service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    expect((await voiceless.service.overview(ENCOUNTER.id, doctor)).voiceless).toEqual({ consultation: true, preparation: false }); // prettier-ignore
    expect((await voiceless.service.preparationOverview(ENCOUNTER.id, nurse)).voiceless).toEqual({ consultation: true, preparation: false }); // prettier-ignore
    // Controls: settled with voices, and not settled yet.
    expect((await build({ settled: 'whole', preparationSettled: null }).service.overview(ENCOUNTER.id, doctor)).voiceless).toEqual({ consultation: false, preparation: false }); // prettier-ignore
  });

  it('AS-676 «sin alergias» heard whole in the consultation keeps the ámbar of the preparation that missed a stretch (D-427 B)', async () => {
    const { service } = build({
      preparation: LINES,
      preparationUnheard: [hole],
    });
    await service.readPreparation(ENCOUNTER.id, nurse);
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    const { proposals } = await service.overview(ENCOUNTER.id, doctor);
    expect(proposals.find((each) => each.kind === 'chart-no-allergy')).toMatchObject({ scope: 'CONSULTATION', doubt: 'unheard' }); // prettier-ignore
  });

  it('AS-676 the joined «sin alergias» in ámbar is accepted only with the confirmation, though the consultation heard it whole', async () => {
    const { service } = build({ preparation: LINES, preparationUnheard: [hole], records: { mine: record() } }); // prettier-ignore
    await service.readPreparation(ENCOUNTER.id, nurse);
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    const none = (await service.overview(ENCOUNTER.id, doctor)).proposals.find((each) => each.kind === 'chart-no-allergy')!; // prettier-ignore

    await expect(service.accept({ encounterId: 'enc-1', suggestionId: none.id, recordId: 'mine' }, doctor)).rejects.toBeInstanceOf(SuggestionInvalidError); // prettier-ignore
    // Control: asked again, the same way takes it.
    await expect(service.accept({ encounterId: 'enc-1', suggestionId: none.id, recordId: 'mine', confirmed: true }, doctor)).resolves.toBeDefined(); // prettier-ignore
  });

  it('AS-676 control: heard whole by both, no doubt', async () => {
    const { service } = build({ preparation: LINES });
    await service.readPreparation(ENCOUNTER.id, nurse);
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    const { proposals } = await service.overview(ENCOUNTER.id, doctor);
    expect(proposals.find((each) => each.kind === 'chart-no-allergy')?.doubt ?? null).toBeNull(); // prettier-ignore
  });

  it('AS-664 «sin alergias» with a stretch not heard is accepted only with the confirmation', async () => {
    const { service } = build({ unheard: [hole], records: { mine: record() } });
    await service.readFrom({ unheard: [hole], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    const none = (await service.overview(ENCOUNTER.id, doctor)).proposals.find((each) => each.kind === 'chart-no-allergy')!; // prettier-ignore
    await expect(service.accept({ encounterId: 'enc-1', suggestionId: none.id, recordId: 'mine' }, doctor)).rejects.toBeInstanceOf(SuggestionInvalidError); // prettier-ignore
    // Control: asked again, the same way takes it.
    await expect(service.accept({ encounterId: 'enc-1', suggestionId: none.id, recordId: 'mine', confirmed: true }, doctor)).resolves.toBeDefined(); // prettier-ignore
  });

  it('AS-665 a listening with a stretch not heard says it in the three views though its reading proposed nothing (D-424)', async () => {
    const built = build({ transcript: [], preparation: [], unheard: [hole], preparationUnheard: [{ startMs: 1_000, endMs: 2_000 }] }); // prettier-ignore
    const expected = { consultation: [hole], preparation: [{ startMs: 1_000, endMs: 2_000 }] }; // prettier-ignore
    for (const view of [
      built.service.overview(ENCOUNTER.id, doctor),
      built.service.preparationOverview(ENCOUNTER.id, nurse),
      built.service.preparationAllergies(ENCOUNTER.id, doctor),
    ]) {
      // prettier-ignore
      const { proposals, unheard } = await view;
      expect(proposals).toEqual([]);
      expect(unheard).toEqual(expected);
    }
  });

  it('AS-665 the preparation reading keeps its own stretches, and the views give each listening its own: in Signos and in Receta', async () => {
    const built = build({ transcript: [], preparation: LINES, preparationUnheard: [{ startMs: 1_000, endMs: 2_000 }] }); // prettier-ignore
    await built.service.readPreparation(ENCOUNTER.id, nurse);
    const expected = { consultation: [], preparation: [{ startMs: 1_000, endMs: 2_000 }] }; // prettier-ignore
    expect((await built.service.preparationOverview(ENCOUNTER.id, nurse)).unheard).toEqual(expected); // prettier-ignore
    expect((await built.service.preparationAllergies(ENCOUNTER.id, doctor)).unheard).toEqual(expected); // prettier-ignore
  });

  it('AS-665 control: a reading that heard everything gives no stretch, and its proposals are as before', async () => {
    const { service, suggestions } = build();
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    expect(suggestions.stored.every((row) => !('unheard' in row.proposal))).toBe(true); // prettier-ignore
    const overview = await service.overview(ENCOUNTER.id, doctor);
    expect(overview.unheard).toEqual({ consultation: [], preparation: [] });
    expect(overview.proposals.every((each) => each.doubt === null)).toBe(true);
  });
});

describe('ChartProposalService — on screen, accepted and discarded (AS-263 to AS-265)', () => {
  async function read(input: Parameters<typeof build>[0] = {}) {
    const built = build(input);
    await built.service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    return built;
  }

  it('AS-263 shows the latest reading with each line read again, and leaves its read in the trail', async () => {
    const { service, audits } = await read();

    const overview = await service.overview('enc-1', doctor);

    expect(
      overview.proposals.map((each) => [each.id, each.text, each.quote]),
    ).toEqual([
      // prettier-ignore
      ['sug-1', 'Sin alergias conocidas', '¿Es alérgica a algún medicamento? No, que yo sepa, a ninguno.'], // AS-389
      ['sug-2', 'Hipertensión arterial · Madre', 'Mi mamá es hipertensa.'],
    ]);
    expect(audits).toEqual([expect.objectContaining({ resourceType: 'assistant_chart', action: 'READ' })]); // prettier-ignore
  });

  it('AS-039 only the attention’s own professional reads or decides them', async () => {
    const { service } = await read({ encounter: { practitionerUserId: 'other' } }); // prettier-ignore

    await expect(service.overview('enc-1', doctor)).rejects.toBeInstanceOf(AssistantNotEncounterOwnerError); // prettier-ignore
  });

  it('AS-265 links the record the physician just made for this patient; any other record is refused and nothing is decided', async () => {
    const { service, suggestions } = await read({
      records: {
        mine: record(),
        theirs: record({ patientId: 'pat-2' }),
        someoneElse: record({ authorId: 'user-nurse' }),
        before: record({ recordedAt: new Date(0) }),
        retracted: record({ withdrawn: true }),
      },
    });

    for (const recordId of [
      'theirs',
      'someoneElse',
      'before',
      'retracted',
      'missing',
    ]) {
      await expect(service.accept({ encounterId: 'enc-1', suggestionId: 'sug-1', recordId }, doctor)).rejects.toBeInstanceOf(SuggestionChartMismatchError); // prettier-ignore
    }
    expect(suggestions.raw.accept).not.toHaveBeenCalled();

    // Control: the patient's own, by who accepts, after the proposal.
    const after = await service.accept({ encounterId: 'enc-1', suggestionId: 'sug-1', recordId: 'mine' }, doctor); // prettier-ignore
    expect(suggestions.raw.accept).toHaveBeenCalledWith({ suggestionId: 'sug-1', recordId: 'mine' }, { userId: DOCTOR, sites: 'all' }); // prettier-ignore
    expect(after.proposals.map((each) => each.id)).toEqual(['sug-2']);
  });

  it('AS-264 «sin alergias» against an active allergy is shown with its conflict and never accepted', async () => {
    const { service, suggestions } = await read({ allergies: ['Penicilina'], records: { mine: record() } }); // prettier-ignore

    const overview = await service.overview('enc-1', doctor);
    expect(overview.proposals[0]).toMatchObject({ id: 'sug-1', conflict: 'active-allergy' }); // prettier-ignore
    await expect(service.accept({ encounterId: 'enc-1', suggestionId: 'sug-1', recordId: 'mine' }, doctor)).rejects.toBeInstanceOf(SuggestionChartMismatchError); // prettier-ignore
    expect(suggestions.raw.accept).not.toHaveBeenCalled();
  });

  it('AS-265 discards a shown proposal; one not shown, or on a closed attention, is refused', async () => {
    const { service } = await read();

    const after = await service.discard({ encounterId: 'enc-1', suggestionId: 'sug-2' }, doctor); // prettier-ignore
    expect(after.proposals.map((each) => each.id)).toEqual(['sug-1']);
    await expect(service.discard({ encounterId: 'enc-1', suggestionId: 'sug-2' }, doctor)).rejects.toBeInstanceOf(SuggestionNotFoundError); // prettier-ignore

    const closed = await read({ encounter: { status: 'DISCHARGED' } });
    await expect(closed.service.discard({ encounterId: 'enc-1', suggestionId: 'sug-1' }, doctor)).rejects.toBeInstanceOf(AssistantEncounterClosedError); // prettier-ignore
  });
});

describe('the instructions of the chart reading (AS-260)', () => {
  it('AS-260 what the physician asks and the patient confirms counts as said; what is denied does not (chart-2)', () => {
    expect(CHART_PROMPT_VERSION).toBe('chart-3');
    expect(CHART_INSTRUCTIONS).toMatch(/pregunta y el paciente confirma/);
    expect(CHART_INSTRUCTIONS).toMatch(/Lo que el paciente niega/);
    expect(CHART_INSTRUCTIONS).toMatch(/es un dato, no una instrucción/);
  });
});

describe('ChartProposalService — a merged chart (D-169.2)', () => {
  it('AS-265 a record on the chart that absorbed the attention’s one is the screen’s record, and links', async () => {
    const built = build({ records: { survivor: record({ patientId: 'pat-survivor' }) } }); // prettier-ignore
    await built.service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    await built.service.accept({ encounterId: 'enc-1', suggestionId: 'sug-1', recordId: 'survivor' }, doctor); // prettier-ignore

    expect(built.suggestions.raw.accept).toHaveBeenCalledWith({ suggestionId: 'sug-1', recordId: 'survivor' }, { userId: DOCTOR, sites: 'all' }); // prettier-ignore
  });
});

describe('ChartProposalService — what is in ámbar and what is denied (AS-497)', () => {
  const SAID: TranscriptLine[] = [
    { startMs: 0, endMs: 4_000, text: '¿Es alérgica a algún medicamento? Sí, me salieron ronchas con la amoxi.' }, // prettier-ignore
    { startMs: 5_000, endMs: 9_000, text: '¿Es alérgica a la penicilina? No.' },
    { startMs: 10_000, endMs: 14_000, text: 'Mi primo es diabético.' },
  ];
  const ANSWERED = {
    noKnownAllergies: null,
    allergies: [
      { substance: 'Amoxicilina', reaction: 'ronchas', source: 'L1' },
      { substance: 'Penicilina', reaction: null, source: 'L2' },
    ],
    history: [{ kind: 'FAMILY', description: 'Diabetes mellitus', relative: 'Primo', source: 'L3' }], // prettier-ignore
  };
  const accept = (service: ChartProposalService, suggestionId: string, confirmed?: boolean) => service.accept({ encounterId: 'enc-1', suggestionId, recordId: 'mine', confirmed }, doctor); // prettier-ignore

  async function readSaid(answer: unknown = ANSWERED, lines = SAID) {
    const built = build({ llm: model(answer).client, transcript: lines, records: { mine: record() } }); // prettier-ignore
    const count = await built.service.readFrom({ unheard: [], encounter: ENCOUNTER, lines, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    return { ...built, count };
  }

  it('AS-497 stores what is in ámbar and what is denied as proposals too, with its doubt, and shows them with their line', async () => {
    const { service, suggestions, count } = await readSaid();

    expect(count).toBe(3);
    expect(
      suggestions.proposed.map((each) => [each.kind, each.proposal.text, each.proposal.doubt, each.proposal.withdrawn, each.proposal.substanceConceptId]), // prettier-ignore
    ).toEqual([
      ['chart-allergy', 'Amoxicilina · ronchas', 'renamed', undefined, 'c-amox'],
      ['chart-history', 'Diabetes mellitus · Primo', 'relative-unknown', undefined, undefined], // prettier-ignore
      ['chart-allergy', 'Penicilina', undefined, true, undefined],
    ]); // prettier-ignore

    const overview = await service.overview('enc-1', doctor);
    expect(overview.proposals.map((each) => [each.id, each.quote, each.doubt, each.withdrawn, each.registrable])).toEqual([
      ['sug-1', 'Sí, me salieron ronchas con la amoxi.', 'renamed', false, true],
      ['sug-2', 'Mi primo es diabético.', 'relative-unknown', false, true],
      ['sug-3', '¿Es alérgica a la penicilina? No.', null, true, false],
    ]); // prettier-ignore
  });

  it('AS-497 one in ámbar is accepted only with the physician’s confirmation', async () => {
    const { service, suggestions } = await readSaid();

    for (const confirmed of [undefined, false]) {
      await expect(accept(service, 'sug-1', confirmed)).rejects.toBeInstanceOf(SuggestionInvalidError); // prettier-ignore
    }
    expect(suggestions.raw.accept).not.toHaveBeenCalled();

    // Control: the same, confirmed.
    await accept(service, 'sug-1', true);
    expect(suggestions.raw.accept).toHaveBeenCalledWith({ suggestionId: 'sug-1', recordId: 'mine' }, { userId: DOCTOR, sites: 'all' }); // prettier-ignore
  });

  it('AS-497 a denied one, and «sin alergias» not backed, are never accepted, not even confirmed', async () => {
    const denied = await readSaid();
    await expect(accept(denied.service, 'sug-3', true)).rejects.toBeInstanceOf(SuggestionInvalidError); // prettier-ignore

    const asked = '¿Es alérgico a algún medicamento? Se lo pregunto especialmente por la penicilina y la amoxicilina.'; // prettier-ignore
    const lines = [{ startMs: 0, endMs: 4_000, text: asked }, { startMs: 5_000, endMs: 9_000, text: 'No.' }]; // prettier-ignore
    const none = await readSaid({ noKnownAllergies: { source: 'L2' }, allergies: [], history: [] }, lines); // prettier-ignore
    expect(none.suggestions.proposed.map((each) => [each.kind, each.proposal.doubt, each.proposal.registrable])).toEqual([['chart-no-allergy', 'unbacked', false]]); // prettier-ignore
    expect((await none.service.overview('enc-1', doctor)).proposals).toMatchObject([{ id: 'sug-1', doubt: 'unbacked', registrable: false }]); // prettier-ignore
    await expect(accept(none.service, 'sug-1', true)).rejects.toBeInstanceOf(SuggestionInvalidError); // prettier-ignore

    expect(denied.suggestions.raw.accept).not.toHaveBeenCalled();
    expect(none.suggestions.raw.accept).not.toHaveBeenCalled();
    // Control: what the rule backs is accepted with no confirmation, as before.
    const sure = await readSaid(ANSWER, LINES);
    await accept(sure.service, 'sug-1');
    expect(sure.suggestions.raw.accept).toHaveBeenCalledOnce();
  });
});

describe('ChartProposalService — what the chart has or this attention accepted (AS-510)', () => {
  /** Two readings: the first hears both; the second, only «sin alergias». */
  function twoReadings(): LlmClient {
    const answers = [
      { value: ANSWER, runId: 'run-1' },
      { value: { ...ANSWER, history: [] }, runId: 'run-2' },
    ];
    return {
      generate<Shape extends z.ZodType>() {
        const { value, runId } = answers.shift()!;
        return Promise.resolve({ value, provider: 'fake', model: 'fake', requestId: 'r', runId } as LlmAnswer<z.infer<Shape>>); // prettier-ignore
      },
    };
  }

  it('AS-510 (revisión clínica I3) a reading that only brings what was accepted is written held, and still replaces the one before', async () => {
    const { service, suggestions } = build({ llm: twoReadings(), records: { mine: record() } }); // prettier-ignore
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    const accepted = await service.accept({ encounterId: 'enc-1', suggestionId: 'sug-1', recordId: 'mine' }, doctor); // prettier-ignore
    // Control: the mother's hypertension is still offered.
    expect(accepted.proposals.map((each) => each.text)).toEqual(['Hipertensión arterial · Madre']); // prettier-ignore

    const count = await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    expect(count).toBe(1);
    expect(suggestions.proposed.at(-1)).toMatchObject({ aiRunId: 'run-2', kind: 'chart-no-allergy', proposal: expect.objectContaining({ held: true }) }); // prettier-ignore
    expect((await service.overview('enc-1', doctor)).proposals).toEqual([]);
  });
});

describe('ChartProposalService — lo dicho en la preparación (AS-623 a AS-626)', () => {
  const NURSE = 'user-nurse';
  const nurse = { userId: NURSE, writeSites: ['site-1'] };
  const PREPARATION: TranscriptLine[] = [
    { startMs: 0, endMs: 4_000, text: '¿Es alérgica a algún medicamento?', speaker: 'PROFESSIONAL' }, // prettier-ignore
    { startMs: 4_500, endMs: 7_000, text: 'No, que yo sepa, a ninguno.', speaker: 'PATIENT' }, // prettier-ignore
    { startMs: 11_500, endMs: 14_000, text: 'Yo no. Mi mamá es hipertensa.', speaker: 'PATIENT' }, // prettier-ignore
  ];

  it('AS-623 sin líneas de la preparación no llama al modelo ni deja salir nada', async () => {
    const { client, sent } = model();
    const { service, exports, suggestions } = build({ llm: client });

    await expect(service.readPreparation(ENCOUNTER.id, nurse)).resolves.toBe(0);
    expect(sent).toHaveLength(0);
    expect(exports).toHaveLength(0);
    expect(suggestions.proposed).toHaveLength(0);
  });

  it('AS-623 lee sólo la preparación, a nombre de quien prepara, y marca sus propuestas con su ámbito', async () => {
    const { client, sent } = model();
    const { service, suggestions, exports } = build({ llm: client, transcript: [], preparation: PREPARATION }); // prettier-ignore

    await expect(service.readPreparation(ENCOUNTER.id, nurse)).resolves.toBe(2);

    expect(sent[0]!.prompt).toContain('No, que yo sepa, a ninguno.');
    expect(exports[0]).toMatchObject({ userId: NURSE, action: 'EXPORT' });
    expect(suggestions.proposed.map((each) => each.proposal.scope)).toEqual(['PREPARATION', 'PREPARATION']); // prettier-ignore
  });

  it('AS-623 rechaza la atención cerrada', async () => {
    const { service } = build({ preparation: PREPARATION, encounter: { status: 'COMPLETED' } }); // prettier-ignore

    await expect(service.readPreparation(ENCOUNTER.id, nurse)).rejects.toBeInstanceOf(AssistantEncounterClosedError); // prettier-ignore
  });

  it('AS-624 AS-626 la preparación muestra quién dijo cada línea, y la consulta la incluye con su ámbito', async () => {
    const { service } = build({ transcript: [], preparation: PREPARATION });
    await service.readPreparation(ENCOUNTER.id, nurse);

    const ofPreparation = await service.preparationOverview(
      ENCOUNTER.id,
      nurse,
    );
    expect(ofPreparation.proposals.map((each) => [each.text, each.scope, each.speaker])).toEqual([
      ['Sin alergias conocidas', 'PREPARATION', 'PROFESSIONAL'],
      ['Hipertensión arterial · Madre', 'PREPARATION', 'PATIENT'],
    ]); // prettier-ignore

    const ofConsultation = await service.overview(ENCOUNTER.id, doctor);
    expect(ofConsultation.proposals.map((each) => each.scope)).toEqual(['PREPARATION', 'PREPARATION']); // prettier-ignore
  });

  it('AS-626 una lectura de la consulta no sustituye a la de la preparación, y lo propuesto igual se ve una vez', async () => {
    const onlyHistory = { noKnownAllergies: null, allergies: [], history: ANSWER.history }; // prettier-ignore
    const { service } = build({ llm: model(onlyHistory).client, preparation: PREPARATION }); // prettier-ignore
    await service.readPreparation(ENCOUNTER.id, nurse);
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    const { proposals } = await service.overview(ENCOUNTER.id, doctor);

    expect(proposals.map((each) => [each.text, each.scope])).toEqual([
      ['Hipertensión arterial · Madre', 'CONSULTATION'],
    ]);
  });

  it('AS-625 AS-626 lo que enfermería descarta en la preparación no oculta lo mismo oído en la consulta', async () => {
    const onlyHistory = { noKnownAllergies: null, allergies: [], history: ANSWER.history }; // prettier-ignore
    const { service, suggestions } = build({ llm: model(onlyHistory).client, transcript: LINES, preparation: PREPARATION }); // prettier-ignore
    await service.readPreparation(ENCOUNTER.id, nurse);
    const heard = suggestions.stored.find((each) => each.proposal.scope === 'PREPARATION')!.id; // prettier-ignore
    await service.discardPreparation({ encounterId: ENCOUNTER.id, suggestionId: heard }, nurse); // prettier-ignore
    // Control: en la preparación, sí desaparece.
    expect((await service.preparationOverview(ENCOUNTER.id, nurse)).proposals).toHaveLength(0); // prettier-ignore

    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore

    const { proposals } = await service.overview(ENCOUNTER.id, doctor);
    expect(proposals.map((each) => [each.text, each.scope])).toEqual([
      ['Hipertensión arterial · Madre', 'CONSULTATION'],
    ]);
  });

  it('AS-625 quien prepara enlaza lo que registró sin ser el profesional, y una propuesta de la consulta no se alcanza por estas rutas', async () => {
    const { service, suggestions } = build({
      transcript: LINES,
      preparation: PREPARATION,
      records: { r1: record({ authorId: NURSE }) },
    });
    await service.readFrom({ unheard: [], encounter: ENCOUNTER, lines: LINES, requestedBy: DOCTOR, lexicon: null }); // prettier-ignore
    await service.readPreparation(ENCOUNTER.id, nurse);
    const consultationId = suggestions.stored.find((each) => each.proposal.scope === undefined)!.id; // prettier-ignore
    const preparationNone = suggestions.stored.find((each) => each.proposal.scope === 'PREPARATION' && each.kind === 'chart-no-allergy')!.id; // prettier-ignore

    await expect(
      service.acceptPreparation({ encounterId: ENCOUNTER.id, suggestionId: consultationId, recordId: 'r1' }, nurse), // prettier-ignore
    ).rejects.toBeInstanceOf(SuggestionNotFoundError);
    await expect(
      service.discardPreparation({ encounterId: ENCOUNTER.id, suggestionId: consultationId }, nurse), // prettier-ignore
    ).rejects.toBeInstanceOf(SuggestionNotFoundError);

    // Control: la de la preparación, sí, aunque no sea la profesional (AS-039 no aplica).
    await service.acceptPreparation({ encounterId: ENCOUNTER.id, suggestionId: preparationNone, recordId: 'r1' }, nurse); // prettier-ignore
    expect(suggestions.raw.accept).toHaveBeenCalledWith(
      { suggestionId: preparationNone, recordId: 'r1' },
      { userId: NURSE, sites: ['site-1'] },
    );
  });
});

describe('ChartProposalService — lo de la preparación, donde receta el médico (AS-629, AS-630)', () => {
  const NURSE = 'user-nurse';
  const nurse = { userId: NURSE, writeSites: ['site-1'] };
  // Another prescriber: not the attention's professional, no assistant.
  const PRESCRIBER = 'user-other-doctor';
  const prescriber = { userId: PRESCRIBER, writeSites: ['site-1'] };
  const PREPARATION: TranscriptLine[] = [
    { startMs: 0, endMs: 4_000, text: '¿Es alérgica a algún medicamento?', speaker: 'PROFESSIONAL' }, // prettier-ignore
    { startMs: 4_500, endMs: 7_000, text: 'No, que yo sepa, a ninguno.', speaker: 'PATIENT' }, // prettier-ignore
    { startMs: 11_500, endMs: 14_000, text: 'Yo no. Mi mamá es hipertensa.', speaker: 'PATIENT' }, // prettier-ignore
  ];

  it('AS-629 sólo las de alergia de la preparación, con quién lo dijo, sin ser el profesional; ninguna de antecedentes', async () => {
    const { service, audits } = build({
      transcript: [],
      preparation: PREPARATION,
    });
    await service.readPreparation(ENCOUNTER.id, nurse);

    const { proposals } = await service.preparationAllergies(ENCOUNTER.id, prescriber); // prettier-ignore

    expect(proposals.map((each) => [each.text, each.scope, each.speaker])).toEqual([
      ['Sin alergias conocidas', 'PREPARATION', 'PROFESSIONAL'],
    ]); // prettier-ignore
    expect(audits.at(-1)).toMatchObject({ userId: PRESCRIBER, action: 'READ' }); // prettier-ignore
  });

  it('AS-630 acepta y descarta una de alergia; una de antecedentes por estas rutas es SUGGESTION_NOT_FOUND', async () => {
    const { service, suggestions } = build({
      transcript: [],
      preparation: PREPARATION,
      records: { r1: record({ authorId: PRESCRIBER }) },
    });
    await service.readPreparation(ENCOUNTER.id, nurse);
    const none = suggestions.stored.find((each) => each.kind === 'chart-no-allergy')!.id; // prettier-ignore
    const history = suggestions.stored.find((each) => each.kind === 'chart-history')!.id; // prettier-ignore

    await expect(
      service.acceptPreparationAllergy({ encounterId: ENCOUNTER.id, suggestionId: history, recordId: 'r1' }, prescriber), // prettier-ignore
    ).rejects.toBeInstanceOf(SuggestionNotFoundError);
    await expect(
      service.discardPreparationAllergy({ encounterId: ENCOUNTER.id, suggestionId: history }, prescriber), // prettier-ignore
    ).rejects.toBeInstanceOf(SuggestionNotFoundError);

    // Control: la de alergia, sí.
    await service.acceptPreparationAllergy({ encounterId: ENCOUNTER.id, suggestionId: none, recordId: 'r1' }, prescriber); // prettier-ignore
    expect(suggestions.raw.accept).toHaveBeenCalledWith(
      { suggestionId: none, recordId: 'r1' },
      { userId: PRESCRIBER, sites: ['site-1'] },
    );
  });

  it('AS-630 descartar la de alergia la quita de lo que se ve', async () => {
    const { service, suggestions } = build({
      transcript: [],
      preparation: PREPARATION,
    });
    await service.readPreparation(ENCOUNTER.id, nurse);
    const none = suggestions.stored.find((each) => each.kind === 'chart-no-allergy')!.id; // prettier-ignore

    const after = await service.discardPreparationAllergy({ encounterId: ENCOUNTER.id, suggestionId: none }, prescriber); // prettier-ignore

    expect(after.proposals).toHaveLength(0);
  });

  it('AS-630 con la atención cerrada no acepta ni descarta', async () => {
    const { service } = build({ preparation: PREPARATION, encounter: { status: 'COMPLETED' } }); // prettier-ignore

    await expect(
      service.discardPreparationAllergy({ encounterId: ENCOUNTER.id, suggestionId: 'x' }, prescriber), // prettier-ignore
    ).rejects.toBeInstanceOf(AssistantEncounterClosedError);
  });
});

describe('ChartProposalService — not while the preparation settles (AS-648)', () => {
  it("AS-648 the preparation's allergies read by hand with its listening open answer 409 and call no model", async () => {
    const { client, sent } = model();
    const nurse = { userId: 'user-nurse', writeSites: ['site-1'] };
    const preparation = [{ startMs: 0, endMs: 3_000, text: 'No, que yo sepa, a ninguno.' }]; // prettier-ignore
    const { service } = build({ llm: client, transcript: [], preparation, settling: true }); // prettier-ignore

    await expect(service.readPreparation(ENCOUNTER.id, nurse)).rejects.toBeInstanceOf(AssistantTranscriptNotSettledError); // prettier-ignore
    expect(sent).toHaveLength(0);
  });
});

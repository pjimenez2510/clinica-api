import { randomUUID } from 'node:crypto';

import type { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import {
  AI_RUN_STORE,
  type AiRunStore,
} from '../../src/modules/ai-gateway/application/ai-run.store';
import {
  LLM_CLIENT,
  type LlmClient,
} from '../../src/shared/language-model/llm-client.port';
import { NoteDraftService } from '../../src/modules/assistant/application/note-draft.service';
import { SuggestionService } from '../../src/modules/assistant/application/suggestion.service';
import {
  NOTE_DRAFT_STORE,
  type NoteDraftStore,
} from '../../src/modules/assistant/application/note-draft.store';
import {
  MissingPseudonymizer,
  PSEUDONYMIZER,
  type Pseudonymizer,
} from '../../src/shared/language-model/pseudonymizer.port';
import { ASSISTANT_ENABLED } from '../../src/shared/config/assistant-enabled';
import { buildLlmClient } from '../../src/modules/ai-gateway/ai-gateway.module';
import { DemoLlmProvider } from '../../src/modules/assistant/infrastructure/demo/demo-llm.provider';
import { VITALS_DEMO_ANSWERS } from '../../src/modules/vitals-capture/infrastructure/demo/vitals-demo-answers';
import { DemoPseudonymizer } from '../../src/shared/language-model/demo.pseudonymizer';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import type { Env } from '../../src/shared/config/env.schema';
import { LiveEventBus } from '../../src/shared/events/live-event-bus';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import {
  NOTE_DRAFT_WRITER,
  type NoteDraftWriter,
} from '../../src/shared/clinical/note-draft-writer.port';

import { useDatabase } from './setup/database';
import {
  createDiagnosis,
  createEncounter,
  createPatient,
  createSite,
  enableAssistant,
  authorizeRecording,
} from './setup/fixtures';
import { expectPublicTariffCacheable } from './setup/no-store';
import { closeApp, listenForTests } from './setup/http-server';
import { withReadRevision } from './setup/read-revision';
import { sayLines } from '../support/transcript-words';
import { ASSISTANT_DEMO } from '../../src/shared/config/assistant-demo';

/**
 * AS-086 to AS-097 by HTTP against PostgreSQL, with real sessions and the
 * seed's roles: who may ask, what `note_draft` and `ai_suggestion` keep, that
 * accepting links the section to the note saved with `If-Match` and never
 * signs it, the failure with its code and «Volver a pedir», and the trail.
 * The chain is the demonstration script (AS-029, AS-099): no network.
 */
const PASSWORD = 'el caballo come alfalfa';
const SAID = [
  { startMs: 0, endMs: 12_048, speaker: 'PROFESSIONAL', text: 'Buenos días, cuénteme qué le pasa. Desde hace tres días me duele la garganta y tengo fiebre.' }, // prettier-ignore
  { startMs: 12_049, endMs: 16_254, speaker: 'PATIENT', text: 'solo para acetamol de 500 miligramos cada 8 horas.' }, // prettier-ignore
  { startMs: 16_254, endMs: 24_018, speaker: 'PROFESSIONAL', text: 'Vamos a revisarle la garganta y tomarle la temperatura. Le indico control en 15 días.' }, // prettier-ignore
];

const demoConfig = {
  get: (key: keyof Env) =>
    ({
      ASSISTANT_FAKE_PROVIDER: true,
      ASSISTANT_ALLOW_REMOTE: false,
      ASSISTANT_PROVIDER_TIMEOUT_MS: 60_000,
      ASSISTANT_EXCHANGE_LOG: false,
    })[key as string],
} as unknown as ConfigService<Env, true>;

const pseudonymizer: Pseudonymizer & { current: Pseudonymizer } = {
  current: new DemoPseudonymizer(),
  pseudonymize: (input, signal) => pseudonymizer.current.pseudonymize(input, signal), // prettier-ignore
};

/** I5. What reached the provider, after the pseudonymizer: the chain is the demonstration. */
const sent: { purpose: string; prompt: string }[] = [];
/** P2-3. What the model answers the draft instead of the script, when set: its attempt is still recorded. */
let draftAnswer: unknown = null;
/** AS-573. Run once the model answered the draft, before the chart is read. */
let afterDraft: (() => Promise<void>) | null = null;
function spying(client: LlmClient): LlmClient {
  return {
    generate: async (request) => {
      sent.push({ purpose: request.purpose, prompt: String(request.prompt) });
      const answer = await client.generate(request);
      if (request.purpose === 'note-draft' && afterDraft) await afterDraft();
      return request.purpose === 'note-draft' && draftAnswer !== null
        ? { ...answer, value: draftAnswer as typeof answer.value }
        : answer;
    },
  };
}

interface Overview {
  draft: { id: string; status: string; upToMs: number; failureCode: string | null } | null; // prettier-ignore
  coveredUpToMs: number;
  transcriptUpToMs: number;
  unheard: { startMs: number; endMs: number }[];
  sections: {
    id: string;
    section: string;
    text: string;
    status: string;
    demo: boolean;
    phrases: { text: string; fromMs: number | null; unsaid: boolean }[];
  }[];
  demo: boolean;
}

describe('el borrador de la nota por HTTP (AS-086 a AS-097)', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;
  let drafts: NoteDraftService;
  let bus: LiveEventBus;

  let siteId: string;
  let doctor: { token: string; userId: string; practitionerId: string };
  let secondDoctor: { token: string };
  let nurseToken: string;
  let patientId: string;
  let encounterId: string;
  let noteId: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();
    pseudonymizer.current = new DemoPseudonymizer();
    afterDraft = null;

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({ totalHits: 1, timeToExpire: 1, isBlocked: false, timeToBlockExpire: 0 }), // prettier-ignore
        })
        .overrideProvider(ASSISTANT_ENABLED)
        .useValue(true)
        .overrideProvider(ASSISTANT_DEMO)
        .useValue(true)
        .overrideProvider(PSEUDONYMIZER)
        .useValue(pseudonymizer)
        .overrideProvider(LLM_CLIENT)
        .useFactory({
          factory: (store: AiRunStore) => spying(buildLlmClient(demoConfig, store, () => new DemoLlmProvider(VITALS_DEMO_ANSWERS))), // prettier-ignore
          inject: [AI_RUN_STORE],
        })
        .compile();
      app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false }); // prettier-ignore
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
      drafts = app.get(NoteDraftService);
      bus = app.get(LiveEventBus);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    await enableAssistant(prisma, siteId);
    patientId = (await createPatient(prisma)).id;
    doctor = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    // AS-169. The draft and the questions read the conversation: authorized.
    await authorizeRecording(prisma, patientId, doctor.userId);
    secondDoctor = await signIn('MEDICO', 'medico2@clinica.ec', '0602910945');
    nurseToken = (await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283')).token; // prettier-ignore
    ({ encounterId, noteId } = await attentionHeard(doctor.practitionerId));
    // AS-092. The CNMB the lexicon corrects towards.
    const cnmb = await prisma.catalogSystem.upsert({
      where: { code: 'CNMB' },
      create: { code: 'CNMB', name: 'CNMB' },
      update: {},
    });
    await prisma.catalogConcept.create({
      data: {
        systemId: cnmb.id,
        code: 'N02BE01',
        display: 'Paracetamol',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      }, // fecha-fija: vigente desde siempre
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await closeApp(app);
  });

  async function attentionHeard(
    practitionerId: string,
    atSite = siteId,
    withNote = true,
  ) {
    const encounter = await createEncounter(prisma, { siteId: atSite, practitionerId, patientId }); // prettier-ignore
    const id = randomUUID();
    if (withNote)
      await prisma.clinicalNote.create({
        data: {
          id,
          chainId: id,
          encounterId: encounter.id,
          formCode: '002',
          formVersion: '1',
          content: { motivoConsulta: 'Dolor de garganta.' },
          authorId: practitionerId,
        },
      });
    await sayLines(prisma, encounter.id, SAID);
    return { encounterId: encounter.id, noteId: id };
  }

  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Luis',
        lastName: 'Mora',
        cedula,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    const practitioner = await prisma.practitioner.create({ data: { userId: user.id } }); // prettier-ignore
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } }); // prettier-ignore
    await prisma.userRoleGrant.create({ data: { userId: user.id, roleId: role.id, siteId } }); // prettier-ignore
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return {
      token: (response.body as { accessToken: string }).accessToken,
      userId: user.id,
      practitionerId: practitioner.id,
    };
  }

  const url = (id: string, path = '') => `/api/v1/encounters/${id}/assistant/note-draft${path}`; // prettier-ignore
  const get = (id: string, token: string) =>
    request(app.getHttpServer()).get(url(id)).set('Authorization', `Bearer ${token}`); // prettier-ignore
  const post = (id: string, path: string, token: string, body: object = {}) =>
    request(app.getHttpServer()).post(url(id, path)).set('Authorization', `Bearer ${token}`).send(body); // prettier-ignore

  /** What the screen does on «Aceptar»: save the section with If-Match (EN-281). */
  async function saveSection(key: string, text: string) {
    const path = `/encounters/${encounterId}/notes/${noteId}`;
    const note = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    await withReadRevision(
      prisma,
      path,
      request(app.getHttpServer())
        .patch(`/api/v1${path}`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .send({ content: { ...(note.content as object), [key]: text } }),
    ).expect(200);
  }

  async function drafted(): Promise<Overview> {
    await post(encounterId, '', doctor.token).expect(202);
    await drafts.settled();
    return (await get(encounterId, doctor.token).expect(200)).body as Overview;
  }

  it('AS-086 AS-090 AS-099 asks with 202, writes apart and keeps one proposal per section with its attempt and its stretches', async () => {
    const asked = await post(encounterId, '', doctor.token).expect(202);
    expect((asked.body as Overview).draft).toMatchObject({ upToMs: 24_018 });
    await drafts.settled();

    const overview = (await get(encounterId, doctor.token).expect(200)).body as Overview; // prettier-ignore

    expect(overview.draft).toMatchObject({ status: 'DONE', upToMs: 24_018, failureCode: null }); // prettier-ignore
    expect(overview.coveredUpToMs).toBe(24_018);
    // AS-662 (control): everything was heard, nothing is missing.
    expect(overview.unheard).toEqual([]);
    expect(overview.demo).toBe(true);
    expect(overview.sections.every((each) => (each as { acceptedBefore?: unknown }).acceptedBefore === null)).toBe(true); // prettier-ignore
    expect(overview.sections.map((each) => each.section)).toEqual([
      'motivoConsulta',
      'enfermedadActual',
      'examenFisico',
      'planTratamiento',
    ]);
    const phrases = overview.sections.flatMap((each) => each.phrases);
    expect(phrases.filter((phrase) => phrase.unsaid)).toHaveLength(1);
    // AS-092: whisper wrote «para acetamol»; the model read «paracetamol».
    expect(phrases.find((phrase) => /paracetamol/i.test(phrase.text))).toMatchObject({ fromMs: 12_049, unsaid: false }); // prettier-ignore

    const row = await prisma.noteDraft.findFirstOrThrow({ where: { encounterId } }); // prettier-ignore
    const kept = await prisma.aiSuggestion.findMany({ where: { encounterId }, orderBy: { proposedAt: 'asc' } }); // prettier-ignore
    expect(row).toMatchObject({ status: 'DONE', requestedBy: doctor.userId });
    expect(kept).toHaveLength(4);
    expect(kept.every((each) => each.kind === 'note-section' && each.aiRunId === row.aiRunId)).toBe(true); // prettier-ignore
    expect((await prisma.aiRun.findUniqueOrThrow({ where: { id: row.aiRunId! } })).provider).toBe('fake'); // prettier-ignore
    expect(kept[1]!.sources).toEqual([
      { kind: 'transcript', fromMs: 0, toMs: 12_048 },
      { kind: 'transcript', fromMs: 12_049, toMs: 16_254 },
    ]);
  });

  it('AS-661 AS-662 a stretch the pass did not hear reaches the provider marked in its place, and the overview gives it', async () => {
    await prisma.listeningFinalPass.create({
      data: { encounterId, scope: 'CONSULTATION', phase: 'DONE', confirmedUntilMs: 30_000, resumeFromMs: 30_000, heardUntilMs: 30_000, missingReason: 'audio-missing', unheardMs: [24_500, 30_000], updatedAt: new Date() }, // prettier-ignore
    });
    sent.length = 0;
    const overview = await drafted();

    expect(sent.find((each) => each.purpose === 'note-draft')!.prompt).toContain('[no se oyó: 0:24 a 0:30]'); // prettier-ignore
    expect(overview.unheard).toEqual([{ startMs: 24_500, endMs: 30_000 }]);
  });

  it('AS-470 AS-472 P2-3 with the vitals saved: they reach the provider as context; a phrase that repeats them is «Nadie lo dijo», one that cites the chart is amber (AS-499), and what was said stays said', async () => {
    await prisma.encounterVitals.create({
      data: { encounterId, systolicBp: 118, diastolicBp: 76, heartRate: 72, temperatureC: 37.9, recordedById: doctor.userId }, // prettier-ignore
    });
    sent.length = 0;
    draftAnswer = {
      sections: [
        {
          section: 'examenFisico',
          segments: [
            { text: 'PA 118/76 mmHg.', source: 'L3' },
            { text: 'Faringe eritematosa.', source: 'L3' },
            { text: 'FC 72 lpm.', source: 'F1' },
          ],
        },
      ],
    };
    try {
      const overview = await drafted();

      expect(sent.find((each) => each.purpose === 'note-draft')!.prompt).toContain('Signos de la atención: presión arterial 118/76 mmHg'); // prettier-ignore
      const exam = overview.sections.find((each) => each.section === 'examenFisico')!; // prettier-ignore
      expect(exam.phrases).toEqual([
        {
          text: 'PA 118/76 mmHg.',
          fromMs: null,
          toMs: null,
          unsaid: true,
          heardIn: null,
          doubt: 'chart-only',
        },
        // Control positivo: the finding of the same line is said.
        { text: 'Faringe eritematosa.', fromMs: 16_254, toMs: 24_018, unsaid: false, heardIn: null, doubt: null }, // prettier-ignore
        // AS-499. Cited to the chart: proposed in amber, never in the text.
        { text: 'FC 72 lpm.', fromMs: null, toMs: null, unsaid: true, heardIn: null, doubt: 'chart-only' }, // prettier-ignore
      ]);
      expect(exam.text).toBe('Faringe eritematosa.');
      const kept = await prisma.aiSuggestion.findMany({
        where: { encounterId },
      });
      expect(kept.flatMap((each) => each.sources as { kind: string }[]).every((source) => source.kind === 'transcript')).toBe(true); // prettier-ignore
      // AS-095. One EXPORT for the conversation and the chart together.
      expect(await prisma.accessAudit.count({ where: { resourceId: encounterId, resourceType: 'assistant_note_draft_reading', action: 'EXPORT' } })).toBe(1); // prettier-ignore

      // AS-475. Control: the same answer for an attention without anything in
      // the chart does not meet the chart's barrier, by the same path; the
      // pressure its line does not say is nobody's (AS-561), the finding said.
      ({ encounterId, noteId } = await attentionHeard(doctor.practitionerId));
      const plain = await drafted();
      const phrases = plain.sections.find((each) => each.section === 'examenFisico')!.phrases; // prettier-ignore
      // AS-568: two figures unsaid, not one: «Nadie lo dijo» (D-328).
      expect(phrases[0]).toMatchObject({ text: 'PA 118/76 mmHg.', unsaid: true, doubt: 'not-said' }); // prettier-ignore
      expect(phrases[1]).toMatchObject({ text: 'Faringe eritematosa.', unsaid: false, doubt: null }); // prettier-ignore
    } finally {
      draftAnswer = null;
    }
  });

  it("AS-470 I5 the chart that reaches the provider: definitive diagnoses of this site, never another site's, a presumptive one nor a refuted allergy; the absorbed chart's; history oldest first", async () => {
    const otherSite = (await createSite(prisma, 'Sede Norte')).id;
    const system = await prisma.catalogSystem.upsert({ where: { code: 'CIE10' }, create: { code: 'CIE10', name: 'CIE-10', hierarchical: true }, update: {} }); // prettier-ignore
    for (const [code, display] of [['J03.9', 'Amigdalitis aguda, no especificada'], ['E03.9', 'Hipotiroidismo, no especificado'], ['K29.7', 'Gastritis, no especificada']]) {
      await prisma.catalogConcept.create({ data: { systemId: system.id, code: code!, display: display!, attributes: { level: 3, use: 'PRINCIPAL' }, validFrom: new Date('2019-01-01') } }); // fecha-fija: vigente desde siempre
    } // prettier-ignore
    const at = (site: string) => createEncounter(prisma, { siteId: site, practitionerId: doctor.practitionerId, patientId }); // prettier-ignore
    // Control positivo: a definitive diagnosis of this site.
    await createDiagnosis(prisma, (await at(siteId)).id, 'J03.9');
    const presumptive = await at(siteId);
    const gastritis = await prisma.catalogConcept.findFirstOrThrow({ where: { systemId: system.id, code: 'K29.7' } }); // prettier-ignore
    await prisma.encounterDiagnosis.create({ data: { encounterId: presumptive.id, conceptId: gastritis.id, cie10Code: 'K29.7', cie10Display: gastritis.display, certainty: 'PRESUMPTIVE', occurrence: 'FIRST_TIME', rank: 1 } }); // prettier-ignore
    await createDiagnosis(prisma, (await at(otherSite)).id, 'E03.9');
    const refuted = await prisma.patientAllergy.create({ data: { patientId, substanceText: 'Penicilina', recordedById: doctor.userId } }); // prettier-ignore
    await prisma.patientAllergy.update({ where: { id: refuted.id }, data: { refutedAt: new Date(), refutedById: doctor.userId, changedById: doctor.userId, changedAt: new Date() } }); // prettier-ignore
    await prisma.patientAllergy.create({ data: { patientId, substanceText: 'Látex', recordedById: doctor.userId } }); // prettier-ignore
    const absorbed = await createPatient(prisma);
    await prisma.patientAllergy.create({ data: { patientId: absorbed.id, substanceText: 'Sulfas', recordedById: doctor.userId } }); // prettier-ignore
    await prisma.patient.update({ where: { id: absorbed.id }, data: { mergedIntoId: patientId, mergedAt: new Date() } }); // prettier-ignore
    const now = Date.now();
    await prisma.patientHistory.create({ data: { patientId, kind: 'PERSONAL', description: 'Hipertensión arterial', recordedById: doctor.userId, recordedAt: new Date(now) } }); // prettier-ignore
    await prisma.patientHistory.create({ data: { patientId: absorbed.id, kind: 'PERSONAL', description: 'Asma', recordedById: doctor.userId, recordedAt: new Date(now - 86_400_000) } }); // prettier-ignore
    sent.length = 0;

    await drafted();

    const prompt = sent.find((each) => each.purpose === 'note-draft')!.prompt;
    expect(prompt).toContain('Diagnósticos anteriores: J03.9 Amigdalitis aguda, no especificada (en 1 atención)'); // prettier-ignore
    expect(prompt).not.toMatch(/E03\.9|K29\.7|Penicilina/);
    expect(prompt).toMatch(/Alergias: [^\n]*Látex/);
    expect(prompt).toMatch(/Alergias: [^\n]*Sulfas/);
    expect(prompt).toContain('Antecedentes: personal: Asma; personal: Hipertensión arterial'); // prettier-ignore
  });

  it('AS-086 AS-260 the same stretch is drafted once however many times it is asked for, and its chart read once', async () => {
    await drafted();
    await drafted();

    expect(await prisma.noteDraft.count({ where: { encounterId } })).toBe(1);
    expect(await prisma.aiRun.count({ where: { encounterId, purpose: 'note-draft' } })).toBe(1); // prettier-ignore
    expect(await prisma.aiRun.count({ where: { encounterId, purpose: 'chart-background' } })).toBe(1); // prettier-ignore
  });

  it('AS-086 only the professional of the attention asks and reads, where they write, with assistant:use', async () => {
    // Control: the professional gets in by the same routes.
    await get(encounterId, doctor.token).expect(200);
    await get(encounterId, nurseToken).expect(403);
    const other = await post(encounterId, '', secondDoctor.token).expect(403);
    expect((other.body as { code: string }).code).toBe('ASSISTANT_NOT_ENCOUNTER_OWNER'); // prettier-ignore
    const elsewhere = await createSite(prisma);
    await enableAssistant(prisma, elsewhere.id);
    const far = await attentionHeard(doctor.practitionerId, elsewhere.id);
    const missing = await get(far.encounterId, doctor.token).expect(404);
    expect((missing.body as { code: string }).code).toBe('ASSISTANT_ENCOUNTER_NOT_FOUND'); // prettier-ignore
    expect(await prisma.noteDraft.count()).toBe(0);
  });

  it('AS-086 without the note open, without transcript or with the attention closed, nothing is asked for', async () => {
    await prisma.transcriptWord.deleteMany({ where: { encounterId } });
    const empty = await post(encounterId, '', doctor.token).expect(422);
    expect((empty.body as { code: string }).code).toBe('ASSISTANT_TRANSCRIPT_EMPTY'); // prettier-ignore

    const second = await attentionHeard(doctor.practitionerId, siteId, false);
    const closedNote = await post(second.encounterId, '', doctor.token).expect(
      409,
    );
    expect((closedNote.body as { code: string }).code).toBe('ASSISTANT_NOTE_NOT_OPEN'); // prettier-ignore

    const third = await attentionHeard(doctor.practitionerId);
    await prisma.$executeRaw`UPDATE encounter SET status = 'DISCHARGED', ended_at = ${new Date()}, "dischargeCondition" = 'ALIVE' WHERE id = ${third.encounterId}::uuid`; // prettier-ignore
    const closed = await post(third.encounterId, '', doctor.token).expect(409);
    expect((closed.body as { code: string }).code).toBe('ASSISTANT_ENCOUNTER_CLOSED'); // prettier-ignore
    expect(await prisma.noteDraft.count()).toBe(0);
  });

  it('AS-648 while the listening is open, or its pass still runs, the draft answers 409 and nothing is asked', async () => {
    const now = new Date();
    await prisma.listeningSession.create({
      data: { encounterId, state: 'PAUSED', offsetMs: 4_000, device: 'computador', startedBy: doctor.userId, startedAt: now, updatedAt: now }, // prettier-ignore
    });

    const open = await post(encounterId, '', doctor.token).expect(409);

    expect((open.body as { code: string }).code).toBe('ASSISTANT_TRANSCRIPT_NOT_SETTLED'); // prettier-ignore
    expect(await prisma.noteDraft.count({ where: { encounterId } })).toBe(0);
    // Positive control: stopped, with nothing owed to its pass (this
    // attention's words were seeded without one), the same request is taken.
    await prisma.listeningSession.update({
      where: { encounterId_scope: { encounterId, scope: 'CONSULTATION' } },
      data: { state: 'STOPPED', offsetMs: 0, updatedAt: new Date() },
    });
    await post(encounterId, '', doctor.token).expect(202);
    await drafts.settled();
  });

  it('AS-094 accepting links the section to the note saved with If-Match, at distance 0, and the note stays a draft without signature', async () => {
    const { sections } = await drafted();
    const plan = sections.find((each) => each.section === 'planTratamiento')!;
    await saveSection('planTratamiento', plan.text);

    const after = await post(encounterId, `/sections/${plan.id}/accept`, doctor.token, { noteId }).expect(200); // prettier-ignore

    expect((after.body as Overview).sections.find((each) => each.id === plan.id)).toMatchObject({ status: 'ACCEPTED' }); // prettier-ignore
    const kept = await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: plan.id } }); // prettier-ignore
    expect(kept).toMatchObject({ status: 'ACCEPTED', clinicalNoteId: noteId, decidedBy: doctor.userId }); // prettier-ignore
    expect(Number(kept.distance)).toBe(0);
    const note = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    expect(note).toMatchObject({ status: 'DRAFT', signedAt: null, signedById: null }); // prettier-ignore
  });

  it('AS-094 what the physician added to the section makes it «con cambios», with its distance', async () => {
    const { sections } = await drafted();
    const reason = sections.find((each) => each.section === 'motivoConsulta')!;
    await saveSection('motivoConsulta', `Dolor de garganta. ${reason.text}`);

    await post(encounterId, `/sections/${reason.id}/accept`, doctor.token, { noteId }).expect(200); // prettier-ignore

    const kept = await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: reason.id } }); // prettier-ignore
    expect(kept.status).toBe('ACCEPTED_WITH_CHANGES');
    expect(Number(kept.distance)).toBeGreaterThan(0);
  });

  it('AS-094 a note that is not the attention’s draft is refused, and discarding takes the section off the screen', async () => {
    const { sections } = await drafted();
    const other = await attentionHeard(doctor.practitionerId);

    const refused = await post(encounterId, `/sections/${sections[0]!.id}/accept`, doctor.token, { noteId: other.noteId }).expect(409); // prettier-ignore
    expect((refused.body as { code: string }).code).toBe('ASSISTANT_NOTE_NOT_OPEN'); // prettier-ignore

    const after = await post(encounterId, `/sections/${sections[0]!.id}/discard`, doctor.token).expect(200); // prettier-ignore
    expect((after.body as Overview).sections.map((each) => each.id)).not.toContain(sections[0]!.id); // prettier-ignore
    expect((await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: sections[0]!.id } })).status).toBe('DISCARDED'); // prettier-ignore
  });

  /** AS-549. «Aceptar las N»: one POST with the note's revision read, expecting `status`. */
  async function acceptAll(
    content: object,
    suggestionIds: string[],
    status: number,
    ifMatch?: string,
  ) {
    const note = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    return request(app.getHttpServer())
      .post(url(encounterId, '/sections/accept'))
      .set('Authorization', `Bearer ${doctor.token}`)
      .set('If-Match', ifMatch ?? `"${note.revision}"`)
      .send({ noteId, content, suggestionIds })
      .expect(status);
  }

  it('AS-549 one request writes the note at the next revision and accepts every section in it, with one UPDATE in the trail', async () => {
    const { sections } = await drafted();
    const before = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    const content = { ...(before.content as object), ...Object.fromEntries(sections.map((each) => [each.section, each.text])) }; // prettier-ignore
    const audits = await prisma.accessAudit.count({ where: { resourceId: noteId, action: 'UPDATE' } }); // prettier-ignore

    const response = await acceptAll(content, sections.map((each) => each.id), 200); // prettier-ignore

    const body = response.body as { revision: number; draft: Overview };
    expect(body.revision).toBe(before.revision + 1);
    expect(body.draft.sections.every((each) => each.status === 'ACCEPTED')).toBe(true); // prettier-ignore
    const kept = await prisma.aiSuggestion.findMany({ where: { id: { in: sections.map((each) => each.id) } } }); // prettier-ignore
    expect(kept.every((each) => each.status === 'ACCEPTED' && each.clinicalNoteId === noteId)).toBe(true); // prettier-ignore
    const note = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    expect(note).toMatchObject({ status: 'DRAFT', revision: before.revision + 1, signedAt: null }); // prettier-ignore
    expect(await prisma.accessAudit.count({ where: { resourceId: noteId, action: 'UPDATE' } })).toBe(audits + 1); // prettier-ignore
  });

  it('AS-549 a section discarded in another tab: neither the note nor any other section changes (control: without it, all pass)', async () => {
    const { sections } = await drafted();
    const before = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    const content = { ...(before.content as object), ...Object.fromEntries(sections.map((each) => [each.section, each.text])) }; // prettier-ignore
    await post(encounterId, `/sections/${sections.at(-1)!.id}/discard`, doctor.token).expect(200); // prettier-ignore

    await acceptAll(content, sections.map((each) => each.id), 404); // prettier-ignore

    const note = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    expect(note.revision).toBe(before.revision);
    expect(note.content).toEqual(before.content);
    const rest = await prisma.aiSuggestion.findMany({ where: { id: { in: sections.slice(0, -1).map((each) => each.id) } } }); // prettier-ignore
    expect(rest.every((each) => each.status === 'PROPOSED' && each.clinicalNoteId === null)).toBe(true); // prettier-ignore

    // Control: the same request without the discarded one goes through.
    await acceptAll(content, sections.slice(0, -1).map((each) => each.id), 200); // prettier-ignore
  });

  it('AS-549 a decision that fails inside the transaction undoes the note already written (control: the same write without failing commits)', async () => {
    const { sections } = await drafted();
    const writer = app.get<NoteDraftWriter>(NOTE_DRAFT_WRITER, {
      strict: false,
    });
    const before = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    const write = { encounterId, noteId, content: { ...(before.content as object), motivoConsulta: sections[0]!.text }, revision: before.revision, userId: doctor.userId, sites: 'all' as const }; // prettier-ignore

    await expect(
      writer.writeDraft(write, async (scope) => {
        // Inside the note's transaction, after its UPDATE: it sees the new text.
        const [seen] = await (scope as unknown as PrismaClient).$queryRaw<{ revision: number }[]>`SELECT revision FROM clinical_note WHERE id = ${noteId}::uuid`; // prettier-ignore
        expect(seen!.revision).toBe(before.revision + 1);
        throw new Error('after the write');
      }),
    ).rejects.toThrow('after the write');
    const untouched = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    expect(untouched.revision).toBe(before.revision);
    expect(untouched.content).toEqual(before.content);
    expect((await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: sections[0]!.id } })).status).toBe('PROPOSED'); // prettier-ignore

    // Control: the same write, nothing thrown, commits.
    await expect(writer.writeDraft(write, () => Promise.resolve())).resolves.toEqual({ revision: before.revision + 1 }); // prettier-ignore
  });

  it('AS-549 a section named twice is refused with 422 and nothing is written', async () => {
    const { sections } = await drafted();
    const before = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore

    await acceptAll({ motivoConsulta: sections[0]!.text }, [sections[0]!.id, sections[0]!.id], 422); // prettier-ignore
    expect((await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } })).revision).toBe(before.revision); // prettier-ignore
  });

  it('AS-549 EN-281 a revision that is not the one read: 412, the note and the sections as they were', async () => {
    const { sections } = await drafted();
    const read = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    // Another tab saves the note after this one read it: the read revision
    // is a well-formed tag (not 428) that is no longer the current one.
    await saveSection('planTratamiento', 'Guardado en otra pestaña');
    const before = await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } }); // prettier-ignore
    expect(before.revision).toBe(read.revision + 1);

    const refused = await acceptAll({ motivoConsulta: sections[0]!.text }, [sections[0]!.id], 412, `"${read.revision}"`); // prettier-ignore

    expect((refused.body as { code: string }).code).toBe('RECORD_CHANGED');
    expect((await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } })).revision).toBe(before.revision); // prettier-ignore
    expect((await prisma.clinicalNote.findUniqueOrThrow({ where: { id: noteId } })).content).toEqual(before.content); // prettier-ignore
    expect((await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: sections[0]!.id } })).status).toBe('PROPOSED'); // prettier-ignore
    expect((await prisma.aiSuggestion.findUniqueOrThrow({ where: { id: sections[0]!.id } })).clinicalNoteId).toBeNull(); // prettier-ignore
  });

  it('AS-096 AU-061 no cache on the way keeps the draft: every route of it answers no-store', async () => {
    const asked = await post(encounterId, '', doctor.token).expect(202);
    const cancelled = await post(encounterId, '/cancel', doctor.token).expect(200); // prettier-ignore
    const { sections } = await drafted();
    const plan = sections.find((each) => each.section === 'planTratamiento')!;
    await saveSection('planTratamiento', plan.text);
    const accepted = await post(encounterId, `/sections/${plan.id}/accept`, doctor.token, { noteId }).expect(200); // prettier-ignore
    const discarded = await post(encounterId, `/sections/${sections[0]!.id}/discard`, doctor.token).expect(200); // prettier-ignore
    const read = await get(encounterId, doctor.token).expect(200);

    for (const response of [asked, cancelled, accepted, discarded, read]) {
      expect(response.headers['cache-control']).toBe('no-store');
    }
    // Positive control: the header comes from the policy (AU-061), and the
    // one route exempt from it carries none.
    await expectPublicTariffCacheable(app.getHttpServer());
  });

  it('AS-147 AS-093 asked again right after cancelling: the cancelled attempt, finishing late, never fails the new one (control: alone, the new one writes it)', async () => {
    const store = app.get<NoteDraftStore>(NOTE_DRAFT_STORE);
    const fail = store.fail.bind(store);
    let releaseOld!: () => void;
    const oldHeld = new Promise<void>((resolve) => (releaseOld = resolve));
    let oldFailed!: () => void;
    const oldDone = new Promise<void>((resolve) => (oldFailed = resolve));
    // The first `fail` is the cancelled attempt's: the new one is held until it.
    vi.spyOn(store, 'fail').mockImplementation(async (...args) => {
      await fail(...args);
      oldFailed();
    });
    let firstAnswered!: () => void;
    const answered = new Promise<void>((resolve) => (firstAnswered = resolve));
    let calls = 0;
    // The first attempt is held once the model answered; the second one, once
    // the model answered it too, lets the first finish and waits for it.
    afterDraft = async () => {
      calls += 1;
      if (calls === 1) {
        firstAnswered();
        return oldHeld;
      }
      releaseOld();
      await oldDone;
    };

    await post(encounterId, '', doctor.token).expect(202);
    await answered;
    await post(encounterId, '/cancel', doctor.token).expect(200);
    const again = await drafted();

    expect(calls).toBe(2);
    expect(again.draft).toMatchObject({ status: 'DONE', failureCode: null });
    expect(again.sections.map((each) => each.section)).toEqual([
      'motivoConsulta',
      'enfermedadActual',
      'examenFisico',
      'planTratamiento',
    ]);
    const row = await prisma.noteDraft.findUniqueOrThrow({ where: { id: again.draft!.id } }); // prettier-ignore
    expect(row).toMatchObject({ status: 'DONE', attempts: 2 });

    // Control: nothing late, a cancelled draft asked again writes it.
    vi.restoreAllMocks();
    afterDraft = null;
    ({ encounterId, noteId } = await attentionHeard(doctor.practitionerId));
    await post(encounterId, '', doctor.token).expect(202);
    await post(encounterId, '/cancel', doctor.token).expect(200);
    await drafts.settled();
    expect((await drafted()).draft).toMatchObject({ status: 'DONE' });
  });

  it('AS-685 AS-147 AS-090 cancelled once its sections were written and asked again: nothing of the cancelled attempt is kept, and only the attempt that finished it shows its sections and reads the chart (control: alone, its sections are shown)', async () => {
    const suggestions = app.get(SuggestionService);
    const propose = suggestions.propose.bind(suggestions);
    let releaseOld!: () => void;
    const oldHeld = new Promise<void>((resolve) => (releaseOld = resolve));
    let oldProposed!: () => void;
    const proposed = new Promise<void>((resolve) => (oldProposed = resolve));
    let calls = 0;
    // The first attempt is held right after writing its sections, inside its
    // transaction, before it finishes.
    vi.spyOn(suggestions, 'propose').mockImplementation(async (...args) => {
      const kept = await propose(...args);
      if (args[0][0]?.kind === 'note-section' && (calls += 1) === 1) {
        oldProposed();
        await oldHeld;
      }
      return kept;
    });

    await post(encounterId, '', doctor.token).expect(202);
    await proposed;
    await post(encounterId, '/cancel', doctor.token).expect(200);
    releaseOld();
    await drafts.settled();
    // The second attempt writes the reason only.
    draftAnswer = { sections: [{ section: 'motivoConsulta', segments: [{ text: 'Dolor de garganta y fiebre.', source: 'L1' }] }] }; // prettier-ignore
    try {
      const again = await drafted();

      expect(again.draft).toMatchObject({ status: 'DONE', failureCode: null });
      expect(again.sections.map((each) => [each.section, each.text])).toEqual([['motivoConsulta', 'Dolor de garganta y fiebre.']]); // prettier-ignore
      // AS-685. The cancelled attempt's four sections are not kept, not even hidden.
      const kept = await prisma.aiSuggestion.findMany({ where: { encounterId, kind: 'note-section' } }); // prettier-ignore
      expect(kept.filter((each) => (each.proposal as { draftId: string }).draftId === again.draft!.id)).toHaveLength(1); // prettier-ignore
      // AS-260. Only the attempt that finished it read the chart.
      expect(await prisma.aiRun.count({ where: { encounterId, purpose: 'chart-background' } })).toBe(1); // prettier-ignore
    } finally {
      draftAnswer = null;
    }
    // Control: alone, the first attempt's four sections are shown.
    vi.restoreAllMocks();
    ({ encounterId, noteId } = await attentionHeard(doctor.practitionerId));
    expect((await drafted()).sections).toHaveLength(4);
  });

  /** AS-573. The patient revokes it: written in the base, as `privacy` does. */
  async function revokeRecording() {
    const standing = await prisma.patientAuthorization.findMany({
      where: { patientId, purpose: 'ASSISTANT_RECORDING', revocation: null },
    });
    for (const each of standing) {
      await prisma.patientAuthorizationRevocation.create({
        data: { authorizationId: each.id, revokedAt: new Date(), revokedBy: doctor.userId }, // prettier-ignore
      });
    }
  }

  it('AS-685 AS-169 revoked in the base once the sections are written, before the end: no section of the attempt is kept (control: the same request without revoking keeps them)', async () => {
    const suggestions = app.get(SuggestionService);
    const propose = suggestions.propose.bind(suggestions);
    let revokeAfter = true;
    // Inside the draft's transaction: the sections are written, then the
    // patient revokes from another connection before the end.
    vi.spyOn(suggestions, 'propose').mockImplementation(async (...args) => {
      const kept = await propose(...args);
      if (revokeAfter && args[0][0]?.kind === 'note-section')
        await revokeRecording();
      return kept;
    });

    const failed = await drafted();

    expect(failed.draft).toMatchObject({ status: 'FAILED', failureCode: 'ASSISTANT_DRAFT_CANCELLED' }); // prettier-ignore
    expect(failed.sections).toEqual([]);
    expect(await prisma.aiSuggestion.count({ where: { encounterId, kind: 'note-section' } })).toBe(0); // prettier-ignore

    // Control: authorized again and nothing revoking, the same path keeps them.
    revokeAfter = false;
    vi.restoreAllMocks();
    await authorizeRecording(prisma, patientId, doctor.userId);
    ({ encounterId, noteId } = await attentionHeard(doctor.practitionerId));
    const written = await drafted();
    expect(written.draft).toMatchObject({ status: 'DONE' });
    expect(await prisma.aiSuggestion.count({ where: { encounterId, kind: 'note-section' } })).toBeGreaterThan(0); // prettier-ignore
  });

  it('AS-573 AS-169 revoked in the base while the draft was prepared: the model never receives it and the draft fails with the authorization (control: authorized again, the same request writes it)', async () => {
    const demo = new DemoPseudonymizer();
    pseudonymizer.current = {
      pseudonymize: async (input) => {
        await revokeRecording();
        return demo.pseudonymize(input);
      },
    };
    sent.length = 0;

    const failed = await drafted();

    expect(failed.draft).toMatchObject({ status: 'FAILED', failureCode: 'ASSISTANT_RECORDING_NOT_AUTHORIZED' }); // prettier-ignore
    expect(failed.sections).toEqual([]);
    expect(sent).toEqual([]);
    expect(await prisma.aiRun.count({ where: { encounterId } })).toBe(0);

    // Control: the authorization recorded again and nothing revoking, the
    // same path reaches the model and writes the draft.
    pseudonymizer.current = demo;
    await authorizeRecording(prisma, patientId, doctor.userId);
    const again = await drafted();

    expect(again.draft).toMatchObject({ status: 'DONE', failureCode: null });
    expect(sent.map((each) => each.purpose)).toContain('note-draft');
  });

  it('AS-169 AS-573 revoked in the base while the model wrote the draft: it is cancelled, nothing of it is kept and the chart is not read (control: without revoking, both are)', async () => {
    // Control: another attention of the same patient, nothing revoked —
    // the draft and then its chart reach the model.
    const control = await attentionHeard(doctor.practitionerId);
    await post(control.encounterId, '', doctor.token).expect(202);
    await drafts.settled();
    expect(await prisma.noteDraft.findFirstOrThrow({ where: { encounterId: control.encounterId } })).toMatchObject({ status: 'DONE' }); // prettier-ignore
    expect(await prisma.aiRun.count({ where: { encounterId: control.encounterId, purpose: 'chart-background' } })).toBe(1); // prettier-ignore

    afterDraft = revokeRecording;
    sent.length = 0;
    const cancelled = await drafted();

    expect(cancelled.draft).toMatchObject({ status: 'FAILED', failureCode: 'ASSISTANT_DRAFT_CANCELLED' }); // prettier-ignore
    expect(cancelled.sections).toEqual([]);
    expect(await prisma.aiSuggestion.count({ where: { encounterId } })).toBe(0);
    expect(sent.map((each) => each.purpose)).not.toContain('chart-background');
  });

  it('AS-573 AS-260 revoked in the base while the chart reading was prepared, after the draft: the chart never reaches the model (control: the draft written before it does)', async () => {
    const demo = new DemoPseudonymizer();
    let revoked = false;
    // The chart is cleared once the draft has been answered: revoked there.
    pseudonymizer.current = {
      pseudonymize: async (input) => {
        if (!revoked && sent.some((each) => each.purpose === 'note-draft')) {
          revoked = true;
          await revokeRecording();
        }
        return demo.pseudonymize(input);
      },
    };
    sent.length = 0;

    const written = await drafted();

    expect(revoked).toBe(true);
    expect(written.draft).toMatchObject({ status: 'DONE' });
    expect(sent.map((each) => each.purpose)).toContain('note-draft');
    expect(sent.map((each) => each.purpose)).not.toContain('chart-background');
    expect(await prisma.aiRun.count({ where: { encounterId, purpose: 'chart-background' } })).toBe(0); // prettier-ignore
  });

  it('AS-093 without pseudonymizer the draft fails with its code and keeps nothing; «Volver a pedir» writes it', async () => {
    pseudonymizer.current = new MissingPseudonymizer();
    const failed = await drafted();

    expect(failed.draft).toMatchObject({ status: 'FAILED', failureCode: 'ASSISTANT_NOT_CONFIGURED' }); // prettier-ignore
    expect(failed.sections).toEqual([]);
    expect(await prisma.aiSuggestion.count({ where: { encounterId } })).toBe(0);

    pseudonymizer.current = new DemoPseudonymizer();
    const again = await drafted();

    expect(again.draft).toMatchObject({ status: 'DONE', failureCode: null });
    expect(await prisma.noteDraft.count({ where: { encounterId } })).toBe(1);
  });

  it('AS-097 tells whoever asked, at the attention’s site, without content', async () => {
    const published = vi.spyOn(bus, 'publish');
    await drafted();

    expect(published).toHaveBeenCalledWith({
      kind: 'assistant-draft',
      siteId,
      userIds: [doctor.userId],
    });
    published.mockRestore();
  });

  it('AS-622 the chart reading after the draft leaves its own EXPORT row, besides the draft’s', async () => {
    await drafted();

    const exports = await prisma.accessAudit.findMany({ where: { resourceId: encounterId, action: 'EXPORT' }, select: { resourceType: true, userId: true } }); // prettier-ignore
    expect(exports.map((each) => each.resourceType).sort()).toEqual(['assistant_chart_reading', 'assistant_note_draft_reading']); // prettier-ignore
    expect(new Set(exports.map((each) => each.userId))).toEqual(new Set([doctor.userId])); // prettier-ignore
  });

  it('AS-095 sending the transcript leaves its EXPORT and reading the draft its READ, and note_draft holds no text', async () => {
    await drafted();

    const trail = await prisma.accessAudit.findMany({ where: { resourceId: encounterId } }); // prettier-ignore
    expect(trail.map((each) => [each.resourceType, each.action])).toEqual(
      expect.arrayContaining([
        ['assistant_note_draft_reading', 'EXPORT'],
        ['assistant_note_draft', 'READ'],
      ]),
    );
    const row = await prisma.noteDraft.findFirstOrThrow({ where: { encounterId } }); // prettier-ignore
    expect(JSON.stringify(row)).not.toMatch(/garganta|acetamol|fiebre/);
  });
});

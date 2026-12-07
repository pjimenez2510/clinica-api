import { Logger, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AiExchangePurge } from '../../shared/language-model/exchange-purge.port';
import type { TranscriptPurge } from '../../shared/listening/listening.port';
import type { SettledProposals } from './application/settled-proposals';
import type { SigningReviewService } from './application/signing-review.service';
import { ASSISTANT_INSTANCE_LOCK } from '../../shared/contracts/assistant-instance-lock.port';

import { ASSISTANT_AT_SIGNING } from '../../shared/clinical/assistant-at-signing.port';
import {
  CLINICAL_HISTORY_CLOCK,
  CLINICAL_HISTORY_READER,
} from '../../shared/clinical/clinical-history.port';
import {
  PATIENT_INSTRUCTIONS_CLOCK,
  PATIENT_SHEET_SOURCE,
} from '../../shared/clinical/patient-sheet.port';

import { AssistantModule } from './assistant.module';
import { AssistantDemoScriptModule } from './assistant-demo-script.module';
import { DemoLlmProvider } from './infrastructure/demo/demo-llm.provider';
import {
  DEMO_LLM_ANSWERS,
  DEMO_LLM_SCRIPT,
  type DemoLlmScript,
} from '../../shared/language-model/demo-script.port';
import {
  instruction,
  type PseudonymizedText,
} from '../../shared/language-model/llm-client.port';

const DAY_MS = 86_400_000;

function storeWith(purge: AiExchangePurge['purgeExchanges']) {
  const purgeExchanges = vi.fn(purge);
  const store: AiExchangePurge = {
    purgeExchanges,
  };
  return { store, purgeExchanges };
}

function transcripts(purge: () => Promise<number> = () => Promise.resolve(0)) {
  const purgeTranscripts = vi.fn(purge);
  const store: TranscriptPurge = { purge: purgeTranscripts };
  return { store, purgeTranscripts };
}

function signing(sweep: () => Promise<number> = () => Promise.resolve(0)) {
  const sweepSigned = vi.fn(sweep);
  return {
    service: { sweep: sweepSigned } as unknown as SigningReviewService,
    sweepSigned,
  };
}

/** AS-619. This process holds the assistant's lock. */
function heldLock(held = true) {
  const later: (() => void | Promise<void>)[] = [];
  return {
    acquire: () => Promise.resolve(held),
    isHeld: () => held,
    onceHeld: (work: () => void | Promise<void>) => {
      if (held) void work();
      else later.push(work);
    },
    later,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('AssistantModule', () => {
  it('AS-015 purges the exchanges at boot and once a day after, until it is destroyed', async () => {
    vi.useFakeTimers();
    const { store, purgeExchanges } = storeWith(() => Promise.resolve(0));
    const module = new AssistantModule(
      store,
      transcripts().store,
      signing().service,
      heldLock(),
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);
    module.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);

    expect(purgeExchanges).toHaveBeenCalledTimes(3);
  });

  it('AS-619 without the assistant lock nothing is purged, and it starts when the lock is taken', async () => {
    vi.useFakeTimers();
    const { store, purgeExchanges } = storeWith(() => Promise.resolve(0));
    const lock = heldLock(false);
    const module = new AssistantModule(
      store,
      transcripts().store,
      signing().service,
      lock,
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(2 * DAY_MS);
    expect(purgeExchanges).not.toHaveBeenCalled();

    // The other instance stopped; this one took the lock over.
    for (const work of lock.later) await work();
    await vi.advanceTimersByTimeAsync(0);
    expect(purgeExchanges).toHaveBeenCalledTimes(1);
    module.onModuleDestroy();
  });

  it('AS-015 AS-018 a failed purge does not stop the API and logs no text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store } = storeWith(() =>
      Promise.reject(new Error('DELETE … Persona_1 refiere dolor')),
    );
    const module = new AssistantModule(
      store,
      transcripts().store,
      signing().service,
      heldLock(),
    );

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain('Persona_1');
  });
});

describe('the purge of transcripts (AS-057)', () => {
  it('AS-057 purges the transcripts at boot and once a day, even when the exchanges fail', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { store } = storeWith(() => Promise.reject(new Error('down')));
    const { store: listening, purgeTranscripts } = transcripts();
    const module = new AssistantModule(
      store,
      listening,
      signing().service,
      heldLock(),
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    module.onModuleDestroy();

    expect(purgeTranscripts).toHaveBeenCalledTimes(2);
  });

  it('AS-057 AS-058 a failed transcript purge does not stop the API and logs no text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store } = storeWith(() => Promise.resolve(0));
    const { store: listening } = transcripts(() =>
      Promise.reject(new Error('DELETE … me duele la garganta')),
    );
    const module = new AssistantModule(
      store,
      listening,
      signing().service,
      heldLock(),
    );

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain('garganta');
  });
});

describe('what the module lends to the rest (AS-140)', () => {
  it('AS-140 is global for the signing port only: the model client and the pseudonymizer stay inside', () => {
    expect(Reflect.getMetadata('exports', AssistantModule)).toEqual([
      ASSISTANT_AT_SIGNING,
    ]);
  });
});

describe('what went back to its owners (audit A11, second cut)', () => {
  const controllers = (Reflect.getMetadata('controllers', AssistantModule) as { name: string }[]).map((c) => c.name); // prettier-ignore
  const provided = (Reflect.getMetadata('providers', AssistantModule) as { provide?: unknown }[]).map((p) => p.provide); // prettier-ignore

  it('AS-200 AS-539 the history is read from clinical-record: no controller nor reader of its own', () => {
    expect(controllers).toContain('AssistantDiagnosisController'); // control: the walk sees them
    expect(controllers).not.toContain('AssistantHistoryController');
    expect(provided).not.toContain(CLINICAL_HISTORY_READER);
    expect(provided).toContain(CLINICAL_HISTORY_CLOCK); // control: the walk sees the tokens
  });

  it("AS-405 AS-411 the sheet is patient-instructions': the proposal stays, the sheet and its store do not", () => {
    expect(controllers).toContain('PatientInstructionsProposalController'); // control
    expect(controllers).not.toContain('PatientInstructionsController');
    expect(provided).not.toContain(PATIENT_SHEET_SOURCE);
    expect(provided).toContain(PATIENT_INSTRUCTIONS_CLOCK); // control
    expect((Reflect.getMetadata('providers', AssistantModule) as { name?: string }[]).map((p) => p.name)).not.toContain('PatientInstructionsService'); // prettier-ignore
  });
});

describe('what went to the listening (audit A11, third cut)', () => {
  const controllers = (Reflect.getMetadata('controllers', AssistantModule) as { name: string }[]).map((c) => c.name); // prettier-ignore

  it("AS-045 AS-310 AS-520 the listening, the voiceprint and the erasure are listening's; the preparation's screen stays", () => {
    expect(controllers).toContain('AssistantPreparationController'); // control: the walk sees them
    for (const name of ['AssistantListeningController', 'AssistantVoiceprintController', 'AssistantTranscriptSpeakerController', 'AssistantTranscriptsController']) expect(controllers).not.toContain(name); // prettier-ignore
  });

  it('AS-619 takes the instance lock listening lends: never a second one in the process', () => {
    const provided = (Reflect.getMetadata('providers', AssistantModule) as { provide?: unknown }[]).map((p) => p.provide); // prettier-ignore
    expect(provided).toContain(ASSISTANT_AT_SIGNING); // control: the walk sees the tokens
    expect(provided).not.toContain(ASSISTANT_INSTANCE_LOCK);
  });

  it('AS-647 AS-678 tells the final pass what proposes at init, before the listening starts its retries at bootstrap', () => {
    const onSettled = vi.fn();
    const proposals = { propose: vi.fn() } as unknown as SettledProposals;
    const lock = heldLock(false);
    const module = new AssistantModule(storeWith(() => Promise.resolve(0)).store, transcripts().store, signing().service, lock, { settle: vi.fn(), onSettled }, proposals); // prettier-ignore

    module.onModuleInit();

    expect(onSettled).toHaveBeenCalledTimes(1);
    expect(AssistantModule.prototype).not.toHaveProperty(
      'onApplicationBootstrap',
    );
    module.onModuleDestroy();
  });
});

describe('what went to vitals-capture (audit A11, fourth cut)', () => {
  const controllers = (Reflect.getMetadata('controllers', AssistantModule) as { name: string }[]).map((c) => c.name); // prettier-ignore
  const provided = (Reflect.getMetadata('providers', AssistantModule) as { provide?: unknown; name?: string }[]).map((p) => p.provide ?? p.name); // prettier-ignore

  it("AS-180 AS-245 AS-427 the dictated, the preparation read and the consultation read for Signos are vitals-capture's", () => {
    expect(controllers).toContain('AssistantPreparationController'); // control: the walk sees them
    for (const name of ['AssistantVitalsDictationController', 'AssistantConsultationVitalsController', 'AssistantPreparationReadingController']) expect(controllers).not.toContain(name); // prettier-ignore
  });

  it('AS-457 AS-654 keeps none of their services: it asks the preparation reading through its port', () => {
    expect(provided).toContain(ASSISTANT_AT_SIGNING); // control: the walk sees the tokens
    for (const name of ['PreparationReadingService', 'ConsultationVitalsReadingService', 'VitalsDictationService', 'DictationAssistant']) expect(provided).not.toContain(name); // prettier-ignore
  });
});

describe('the review of signed notes (AS-144)', () => {
  it('AS-144 reviews what signatures left unreviewed at boot and once a day, even when a purge fails', async () => {
    vi.useFakeTimers();
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { store } = storeWith(() => Promise.reject(new Error('down')));
    const { service, sweepSigned } = signing();
    const module = new AssistantModule(
      store,
      transcripts().store,
      service,
      heldLock(),
    );

    module.onModuleInit();
    await vi.advanceTimersByTimeAsync(DAY_MS);
    module.onModuleDestroy();

    expect(sweepSigned).toHaveBeenCalledTimes(2);
  });

  it('AS-144 AS-146 a failed review does not stop the API and logs no text', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined); // prettier-ignore
    const { store } = storeWith(() => Promise.resolve(0));
    const { service } = signing(() =>
      Promise.reject(new Error('INSERT … Odinofagia de tres días')),
    );
    const module = new AssistantModule(
      store,
      transcripts().store,
      service,
      heldLock(),
    );

    expect(() => module.onModuleInit()).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    module.onModuleDestroy();

    expect(JSON.stringify(warn.mock.calls)).not.toContain('Odinofagia');
  });
});

describe('the demonstration script lent to the gateway (AS-029)', () => {
  const answers = { 'lent-reading': () => ({ lent: true }) };
  @Module({
    providers: [{ provide: DEMO_LLM_ANSWERS, useValue: answers }],
    exports: [DEMO_LLM_ANSWERS],
  })
  class LentAnswers {}

  it('AS-029 is a factory that makes a new script each time it is asked, and nothing before', async () => {
    const scriptModule = AssistantDemoScriptModule.withOwners({ answers: LentAnswers }); // prettier-ignore
    const module = await Test.createTestingModule({ imports: [scriptModule] }).compile(); // prettier-ignore
    const script = module.get<DemoLlmScript>(DEMO_LLM_SCRIPT);

    expect(scriptModule.exports).toEqual([DEMO_LLM_SCRIPT]);
    expect(script()).toBeInstanceOf(DemoLlmProvider);
    expect(script()).not.toBe(script());
  });

  it('AS-029 AS-254 the script answers what the owners lend it (DEMO_LLM_ANSWERS)', async () => {
    const module = await Test.createTestingModule({
      imports: [AssistantDemoScriptModule.withOwners({ answers: LentAnswers })],
    }).compile();
    const answer = await module
      .get<DemoLlmScript>(DEMO_LLM_SCRIPT)()
      .generate({
        tier: 'quality',
        purpose: 'lent-reading',
        promptVersion: 'v1',
        system: instruction`demo`,
        prompt: 'x' as PseudonymizedText,
        answer: z.object({ lent: z.boolean() }),
      });

    expect(answer.value).toEqual({ lent: true });
  });
});

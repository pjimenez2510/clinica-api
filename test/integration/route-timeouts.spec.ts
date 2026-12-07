import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { READING_LIMIT_MS } from '../../src/modules/assistant/application/diagnosis-proposal.service';
import { QUESTIONS_LIMIT_MS } from '../../src/modules/assistant/application/note-question.service';
import { ORDER_READING_LIMIT_MS } from '../../src/modules/assistant/application/order-proposal.service';
import { PATIENT_INSTRUCTIONS_READING_LIMIT_MS } from '../../src/modules/assistant/application/patient-instructions-proposal.service';
import { PREPARATION_READING_LIMIT_MS } from '../../src/modules/vitals-capture/application/preparation-reading.service';
import { PRESCRIPTION_READING_LIMIT_MS } from '../../src/modules/assistant/application/prescription-proposal.service';
import { SIGN_WAITS_FOR_TRANSCRIPT_MS } from '../../src/modules/assistant/application/signing-review.service';
import { PREPARATION_CHART_LIMIT_MS } from '../../src/modules/assistant/application/chart-proposal.service';
import { DICTATION_ROUTE_BUDGET_MS } from '../../src/modules/vitals-capture/application/vitals-dictation.service';
import { ISSUANCE_TRANSACTION_BUDGET } from '../../src/modules/billing/domain/issuance-budget';
import {
  TRANSCRIPT_ERASURE_LIMIT_MS,
  TRANSCRIPT_ERASURE_MAX_WAIT_MS,
} from '../../src/modules/listening/infrastructure/prisma-transcript-erasure.store';
import {
  DEFAULT_TIMEOUT_MS,
  NO_TIMEOUT,
  TIMEOUT_KEY,
} from '../../src/shared/http/interceptors/timeout.interceptor';
import { closeApp } from './setup/http-server';

/**
 * AU-065 (BB-02, BB-05, BB-13). Work that may take longer than the global
 * 15 s, waited for inside the request, and the route that waits for it. The
 * route must allow more than the work: otherwise the client gets a 408 while
 * the work goes on — a reading billed, an erasure committed.
 *
 * `limit` is the work's own constant wherever it has one, so raising the
 * work's limit without the route's fails here.
 */
const LONG_WORK: { route: string; limitMs: number; limitName: string }[] = [
  { route: 'AssistantDiagnosisController.read', limitMs: READING_LIMIT_MS, limitName: 'READING_LIMIT_MS' }, // prettier-ignore
  { route: 'AssistantPrescriptionController.read', limitMs: PRESCRIPTION_READING_LIMIT_MS, limitName: 'PRESCRIPTION_READING_LIMIT_MS' }, // prettier-ignore
  { route: 'AssistantOrdersController.read', limitMs: ORDER_READING_LIMIT_MS, limitName: 'ORDER_READING_LIMIT_MS' }, // prettier-ignore
  { route: 'AssistantNoteQuestionsController.check', limitMs: QUESTIONS_LIMIT_MS, limitName: 'QUESTIONS_LIMIT_MS' }, // prettier-ignore
  { route: 'PatientInstructionsProposalController.propose', limitMs: PATIENT_INSTRUCTIONS_READING_LIMIT_MS, limitName: 'PATIENT_INSTRUCTIONS_READING_LIMIT_MS' }, // prettier-ignore
  { route: 'AssistantPreparationReadingController.readPreparation', limitMs: PREPARATION_READING_LIMIT_MS, limitName: 'PREPARATION_READING_LIMIT_MS' }, // prettier-ignore
  { route: 'AssistantPreparationController.readChart', limitMs: PREPARATION_CHART_LIMIT_MS, limitName: 'PREPARATION_CHART_LIMIT_MS' }, // prettier-ignore
  { route: 'AssistantVitalsDictationController.dictate', limitMs: DICTATION_ROUTE_BUDGET_MS, limitName: 'DICTATION_ROUTE_BUDGET_MS' }, // prettier-ignore
  { route: 'ClinicalNoteController.sign', limitMs: SIGN_WAITS_FOR_TRANSCRIPT_MS, limitName: 'SIGN_WAITS_FOR_TRANSCRIPT_MS' }, // prettier-ignore
  { route: 'AssistantTranscriptsController.erase', limitMs: TRANSCRIPT_ERASURE_MAX_WAIT_MS + TRANSCRIPT_ERASURE_LIMIT_MS, limitName: 'TRANSCRIPT_ERASURE_LIMIT_MS' }, // prettier-ignore
  // AU-064: the issuance's transaction, plus the reads before it waiting for a connection.
  {
    route: 'BillingController.issueInvoice',
    limitMs:
      ISSUANCE_TRANSACTION_BUDGET.maxWait +
      ISSUANCE_TRANSACTION_BUDGET.timeout +
      4 * 5_000,
    limitName: '',
  },
  // No constant of its own: the whole chart painted in the request (BB-05).
  { route: 'ClinicalRecordCopyController.clinicalRecordCopy', limitMs: DEFAULT_TIMEOUT_MS, limitName: '' }, // prettier-ignore
];

/** Long limits whose work is NOT waited for in a request, and why. */
const NOT_IN_A_REQUEST = new Map<string, string>([
  ['DRAFT_LIMIT_MS', 'the draft is queued and answered 202; the screen hears when it is ready (AS-086)'], // prettier-ignore
]);

/** Every `export const *_LIMIT_MS = n` of an `application/` folder longer than the global timeout. */
function longLimitsDeclared(): string[] {
  const modules = join(process.cwd(), 'src/modules');
  const found: string[] = [];
  for (const module of readdirSync(modules)) {
    const folder = join(modules, module, 'application');
    let files: string[];
    try {
      files = readdirSync(folder);
    } catch {
      continue;
    }
    for (const file of files.filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.spec.ts'),
    )) {
      const source = readFileSync(join(folder, file), 'utf8');
      for (const match of source.matchAll(
        /export const (\w+_LIMIT_MS) = ([\d_]+);/g,
      )) {
        if (Number(match[2]!.replaceAll('_', '')) > DEFAULT_TIMEOUT_MS)
          found.push(match[1]!);
      }
    }
  }
  return found;
}

describe('a route waits longer than the work it waits for (AU-065)', () => {
  let app: INestApplication | undefined;
  const timeouts = new Map<string, unknown>();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    for (const module of moduleRef
      .get(ModulesContainer, { strict: false })
      .values()) {
      for (const wrapper of module.controllers.values()) {
        const metatype = wrapper.metatype as (new () => object) | undefined;
        if (!metatype) continue;
        for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
          const handler = (metatype.prototype as Record<string, unknown>)[name];
          if (name === 'constructor' || typeof handler !== 'function') continue;
          if (Reflect.getMetadata('path', handler) === undefined) continue;
          timeouts.set(
            `${metatype.name}.${name}`,
            Reflect.getMetadata(TIMEOUT_KEY, handler),
          );
        }
      }
    }
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('AU-065: every route that waits for long work declares a timeout longer than the work', () => {
    const short = LONG_WORK.filter(({ route, limitMs }) => {
      const declared = timeouts.get(route);
      return (
        declared === undefined ||
        declared === NO_TIMEOUT ||
        Number(declared) <= limitMs
      );
    }).map(
      ({ route, limitMs }) =>
        `${route}: ${String(timeouts.get(route))} ≤ ${limitMs}`,
    );
    expect(short).toEqual([]);
  });

  it('AU-065: the table names routes that exist (control: a route of the table without @Timeout would read undefined)', () => {
    const missing = LONG_WORK.filter(({ route }) => !timeouts.has(route)).map(
      ({ route }) => route,
    );
    expect(missing).toEqual([]);
    // Control: a route that declares nothing reads as undefined, which the test above refuses.
    expect([...timeouts.values()].some((value) => value === undefined)).toBe(
      true,
    );
  });

  it('AU-065: a new long limit in an application service is placed in the table or said not to be waited for', () => {
    const covered = new Set([...LONG_WORK.map(({ limitName }) => limitName), ...NOT_IN_A_REQUEST.keys()]); // prettier-ignore
    const declared = longLimitsDeclared();
    // Control: the scan finds the limits it should.
    expect(declared).toContain('READING_LIMIT_MS');
    expect(declared.filter((name) => !covered.has(name))).toEqual([]);
  });
});

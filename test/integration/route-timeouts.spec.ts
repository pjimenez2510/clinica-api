import type { INestApplication } from '@nestjs/common';
import { ModulesContainer } from '@nestjs/core';
import type { InstanceWrapper } from '@nestjs/core/injector/instance-wrapper';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppModule } from '../../src/app.module';
import { READING_LIMIT_MS } from '../../src/modules/assistant/application/diagnosis-proposal.service';
import { LLM_CLIENT } from '../../src/modules/assistant/application/llm-client.port';
import { QUESTIONS_LIMIT_MS } from '../../src/modules/assistant/application/note-question.service';
import { ORDER_READING_LIMIT_MS } from '../../src/modules/assistant/application/order-proposal.service';
import { PRESCRIPTION_READING_LIMIT_MS } from '../../src/modules/assistant/application/prescription-proposal.service';
import { DOCUMENT_RENDERER } from '../../src/modules/documents/domain/document-rendering.port';
import { SRI_WEB_SERVICE } from '../../src/modules/sri/domain/sri-web-service';
import {
  DEFAULT_TIMEOUT_MS,
  NO_TIMEOUT,
  TIMEOUT_KEY,
} from '../../src/shared/http/interceptors/timeout.interceptor';
import { closeApp } from './setup/http-server';

/**
 * What makes a route slow: a call to a language model, a document painted in
 * the request, or the SRI's web service. Read from the injection graph that
 * NestJS really built, not from a list kept by hand: a controller that starts
 * reaching one of them tomorrow is caught the day it does.
 */
const SLOW_DEPENDENCIES = new Map<unknown, string>([
  [LLM_CLIENT, 'LLM_CLIENT'],
  [DOCUMENT_RENDERER, 'DOCUMENT_RENDERER'],
  [SRI_WEB_SERVICE, 'SRI_WEB_SERVICE'],
]);

/**
 * AU-065. Routes of such a controller that do NOT make the slow call, with
 * why. Every entry is a claim somebody reviews; the test fails on a stale
 * one, so the list cannot outlive the route it excuses.
 */
const QUICK_ROUTES = new Map<string, string>([]);

/**
 * AU-065. The assistant's readings: the route waits longer than the reading
 * may take, or the doctor gets a 408 for work that goes on and is billed.
 */
const READINGS: [route: string, limitMs: number][] = [
  ['AssistantDiagnosisController.read', READING_LIMIT_MS],
  ['AssistantPrescriptionController.read', PRESCRIPTION_READING_LIMIT_MS],
  ['AssistantOrdersController.read', ORDER_READING_LIMIT_MS],
  ['AssistantNoteQuestionsController.check', QUESTIONS_LIMIT_MS],
];

interface Route {
  route: string;
  timeout: unknown;
  reaches: string[];
}

/** Every slow dependency the wrapper reaches through its constructor and properties. */
function slowDependenciesOf(
  root: InstanceWrapper,
  seen = new Set<InstanceWrapper>(),
): Set<string> {
  const found = new Set<string>();
  const visit = (wrapper: InstanceWrapper | undefined): void => {
    if (!wrapper || seen.has(wrapper)) return;
    seen.add(wrapper);
    const name = SLOW_DEPENDENCIES.get(wrapper.token);
    if (name) found.add(name);
    for (const dependency of wrapper.getCtorMetadata() ?? []) visit(dependency);
    for (const property of wrapper.getPropertiesMetadata() ?? []) {
      visit(property.wrapper);
    }
  };
  visit(root);
  return found;
}

describe('a slow route declares how long it may take (AU-065)', () => {
  let app: INestApplication | undefined;
  let routes: Route[];

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();

    routes = [];
    for (const module of moduleRef
      .get(ModulesContainer, { strict: false })
      .values()) {
      for (const wrapper of module.controllers.values()) {
        const metatype = wrapper.metatype as (new () => object) | undefined;
        if (!metatype) continue;
        const reaches = [...slowDependenciesOf(wrapper)];
        for (const name of Object.getOwnPropertyNames(metatype.prototype)) {
          const handler = (metatype.prototype as Record<string, unknown>)[name];
          if (name === 'constructor' || typeof handler !== 'function') continue;
          if (Reflect.getMetadata('path', handler) === undefined) continue;
          routes.push({
            route: `${metatype.name}.${name}`,
            timeout: Reflect.getMetadata(TIMEOUT_KEY, handler),
            reaches,
          });
        }
      }
    }
  });

  afterAll(async () => {
    await closeApp(app);
  });

  it('AU-065: finds the slow dependencies in the graph (control: the reading of a diagnosis reaches the language model)', () => {
    const diagnosis = routes.find(
      (route) => route.route === 'AssistantDiagnosisController.read',
    );
    expect(diagnosis?.reaches).toContain('LLM_CLIENT');
    // And not everything is slow: the walk is not just saying yes.
    expect(routes.some((route) => route.reaches.length === 0)).toBe(true);
  });

  it('AU-065: every route that reaches a language model, a renderer or the SRI declares @Timeout or is listed as quick', () => {
    const undeclared = routes
      .filter((route) => route.reaches.length > 0)
      .filter((route) => route.timeout === undefined)
      .filter((route) => !QUICK_ROUTES.has(route.route))
      .map((route) => `${route.route} (${route.reaches.join(', ')})`);
    expect(undeclared).toEqual([]);
  });

  it('AU-065: every route listed as quick exists and still reaches something slow', () => {
    const stale = [...QUICK_ROUTES.keys()].filter(
      (name) =>
        !routes.some(
          (route) => route.route === name && route.reaches.length > 0,
        ),
    );
    expect(stale).toEqual([]);
  });

  it('AU-065: an assistant reading waits longer than the reading may take', () => {
    for (const [name, limitMs] of READINGS) {
      const route = routes.find((candidate) => candidate.route === name);
      expect(route, name).toBeDefined();
      expect(route?.timeout, name).not.toBe(NO_TIMEOUT);
      expect(
        Number(route?.timeout ?? DEFAULT_TIMEOUT_MS),
        name,
      ).toBeGreaterThan(limitMs);
    }
  });
});

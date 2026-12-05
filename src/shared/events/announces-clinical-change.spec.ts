import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { lastValueFrom, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

import {
  ANNOUNCES_CLINICAL_CHANGE_KEY,
  AnnounceClinicalChangeInterceptor,
  ClinicalChangeSites,
  LIVE_ANNOUNCES_HEADER,
  type ClinicalChangePlace,
  type ClinicalChangeTarget,
  type ClinicalSubject,
} from './announces-clinical-change';
import type { LiveEvent } from './live-event';
import { InProcessLiveEventBus } from './live-event-bus';

const SITE_A = '01990000-0000-7000-8000-00000000000a';
const SITE_B = '01990000-0000-7000-8000-00000000000b';
const ID = '01990000-0000-7000-8000-0000000000e1';
const ENCOUNTER_2 = '01990000-0000-7000-8000-0000000000e2';

class FakeSites extends ClinicalChangeSites {
  readonly asked: [ClinicalSubject, string][] = [];
  constructor(private readonly answer: () => Promise<ClinicalChangePlace[]>) {
    super();
  }
  placesOf(
    subject: ClinicalSubject,
    id: string,
  ): Promise<ClinicalChangePlace[]> {
    this.asked.push([subject, id]);
    return this.answer();
  }
}

/** The response headers the interceptor set, by name. */
type Headers = Record<string, string>;

/**
 * EN-308 (revisión C1). The response closes on its own a moment later unless
 * the test holds it, to say when it was sent.
 */
interface Held {
  close?: () => void;
}

function contextFor(
  target: ClinicalChangeTarget | null,
  request: { method: string; params: Record<string, string> },
  headers: Headers = {},
  held?: Held,
): ExecutionContext {
  const handler = () => undefined;
  Reflect.defineMetadata(ANNOUNCES_CLINICAL_CHANGE_KEY, target, handler);
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value;
    },
    once: (event: string, listener: () => void) => {
      if (event !== 'close') return;
      if (held) held.close = listener;
      else queueMicrotask(listener);
    },
  };
  return {
    getHandler: () => handler,
    getClass: () => class {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
}

function setUp(
  answer: () => Promise<ClinicalChangePlace[]> = () =>
    Promise.resolve([{ siteId: SITE_A, encounterIds: [ID] }]),
) {
  const bus = new InProcessLiveEventBus();
  const heard: LiveEvent[] = [];
  bus.subscribe((event) => heard.push(event));
  const sites = new FakeSites(answer);
  const interceptor = new AnnounceClinicalChangeInterceptor(new Reflector(), bus, sites); // prettier-ignore
  return { interceptor, heard, sites };
}

const answers = (value: unknown): CallHandler => ({ handle: () => of(value) });

describe('AnnouncesClinicalChange', () => {
  it('EN-285, EN-336: una escritura de la atención que termina bien publica `encounter` en la sede de la atención, con la atención y nada más', async () => {
    const { interceptor, heard, sites } = setUp();
    const context = contextFor(
      { subject: 'encounter', param: 'encounterId' },
      { method: 'POST', params: { encounterId: ID } },
    );

    await lastValueFrom(interceptor.intercept(context, answers({ id: 'd' })));

    await vi.waitFor(() => expect(heard).toEqual([{ kind: 'encounter', siteId: SITE_A, encounterId: ID }])); // prettier-ignore
    expect(sites.asked).toEqual([['encounter', ID]]);
  });

  it('EN-286, EN-336: un cambio de la ficha publica `agenda` una vez por sede, y `encounter` por cada atención sin terminar o sin atención donde sólo hay cita', async () => {
    const { interceptor, heard } = setUp(() =>
      Promise.resolve([
        { siteId: SITE_A, encounterIds: [ID, ENCOUNTER_2] },
        { siteId: SITE_B, encounterIds: [] },
      ]),
    );
    const context = contextFor(
      { subject: 'patient', param: 'patientId' },
      { method: 'PATCH', params: { patientId: ID } },
    );

    await lastValueFrom(interceptor.intercept(context, answers({})));

    await vi.waitFor(() => expect(heard).toHaveLength(5));
    expect(heard).toEqual([
      { kind: 'encounter', siteId: SITE_A, encounterId: ID },
      { kind: 'encounter', siteId: SITE_A, encounterId: ENCOUNTER_2 },
      { kind: 'agenda', siteId: SITE_A },
      { kind: 'encounter', siteId: SITE_B },
      { kind: 'agenda', siteId: SITE_B },
    ]);
  });

  it('EN-286: una ficha que hoy no está en ninguna sede no avisa a nadie', async () => {
    const { interceptor, heard, sites } = setUp(() => Promise.resolve([]));
    const context = contextFor(
      { subject: 'patient', param: 'id' },
      { method: 'PATCH', params: { id: ID } },
    );

    await lastValueFrom(interceptor.intercept(context, answers({})));

    await vi.waitFor(() => expect(sites.asked).toHaveLength(1));
    expect(heard).toEqual([]);
  });

  it('EN-285: una escritura que falla no publica nada ni pregunta la sede', async () => {
    const { interceptor, heard, sites } = setUp();
    const context = contextFor(
      { subject: 'encounter', param: 'encounterId' },
      { method: 'POST', params: { encounterId: ID } },
    );

    await expect(
      lastValueFrom(
        interceptor.intercept(context, {
          handle: () => throwError(() => new Error('ENCOUNTER_CLOSED')),
        }),
      ),
    ).rejects.toThrow('ENCOUNTER_CLOSED');
    expect(sites.asked).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('EN-285: una lectura no publica, y un manejador silenciado tampoco', async () => {
    const { interceptor, heard, sites } = setUp();

    await lastValueFrom(
      interceptor.intercept(
        contextFor({ subject: 'encounter', param: 'encounterId' }, { method: 'GET', params: { encounterId: ID } }), // prettier-ignore
        answers({}),
      ),
    );
    await lastValueFrom(
      interceptor.intercept(
        contextFor(null, { method: 'PATCH', params: { encounterId: ID } }),
        answers({}),
      ),
    );

    expect(sites.asked).toEqual([]);
    expect(heard).toEqual([]);
  });

  it('EN-285, AU-058: si buscar la sede falla, lo guardado sigue respondido y no se publica nada', async () => {
    const { interceptor, heard, sites } = setUp(() =>
      Promise.reject(new Error('db down')),
    );
    const context = contextFor(
      { subject: 'prescription', param: 'prescriptionId' },
      { method: 'POST', params: { prescriptionId: ID } },
    );

    await expect(
      lastValueFrom(interceptor.intercept(context, answers({ ok: true }))),
    ).resolves.toEqual({ ok: true });
    await vi.waitFor(() => expect(sites.asked).toHaveLength(1));
    expect(heard).toEqual([]);
  });

  it('EN-285: un identificador que no es uuid no se busca', async () => {
    const { interceptor, sites } = setUp();
    const context = contextFor(
      { subject: 'order', param: 'orderId' },
      { method: 'POST', params: { orderId: 'not-a-uuid' } },
    );

    await lastValueFrom(interceptor.intercept(context, answers({})));

    expect(sites.asked).toEqual([]);
  });

  it('EN-307: la escritura que anuncia lo dice en su respuesta, con los tipos y sin sede', async () => {
    const { interceptor } = setUp();
    const encounter: Headers = {};
    const patient: Headers = {};

    await lastValueFrom(
      interceptor.intercept(
        contextFor({ subject: 'prescription', param: 'prescriptionId' }, { method: 'POST', params: { prescriptionId: ID } }, encounter), // prettier-ignore
        answers({}),
      ),
    );
    await lastValueFrom(
      interceptor.intercept(
        contextFor({ subject: 'patient', param: 'patientId' }, { method: 'PATCH', params: { patientId: ID } }, patient), // prettier-ignore
        answers({}),
      ),
    );

    expect(encounter).toEqual({ [LIVE_ANNOUNCES_HEADER]: 'encounter' });
    expect(patient).toEqual({ [LIVE_ANNOUNCES_HEADER]: 'encounter, agenda' });
  });

  it('EN-307: una lectura, el borrador silenciado, un id que no es uuid y una escritura que falla no la llevan', async () => {
    const { interceptor } = setUp();
    const headers: Headers = {};
    const target = { subject: 'encounter', param: 'encounterId' } as const;

    await lastValueFrom(interceptor.intercept(contextFor(target, { method: 'GET', params: { encounterId: ID } }, headers), answers({}))); // prettier-ignore
    await lastValueFrom(interceptor.intercept(contextFor(null, { method: 'PUT', params: { encounterId: ID } }, headers), answers({}))); // prettier-ignore
    await lastValueFrom(interceptor.intercept(contextFor(target, { method: 'POST', params: { encounterId: 'draft' } }, headers), answers({}))); // prettier-ignore
    await expect(
      lastValueFrom(
        interceptor.intercept(contextFor(target, { method: 'POST', params: { encounterId: ID } }, headers), {
          handle: () => throwError(() => new Error('ENCOUNTER_CLOSED')),
        }), // prettier-ignore
      ),
    ).rejects.toThrow('ENCOUNTER_CLOSED');

    expect(headers).toEqual({});
  });

  it('EN-307, EN-308: publica cuando la respuesta ya salió, no antes: el eco nunca adelanta a la respuesta que lo anuncia', async () => {
    const { interceptor, heard, sites } = setUp();
    const held: Held = {};
    const context = contextFor(
      { subject: 'encounter', param: 'encounterId' },
      { method: 'PUT', params: { encounterId: ID } },
      {},
      held,
    );

    // The value passed (a measured route may still hold the response).
    await lastValueFrom(interceptor.intercept(context, answers({})));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(sites.asked).toEqual([]);
    expect(heard).toEqual([]);

    // Control positivo: once it is sent, the event goes.
    held.close!();
    await vi.waitFor(() => expect(heard).toEqual([{ kind: 'encounter', siteId: SITE_A, encounterId: ID }])); // prettier-ignore
  });
});

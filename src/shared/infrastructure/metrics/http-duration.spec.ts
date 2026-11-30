import { EventEmitter } from 'node:events';

import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import {
  ABORTED,
  type HttpDurationLabel,
  httpDurationMiddleware,
  methodLabelOf,
  OTHER_METHOD,
  PRE_ROUTE,
  routeLabelOf,
  statusClassOf,
  UNMATCHED_ROUTE,
} from './http-duration';

type Observed = [Record<HttpDurationLabel, string>, number];

/** A response that only knows its status and whether it was sent whole. */
function responseOf(statusCode: number, writableFinished: boolean) {
  return Object.assign(new EventEmitter(), {
    statusCode,
    writableFinished,
  }) as unknown as Response & EventEmitter;
}

function run(
  req: Partial<Request>,
  res: Response & EventEmitter,
): { observed: Observed[]; next: NextFunction } {
  const observed: Observed[] = [];
  const next = vi.fn();
  httpDurationMiddleware({
    observeHttp: (labels, seconds) => observed.push([labels, seconds]),
  })(req as Request, res, next);
  return { observed, next };
}

describe('AU-085: la duración de cada petición, por plantilla de ruta', () => {
  it('AU-085: una ruta con id se etiqueta con su plantilla, nunca con el valor', () => {
    const res = responseOf(200, true);
    const { observed, next } = run(
      {
        method: 'GET',
        route: { path: '/api/v1/patients/:id' } as Request['route'],
      },
      res,
    );
    expect(next).toHaveBeenCalledOnce();
    expect(observed).toHaveLength(0);

    res.emit('close');

    expect(observed).toHaveLength(1);
    const [labels, seconds] = observed[0]!;
    expect(labels).toEqual({
      method: 'GET',
      route: '/api/v1/patients/:id',
      status_class: '2xx',
    });
    expect(seconds).toBeGreaterThanOrEqual(0);
  });

  it('AU-085: lo rechazado antes del controlador también cuenta, con su clase', () => {
    const res = responseOf(401, true);
    const { observed } = run(
      { method: 'post', route: { path: '/api/v1/notes' } as Request['route'] },
      res,
    );
    res.emit('close');
    expect(observed[0]![0]).toEqual({
      method: 'POST',
      route: '/api/v1/notes',
      status_class: '4xx',
    });
  });

  it('AU-085: lo respondido antes del router es `pre_route`; un método inventado, `OTHER`; el cliente que se va, `aborted`', () => {
    const res = responseOf(200, false);
    const { observed } = run({ method: 'PROPFIND' }, res);
    res.emit('close');
    expect(observed[0]![0]).toEqual({
      method: OTHER_METHOD,
      route: PRE_ROUTE,
      status_class: ABORTED,
    });
  });

  it('AU-085: se mide una sola vez aunque el socket avise dos', () => {
    const res = responseOf(204, true);
    const { observed } = run({ method: 'DELETE' }, res);
    res.emit('close');
    res.emit('close');
    expect(observed).toHaveLength(1);
  });

  it('AU-085: las etiquetas salen de conjuntos cerrados', () => {
    expect(methodLabelOf(undefined)).toBe(OTHER_METHOD);
    expect(methodLabelOf('options')).toBe('OPTIONS');
    expect(routeLabelOf({ route: undefined })).toBe(PRE_ROUTE);
    // Nest's 404 fallback for the global prefix is no route of the API.
    expect(
      routeLabelOf({ route: { path: '/api/{*path}' } as Request['route'] }),
    ).toBe(UNMATCHED_ROUTE);
    expect(
      routeLabelOf({ route: { path: /x/ } as unknown as Request['route'] }),
    ).toBe(UNMATCHED_ROUTE);
    expect(statusClassOf({ statusCode: 503, writableFinished: true })).toBe(
      '5xx',
    );
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseClinicalDate } from '../../../shared/domain/clinic-time';
import type { NoShowCountRow } from '../domain/agenda.repository';
import { AgendaMetricsService } from './agenda-metrics.service';
import {
  SITE,
  PRACTITIONER,
  DATE,
  EIGHT,
  pinClock,
  doublesWith,
} from './agenda.fixtures';

afterEach(() => {
  vi.useRealTimers();
});

function serviceWith(overrides: Parameters<typeof doublesWith>[0] = {}) {
  const doubles = doublesWith(overrides);
  return { ...doubles, service: new AgendaMetricsService(doubles.repository) };
}

describe('AG-080 la tasa de inasistencia', () => {
  const cell = (overrides: Partial<NoShowCountRow> = {}): NoShowCountRow => ({
    siteId: SITE,
    siteName: 'Sede Norte',
    practitionerId: PRACTITIONER,
    practitionerName: 'Ana Vera',
    bookingChannel: 'PHONE',
    status: 'FULFILLED',
    count: 1,
    ...overrides,
  });

  it('AG-071 entrega al repositorio exactamente el alcance recibido, no una sede pedida', async () => {
    // Lo único que separa a recepción de Norte de las cifras de Sur: la ruta
    // declara `'query'`, así que el guard no puede estrecharla y esto sí.
    const { service, recorded } = serviceWith();

    await service.noShowRate({
      sites: [SITE],
      from: parseClinicalDate('2026-09-01'),
      to: parseClinicalDate('2026-09-30'),
    });

    expect(recorded.noShowQueries).toHaveLength(1);
    expect(recorded.noShowQueries[0]?.sites).toEqual([SITE]);
  });

  it('AG-001 pide la ventana en instantes ecuatorianos y no fechas sueltas', async () => {
    const { service, recorded } = serviceWith();

    await service.noShowRate({
      sites: 'all',
      from: parseClinicalDate('2026-09-01'),
      to: parseClinicalDate('2026-09-29'),
    });

    // 00:00 del 1 y 00:00 del 30, en Ecuador. El adaptador nunca ve una fecha,
    // así que no hay `::date` que pueda resolverse con el huso de la sesión.
    expect(recorded.noShowQueries[0]?.from.toISOString()).toBe(
      '2026-09-01T05:00:00.000Z',
    );
  });

  it('AG-081 cierra la ventana en el instante actual y lo dice en la respuesta', async () => {
    // The clock inside the range: with the real one, the range stops reaching
    // "now" once the year it names is over.
    pinClock(EIGHT);
    const { service, recorded } = serviceWith();

    // Un rango que llega hasta 2027: nada de eso ha podido faltar todavía.
    const report = await service.noShowRate({
      sites: 'all',
      from: parseClinicalDate('2026-01-01'),
      to: parseClinicalDate('2026-12-31'),
    });

    const countedUntil = report.countedUntil.getTime();
    expect(countedUntil).toBe(EIGHT.getTime());
    // Y es EL MISMO instante que se le pidió a la base: una segunda lectura
    // del reloj dejaría la cifra y su etiqueta describiendo periodos distintos.
    expect(recorded.noShowQueries[0]?.untilExclusive.getTime()).toBe(
      countedUntil,
    );
  });

  it('AG-080 reduce el cubo del repositorio sin recontarlo por su cuenta', async () => {
    const { service } = serviceWith({
      noShowCounts: [
        cell({ status: 'NO_SHOW', count: 2 }),
        cell({ status: 'FULFILLED', count: 8 }),
        // AG-081: la base las devuelve y el dominio las descarta.
        cell({ status: 'CANCELLED', count: 5 }),
      ],
    });

    const report = await service.noShowRate({
      sites: 'all',
      from: parseClinicalDate('2026-09-01'),
      to: parseClinicalDate('2026-09-30'),
    });

    expect(report.overall).toMatchObject({ noShow: 2, total: 10, rate: 0.2 });
    expect(report.bySite).toHaveLength(1);
    expect(report.byChannel).toHaveLength(1);
  });
});

describe('AG-141 the late arrival of a range', () => {
  it('AG-141 bounds the range as inclusive Ecuadorian days and does not close it at «now»', async () => {
    const { service, recorded } = serviceWith({
      lateArrivalRows: [
        {
          siteId: SITE,
          siteName: 'Norte',
          practitionerId: PRACTITIONER,
          practitionerName: 'Ana Villacís',
          startsAt: EIGHT,
          checkedInAt: new Date(EIGHT.getTime() + 40 * 60_000),
          graceMinutes: 15,
          admittedLate: false,
        },
      ],
    });

    const report = await service.lateArrival({
      sites: [SITE],
      from: DATE,
      to: DATE,
    });

    const window = recorded.lateArrivalQueries[0];
    expect(window?.sites).toEqual([SITE]);
    // [00:00, 24:00) in Guayaquil: 05:00Z to 05:00Z.
    expect(window?.from.toISOString().slice(11)).toBe('05:00:00.000Z');
    expect(
      (window!.untilExclusive.getTime() - window!.from.getTime()) / 3_600_000,
    ).toBe(24);
    expect(report.overall).toEqual({
      arrivals: 1,
      late: 1,
      medianDelayMinutes: 40,
    });
  });
});

import { describe, expect, it } from 'vitest';

import {
  compareWaiting,
  isLowering,
  isWaitingForDoctor,
  TRIAGE_LEVELS,
  triageOverdue,
  triageTargetMinutes,
  type WaitingSubject,
} from './triage';

/**
 * Every instant is derived from one reference taken at run time; only the
 * distances matter.
 */
const NOW = new Date();
const minutesBefore = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

const waiting = (overrides: Partial<WaitingSubject>): WaitingSubject => ({
  id: 'x',
  waiting: true,
  triageLevel: null,
  checkedInAt: minutesBefore(5),
  startsAt: minutesBefore(5),
  ...overrides,
});

describe('AG-193 los cinco colores de Manchester, del más al menos urgente', () => {
  it('son rojo, naranja, amarillo, verde y azul, en ese orden', () => {
    expect(TRIAGE_LEVELS).toEqual(['RED', 'ORANGE', 'YELLOW', 'GREEN', 'BLUE']);
  });
});

describe('AG-194 bajar el color pide motivo; subirlo no', () => {
  it('de rojo a amarillo baja', () => {
    expect(isLowering('RED', 'YELLOW')).toBe(true);
  });

  it('de verde a naranja sube, y no baja', () => {
    expect(isLowering('GREEN', 'ORANGE')).toBe(false);
  });

  it('el mismo color no baja', () => {
    expect(isLowering('YELLOW', 'YELLOW')).toBe(false);
  });

  it('la primera asignación nunca baja, sea cual sea el color', () => {
    expect(isLowering(null, 'BLUE')).toBe(false);
  });
});

describe('AG-196 el plazo de cada color y si ya se pasó', () => {
  it('rojo 0, naranja 10, amarillo 60, verde 120 y azul 240 minutos', () => {
    expect(TRIAGE_LEVELS.map(triageTargetMinutes)).toEqual([
      0, 10, 60, 120, 240,
    ]);
  });

  it('AG-205 sin color, 5 minutos para clasificarlo', () => {
    expect(triageTargetMinutes(null)).toBe(5);
    expect(triageOverdue(null, minutesBefore(4), NOW)).toBe(false);
    expect(triageOverdue(null, minutesBefore(6), NOW)).toBe(true);
  });

  it('un naranja que lleva 11 minutos esperando pasó su plazo', () => {
    expect(triageOverdue('ORANGE', minutesBefore(11), NOW)).toBe(true);
  });

  it('un naranja que lleva 9 minutos aún no', () => {
    expect(triageOverdue('ORANGE', minutesBefore(9), NOW)).toBe(false);
  });

  it('un rojo ya lo pasó en cuanto llega: su plazo es inmediato', () => {
    expect(triageOverdue('RED', minutesBefore(1), NOW)).toBe(true);
  });

  it('sin hora de llegada no vence', () => {
    expect(triageOverdue('BLUE', null, NOW)).toBe(false);
  });
});

describe('AG-195 la sala se ordena por color y, dentro del color, por llegada', () => {
  const sorted = (rows: WaitingSubject[]) =>
    [...rows].sort(compareWaiting).map((row) => row.id);

  it('rojo, naranja, sin color, amarillo, verde, azul', () => {
    const rows = [
      waiting({
        id: 'azul',
        triageLevel: 'BLUE',
        checkedInAt: minutesBefore(90),
      }),
      waiting({
        id: 'verde',
        triageLevel: 'GREEN',
        checkedInAt: minutesBefore(80),
      }),
      waiting({
        id: 'amarillo',
        triageLevel: 'YELLOW',
        checkedInAt: minutesBefore(70),
      }),
      waiting({
        id: 'sin-color',
        triageLevel: null,
        checkedInAt: minutesBefore(60),
      }),
      waiting({
        id: 'naranja',
        triageLevel: 'ORANGE',
        checkedInAt: minutesBefore(50),
      }),
      waiting({
        id: 'rojo',
        triageLevel: 'RED',
        checkedInAt: minutesBefore(1),
      }),
    ];
    expect(sorted(rows)).toEqual([
      'rojo',
      'naranja',
      'sin-color',
      'amarillo',
      'verde',
      'azul',
    ]);
  });

  it('dentro del mismo color pasa primero quien llegó antes, tenga cita o no', () => {
    const rows = [
      waiting({
        id: 'con-cita-tarde',
        triageLevel: 'GREEN',
        checkedInAt: minutesBefore(3),
        startsAt: minutesBefore(60),
      }),
      waiting({
        id: 'sin-cita-antes',
        triageLevel: 'GREEN',
        checkedInAt: minutesBefore(20),
      }),
    ];
    expect(sorted(rows)).toEqual(['sin-cita-antes', 'con-cita-tarde']);
  });

  it('los que esperan van antes que los demás, y los demás por la hora de su cita (AG-133)', () => {
    const rows = [
      waiting({
        id: 'atendido',
        waiting: false,
        triageLevel: 'RED',
        startsAt: minutesBefore(120),
      }),
      waiting({
        id: 'por-llegar',
        waiting: false,
        checkedInAt: null,
        startsAt: minutesBefore(-30),
      }),
      waiting({ id: 'espera-azul', triageLevel: 'BLUE' }),
    ];
    expect(sorted(rows)).toEqual(['espera-azul', 'atendido', 'por-llegar']);
  });

  it('a igualdad de todo, el identificador da un orden estable entre dos lecturas', () => {
    const at = minutesBefore(10);
    const rows = [
      waiting({ id: 'b', triageLevel: 'GREEN', checkedInAt: at }),
      waiting({ id: 'a', triageLevel: 'GREEN', checkedInAt: at }),
    ];
    expect(sorted(rows)).toEqual(['a', 'b']);
  });
});

describe('AG-195 quién sigue esperando al médico', () => {
  it('en sala, en preparación y listo esperan', () => {
    for (const subjectStatus of ['ARRIVED', 'IN_PREPARATION', 'READY']) {
      expect(isWaitingForDoctor({ status: 'CHECKED_IN', subjectStatus })).toBe(
        true,
      );
    }
  });

  it('quien ya está con el médico, salió o aún no llega, no', () => {
    expect(
      isWaitingForDoctor({
        status: 'IN_PROGRESS',
        subjectStatus: 'RECEIVING_CARE',
      }),
    ).toBe(false);
    expect(
      isWaitingForDoctor({ status: 'CHECKED_IN', subjectStatus: 'ON_LEAVE' }),
    ).toBe(false);
    expect(isWaitingForDoctor({ status: 'BOOKED', subjectStatus: null })).toBe(
      false,
    );
  });
});

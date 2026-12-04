import { describe, expect, it } from 'vitest';

import { Cedula } from '../../src/shared/domain/value-objects/cedula.vo.ts';
import { planPatients as planEvaluationPatients } from '../evaluation/plan.mts';
import { addDays, clinicalDateOf, isoWeekdayOf } from '../evaluation/plan.mts';

import {
  DEMO_PATIENTS,
  MAX_DEMO_DAYS,
  planDay,
  planDemoPatients,
  planToday,
  slotsOf,
  type ScheduleRule,
} from './plan.mts';

/**
 * The demo seed's plan (planes/feat-semilla-demo.md, tarea 2), as data. Every
 * instant derives from the real clock moved, never from a written date.
 */
const NOW = new Date();
const TODAY = clinicalDateOf(NOW);
const DAY_MS = 86_400_000;

/** Two practitioners as the development seed leaves them: Norte all day, Sur at night. */
const RULES: ScheduleRule[] = [1, 2, 3, 4, 5, 6].flatMap((weekday) => [
  { practitionerId: 'p1', siteId: 'norte', weekday, startMinute: 480, endMinute: 720 }, // prettier-ignore
  { practitionerId: 'p1', siteId: 'norte', weekday, startMinute: 840, endMinute: 1080 }, // prettier-ignore
  { practitionerId: 'p2', siteId: 'norte', weekday, startMinute: 480, endMinute: 720 }, // prettier-ignore
  { practitionerId: 'p2', siteId: 'sur', weekday, startMinute: 1080, endMinute: 1200 }, // prettier-ignore
]);

const pastDays = (n: number) =>
  Array.from({ length: n }, (_, i) => addDays(TODAY, -(i + 1)));

describe('plan de la semilla de demostración', () => {
  it('DEMO-1 doscientos pacientes con cédula válida, distinta y ajena a la de evaluación', () => {
    const patients = planDemoPatients(NOW);
    expect(patients).toHaveLength(DEMO_PATIENTS);
    const cedulas = patients.map((p) => p.cedula);
    expect(new Set(cedulas).size).toBe(DEMO_PATIENTS);
    for (const c of cedulas) expect(Cedula.isValid(c)).toBe(true);
    const evaluation = new Set(planEvaluationPatients(NOW).map((p) => p.cedula)); // prettier-ignore
    expect(cedulas.filter((c) => evaluation.has(c))).toEqual([]);
    // The board shows the given name and the first surname: never twice.
    const shown = patients.map((p) => `${p.givenName} ${p.familyName}`);
    expect(new Set(shown).size).toBe(DEMO_PATIENTS);
  });

  it('DEMO-1 perfiles y edades verosímiles: niños, embarazadas en edad fértil, crónicos adultos', () => {
    const patients = planDemoPatients(NOW);
    const ageOf = (birth: string) =>
      (NOW.getTime() - Date.parse(`${birth}T12:00:00-05:00`)) / (365.25 * DAY_MS); // prettier-ignore
    for (const p of patients) {
      const age = ageOf(p.birthDate);
      if (p.profile === 'NINO') expect(age).toBeLessThan(12);
      else expect(age).toBeGreaterThanOrEqual(12);
      if (p.profile === 'EMBARAZO') {
        expect(p.sex).toBe('FEMALE');
        expect(age).toBeGreaterThanOrEqual(18);
        expect(age).toBeLessThan(42);
      }
    }
    expect(new Set(patients.map((p) => p.profile)).size).toBe(8);
  });

  it('DEMO-2 los huecos salen de las reglas de horario, cada 20 minutos, nunca el domingo sin regla', () => {
    const monday = pastDays(14).find((d) => isoWeekdayOf(d) === 1)!;
    const slots = slotsOf(monday, RULES);
    // Norte: 12 + 12 (p1) + 12 (p2); Sur: 6 (p2).
    expect(slots).toHaveLength(42);
    expect(slots.filter((s) => s.siteId === 'sur')).toHaveLength(6);
    const sunday = pastDays(14).find((d) => isoWeekdayOf(d) === 7)!;
    expect(slotsOf(sunday, RULES)).toEqual([]);
  });

  it('DEMO-2 un día no se planifica en feriado, y el mismo día da siempre el mismo plan', () => {
    const patients = planDemoPatients(NOW);
    const day = pastDays(14).find((d) => isoWeekdayOf(d) === 3)!;
    const a = planDay(day, slotsOf(day, RULES), patients);
    const b = planDay(day, slotsOf(day, RULES), patients);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
    expect(planDay(day, slotsOf(day, RULES), patients, new Set([day]))).toEqual([]); // prettier-ignore
  });

  it('DEMO-2 en cuatro meses hay de todo: desenlaces, pagadores, formas de pago y extras', () => {
    const patients = planDemoPatients(NOW);
    const visits = pastDays(120).flatMap((d) =>
      planDay(d, slotsOf(d, RULES), patients),
    );
    expect(visits.length).toBeGreaterThan(400);
    const kinds = (f: (v: (typeof visits)[number]) => string) =>
      new Set(visits.map(f));
    expect(kinds((v) => v.outcome)).toEqual(
      new Set([
        'ATTENDED',
        'LATE',
        'NO_SHOW',
        'CANCELLED',
        'LEFT',
        'INTERRUPTED',
      ]),
    );
    expect(kinds((v) => v.payer)).toEqual(
      new Set(['PARTICULAR', 'INSURER', 'AGREEMENT', 'PUBLIC']),
    );
    expect(kinds((v) => v.payment)).toEqual(
      new Set(['CASH', 'CARD', 'TRANSFER', 'PARTIAL', 'OWED', 'PAID_LATER']),
    );
    expect(visits.some((v) => v.referral)).toBe(true);
    expect(visits.some((v) => v.creditNote)).toBe(true);
    // Most visits happen: the reports must not look like a failing clinic.
    const attended = visits.filter((v) => ['ATTENDED', 'LATE'].includes(v.outcome)); // prettier-ignore
    expect(attended.length / visits.length).toBeGreaterThan(0.75);
    // No patient twice the same day, and no slot twice.
    for (const d of pastDays(120)) {
      const day = visits.filter((v) => clinicalDateOf(v.at) === d);
      expect(new Set(day.map((v) => v.patient)).size).toBe(day.length);
      expect(new Set(day.map((v) => `${v.practitionerId}${v.at.getTime()}`)).size).toBe(day.length); // prettier-ignore
    }
  });

  it('DEMO-3 hoy, a media mañana, cubre todos los estados del tablero', () => {
    const tuesday = addDays(TODAY, 7 - isoWeekdayOf(TODAY) + 2);
    const midMorning = new Date(`${tuesday}T10:30:00-05:00`);
    const today = planToday(midMorning, slotsOf(tuesday, RULES), planDemoPatients(NOW)); // prettier-ignore
    expect(new Set(today.map((a) => a.state))).toEqual(
      new Set(['COMPLETED', 'TO_CASHIER', 'NO_SHOW', 'CANCELLED', 'IN_CONSULTATION', 'IN_PREPARATION', 'WAITING', 'CONFIRMED', 'BOOKED']), // prettier-ignore
    );
    // What already happened is in the past; what is coming, in the future.
    for (const a of today) {
      if (['COMPLETED', 'TO_CASHIER', 'NO_SHOW'].includes(a.state)) {
        expect(a.at.getTime()).toBeLessThan(midMorning.getTime());
      }
      if (['CONFIRMED', 'BOOKED'].includes(a.state)) {
        expect(a.at.getTime()).toBeGreaterThan(midMorning.getTime());
      }
    }
    const waiting = today.filter((a) => a.state === 'WAITING');
    expect(new Set(waiting.map((a) => a.triage))).toEqual(new Set(['RED', 'YELLOW', 'GREEN'])); // prettier-ignore
    expect(today.some((a) => a.boardNote)).toBe(true);
  });

  it('DEMO-2 en el pasado más hondo nadie se atiende antes de nacer ni con menos de un año', () => {
    const patients = planDemoPatients(NOW);
    const visits = pastDays(MAX_DEMO_DAYS).flatMap((d) => planDay(d, slotsOf(d, RULES), patients)); // prettier-ignore
    expect(visits.length).toBeGreaterThan(0);
    for (const v of visits) {
      const birth = Date.parse(
        `${patients[v.patient]!.birthDate}T00:00:00-05:00`,
      );
      expect(v.at.getTime() - birth).toBeGreaterThan(365 * DAY_MS);
    }
  });

  it('DEMO-3 en feriado el tablero de hoy queda vacío', () => {
    const tuesday = addDays(TODAY, 7 - isoWeekdayOf(TODAY) + 2);
    const midMorning = new Date(`${tuesday}T10:30:00-05:00`);
    const slots = slotsOf(tuesday, RULES);
    expect(planToday(midMorning, slots, planDemoPatients(NOW)).length).toBeGreaterThan(0); // prettier-ignore
    expect(planToday(midMorning, slots, planDemoPatients(NOW), new Set([tuesday]))).toEqual([]); // prettier-ignore
  });

  it('DEMO-3 hoy antes de abrir, la sala y la consulta se llenan con quien llegó temprano', () => {
    const tuesday = addDays(TODAY, 7 - isoWeekdayOf(TODAY) + 2);
    const early = new Date(`${tuesday}T07:00:00-05:00`);
    const today = planToday(early, slotsOf(tuesday, RULES), planDemoPatients(NOW)); // prettier-ignore
    const states = new Set(today.map((a) => a.state));
    for (const s of [
      'IN_CONSULTATION',
      'IN_PREPARATION',
      'WAITING',
      'BOOKED',
    ]) {
      expect(states.has(s as never)).toBe(true);
    }
    expect(states.has('COMPLETED')).toBe(false);
  });
});

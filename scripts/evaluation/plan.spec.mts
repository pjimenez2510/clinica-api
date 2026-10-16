import { describe, expect, it } from 'vitest';

import {
  addDays as addClinicalDays,
  clinicalDateOf,
  isoWeekdayOf,
  wallClockOf,
} from '../../src/shared/domain/clinic-time.ts';
import { Cedula } from '../../src/shared/domain/value-objects/cedula.vo.ts';

import * as plan from './plan.mts';
import { planAgenda, planPatients, planVisits, setHolidays } from './plan.mts';

// The plan derives every instant from the `now` it is given; these are the
// real clock and the real clock moved, never a written date.
const NOW = new Date();
const NOWS = [0, 1, 2, 3, 4, 5, 6].map((d) => new Date(NOW.getTime() + d * 86_400_000 + d * 3 * 3_600_000)); // prettier-ignore

describe('evaluation plan', () => {
  it.each(NOWS)(
    'DATA-EVAL-3 its Guayaquil dates agree with clinic-time (%s)',
    (now) => {
      const date = clinicalDateOf(now);
      expect(plan.clinicalDateOf(now)).toBe(date);
      expect(plan.addDays(date, 40)).toBe(addClinicalDays(date, 40));
      expect(plan.isoWeekdayOf(date)).toBe(isoWeekdayOf(date));
    },
  );

  it('DATA-EVAL-2 forty patients, every cédula valid and distinct', () => {
    const patients = planPatients(NOW);
    expect(patients).toHaveLength(40);
    for (const p of patients)
      expect(() => Cedula.create(p.cedula)).not.toThrow();
    expect(new Set(patients.map((p) => p.cedula)).size).toBe(40);
    // Every chart states its allergies: some recorded, the rest «no refiere».
    expect(
      patients.filter((p) => p.allergies !== null).length,
    ).toBeGreaterThanOrEqual(3);
    for (const p of patients)
      expect(p.allergies === null || p.allergies.length > 0).toBe(true);
  });

  it.each(NOWS)('DATA-EVAL-3 past visits: open day and hour, after birth, before now, one at a time (%s)', (now) => {
    const patients = planPatients(now);
    const visits = planVisits(patients, now);
    expect(visits.length).toBeGreaterThanOrEqual(130);
    const seen = new Set<number>();
    for (const v of visits) {
      expect(v.at.getTime()).toBeLessThan(now.getTime() - 6 * 86_400_000);
      expect(v.at.getTime()).toBeGreaterThan(now.getTime() - 366 * 86_400_000);
      expect(isoWeekdayOf(clinicalDateOf(v.at))).not.toBe(7);
      const { hour } = wallClockOf(v.at);
      expect(hour >= 8 && hour < 12 || hour >= 14 && hour < 18).toBe(true);
      expect(clinicalDateOf(v.at) > patients[v.patient]!.birthDate).toBe(true);
      expect(seen.has(v.at.getTime())).toBe(false);
      seen.add(v.at.getTime());
    }
    // Catalogues published nine months ago bound the history; still 2–6 visits.
    const earliest = plan.addDays(plan.clinicalDateOf(now), -280);
    const bounded = planVisits(patients, now, earliest);
    expect(bounded.length).toBe(visits.length);
    for (const v of bounded) expect(plan.clinicalDateOf(v.at) >= earliest).toBe(true);
    // Nobody is seen on a holiday.
    const holidays = [...new Set(visits.map((v) => plan.clinicalDateOf(v.at)))].slice(0, 5);
    setHolidays(holidays);
    const open = planVisits(patients, now);
    setHolidays([]);
    for (const v of open) expect(holidays).not.toContain(plan.clinicalDateOf(v.at));
    // Every patient keeps 2–6 visits.
    for (const p of patients) {
      const n = visits.filter((v) => v.patient === p.index).length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(6);
    }
  }); // prettier-ignore

  it.each(NOWS)('DATA-EVAL-4 agenda: attended only in the past, nobody twice at once, a week ahead (%s)', (now) => {
    const appointments = planAgenda(planPatients(now), now);
    for (const a of appointments) {
      if (a.state === 'FULFILLED') expect(a.at.getTime()).toBeLessThan(now.getTime());
      expect(isoWeekdayOf(clinicalDateOf(a.at))).not.toBe(7);
    }
    const perDay = new Set(appointments.map((a) => `${clinicalDateOf(a.at)} ${a.patient}`));
    expect(perDay.size).toBe(appointments.length);
    expect(appointments.filter((a) => a.at.getTime() > now.getTime()).length).toBeGreaterThanOrEqual(25);
    if (isoWeekdayOf(clinicalDateOf(now)) !== 7) {
      expect(appointments.filter((a) => a.state === 'CHECKED_IN')).toHaveLength(1);
      expect(appointments.filter((a) => a.state === 'IN_PREPARATION')).toHaveLength(1);
    }
  }); // prettier-ignore
});

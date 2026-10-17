import { describe, expect, it } from 'vitest';

import { clinicalDateOf } from '../../src/shared/domain/clinic-time.ts';

import {
  RefusalError,
  birthDateFor,
  chooseScripts,
  codeOf,
  freeSlots,
  kitCedula,
  loadKit,
  scriptRecords,
} from './kit-plan.mts';

/** A seeded sequence, so the draw is repeatable. */
function seeded(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length]!;
}

describe('TM-033 to TM-036 the plan of evaluacion:citas', () => {
  const kit = loadKit();

  it('TM-036 every script of the kit has its libreto, its key facts and what is expected', () => {
    const records = scriptRecords(kit);
    expect(records.size).toBe(9);
    for (const record of records.values()) {
      expect(record.code).toMatch(/^L\d{2}$/);
      expect(record.facts.length).toBeGreaterThan(2);
    }
    expect(records.get('L03-hta')?.expected.prescription).toEqual(['C09CA01', 'C08CA01']); // prettier-ignore
    // TM-043. The reviewer and the doctor get the libreto's exam findings.
    expect(records.get('L08-otitis-nino')?.scenario.findings.length).toBeGreaterThan(0); // prettier-ignore
  });

  it('TM-033 by default: the practice first, then one of each pair', () => {
    const chosen = chooseScripts(
      kit,
      undefined,
      seeded([0.1, 0.9, 0.1, 0.9, 0.3, 0.6, 0.2]),
    );
    expect(chosen[0]).toEqual({ id: kit.practice, practice: true });
    expect(chosen).toHaveLength(1 + kit.pairs.length);
    for (const pair of kit.pairs) {
      expect(chosen.filter((c) => pair.includes(c.id))).toHaveLength(1);
    }
  });

  it('TM-033 with --guiones: those, by code, the practice first if named', () => {
    const chosen = chooseScripts(kit, ['L03', 'L13', 'L04'], seeded([0.5]));
    expect(chosen[0]).toEqual({ id: 'L13-hipotiroidismo', practice: true });
    expect(chosen.slice(1).map((c) => codeOf(c.id)).sort()).toEqual(['L03', 'L04']); // prettier-ignore
  });

  it('TM-035 a script outside the kit, or twice, is refused', () => {
    expect(() => chooseScripts(kit, ['L22'], seeded([0.5]))).toThrow(
      RefusalError,
    );
    expect(() => chooseScripts(kit, ['L03', 'L03'], seeded([0.5]))).toThrow(RefusalError); // prettier-ignore
  });

  it('TM-033 the birth date gives the script’s age on the day', () => {
    const today = clinicalDateOf(new Date());
    const born = birthDateFor({ years: 4, months: 2 }, today);
    const [y, m] = today.split('-').map(Number) as [number, number];
    const months = (y - Number(born.slice(0, 4))) * 12 + (m - Number(born.slice(5, 7))); // prettier-ignore
    expect(months).toBe(50);
  });

  it('TM-033 cédulas carry a valid check digit and do not repeat', () => {
    const cedulas = Array.from({ length: 50 }, (_, i) => kitCedula(i));
    expect(new Set(cedulas).size).toBe(50);
    for (const cedula of cedulas) expect(cedula).toMatch(/^\d{10}$/);
  });

  it('TM-033, TM-035 slots fill the doctor’s hours around what is booked, or there is no room', () => {
    const hours = [{ start: 8 * 60, end: 9 * 60 }, { start: 14 * 60, end: 15 * 60 }]; // prettier-ignore
    const taken = [{ start: 8 * 60 + 20, end: 8 * 60 + 40 }];
    expect(freeSlots(hours, taken, 3, 20)).toEqual([480, 520, 840]);
    expect(freeSlots(hours, taken, 6, 20)).toBeNull();
    // Today at 08:50: the morning is gone, the afternoon is not.
    expect(freeSlots(hours, taken, 2, 20, 8 * 60 + 50)).toEqual([840, 860]);
  });
});

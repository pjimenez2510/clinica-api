import { afterEach, describe, expect, it } from 'vitest';

import { installMovableClock } from './movable-clock.mts';

const HOUR = 3_600_000;

describe('movable clock (evaluation seed)', () => {
  let clock: ReturnType<typeof installMovableClock> | undefined;
  afterEach(() => clock?.uninstall());

  it('DATA-EVAL-1 moves new Date() and Date.now() to the chosen instant and lets time flow', () => {
    const realNow = Date.now();
    clock = installMovableClock();
    const target = new Date(realNow - 200 * 24 * HOUR);
    clock.moveTo(target);

    expect(Math.abs(Date.now() - target.getTime())).toBeLessThan(1_000);
    expect(Math.abs(new Date().getTime() - target.getTime())).toBeLessThan(
      1_000,
    );
    // Explicit instants are untouched.
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date('2020-01-01T00:00:00Z').toISOString()).toBe(
      '2020-01-01T00:00:00.000Z',
    );
  });

  it('DATA-EVAL-1 keeps instanceof, constructor and Date() without new', () => {
    clock = installMovableClock();
    clock.moveTo(new Date(Date.now() - HOUR));
    const value = new Date();
    expect(value).toBeInstanceOf(Date);
    expect(value.constructor).toBe(Date);
    expect(typeof (Date as unknown as () => string)()).toBe('string');
    expect(Date.UTC(2020, 0, 1)).toBe(1_577_836_800_000);
  });

  it('DATA-EVAL-1 control: reset and uninstall return to real time', () => {
    const before = Date.now();
    clock = installMovableClock();
    clock.moveTo(new Date(before - 1_000 * HOUR));
    clock.reset();
    expect(Math.abs(Date.now() - before)).toBeLessThan(1_000);
    clock.moveTo(new Date(before - 1_000 * HOUR));
    clock.uninstall();
    clock = undefined;
    expect(Math.abs(Date.now() - before)).toBeLessThan(1_000);
  });
});

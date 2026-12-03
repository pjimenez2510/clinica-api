import { describe, expect, it } from 'vitest';

import {
  WallClockTime,
  atWallClock,
  clinicalDateOf,
} from '../domain/clinic-time';
import type { ClinicalDate } from '../domain/clinic-time';
import {
  ALLERGIES_NOT_RECORDED,
  allergyHistoryOf,
  allergyRecordFromJson,
  allergyRecordToJson,
} from './allergy-history';

/**
 * PR-117, DOC-116 (D-157). The one sentence the receta says about allergies,
 * on the screen and on the paper.
 */

/** A day derived from the clock, never written by hand. */
function today(): ClinicalDate {
  return clinicalDateOf(new Date());
}

/** `YYYY-MM-DD` as the paper prints it. */
function printed(date: ClinicalDate): string {
  return date.split('-').reverse().join('/');
}

describe('allergyHistoryOf', () => {
  it('PR-133 marca «(sin confirmar)» la alergia sin confirmar y deja sin marca la confirmada', () => {
    expect(
      allergyHistoryOf(
        [
          { substanceText: 'Sulfas', unconfirmed: true },
          { substanceText: 'Látex', unconfirmed: false },
        ],
        null,
      ),
    ).toBe('Sulfas (sin confirmar), Látex');
    // Control: confirmada sola, sin marca.
    expect(
      allergyHistoryOf([{ substanceText: 'Látex', unconfirmed: false }], null),
    ).toBe('Látex');
  });

  it('PR-117 DOC-116 con alergias las nombra, y la afirmación no cuenta', () => {
    const assertedAt = atWallClock(today(), WallClockTime.of(9, 0));
    expect(
      allergyHistoryOf(
        [
          { substanceText: 'Penicilina', unconfirmed: false },
          { substanceText: 'Látex', unconfirmed: false },
        ],
        {
          assertedByName: 'Ana Pérez',
          assertedAt,
        },
      ),
    ).toBe('Penicilina, Látex');
  });

  it('PR-117 DOC-116 sin alergias ni afirmación pide que se pregunte', () => {
    expect(allergyHistoryOf([], null)).toBe(
      'No registradas: pregunte al paciente',
    );
    expect(ALLERGIES_NOT_RECORDED).toBe('No registradas: pregunte al paciente');
  });

  it('PR-117 DOC-116 con la afirmación en pie dice quién y cuándo', () => {
    const day = today();
    const assertedAt = atWallClock(day, WallClockTime.of(9, 15));
    expect(
      allergyHistoryOf([], { assertedByName: 'Ana Pérez', assertedAt }),
    ).toBe(`Sin alergias conocidas (Ana Pérez, ${printed(day)})`);
  });

  it('PR-117 la fecha es la de Ecuador: a las 21:00 de Guayaquil sigue siendo ese día', () => {
    const day = today();
    const assertedAt = atWallClock(day, WallClockTime.of(21, 30));
    // In UTC that instant is already the next day: the positive control.
    expect(assertedAt.toISOString().slice(0, 10)).not.toBe(day);
    expect(
      allergyHistoryOf([], { assertedByName: 'Ana Pérez', assertedAt }),
    ).toBe(`Sin alergias conocidas (Ana Pérez, ${printed(day)})`);
  });

  it('PR-117 sin nombre de quien lo afirmó no dice «sin alergias»', () => {
    const assertedAt = atWallClock(today(), WallClockTime.of(9, 0));
    expect(allergyHistoryOf([], { assertedByName: '  ', assertedAt })).toBe(
      ALLERGIES_NOT_RECORDED,
    );
  });
});

describe('PR-136, PR-137 la copia de las alergias que guarda la receta al emitirse', () => {
  it('PR-136 ida y vuelta: las alergias con su marca y la afirmación con quién y cuándo', () => {
    const assertedAt = new Date();
    const withAllergies = {
      allergies: [
        { substanceText: 'Sulfas', unconfirmed: true },
        { substanceText: 'Látex', unconfirmed: false },
      ],
      noKnownAllergies: null,
    };
    const stored = JSON.parse(
      JSON.stringify(allergyRecordToJson(withAllergies)),
    );
    expect(allergyRecordFromJson(stored)).toEqual(withAllergies);
    expect(allergyHistoryOf(withAllergies.allergies, null)).toBe(
      'Sulfas (sin confirmar), Látex',
    );

    const unconfirmedNone = {
      allergies: [],
      noKnownAllergies: {
        assertedByName: 'Ana Villacís',
        assertedAt,
        unconfirmed: true,
      },
    };
    const back = allergyRecordFromJson(
      JSON.parse(JSON.stringify(allergyRecordToJson(unconfirmedNone))),
    );
    expect(back).toEqual(unconfirmedNone);
    // Confirmed: no key, as `toStandingAllergyAbsence` gives it.
    const confirmedNone = {
      allergies: [],
      noKnownAllergies: { assertedByName: 'Ana Villacís', assertedAt },
    };
    expect(
      allergyRecordFromJson(
        JSON.parse(JSON.stringify(allergyRecordToJson(confirmedNone))),
      ),
    ).toEqual(confirmedNone);
  });

  it('PR-137 sin copia —borrador o emitida antes de PR-136— no hay registro', () => {
    expect(allergyRecordFromJson(null)).toBeNull();
    expect(allergyRecordFromJson([])).toBeNull();
    expect(allergyRecordFromJson({ noKnownAllergies: null })).toBeNull();
  });

  it('PR-137 una entrada sin forma no se adivina', () => {
    expect(
      allergyRecordFromJson({
        allergies: [{ substanceText: 'Sulfas' }, { nope: 1 }, 'x'],
        noKnownAllergies: { assertedByName: 'Ana', assertedAt: 'no es fecha' },
      }),
    ).toEqual({
      allergies: [{ substanceText: 'Sulfas', unconfirmed: false }],
      noKnownAllergies: null,
    });
  });
});

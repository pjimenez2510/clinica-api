import { describe, expect, it } from 'vitest';

import {
  addDays,
  atWallClock,
  clinicalDateOf,
  WallClockTime,
} from '../../../shared/domain/clinic-time';

import {
  appointmentControlLine,
  controlLines,
  planControlLines,
  saysADay,
} from './sheet-control';

const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']; // prettier-ignore

/** «DD/MM/AAAA» of a clinical date, written the long way round. */
const printed = (date: string) => date.split('-').reverse().join('/');

describe('AS-574 the line of the booked control appointment', () => {
  const today = clinicalDateOf(new Date());

  it('AS-574 says the weekday, the date and the time in Guayaquil, also past midnight UTC', () => {
    // 20:45 in Guayaquil is 01:45 of the next day in UTC.
    const day = addDays(today, 12);
    const at = atWallClock(day, WallClockTime.of(20, 45, 0));
    expect(at.toISOString().slice(0, 10)).not.toBe(day);
    const weekday =
      WEEKDAYS[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7];
    expect(appointmentControlLine(at)).toBe(
      `Su cita de control es el ${weekday} ${printed(day)} a las 20:45.`,
    );
  });

  it('AS-574 writes the hour with two digits', () => {
    const day = addDays(today, 3);
    const at = atWallClock(day, WallClockTime.of(8, 5, 0));
    expect(appointmentControlLine(at)).toMatch(/ a las 08:05\.$/u);
  });
});

describe('AS-574 the Plan sentences that say the control date, as written', () => {
  it('AS-574 copies the sentence that names the control and says a date, whole and in its order', () => {
    const plan = [
      'Paracetamol si hay fiebre. Control el 15/11/2026 en ayunas.', // fecha-fija: dato del texto
      'Traer exámenes. Regrese el lunes 17 de noviembre con la ecografía.',
    ].join('\n');
    expect(planControlLines(plan)).toEqual([
      'Control el 15/11/2026 en ayunas.', // fecha-fija: dato del texto
      'Regrese el lunes 17 de noviembre con la ecografía.',
    ]);
  });

  it.each([
    [
      'a sentence with a date that names no control',
      'FUM el 01/10/2026. Reposo.',
    ], // fecha-fija: dato del texto
    ['a control said as a span, which the model keeps', 'Control en 15 días.'],
    ['a control with no date', 'Control con resultados de laboratorio.'],
    ['an empty Plan', ''],
  ])('AS-574 copies nothing from %s', (_, plan) => {
    expect(planControlLines(plan)).toEqual([]);
  });

  it('AS-574 a month or a weekday alone is a date of control too', () => {
    expect(planControlLines('Cita de control en diciembre.')).toEqual(['Cita de control en diciembre.']); // prettier-ignore
    expect(planControlLines('Vuelva el viernes a revisión.')).toEqual(['Vuelva el viernes a revisión.']); // prettier-ignore
  });
});

describe('AS-574 what the sheet says of the control date', () => {
  const plan = 'Control el 15/11/2026 en ayunas.'; // fecha-fija: dato del texto
  const at = atWallClock(addDays(clinicalDateOf(new Date()), 10), WallClockTime.of(9, 0, 0)); // prettier-ignore

  it('AS-574 the booked appointment wins over the Plan: one date on the paper', () => {
    expect(controlLines({ appointmentAt: at, plan })).toEqual([appointmentControlLine(at)]); // prettier-ignore
  });

  it('AS-574 without an appointment, the Plan as written', () => {
    expect(controlLines({ appointmentAt: null, plan })).toEqual([plan]);
  });

  it('AS-574 with neither, no line: the sheet invents no date', () => {
    expect(controlLines({ appointmentAt: null, plan: 'Control en 15 días.' })).toEqual([]); // prettier-ignore
  });
});

describe('AS-574 a sentence that says a day', () => {
  it.each([
    'Regrese a control en noviembre.',
    'Regrese el lunes.',
    'Regrese a control el 15/11/2026.', // fecha-fija: dato del texto
    'Vuelva el 15 de noviembre.',
    'Regrese a control en nov.',
  ])('AS-574 «%s» says one', (text) => {
    expect(saysADay(text)).toBe(true);
  });

  it.each([
    'Regrese en 15 días.',
    'Vuelva a control en una semana.',
    'Regrese a control en ayunas.',
  ])('AS-574 «%s» does not', (text) => {
    expect(saysADay(text)).toBe(false);
  });
});

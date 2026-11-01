import { describe, expect, it } from 'vitest';

import {
  addDays,
  atWallClock,
  clinicalDateOf,
  WallClockTime,
} from '../../../shared/domain/clinic-time';

import {
  appointmentLine,
  controlLines,
  planControlLines,
  saysADay,
} from './sheet-control';

const WEEKDAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo']; // prettier-ignore

/** «DD/MM/AAAA» of a clinical date, written the long way round. */
const printed = (date: string) => date.split('-').reverse().join('/');

describe('AS-574 the line of the next booked appointment', () => {
  const today = clinicalDateOf(new Date());

  it('AS-574 says the weekday, the date and the time in Guayaquil, also past midnight UTC', () => {
    // 20:45 in Guayaquil is 01:45 of the next day in UTC.
    const day = addDays(today, 12);
    const at = atWallClock(day, WallClockTime.of(20, 45, 0));
    expect(at.toISOString().slice(0, 10)).not.toBe(day);
    const weekday =
      WEEKDAYS[(new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7];
    expect(appointmentLine(at)).toBe(
      `Su próxima cita es el ${weekday} ${printed(day)} a las 20:45.`,
    );
  });

  it('AS-574 writes the hour with two digits', () => {
    const day = addDays(today, 3);
    const at = atWallClock(day, WallClockTime.of(8, 5, 0));
    expect(appointmentLine(at)).toMatch(/ a las 08:05\.$/u);
  });
});

describe('AS-574 the Plan sentences that say the control date, as written', () => {
  const today = clinicalDateOf(new Date());
  const ahead = printed(addDays(today, 20));
  const past = printed(addDays(today, -15));

  it('AS-574 copies the sentence that names the control and says a date, whole and in its order', () => {
    const plan = [
      `Paracetamol si hay fiebre. Control el ${ahead} en ayunas.`,
      'Traer exámenes. Regrese el lunes 17 de noviembre con la ecografía.',
    ].join('\n');
    expect(planControlLines(plan, today)).toEqual([
      `Control el ${ahead} en ayunas.`,
      'Regrese el lunes 17 de noviembre con la ecografía.',
    ]);
  });

  it.each([
    ['a sentence with a date that names no control', `FUM el ${past}. Reposo.`],
    // Clinical review I2: what is not a coming back.
    ['a measurement to take at home', 'Control de glicemia capilar lunes, miércoles y viernes.'], // prettier-ignore
    ['going back to work', 'Puede volver a trabajar el lunes.'],
    ['going back to school', 'No regresar al colegio hasta el lunes.'],
    ['a control that is not needed', 'No requiere control el lunes, alta.'],
    ['a control said as a span, which the model keeps', 'Control en 15 días.'],
    ['a control said as a range of hours', 'Control en 48-72 horas.'],
    ['a control with no date', 'Control con resultados de laboratorio.'],
    ['an empty Plan', ''],
  ])('AS-574 copies nothing from %s', (_, plan) => {
    expect(planControlLines(plan, today)).toEqual([]);
  });

  it('AS-574 a control whose date already passed is not copied (control: one ahead is)', () => {
    expect(planControlLines(`Control el ${past}.`, today)).toEqual([]);
    expect(planControlLines(`Control el ${ahead}.`, today)).toEqual([`Control el ${ahead}.`]); // prettier-ignore
  });

  it.each([
    ['Próxima consulta el {d}.', 'Próxima consulta el {d}.'],
    ['Seguimiento el {d}.', 'Seguimiento el {d}.'],
    [
      'Reposo. Control con el Dr. Pérez el {d}.',
      'Control con el Dr. Pérez el {d}.',
    ],
    [
      'Control el {d} a las 8 a. m. en ayunas, traer exámenes.',
      'Control el {d} a las 8 a. m. en ayunas, traer exámenes.',
    ],
    ['Retorno el {d}.', 'Retorno el {d}.'],
  ])('AS-574 «%s» is copied whole (clinical review G1)', (plan, copied) => {
    expect(planControlLines(plan.replace('{d}', ahead), today)).toEqual([copied.replace('{d}', ahead)]); // prettier-ignore
  });

  it('AS-574 a list mark is not copied', () => {
    expect(planControlLines(`- Reposo.\n- Control el ${ahead}.`, today)).toEqual([`Control el ${ahead}.`]); // prettier-ignore
  });

  it('AS-574 an abbreviated month does not cut the sentence', () => {
    expect(planControlLines('Control el 20 de nov. en ayunas.', today)).toEqual(['Control el 20 de nov. en ayunas.']); // prettier-ignore
  });

  it('AS-574 a month or a weekday alone is a date of control too', () => {
    expect(planControlLines('Cita de control en diciembre.', today)).toEqual(['Cita de control en diciembre.']); // prettier-ignore
    expect(planControlLines('Vuelva el viernes a revisión.', today)).toEqual(['Vuelva el viernes a revisión.']); // prettier-ignore
  });
});

describe('AS-574 what the sheet says of the control date', () => {
  const today = clinicalDateOf(new Date());
  const plan = `Control el ${printed(addDays(today, 20))} en ayunas.`;
  const at = atWallClock(addDays(today, 10), WallClockTime.of(9, 0, 0));

  it('AS-574 the booked appointment wins over the Plan: one date on the paper', () => {
    expect(controlLines({ appointmentAt: at, plan, today })).toEqual([appointmentLine(at)]); // prettier-ignore
  });

  it('AS-574 without an appointment, the Plan as written', () => {
    expect(controlLines({ appointmentAt: null, plan, today })).toEqual([plan]);
  });

  it('AS-574 with neither, no line: the sheet invents no date', () => {
    expect(controlLines({ appointmentAt: null, plan: 'Control en 15 días.', today })).toEqual([]); // prettier-ignore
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

  it('AS-574 a day and month without the year, after «el», says one', () => {
    expect(saysADay('Regrese el 20/11.')).toBe(true);
  });

  it.each([
    'Regrese en 15 días.',
    'Vuelva a control en una semana.',
    'Regrese a control en ayunas.',
    // Code review I1: a range or a scale is no date (as AS-558 says).
    'Regrese a control en 48-72 horas.',
    'Regrese en 2-3 semanas.',
    'Vuelva en 7-10 días.',
    'Vuelva si el dolor pasa de 7/10.',
  ])('AS-574 «%s» does not', (text) => {
    expect(saysADay(text)).toBe(false);
  });
});

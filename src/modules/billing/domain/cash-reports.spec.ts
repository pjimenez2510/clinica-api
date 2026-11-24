import { describe, expect, it } from 'vitest';

import {
  addDays,
  atWallClock,
  clinicalDateOf,
  WallClockTime,
} from '../../../shared/domain/clinic-time';

import {
  ageBracketOf,
  buildCollections,
  buildReceivables,
  collectionsCsv,
  csvText,
  receivablesCsv,
  type PendingAccount,
} from './cash-reports';
import { ageDaysSince } from './account-age';
import { Money } from './money';

const today = clinicalDateOf(new Date());
const yesterday = addDays(today, -1);
const m = (value: string) => Money.parse(value);

describe('recaudación por día y medio de pago', () => {
  const methods = [
    { id: 'cash', name: 'Efectivo' },
    { id: 'card', name: 'Tarjeta' },
  ];

  it('BI-339 una fila por día con algo, de la más reciente a la más antigua: medios sin revertidos, revertido aparte, total y diferencias del día', () => {
    const report = buildCollections(
      {
        methods,
        cashiers: [],
        collected: [
          {
            day: yesterday,
            methodId: 'cash',
            cashierId: 'ana',
            unclosed: false,
            amount: m('20.00'),
          },
          {
            day: today,
            methodId: 'cash',
            cashierId: 'ana',
            unclosed: false,
            amount: m('35.00'),
          },
          {
            day: today,
            methodId: 'card',
            cashierId: 'ana',
            unclosed: false,
            amount: m('15.50'),
          },
        ],
        reversed: [{ day: today, amount: m('10.00'), count: 1 }],
        differences: [{ day: today, amount: m('-1.00'), shortCount: 1 }],
        attendedDays: 2,
        ownUnclosedExcluded: false,
      },
      today,
    );

    expect(report.days.map((row) => row.day)).toEqual([today, yesterday]);
    const first = report.days[0]!;
    expect(first.byMethod.map(String)).toEqual(['35.00', '15.50']);
    expect(first.reversed.toString()).toBe('10.00');
    expect(first.total.toString()).toBe('50.50');
    expect(first.closeDifference.toString()).toBe('-1.00');
    expect(report.days[1]!.byMethod.map(String)).toEqual(['20.00', '0.00']);
    expect(report.totals.byMethod.map(String)).toEqual(['55.00', '15.50']);
    expect(report.totals.total.toString()).toBe('70.50');
    expect(report.totals.closeDifference.toString()).toBe('-1.00');
  });

  it('BI-353 lo recaudado por cajero, de mayor a menor con el nombre como desempate, suma el total; cuenta los revertidos y los cierres con falta', () => {
    const report = buildCollections(
      {
        methods,
        cashiers: [
          { id: 'ana', name: 'Ana Ruiz' },
          { id: 'beto', name: 'Beto Paz' },
          { id: 'carla', name: 'Carla Vega' },
          { id: 'solo-cierre', name: 'Dora Sin Cobros' },
        ],
        collected: [
          {
            day: yesterday,
            methodId: 'cash',
            cashierId: 'carla',
            unclosed: false,
            amount: m('20.00'),
          },
          {
            day: today,
            methodId: 'cash',
            cashierId: 'beto',
            unclosed: false,
            amount: m('35.00'),
          },
          {
            day: today,
            methodId: 'card',
            cashierId: 'ana',
            unclosed: false,
            amount: m('15.00'),
          },
          {
            day: today,
            methodId: 'cash',
            cashierId: 'ana',
            unclosed: false,
            amount: m('20.00'),
          },
        ],
        reversed: [
          { day: today, amount: m('10.00'), count: 1 },
          { day: yesterday, amount: m('6.00'), count: 2 },
        ],
        differences: [
          { day: today, amount: m('-1.00'), shortCount: 1 },
          { day: yesterday, amount: m('3.00'), shortCount: 0 },
        ],
        attendedDays: 2,
        ownUnclosedExcluded: false,
      },
      today,
    );

    expect(
      report.byCashier.map((row) => [row.name, row.total.toString()]),
    ).toEqual([
      ['Ana Ruiz', '35.00'],
      ['Beto Paz', '35.00'],
      ['Carla Vega', '20.00'],
    ]);
    const sum = report.byCashier.reduce(
      (acc, row) => acc.plus(row.total),
      Money.ZERO,
    );
    expect(sum.toString()).toBe(report.totals.total.toString());
    expect(report.counts).toEqual({ reversed: 3, shortCloses: 1 });
  });

  it('BI-339 un día con sólo un cierre (o sólo un revertido) también es una fila', () => {
    const report = buildCollections(
      {
        methods,
        cashiers: [],
        collected: [],
        reversed: [{ day: yesterday, amount: m('4.00'), count: 1 }],
        differences: [{ day: today, amount: m('2.00'), shortCount: 0 }],
        attendedDays: 2,
        ownUnclosedExcluded: false,
      },
      today,
    );

    expect(report.days.map((row) => row.day)).toEqual([today, yesterday]);
    expect(report.days[0]!.total.toString()).toBe('0.00');
    expect(report.days[1]!.reversed.toString()).toBe('4.00');
  });

  it('BI-358 lo sin cerrar es la parte del total de cada día que ningún cierre tomó, de los medios del reporte, y suma en los totales', () => {
    const report = buildCollections(
      {
        methods,
        cashiers: [],
        collected: [
          { day: today, methodId: 'cash', cashierId: 'ana', unclosed: true, amount: m('12.00') }, // prettier-ignore
          { day: today, methodId: 'cash', cashierId: 'ana', unclosed: false, amount: m('8.00') }, // prettier-ignore
          { day: yesterday, methodId: 'card', cashierId: 'beto', unclosed: true, amount: m('5.00') }, // prettier-ignore
          // A method the report does not show is in no figure (BI-353).
          { day: today, methodId: 'gone', cashierId: 'ana', unclosed: true, amount: m('99.00') }, // prettier-ignore
        ],
        reversed: [],
        differences: [],
        attendedDays: 2,
        ownUnclosedExcluded: false,
      },
      today,
    );
    expect(report.days.map((row) => [row.day, row.total.toString(), row.unclosed.toString()])).toEqual([
      [today, '20.00', '12.00'],
      [yesterday, '5.00', '5.00'],
    ]); // prettier-ignore
    expect(report.totals.unclosed.toString()).toBe('17.00');
    expect(collectionsCsv(report).split('\r\n')[1]).toBe(`${today},20.00,0.00,0.00,20.00,12.00,0.00`); // prettier-ignore
  });

  it('BI-357 el promedio es el total entre los días de atención, al centavo; sin días, ninguno', () => {
    const facts = (attendedDays: number) => ({
      methods,
      cashiers: [],
      collected: [
        { day: yesterday, methodId: 'cash', cashierId: 'ana', unclosed: false, amount: m('100.00') }, // prettier-ignore
      ],
      reversed: [],
      differences: [],
      attendedDays,
      ownUnclosedExcluded: false,
    });
    // One day with payments, three days the site attended: 33.33, not 100.
    const report = buildCollections(facts(3), today);
    expect(report.attendedDays).toBe(3);
    expect(report.averagePerAttendedDay?.toString()).toBe('33.33');
    expect(buildCollections(facts(0), today).averagePerAttendedDay).toBeNull();
  });

  it('BI-357 D-366 §3: a las 09:00 de hoy, con cobros de hoy, el promedio es el de la medianoche; hoy sigue en el total y en su fila', () => {
    // The domain sees a day, not an instant: 09:00 or 23:00, today is today.
    // The hour belongs to the integration test, against the database.
    const now = today;
    const before = addDays(now, -1);
    const earlier = addDays(now, -2);
    const row = (day: typeof now, amount: string) => ({ day, methodId: 'cash', cashierId: 'ana', unclosed: false, amount: m(amount) }); // prettier-ignore
    const finished = [row(earlier, '30.00'), row(before, '90.00')];
    const facts = (collected: ReturnType<typeof row>[]) => ({
      methods,
      cashiers: [],
      collected,
      reversed: [],
      differences: [],
      // What the database counts: only the days before today (BI-357); the
      // integration test proves the query does.
      attendedDays: 2,
      ownUnclosedExcluded: false,
    });

    const midnight = buildCollections(facts(finished), now);
    const morning = buildCollections(facts([...finished, row(now, '15.00')]), now); // prettier-ignore
    expect(midnight.averagePerAttendedDay?.toString()).toBe('60.00');
    expect(morning.averagePerAttendedDay?.toString()).toBe('60.00');
    // Control: today is not hidden; it is in the total and has its row.
    expect(morning.totals.total.toString()).toBe('135.00');
    expect(morning.days[0]!.day).toBe(now);
  });

  it('BI-343 el CSV: cabecera fija con un medio por columna, punto decimal, una fila por día y el nombre de un medio neutralizado', () => {
    const csv = collectionsCsv(
      buildCollections(
        {
          methods: [...methods, { id: 'evil', name: '=HYPERLINK("x")' }],
          cashiers: [],
          collected: [
            {
              day: today,
              methodId: 'cash',
              cashierId: 'ana',
              unclosed: false,
              amount: m('35.00'),
            },
          ],
          reversed: [],
          differences: [{ day: today, amount: m('-1.00'), shortCount: 1 }],
          attendedDays: 1,
          ownUnclosedExcluded: false,
        },
        today,
      ),
    );

    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(
      `dia,Efectivo,Tarjeta,"'=HYPERLINK(""x"")",revertido,total,sin_cerrar,diferencias_cierre`,
    );
    // A negative amount is a number the system wrote: it is not neutralized.
    expect(lines[1]).toBe(`${today},35.00,0.00,0.00,0.00,35.00,0.00,-1.00`);
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

describe('csvText', () => {
  it('BI-343 una celda de texto que empieza por =, +, -, @, tabulador o retorno lleva un apóstrofo delante', () => {
    for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
      expect(csvText(`${lead}1+1`).replace(/^"|"$/g, '')).toMatch(/^'/);
    }
    // Control: ordinary text passes untouched; a comma or a quote is quoted.
    expect(csvText('Pérez Ñauta, Ana')).toBe('"Pérez Ñauta, Ana"');
    expect(csvText('Seguros "Andes"')).toBe('"Seguros ""Andes"""');
    expect(csvText('Efectivo')).toBe('Efectivo');
  });
});

describe('saldos pendientes por antigüedad', () => {
  const now = atWallClock(today, WallClockTime.of(21, 0));
  const opened = (days: number, hour = 10) =>
    atWallClock(addDays(today, -days), WallClockTime.of(hour, 0));
  /** An account opened and invoiced `days` ago, nothing left uninvoiced. */
  const invoiced = (days: number, owed: string) => ({
    openedAt: opened(days),
    invoices: [{ issuedAt: opened(days), owed: m(owed) }],
    uninvoiced: Money.ZERO,
  });

  it('BI-344 BI-345 la antigüedad es en días de Ecuador desde la apertura: a las 21:00 de Guayaquil sigue siendo hoy', () => {
    // 21:00 in Guayaquil is already tomorrow in UTC.
    expect(ageDaysSince(atWallClock(today, WallClockTime.of(8, 0)), now)).toBe(0); // prettier-ignore
    expect(ageDaysSince(opened(1, 21), atWallClock(today, WallClockTime.of(8, 0)))).toBe(1); // prettier-ignore
    expect(ageDaysSince(opened(45), now)).toBe(45);
  });

  it('BI-344 los tramos son 0–30, 31–60, 61–90 y más de 90', () => {
    expect([0, 30, 31, 60, 61, 90, 91, 400].map(ageBracketOf)).toEqual([
      'D0_30',
      'D0_30',
      'D31_60',
      'D31_60',
      'D61_90',
      'D61_90',
      'OVER_90',
      'OVER_90',
    ]);
  });

  it('BI-344 una fila por sede y por quien debe, con lo pendiente por tramos; de mayor total a menor, con el nombre como desempate', () => {
    const patient = (id: string, name: string): PendingAccount['debtor'] => ({
      kind: 'PATIENT',
      id,
      name,
      document: '1710034065',
    });
    const insurer: PendingAccount['debtor'] = {
      kind: 'PAYER',
      id: 'p-1',
      name: 'Seguros Andes',
      document: null,
    };
    const at = (siteId: string) => ({ siteId, siteName: siteId });
    const accounts: PendingAccount[] = [
      { ...at('norte'), debtor: insurer, payerKind: 'PRIVATE_INSURANCE', ...invoiced(31, '80.00') }, // prettier-ignore
      { ...at('norte'), debtor: insurer, payerKind: 'PRIVATE_INSURANCE', ...invoiced(30, '20.00') }, // prettier-ignore
      { ...at('norte'), debtor: insurer, payerKind: 'PRIVATE_INSURANCE', ...invoiced(120, '5.00') }, // prettier-ignore
      { ...at('sur'), debtor: insurer, payerKind: 'PRIVATE_INSURANCE', ...invoiced(2, '7.00') }, // prettier-ignore
      { ...at('norte'), debtor: patient('a', 'Bravo, Ana'), payerKind: 'SELF_PAY', ...invoiced(65, '7.00') }, // prettier-ignore
      { ...at('norte'), debtor: patient('b', 'Andrade, Luis'), payerKind: 'SELF_PAY', ...invoiced(0, '7.00') }, // prettier-ignore
    ];

    const report = buildReceivables(accounts, now);

    expect(
      report.rows.map((row) => `${row.siteId}:${row.debtor.name}`),
    ).toEqual([
      'norte:Seguros Andes',
      'norte:Andrade, Luis',
      'norte:Bravo, Ana',
      'sur:Seguros Andes',
    ]);
    const andes = report.rows[0]!;
    expect(andes.accountCount).toBe(3);
    expect(andes.byBracket.D0_30.toString()).toBe('20.00');
    expect(andes.byBracket.D31_60.toString()).toBe('80.00');
    expect(andes.byBracket.D61_90.toString()).toBe('0.00');
    expect(andes.byBracket.OVER_90.toString()).toBe('5.00');
    expect(andes.total.toString()).toBe('105.00');
    expect(report.rows[2]!.byBracket.D61_90.toString()).toBe('7.00');
    expect(report.totals.total.toString()).toBe('126.00');
    expect(report.totals.byBracket.D0_30.toString()).toBe('34.00');
  });

  it('BI-354 los totales reparten lo pendiente entre pacientes y pagadores, con cuántos deben de cada lado, y suman el total', () => {
    const account = (
      kind: 'PATIENT' | 'PAYER',
      id: string,
      siteId: string,
      pending: string,
    ): PendingAccount => ({
      siteId,
      siteName: siteId,
      debtor: { kind, id, name: id, document: null },
      payerKind: kind === 'PATIENT' ? 'SELF_PAY' : 'PRIVATE_INSURANCE',
      ...invoiced(5, pending),
    });
    const report = buildReceivables(
      [
        account('PATIENT', 'ana', 'norte', '10.00'),
        account('PATIENT', 'ana', 'norte', '5.00'),
        // The same patient at another site is the same person who owes.
        account('PATIENT', 'ana', 'sur', '1.00'),
        account('PATIENT', 'beto', 'norte', '4.00'),
        account('PAYER', 'andes', 'norte', '30.00'),
        account('PATIENT', 'cero', 'norte', '0.00'),
      ],
      now,
    );
    expect(
      Object.fromEntries(
        Object.entries(report.totals.byDebtorKind).map(([kind, side]) => [
          kind,
          [side.total.toString(), side.debtors],
        ]),
      ),
    ).toEqual({ PATIENT: ['20.00', 2], PAYER: ['30.00', 1] });
    expect(report.totals.total.toString()).toBe('50.00');
  });

  it('BI-345 una cuenta con lo pendiente en cero no cuenta', () => {
    const report = buildReceivables(
      [
        {
          siteId: 's',
          siteName: 's',
          debtor: {
            kind: 'PATIENT',
            id: 'a',
            name: 'Bravo, Ana',
            document: null,
          },
          payerKind: 'SELF_PAY',
          ...invoiced(3, '0.00'),
        },
      ],
      now,
    );
    expect(report.rows).toEqual([]);
  });

  it('BI-345 lo facturado envejece desde su factura: una factura de hoy en una cuenta de hace 70 días cae en 0–30', () => {
    const report = buildReceivables(
      [
        {
          siteId: 's',
          siteName: 's',
          debtor: { kind: 'PAYER', id: 'andes', name: 'Seguros Andes', document: null }, // prettier-ignore
          payerKind: 'PRIVATE_INSURANCE',
          openedAt: opened(70),
          invoices: [
            { issuedAt: opened(0), owed: m('40.00') },
            { issuedAt: opened(95), owed: m('3.00') },
            // A balance in the patient's favour does not cancel another debt.
            { issuedAt: opened(10), owed: m('-5.00') },
          ],
          uninvoiced: Money.ZERO,
        },
      ],
      now,
    );
    const row = report.rows[0]!;
    expect(row.byBracket.D0_30.toString()).toBe('40.00');
    expect(row.byBracket.D61_90.toString()).toBe('0.00');
    expect(row.byBracket.OVER_90.toString()).toBe('3.00');
    expect(row.uninvoiced).toEqual({ total: Money.ZERO, ageDays: null });
    expect(row.total.toString()).toBe('43.00');
  });

  it('BI-345 BI-354 lo aún sin facturar no entra en ningún tramo ni en lo por cobrar: sale aparte con la antigüedad de la apertura más antigua', () => {
    const ana = { kind: 'PATIENT' as const, id: 'ana', name: 'Bravo, Ana', document: null }; // prettier-ignore
    const account = (days: number, uninvoiced: string, owed?: string): PendingAccount => ({
      siteId: 's',
      siteName: 's',
      debtor: ana,
      payerKind: 'SELF_PAY',
      openedAt: opened(days),
      invoices: owed ? [{ issuedAt: opened(1), owed: m(owed) }] : [],
      uninvoiced: m(uninvoiced),
    }); // prettier-ignore
    const report = buildReceivables(
      [account(70, '25.00', '10.00'), account(12, '5.00')],
      now,
    );
    const row = report.rows[0]!;
    expect(row.byBracket.D0_30.toString()).toBe('10.00');
    expect(row.byBracket.D61_90.toString()).toBe('0.00');
    expect(row.uninvoiced.total.toString()).toBe('30.00');
    expect(row.uninvoiced.ageDays).toBe(70);
    expect(row.total.toString()).toBe('10.00');
    expect(row.accountCount).toBe(2);
    expect(report.totals.uninvoiced.total.toString()).toBe('30.00');
    expect(report.totals.uninvoiced.ageDays).toBe(70);
    expect(report.totals.total.toString()).toBe('10.00');
    // Who has only something uninvoiced owes no invoice: not a debtor.
    const only = buildReceivables([account(12, '5.00')], now);
    expect(only.rows[0]!.total.toString()).toBe('0.00');
    expect(only.totals.byDebtorKind.PATIENT).toEqual({
      total: Money.ZERO,
      debtors: 0,
    });

    const lines = receivablesCsv(report).split('\r\n');
    expect(lines[1]).toBe(
      's,"Bravo, Ana",,Particular,10.00,0.00,0.00,0.00,30.00,70,10.00,2',
    );
  });

  it('BI-347 el CSV de los saldos: cabecera fija, punto decimal y el nombre neutralizado', () => {
    const csv = receivablesCsv(
      buildReceivables(
        [
          {
            siteId: 's',
            siteName: 'Sede Norte',
            debtor: { kind: 'PATIENT', id: 'a', name: '@Bravo, Ana', document: '1710034065' }, // prettier-ignore
            payerKind: 'SELF_PAY',
            ...invoiced(40, '12.50'),
          },
        ],
        now,
      ),
    );
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(
      'sede,quien_debe,documento,tipo_pagador,d0_30,d31_60,d61_90,mas_de_90,sin_facturar,sin_facturar_dias,total,cuentas',
    );
    expect(lines[1]).toBe(
      `Sede Norte,"'@Bravo, Ana",1710034065,Particular,0.00,12.50,0.00,0.00,0.00,,12.50,1`,
    );
  });
});

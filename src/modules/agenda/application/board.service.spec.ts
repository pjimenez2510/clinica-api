import { describe, expect, it } from 'vitest';

import type { AccessAuditRecorder } from '../../../shared/audit/access-audit.port';
import { clinicalDateOf } from '../../../shared/domain/clinic-time';
import type {
  AgendaEntryView,
  AgendaRepository,
} from '../domain/agenda.repository';
import type {
  BoardRepository,
  PublicBoardEntry,
  StaffBoardEntry,
} from '../domain/board.repository';
import { BoardService } from './board.service';

/**
 * E14 (D-306 §1, D-307). The board's order and the colour's target, served
 * by the server. Every instant is derived from one reference taken at run
 * time: only the distances matter.
 */
const SITE = '00000000-0000-4000-8000-000000000001';
const NOW = new Date();
const minutesBefore = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000);

function anEntry(overrides: Partial<AgendaEntryView>): AgendaEntryView {
  return {
    id: 'x',
    kind: 'APPOINTMENT',
    siteId: SITE,
    practitionerId: 'p',
    roomId: null,
    patientId: 'pt',
    patientName: 'Guamán, María',
    startsAt: minutesBefore(30),
    endsAt: minutesBefore(10),
    status: 'BOOKED',
    blocksCalendar: true,
    overbookingReason: null,
    overbookingAuthorisedById: null,
    releasedAt: null,
    checkedInAt: null,
    subjectStatus: null,
    subjectStatusAt: null,
    emergencyAssessedAt: null,
    emergencyFlaggedAt: null,
    bookingChannel: 'PHONE',
    serviceId: null,
    createdById: 'u',
    rescheduledFromId: null,
    rescheduledToId: null,
    attention: null,
    lateAdmission: null,
    emergencyMovedAt: null,
    walkInAt: null,
    triageLevel: null,
    triageLevelAt: null,
    emergencyAlerts: [],
    ...overrides,
  };
}

/** Arrived `minutes` ago, in the room, with that colour. */
const waiting = (
  id: string,
  minutes: number,
  triageLevel: AgendaEntryView['triageLevel'],
  overrides: Partial<AgendaEntryView> = {},
): AgendaEntryView =>
  anEntry({
    id,
    status: 'CHECKED_IN',
    subjectStatus: 'ARRIVED',
    checkedInAt: minutesBefore(minutes),
    subjectStatusAt: minutesBefore(minutes),
    triageLevel,
    ...overrides,
  });

function serviceWith(
  entries: AgendaEntryView[],
  publicRows: PublicBoardEntry[] = [],
) {
  const staffRows: StaffBoardEntry[] = entries.map((entry) => ({
    entry,
    practitionerName: 'Ana Ruiz',
    roomName: null,
    boardNote: null,
    boardNoteStamp: null,
    lastStatusChangeAt: entry.checkedInAt,
  }));
  const board = {
    staffBoard: () => Promise.resolve(staffRows),
    publicBoard: () => Promise.resolve(publicRows),
    viewsOf: () => Promise.resolve([]),
  } as unknown as BoardRepository;
  const audit: AccessAuditRecorder = { record: () => Promise.resolve() };
  return new BoardService(board, {} as AgendaRepository, audit);
}

const viewer = { userId: 'u', roleCodes: [] };

describe('the waiting room on the board (E14)', () => {
  it('AG-195 serves who waits first by colour and arrival, booked or walk-in alike, and the rest by hour', async () => {
    const service = serviceWith([
      anEntry({ id: 'por-llegar', startsAt: minutesBefore(-30) }),
      waiting('verde-antes', 40, 'GREEN'),
      waiting('rojo', 1, 'RED', {
        bookingChannel: 'WALK_IN',
        walkInAt: minutesBefore(1),
      }),
      waiting('sin-color', 20, null),
      waiting('verde-despues', 5, 'GREEN', { subjectStatus: 'READY' }),
      waiting('amarillo', 50, 'YELLOW', { subjectStatus: 'IN_PREPARATION' }),
      anEntry({
        id: 'atendido',
        status: 'IN_PROGRESS',
        subjectStatus: 'RECEIVING_CARE',
        triageLevel: 'RED',
        startsAt: minutesBefore(90),
      }),
    ]);

    const board = await service.staffBoard(
      { siteId: SITE, date: clinicalDateOf(NOW) },
      viewer,
    );

    expect(board.rows.map((row) => row.entry.id)).toEqual([
      'rojo',
      'sin-color',
      'amarillo',
      'verde-antes',
      'verde-despues',
      'atendido',
      'por-llegar',
    ]);
  });

  it('AG-196 carries the target of the colour and whether the wait passed it', async () => {
    const service = serviceWith([
      waiting('naranja-vencido', 11, 'ORANGE'),
      waiting('naranja-a-tiempo', 9, 'ORANGE'),
      waiting('sin-color', 300, null, { walkInAt: minutesBefore(300) }),
      waiting('emergencia-sin-color', 6, null, { emergencyFlaggedAt: minutesBefore(6) }), // prettier-ignore
      waiting('agendado-sin-color', 300, null),
      anEntry({
        id: 'en-consulta',
        status: 'IN_PROGRESS',
        subjectStatus: 'RECEIVING_CARE',
        triageLevel: 'BLUE',
        checkedInAt: minutesBefore(500),
      }),
    ]);

    const board = await service.staffBoard(
      { siteId: SITE, date: clinicalDateOf(NOW) },
      viewer,
    );
    const row = (id: string) => board.rows.find((r) => r.entry.id === id);

    expect(row('naranja-vencido')).toMatchObject({
      waiting: true,
      triageTargetMinutes: 10,
      triageOverdue: true,
    });
    expect(row('naranja-a-tiempo')?.triageOverdue).toBe(false);
    // AG-205: sin color, sin cita o emergencia, 5 minutos para clasificarlo.
    expect(row('sin-color')).toMatchObject({
      triageTargetMinutes: 5,
      triageOverdue: true,
    });
    expect(row('emergencia-sin-color')).toMatchObject({
      triageTargetMinutes: 5,
      triageOverdue: true,
    });
    // D-314 §2: the booked patient without a colour has no target.
    expect(row('agendado-sin-color')).toMatchObject({
      waiting: true,
      triageTargetMinutes: null,
      triageOverdue: false,
    });
    // With the doctor, nobody is waiting: no target and nothing overdue.
    expect(row('en-consulta')).toMatchObject({
      waiting: false,
      triageTargetMinutes: null,
      triageOverdue: false,
    });
  });

  it('AG-200 the waiting-room screen serves no colour, nor anything to deduce it from', async () => {
    const service = serviceWith(
      [],
      [
        {
          startsAt: minutesBefore(10),
          givenName: 'María',
          familyName: 'Guamán',
          practitionerName: 'Ana Ruiz',
          roomName: null,
          status: 'CHECKED_IN',
          subjectStatus: 'ARRIVED',
          subjectStatusAt: minutesBefore(10),
          checkedInAt: minutesBefore(10),
        },
      ],
    );

    const board = await service.publicBoard(SITE, viewer);

    const served = JSON.stringify(board.rows);
    expect(served).not.toMatch(/triage|RED|ORANGE|overdue|target/i);
    expect(Object.keys(board.rows[0] ?? {}).sort()).toEqual(
      [
        'displayName',
        'practitionerName',
        'roomName',
        'startsAt',
        'state',
      ].sort(),
    );
  });
});

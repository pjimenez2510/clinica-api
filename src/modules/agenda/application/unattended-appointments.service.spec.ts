import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';

import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import { UnattendedAppointmentsService } from './unattended-appointments.service';
import type { UnattendedCandidate } from './unattended-appointments.types';

const SITE = 'norte';

const noAgendaDays = () =>
  Promise.resolve({ rules: [], holidays: [], calendarYears: [] });
const noWriter = { write: vi.fn() };

function candidate(
  entryId: string,
  facts: Partial<UnattendedCandidate['facts']>,
): UnattendedCandidate {
  return {
    entryId,
    startsAt: new Date(0),
    endsAt: new Date(0),
    status: 'BOOKED',
    patientId: 'p',
    patientName: 'Guamán, María',
    practitionerId: 'pr',
    practitionerName: 'Ana Villacís',
    attendanceConfirmed: null,
    facts: {
      accountActive: true,
      practitionerActive: true,
      schedulable: true,
      siteIds: [SITE],
      attendScopes: [SITE],
      ...facts,
    },
  };
}

describe('UnattendedAppointmentsService', () => {
  it('AG-220 una fila que la regla no reconoce se registra y se salta: no tumba la lista', async () => {
    const error = vi.fn();
    const logger = { setContext: vi.fn(), error } as unknown as PinoLogger;
    const service = new UnattendedAppointmentsService(
      {
        page: () =>
          Promise.resolve({
            total: 2,
            toMove: 2,
            items: [
              candidate('orphan', { attendScopes: [] }),
              candidate('attendable', {}),
            ],
          }),
        agendaDays: noAgendaDays,
      },
      noWriter,
      logger,
    );

    const result = await service.list(SITE, 1, 20, new Date(0));

    expect(result.items.map((item) => [item.entryId, item.reason])).toEqual([
      ['orphan', 'CANNOT_ATTEND'],
    ]);
    expect(error).toHaveBeenCalledWith(
      { entryId: 'attendable' },
      expect.stringContaining('AG-220'),
    );
  });

  it('AG-222 sin siguiente día con agenda, pide la página con las lindes del día clínico de hoy en Guayaquil', async () => {
    const page = vi.fn().mockResolvedValue({ total: 0, toMove: 0, items: [] });
    const agendaDays = vi.fn(noAgendaDays);
    const service = new UnattendedAppointmentsService(
      { page, agendaDays },
      noWriter,
      { setContext: vi.fn() } as unknown as PinoLogger,
    );
    // 03:00Z del día 2 es todavía el día 1 en Guayaquil (22:00).
    const now = new Date(Date.UTC(2026, 0, 2, 3)); // fecha-fija: el borde del día clínico en Guayaquil, que no depende de hoy
    await service.list(SITE, 3, 50, now);
    const startOfDay = new Date(Date.UTC(2026, 0, 1, 5)); // fecha-fija: medianoche del día 1 en Guayaquil
    const startOfNextDay = new Date(Date.UTC(2026, 0, 2, 5)); // fecha-fija: medianoche del día 2 en Guayaquil
    // The 14 days after the clinical day 1.
    expect(agendaDays).toHaveBeenCalledWith(SITE, '2026-01-02', '2026-01-15'); // fecha-fija: los días que siguen al día 1
    expect(page).toHaveBeenCalledWith(
      SITE,
      { todayStartsAt: startOfDay, notBookingUntil: startOfNextDay },
      {
        skip: 100,
        take: 50,
      },
    );
  });

  it('AG-222 con siguiente día con agenda, «No toma citas» suma hasta el fin de ese día', async () => {
    const page = vi.fn().mockResolvedValue({ total: 0, toMove: 0, items: [] });
    // Thursday 1 January 2026 in Guayaquil, and a rule on Mondays only.
    const service = new UnattendedAppointmentsService(
      {
        page,
        agendaDays: () =>
          Promise.resolve({
            rules: [
              {
                weekday: 1,
                validFrom: '2025-01-01' as ClinicalDate, // fecha-fija: regla vigente desde antes
                validTo: null,
              },
            ],
            holidays: [],
            calendarYears: [2026],
          }),
      },
      noWriter,
      { setContext: vi.fn() } as unknown as PinoLogger,
    );
    await service.list(SITE, 1, 20, new Date(Date.UTC(2026, 0, 2, 3))); // fecha-fija: jueves 1 de enero, 22:00 en Guayaquil
    const endOfMonday = new Date(Date.UTC(2026, 0, 6, 5)); // fecha-fija: fin del lunes 5 en Guayaquil
    expect(page).toHaveBeenCalledWith(
      SITE,
      expect.objectContaining({ notBookingUntil: endOfMonday }),
      expect.anything(),
    );
  });
});

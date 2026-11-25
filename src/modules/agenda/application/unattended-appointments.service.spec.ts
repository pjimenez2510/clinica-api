import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';

import { UnattendedAppointmentsService } from './unattended-appointments.service';
import type { UnattendedCandidate } from './unattended-appointments.types';

const SITE = 'norte';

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
      },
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

  it('AG-220 pide la página con las lindes del día clínico de hoy en Guayaquil', async () => {
    const page = vi.fn().mockResolvedValue({ total: 0, toMove: 0, items: [] });
    const service = new UnattendedAppointmentsService({ page }, {
      setContext: vi.fn(),
    } as unknown as PinoLogger);
    // 03:00Z del día 2 es todavía el día 1 en Guayaquil (22:00).
    const now = new Date(Date.UTC(2026, 0, 2, 3)); // fecha-fija: el borde del día clínico en Guayaquil, que no depende de hoy
    await service.list(SITE, 3, 50, now);
    const startOfDay = new Date(Date.UTC(2026, 0, 1, 5)); // fecha-fija: medianoche del día 1 en Guayaquil
    const startOfNextDay = new Date(Date.UTC(2026, 0, 2, 5)); // fecha-fija: medianoche del día 2 en Guayaquil
    expect(page).toHaveBeenCalledWith(
      SITE,
      { startsAt: startOfDay, endsAtExclusive: startOfNextDay },
      {
        skip: 100,
        take: 50,
      },
    );
  });
});

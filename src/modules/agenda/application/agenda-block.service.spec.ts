import { afterEach, describe, expect, it, vi } from 'vitest';

import { RoomNotInSiteError } from '../domain/agenda.errors';
import { BlockOverlapsAppointmentsError } from '../domain/agenda.errors';
import { AgendaBlockService } from './agenda-block.service';
import {
  SITE,
  PRACTITIONER,
  PATIENT,
  USER,
  ROOM,
  OTHER_SITE,
  REQUESTER,
  EIGHT,
  EIGHT_TWENTY,
  anEntry,
  anEditRead,
  doublesWith,
  anEdit,
} from './agenda.fixtures';

afterEach(() => {
  vi.useRealTimers();
});

function serviceWith(overrides: Parameters<typeof doublesWith>[0] = {}) {
  const doubles = doublesWith(overrides);
  return {
    ...doubles,
    service: new AgendaBlockService(doubles.repository, doubles.logger),
  };
}

describe('editing a block (AG-164)', () => {
  const aBlock = () =>
    anEntry({ kind: 'BLOCK', patientId: null, status: 'BLOCKED' });

  it('AG-164 edits the same block and asks first whether appointments stand inside', async () => {
    const { service, recorded } = serviceWith({
      entry: aBlock(),
      editRead: anEditRead({ kind: 'BLOCK', status: 'BLOCKED' }),
    });

    await service.editBlock(
      { siteId: SITE, entryId: 'entry-1', reason: 'Congreso' },
      REQUESTER,
    );

    expect(recorded.blockingQueries).toHaveLength(1);
    expect(recorded.edits[0]?.edit.reason).toBe('Congreso');
  });

  it('AG-164 refuses with the list when the new interval holds appointments', async () => {
    const { service, recorded } = serviceWith({
      entry: aBlock(),
      blockingAppointments: [
        { id: 'entry-9', startsAt: EIGHT, endsAt: EIGHT_TWENTY },
      ],
    });

    await expect(service.editBlock(anEdit(), REQUESTER)).rejects.toBeInstanceOf(
      BlockOverlapsAppointmentsError,
    );
    expect(recorded.edits).toEqual([]);
  });
});

/**
 * E4 — el sobrecupo y el bloqueo, contra dobles del puerto.
 *
 * LO QUE NO SE PRUEBA AQUÍ, y es la mitad importante: que la base cuente los
 * sobrecupos del día correcto, que el `EXCLUDE` arbitre el bloqueo y que
 * `agenda_entry_overbooking_coherence` impida un sobrecupo sin constancia. Un
 * doble que devuelve lo que le pedimos no demuestra ninguna de las tres:
 * viven en `test/integration/agenda-overbooking.spec.ts` contra PostgreSQL de
 * verdad. Aquí está lo que decide el servicio: qué comprueba, en qué orden, y
 * que no escribe nada cuando rechaza.
 */

describe('AG-037 el bloqueo de agenda', () => {
  const aBlock = (overrides: Record<string, unknown> = {}) => ({
    siteId: SITE,
    practitionerId: PRACTITIONER,
    startsAt: EIGHT,
    endsAt: EIGHT_TWENTY,
    ...overrides,
  });

  it('AG-037 crea el bloqueo sin paciente y sin canal', async () => {
    const { service, recorded } = serviceWith();

    const entry = await service.blockAgenda(
      aBlock({ reason: 'Quirófano' }),
      REQUESTER,
    );

    expect(recorded.blocked[0]).toMatchObject({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      reason: 'Quirófano',
      createdById: USER,
    });
    expect(entry.kind).toBe('BLOCK');
    expect(entry.patientId).toBeNull();
  });

  it('AG-038 rechaza el bloqueo enumerando las citas que lo impiden', async () => {
    const { service, recorded } = serviceWith({
      blockingAppointments: [
        { id: 'entry-a', startsAt: EIGHT, endsAt: EIGHT_TWENTY },
        {
          id: 'entry-b',
          startsAt: new Date('2026-09-14T13:40:00Z'),
          endsAt: new Date('2026-09-14T14:00:00Z'),
        },
      ],
    });

    const rejection = await service
      .blockAgenda(aBlock(), REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(BlockOverlapsAppointmentsError);
    const problem = rejection as BlockOverlapsAppointmentsError;
    // ENUMERARLAS es la mitad útil: sin la lista hay que buscarlas a mano.
    expect(problem.params).toMatchObject({
      blockingCount: 2,
      blockingEntryIds: 'entry-a,entry-b',
    });
    // Y las horas, en hora de pared ecuatoriana (AG-001).
    expect(problem.fieldErrors?.[0]?.message).toContain('08:00');
    expect(problem.fieldErrors?.[0]?.message).toContain('08:40');
    // AG-038: rechazado, no escrito.
    expect(recorded.blocked).toEqual([]);
  });

  it('AG-072, AG-074 no nombra al paciente de ninguna de esas citas', async () => {
    // SC-006. El mensaje llega al registro y a una captura de soporte; AG-109
    // concede el nombre al LISTADO del día, que es otra ruta con su permiso.
    const { service } = serviceWith({
      blockingAppointments: [
        { id: 'entry-a', startsAt: EIGHT, endsAt: EIGHT_TWENTY },
      ],
    });

    const rejection = (await service
      .blockAgenda(aBlock(), REQUESTER)
      .catch((error: unknown) => error)) as BlockOverlapsAppointmentsError;

    const served = JSON.stringify({
      message: rejection.message,
      params: rejection.params,
      fieldErrors: rejection.fieldErrors,
      userTitle: rejection.userTitle,
    });
    expect(served).not.toContain('Guamán');
    expect(served).not.toContain(PATIENT);
  });

  it('AG-105 rechaza el bloqueo de un consultorio de otra sede', async () => {
    const { service, recorded } = serviceWith({ roomSiteId: OTHER_SITE });

    await expect(
      service.blockAgenda(aBlock({ roomId: ROOM }), REQUESTER),
    ).rejects.toBeInstanceOf(RoomNotInSiteError);

    expect(recorded.blocked).toEqual([]);
  });
});

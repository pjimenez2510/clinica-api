import { afterEach, describe, expect, it, vi } from 'vitest';

import { PatientMergedError } from '../../../shared/domain/errors/patient-merged.error';
import { ConsultationNotFoundError } from '../../../shared/domain/errors/master-data.errors';
import {
  BookingTooSoonError,
  InvalidBookingChannelError,
  InvalidSlotDurationError,
  OutsideScheduleRuleError,
  RoomNotInSiteError,
  SlotNotAlignedError,
} from '../domain/agenda.errors';
import type { AgendaEntryVersion } from '../domain/agenda.repository';
import {
  AgendaEntryHasEncounterError,
  AgendaEntryNotFoundError,
  AgendaEntryNotEditableError,
  AppointmentFromWaitlistError,
  OverbookingLimitReachedError,
  OverbookingNotAllowedError,
  OverbookingNotAuthorisedError,
  SelfAuthorisationDeniedError,
} from '../domain/agenda.errors';
import type { Holiday } from '../domain/holiday-calendar';
import { planEntryEdit } from '../domain/entry-edit-policy';
import { BookingService } from './booking.service';
import {
  SITE,
  PRACTITIONER,
  PATIENT,
  USER,
  ROOM,
  OTHER_SITE,
  SERVICE,
  DOCTOR_USER,
  OTHER_PRACTITIONER,
  OTHER_PATIENT,
  REQUESTER,
  DATE,
  RULE,
  EIGHT,
  EIGHT_TWENTY,
  NINE,
  NINE_TWENTY,
  pinClock,
  anEntry,
  anEditRead,
  doublesWith,
  aBooking,
  anEdit,
} from './agenda.fixtures';
import { AgendaCalendarService } from './agenda-calendar.service';

afterEach(() => {
  vi.useRealTimers();
});

function serviceWith(overrides: Parameters<typeof doublesWith>[0] = {}) {
  const doubles = doublesWith(overrides);
  return {
    ...doubles,
    service: new BookingService(doubles.repository, doubles.logger),
  };
}

describe('booking an appointment', () => {
  it('AG-029 records the booking channel and the user who booked', async () => {
    const { service, recorded } = serviceWith();

    const { entry } = await service.book(
      { ...aBooking(), bookingChannel: 'WALK_IN' },
      REQUESTER,
    );

    expect(recorded.booked[0]).toMatchObject({
      bookingChannel: 'WALK_IN',
      createdById: USER,
    });
    expect(entry.bookingChannel).toBe('WALK_IN');
  });

  it('AG-034 refuses an unknown booking channel before writing anything', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.book({ ...aBooking(), bookingChannel: 'telefono' }, REQUESTER),
    ).rejects.toBeInstanceOf(InvalidBookingChannelError);

    expect(recorded.booked).toEqual([]);
  });

  it('AG-027 refuses to book for a merged patient and says where the chart went', async () => {
    const { service, recorded } = serviceWith({
      patient: { id: PATIENT, mergedIntoMrn: 'HC0000000042' },
    });

    const rejection = await service
      .book(aBooking(), REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(PatientMergedError);
    expect((rejection as PatientMergedError).code).toBe('PATIENT_MERGED');
    expect((rejection as PatientMergedError).params).toMatchObject({
      mrn: 'HC0000000042',
    });
    // NOT a 404 and NOT a write: the chart exists, it just moved.
    expect(recorded.booked).toEqual([]);
  });

  it('AG-094 judges the booking window with the parameters it read from the site', async () => {
    // The value has to come from the SITE and not from a constant in the
    // service: this one is ten hours, which no default in the code states.
    const { service, recorded } = serviceWith({
      siteParameters: {
        minLeadMinutes: 600,
        maxLeadDays: 180,
        allowPastBooking: false,
      },
    });

    // Relative to "now": the requirement is about the distance to it.
    pinClock(EIGHT);
    const soon = new Date(Date.now() + 5 * 60_000);

    const rejection = await service
      .book({ ...aBooking(), startsAt: soon, endsAt: soon }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(BookingTooSoonError);
    expect(recorded.booked).toEqual([]);
  });

  it('AG-095 books on the code defaults when the site has no parameters stored', async () => {
    // With no row the minimum lead is zero, so the window lets this through
    // and the booking is refused further down for a reason that has nothing to
    // do with the window — which is what proves the fallback ran at all.
    // No rules at all, so that reason is "outside every rule": with `RULE` in
    // force, a Monday morning lands inside it and the booking fails on its
    // zero duration instead. The clock is pinned to that Monday morning.
    pinClock(EIGHT);
    const { service } = serviceWith({
      siteParameters: null,
      context: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: true,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [],
      },
    });
    const soon = new Date(Date.now() + 5 * 60_000);

    const rejection = await service
      .book({ ...aBooking(), startsAt: soon, endsAt: soon }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).not.toBeInstanceOf(BookingTooSoonError);
    expect(rejection).toBeInstanceOf(OutsideScheduleRuleError);
  });

  it('AG-028 refuses an interval no schedule rule in force covers', async () => {
    const { service } = serviceWith();

    await expect(
      service.book(
        {
          ...aBooking(),
          // 19:00 in Ecuador: the rule ends at noon.
          startsAt: new Date('2026-09-15T00:00:00Z'),
          endsAt: new Date('2026-09-15T00:20:00Z'),
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(OutsideScheduleRuleError);
  });

  it('AG-012 refuses a duration that is not a multiple of the slot', async () => {
    const { service } = serviceWith();

    await expect(
      service.book(
        { ...aBooking(), endsAt: new Date('2026-09-14T13:30:00Z') },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(InvalidSlotDurationError);
  });

  it('AG-104 refuses a start that is not a slot boundary', async () => {
    const { service } = serviceWith();

    await expect(
      service.book(
        {
          ...aBooking(),
          startsAt: new Date('2026-09-14T13:10:00Z'),
          endsAt: new Date('2026-09-14T13:30:00Z'),
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(SlotNotAlignedError);
  });

  it('AG-013 refuses a practitioner who is switched off for scheduling', async () => {
    const { service } = serviceWith({
      context: {
        practitioner: {
          practitionerId: PRACTITIONER,
          schedulable: false,
          siteIds: [SITE],
          attendScopes: [null],
        },
        rules: [RULE],
      },
    });

    await expect(service.book(aBooking(), REQUESTER)).rejects.toBeInstanceOf(
      OutsideScheduleRuleError,
    );
  });

  it('AG-020 asks the schedule about the clinical date of the requested start', async () => {
    // The rules are weekly wall-clock rows, so the date they are read for has
    // to be the Ecuadorian one. Read in UTC, a 20:00 appointment would be
    // matched against Tuesday's rules.
    const { service, recorded } = serviceWith();

    await service.book(aBooking(), REQUESTER);

    expect(recorded.context[0]).toEqual({
      practitionerId: PRACTITIONER,
      siteId: SITE,
      date: DATE,
    });
  });

  it('AG-105 refuses a room that belongs to another site, before writing anything', async () => {
    // Nothing ties `agenda_entry.room_id` to `agenda_entry.site_id`, so
    // without this check a receptionist scoped to one site occupies a
    // consulting room of another — and the entry never shows on that site's
    // agenda, which filters by `site_id`.
    const { service, recorded } = serviceWith({ roomSiteId: OTHER_SITE });

    const rejection = await service
      .book({ ...aBooking(), roomId: ROOM }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(RoomNotInSiteError);
    expect((rejection as RoomNotInSiteError).code).toBe('ROOM_NOT_IN_SITE');
    expect(recorded.booked).toEqual([]);
  });

  it('AG-071 books into a room of the site being booked', async () => {
    const { service, recorded } = serviceWith({ roomSiteId: SITE });

    await service.book({ ...aBooking(), roomId: ROOM }, REQUESTER);

    expect(recorded.rooms).toEqual([ROOM]);
    expect(recorded.booked[0]).toMatchObject({ roomId: ROOM });
  });

  it('AG-071 does not ask about a room when the booking has none', async () => {
    const { service, recorded } = serviceWith();

    await service.book(aBooking(), REQUESTER);

    expect(recorded.rooms).toEqual([]);
  });

  it('AG-074 logs no name, document or reason for the visit', async () => {
    const { service, lines } = serviceWith();

    await service.book(
      { ...aBooking(), reason: 'Control de embarazo' },
      REQUESTER,
    );

    const logged = JSON.stringify(lines);
    expect(logged).not.toContain('Control de embarazo');
    expect(logged).not.toContain(PATIENT);
  });

  /**
   * AG-110. A closed day warns; it never refuses.
   *
   * The date under test is the Monday every case in this file books on, so
   * what changes between them is the catalogue and nothing else.
   */
  const christmasOn = (overrides: Partial<Holiday> = {}): Holiday => ({
    id: 'holiday-1',
    date: DATE,
    name: 'Navidad',
    // `null` is the national scope: every site observes it (AG-091).
    siteId: null,
    workedBySiteIds: [],
    ...overrides,
  });

  it('AG-110 accepts a booking on a closed day and warns with the reason', async () => {
    const { service, recorded } = serviceWith({ holidays: [christmasOn()] });

    const { entry, warnings } = await service.book(aBooking(), REQUESTER);

    // The appointment EXISTS: no refusal, no 4xx, nothing undone.
    expect(recorded.booked).toHaveLength(1);
    expect(entry.id).toBe('entry-1');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('Navidad');
  });

  it('AG-110 says nothing about a day the calendar does not close', async () => {
    const { service } = serviceWith();

    const { warnings } = await service.book(aBooking(), REQUESTER);

    expect(warnings).toEqual([]);
  });

  it('AG-110 says nothing when the site works that holiday', async () => {
    // AG-092. The exception belongs to the site being booked, and the domain
    // is the one that reads it — the service never resolves the scope.
    const { service } = serviceWith({
      holidays: [christmasOn({ workedBySiteIds: [SITE] })],
    });

    const { warnings } = await service.book(aBooking(), REQUESTER);

    expect(warnings).toEqual([]);
  });

  it('AG-110 asks the calendar about the entry that was stored, after storing it', async () => {
    const { service, recorded } = serviceWith({ holidays: [christmasOn()] });

    await service.book(aBooking(), REQUESTER);

    // The site and the Ecuadorian date of the STORED instant (AG-001) — and
    // `bookedSoFar: 1`, which is the half that matters: read before the
    // insert, the query would look identical and mean the opposite.
    expect(recorded.holidayQueries).toEqual([
      { siteId: SITE, date: DATE, bookedSoFar: 1 },
    ]);
  });

  it('AG-110 does not warn about a booking that was refused', async () => {
    // Nothing was stored, so there is nothing to warn about — and the
    // calendar is not even read: a sentence about an appointment nobody has
    // is worse than silence.
    const { service, recorded } = serviceWith({ holidays: [christmasOn()] });

    await expect(
      service.book({ ...aBooking(), bookingChannel: 'telefono' }, REQUESTER),
    ).rejects.toBeInstanceOf(InvalidBookingChannelError);

    expect(recorded.holidayQueries).toEqual([]);
  });

  it('SP-028 rechaza reservar con un servicio que no es una consulta activa, sin escribir nada', async () => {
    // ADR-013. The FK points at any service — an exam, a retired consultation
    // — so «is it a consultation on offer» is the application's to answer.
    const { service, recorded } = serviceWith({ activeConsultations: [] });

    await expect(
      service.book({ ...aBooking(), serviceId: SERVICE }, REQUESTER),
    ).rejects.toBeInstanceOf(ConsultationNotFoundError);
    expect(recorded.consultationQueries).toEqual([SERVICE]);
    expect(recorded.booked).toEqual([]);
  });

  it('SP-028 deja el servicio de consulta registrado en la cita', async () => {
    const { service, recorded } = serviceWith();

    const { entry } = await service.book(
      { ...aBooking(), serviceId: SERVICE },
      REQUESTER,
    );

    expect(recorded.booked[0]?.serviceId).toBe(SERVICE);
    expect(entry.serviceId).toBe(SERVICE);
  });

  it('SP-028 reserva sin servicio cuando recepción no eligió ninguno', async () => {
    // Not every booking has one: a block, a walk-in squeezed in at the
    // counter. Storing an invented type would report a lie in the statistics.
    const { service, recorded } = serviceWith();

    await service.book(aBooking(), REQUESTER);

    expect(recorded.booked[0]?.serviceId).toBeUndefined();
    expect(recorded.consultationQueries).toEqual([]);
  });
});

describe('editing an appointment in place (D-127)', () => {
  it('AG-050 moves the SAME entry through one edit, never an annulment plus a booking', async () => {
    const { service, recorded } = serviceWith();

    const edited = await service.editEntry(anEdit(), REQUESTER);

    expect(recorded.transitions).toEqual([]);
    expect(recorded.booked).toEqual([]);
    expect(recorded.edits).toHaveLength(1);
    expect(recorded.edits[0]?.command).toMatchObject({
      siteId: SITE,
      entryId: 'entry-1',
      editedById: USER,
    });
    expect(recorded.edits[0]?.edit).toMatchObject({
      startsAt: NINE,
      endsAt: NINE_TWENTY,
    });
    expect(edited.entry.id).toBe('entry-1');
  });

  it('AG-050 keeps the channel it had when none is sent', async () => {
    const { service, recorded } = serviceWith();

    await service.editEntry(anEdit(), REQUESTER);

    expect(recorded.edits[0]?.edit.bookingChannel).toBeUndefined();
  });

  it('AG-115 judges the new interval against the schedule of the NEW practitioner', async () => {
    const { service, recorded } = serviceWith();

    await service.editEntry(
      anEdit({ practitionerId: OTHER_PRACTITIONER }),
      REQUESTER,
    );

    expect(recorded.context.at(-1)?.practitionerId).toBe(OTHER_PRACTITIONER);
    expect(recorded.edits[0]?.edit.practitionerId).toBe(OTHER_PRACTITIONER);
  });

  it('AG-115 refuses to change the appointment to a service that is not an active consultation', async () => {
    const OTHER_SERVICE = '00000000-0000-4000-8000-000000000017';
    const { service, recorded } = serviceWith({ activeConsultations: [SERVICE] }); // prettier-ignore

    await expect(
      service.editEntry(anEdit({ serviceId: OTHER_SERVICE }), REQUESTER),
    ).rejects.toBeInstanceOf(ConsultationNotFoundError);
    expect(recorded.edits).toEqual([]);

    // Positive control: the active one goes through the same path.
    await service.editEntry(anEdit({ serviceId: SERVICE }), REQUESTER);
    expect(recorded.edits[0]?.edit.serviceId).toBe(SERVICE);
  });

  it('AG-115 keeps the consultation the appointment already had, even once it was retired', async () => {
    // Sending back the value it holds is not choosing it again: moving the
    // hour of an appointment must not fail because its consultation was
    // deactivated after it was booked (SP-024: it rules forwards).
    const { service, recorded } = serviceWith({
      activeConsultations: [],
      entry: anEntry({ id: 'entry-1', siteId: SITE, serviceId: SERVICE }),
    });

    await service.editEntry(anEdit({ serviceId: SERVICE }), REQUESTER);

    expect(recorded.consultationQueries).toEqual([]);
    expect(recorded.edits).toHaveLength(1);
  });

  it('AG-162 corrects the motive of the visit without judging any schedule', async () => {
    const { service, recorded } = serviceWith();

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', reason: '  Control de presión  ' },
      REQUESTER,
    );

    expect(recorded.context).toEqual([]);
    expect(recorded.edits[0]?.edit.reason).toBe('Control de presión');
  });

  it('AG-162 refuses to move an appointment whose patient already arrived', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({ status: 'CHECKED_IN' }),
    });

    await expect(service.editEntry(anEdit(), REQUESTER)).rejects.toBeInstanceOf(
      AgendaEntryNotEditableError,
    );
    expect(recorded.edits).toEqual([]);
  });

  it('AG-162 still corrects the room of an appointment in the waiting room', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({ status: 'CHECKED_IN' }),
    });

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', roomId: ROOM },
      REQUESTER,
    );

    expect(recorded.rooms).toEqual([ROOM]);
    expect(recorded.edits[0]?.edit.roomId).toBe(ROOM);
  });

  it('AG-162 corrects the patient of an appointment whose hour already started, without judging it as a booking', async () => {
    // The site refuses bookings in the past by default: if the correction were
    // judged like one, the attention would go to the wrong chart.
    pinClock(EIGHT);
    const { service, recorded } = serviceWith({
      siteParameters: null,
      entry: anEntry({ startsAt: new Date(Date.now() - 10 * 60_000) }),
    });

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', patientId: OTHER_PATIENT },
      REQUESTER,
    );

    expect(recorded.context).toEqual([]);
    expect(recorded.edits[0]?.edit.patientId).toBe(OTHER_PATIENT);
    // The motive was the previous patient's (review, M-2).
    expect(recorded.edits[0]?.edit.reason).toBeNull();
  });

  it('AG-162 an overbooking that keeps its hour keeps its exception', async () => {
    const { service, recorded } = serviceWith({
      entry: anEntry({ blocksCalendar: false }),
    });

    await service.editEntry(
      { siteId: SITE, entryId: 'entry-1', bookingChannel: 'WALK_IN' },
      REQUESTER,
    );

    expect(recorded.edits[0]?.edit.clearOverbooking).toBeUndefined();
  });

  it('AG-063 refuses to change the patient of an appointment given from the waiting list', async () => {
    const { service, recorded } = serviceWith({
      editRead: anEditRead({ fromWaitlist: true }),
    });

    await expect(
      service.editEntry(
        { siteId: SITE, entryId: 'entry-1', patientId: OTHER_PATIENT },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(AppointmentFromWaitlistError);
    expect(recorded.edits).toEqual([]);
  });

  it('AG-162 a moved overbooking becomes an ordinary appointment', async () => {
    const { service, recorded } = serviceWith({
      entry: anEntry({ blocksCalendar: false }),
    });

    await service.editEntry(anEdit(), REQUESTER);

    expect(recorded.edits[0]?.edit.clearOverbooking).toBe(true);
  });

  it('AG-071 answers a missing entry, a foreign one and a block the same way', async () => {
    for (const entry of [null, anEntry({ kind: 'BLOCK', patientId: null })]) {
      const { service, recorded } = serviceWith({ entry });
      await expect(
        service.editEntry(anEdit(), REQUESTER),
      ).rejects.toBeInstanceOf(AgendaEntryNotFoundError);
      expect(recorded.edits).toEqual([]);
    }
  });

  it('AG-045 refuses to move an appointment with a live attention', async () => {
    const { service } = serviceWith({
      editRead: anEditRead({ hasEncounter: true }),
    });

    await expect(service.editEntry(anEdit(), REQUESTER)).rejects.toBeInstanceOf(
      AgendaEntryHasEncounterError,
    );
  });
});

describe('the versions of an appointment (AG-168)', () => {
  it('AG-168 answers what storage keeps, and nothing for a foreign entry', async () => {
    const version: AgendaEntryVersion = {
      version: 1,
      replacedAt: EIGHT,
      replacedBy: { id: USER, name: 'Rosa Cedeño' },
      startsAt: EIGHT,
      endsAt: EIGHT_TWENTY,
      practitionerId: PRACTITIONER,
      roomId: null,
      serviceId: null,
      bookingChannel: 'PHONE',
      patientId: PATIENT,
      blocksCalendar: true,
      emergencyFlagged: null,
    };
    const { service } = serviceWith({ versions: [version] });
    await expect(
      service.entryVersions({ siteId: SITE, entryId: 'entry-1' }),
    ).resolves.toEqual([version]);

    const foreign = serviceWith({ entry: null });
    await expect(
      foreign.service.entryVersions({ siteId: SITE, entryId: 'entry-1' }),
    ).rejects.toBeInstanceOf(AgendaEntryNotFoundError);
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
describe('AG-035 el sobrecupo', () => {
  const OVERBOOKING = {
    overbooking: { reason: '  Urgencia dental  ', authorisedById: DOCTOR_USER },
  };

  it('AG-035 escribe el sobrecupo con su motivo y su autorizador', async () => {
    const { service, recorded } = serviceWith();

    await service.book({ ...aBooking(), ...OVERBOOKING }, REQUESTER);

    expect(recorded.booked[0]).toMatchObject({
      // AG-029: quien reserva sigue siendo quien reserva…
      createdById: USER,
      // …y quien autoriza es otro. Ésa es la separación entera (AG-103).
      overbooking: {
        authorisedById: DOCTOR_USER,
        // Recortado: lo que se comprobó es lo que se guarda, y la base rechaza
        // un motivo en blanco.
        reason: 'Urgencia dental',
      },
    });
  });

  it('AG-036 devuelve el indicador y el motivo del sobrecupo en la respuesta', async () => {
    // Sin esto el listado no puede distinguirlo «sin consultar otra vez», que
    // es literalmente lo que pide el requisito.
    const { repository } = serviceWith({
      entries: [
        anEntry({
          blocksCalendar: false,
          overbookingReason: 'Urgencia dental',
          overbookingAuthorisedById: DOCTOR_USER,
        }),
      ],
    });

    const [entry] = await new AgendaCalendarService(repository).dailyAgenda({ siteId: SITE, date: DATE }); // prettier-ignore

    expect(entry).toMatchObject({
      blocksCalendar: false,
      overbookingReason: 'Urgencia dental',
    });
  });

  it('AG-035 admite el sobrecupo sin motivo y guarda solo el autorizador', async () => {
    const { service, recorded } = serviceWith();

    await service.book(
      {
        ...aBooking(),
        overbooking: { reason: '   ', authorisedById: DOCTOR_USER },
      },
      REQUESTER,
    );

    expect(recorded.booked[0]?.overbooking).toEqual({
      reason: null,
      authorisedById: DOCTOR_USER,
    });
  });

  it('AG-028, AG-104 admite el intervalo fuera de la rejilla cuando se declara sobrecupo', async () => {
    // Es la contrapartida de D-007: meter a alguien a las 08:10 sigue siendo
    // posible por la vía que exige motivo y deja constancia.
    const { service, recorded } = serviceWith();
    const eightTen = new Date('2026-09-14T13:10:00Z');
    const eightThirty = new Date('2026-09-14T13:30:00Z');

    await service.book(
      {
        ...aBooking(),
        startsAt: eightTen,
        endsAt: eightThirty,
        ...OVERBOOKING,
      },
      REQUESTER,
    );

    expect(recorded.booked).toHaveLength(1);
  });

  it('AG-039 rechaza el sobrecupo en una sede que no lo admite, sin preguntar nada más', async () => {
    // Y el orden importa: comprobar el motivo o el autorizador antes que el
    // interruptor mandaría a recepción a rellenar un formulario para una
    // excepción que esta sede no hace.
    const { service, recorded } = serviceWith({
      siteParameters: {
        minLeadMinutes: 0,
        maxLeadDays: 180,
        allowPastBooking: true,
        slotAtomMinutes: 20,
        overbookingEnabled: false,
      },
    });

    await expect(
      service.book(
        { ...aBooking(), overbooking: { authorisedById: DOCTOR_USER } },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(OverbookingNotAllowedError);

    expect(recorded.booked).toEqual([]);
    expect(recorded.authoriserQueries).toEqual([]);
    expect(recorded.overbookingCounts).toEqual([]);
  });

  it('AG-103 rechaza que quien reserva se autorice a sí mismo, y no crea la entrada', async () => {
    const { service, recorded } = serviceWith();

    await expect(
      service.book(
        {
          ...aBooking(),
          overbooking: { reason: 'Urgencia', authorisedById: USER },
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(SelfAuthorisationDeniedError);

    expect(recorded.booked).toEqual([]);
  });

  it('AG-101 pregunta por los permisos del AUTORIZADOR en ESA sede, no por los de quien reserva', async () => {
    // Si preguntara por quien reserva, la separación de personas sería
    // decorado: recepción nombraría a un médico y la comprobación miraría sus
    // propios permisos, que ya incluyen `agenda:write`.
    const { service, recorded } = serviceWith();

    await service.book({ ...aBooking(), ...OVERBOOKING }, REQUESTER);

    expect(recorded.authoriserQueries).toEqual([
      { userId: DOCTOR_USER, siteId: SITE },
    ]);
  });

  it('AG-101 rechaza al autorizador sin el permiso que la sede exige, y no crea la entrada', async () => {
    const { service, recorded } = serviceWith({
      authoriserPermissions: ['agenda:read', 'agenda:write'],
    });

    await expect(
      service.book({ ...aBooking(), ...OVERBOOKING }, REQUESTER),
    ).rejects.toBeInstanceOf(OverbookingNotAuthorisedError);

    expect(recorded.booked).toEqual([]);
  });

  it('AG-100 cuenta el tope del día en America/Guayaquil y no en UTC', async () => {
    /**
     * EL BORDE QUE IMPORTA. Un sobrecupo de las 19:30 en Ecuador es
     * `2026-09-15T00:30:00Z`: contado en UTC caería en el día siguiente, y el
     * tope dejaría de limitar las tardes, que es justo cuando se abusa de él.
     */
    const halfSevenPM = new Date('2026-09-15T00:30:00Z');
    const { service, recorded } = serviceWith();

    await service.book(
      {
        ...aBooking(),
        startsAt: halfSevenPM,
        endsAt: new Date('2026-09-15T00:50:00Z'),
        ...OVERBOOKING,
      },
      REQUESTER,
    );

    expect(recorded.overbookingCounts[0]).toMatchObject({
      siteId: SITE,
      practitionerId: PRACTITIONER,
      // El 14 de septiembre en Ecuador, no el 15 en UTC.
      from: new Date('2026-09-14T05:00:00Z'),
      untilExclusive: new Date('2026-09-15T05:00:00Z'),
    });
  });

  it('AG-100 rechaza el sobrecupo que pasaría del tope de la sede, indicándolo', async () => {
    const { service, recorded } = serviceWith({ overbookingCount: 2 });

    const rejection = await service
      .book({ ...aBooking(), ...OVERBOOKING }, REQUESTER)
      .catch((error: unknown) => error);

    expect(rejection).toBeInstanceOf(OverbookingLimitReachedError);
    expect((rejection as OverbookingLimitReachedError).params).toEqual({
      cap: 2,
    });
    expect(recorded.booked).toEqual([]);
  });
});

describe('the walk-in changes hands in the room (E14)', () => {
  const walkInInTheRoom = () =>
    anEntry({
      status: 'CHECKED_IN',
      bookingChannel: 'WALK_IN',
      blocksCalendar: false,
      walkInAt: new Date(),
      startsAt: new Date(),
    });

  it('AG-192 hands a waiting walk-in to another practitioner, keeping it off the calendar', async () => {
    const { service, recorded } = serviceWith({
      entry: walkInInTheRoom(),
      editRead: anEditRead({ status: 'CHECKED_IN', walkIn: true }),
    });

    await service.editEntry(
      {
        siteId: SITE,
        entryId: 'entry-1',
        practitionerId: OTHER_PRACTITIONER,
      },
      REQUESTER,
    );

    const edit = recorded.edits[0]?.edit;
    expect(edit?.practitionerId).toBe(OTHER_PRACTITIONER);
    // Off the calendar it stays: a walk-in is not turned into a booking.
    expect(edit?.clearOverbooking).toBeUndefined();
  });

  it('AG-192 refuses it once somebody opened the attention', async () => {
    const { service } = serviceWith({
      entry: walkInInTheRoom(),
      editRead: anEditRead({
        status: 'CHECKED_IN',
        walkIn: true,
        hasEncounter: true,
      }),
    });

    await expect(
      service.editEntry(
        {
          siteId: SITE,
          entryId: 'entry-1',
          practitionerId: OTHER_PRACTITIONER,
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(AgendaEntryHasEncounterError);
  });

  it('AG-192 does not open the same door to a booked appointment already in the room (AG-162)', () => {
    // The policy itself: the service checks the new hour first, so only the
    // pure rule tells a walk-in from a booking here.
    expect(() =>
      planEntryEdit(anEditRead({ status: 'CHECKED_IN', walkIn: false }), {
        practitionerId: OTHER_PRACTITIONER,
      }),
    ).toThrow(AgendaEntryNotEditableError);
    expect(
      planEntryEdit(anEditRead({ status: 'CHECKED_IN', walkIn: true }), {
        practitionerId: OTHER_PRACTITIONER,
      }).practitionerId,
    ).toBe(OTHER_PRACTITIONER);
  });

  it('AG-192 refuses a practitioner who does not work at the site', async () => {
    const { service } = serviceWith({
      entry: walkInInTheRoom(),
      editRead: anEditRead({ status: 'CHECKED_IN', walkIn: true }),
      context: {
        practitioner: {
          practitionerId: OTHER_PRACTITIONER,
          schedulable: true,
          siteIds: [],
          attendScopes: [null],
        },
        rules: [],
      },
    });

    await expect(
      service.editEntry(
        {
          siteId: SITE,
          entryId: 'entry-1',
          practitionerId: OTHER_PRACTITIONER,
        },
        REQUESTER,
      ),
    ).rejects.toBeInstanceOf(OutsideScheduleRuleError);
  });
});

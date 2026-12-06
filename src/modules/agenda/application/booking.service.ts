import { Inject, Injectable } from '@nestjs/common';
import { PinoLogger } from 'nestjs-pino';

import { PatientMergedError } from '../../../shared/domain/errors/patient-merged.error';
import {
  AGENDA_REPOSITORY,
  type AgendaEntryVersion,
  type AgendaRepository,
  type EntryEdit,
  type OverbookingRecord,
} from '../domain/agenda.repository';
import { AgendaEntryNotFoundError } from '../domain/agenda.errors';
import {
  checkBookingChannel,
  checkBookingFitsSchedule,
  checkBookingWindow,
  checkRoomBelongsToSite,
  resolveBookingParameters,
  type BookingChannel,
  type SiteBookingParameters,
} from '../domain/booking-policy';
import {
  assertOverbookingAdmitted,
  checkOverbookingAuthoriser,
  checkOverbookingCap,
  checkPractitionerIsThere,
  overbookingReasonOf,
} from '../domain/overbooking-policy';
import {
  editRelocates,
  planEntryEdit,
  editOnlyChangesPractitioner,
} from '../domain/entry-edit-policy';
import { ConsultationNotFoundError } from '../../../shared/domain/errors/master-data.errors';
import {
  clinicalDateOf,
  clinicalDayBounds,
} from '../../../shared/domain/clinic-time';
import { bookingWarningsFor } from '../domain/holiday-calendar';
import type { Requester } from '../../../shared/kernel/requester';
import { requirePractitionerAtSite } from './practitioner-at-site';
import type {
  BookAppointmentRequest,
  DeclaredOverbooking,
  BookedAppointment,
  EditEntryRequest,
  EditedAppointment,
} from './booking.types';

/**
 * Writing an appointment into the agenda, and moving or correcting it in place
 * (AG-020 to AG-035, AG-100 to AG-115, AG-162, AG-168).
 *
 * ONE SERVICE FOR BOTH because moving is judged as booking (AG-115): the same
 * window, merged chart, room, schedule and overbooking checks, in
 * `checkIntervalIsBookable`. A copy in a second service would be the day one
 * route enforces the site's window and the other does not.
 *
 * WHAT THIS SERVICE DOES NOT DO, and it is the load-bearing part: it never
 * asks whether a slot is free before writing. Two receptionists booking in the
 * same millisecond both read "free" and both write, so the arbitration belongs
 * to the `EXCLUDE USING gist` constraints (AG-023, AG-024, AG-030) and the
 * adapter translates their rejection. The authorisation decision is not here
 * either: the guard settled it from the route, including the site (AG-071).
 */
@Injectable()
export class BookingService {
  constructor(
    @Inject(AGENDA_REPOSITORY)
    private readonly agenda: AgendaRepository,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(BookingService.name);
  }

  /**
   * AG-020, AG-029. Books an appointment.
   *
   * ORDER OF THE CHECKS, and why. The channel first because it costs nothing
   * and a typo there needs no database at all. The site's booking window next
   * (AG-031 to AG-033): it is one row by primary key, and refusing "that hour
   * already passed" before reading a chart is both cheaper and the answer a
   * receptionist can act on. The merged chart next, because refusing at the
   * end would mean she finds out only after the schedule was read. The
   * schedule last, since it is the one that needs the rules. The overlap is
   * never checked: it is written and arbitrated.
   *
   * THE HOLIDAY IS NOT IN THAT LIST, and it is not an omission (AG-110,
   * D-019). A closed day does not refuse anything: it is read AFTER the write
   * and answered as a warning, because the clinic works many holidays and
   * refusing would push the case out of the system.
   */
  async book(
    request: BookAppointmentRequest,
    requester: Requester,
  ): Promise<BookedAppointment> {
    // Taken ONCE and handed to the pure policy, exactly as `transition` does:
    // the domain owns no clock, and two readings of `new Date()` inside one
    // booking could straddle a minute and judge the same request twice.
    const now = new Date();

    // AG-034. Returns the channel or refuses; there is no default, because
    // AG-080 reports by channel and an invented value reports a lie.
    const bookingChannel = checkBookingChannel(request.bookingChannel);

    // SP-028 (ADR-013). Before anything is read about the hour: the FK would
    // take an exam or a retired consultation, so the kind and the state are
    // asked here.
    if (request.serviceId !== undefined) {
      await this.requireActiveConsultation(request.serviceId);
    }

    /**
     * AG-035, AG-039, AG-100, AG-101, AG-103. Everything the exception has to
     * satisfy is decided HERE, before the insert, and what comes back is the
     * record that will be written with it — the reason already trimmed and the
     * authoriser already checked.
     *
     * `undefined` when no overbooking was declared, and then the row is
     * written the ordinary way. Nothing below infers an overbooking from an
     * interval that does not fit.
     */
    const overbooking = await this.checkIntervalIsBookable({
      siteId: request.siteId,
      practitionerId: request.practitionerId,
      patientId: request.patientId,
      roomId: request.roomId,
      startsAt: request.startsAt,
      endsAt: request.endsAt,
      channel: bookingChannel,
      overbooking: request.overbooking,
      requesterId: requester.userId,
      now,
    });

    const entry = await this.agenda.book({
      siteId: request.siteId,
      practitionerId: request.practitionerId,
      patientId: request.patientId,
      roomId: request.roomId,
      startsAt: request.startsAt,
      endsAt: request.endsAt,
      bookingChannel,
      // SP-028, second half: the type stays ON the appointment. The duration
      // it produced is already in `startsAt`/`endsAt`, and that is what makes
      // SP-024 true without a line of code — the stored interval owes nothing
      // to what the type's base duration says tomorrow.
      serviceId: request.serviceId,
      reason: request.reason,
      createdById: requester.userId,
      // AG-035, AG-036: the three fields of the exception travel together, or
      // the row is an ordinary appointment.
      overbooking,
    });

    /**
     * AG-074. The site and the fact, and nothing else.
     *
     * No patient identifier, no practitioner, no reason for the visit: "sabe
     * que hay una cita" is operational, "sabe quién va a qué" is health data.
     * Nothing is interpolated into the message either — the logger prunes by
     * allowlist, and a template string walks straight past it.
     */
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_ENTRY_BOOKED' },
      'appointment booked',
    );

    /**
     * AG-110. Said about the appointment THAT EXISTS, and only now.
     *
     * THE ORDER IS THE REQUIREMENT. Read before the insert, this would be a
     * warning about a booking that a constraint may still refuse — a sentence
     * about an appointment nobody has. Read here, it describes the stored row:
     * its site and the Ecuadorian date of its stored instant (AG-001), not the
     * ones that were asked for.
     *
     * NOTHING BRANCHES ON IT. The warning cannot turn into a refusal further
     * down, because there is no further down: the entry is already written and
     * the answer is a 201 either way.
     */
    const bookedDate = clinicalDateOf(entry.startsAt);
    const warnings = bookingWarningsFor(
      await this.agenda.holidaysFor({
        siteId: entry.siteId,
        date: bookedDate,
      }),
      bookedDate,
      entry.siteId,
    );

    return { entry, warnings };
  }

  /**
   * Everything that has to be true about an interval before it is written, and
   * that is NOT a race: AG-031 to AG-033, AG-027, AG-105, AG-012 to AG-014,
   * AG-028 and AG-104.
   *
   * SHARED BY BOOKING AND BY RESCHEDULING, and not by symmetry: the second
   * writes exactly the same kind of row as the first, so a copy of these
   * checks would mean the day one of them changes, one route enforces the
   * site's booking window and the other does not — an appointment moved to an
   * hour the same site refuses to book. The overlap is not among them: it is
   * written and arbitrated.
   *
   * THE ORDER IS THE CHEAPEST AND MOST ACTIONABLE FIRST. The site's booking
   * window is one row by primary key, and refusing "that hour already passed"
   * before reading a chart is both cheaper and the answer a receptionist can
   * act on. The merged chart next, because refusing at the end would mean she
   * finds out only after the schedule was read. The schedule last, since it is
   * the one that needs the rules.
   */
  private async checkIntervalIsBookable(input: {
    siteId: string;
    practitionerId: string;
    patientId: string;
    roomId?: string;
    startsAt: Date;
    endsAt: Date;
    channel: BookingChannel;
    /** AG-035. Absent on an ordinary booking and on every reschedule. */
    overbooking?: DeclaredOverbooking;
    /** AG-103. From the session, so the two people can be compared. */
    requesterId?: string;
    now: Date;
  }): Promise<OverbookingRecord | undefined> {
    /**
     * AG-031, AG-032, AG-033 against the parameters of THIS site (AG-094),
     * completed with the code defaults for whatever it does not state
     * (AG-095).
     *
     * AG-098 IS THIS LINE'S DOING, and it is worth naming: the parameters are
     * read at the instant of booking and applied to the booking being made.
     * Nothing here — and nothing anywhere in the module — walks the entries
     * that already exist, so changing the minimum lead cannot cancel,
     * revalidate or move an appointment somebody already has. The requirement
     * is satisfied by there being no such code path, which is why the test
     * for it asserts on stored rows rather than on a function.
     */
    const parameters = resolveBookingParameters(
      await this.agenda.siteParametersFor(input.siteId),
    );

    checkBookingWindow({
      startsAt: input.startsAt,
      now: input.now,
      channel: input.channel,
      parameters,
    });

    /**
     * AG-039 and AG-035, in that order and before any further read.
     *
     * THE SWITCH FIRST: if this site does not do overbookings there is nothing
     * to say about the reason, the authoriser or the cap — checking them would
     * answer «falta el motivo» about an exception the site refuses outright.
     * Both are pure and the parameters are already in hand, so a refusal here
     * costs no round trip at all.
     */
    let reason: string | null = null;
    if (input.overbooking !== undefined) {
      assertOverbookingAdmitted(parameters);
      reason = overbookingReasonOf(input.overbooking.reason);
    }

    /**
     * AG-027. A merged chart is refused with the surviving number.
     *
     * A patient that does NOT exist is deliberately not refused here: the
     * foreign key does it, at write time, without a read that a concurrent
     * merge could invalidate. Answering "not found" from here would also make
     * the endpoint an oracle for guessed identifiers.
     */
    const patient = await this.agenda.findPatientForBooking(input.patientId);
    if (patient?.mergedIntoMrn) {
      throw new PatientMergedError(patient.mergedIntoMrn);
    }

    /**
     * AG-071 through the body of the request.
     *
     * The site is in the path so the guard can settle the caller's scope
     * before any pipe runs — and the room went straight past it, because
     * nothing in the schema ties `agenda_entry.room_id` to
     * `agenda_entry.site_id`. Booking a room of another site occupies a
     * physical resource nobody here has scope over, and the entry never shows
     * on that site's agenda, which filters by `site_id`: the room looks free
     * and `agenda_entry_no_room_overlap` then refuses its legitimate booking
     * with nothing to explain why.
     *
     * IT IS AN APPLICATION CHECK BECAUSE THE DATABASE CANNOT ANSWER IT YET.
     * The lasting guarantee is a composite foreign key against
     * `site_room(id, site_id)`, and that is a migration.
     */
    if (input.roomId !== undefined) {
      checkRoomBelongsToSite(
        await this.agenda.roomSiteOf(input.roomId),
        input.siteId,
      );
    }

    // The weekly rules are wall clock, so they are read for the ECUADORIAN
    // date of the requested start: read in UTC, a 20:00 appointment would be
    // matched against the next day's rules.
    const { practitioner, rules } = await this.agenda.scheduleContextFor({
      practitionerId: input.practitionerId,
      siteId: input.siteId,
      date: clinicalDateOf(input.startsAt),
    });

    // AG-012, AG-013, AG-014, AG-028 and AG-104 in one pure call. A declared
    // overbooking excuses AG-028 and AG-104 — being off the grid is the whole
    // point of it — and NOTHING else: the practitioner still has to be
    // bookable and the duration still has to fit the site's atom.
    checkBookingFitsSchedule({
      request: {
        practitionerId: input.practitionerId,
        siteId: input.siteId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
      },
      rules,
      // D-021. The grid AG-012 and AG-104 judge against is the site's, read on
      // the same round trip and through the same AG-095 chain as the window.
      slotAtomMinutes: parameters.slotAtomMinutes,
      practitioner: practitioner ?? {
        practitionerId: input.practitionerId,
        schedulable: false,
        siteIds: [],
        attendScopes: [],
      },
      overbookingDeclared: input.overbooking !== undefined,
    });

    if (input.overbooking === undefined) return undefined;

    /**
     * AG-151 (D-069). The overbooking squeezes somebody into the consultation
     * of a practitioner WHO IS THERE: not on top of a block, and not where
     * they are at another site. After the grid check because that one is
     * pure and already in hand; before the authoriser, because «la médica no
     * está» is the answer the receptionist acts on first.
     */
    checkPractitionerIsThere({
      siteId: input.siteId,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      ...(await this.agenda.presenceOf({
        practitionerId: input.practitionerId,
        siteId: input.siteId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        date: clinicalDateOf(input.startsAt),
      })),
    });

    return this.authoriseOverbooking({
      siteId: input.siteId,
      practitionerId: input.practitionerId,
      startsAt: input.startsAt,
      authorisedById: input.overbooking.authorisedById,
      requesterId: input.requesterId,
      reason,
      parameters,
    });
  }

  /**
   * AG-100, AG-101, AG-103. The two questions an overbooking cannot answer on
   * its own: may this person authorise it, and does it still fit under the
   * cap of that day.
   *
   * THE TWO READS GO TOGETHER because neither depends on the other and both
   * are on the path of an urgency, where the person at the counter is waiting.
   *
   * THE ORDER OF THE REFUSALS IS NOT THE ORDER OF THE READS. Authorisation is
   * judged first: «pídaselo al médico» is something recepción can do right
   * now, while «ya no caben más hoy» ends the conversation — and hearing the
   * second when the first is also true would send her to authorise a booking
   * that was never going to be accepted.
   *
   * NOTHING IS WRITTEN HERE (AG-101 says so literally: «NO DEBERÁ crear la
   * entrada»). What comes back is the record the insert will carry.
   */
  private async authoriseOverbooking(input: {
    siteId: string;
    practitionerId: string;
    startsAt: Date;
    authorisedById: string;
    requesterId?: string;
    reason: string | null;
    parameters: SiteBookingParameters;
  }): Promise<OverbookingRecord> {
    /**
     * AG-100, AG-001. The cap is counted over the CLINICAL date of the start,
     * delimited in `America/Guayaquil` — never with a `::date` in SQL, which
     * uses the session's zone: an overbooking at 19:30 would then count
     * against the following day and the cap would stop limiting the evenings,
     * which is exactly when it gets abused.
     */
    const { startsAt, endsAtExclusive } = clinicalDayBounds(
      clinicalDateOf(input.startsAt),
    );

    const [permissions, used] = await Promise.all([
      this.agenda.authoriserPermissions({
        userId: input.authorisedById,
        siteId: input.siteId,
      }),
      this.agenda.overbookingCount({
        siteId: input.siteId,
        practitionerId: input.practitionerId,
        from: startsAt,
        untilExclusive: endsAtExclusive,
      }),
    ]);

    checkOverbookingAuthoriser({
      authorisedById: input.authorisedById,
      // An overbooking always has a requester: `book` is the only caller and
      // it takes the id from the session. The fallback states that rather than
      // letting `undefined` compare equal to nothing and quietly skip AG-103.
      requesterId: input.requesterId ?? '',
      authoriserPermissions: permissions,
      requiredPermission: input.parameters.overbookingPermission,
    });

    checkOverbookingCap({ used, cap: input.parameters.overbookingCap });

    return { reason: input.reason, authorisedById: input.authorisedById };
  }

  /**
   * AG-050 to AG-052, AG-115, AG-162 (D-127). Edits the SAME appointment:
   * moves it, changes who attends it, its type, its room, its motive, its
   * channel or, before the arrival, its patient. The previous row is archived
   * by the base (`trg_agenda_entry_record_version`).
   *
   * WHAT IS CHECKED BEFORE THE TRANSACTION. A change of interval, practitioner,
   * type, channel or patient is judged by the same checks a fresh booking gets
   * (AG-115), against the values the appointment will HAVE. The overlap is
   * never checked here: the `EXCLUDE` constraints arbitrate it, and their
   * refusal leaves the row as it was (AG-052).
   */
  async editEntry(
    request: EditEntryRequest,
    requester: Requester,
  ): Promise<EditedAppointment> {
    // Taken ONCE: the same instant stamps the edit and judges the window.
    const now = new Date();

    const current = await this.agenda.findEntry({
      siteId: request.siteId,
      entryId: request.entryId,
    });
    // AG-071: one answer for "does not exist", "another site" and "a block".
    if (current === null || current.kind !== 'APPOINTMENT') {
      throw new AgendaEntryNotFoundError();
    }

    const bookingChannel =
      request.bookingChannel === undefined
        ? undefined
        : checkBookingChannel(request.bookingChannel);
    // SP-028, AG-115. Only a consultation CHOSEN NOW is judged: sending back
    // the one the appointment holds is not choosing it, and an appointment
    // whose consultation was retired after booking must still be movable
    // (SP-024 rules forwards).
    if (
      request.serviceId !== undefined &&
      request.serviceId !== current.serviceId
    ) {
      await this.requireActiveConsultation(request.serviceId);
    }
    const edit: EntryEdit = {
      startsAt: request.startsAt,
      endsAt: request.endsAt,
      practitionerId: request.practitionerId,
      serviceId: request.serviceId,
      roomId: request.roomId,
      reason: request.reason === undefined ? undefined : request.reason?.trim() || null, // prettier-ignore
      bookingChannel,
      patientId: request.patientId,
    };

    /**
     * AG-162 (review, P1). Only a NEW HOUR or a NEW PRACTITIONER is judged
     * like a booking — window, lead time, schedule. Correcting the patient,
     * the channel or the type of an appointment that keeps its hour is not a
     * booking made now: it is fixing the one that exists, also once its hour
     * started. The merged chart and the `EXCLUDE` constraints still apply.
     */
    const relocates = editRelocates(edit);
    if (!relocates && request.roomId) {
      // AG-105 only: a room change of an appointment that is not moving is
      // not a booking, and the window of AG-031 does not apply to it.
      checkRoomBelongsToSite(
        await this.agenda.roomSiteOf(request.roomId),
        request.siteId,
      );
    }
    if (!relocates && request.patientId !== undefined) {
      // AG-027, the one booking check a patient change needs on its own.
      const patient = await this.agenda.findPatientForBooking(
        request.patientId,
      );
      if (patient?.mergedIntoMrn) {
        throw new PatientMergedError(patient.mergedIntoMrn);
      }
    }
    // AG-162 (review, M-2). The motive of the visit was the previous
    // patient's: it does not travel to the new one unless written again.
    if (
      request.patientId !== undefined &&
      request.patientId !== current.patientId &&
      edit.reason === undefined
    ) {
      edit.reason = null;
    }
    /**
     * AG-192. A walk-in in the room handed to another practitioner keeps its
     * hour and stays off the calendar: it is not a booking, so neither the
     * window nor the schedule judge it — only that the new practitioner
     * works at this site. The policy refuses it once an attention exists.
     */
    const walkInHandover =
      current.walkInAt !== null && editOnlyChangesPractitioner(edit);
    if (walkInHandover && request.practitionerId !== undefined) {
      await requirePractitionerAtSite(
        this.agenda,
        request.practitionerId,
        request.siteId,
        now,
      );
    } else if (relocates) {
      await this.checkIntervalIsBookable({
        siteId: request.siteId,
        practitionerId: request.practitionerId ?? current.practitionerId,
        patientId: request.patientId ?? current.patientId ?? '',
        roomId: (request.roomId === undefined ? current.roomId : request.roomId) ?? undefined, // prettier-ignore
        startsAt: request.startsAt ?? current.startsAt,
        endsAt: request.endsAt ?? current.endsAt,
        channel: bookingChannel ?? current.bookingChannel ?? 'PHONE',
        now,
      });
    }
    // AG-162. A RELOCATED overbooking is now an ordinary appointment that
    // fits the grid (checked above); its authorisation stays in the version.
    // One that keeps its hour keeps its exception (review, M-1).
    if (relocates && !current.blocksCalendar && !walkInHandover) {
      edit.clearOverbooking = true;
    }

    const entry = await this.agenda.editEntry(
      {
        siteId: request.siteId,
        entryId: request.entryId,
        // AG-051: who edited comes from the session, never from the body.
        editedById: requester.userId,
        at: now,
      },
      (read) => planEntryEdit(read, edit),
    );

    // AG-074. The site and the fact; nothing interpolated.
    this.logger.info(
      { site_id: entry.siteId, action: 'AGENDA_ENTRY_EDITED' },
      'appointment edited',
    );

    // AG-110, read about the entry THAT EXISTS, exactly as booking does.
    const bookedDate = clinicalDateOf(entry.startsAt);
    const warnings =
      request.startsAt === undefined
        ? []
        : bookingWarningsFor(
            await this.agenda.holidaysFor({
              siteId: entry.siteId,
              date: bookedDate,
            }),
            bookedDate,
            entry.siteId,
          );

    return { entry, warnings };
  }

  /** AG-168. The versions an edit replaced, newest first. */
  async entryVersions(request: {
    siteId: string;
    entryId: string;
  }): Promise<AgendaEntryVersion[]> {
    const entry = await this.agenda.findEntry(request);
    if (entry === null) throw new AgendaEntryNotFoundError();
    return this.agenda.entryVersions(request);
  }

  /** SP-028. `CONSULTATION_NOT_FOUND` unless it is an active consultation. */
  private async requireActiveConsultation(serviceId: string): Promise<void> {
    if (!(await this.agenda.isActiveConsultation(serviceId))) {
      throw new ConsultationNotFoundError();
    }
  }
}

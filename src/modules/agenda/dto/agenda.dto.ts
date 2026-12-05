import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

// AG-018: las liberadas se dejan fuera salvo que se pidan EXPLÍCITAMENTE.
import { explicitFlag } from '../../../shared/http/query-flag';
import { DELAY_BUCKETS } from '../domain/late-arrival-metric';
import { TRIAGE_LEVELS } from '../domain/triage';
import { UNATTENDED_REASONS } from '../domain/unattended-appointment';

import {
  type ClinicalDate,
  MAX_RANGE_DAYS,
  clinicalDaySpan,
  parseClinicalDate,
} from '../../../shared/domain/clinic-time';

/**
 * `z.iso.date` guarantees the FORMAT; `parseClinicalDate` additionally rejects
 * impossible calendar dates (2026-02-30) and brands the result, so everything
 * past this boundary carries `ClinicalDate` and the compiler refuses raw
 * strings. The try/catch keeps an invalid date a per-field 422 instead of an
 * escaped RangeError.
 */
export const clinicalDateField = (message: string) =>
  z.iso.date(message).transform((value, ctx): ClinicalDate => {
    try {
      return parseClinicalDate(value);
    } catch {
      ctx.addIssue({ code: 'custom', message });
      return z.NEVER;
    }
  });

/**
 * The agenda contract, requests and responses.
 *
 * Responses are schemas too, not bare interfaces: `clinica-web` generates its
 * types from the OpenAPI document, and a response Swagger cannot see arrives
 * on the other side typed as `never`.
 *
 * Wording follows ADR-005: a complete sentence, capitalised, no trailing
 * period, telling the user what to do.
 */

const KIND = z.enum(['APPOINTMENT', 'BLOCK']);

const STATUS = z.enum([
  'BOOKED',
  'CONFIRMED',
  'CHECKED_IN',
  'IN_PROGRESS',
  'FULFILLED',
  'CANCELLED',
  'NO_SHOW',
  'BLOCKED',
  // AG-116, AG-117. The two outcomes the machine did not have. They appear in
  // the RESPONSE union because a stored entry can be in either; whether a
  // client may ASK for them is `transitionStatusSchema`'s business.
  'LEFT_WITHOUT_BEING_SEEN',
  'ENTERED_IN_ERROR',
]);

/**
 * AG-121. Where the patient is, on the axis the appointment status does not
 * carry.
 *
 * READ-ONLY IN THIS FILE, AND THAT IS THE REQUIREMENT. No request schema
 * accepts one of these values: AG-122 forbids any route that sets
 * `IN_PREPARATION`, `READY`, `RECEIVING_CARE`, `ON_LEAVE` or `DEPARTED`,
 * because a board that can be typed is a board that drifts from the record.
 * `ARRIVED` is written by the check-in effect and is not typed here either.
 */
const SUBJECT_STATUS = z.enum([
  'ARRIVED',
  'IN_PREPARATION',
  'READY',
  'RECEIVING_CARE',
  'ON_LEAVE',
  'DEPARTED',
]);

const BOOKING_CHANNEL = z.enum(['PHONE', 'WALK_IN', 'WEB', 'REFERRAL']);

/**
 * An instant, with its offset stated.
 *
 * The offset is REQUIRED: `2026-09-14T08:00:00` with nothing after it means
 * whatever the reader's clock happens to say, and the appointment would land
 * five hours away from where recepción meant it. The client sends `…Z` or
 * `…-05:00`; the server never guesses.
 */
const instant = (label: string) =>
  z.iso.datetime({
    offset: true,
    error: `${label} debe incluir la fecha, la hora y su zona horaria`,
  });

/**
 * AG-178. How many days one request for the agenda may span. It bounds the
 * QUERY, and is not clinic policy. The whole site — every practitioner — for a
 * week, which is what the week view asks for (seven days, Monday to Sunday);
 * one practitioner for
 * a month. The site for a month is a month view, which does not exist yet:
 * until it does, nothing on screen needs a month of every column, and one
 * request for it would read every row of the site for 31 days.
 * `MAX_RANGE_DAYS` (a year) is the bound of the derived availability, which
 * reads rules and not rows.
 */
export const MAX_AGENDA_RANGE_DAYS = 31;
export const MAX_SITE_AGENDA_RANGE_DAYS = 7;

export const dailyAgendaQuerySchema = z
  .object({
    /**
     * The ECUADORIAN calendar date, not a range of instants. The service turns
     * it into `[00:00, 24:00)` in `America/Guayaquil` (AG-017).
     */
    date: clinicalDateField(
      'Indique la fecha en formato AAAA-MM-DD',
    ).optional(),
    /**
     * AG-178. The same, for several days at once: both ECUADORIAN dates, `to`
     * included. The week view asks once instead of once per day.
     */
    from: clinicalDateField(
      'Indique la fecha inicial en formato AAAA-MM-DD',
    ).optional(),
    to: clinicalDateField(
      'Indique la fecha final en formato AAAA-MM-DD',
    ).optional(),
    practitionerId: z.uuid('Seleccione un profesional de la lista').optional(),
    roomId: z.uuid('Seleccione un consultorio de la lista').optional(),
    /** AG-018. */
    includeReleased: explicitFlag,
  })
  .superRefine((query, ctx) => {
    const ranged = query.from !== undefined || query.to !== undefined;
    if (query.date !== undefined && ranged) {
      ctx.addIssue({
        code: 'custom',
        path: ['date'],
        message: 'Indique un día o un rango de fechas, no los dos',
      });
      return;
    }
    if (!ranged) {
      if (query.date === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['date'],
          message: 'Indique la fecha en formato AAAA-MM-DD',
        });
      }
      return;
    }
    if (query.from === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['from'],
        message: 'Indique la fecha inicial en formato AAAA-MM-DD',
      });
      return;
    }
    if (query.to === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'Indique la fecha final en formato AAAA-MM-DD',
      });
      return;
    }
    const span = clinicalDaySpan(query.from, query.to);
    if (span === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message: 'La fecha final no puede ser anterior a la inicial',
      });
      return;
    }
    const limit =
      query.practitionerId === undefined
        ? MAX_SITE_AGENDA_RANGE_DAYS
        : MAX_AGENDA_RANGE_DAYS;
    if (span > limit) {
      ctx.addIssue({
        code: 'custom',
        path: ['to'],
        message:
          query.practitionerId === undefined
            ? `Sin profesional, el rango no puede superar ${limit} días`
            : `El rango no puede superar ${limit} días`,
      });
    }
  });
/** Query of GET /agenda/sites/:siteId/entries. */
export class DailyAgendaQueryDto extends createZodDto(dailyAgendaQuerySchema) {}

/**
 * AG-020: patient, practitioner, site, start and end are all required.
 *
 * THE SITE IS NOT IN THE BODY: it is the `:siteId` of the route, so the guard
 * can check the caller's scope over it before any pipe runs (AG-071). Guards
 * see route parameters and an unvalidated body, which is why an authorisation
 * decision may only be taken on the former.
 */
export const bookAppointmentSchema = z
  .object({
    patientId: z.uuid('Seleccione el paciente de la cita'),
    practitionerId: z.uuid('Seleccione el profesional que atenderá'),
    roomId: z.uuid('Seleccione un consultorio de la lista').optional(),
    startsAt: instant('La hora de inicio'),
    endsAt: instant('La hora de fin'),
    /**
     * AG-029, AG-034. A STRING here, not an enum, and that is deliberate: the
     * four admitted values are decided by `checkBookingChannel` in the domain,
     * which answers `INVALID_BOOKING_CHANNEL` and names them. Declaring the enum
     * here would answer a generic `VALIDATION_FAILED` instead, and the
     * requirement names the code.
     */
    bookingChannel: z.string({ error: 'Indique cómo se solicitó la cita' }),
    /**
     * SP-028. `service.id` of an ACTIVE consultation (ADR-013) — the clinic's
     * own service with its duration (BI-279), NOT a concept of the MSP
     * clinical catalogue. Anything else answers `CONSULTATION_NOT_FOUND`.
     */
    serviceId: z.uuid('Seleccione una consulta válida').optional(),
    /**
     * Free text a receptionist types. It may carry a reason for the visit, which
     * is health data: it is stored, and it never reaches a log (AG-074).
     */
    reason: z
      .string()
      .trim()
      .max(512, 'El motivo no puede superar 512 caracteres')
      .optional(),
    /**
     * AG-035, D-005. The caller DECLARES a deliberate overbooking.
     *
     * THREE FLAT FIELDS AND AN EXPLICIT FLAG, rather than one nested object.
     * The flag is what makes the exception something asked for instead of
     * inferred: without it, «trae autorizador» would mean «sobrecupo», and a
     * client that sent the field by mistake would break the grid silently. And
     * flat, because every refusal about them is a per-field 422 whose path the
     * form has to match — `overbookingReason`, not `overbooking.reason`.
     */
    overbooking: z.boolean().optional(),
    /**
     * AG-035. Why the grid is being broken. ADMINISTRATIVE, and that is why it
     * is a field of its own and not `reason` above: `reason` is where recepción
     * writes the motive for the visit, which is health data no listing serves
     * back (AG-072, AG-074). This one travels in every listing (AG-036).
     */
    overbookingReason: z
      .string()
      .trim()
      .max(512, 'El motivo del sobrecupo no puede superar 512 caracteres')
      .optional(),
    /**
     * AG-101, AG-103. WHO authorises it — the doctor who will see the urgency,
     * not whoever is booking. The server compares it against the session, so
     * sending one's own id is refused unless the account holds
     * `agenda:overbook:self`.
     */
    overbookingAuthorisedById: z
      .uuid('Seleccione quién autoriza el sobrecupo')
      .optional(),
  })
  .superRefine((value, ctx) => {
    // AG-035. The authoriser is demanded PER FIELD so the form highlights
    // the box that is missing; the base says it again
    // (`agenda_entry_overbooking_coherence`). The reason is optional since
    // D-126: a pick from a short list.
    if (value.overbooking === true) {
      if (!value.overbookingAuthorisedById) {
        ctx.addIssue({
          code: 'custom',
          path: ['overbookingAuthorisedById'],
          message: 'Indique quién autoriza el sobrecupo',
        });
      }
      return;
    }

    /**
     * AND THE OTHER DIRECTION, which matters more than it looks: a body that
     * carries a reason and an authoriser WITHOUT the flag would otherwise be
     * stored as an ordinary appointment with both fields dropped on the floor
     * — the caller believing an exception was recorded, the record saying
     * nothing. Refusing is the only answer that cannot be misread.
     */
    for (const field of [
      'overbookingReason',
      'overbookingAuthorisedById',
    ] as const) {
      if (value[field] !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [field],
          message: 'Marque la cita como sobrecupo para poder indicarlo',
        });
      }
    }
  });
/** Body of POST /agenda/sites/:siteId/entries. */
export class BookAppointmentDto extends createZodDto(bookAppointmentSchema) {}

/**
 * AG-037, AG-038. Closing a stretch of a practitioner's agenda.
 *
 * NO PATIENT, NO CHANNEL AND NO TYPE OF ATTENTION, and none of the three is an
 * omission: a block has no patient (AG-021), nobody requests it by telephone
 * (AG-034) and nothing is being attended. The site is the `:siteId` of the
 * route, like every other route of this controller (AG-071).
 */
export const blockAgendaSchema = z
  .object({
    practitionerId: z.uuid('Seleccione el profesional cuya agenda se bloquea'),
    /** The theatre or consulting room the block takes with it, if any. */
    roomId: z.uuid('Seleccione un consultorio de la lista').optional(),
    startsAt: instant('La hora de inicio'),
    endsAt: instant('La hora de fin'),
    /**
     * Why the agenda is closed — «Quirófano», «Vacaciones».
     *
     * OPTIONAL, AND STORED WITHOUT BEING SERVED BACK. It lands in the same
     * `reason` column the day's listing never reads (AG-072, AG-074): the line
     * this module draws is by column and not by row, so a block shows its
     * interval and not its motive. Demanding a reason nobody can read on
     * screen would be asking for typing that helps no one.
     */
    reason: z
      .string()
      .trim()
      .max(512, 'El motivo no puede superar 512 caracteres')
      .optional(),
  })
  .refine((value) => new Date(value.endsAt) > new Date(value.startsAt), {
    // AG-022 at the boundary. `agenda_entry_time_order` says it again in the
    // base; this is what turns it into a message about the box to correct.
    error: 'La hora de fin debe ser posterior a la de inicio',
    path: ['endsAt'],
  });
/** Body of POST /agenda/sites/:siteId/blocks. */
export class BlockAgendaDto extends createZodDto(blockAgendaSchema) {}

/**
 * AG-040 to AG-044: one transition of one appointment.
 *
 * `to` IS an enum here, unlike `bookingChannel` above, and the asymmetry is
 * reasoned: AG-034 names the code the channel must answer with, so the domain
 * must be the one refusing it. No requirement names a code for an unknown
 * TARGET status — an unlisted `to` is a malformed request, not a state
 * conflict, and the generic per-field 422 is the honest answer. `BOOKED` and
 * `BLOCKED` are not offered: nothing returns to BOOKED, and BLOCKED belongs
 * to blocks alone (AG-046).
 */
export const transitionStatusSchema = z
  .object({
    to: z.enum(
      [
        'CONFIRMED',
        'CHECKED_IN',
        'IN_PROGRESS',
        'FULFILLED',
        'CANCELLED',
        'NO_SHOW',
        // AG-116, AG-117. Which of the two is admissible FROM WHERE is the
        // status machine's decision, not this schema's: it is a state
        // conflict (409) and not a malformed body.
        'LEFT_WITHOUT_BEING_SEEN',
        'ENTERED_IN_ERROR',
      ],
      { error: 'Indique el estado al que pasa la cita' },
    ),
    /**
     * Free text a receptionist types; it can carry health data, so it is
     * stored (history `note`, and `cancellation_note` on an annulment) and
     * never logged nor served back in listings (AG-074).
     */
    reason: z
      .string()
      .trim()
      .max(512, 'El motivo no puede superar 512 caracteres')
      .optional(),
    /**
     * AG-128, Ley 77 art. 10. The emergency call, on the arrival and nowhere
     * else. NO DEFAULT: a box that is born «no» and can be left alone proves
     * that nobody touched it, not that anybody assessed anything.
     */
    emergency: z.boolean().optional(),
    /**
     * AG-128. What whoever made the call wrote. Free text about a patient's
     * condition: stored, never logged, never served back (AG-074).
     */
    emergencyNote: z
      .string()
      .trim()
      .max(500, 'La nota no puede superar 500 caracteres')
      .optional(),
    // AG-191 (D-306 §3, D-307 §11). NO COVERAGE AND NO PAYER: the payer is
    // chosen at the cashier, and nothing of the arrival depends on payment
    // (Ley 77 art. 9, the half of AG-131 that stands). A body that still
    // carries `coverageCheckSkippedReason` has it stripped here.
    /** AG-193. The Manchester colour given with the arrival, if known. */
    triageLevel: z
      .enum(TRIAGE_LEVELS, { error: 'Elija un color de la lista' })
      .optional(),
  })
  .superRefine((value, ctx) => {
    // AG-044, AG-116, AG-117: the reason of an annulment, a departure or a
    // retraction is optional (D-126). The history row says who and when.
    /**
     * AG-128. The arrival carries the call or it is not recorded.
     *
     * `undefined` AND NOT FALSY: `false` is the ordinary answer and has to be
     * recordable, because «se calificó y no era una emergencia» is the half
     * of art. 10 that proves the call was made at all.
     */
    if (value.to === 'CHECKED_IN' && value.emergency === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['emergency'],
        message: 'Indique sí o no: la calificación es obligatoria al llegar',
      });
    }
    // AG-193. El color viaja con la llegada y sólo con ella: en otra
    // transición se ignoraría en silencio (revisión M6).
    if (value.triageLevel !== undefined && value.to !== 'CHECKED_IN') {
      ctx.addIssue({
        code: 'custom',
        path: ['triageLevel'],
        message: 'La prioridad se indica al registrar la llegada',
      });
    }
  });
/** Body of POST /agenda/sites/:siteId/entries/:entryId/status. */
export class TransitionStatusDto extends createZodDto(transitionStatusSchema) {}

/**
 * AG-201 (D-306 §4, D-307 §8). «Viene referido»: the object present means the
 * box was ticked, and then the establishment of origin is required. The date
 * and the reason are optional; whether the date is after the day of the
 * arrival is the domain's to say (`REFERRAL_DATE_IN_FUTURE`), because only it
 * knows the instant of the arrival. The reason is health data: never logged.
 */
export const arrivalReferralSchema = z.object({
  origin: z
    .string({ error: 'Escriba de qué establecimiento viene referido' })
    .trim()
    .min(1, 'Escriba de qué establecimiento viene referido')
    .max(200, 'El establecimiento no puede superar 200 caracteres'),
  referredOn: clinicalDateField(
    'Indique la fecha de la referencia como AAAA-MM-DD',
  ).optional(),
  reason: z
    .string()
    .trim()
    .max(500, 'El motivo de la referencia no puede superar 500 caracteres')
    .optional(),
});

/**
 * AG-204. The arrival of an appointment through its own route: the art. 10
 * call (required, with its own code, by the service) and the colour.
 *
 * AG-191: no coverage, no payer, no first visit, no hour, no room.
 */
export const arrivalSchema = z.object({
  emergency: z.boolean().optional(),
  emergencyNote: z
    .string()
    .trim()
    .max(500, 'La nota no puede superar 500 caracteres')
    .optional(),
  triageLevel: z
    .enum(TRIAGE_LEVELS, { error: 'Elija un color de la lista' })
    .optional(),
  /** AG-201. «Viene referido», with the arrival. */
  referral: arrivalReferralSchema.optional(),
});
/** Body of POST /agenda/sites/:siteId/entries/:entryId/arrival. */
export class ArrivalDto extends createZodDto(arrivalSchema) {}

/**
 * AG-190. «Llegó sin cita»: who, why and with whom, and the art. 10 call.
 *
 * NO HOUR, NO ROOM, NO CHANNEL, NO PAYER (D-306 §2–§3): the patient is here,
 * the channel is the counter, and nothing of the arrival depends on payment.
 */
export const walkInSchema = z.object({
  patientId: z.uuid({ error: 'Elija al paciente' }),
  practitionerId: z.uuid({ error: 'Elija al profesional' }),
  /** The motive of the visit: health data, stored and never logged. */
  reason: z
    .string()
    .trim()
    .max(512, 'El motivo no puede superar 512 caracteres')
    .optional(),
  /** AG-128. Required by the service, with its own code, like the arrival. */
  emergency: z.boolean().optional(),
  emergencyNote: z
    .string()
    .trim()
    .max(500, 'La nota no puede superar 500 caracteres')
    .optional(),
  triageLevel: z
    .enum(TRIAGE_LEVELS, { error: 'Elija un color de la lista' })
    .optional(),
  /** AG-201. «Viene referido», with the arrival. */
  referral: arrivalReferralSchema.optional(),
});
/** Body of POST /agenda/sites/:siteId/walk-ins. */
export class WalkInDto extends createZodDto(walkInSchema) {}

/** AG-193, AG-194. A colour for a waiting patient; why, when it goes down. */
export const triageSchema = z.object({
  level: z.enum(TRIAGE_LEVELS, { error: 'Elija un color de la lista' }),
  reason: z
    .string()
    .trim()
    .max(500, 'El motivo no puede superar 500 caracteres')
    .optional(),
});
/** Body of POST /agenda/sites/:siteId/entries/:entryId/triage. */
export class TriageDto extends createZodDto(triageSchema) {}

/** AG-192. Who can take a walk-in now, and the one to propose. */
export const walkInPractitionersSchema = z.object({
  practitioners: z.array(z.object({ id: z.uuid(), name: z.string() })),
  proposedId: z.uuid().nullable(),
});
export class WalkInPractitionersDto extends createZodDto(
  walkInPractitionersSchema,
) {}
export type WalkInPractitionersResponse = z.infer<
  typeof walkInPractitionersSchema
>;

export const agendaEntrySchema = z.object({
  id: z.uuid(),
  kind: KIND,
  siteId: z.uuid(),
  practitionerId: z.uuid(),
  roomId: z.uuid().nullable(),
  /** `null` on a block, which has no patient (AG-021). */
  patientId: z.uuid().nullable(),
  /**
   * Filing order («Andrade, Rosa»), for the calendar card. Identification is
   * operational; the REASON stays out of the listing (AG-072/074).
   */
  patientName: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  status: STATUS,
  /** AG-036: `false` is a deliberate overbooking, distinguishable without a second call. */
  blocksCalendar: z.boolean(),
  /**
   * AG-036. The other half of «distinguirlo sin consultar otra vez»: WHY the
   * grid was broken, and WHO said it could be.
   *
   * PRESENT ON EVERY ROW AND NOT ONLY ON THE OVERBOOKINGS — `null` elsewhere —
   * because a field that appears only sometimes is a field clients forget to
   * read. What makes serving it safe is that it is a COLUMN OF ITS OWN: this
   * is administrative text, and the free text where recepción may write a
   * motive for the visit (`reason`) is still not in this response and will not
   * be (AG-072, AG-074, SC-006).
   */
  overbookingReason: z.string().nullable(),
  overbookingAuthorisedById: z.uuid().nullable(),
  /**
   * AG-018. Present on every row, not only on the released ones: a client that
   * asked for them has to be able to tell which is which, and a field that
   * appears only sometimes is a field that gets forgotten.
   */
  releasedAt: z.iso.datetime().nullable(),
  /** AG-041. The real instant of arrival, `null` until it happens. */
  checkedInAt: z.iso.datetime().nullable(),
  /**
   * AG-118. `checkedInAt − startsAt` in minutes, WITH ITS SIGN — negative
   * means the patient arrived early — and `null` while nobody has arrived.
   *
   * COMPUTED ON EVERY READ AND STORED NOWHERE, which is the property that
   * keeps it true. It is also why late arrival is not a status: a stored copy
   * of this subtraction would age, and `CHECKED_IN` would have to be true at
   * the same time as `LATE_ARRIVAL`.
   */
  arrivalDelayMinutes: z.number().int().nullable(),
  /**
   * AG-121. Where the PATIENT is, and when they got there — a different axis
   * from `status`, never derived from it nor it from this. Both `null` before
   * the arrival (AG-127) and on every block (AG-021).
   */
  subjectStatus: SUBJECT_STATUS.nullable(),
  subjectStatusAt: z.iso.datetime().nullable(),
  /**
   * AG-128, Ley 77 art. 10. That the emergency call was made at the arrival,
   * and separately whether it came out affirmative.
   *
   * TWO FIELDS, because one cannot tell «se calificó y no era una emergencia»
   * from «nadie calificó nada», and proving the second is the whole of art.
   * 10. The NOTE is not served: it is free text about a patient's condition
   * and this response is read by anyone with `agenda:read` over the site,
   * with no row in `access_audit` (AG-072, AG-074).
   */
  emergencyAssessedAt: z.iso.datetime().nullable(),
  emergencyFlaggedAt: z.iso.datetime().nullable(),
  bookingChannel: BOOKING_CHANNEL.nullable(),
  /** SP-028: the consultation recepción chose, `service.id`. */
  serviceId: z.uuid().nullable(),
  /**
   * NO `reason` IN THE RESPONSE (AG-072, AG-074, SC-006). It is accepted on
   * the way in and stored; it is not served back, because the day's list is
   * read by anyone with `agenda:read` over the site and leaves no row in
   * `access_audit`.
   *
   * AG-036 NEEDED THE REASON OF AN OVERBOOKING, and it did NOT come back
   * through this door: E4 gave it a column of its own
   * (`overbookingReason`, above). Serving `reason` «only when it is an
   * overbooking» would have been conditional exposure of PHI — nothing stops
   * the same text being written there — and a condition in a serialiser is not
   * a guarantee.
   */
  createdById: z.uuid().nullable(),
  /**
   * AG-051. The other end of a reschedule, in BOTH directions.
   *
   * IDENTIFIERS AND NOT AN EMBEDDED ENTRY: nesting a whole appointment inside
   * another would put a second copy of every field into the response, and the
   * two would age differently. A client that needs the other one lists its day.
   *
   * `rescheduledFromId` is the stored column; `rescheduledToId` is that same
   * column read backwards through `agenda_entry_one_reschedule_per_entry`.
   * Both `null` on an appointment booked directly and never moved, which is
   * almost every one of them.
   */
  rescheduledFromId: z.uuid().nullable(),
  rescheduledToId: z.uuid().nullable(),
  /**
   * AG-150. El estado de la atención VIVA de la cita, o `null`. Sólo el
   * estado: el identificador de la atención no viaja con la agenda, que ve
   * quien quizá no tiene `record:read`.
   */
  attention: z
    .enum(['OPEN', 'ON_HOLD', 'DISCONTINUED', 'DISCHARGED', 'COMPLETED'])
    .nullable(),
  /**
   * AG-120. Quién la pasó a atención con la llegada por encima del margen de
   * la sede, y cuándo; `null` si no hizo falta.
   */
  lateAdmission: z
    .object({ byName: z.string(), at: z.iso.datetime() })
    .nullable(),
  /**
   * AG-173 (D-170 §5). Cuándo una llegada en emergencia la trajo de otro día
   * a hoy; sin calendario por eso y no por sobrecupo. `null` si no.
   */
  emergencyMovedAt: z.iso.datetime().nullable(),
  /** AG-190. Cuándo se registró como llegada sin cita; `null` si se reservó. */
  walkInAt: z.iso.datetime().nullable(),
  /** AG-193. El color de Manchester vigente; `null` si nadie lo clasificó aún. */
  triageLevel: z.enum(TRIAGE_LEVELS).nullable(),
  triageLevelAt: z.iso.datetime().nullable(),
  /** AG-129, AG-175. A quién avisó la calificación de emergencia, y si lo vio. */
  emergencyAlerts: z.array(
    z.object({
      recipientName: z.string(),
      alertedAt: z.iso.datetime(),
      acknowledgedAt: z.iso.datetime().nullable(),
      /** AG-183. Tenía horario en la sede al recibirlo: sólo su «Enterado» quita la marca. */
      onDuty: z.boolean(),
    }),
  ),
});
/** One entry as every listing serves it; also the response of creating and releasing a block. */
export class AgendaEntryDto extends createZodDto(agendaEntrySchema) {}

/**
 * AG-110. The appointment that was created, plus what is worth saying about it.
 *
 * THE WARNINGS RIDE IN A 201 AND NEVER IN A PROBLEM DOCUMENT. Present and
 * empty when there is nothing to say; never a refusal. The booking already
 * happened when this travels — a holiday does not block it, because a clinic
 * with A&E works the 25th of December and refusing would only push that case
 * out of the system (D-019, the reasoning of D-005).
 *
 * SENTENCES AND NOT CODES, like `RolePermissions.warnings` of `auth`
 * (AU-034): the text names a holiday an administrator typed in freely, so
 * there is nothing stable for a client to branch on and inventing a code would
 * mean maintaining a second vocabulary for rows nobody enumerates.
 *
 * ONLY ON THE BOOKING RESPONSE, not on `AgendaEntryDto`: a warning is about a
 * change somebody is making, and carrying it on every listed row would train
 * people to ignore it (the same line `auth` draws between reading a role and
 * saving one).
 */
export const bookedAppointmentSchema = agendaEntrySchema.extend({
  warnings: z.array(z.string()).readonly(),
});
/** Response of POST /agenda/sites/:siteId/entries. */
export class BookedAppointmentDto extends createZodDto(
  bookedAppointmentSchema,
) {}

/**
 * AG-118, AG-119. What a status change answers with.
 *
 * THE SAME SHAPE AS A BOOKING, and for the same reason: the warning rides in
 * the 200 and never in a problem document. AG-119 says so in as many words —
 * the late arrival is warned about and the check-in is NOT refused — and the
 * reason is AG-128: the arrival is the moment Ley 77 art. 10 obliges the
 * emergency call to be made, so a check-in that can be rejected is a check-in
 * that some day does not happen, and with it goes the assessment art. 13 backs
 * with prison. What the clinic's policy decides is what happens afterwards
 * (AG-120), not whether the person at the counter is recorded as having come.
 *
 * NO ERROR CODE ON THE WARNING, because it is not an error — exactly like the
 * holiday warning of AG-110.
 */
export const transitionOutcomeSchema = agendaEntrySchema.extend({
  warnings: z.array(z.string()).readonly(),
});
/** Response of POST /agenda/sites/:siteId/entries/:entryId/status. */
export class TransitionOutcomeDto extends createZodDto(
  transitionOutcomeSchema,
) {}

/**
 * AG-050, AG-115, AG-162 (D-127). Body of
 * PATCH /agenda/sites/:siteId/entries/:entryId — an edit of the SAME
 * appointment. Every field is optional and absent means «as it is»; `null`
 * clears the room or the motive. The hour travels as a pair.
 */
export const editEntrySchema = z
  .object({
    startsAt: instant('La nueva hora de inicio').optional(),
    endsAt: instant('La nueva hora de fin').optional(),
    practitionerId: z.uuid('Seleccione un profesional válido').optional(),
    serviceId: z.uuid('Seleccione una consulta válida').optional(),
    roomId: z
      .uuid('Seleccione un consultorio de la lista')
      .nullable()
      .optional(),
    /** The motive of the visit: stored, never logged nor served (AG-074). */
    reason: z
      .string()
      .trim()
      .max(512, 'El motivo no puede superar 512 caracteres')
      .nullable()
      .optional(),
    /** AG-029, AG-034: a string, so the domain answers `INVALID_BOOKING_CHANNEL`. */
    bookingChannel: z.string().optional(),
    /** AG-162. Only before the arrival; the policy refuses it after. */
    patientId: z.uuid('Seleccione un paciente válido').optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.startsAt === undefined) !== (value.endsAt === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [value.startsAt === undefined ? 'startsAt' : 'endsAt'],
        message: 'Indique la hora de inicio y la de fin',
      });
    } else if (
      value.startsAt !== undefined &&
      value.endsAt !== undefined &&
      new Date(value.endsAt) <= new Date(value.startsAt)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'La hora de fin debe ser posterior a la de inicio',
      });
    }
  });
export class EditEntryDto extends createZodDto(editEntrySchema) {}

/** AG-050, AG-162. The edited entry and the AG-110 warnings. */
export const editedAppointmentSchema = agendaEntrySchema.extend({
  warnings: z.array(z.string()).readonly(),
});
export class EditedAppointmentDto extends createZodDto(
  editedAppointmentSchema,
) {}

/** AG-164. Body of PATCH /agenda/sites/:siteId/blocks/:entryId. */
export const editBlockSchema = z
  .object({
    startsAt: instant('La hora de inicio').optional(),
    endsAt: instant('La hora de fin').optional(),
    roomId: z
      .uuid('Seleccione un consultorio de la lista')
      .nullable()
      .optional(),
    reason: z
      .string()
      .trim()
      .max(512, 'El motivo no puede superar 512 caracteres')
      .optional(),
  })
  .superRefine((value, ctx) => {
    if ((value.startsAt === undefined) !== (value.endsAt === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [value.startsAt === undefined ? 'startsAt' : 'endsAt'],
        message: 'Indique la hora de inicio y la de fin',
      });
    } else if (
      value.startsAt !== undefined &&
      value.endsAt !== undefined &&
      new Date(value.endsAt) <= new Date(value.startsAt)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['endsAt'],
        message: 'La hora de fin debe ser posterior a la de inicio',
      });
    }
  });
export class EditBlockDto extends createZodDto(editBlockSchema) {}

/** AG-132. Body of PATCH /agenda/sites/:siteId/entries/:entryId/emergency. */
export const correctEmergencySchema = z.object({
  emergency: z.boolean({ error: 'Indique sí o no' }),
  emergencyNote: z
    .string()
    .trim()
    .max(500, 'La nota no puede superar 500 caracteres')
    .optional(),
});
export class CorrectEmergencyDto extends createZodDto(correctEmergencySchema) {}

/** AG-168. The versions an edit replaced, newest first; never the motive. */
export const agendaEntryVersionSchema = z.object({
  version: z.number().int(),
  replacedAt: z.iso.datetime(),
  replacedBy: z.object({ id: z.uuid(), name: z.string() }),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  practitionerId: z.uuid(),
  roomId: z.uuid().nullable(),
  serviceId: z.uuid().nullable(),
  bookingChannel: BOOKING_CHANNEL.nullable(),
  patientId: z.uuid().nullable(),
  blocksCalendar: z.boolean(),
  emergencyFlagged: z.boolean().nullable(),
});
export const agendaEntryVersionsSchema = z.object({
  items: z.array(agendaEntryVersionSchema),
});
export class AgendaEntryVersionsDto extends createZodDto(
  agendaEntryVersionsSchema,
) {}

/**
 * AG-010. Which practitioner, at which site, over which range of dates.
 *
 * THE RANGE IS BOUNDED AT THE BOUNDARY. `clinicalDatesBetween` already refuses
 * more than `MAX_RANGE_DAYS` with a `RangeError`, which is the right guarantee
 * for every caller but the wrong answer over HTTP: an unhandled `RangeError`
 * reaches the client as a 500, as if the server had broken, when what happened
 * is that somebody mistyped a year. Refusing it here turns it into a 422 that
 * names the field to correct. The number is imported, not copied: two
 * independent limits is one limit that eventually disagrees with itself.
 *
 * THE SITE IS NOT HERE either: it is the `:siteId` of the route, so the guard
 * can check the caller's scope before any pipe runs (AG-071).
 */
export const availabilityQuerySchema = z
  .object({
    practitionerId: z.uuid('Seleccione un profesional de la lista'),
    from: clinicalDateField('Indique la fecha inicial en formato AAAA-MM-DD'),
    to: clinicalDateField('Indique la fecha final en formato AAAA-MM-DD'),
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) > 0, {
    error: 'La fecha final no puede ser anterior a la inicial',
    path: ['to'],
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) <= MAX_RANGE_DAYS, {
    error: `El rango no puede superar ${MAX_RANGE_DAYS} días`,
    path: ['to'],
  });
/** AG-227. Practitioners in one availability request: SC-003's site of 40, and margin. */
export const MAX_AVAILABILITY_BATCH = 50;
/** AG-227. A week: the batch is for a day or a week on screen, not a year of the site. */
export const MAX_AVAILABILITY_BATCH_DAYS = 7;

/**
 * AG-227. Query of GET /agenda/sites/:siteId/availabilities: the parameter
 * repeated (`practitionerIds=a&practitionerIds=b`, what the web client sends)
 * or one comma-separated value. The order is kept: the answer follows it.
 * One malformed or repeated id refuses the whole query.
 */
export const availabilitiesQuerySchema = z
  .object({
    practitionerIds: z.preprocess(
      (value) =>
        typeof value === 'string'
          ? value.split(',').map((id) => id.trim())
          : value,
      z
        .array(z.uuid('Seleccione un profesional de la lista'))
        .min(1)
        .max(MAX_AVAILABILITY_BATCH)
        .refine((ids) => new Set(ids).size === ids.length, {
          error: 'Un profesional aparece dos veces',
        }),
    ),
    from: clinicalDateField('Indique la fecha inicial en formato AAAA-MM-DD'),
    to: clinicalDateField('Indique la fecha final en formato AAAA-MM-DD'),
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) > 0, {
    error: 'La fecha final no puede ser anterior a la inicial',
    path: ['to'],
  })
  .refine(
    (query) =>
      clinicalDaySpan(query.from, query.to) <= MAX_AVAILABILITY_BATCH_DAYS,
    {
      error: `El rango no puede superar ${MAX_AVAILABILITY_BATCH_DAYS} días`,
      path: ['to'],
    },
  );
export class AvailabilitiesQueryDto extends createZodDto(
  availabilitiesQuerySchema,
) {}

/**
 * AG-219. Query of GET /agenda/sites/:siteId/practitioners/not-booking: the
 * range of the day or week on screen, with availability's same limits.
 */
export const notBookingQuerySchema = z
  .object({
    from: clinicalDateField('Indique la fecha inicial en formato AAAA-MM-DD'),
    to: clinicalDateField('Indique la fecha final en formato AAAA-MM-DD'),
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) > 0, {
    error: 'La fecha final no puede ser anterior a la inicial',
    path: ['to'],
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) <= MAX_RANGE_DAYS, {
    error: `El rango no puede superar ${MAX_RANGE_DAYS} días`,
    path: ['to'],
  });
export class NotBookingQueryDto extends createZodDto(notBookingQuerySchema) {}

/** AG-219. Response: name and account, nothing else (as AG-108). */
export const notBookingPractitionersSchema = z.object({
  items: z
    .array(z.object({ id: z.uuid(), userId: z.uuid(), fullName: z.string() }))
    .readonly(),
});
export class NotBookingPractitionersDto extends createZodDto(
  notBookingPractitionersSchema,
) {}
export type NotBookingPractitionersResponse = z.infer<typeof notBookingPractitionersSchema>; // prettier-ignore

/** Query of GET /agenda/sites/:siteId/availability. */
export class AvailabilityQueryDto extends createZodDto(
  availabilityQuerySchema,
) {}

/**
 * A derived slot. It carries no identifier because it is not a row (AG-003).
 *
 * `ruleId` is the rule it comes from, which is what lets a client group a day
 * by schedule and what makes an offered slot explainable — "this hole exists
 * because of that rule" — without a second call.
 */
export const availabilitySlotSchema = z.object({
  ruleId: z.uuid(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  /** D-021: the site's atom, which is what every slot now lasts. */
  slotMinutes: z.number().int().positive(),
  /**
   * `practitioner_schedule_rule.service_type_concept_id`, a concept of the MSP
   * CLINICAL catalogue — and NOT the same thing as the appointment's
   * `serviceId`, which is the clinic's own consultation service (BI-279,
   * ADR-013). The two names differ because the two identities differ: sending
   * this one as a booking's `serviceId` would name a row of another table.
   *
   * The column is not written by any route today (ST-04x never sets it), so
   * this is `null` on every slot. It was deliberately left alone in C4 — see
   * the note on the schedule rule in `specialties/SPEC.md`.
   */
  serviceTypeConceptId: z.uuid().nullable(),
});

/**
 * A stretch of the range that is already taken.
 *
 * WHEN, AND NOTHING ELSE (AG-074, SC-006). Recepción needs to see the hole and
 * how long the occupied stretch lasts in order to place a patient; it does not
 * need the name, the chart number or the reason for the visit to do that, and
 * neither does the screen that paints the day. Not even the entry's identifier
 * travels: without it this answer cannot be joined against anything to work
 * out who holds which hour. Whoever has to act on an entry lists the agenda of
 * the day, which is a separate route with its own permission.
 *
 * Everything listed here occupies the calendar by definition — the released
 * and the overbooked are not in it — so there is no flag to read.
 */
export const occupiedIntervalSchema = z.object({
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
});

/**
 * AG-145. When the practitioner is taken at ANOTHER site. ITS OWN SCHEMA, AND
 * STRICT, though today it has the same two fields as `occupied`: adding an
 * `id` to this site's entries must never make the type ask for the other
 * site's (AG-107).
 */
export const unavailableIntervalSchema = z
  .object({
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
  })
  .strict();

/**
 * AG-015. A date that offers nothing because the site observes a holiday, and
 * the reason to show for it.
 *
 * THE REASON IS THE NAME OF THE HOLIDAY and it is a Spanish sentence fragment
 * a receptionist reads, not a stable code: there is nothing for a client to
 * branch on here, and inventing a code would mean maintaining a second
 * vocabulary for rows an administrator types in freely.
 */
export const closedDateSchema = z.object({
  date: z.iso.date(),
  /** «Navidad», «Primer Grito de Independencia». */
  reason: z.string(),
});

export const availabilitySchema = z.object({
  siteId: z.uuid(),
  practitionerId: z.uuid(),
  /** Echoed so the client never has to remember what it asked for. */
  from: z.iso.date(),
  to: z.iso.date(),
  /** Free slots, ordered by instant. Derived, never stored (AG-003). */
  slots: z.array(availabilitySlotSchema),
  /**
   * AG-011: what is taken AT THIS SITE, including entries booked under expired
   * rules. Since AG-144 a slot can be missing from both `slots` and this list:
   * the practitioner is taken elsewhere, and that is `unavailable`.
   */
  occupied: z.array(occupiedIntervalSchema),
  /**
   * AG-145. When the practitioner is taken at ANOTHER site, within the hours
   * of this site's rules: two instants per stretch, merged — no site, no
   * reason, no patient, no kind of entry (AG-107). A stretch on a date means
   * this site has a schedule that date; a client paints it «No disponible».
   */
  unavailable: z.array(unavailableIntervalSchema),
  /**
   * AG-015, AG-016. The dates of the range with no slots on offer, and why.
   *
   * A date listed here has no slot in `slots`, and the pairing is the point:
   * a screen that only saw the missing slots would say «este profesional no
   * atiende ese día» about a national holiday.
   */
  closedDates: z.array(closedDateSchema),
  /**
   * AG-093. Years of the range whose holiday calendar is not loaded.
   *
   * The slots of those dates ARE in `slots`: the answer is given and the doubt
   * is stated with it. Empty is the ordinary case and means nothing is
   * pending — never that the years have no holidays.
   */
  yearsWithoutCalendar: z.array(z.number().int()),
  /**
   * AG-218 (D-367). The practitioner works at this site but their account
   * holds no clinical role here: no slot is offered and the grid says why.
   */
  cannotAttend: z.boolean(),
});
/** Response of GET /agenda/sites/:siteId/availability. */
export class AvailabilityDto extends createZodDto(availabilitySchema) {}

/** AG-227. One AG-010 answer per practitioner asked, in the order asked. */
export const availabilitiesSchema = z.object({
  items: z.array(availabilitySchema),
});
export class AvailabilitiesDto extends createZodDto(availabilitiesSchema) {}
export type AvailabilitiesResponse = z.infer<typeof availabilitiesSchema>;

/**
 * SP-028. What recepción has picked so far, when it asks how long the
 * appointment would last.
 *
 * THE SITE IS NOT HERE: it is the `:siteId` of the route, so the guard settles
 * the caller's scope before any pipe runs (AG-071), like every other route of
 * this controller.
 */
export const durationProposalQuerySchema = z.object({
  practitionerId: z.uuid('Seleccione un profesional de la lista'),
  /**
   * The instant the appointment would start. It decides which schedule rule is
   * open (AG-010, AG-106), which is SP-023's third rung.
   */
  startsAt: instant('La hora de inicio'),
  /** Absent until recepción chooses a consultation: the site's slot then answers. */
  serviceId: z.uuid('Seleccione una consulta válida').optional(),
});
/** Query of GET /agenda/sites/:siteId/duration. */
export class DurationProposalQueryDto extends createZodDto(
  durationProposalQuerySchema,
) {}

export const durationProposalSchema = z.object({
  /**
   * SP-023: excepción → duración base → turno de la sede.
   *
   * D-021 REMOVED THE SECOND FIELD, `slotMinutes`. It carried the grid so the
   * screen could warn «no encaja en los turnos de N min» before the click,
   * back when a duration could be saved that the very next booking refused.
   * Every duration is now a multiple of the site's atom by the time it can be
   * saved, so the warning can no longer fire — and one that never fires only
   * teaches people to skip the ones that do.
   */
  minutes: z.number().int().positive().nullable(),
});
/** Response of GET /agenda/sites/:siteId/duration, and the type the controller returns for it. */
export class DurationProposalDto extends createZodDto(durationProposalSchema) {}
export type DurationProposalResponse = z.infer<typeof durationProposalSchema>;

export const dailyAgendaSchema = z.object({
  siteId: z.uuid(),
  /** The day asked for (AG-017); absent when a range was asked (AG-178). */
  date: z.iso.date().optional(),
  /**
   * AG-178. The range served, `to` included — for one day, both are that day,
   * so a client reads the same two fields whichever way it asked.
   */
  from: z.iso.date(),
  to: z.iso.date(),
  /** Ordered by start instant (AG-017). */
  items: z.array(agendaEntrySchema),
  /** Echoed so the client never has to remember what it asked for. */
  includeReleased: z.boolean(),
});
/** Response of GET /agenda/sites/:siteId/entries. */
export class DailyAgendaDto extends createZodDto(dailyAgendaSchema) {}

/**
 * The response types the controller must return, inferred from the SAME
 * schemas Swagger publishes. This is the verifier the contract was missing:
 * with `Promise<unknown>` a field could leave the response — as `user` once
 * left the refresh response — and nothing would notice. Now the compiler does.
 */
export type DailyAgendaResponse = z.infer<typeof dailyAgendaSchema>;
export type AvailabilityResponse = z.infer<typeof availabilitySchema>;
export type AgendaEntryResponse = z.infer<typeof agendaEntrySchema>;
export type BookedAppointmentResponse = z.infer<typeof bookedAppointmentSchema>;
export type TransitionOutcomeResponse = z.infer<typeof transitionOutcomeSchema>;
export type EditedAppointmentResponse = z.infer<typeof editedAppointmentSchema>;
export type AgendaEntryVersionsResponse = z.infer<
  typeof agendaEntryVersionsSchema
>;

/** AG-107. A site the caller may schedule in. */
export const agendaSiteSchema = z.object({
  id: z.uuid(),
  name: z.string(),
});
/** One row of `AgendaSitesDto`; no route returns it on its own. */
export class AgendaSiteDto extends createZodDto(agendaSiteSchema) {}

export const agendaSitesSchema = z.object({
  items: z.array(agendaSiteSchema).readonly(),
});
/** Response of GET /agenda/sites (AG-107). */
export class AgendaSitesDto extends createZodDto(agendaSitesSchema) {}

/**
 * AG-111, SP-005, SP-008. A specialty the practitioner holds, as the booking
 * dialog needs it.
 *
 * NO `code` AND NO `active`. The stable code (SP-001) is what the record, the
 * invoice and the RDACAA carry, and no dropdown needs it; only active ones are
 * listed, so a flag that is always `true` would only invite filtering on it.
 */
export const agendaSpecialtySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  /** SP-005: exactly one of a practitioner's specialties is the primary one. */
  isPrimary: z.boolean(),
});

/**
 * AG-108, AG-111. Name, id and the specialties this practitioner works in,
 * nothing else: the cedula and the ACESS registration travel in signed
 * documents, not in a dropdown anyone with `agenda:read` can open.
 */
export const schedulablePractitionerSchema = z.object({
  id: z.uuid(),
  /** Account id: lets the interface preselect the signed-in doctor's column. */
  userId: z.uuid(),
  fullName: z.string(),
  /**
   * AG-111. Active only (SP-004), primary first. Empty is an ordinary answer
   * — a practitioner nobody assigned a specialty to — and not an error.
   */
  specialties: z.array(agendaSpecialtySchema).readonly(),
});
/** One row of `SchedulablePractitionersDto`; no route returns it on its own. */
export class SchedulablePractitionerDto extends createZodDto(
  schedulablePractitionerSchema,
) {}

export const schedulablePractitionersSchema = z.object({
  items: z.array(schedulablePractitionerSchema).readonly(),
});
/** Response of GET /agenda/sites/:siteId/practitioners. */
export class SchedulablePractitionersDto extends createZodDto(
  schedulablePractitionersSchema,
) {}

/**
 * AG-112 (ADR-013). A consultation service for the booking dialog: what to
 * show, how long it lasts in the catalogue, which visit it names, and the id
 * the booking will carry (SP-028).
 *
 * `durationMinutes` IS THE CATALOGUE'S BASE, not the appointment's duration.
 * The one that gets booked comes from `GET …/duration`, which applies SP-023
 * whole — the practitioner's own exception wins over this number. Sending it
 * here saves one request per option in a dropdown; it does not compute an end
 * time, and nothing in this response should be used to.
 */
export const agendaConsultationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  durationMinutes: z.number().int().positive(),
  /** BI-279. Only names the visit; the RDACAA's is computed (EN-215). */
  visitKind: z.enum(['FIRST_VISIT', 'FOLLOW_UP']).nullable(),
});

export const agendaConsultationsSchema = z.object({
  items: z.array(agendaConsultationSchema).readonly(),
});
/** Response of GET /agenda/sites/:siteId/specialties/:specialtyId/services. */
export class AgendaConsultationsDto extends createZodDto(
  agendaConsultationsSchema,
) {}

/**
 * AG-080, AG-081. The period the inasistencia rate is asked over.
 *
 * ECUADORIAN CALENDAR DATES, inclusive at both ends, and NOT two instants:
 * «del 1 al 30 de septiembre» is what a clinic asks, and an instant would make
 * the answer depend on the hour the question was asked at. The service turns
 * them into `[00:00, 24:00)` in `America/Guayaquil` (AG-001) and closes the
 * window at the present moment (AG-081).
 *
 * THE SAME TWO GUARDS AS AVAILABILITY, and for the same reasons: a backwards
 * range is a typo, and a range of four wrong digits in a year must be refused
 * politely here rather than counted.
 */
export const noShowMetricQuerySchema = z
  .object({
    from: clinicalDateField('Indique la fecha inicial en formato AAAA-MM-DD'),
    to: clinicalDateField('Indique la fecha final en formato AAAA-MM-DD'),
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) > 0, {
    error: 'La fecha final no puede ser anterior a la inicial',
    path: ['to'],
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) <= MAX_RANGE_DAYS, {
    error: `El rango no puede superar ${MAX_RANGE_DAYS} días`,
    path: ['to'],
  });
/** Query of GET /agenda/metrics/no-show. */
export class NoShowMetricQueryDto extends createZodDto(
  noShowMetricQuerySchema,
) {}

/**
 * AG-080, AG-081. A rate, and the two numbers it is made of.
 *
 * THE DENOMINATOR TRAVELS WITH THE PERCENTAGE, always. «50 %» over two
 * appointments and over four hundred are the same number and not the same
 * fact, and a screen given only the first cannot tell the reader which one it
 * is looking at.
 */
const noShowRateFields = {
  /** Appointments marked `NO_SHOW`. */
  noShow: z.number().int().nonnegative(),
  /**
   * AG-140. Of `total`, those who came and left before being seen.
   *
   * OUT OF THE NUMERATOR, INSIDE THE DENOMINATOR, AND COUNTED ON ITS OWN. They
   * had an appointment and they did reach their hour, so removing them would
   * shrink the total the rate is measured over and improve the clinic's figure
   * for the sole reason that people got tired of waiting. It travels with the
   * same three breakdowns because it is what the clinic acts on — the user
   * asked for this as A METRIC TO REDUCE.
   */
  leftWithoutBeingSeen: z.number().int().nonnegative(),
  /** AG-081: reached their hour and were not annulled. */
  total: z.number().int().nonnegative(),
  /** Of `total`, those whose outcome nobody recorded. */
  pending: z.number().int().nonnegative(),
  /**
   * `noShow / total`, four decimals, `null` when there were no appointments.
   * Never `0` for «no hubo citas» — see `no-show-metric.ts`.
   */
  rate: z.number().min(0).max(1).nullable(),
};

export const noShowBySiteSchema = z.object({
  siteId: z.uuid(),
  siteName: z.string(),
  ...noShowRateFields,
});

export const noShowByPractitionerSchema = z.object({
  practitionerId: z.uuid(),
  practitionerName: z.string(),
  ...noShowRateFields,
});

export const noShowByChannelSchema = z.object({
  bookingChannel: BOOKING_CHANNEL,
  ...noShowRateFields,
});

/**
 * AG-080. One calculation and its three cuts, in one answer.
 *
 * The range travels back with it because the server narrowed it: what was
 * asked for and what was counted differ whenever the period reaches into the
 * future (AG-081), and a screen that repeated the user's own dates would be
 * labelling the figure with a period it was not computed over.
 */
export const noShowMetricSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  /** The last instant included, after AG-081 closed the window at «now». */
  countedUntil: z.iso.datetime(),
  overall: z.object(noShowRateFields),
  bySite: z.array(noShowBySiteSchema).readonly(),
  byPractitioner: z.array(noShowByPractitionerSchema).readonly(),
  byChannel: z.array(noShowByChannelSchema).readonly(),
  /** AG-208. Weeks (their Monday, in Guayaquil) touching the counted window, in order. */
  byWeek: z
    .array(z.object({ weekStart: z.iso.date(), ...noShowRateFields }))
    .readonly(),
  /**
   * AG-208. The service's specialty, else the practitioner's only one or
   * their primary one, else `null` («sin especialidad»); highest rate first,
   * the name breaking ties.
   */
  bySpecialty: z
    .array(
      z.object({
        specialtyId: z.uuid().nullable(),
        specialtyName: z.string().nullable(),
        ...noShowRateFields,
        /** AG-213. Menos de 20 citas con desenlace (total − pending): la tasa no es comparable. */
        lowVolume: z.boolean(),
      }),
    )
    .readonly(),
});
/** Response of GET /agenda/metrics/no-show. */
export class NoShowMetricDto extends createZodDto(noShowMetricSchema) {}

/** What the metrics controller returns, inferred from the schema Swagger publishes. */
export type NoShowMetricResponse = z.infer<typeof noShowMetricSchema>;

/** What the reference routes return, inferred from the schemas Swagger publishes. */
export type AgendaSitesResponse = z.infer<typeof agendaSitesSchema>;
export type SchedulablePractitionersResponse = z.infer<
  typeof schedulablePractitionersSchema
>;
/** Likewise, for the attention types of a specialty. */
export type AgendaConsultationsResponse = z.infer<
  typeof agendaConsultationsSchema
>;

// --- Lista de espera (E5: AG-060 a AG-067) ---------------------------------

const WAITLIST_STATUS = z.enum([
  'WAITING',
  'CONTACTED',
  'SCHEDULED',
  'EXPIRED',
  'CANCELLED',
]);

/** AG-064. Qué pasó en la llamada; los tres cierran el cupo de forma distinta. */
const CONTACT_OUTCOME = z.enum(['NO_ANSWER', 'ACCEPTED', 'DECLINED']);

/**
 * AG-060. Inscribir a quien se quedó sin cupo.
 *
 * LA SEDE NO VA EN EL CUERPO: es el `:siteId` de la ruta, para que el guard
 * compruebe el alcance antes de que corra ningún pipe (AG-071).
 *
 * EL RANGO ES OBLIGATORIO Y EL RESTO NO. Sin fecha máxima, AG-065 no se cumple
 * nunca y la entrada compite por cada cupo de la sede para siempre; el
 * profesional y el tipo de atención en cambio son lo único que AG-060 declara
 * opcional, y omitirlos significa «cualquiera», no «ninguno».
 */
export const enrolInWaitlistSchema = z
  .object({
    patientId: z.uuid('Seleccione el paciente que espera'),
    preferredFrom: clinicalDateField(
      'Indique desde qué fecha le sirve la cita, en formato AAAA-MM-DD',
    ),
    preferredTo: clinicalDateField(
      'Indique hasta qué fecha le sirve la cita, en formato AAAA-MM-DD',
    ),
    practitionerId: z.uuid('Seleccione un profesional de la lista').optional(),
    /**
     * AG-060, AG-061. EL MISMO CATÁLOGO QUE NOMBRA LA CITA: el servicio de
     * consulta (`waitlist_entry.service_id`, ADR-013).
     *
     * La columna apuntaba a `catalog_concept` mientras la cita apuntaba a
     * `service_type` desde C4, y con
     * dos tablas distintas la mitad de AG-061 que compara los dos tipos no
     * podía ser cierta nunca: el campo sólo habría servido para rechazar por
     * clave foránea todo identificador legítimo. Por eso no se admitió al
     * cerrar E5, y por eso se admite ahora.
     *
     * OMITIRLO SIGNIFICA «CUALQUIERA», no «ninguno»: una entrada sin tipo
     * encaja en cualquier cupo del rango, y una que lo fija sólo en los suyos.
     */
    serviceId: z.uuid('Seleccione una consulta válida').optional(),
  })
  .refine((value) => value.preferredTo >= value.preferredFrom, {
    // Inclusivo por los dos lados: «del 3 al 3» es un rango legítimo — la
    // paciente sólo puede ese día. Lo mismo que dice
    // `waitlist_entry_preferred_range_valid`.
    path: ['preferredTo'],
    message: 'La fecha final no puede ser anterior a la inicial',
  });
/**
 * ⚠️ NO HAY TOPE DE LONGITUD DEL RANGO, y quitarlo fue deliberado.
 *
 * La primera versión rechazaba más de un año, reutilizando `MAX_RANGE_DAYS`,
 * que existe para acotar CONSULTAS. Aquí no acota una consulta: decide cuánto
 * tiempo puede una persona seguir esperando un cupo, que es política de la
 * clínica y no la decide un agente (D-040 no la pregunta y nadie la ha
 * contestado). Lo que sí impide que una entrada espere para siempre es AG-065,
 * que necesita una fecha máxima y ya la exige.
 */
export class EnrolInWaitlistDto extends createZodDto(enrolInWaitlistSchema) {}

/** AG-064. */
export const recordContactAttemptSchema = z.object({
  outcome: CONTACT_OUTCOME,
});
/** Body of POST /agenda/sites/:siteId/waitlist/:entryId/contact-attempts. */
export class RecordContactAttemptDto extends createZodDto(
  recordContactAttemptSchema,
) {}

/**
 * AG-063. La cita YA CREADA con la que se cierra la inscripción.
 *
 * La cita se reserva por la ruta de siempre y esto la enlaza: AG-063 dice qué
 * le pasa a la ENTRADA, no cómo nace la cita, y reservarla aquí sería un
 * segundo camino a través de AG-020 a AG-034.
 */
export const convertWaitlistEntrySchema = z.object({
  appointmentId: z.uuid('Seleccione la cita creada para este paciente'),
});
/** Body of POST /agenda/sites/:siteId/waitlist/:entryId/conversion. */
export class ConvertWaitlistEntryDto extends createZodDto(
  convertWaitlistEntrySchema,
) {}

/**
 * Una inscripción, como la devuelve toda ruta de E5.
 *
 * NI NOMBRE NI MOTIVO (AG-072, AG-074, SC-006): el identificador de la ficha y
 * nada más. La pantalla que necesite el nombre se lo pide al registro de
 * pacientes, y esa petición es la que deja fila en la bitácora (AG-073).
 *
 * `contactAttempts` y `lastContactedAt` se DERIVAN del rastro de llamadas: las
 * dos columnas que decían esto a medias se fueron con
 * `agenda_waitlist_contact_trail`.
 */
export const waitlistEntrySchema = z.object({
  id: z.uuid(),
  siteId: z.uuid(),
  patientId: z.uuid(),
  practitionerId: z.uuid().nullable(),
  serviceId: z.uuid().nullable(),
  preferredFrom: z.iso.date(),
  preferredTo: z.iso.date(),
  status: WAITLIST_STATUS,
  /** AG-063. La cita en que se convirtió, o `null`. */
  convertedEntryId: z.uuid().nullable(),
  contactAttempts: z.number().int().nonnegative(),
  lastContactedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
/** Response of enrolling, recording a contact attempt and converting. */
export class WaitlistEntryDto extends createZodDto(waitlistEntrySchema) {}

/**
 * Una candidata, con el número por el que se ordena.
 *
 * ⚠️ `priority` ES `1` o `2` Y NO DICE POR QUÉ (PA-042, AG-073). Se deriva en
 * el instante de proponer a partir de los grupos vigentes hoy — la columna que
 * lo congelaba se quitó — y el motivo tiene su propio permiso, su propia fila
 * de bitácora y no viaja en ningún listado.
 */
export const waitlistCandidateSchema = z.object({
  entryId: z.uuid(),
  patientId: z.uuid(),
  /** `1` prioritario por el artículo 35, `2` corriente. */
  priority: z.union([z.literal(1), z.literal(2)]),
  status: WAITLIST_STATUS,
  /** AG-061. La antigüedad de inscripción, que es el segundo criterio. */
  enrolledAt: z.iso.datetime(),
  practitionerId: z.uuid().nullable(),
  serviceId: z.uuid().nullable(),
  preferredFrom: z.iso.date(),
  preferredTo: z.iso.date(),
  contactAttempts: z.number().int().nonnegative(),
  lastContactedAt: z.iso.datetime().nullable(),
});
/** One ranked candidate; the waitlist controller's `toCandidateResponse` returns this type. */
export class WaitlistCandidateDto extends createZodDto(
  waitlistCandidateSchema,
) {}

/** AG-062, AG-065, AG-067. La lista de espera abierta de una sede, en orden. */
export const waitlistSchema = z.object({
  siteId: z.uuid(),
  items: z.array(waitlistCandidateSchema).readonly(),
});
/** Response of GET /agenda/sites/:siteId/waitlist. */
export class WaitlistDto extends createZodDto(waitlistSchema) {}

/**
 * AG-061. A quién se le ofrece el cupo que acaba de liberarse.
 *
 * EL CUPO VIAJA EN LA RESPUESTA porque lo derivó el servidor de la entrada
 * liberada, no el cliente: quien llama tiene que poder decirle al paciente qué
 * hora se le está ofreciendo, y repetir lo que él mismo envió sería etiquetar
 * la lista con un horario que nadie comprobó.
 */
export const waitlistCandidatesSchema = z.object({
  siteId: z.uuid(),
  releasedEntryId: z.uuid(),
  slot: z.object({
    date: z.iso.date(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
    practitionerId: z.uuid(),
    serviceId: z.uuid().nullable(),
  }),
  items: z.array(waitlistCandidateSchema).readonly(),
});
/** Response of GET /agenda/sites/:siteId/waitlist/candidates/:releasedEntryId. */
export class WaitlistCandidatesDto extends createZodDto(
  waitlistCandidatesSchema,
) {}

/** What the waitlist controller returns, inferred from the schemas Swagger publishes. */
export type WaitlistEntryResponse = z.infer<typeof waitlistEntrySchema>;
export type WaitlistResponse = z.infer<typeof waitlistSchema>;
export type WaitlistCandidatesResponse = z.infer<
  typeof waitlistCandidatesSchema
>;

/** AG-175. One pending emergency notice, as the recipient's banner shows it. */
export const pendingEmergencyAlertSchema = z.object({
  id: z.uuid(),
  agendaEntryId: z.uuid(),
  siteId: z.uuid(),
  siteName: z.string(),
  /** Apellidos, nombres: lo necesario para encontrarlo en la sala. */
  patientName: z.string(),
  startsAt: z.iso.datetime(),
  alertedAt: z.iso.datetime(),
  /** Quién calificó la llegada. */
  raisedByName: z.string(),
});
export const pendingEmergencyAlertsSchema = z.object({
  items: z.array(pendingEmergencyAlertSchema),
});
/** Response of GET /agenda/emergency-alerts/mine. */
export class PendingEmergencyAlertsDto extends createZodDto(
  pendingEmergencyAlertsSchema,
) {}
export type PendingEmergencyAlertsResponse = z.infer<
  typeof pendingEmergencyAlertsSchema
>;

export const emergencyAlertAcknowledgementSchema = z.object({
  id: z.uuid(),
  acknowledgedAt: z.iso.datetime(),
});
/** Response of POST /agenda/emergency-alerts/:alertId/acknowledgement. */
export class EmergencyAlertAcknowledgementDto extends createZodDto(
  emergencyAlertAcknowledgementSchema,
) {}
export type EmergencyAlertAcknowledgementResponse = z.infer<
  typeof emergencyAlertAcknowledgementSchema
>;

/**
 * AG-141. Late arrival figures: the denominator always travels, and the
 * median is `null`, never 0, when nobody arrived.
 */
const lateArrivalFiguresFields = {
  /** Arrivals counted (appointments with arrival, WALK_IN excluded). */
  arrivals: z.number().int().nonnegative(),
  /** Of them, past their site's threshold. */
  late: z.number().int().nonnegative(),
  /** Whole minutes, signed: negative is early. */
  medianDelayMinutes: z.number().int().nullable(),
};
export const lateArrivalMetricSchema = z.object({
  from: z.iso.date(),
  to: z.iso.date(),
  overall: z.object(lateArrivalFiguresFields),
  /** AG-209. Of the arrivals after their hour: 1–5, 6–15, 16–30, over 30 minutes. */
  byDelay: z
    .array(
      z.object({
        bucket: z.enum(DELAY_BUCKETS),
        arrivals: z.number().int().nonnegative(),
      }),
    )
    .readonly(),
  /** AG-209 (AG-120). Admitted past the site's threshold. */
  admittedLate: z.number().int().nonnegative(),
  bySite: z.array(
    z.object({
      siteId: z.uuid(),
      siteName: z.string(),
      ...lateArrivalFiguresFields,
    }),
  ),
  byPractitioner: z.array(
    z.object({
      practitionerId: z.uuid(),
      practitionerName: z.string(),
      ...lateArrivalFiguresFields,
    }),
  ),
});
/** Response of GET /agenda/metrics/late-arrival. */
export class LateArrivalMetricDto extends createZodDto(
  lateArrivalMetricSchema,
) {}
export type LateArrivalMetricResponse = z.infer<typeof lateArrivalMetricSchema>;

/**
 * AG-202. The current referral sheet, without its bytes: the screen says
 * «Ver hoja» from this and downloads it from its own route.
 */
export const referralAttachmentSummarySchema = z.object({
  mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
  byteSize: z.number().int(),
  uploadedAt: z.iso.datetime(),
});
export class ReferralAttachmentSummaryDto extends createZodDto(
  referralAttachmentSummarySchema,
) {}
export type ReferralAttachmentSummaryResponse = z.infer<
  typeof referralAttachmentSummarySchema
>;

/**
 * AG-201. The referral of an arrival, as `GET …/referral` serves it to whoever
 * may read the chart: origin, date, reason, who and when, and whether there is
 * a sheet.
 */
export const arrivalReferralViewSchema = z.object({
  origin: z.string(),
  /** `YYYY-MM-DD`, or `null` when the counter did not give it. */
  referredOn: z.iso.date().nullable(),
  reason: z.string().nullable(),
  recordedAt: z.iso.datetime(),
  recordedBy: z.object({ name: z.string() }),
  attachment: referralAttachmentSummarySchema.nullable(),
});
export class ArrivalReferralViewDto extends createZodDto(
  arrivalReferralViewSchema,
) {}
export type ArrivalReferralViewResponse = z.infer<
  typeof arrivalReferralViewSchema
>;

/**
 * AG-220. Query of GET /agenda/sites/:siteId/unattended-appointments: a page
 * of 20, 50 or 100 (ESTANDAR-UI §12.7).
 */
export const unattendedAppointmentsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export class UnattendedAppointmentsQueryDto extends createZodDto(
  unattendedAppointmentsQuerySchema,
) {}

/**
 * AG-220. What recepción needs to call the patient and move the appointment:
 * when, who, with whom and why nobody attends it. No reason for the visit, no
 * note: the agenda grid already shows this much under `agenda:read`.
 */
/** AG-221. Who confirmed that the practitioner attends it, and when. */
const ATTENDANCE_CONFIRMED = z
  .object({ byName: z.string(), at: z.iso.datetime() })
  .nullable();

export const unattendedAppointmentsPageSchema = z.object({
  items: z
    .array(
      z.object({
        entryId: z.uuid(),
        startsAt: z.iso.datetime(),
        endsAt: z.iso.datetime(),
        status: STATUS,
        patientId: z.uuid(),
        patientName: z.string(),
        practitionerId: z.uuid(),
        practitionerName: z.string(),
        reason: z.enum(UNATTENDED_REASONS),
        /** AG-221: recepción confirmed the practitioner attends it. */
        attendanceConfirmed: ATTENDANCE_CONFIRMED,
      }),
    )
    .readonly(),
  total: z.number().int(),
  /**
   * D-376 §2. Of `total`, those to move: without «Toma citas» off
   * (`NOT_BOOKING`), which the practitioner may still attend — except those
   * up to the site's next day with agenda (D-377 §1, AG-222) not confirmed
   * (AG-221), which count. What the agenda's button counts.
   */
  toMove: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export class UnattendedAppointmentsPageDto extends createZodDto(
  unattendedAppointmentsPageSchema,
) {}
export type UnattendedAppointmentsPageResponse = z.infer<typeof unattendedAppointmentsPageSchema>; // prettier-ignore

/**
 * AG-221 (clinical review G2). What reception saw in the row when it asked:
 * the confirmation is written only if the appointment is still at that hour
 * with that practitioner, who still does not take appointments.
 */
export const confirmAttendanceSchema = z.object({
  startsAt: z.iso.datetime(),
  practitionerId: z.uuid(),
});
export class ConfirmAttendanceDto extends createZodDto(
  confirmAttendanceSchema,
) {}

/** AG-221. The confirmation after writing it: `null` once taken back. */
export const attendanceConfirmationSchema = z.object({
  attendanceConfirmed: ATTENDANCE_CONFIRMED,
});
export class AttendanceConfirmationDto extends createZodDto(
  attendanceConfirmationSchema,
) {}
export type AttendanceConfirmationResponse = z.infer<typeof attendanceConfirmationSchema>; // prettier-ignore

import './infrastructure/agenda.constraints';
import { Module, type MiddlewareConsumer, type NestModule } from '@nestjs/common'; // prettier-ignore
import express from 'express';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { APPOINTMENT_FLOW } from '../../shared/contracts/appointment-flow.port';
import { ATTENDANCE_WITHDRAWAL } from '../../shared/contracts/attendance-withdrawal.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';

import { AgendaAlertsController } from './agenda-alerts.controller';
import { AgendaController } from './agenda.controller';
import { AgendaCalendarController } from './agenda-calendar.controller';
import { AgendaBlockController } from './agenda-block.controller';
import { BookingController } from './booking.controller';
import { AgendaMetricsController } from './agenda-metrics.controller';
import { AgendaReferenceController } from './agenda-reference.controller';
import { AgendaUnattendedController } from './agenda-unattended.controller';
import { UnattendedAppointmentsService } from './application/unattended-appointments.service';
import {
  ATTENDANCE_CONFIRMATION_WRITER,
  UNATTENDED_APPOINTMENTS_READER,
} from './application/unattended-appointments.types';
import { PrismaAttendanceConfirmationWriter } from './infrastructure/prisma-attendance-confirmation.writer';
import { PrismaAttendanceWithdrawal } from './infrastructure/prisma-attendance-withdrawal';
import { PrismaUnattendedAppointmentsReader } from './infrastructure/prisma-unattended-appointments.reader';
import { ArrivalReferralController } from './arrival-referral.controller';
import { ArrivalReferralService } from './application/arrival-referral.service';
import { ARRIVAL_REFERRAL_REPOSITORY } from './domain/arrival-referral.repository';
import { MAX_REFERRAL_ATTACHMENT_BYTES } from './domain/referral-attachment';
import { PrismaArrivalReferralRepository } from './infrastructure/prisma-arrival-referral.repository';
import { AgendaFlowService } from './application/agenda-flow.service';
import { BookingService } from './application/booking.service';
import { AgendaBlockService } from './application/agenda-block.service';
import { AgendaCalendarService } from './application/agenda-calendar.service';
import { AgendaReferenceService } from './application/agenda-reference.service';
import { AgendaMetricsService } from './application/agenda-metrics.service';
import { AppointmentFlowService } from './application/appointment-flow.service';
import { ATTENTION_STEP_REPOSITORY } from './domain/attention-step.repository';
import { PrismaAttentionStepRepository } from './infrastructure/prisma-attention-step.repository';
import { BoardService } from './application/board.service';
import { BoardController } from './board.controller';
import { BOARD_REPOSITORY } from './domain/board.repository';
import { PrismaBoardRepository } from './infrastructure/prisma-board.repository';
import { EmergencyAlertService } from './application/emergency-alert.service';
import { WaitlistService } from './application/waitlist.service';
import { AGENDA_REPOSITORY } from './domain/agenda.repository';
import { EMERGENCY_ALERT_REPOSITORY } from './domain/emergency-alert.repository';
import { WAITLIST_REPOSITORY } from './domain/waitlist.repository';
import { PrismaAgendaRepository } from './infrastructure/prisma-agenda.repository';
import { PrismaEmergencyAlertRepository } from './infrastructure/prisma-emergency-alert.repository';
import { PrismaWaitlistRepository } from './infrastructure/prisma-waitlist.repository';
import { WaitlistController } from './waitlist.controller';

/**
 * The agenda.
 *
 * Composition root for this module: the only place where the application's
 * port meets concrete infrastructure. The agenda's services never see Prisma, which
 * is what lets the booking rules be exercised with in-memory doubles while the
 * overlap guarantees are exercised against a real PostgreSQL.
 *
 * `CurrentUserService` is PROVIDED here rather than imported from
 * `AuthModule`: no module imports another, and the service itself lives in
 * `shared/authorisation` because every module needs to know who is asking. It
 * reads `ClsService`, which is global, so providing it twice costs nothing.
 *
 * THE ACCESS AUDIT RECORDER IS FOR THE BOARD ONLY (AG-139). Nothing else
 * this module serves is clinical content and none of it is audited (AG-072,
 * SC-004) except the referral of an arrival and its sheet (AG-201, AG-202):
 * `BoardService` writes ONE row per consultation of the board —never one per
 * listed row— through the recorder, and `ArrivalReferralService` one per
 * read of a referral or of its sheet through ITS REPOSITORY, which throws
 * when it cannot write it: a reason that is health data and a file that
 * leaves are not served unrecorded (fail closed).
 *
 * EXPORTS TWO TOKENS. `ATTENDANCE_WITHDRAWAL` (ST-061, D-382 §2): `staff`
 * clears the marks of AG-221 of a practitioner through it, handed in the same
 * way (`StaffModule.withAgenda`). And `APPOINTMENT_FLOW` (AG-215, D-361 §1): `encounter`
 * tells the appointment what happened to its attention through the contract
 * in `shared/contracts`, and the agenda moves it by its own table. NOT
 * `@Global` (M7): the composition root hands this module to `encounter`
 * (`EncounterModule.withAppointments`), so the dependency is written where
 * both are wired and nowhere else.
 */
@Module({
  controllers: [
    AgendaController,
    AgendaCalendarController,
    AgendaBlockController,
    BookingController,
    AgendaAlertsController,
    AgendaMetricsController,
    AgendaReferenceController,
    AgendaUnattendedController,
    BoardController,
    WaitlistController,
    ArrivalReferralController,
  ],
  providers: [
    AgendaFlowService,
    // Audit A11, BA-4: the agenda's use cases, one service per reason to
    // change (chore/agenda-partida).
    BookingService,
    AgendaBlockService,
    AgendaCalendarService,
    AgendaReferenceService,
    AgendaMetricsService,
    // AG-220 (D-368 §4). A read of its own: no collaborator shared with
    // booking, and its own reason to change.
    UnattendedAppointmentsService,
    {
      provide: UNATTENDED_APPOINTMENTS_READER,
      useClass: PrismaUnattendedAppointmentsReader,
    },
    // AG-221: «confirmed that they attend it», the other answer to the list.
    {
      provide: ATTENDANCE_CONFIRMATION_WRITER,
      useClass: PrismaAttendanceConfirmationWriter,
    },
    // E5. A service of its own because the waiting list is another aggregate
    // (ADR-008 §2): it shares no method with booking and changes for different
    // reasons. It reads the agenda's port for the two facts that live there —
    // which interval came free, and whose chart an appointment is.
    WaitlistService,
    // AG-175. The recipient's side of the emergency notice: another reason
    // to change (D-170.1), and no method shared with booking.
    EmergencyAlertService,
    // E9. The board: its projections, its note and its views per role — its
    // own reasons to change (D-176), and the module's only audited reader.
    BoardService,
    // E15. The referral of an arrival and its sheet: clinical content read
    // with `record:read` and audited per read, fail closed (AG-201, AG-202).
    ArrivalReferralService,
    CurrentUserService,
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    { provide: BOARD_REPOSITORY, useClass: PrismaBoardRepository },
    { provide: AGENDA_REPOSITORY, useClass: PrismaAgendaRepository },
    { provide: WAITLIST_REPOSITORY, useClass: PrismaWaitlistRepository },
    {
      provide: ARRIVAL_REFERRAL_REPOSITORY,
      useClass: PrismaArrivalReferralRepository,
    },
    {
      provide: EMERGENCY_ALERT_REPOSITORY,
      useClass: PrismaEmergencyAlertRepository,
    },
    AppointmentFlowService,
    {
      provide: ATTENTION_STEP_REPOSITORY,
      useClass: PrismaAttentionStepRepository,
    },
    { provide: APPOINTMENT_FLOW, useExisting: AppointmentFlowService },
    // ST-061 (D-382 §2): `staff` says «no atenderá sus citas» through it.
    { provide: ATTENDANCE_WITHDRAWAL, useClass: PrismaAttendanceWithdrawal },
  ],
  exports: [APPOINTMENT_FLOW, ATTENDANCE_WITHDRAWAL],
})
export class AgendaModule implements NestModule {
  /**
   * AG-202. THE SHEET'S BYTE CAP, AT THE SOCKET, on the referral's routes
   * only: the sheet arrives as raw bytes, and Express refuses a body over
   * 11 MB itself, with a 413, before any of it reaches this module. The
   * domain's bound is 10 MB: a sheet between the two is answered with
   * `REFERRAL_ATTACHMENT_INVALID` and its sentence instead of a bare 413.
   *
   * `type: () => true`: whatever the `Content-Type` says, the body is a
   * Buffer and the FORMAT IS DECIDED BY THE MAGIC BYTES. The JSON routes are
   * untouched: the JSON parser runs first for `application/json`, and on the
   * body-less GETs this is a no-op. As `documents.module.ts` (DOC-052).
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(
        express.raw({
          type: () => true,
          limit: MAX_REFERRAL_ATTACHMENT_BYTES + 1024 * 1024,
        }),
      )
      .forRoutes(ArrivalReferralController);
  }
}

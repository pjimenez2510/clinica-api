import { Inject, Injectable } from '@nestjs/common';

import type {
  AppointmentFlow,
  AttentionFactRecord,
} from '../../../shared/contracts/appointment-flow.port';
import type { TransactionScope } from '../../../shared/contracts/transaction-scope';

import {
  ATTENTION_STEP_REPOSITORY,
  type AttentionStepRepository,
} from '../domain/attention-step.repository';
import { lateAdmissionOf } from '../domain/late-arrival';
import {
  assertAttentionStep,
  planAttentionSteps,
} from '../domain/status-machine';
import { EmergencyAlertService } from './emergency-alert.service';

/**
 * AG-215 (D-361 §1). The agenda's implementation of `AppointmentFlow`: the
 * attention names what happened and the appointment moves by the agenda's
 * own table, in the attention's transaction.
 *
 * What `AgendaFlowService.transition` says after the commit, this says too
 * (audit M32): the emergency notices of an appointment that left the
 * building. The `agenda`, `waiting-room` and `billing` events are already
 * the attention's (`announceEncounterChange`).
 */
@Injectable()
export class AppointmentFlowService implements AppointmentFlow {
  constructor(
    @Inject(ATTENTION_STEP_REPOSITORY)
    private readonly steps: AttentionStepRepository,
    private readonly emergencyAlerts: EmergencyAlertService,
  ) {}

  async record(
    scope: TransactionScope,
    record: AttentionFactRecord,
  ): Promise<void> {
    await this.steps.apply(
      scope,
      {
        agendaEntryId: record.agendaEntryId,
        changedById: record.changedById,
        at: record.at,
      },
      (read) => {
        const plan = planAttentionSteps(
          record.fact,
          read.status,
          read.subjectStatus,
          record.at,
        );
        for (const step of plan.steps) assertAttentionStep(step.from, step.to);

        /**
         * AG-120 (D-170.2). An arrival past the threshold that goes into care
         * by the note keeps who let it in; the note is NEVER refused for it
         * (`refuse: false`): it is the doctor with the patient in the room.
         * Only the first admission: an attention annulled and opened again
         * (AG-147) does not rewrite it.
         */
        const admittedLate =
          record.fact === 'STARTED' &&
          plan.steps.length > 0 &&
          !read.alreadyAdmittedLate &&
          lateAdmissionOf({
            startsAt: read.startsAt,
            checkedInAt: read.checkedInAt,
            emergencyFlagged: read.emergencyFlagged,
            walkIn: read.walkIn,
            graceMinutes: read.lateArrivalGraceMinutes,
            mayAdmitLate: true,
            refuse: false,
          });

        return admittedLate
          ? { plan, lateAdmission: { byId: record.changedById, at: record.at } }
          : { plan };
      },
    );
  }

  async announceDeparture(agendaEntryId: string): Promise<void> {
    // Never throws (AU-058): the attention is saved.
    await this.emergencyAlerts.announcePendingOf(agendaEntryId);
  }
}

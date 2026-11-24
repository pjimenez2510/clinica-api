import type { TransactionScope } from '../../../shared/contracts/transaction-scope';

import type { AgendaEntryStatus, PatientSubjectStatus } from './agenda-entry';
import type { AttentionPlan } from './status-machine';

/** AG-215. What the steps of the attention read of the appointment, locked. */
export interface AttentionStepRead {
  status: AgendaEntryStatus;
  subjectStatus: PatientSubjectStatus | null;
  /** AG-120. The delay, and what exempts it. */
  startsAt: Date;
  checkedInAt: Date | null;
  emergencyFlagged: boolean;
  walkIn: boolean;
  alreadyAdmittedLate: boolean;
  /** AG-120. The site's threshold, the column default when it has no row. */
  lateArrivalGraceMinutes: number;
}

export interface AttentionStepWrite {
  plan: AttentionPlan;
  /** AG-120. Who let a late arrival into care, the first time only. */
  lateAdmission?: { byId: string; at: Date };
}

export interface AttentionStepCommand {
  agendaEntryId: string;
  changedById: string;
  at: Date;
}

/**
 * AG-215. The appointment's side of a fact of the attention, written in the
 * transaction the attention opened (`scope`). The policy is a closure judged
 * on the row as it is under the lock, as `AgendaRepository.transition`.
 */
export interface AttentionStepRepository {
  apply(
    scope: TransactionScope,
    command: AttentionStepCommand,
    decide: (read: AttentionStepRead) => AttentionStepWrite,
  ): Promise<void>;
}

export const ATTENTION_STEP_REPOSITORY = Symbol('AttentionStepRepository');

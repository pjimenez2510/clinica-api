import { describe, expect, it, vi } from 'vitest';

import type { TransactionScope } from '../../../shared/contracts/transaction-scope';
import type {
  AttentionStepRead,
  AttentionStepRepository,
  AttentionStepWrite,
} from '../domain/attention-step.repository';
import { AppointmentFlowService } from './appointment-flow.service';
import type { EmergencyAlertService } from './emergency-alert.service';

const scope = {} as TransactionScope;
// Any instant: the rule compares the arrival with the start, both derived from it.
const now = new Date();
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);

function readOf(overrides: Partial<AttentionStepRead> = {}): AttentionStepRead {
  return {
    status: 'CHECKED_IN',
    subjectStatus: 'ARRIVED',
    startsAt: minutes(-60),
    checkedInAt: minutes(-60),
    emergencyFlagged: false,
    walkIn: false,
    alreadyAdmittedLate: false,
    lateArrivalGraceMinutes: 15,
    ...overrides,
  };
}

/** The repository's closure, judged on a read the test chooses. */
function flowOver(read: AttentionStepRead) {
  let written: AttentionStepWrite | undefined;
  const steps: AttentionStepRepository = {
    apply: (_scope, _command, decide) => {
      written = decide(read);
      return Promise.resolve();
    },
  };
  const announcePendingOf = vi.fn(() => Promise.resolve());
  const flow = new AppointmentFlowService(steps, {
    announcePendingOf,
  } as unknown as EmergencyAlertService);
  return { flow, written: () => written, announcePendingOf };
}

describe('AppointmentFlowService (AG-215)', () => {
  const record = (fact: 'STARTED' | 'ANNULLED') => ({
    agendaEntryId: 'entry',
    fact,
    at: now,
    changedById: 'doctor',
  });

  it('AG-146, AG-215 the opened note puts a CHECKED_IN appointment into attendance', async () => {
    const { flow, written } = flowOver(readOf());
    await flow.record(scope, record('STARTED'));
    expect(written()?.plan.steps.map((s) => [s.from, s.to])).toEqual([['CHECKED_IN', 'IN_PROGRESS']]); // prettier-ignore
    expect(written()?.lateAdmission).toBeUndefined();
  });

  it('AG-120 an arrival past the threshold that the note takes into care records who let it in, and is never refused', async () => {
    const { flow, written } = flowOver(
      readOf({ checkedInAt: minutes(-60 + 16) }),
    );
    await flow.record(scope, record('STARTED'));
    expect(written()?.lateAdmission).toEqual({ byId: 'doctor', at: now });
  });

  it('AG-120 the late admission is recorded once: an attention annulled and opened again does not rewrite it', async () => {
    const { flow, written } = flowOver(
      readOf({ checkedInAt: minutes(-60 + 16), alreadyAdmittedLate: true }),
    );
    await flow.record(scope, record('STARTED'));
    expect(written()?.lateAdmission).toBeUndefined();
  });

  it('AG-120 an emergency is never late (Ley 77 art. 12)', async () => {
    const { flow, written } = flowOver(
      readOf({ checkedInAt: minutes(-60 + 16), emergencyFlagged: true }),
    );
    await flow.record(scope, record('STARTED'));
    expect(written()?.lateAdmission).toBeUndefined();
  });

  it('AG-215 an appointment that did not move into care records no late admission', async () => {
    const { flow, written } = flowOver(
      readOf({ status: 'IN_PROGRESS', checkedInAt: minutes(-60 + 16) }),
    );
    await flow.record(scope, record('STARTED'));
    expect(written()?.plan.steps).toEqual([]);
    expect(written()?.lateAdmission).toBeUndefined();
  });

  it('AG-147, AG-215 the annulment takes the step back the status route refuses', async () => {
    const { flow, written } = flowOver(readOf({ status: 'IN_PROGRESS' }));
    await flow.record(scope, record('ANNULLED'));
    expect(written()?.plan.steps.map((s) => [s.from, s.to])).toEqual([['IN_PROGRESS', 'CHECKED_IN']]); // prettier-ignore
  });

  it("AG-182, AG-215 the departure tells the recipients of the appointment's notices", async () => {
    const { flow, announcePendingOf } = flowOver(readOf());
    await flow.announceDeparture('entry');
    expect(announcePendingOf).toHaveBeenCalledWith('entry');
  });
});

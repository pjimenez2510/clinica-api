import type { PinoLogger } from 'nestjs-pino';

import { AppointmentFlowService } from '../../src/modules/agenda/application/appointment-flow.service';
import { EmergencyAlertService } from '../../src/modules/agenda/application/emergency-alert.service';
import { PrismaAttentionStepRepository } from '../../src/modules/agenda/infrastructure/prisma-attention-step.repository';
import { PrismaEmergencyAlertRepository } from '../../src/modules/agenda/infrastructure/prisma-emergency-alert.repository';
import type { AppointmentFlow } from '../../src/shared/contracts/appointment-flow.port';
import type { LiveEventBus } from '../../src/shared/events/live-event-bus';
import { InProcessLiveEventBus } from '../../src/shared/events/live-event-bus';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

/**
 * AG-215. The agenda's REAL implementation of `AppointmentFlow` for the
 * adapters `encounter`'s integration tests build by hand: the appointment
 * moves by the agenda's table, against the same database, exactly as the
 * application wires it. Never a double — the point is the agenda's rules.
 */
export function appointmentFlowOf(
  prisma: unknown,
  liveEvents: LiveEventBus = new InProcessLiveEventBus(),
): AppointmentFlow {
  const quietLogger = {
    setContext: () => undefined,
    info: () => undefined,
    warn: () => undefined,
  } as unknown as PinoLogger;
  return new AppointmentFlowService(
    new PrismaAttentionStepRepository(),
    new EmergencyAlertService(
      new PrismaEmergencyAlertRepository(prisma as PrismaService),
      quietLogger,
      liveEvents,
    ),
  );
}

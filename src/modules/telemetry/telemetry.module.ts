import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';

import { ACCESS_AUDIT_RECORDER } from '../../shared/audit/access-audit.port';
import { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ASSISTANT_SITE_SWITCH } from '../../shared/clinical/assistant-site-switch.port';
import { assistantEnabledProvider } from '../../shared/config/assistant-enabled';
import { PrismaAccessAuditRecorder } from '../../shared/infrastructure/audit/prisma-access-audit.recorder';
import { PrismaAssistantSiteSwitch } from '../../shared/infrastructure/clinical/prisma-assistant-site-switch';

import { EVALUATION_KIT_STORE } from './application/evaluation-kit.store';
import { EvaluationKitService } from './application/evaluation-kit.service';
import { TelemetryService } from './application/telemetry.service';
import {
  PSEUDONYMISER,
  TELEMETRY_CLOCK,
  TELEMETRY_RANDOM,
  TELEMETRY_STORE,
} from './application/telemetry.store';
import { EvaluationKitController } from './evaluation-kit.controller';
import { HmacPseudonymiser } from './infrastructure/hmac-pseudonymiser';
import { PrismaEvaluationKitStore } from './infrastructure/prisma-evaluation-kit.store';
import { PrismaTelemetryStore } from './infrastructure/prisma-telemetry.store';
import { TaskTimingInterceptor } from './task-timing.interceptor';
import { TelemetryController } from './telemetry.controller';

/**
 * REQ-188. The task-time evaluation. Its interceptor is global: it times the
 * routes of other modules marked `@MeasuredTask`, which import nothing from
 * here (the marker lives in `shared/telemetry`).
 */
@Module({
  controllers: [TelemetryController, EvaluationKitController],
  providers: [
    TelemetryService,
    EvaluationKitService,
    { provide: EVALUATION_KIT_STORE, useClass: PrismaEvaluationKitStore },
    { provide: ACCESS_AUDIT_RECORDER, useClass: PrismaAccessAuditRecorder },
    // Stateless: reads the caller from CLS, like every module provides it.
    CurrentUserService,
    { provide: TELEMETRY_STORE, useClass: PrismaTelemetryStore },
    { provide: TELEMETRY_CLOCK, useValue: () => new Date() },
    { provide: TELEMETRY_RANDOM, useValue: () => Math.random() },
    { provide: PSEUDONYMISER, useClass: HmacPseudonymiser },
    assistantEnabledProvider,
    { provide: ASSISTANT_SITE_SWITCH, useClass: PrismaAssistantSiteSwitch },
    { provide: APP_INTERCEPTOR, useClass: TaskTimingInterceptor },
  ],
})
export class TelemetryModule {}

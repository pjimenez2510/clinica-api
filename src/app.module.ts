import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { ClsModule } from 'nestjs-cls';
import { LoggerModule } from 'nestjs-pino';

import { AgendaModule } from './modules/agenda/agenda.module';
import { AiGatewayModule } from './modules/ai-gateway/ai-gateway.module';
import { AssistantDemoScriptModule } from './modules/assistant/assistant-demo-script.module';
import { VitalsCaptureDemoModule } from './modules/vitals-capture/vitals-capture-demo.module';
import { VitalsCaptureModule } from './modules/vitals-capture/vitals-capture.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { ListeningModule } from './modules/listening/listening.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { CatalogsModule } from './modules/catalogs/catalogs.module';
import { CertificatesModule } from './modules/certificates/certificates.module';
import { ConfigurationModule } from './modules/configuration/configuration.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { IdentityLookupModule } from './modules/identity-lookup/identity-lookup.module';
import { PrivacyModule } from './modules/privacy/privacy.module';
import { NoticesModule } from './modules/notices/notices.module';
import { ClinicalRecordModule } from './modules/clinical-record/clinical-record.module';
import { PatientInstructionsModule } from './modules/patient-instructions/patient-instructions.module';
import { EncounterContextModule } from './modules/encounter/encounter-context.module';
import { EncounterModule } from './modules/encounter/encounter.module';
import { OrdersModule } from './modules/orders/orders.module';
import { OrganizationModule } from './modules/organization/organization.module';
import { PatientsModule } from './modules/patients/patients.module';
import { PrescriptionModule } from './modules/prescription/prescription.module';
import { SpecialtiesModule } from './modules/specialties/specialties.module';
import { SriModule } from './modules/sri/sri.module';
import { StaffModule } from './modules/staff/staff.module';
import { validateEnv } from './shared/config/env.schema';
import { CurrentUserService } from './shared/authorisation/current-user.service';
import { IdempotencyInterceptor } from './shared/http/idempotency/idempotency.interceptor';
import {
  IdempotencyStore,
  MemoryIdempotencyStore,
} from './shared/http/idempotency/idempotency.store';
import { NoStoreInterceptor } from './shared/http/interceptors/no-store.interceptor';
import { TimeoutInterceptor } from './shared/http/interceptors/timeout.interceptor';
import { ProblemDetailsFilter } from './shared/http/problem-details.filter';
import { RedisIdempotencyStore } from './shared/infrastructure/idempotency/redis-idempotency.store';
import { RedisThrottlerStorage } from './shared/infrastructure/rate-limit/redis-throttler.storage';
import { generalThrottlers } from './shared/http/rate-limit';
import { SharedInfrastructureModule } from './shared/infrastructure/shared-infrastructure.module';
import { LiveEventsModule } from './shared/events/live-events.module';
import type { Env } from './shared/config/env.schema';
import { buildLoggerConfig } from './shared/observability/logger.config';

/**
 * ST-061: the file clears the agenda's marks through `ATTENDANCE_WITHDRAWAL`;
 * audit A1: it changes the account's identity through `PRACTITIONER_ACCOUNT`.
 * One value, imported by `DocumentsModule` too, so Nest builds one module.
 */
const STAFF = StaffModule.withOwners({
  agenda: AgendaModule,
  accounts: AuthModule,
});

/**
 * BA-3. The patient's background, cut out of `encounter`: it asks `patients`
 * whether a chart is open (`PATIENT_CHART_LOOKUP`) and gives `encounter` what
 * the attention shows and freezes. One value, so Nest builds one module.
 */
const CLINICAL_RECORD = ClinicalRecordModule.withOwners({
  charts: PatientsModule,
});

/**
 * Audit A2. The receta checks the allergies `clinical-record` reads. One
 * value, imported by `EncounterModule` and `AssistantModule` too.
 */
const PRESCRIPTION = PrescriptionModule.withOwners({
  clinicalRecord: CLINICAL_RECORD,
});

/**
 * Audit A11. The one door to a language model, for the assistant; the
 * demonstration script it plays (AS-029) is written beside the readings.
 */
const AI_GATEWAY = AiGatewayModule.withOwners({
  demoScript: AssistantDemoScriptModule.withOwners({
    answers: VitalsCaptureDemoModule,
  }),
});

/**
 * Audit A11, third cut. The listening, cut out of the assistant: the
 * assistant reads it through the ports of `shared/listening/` and runs under
 * the instance lock it lends.
 */
const LISTENING = ListeningModule.withOwners({
  privacy: PrivacyModule,
  configuration: ConfigurationModule,
  encounterContext: EncounterContextModule,
  aiGateway: AI_GATEWAY,
});

/**
 * Audit A11, fourth cut. The vital signs the assistant reads —dictated, the
 * preparation and the consultation's—, cut out of the assistant: it reads the
 * listening and the gateway through their ports, and lends the assistant the
 * preparation's reading once its transcript settles.
 */
const VITALS_CAPTURE = VitalsCaptureModule.withOwners({
  privacy: PrivacyModule,
  configuration: ConfigurationModule,
  encounterContext: EncounterContextModule,
  aiGateway: AI_GATEWAY,
  listening: LISTENING,
});

/**
 * The root composition: validated configuration, PHI-redacting logging,
 * per-request context, rate limiting, every business module, and the global
 * problem-details filter, throttler guard and timeout interceptor.
 *
 * The authentication and permission guards are NOT registered here:
 * `AuthModule` registers them as `APP_GUARD`, in the order they must run.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Validated at startup: if a variable is missing the process does not
      // boot. Better than failing three hours later on the first invoice.
      validate: validateEnv,
    }),

    /**
     * Structured logging with three layers of health-data redaction: allowlist
     * serializers, `redact` as a net, and a final prune of the object.
     * See `shared/observability/log-privacy.ts`.
     */
    // forRootAsync so the logger is built from VALIDATED configuration. Read
    // straight from `process.env` at import time, a bad LOG_LEVEL blew up with
    // a pino error instead of the readable message the schema produces —
    // cancelling the fail-fast exactly where it is most visible.
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        buildLoggerConfig({
          NODE_ENV: config.get('NODE_ENV', { infer: true }),
          LOG_LEVEL: config.get('LOG_LEVEL', { infer: true }),
          APP_VERSION: config.get('APP_VERSION', { infer: true }),
        }),
    }),

    /**
     * Per-request context over AsyncLocalStorage.
     * Propagates requestId, userId and siteId without polluting every function
     * signature — which is what keeps the domain free of NestJS.
     */
    ClsModule.forRoot({
      global: true,
      middleware: { mount: true, generateId: true },
    }),

    /**
     * Rate limiting at the GUARD layer: it runs before anything expensive.
     * Three windows to tell a short burst apart from sustained abuse.
     */
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const redisUrl = config.get('REDIS_URL', { infer: true });
        return {
          throttlers: generalThrottlers(
            config.get('RATE_LIMIT_SCALE', { infer: true }),
          ),
          // AU-067. In Redis when there is one, so every process of the API
          // counts the same attempts; under the installation's own name —
          // its live channel, already unique per API sharing this Redis.
          storage: redisUrl
            ? new RedisThrottlerStorage(
                redisUrl,
                `clinica:throttle:${config.get('LIVE_EVENTS_CHANNEL', { infer: true })}`,
              )
            : undefined,
        };
      },
    }),

    SharedInfrastructureModule,
    LiveEventsModule,
    AuthModule,
    PatientsModule,
    CLINICAL_RECORD,
    IdentityLookupModule,
    // Audit A1: the authorization to record is `privacy`'s.
    AssistantModule.withOwners({
      privacy: PrivacyModule,
      configuration: ConfigurationModule,
      catalogs: CatalogsModule,
      orders: OrdersModule,
      prescriptions: PRESCRIPTION,
      clinicalRecord: CLINICAL_RECORD,
      encounterContext: EncounterContextModule,
      aiGateway: AI_GATEWAY,
      // Audit A11, second cut: the patient's sheet is not the assistant's.
      patientSheets: PatientInstructionsModule,
      listening: LISTENING,
      vitalsCapture: VITALS_CAPTURE,
    }),
    AgendaModule,
    CatalogsModule,
    BillingModule,
    SriModule,
    // AG-215: the attention asks the agenda through `APPOINTMENT_FLOW`;
    // audit A1: an annulment discards drafts through their owners.
    EncounterModule.withOwners({
      appointments: AgendaModule,
      prescriptions: PRESCRIPTION,
      orders: OrdersModule,
      clinicalRecord: CLINICAL_RECORD,
    }),
    OrdersModule,
    PRESCRIPTION,
    CertificatesModule,
    SpecialtiesModule,
    OrganizationModule,
    STAFF,
    ConfigurationModule,
    // Audit A1: the visual identity repoints rows of `organization` and `staff`.
    DocumentsModule.withOwners({
      establishments: OrganizationModule,
      practitioners: STAFF,
      clinicalRecord: CLINICAL_RECORD,
    }),
    PrivacyModule,
    // E22: the patient's sheet works with the assistant off (AS-407), so it is
    // listed here and not only reached through `AssistantModule.withOwners`.
    PatientInstructionsModule,
    NoticesModule,
  ],
  providers: [
    // Registered with APP_FILTER, not useGlobalFilters, so the filter can
    // receive HttpAdapterHost by injection.
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // Cuts off stuck requests before they exhaust the connection pool.
    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
    // AU-061: no cache on the way keeps a response, unless the route says so.
    { provide: APP_INTERCEPTOR, useClass: NoStoreInterceptor },
    // BI-361 to BI-367: `Idempotency-Key` on the routes that declare it.
    // AFTER the timeout, so it runs inside it: a 408 does not release a key
    // whose work goes on. In Redis when there is one, under the installation's
    // name like the rate limit; otherwise in this process.
    {
      provide: IdempotencyStore,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): IdempotencyStore => {
        const redisUrl = config.get('REDIS_URL', { infer: true });
        return redisUrl
          ? new RedisIdempotencyStore(
              redisUrl,
              `clinica:idem:${config.get('LIVE_EVENTS_CHANNEL', { infer: true })}`,
            )
          : new MemoryIdempotencyStore();
      },
    },
    CurrentUserService,
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
  ],
})
export class AppModule {}

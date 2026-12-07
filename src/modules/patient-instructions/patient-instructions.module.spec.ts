import 'reflect-metadata';

import type { Provider } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { ClsService } from 'nestjs-cls';
import { PinoLogger } from 'nestjs-pino';
import { describe, expect, it } from 'vitest';

import {
  PATIENT_INSTRUCTIONS_CLOCK,
  PATIENT_SHEET_SOURCE,
} from '../../shared/clinical/patient-sheet.port';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';

import { PATIENT_INSTRUCTIONS_STORE } from './application/patient-instructions.port';
import { PatientInstructionsController } from './http/patient-instructions.controller';
import { PatientInstructionsModule } from './patient-instructions.module';

/** What the shared infrastructure lends every module in the application. */
const SHARED: Provider[] = [
  { provide: PrismaService, useValue: {} },
  { provide: ClsService, useValue: {} },
  { provide: PinoLogger, useValue: { setContext: () => undefined } },
];

describe('the patient sheet as its own module (audit A11, second cut)', () => {
  it('AS-405 AS-411 serves the sheet and lends the proposal only the reader, the very adapter the sheet writes with', async () => {
    // The module's own providers, as it declares them: the controller's
    // interceptors need the live channel, which is not what this checks.
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PatientInstructionsModule) as Provider[]; // prettier-ignore
    const moduleRef = await Test.createTestingModule({
      providers: [...SHARED, ...providers],
    }).compile();

    const store = moduleRef.get(PATIENT_INSTRUCTIONS_STORE, { strict: false }); // prettier-ignore
    expect(moduleRef.get(PATIENT_SHEET_SOURCE, { strict: false })).toBe(store);
    expect(typeof moduleRef.get<() => Date>(PATIENT_INSTRUCTIONS_CLOCK, { strict: false })()).toBe('object'); // prettier-ignore
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, PatientInstructionsModule)).toEqual([PatientInstructionsController]); // prettier-ignore
  });

  it('AS-411 exports the reader and nothing that writes; it is not global (M7)', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, PatientInstructionsModule)).toEqual([PATIENT_SHEET_SOURCE]); // prettier-ignore
    expect(Reflect.getMetadata('__module:global__', PatientInstructionsModule)).toBeUndefined(); // prettier-ignore
  });
});

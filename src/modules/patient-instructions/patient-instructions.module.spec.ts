import 'reflect-metadata';

import type { Provider } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import { ClsService } from 'nestjs-cls';
import { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';

import {
  PATIENT_INSTRUCTIONS_CLOCK,
  PATIENT_SHEET_SOURCE,
  type PatientSheetSource,
} from '../../shared/clinical/patient-sheet.port';
import { PrismaService } from '../../shared/infrastructure/prisma/prisma.service';

import {
  PATIENT_INSTRUCTIONS_STORE,
  type PatientInstructionsStore,
} from './application/patient-instructions.port';
import { PatientInstructionsController } from './http/patient-instructions.controller';
import { PatientInstructionsModule } from './patient-instructions.module';

/** What the shared infrastructure lends every module in the application. */
const SHARED: Provider[] = [
  { provide: PrismaService, useValue: {} },
  { provide: ClsService, useValue: {} },
  { provide: PinoLogger, useValue: { setContext: () => undefined } },
];

describe('the patient sheet as its own module (audit A11, second cut)', () => {
  it('AS-405 AS-411 serves the sheet and lends the proposal only the reads of the very adapter the sheet writes with', async () => {
    // The module's own providers, as it declares them: the controller's
    // interceptors need the live channel, which is not what this checks.
    const providers = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PatientInstructionsModule) as Provider[]; // prettier-ignore
    const moduleRef = await Test.createTestingModule({
      providers: [...SHARED, ...providers],
    }).compile();

    const store = moduleRef.get<PatientInstructionsStore>(PATIENT_INSTRUCTIONS_STORE, { strict: false }); // prettier-ignore
    const reader = moduleRef.get<Record<string, unknown>>(PATIENT_SHEET_SOURCE, { strict: false }); // prettier-ignore

    // Only the four reads, and nothing that writes, even at run time.
    expect(Object.keys(reader).sort()).toEqual(['facts', 'medicinesAmong', 'nextControlAt', 'source']); // prettier-ignore
    expect(reader).not.toHaveProperty('save');
    expect(typeof store.save).toBe('function'); // control: the store itself writes

    // Each read is the sheet's own adapter.
    const source = vi.spyOn(store, 'source').mockResolvedValue(null);
    await (reader.source as PatientSheetSource['source'])('enc-1');
    expect(source).toHaveBeenCalledWith('enc-1');
    expect(typeof moduleRef.get<() => Date>(PATIENT_INSTRUCTIONS_CLOCK, { strict: false })()).toBe('object'); // prettier-ignore
    expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, PatientInstructionsModule)).toEqual([PatientInstructionsController]); // prettier-ignore
  });

  it('AS-411 exports the reader and nothing that writes; it is not global (M7)', () => {
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, PatientInstructionsModule)).toEqual([PATIENT_SHEET_SOURCE]); // prettier-ignore
    expect(Reflect.getMetadata('__module:global__', PatientInstructionsModule)).toBeUndefined(); // prettier-ignore
  });
});

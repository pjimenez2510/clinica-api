import type { Request } from 'express';
import { describe, expect, it } from 'vitest';

import type { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { Principal } from '../../shared/authorisation/principal';
import {
  LIVE_REF_PATTERN,
  LiveEventRefs,
} from '../../shared/events/live-event-ref';

import type { EncounterService } from './application/encounter.service';
import type { EncounterAllergiesService } from './application/encounter-allergies.service';
import { EncounterController } from './encounter.controller';
import { encounterDetailSchema } from './dto/encounter.dto';

const SITE = '01990000-0000-7000-8000-00000000000a';
const ENCOUNTER = '01990000-0000-7000-8000-0000000000e1';
const USER = '01990000-0000-7000-8000-000000000001';

describe('la referencia en vivo de la atención', () => {
  it('EN-336: abrir una atención devuelve la referencia que llevará su aviso', async () => {
    const refs = new LiveEventRefs();
    const principal = new Principal(USER, [
      { roleCode: 'MEDICO', siteId: SITE, permissions: ['record:read'] },
    ]);
    const encounters = {
      byId: (id: string) =>
        Promise.resolve({
          id,
          siteId: SITE,
          patientId: 'p-1',
          startedAt: new Date(0),
        }),
      anthropometryRequiredOf: () => Promise.resolve([]),
      mergedIntoOf: () => Promise.resolve(null),
    } as unknown as EncounterService;
    const allergies = {
      activeForSurvivorOf: () => Promise.resolve([]),
    } as unknown as EncounterAllergiesService;
    const currentUser = {
      requirePrincipal: () => principal,
      requireUserId: () => USER,
    } as unknown as CurrentUserService;
    const controller = new EncounterController(encounters, allergies, currentUser, refs); // prettier-ignore
    const req = { ip: '10.0.0.1', get: () => undefined } as unknown as Request;

    const detail = await controller.byId(ENCOUNTER, req);

    expect(detail.liveRef).toMatch(LIVE_REF_PATTERN);
    expect(detail.liveRef).toBe(refs.refOf(ENCOUNTER));
    expect(encounterDetailSchema.shape).toHaveProperty('liveRef');
  });
});

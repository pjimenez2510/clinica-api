import type { PinoLogger } from 'nestjs-pino';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type {
  EncounterRepository,
  EncounterView,
} from '../domain/encounter.repository';
import {
  EncounterAlreadyClosedError,
  EncounterNotFoundError,
} from '../domain/encounter.errors';
import type {
  ProcedureConsentView,
  RefusalInput,
  RefusalView,
} from '../domain/procedure-consent';
import type { ProcedureConsentRepository } from '../domain/procedure-consent.repository';

import { ProcedureConsentService } from './procedure-consent.service';

const SITE = 'site-1';
const ENCOUNTER = 'encounter-1';
const requester = { userId: 'user-1', sites: [SITE] };
const now = new Date();

function anEncounter(status: EncounterView['status'] = 'OPEN'): EncounterView {
  return { id: ENCOUNTER, siteId: SITE, status } as EncounterView;
}

const refusal: RefusalInput = {
  conceptId: 'concept-1',
  signer: 'NONE',
  representative: null,
  witness: { name: 'Luis Andrade', document: '1710034065' },
};

const recordedRefusal: RefusalView = {
  id: 'refusal-1',
  conceptId: 'concept-1',
  procedureCode: '10120',
  procedureDisplay: 'Biopsia de piel',
  signer: 'NONE',
  representative: null,
  witness: { name: 'Luis Andrade', document: '1710034065' },
  informedBy: { id: 'user-1', name: 'Ana Villacís' },
  refusedAt: now,
  recordedBy: { id: 'user-1', name: 'Ana Villacís' },
};

const revoked: ProcedureConsentView = {
  id: 'consent-1',
  kind: 'SIGNED',
  signer: 'PATIENT',
  representative: null,
  exceptionKind: null,
  exceptionReason: null,
  informedBy: { id: 'user-1', name: 'Ana Villacís' },
  signedAt: now,
  recordedAt: now,
  recordedBy: { id: 'user-1', name: 'Ana Villacís' },
  revocation: {
    signer: 'PATIENT',
    representative: null,
    revokedAt: now,
    revokedBy: { id: 'user-1', name: 'Ana Villacís' },
  },
};

describe('ProcedureConsentService (EN-152 a EN-154)', () => {
  let stored: EncounterView | null;
  let consents: {
    requiresWrittenConsent: ReturnType<typeof vi.fn>;
    addRefusal: ReturnType<typeof vi.fn>;
    revoke: ReturnType<typeof vi.fn>;
  };
  let service: ProcedureConsentService;

  beforeEach(() => {
    stored = anEncounter();
    consents = {
      requiresWrittenConsent: vi.fn().mockResolvedValue(true),
      addRefusal: vi.fn().mockResolvedValue(recordedRefusal),
      revoke: vi.fn().mockResolvedValue(revoked),
    };
    const encounters = {
      findById: ({
        encounterId,
        sites,
      }: {
        encounterId: string;
        sites: string[] | 'all';
      }) =>
        // prettier-ignore
        Promise.resolve(
          stored !== null &&
            encounterId === stored.id &&
            (sites === 'all' || sites.includes(stored.siteId))
            ? stored
            : null,
        ),
    };
    const logger = {
      setContext: vi.fn(),
      info: vi.fn(),
    } as unknown as PinoLogger;
    service = new ProcedureConsentService(
      consents as unknown as ProcedureConsentRepository,
      encounters as unknown as EncounterRepository,
      logger,
    );
  });

  it('EN-152 contesta si el concepto exige el 024, dentro del alcance de quien pregunta', async () => {
    await expect(service.requirement(ENCOUNTER, 'concept-1', requester)).resolves.toEqual({ required: true }); // prettier-ignore
    expect(consents.requiresWrittenConsent).toHaveBeenCalledWith('concept-1');

    await expect(
      service.requirement(ENCOUNTER, 'concept-1', { userId: 'user-1', sites: ['site-otra'] }), // prettier-ignore
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
  });

  it('EN-153 EN-319 registra la negativa con quien la registra y su fila de bitácora viaja con la escritura; la atención no cambia', async () => {
    await expect(service.recordRefusal(ENCOUNTER, refusal, requester)).resolves.toBe(recordedRefusal); // prettier-ignore

    // EN-319. The row travels WITH the write, for its transaction.
    expect(consents.addRefusal).toHaveBeenCalledWith({
      encounterId: ENCOUNTER,
      refusal,
      recordedById: 'user-1',
      sites: [SITE],
      audit: { userId: 'user-1', resourceType: 'procedure_consent', action: 'CREATE' }, // prettier-ignore
    });
    expect(stored?.status).toBe('OPEN');
  });

  it('EN-153 EN-154 la negativa y la revocación sólo en una atención viva', async () => {
    stored = anEncounter('DISCHARGED');
    await expect(service.recordRefusal(ENCOUNTER, refusal, requester)).rejects.toBeInstanceOf(EncounterAlreadyClosedError); // prettier-ignore
    await expect(
      service.revoke(ENCOUNTER, 'consent-1', { signer: 'PATIENT', representative: null }, requester), // prettier-ignore
    ).rejects.toBeInstanceOf(EncounterAlreadyClosedError);
    expect(consents.addRefusal).not.toHaveBeenCalled();
    expect(consents.revoke).not.toHaveBeenCalled();

    // Control positivo: suspendida, sí.
    stored = anEncounter('ON_HOLD');
    await expect(service.recordRefusal(ENCOUNTER, refusal, requester)).resolves.toBe(recordedRefusal); // prettier-ignore
  });

  it('EN-154 EN-319 revoca con quien la recibe y la deja en la bitácora como cambio, no como borrado, en su transacción', async () => {
    await expect(
      service.revoke(ENCOUNTER, 'consent-1', { signer: 'PATIENT', representative: null }, requester), // prettier-ignore
    ).resolves.toBe(revoked);
    expect(consents.revoke).toHaveBeenCalledWith({
      encounterId: ENCOUNTER,
      consentId: 'consent-1',
      revocation: { signer: 'PATIENT', representative: null },
      revokedById: 'user-1',
      sites: [SITE],
      audit: { userId: 'user-1', resourceType: 'procedure_consent', action: 'UPDATE' }, // prettier-ignore
    });
  });
});

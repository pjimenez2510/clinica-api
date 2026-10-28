import { describe, expect, it } from 'vitest';

import type {
  AccessAuditEntry,
  AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import { addDays, clinicalDateOf } from '../../../shared/domain/clinic-time';
import { ArrivalReferralNotFoundError } from '../domain/agenda.errors';
import type {
  ArrivalReferralRepository,
  NewReferralAttachment,
  ReferralQuery,
  StoredArrivalReferral,
  StoredReferralAttachment,
} from '../domain/arrival-referral.repository';

import { ArrivalReferralService } from './arrival-referral.service';

/**
 * AG-201, AG-202. Reading the referral of an arrival and its sheet, against
 * doubles of the port. What the BASE guarantees —one per appointment, the
 * date, the formats, insert-only— is in
 * `test/integration/agenda-arrival-referral.spec.ts`.
 */
const SITE = '00000000-0000-4000-8000-000000000001';
const ENTRY = '00000000-0000-4000-8000-000000000002';
const USER = '00000000-0000-4000-8000-000000000004';
const QUERY: ReferralQuery = { siteId: SITE, entryId: ENTRY };
const VIEWER = { userId: USER, ip: '10.0.0.7', userAgent: 'vitest' };

/** From the clock, never written by hand. */
const RECORDED_AT = new Date();
const REFERRED_ON = addDays(clinicalDateOf(RECORDED_AT), -1);

function aReferral(
  overrides: Partial<StoredArrivalReferral> = {},
): StoredArrivalReferral {
  return {
    id: 'referral-1',
    origin: 'Centro de Salud Tipo C',
    referredOn: REFERRED_ON,
    reason: 'Valoración por cardiología',
    recordedAt: RECORDED_AT,
    recordedByName: 'Luis Paredes',
    attachment: null,
    ...overrides,
  };
}

function serviceWith(
  options: {
    referral?: StoredArrivalReferral | null;
    sheet?: StoredReferralAttachment | null;
  } = {},
) {
  const audited: AccessAuditEntry[] = [];
  const attached: { query: ReferralQuery; sheet: NewReferralAttachment }[] = [];
  const referral =
    options.referral === undefined ? aReferral() : options.referral;
  const repository: ArrivalReferralRepository = {
    referralOf: () => Promise.resolve(referral),
    addAttachment: (query, sheet) => {
      if (referral === null) return Promise.resolve(null);
      attached.push({ query, sheet });
      return Promise.resolve({
        id: 'sheet-1',
        mimeType: sheet.mimeType,
        byteSize: sheet.bytes.length,
        uploadedAt: sheet.uploadedAt,
      });
    },
    currentAttachment: () => Promise.resolve(options.sheet ?? null),
  };
  const audit: AccessAuditRecorder = {
    record: (entry) => {
      audited.push(entry);
      return Promise.resolve();
    },
  };
  return {
    service: new ArrivalReferralService(repository, audit),
    audited,
    attached,
  };
}

describe('reading the referral of an arrival (AG-201)', () => {
  it('AG-201 answers the origin, the date, the reason, who and when, and whether there is a sheet', async () => {
    const uploadedAt = new Date();
    const { service } = serviceWith({
      referral: aReferral({
        attachment: {
          id: 'sheet-1',
          mimeType: 'application/pdf',
          byteSize: 2048,
          uploadedAt,
        },
      }),
    });

    expect(await service.read(QUERY, VIEWER)).toEqual({
      origin: 'Centro de Salud Tipo C',
      referredOn: REFERRED_ON,
      reason: 'Valoración por cardiología',
      recordedAt: RECORDED_AT,
      recordedBy: { name: 'Luis Paredes' },
      attachment: { mimeType: 'application/pdf', byteSize: 2048, uploadedAt },
    });
  });

  it('AG-201 writes one access row naming the referral, with who and from where', async () => {
    const { service, audited } = serviceWith();

    await service.read(QUERY, VIEWER);

    expect(audited).toEqual([
      {
        userId: USER,
        resourceType: 'arrival_referral',
        resourceId: 'referral-1',
        action: 'READ',
        ip: '10.0.0.7',
        userAgent: 'vitest',
      },
    ]);
  });

  it('AG-201 answers ARRIVAL_REFERRAL_NOT_FOUND, and audits nothing, when the appointment has none or is of another site', async () => {
    const { service, audited } = serviceWith({ referral: null });

    await expect(service.read(QUERY, VIEWER)).rejects.toBeInstanceOf(
      ArrivalReferralNotFoundError,
    );
    expect(audited).toEqual([]);
  });
});

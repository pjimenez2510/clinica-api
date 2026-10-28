import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { addDays, clinicalDateOf } from '../../../shared/domain/clinic-time';
import {
  ArrivalReferralNotFoundError,
  ReferralAttachmentInvalidError,
  ReferralAttachmentNotFoundError,
} from '../domain/agenda.errors';
import type {
  ArrivalReferralRepository,
  NewReferralAttachment,
  ReferralQuery,
  ReferralRead,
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
    /** The trail cannot be written: the table is unreachable, a constraint. */
    trailFails?: boolean;
  } = {},
) {
  const audited: ReferralRead[] = [];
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
    sheetOf: () =>
      Promise.resolve(
        referral === null ? null : { sheet: options.sheet ?? null },
      ),
    recordRead: (read) => {
      if (options.trailFails) {
        return Promise.reject(new Error('access_audit unreachable'));
      }
      audited.push(read);
      return Promise.resolve();
    },
  };
  return {
    service: new ArrivalReferralService(repository),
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
        ip: '10.0.0.7',
        userAgent: 'vitest',
      },
    ]);
  });

  it('AG-201 fails closed: if the access row cannot be written, the read fails and returns nothing', async () => {
    const { service } = serviceWith({ trailFails: true });

    await expect(service.read(QUERY, VIEWER)).rejects.toThrow(
      'access_audit unreachable',
    );
  });

  it('AG-201 answers ARRIVAL_REFERRAL_NOT_FOUND, and audits nothing, when the appointment has none or is of another site', async () => {
    const { service, audited } = serviceWith({ referral: null });

    await expect(service.read(QUERY, VIEWER)).rejects.toBeInstanceOf(
      ArrivalReferralNotFoundError,
    );
    expect(audited).toEqual([]);
  });
});

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');

describe('the referral sheet (AG-202)', () => {
  it('AG-202 stores a PDF as the type its bytes say, with its hash, who and when', async () => {
    const { service, attached } = serviceWith();
    const before = Date.now();

    const stored = await service.attach(QUERY, PDF, { userId: USER });

    expect(stored).toMatchObject({
      mimeType: 'application/pdf',
      byteSize: PDF.length,
    });
    const [written] = attached;
    expect(written?.query).toEqual(QUERY);
    expect(written?.sheet).toMatchObject({
      mimeType: 'application/pdf',
      sha256: createHash('sha256').update(PDF).digest('hex'),
      uploadedById: USER,
    });
    expect(written?.sheet.uploadedAt.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('AG-202 refuses a text renamed to .pdf before storing anything', async () => {
    const { service, attached } = serviceWith();

    await expect(
      service.attach(QUERY, Buffer.from('Hoja de referencia'), {
        userId: USER,
      }),
    ).rejects.toBeInstanceOf(ReferralAttachmentInvalidError);
    expect(attached).toEqual([]);
  });

  it('AG-202 answers ARRIVAL_REFERRAL_NOT_FOUND when the appointment has no referral', async () => {
    const { service } = serviceWith({ referral: null });

    await expect(
      service.attach(QUERY, PDF, { userId: USER }),
    ).rejects.toBeInstanceOf(ArrivalReferralNotFoundError);
  });

  it('AG-202 serves the current sheet with an access row naming it', async () => {
    const uploadedAt = new Date();
    const { service, audited } = serviceWith({
      sheet: {
        id: 'sheet-2',
        mimeType: 'application/pdf',
        byteSize: PDF.length,
        uploadedAt,
        bytes: PDF,
      },
    });

    const sheet = await service.sheet(QUERY, VIEWER);

    expect(sheet?.bytes).toEqual(PDF);
    expect(sheet?.mimeType).toBe('application/pdf');
    expect(audited).toEqual([
      {
        userId: USER,
        resourceType: 'arrival_referral_attachment',
        resourceId: 'sheet-2',
        ip: '10.0.0.7',
        userAgent: 'vitest',
      },
    ]);
  });

  it('AG-202 fails closed: if the access row cannot be written, the download fails and no byte leaves', async () => {
    const { service } = serviceWith({
      trailFails: true,
      sheet: {
        id: 'sheet-2',
        mimeType: 'application/pdf',
        byteSize: PDF.length,
        uploadedAt: new Date(),
        bytes: PDF,
      },
    });

    await expect(service.sheet(QUERY, VIEWER)).rejects.toThrow(
      'access_audit unreachable',
    );
  });

  it('AG-202 answers REFERRAL_ATTACHMENT_NOT_FOUND, and audits nothing, when the referral has no sheet', async () => {
    const { service, audited } = serviceWith({ sheet: null });

    await expect(service.sheet(QUERY, VIEWER)).rejects.toBeInstanceOf(
      ReferralAttachmentNotFoundError,
    );
    expect(audited).toEqual([]);
  });

  it('AG-202 answers ARRIVAL_REFERRAL_NOT_FOUND, and audits nothing, for the sheet of an appointment without referral', async () => {
    const { service, audited } = serviceWith({ referral: null });

    await expect(service.sheet(QUERY, VIEWER)).rejects.toBeInstanceOf(
      ArrivalReferralNotFoundError,
    );
    expect(audited).toEqual([]);
  });
});

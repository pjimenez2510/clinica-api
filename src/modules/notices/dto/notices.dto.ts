import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { MAX_READ_KEYS, NOTICE_KEY_PATTERN } from '../domain/notice';

/**
 * REQ-195. The contract of the bell.
 *
 * ⚠️ A notice carries the patient's name and, for the ready one, the taking
 * the screen classifies (AV-007); nothing else clinical.
 */

/** AV-001, AV-005. */
export const noticesQuerySchema = z.object({
  siteId: z.uuid('Elija una sede de la lista'),
});
export class NoticesQueryDto extends createZodDto(noticesQuerySchema) {}

/** AV-002, AV-003. The whole request is refused if one key is not a key. */
export const markNoticesReadSchema = z.object({
  keys: z
    .array(z.string().regex(NOTICE_KEY_PATTERN, 'Aviso no reconocido'))
    .min(1, 'Indique al menos un aviso')
    .max(MAX_READ_KEYS, `Hasta ${MAX_READ_KEYS} avisos a la vez`),
});
export class MarkNoticesReadDto extends createZodDto(markNoticesReadSchema) {}

const base = {
  key: z.string(),
  siteId: z.uuid(),
  siteName: z.string(),
  at: z.iso.datetime(),
  patientName: z.string(),
  read: z.boolean(),
};

const nullableNumber = z.number().nullable();

export const noticeSchema = z.discriminatedUnion('noticeClass', [
  /** AV-014. Opens the waiting room; the colour and nothing clinical else. */
  z.object({
    ...base,
    noticeClass: z.literal('priority'),
    agendaEntryId: z.uuid(),
    triageLevel: z.enum(['RED', 'ORANGE']),
  }),
  z.object({
    ...base,
    noticeClass: z.literal('ready'),
    encounterId: z.uuid(),
    ageYears: z.number().int().nullable(),
    siteAltitudeMeters: z.number().int().nullable(),
    careSetting: z.enum(['INTRAMURAL', 'EXTRAMURAL']),
    vitals: z
      .object({
        systolicBp: nullableNumber,
        diastolicBp: nullableNumber,
        heartRate: nullableNumber,
        respiratoryRate: nullableNumber,
        temperatureC: nullableNumber,
        oxygenSaturation: nullableNumber,
        bmi: nullableNumber,
      })
      .nullable(),
  }),
  z.object({
    ...base,
    noticeClass: z.enum(['note', 'prescription']),
    encounterId: z.uuid(),
  }),
]);

export const noticeListSchema = z.object({
  notices: z.array(noticeSchema),
  /** AV-004. */
  queueReadKeys: z.array(z.string()),
});
export class NoticeListDto extends createZodDto(noticeListSchema) {}
export type NoticeListResponse = z.infer<typeof noticeListSchema>;

import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import {
  clinicalDaySpan,
  MAX_RANGE_DAYS,
} from '../../../shared/domain/clinic-time';
import { PAYER_KINDS } from '../domain/billing.repository';
import { AGE_BRACKETS } from '../domain/cash-reports';
import { clinicalDateField } from './billing.dto';

/** B28 (D-360 §5.4). The contract of the two cash reports. */

/** BI-339, BI-342. Query of GET /billing/reports/collections[.csv]. */
export const collectionsQuerySchema = z
  .object({
    from: clinicalDateField('Indique la fecha inicial en formato AAAA-MM-DD'),
    to: clinicalDateField('Indique la fecha final en formato AAAA-MM-DD'),
    siteId: z.uuid('Indique una sede válida').optional(),
    cashierId: z.uuid('Indique un cajero válido').optional(),
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) > 0, {
    error: 'La fecha final no puede ser anterior a la inicial',
    path: ['to'],
  })
  .refine((query) => clinicalDaySpan(query.from, query.to) <= MAX_RANGE_DAYS, {
    error: `El rango no puede superar ${MAX_RANGE_DAYS} días`,
    path: ['to'],
  });
export class CollectionsQueryDto extends createZodDto(collectionsQuerySchema) {}

const figuresSchema = z.object({
  /** One amount per method, in the order of `methods`. */
  byMethod: z.array(z.string()),
  reversed: z.string(),
  total: z.string(),
  /** BI-358. Del total, lo de turnos que ningún cierre tomó todavía. */
  unclosed: z.string(),
  /** + over, − short. */
  closeDifference: z.string(),
});

const collectionsResponseSchema = z.object({
  methods: z.array(z.object({ id: z.uuid(), name: z.string() })),
  days: z.array(figuresSchema.extend({ day: z.iso.date() })),
  totals: figuresSchema,
  /** BI-341. For the «Cajero» filter. */
  cashiers: z.array(z.object({ id: z.uuid(), name: z.string() })),
  /** BI-353. Collected per person who received it, largest first. */
  byCashier: z.array(
    z.object({ id: z.uuid(), name: z.string(), total: z.string() }),
  ),
  /** BI-353. Payments reversed, and closes that came up short. */
  counts: z.object({
    reversed: z.number().int().nonnegative(),
    shortCloses: z.number().int().nonnegative(),
  }),
  /** BI-357. Días del rango, ya terminados (antes de hoy), en que la sede atendió. */
  attendedDays: z.number().int().nonnegative(),
  /** BI-340. Si se dejaron fuera cobros del turno abierto de quien consulta. */
  ownUnclosedExcluded: z.boolean(),
  /** BI-357. Lo recaudado en esos días entre esos días; `null` sin días. */
  averagePerAttendedDay: z.string().nullable(),
});
export class CollectionsDto extends createZodDto(collectionsResponseSchema) {}
export type CollectionsResponse = z.infer<typeof collectionsResponseSchema>;

/** BI-344. Query of GET /billing/reports/receivables[.csv]. */
export const receivablesQuerySchema = z.object({
  siteId: z.uuid('Indique una sede válida').optional(),
  payerKind: z.enum(PAYER_KINDS).optional(),
});
export class ReceivablesQueryDto extends createZodDto(receivablesQuerySchema) {}

const bracketsSchema = z.object(
  Object.fromEntries(
    AGE_BRACKETS.map((bracket) => [bracket, z.string()]),
  ) as Record<(typeof AGE_BRACKETS)[number], z.ZodString>,
);

/** BI-345. Lo aún sin facturar: fuera de los tramos, con su antigüedad. */
const uninvoicedSchema = z.object({
  total: z.string(),
  /** Días desde la apertura más antigua; `null` sin nada sin facturar. */
  ageDays: z.number().int().nonnegative().nullable(),
});

const debtorSideSchema = z.object({
  total: z.string(),
  debtors: z.number().int().nonnegative(),
});

const receivablesResponseSchema = z.object({
  rows: z.array(
    z.object({
      siteId: z.uuid(),
      siteName: z.string(),
      /** BI-346. `PATIENT` or `PAYER`, with its id, to open its accounts. */
      debtor: z.object({
        kind: z.enum(['PATIENT', 'PAYER']),
        id: z.uuid(),
        name: z.string(),
        document: z.string().nullable(),
      }),
      payerKind: z.enum(PAYER_KINDS),
      byBracket: bracketsSchema,
      uninvoiced: uninvoicedSchema,
      /** Los tramos más lo sin facturar. */
      total: z.string(),
      accountCount: z.number().int(),
    }),
  ),
  totals: z.object({
    byBracket: bracketsSchema,
    uninvoiced: uninvoicedSchema,
    total: z.string(),
    /** BI-354. What patients owe and what payers owe, and how many of each. */
    byDebtorKind: z.object({
      PATIENT: debtorSideSchema,
      PAYER: debtorSideSchema,
    }),
  }),
});
export class ReceivablesDto extends createZodDto(receivablesResponseSchema) {}
export type ReceivablesResponse = z.infer<typeof receivablesResponseSchema>;

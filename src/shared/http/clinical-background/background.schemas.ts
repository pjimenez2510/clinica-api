import { z } from 'zod';

/**
 * The background as it travels in more than one module's responses: the
 * active allergies, «sin alergias conocidas» and the history entries, served
 * by `clinical-record` and repeated inside the attention and the chart summary
 * of `encounter` (ADR-008 amendment of 23-11, rule 5; audit BA-3). ONE schema
 * per shape, so the OpenAPI document names one component and the two reads
 * cannot drift apart.
 */

/**
 * EN-083. Low, high, or nobody has assessed it.
 *
 * ⚠️ IT HAS NO `.default()`, AND THAT IS THE REQUIREMENT. «El valor por defecto
 * tiene que decir "no se sabe", no "es leve"» — and the way to make the system
 * never assert something nobody evaluated is to make the caller answer. §7 bis
 * of `FLUJO-DE-LA-ATENCION.md` measured what pre-filled clinical values cost:
 * of 324 safety events attributed to them, 128 — the dominant failure — were
 * simply nobody changing the value that came set.
 *
 * `UNABLE_TO_ASSESS` remains the COLUMN's default, which is the honest value
 * for a row that arrives from an import with no human in the loop.
 */
export const ALLERGY_CRITICALITY = z.enum(['LOW', 'HIGH', 'UNABLE_TO_ASSESS']);

/** EN-323. Who said it: the patient or a companion (FHIR's *asserter*). */
export const ALLERGY_INFORMANT = z.enum(['PATIENT', 'COMPANION'], {
  error: 'Elija si lo dijo el paciente o un acompañante',
});

export const AUTHOR = z.object({ id: z.uuid(), name: z.string() });

/**
 * EN-323, EN-324. Whether whoever prescribes stands behind it. Unconfirmed
 * still counts as active; confirmed on recording, `confirmedBy` is who
 * recorded it.
 */
export const allergyVerificationSchema = z.object({
  status: z.enum(['UNCONFIRMED', 'CONFIRMED']),
  informant: ALLERGY_INFORMANT.nullable(),
  confirmedBy: AUTHOR.nullable(),
  confirmedAt: z.iso.datetime().nullable(),
});

/**
 * EN-081, EN-084. One allergy that has NOT been ruled out.
 *
 * ⚠️ IT IS A SCHEMA OF ITS OWN AND NOT `allergySchema` WITH TWO NULLS. This is
 * what travels beside a consultation and what a prescription check reads, and
 * every field it lacks is a field that cannot leak into either. `refutedNotes`
 * in particular is prose about a clinical judgement, and it has no business in
 * a payload whose only question is «¿a qué es alérgica esta persona hoy?».
 */
export const activeAllergySchema = z.object({
  id: z.uuid(),
  /**
   * The chart the allergy was WRITTEN ON, which after a merge may be a chart
   * the one asked about absorbed (D-031). Served so a screen can tell the two
   * apart; nothing requires it to match the id in the URL.
   */
  patientId: z.uuid(),
  substanceConceptId: z.uuid().nullable(),
  substanceText: z.string(),
  reaction: z.string().nullable(),
  criticality: ALLERGY_CRITICALITY,
  recordedAt: z.iso.datetime(),
  /** EN-086. Who recorded it; `null` for older rows. */
  recordedBy: AUTHOR.nullable(),
  /** EN-324. */
  verification: allergyVerificationSchema,
});
/**
 * EN-087. «Sin alergias conocidas», afirmado por un clínico.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * SIN NOMBRE Y SIN FECHA, ESTA RESPUESTA NO EXISTIRÍA
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * El *International Patient Summary* de HL7 define `nilknown` como «una
 * afirmación positiva por parte de un usuario clínico, y no una posición por
 * defecto afirmada por un sistema informático a falta de otra información». Lo
 * que convierte esto en lo primero y no en lo segundo son estos dos campos: la
 * banda escribe «Sin alergias conocidas (Ana Villacís, 14-03-2026)», y sin
 * ellos diría «ninguna», que es el silencio de una base de datos disfrazado de
 * hallazgo clínico.
 *
 * ⚠️ EL NOMBRE VIAJA, A DIFERENCIA DE `authorId` EN LA NOTA. Es la única
 * excepción de este módulo y tiene su motivo: lo que se lee está en la banda
 * permanente de la consulta, y resolver un identificador a un nombre exigiría
 * una segunda llamada para un renglón. Del personal sale su NOMBRE y nada más
 * —ni correo, ni cédula, ni registro ACESS—, y de la persona atendida no sale
 * absolutamente nada.
 */
export const noKnownAllergiesSchema = z.object({
  /** El identificador, que es por donde la bitácora une esto con su autor. */
  assertedById: z.uuid(),
  /** Y su nombre, que es lo que se lee en la banda. */
  assertedByName: z.string(),
  assertedAt: z.iso.datetime(),
  /** EN-324. Asserted by someone who does not prescribe: unconfirmed. */
  verification: allergyVerificationSchema,
});

export const HISTORY_KIND = z.enum(['PERSONAL', 'FAMILY']);

export const historySchema = z.object({
  id: z.uuid(),
  /** The chart it was WRITTEN ON; after a merge it may be an absorbed one. */
  patientId: z.uuid(),
  kind: HISTORY_KIND,
  description: z.string(),
  relative: z.string().nullable(),
  recordedAt: z.iso.datetime(),
  /** EN-086. Who recorded it: a history entry is always somebody's word. */
  recordedBy: AUTHOR,
  refutedAt: z.iso.datetime().nullable(),
  refutedNotes: z.string().nullable(),
  refutedBy: AUTHOR.nullable(),
  /** EN-225. The last change, or `null`: a date means earlier versions. */
  changedAt: z.iso.datetime().nullable(),
});

export type ActiveAllergyResponse = z.infer<typeof activeAllergySchema>;
export type AllergyVerificationResponse = z.infer<
  typeof allergyVerificationSchema
>;
export type NoKnownAllergiesResponse = z.infer<typeof noKnownAllergiesSchema>;
export type HistoryResponse = z.infer<typeof historySchema>;

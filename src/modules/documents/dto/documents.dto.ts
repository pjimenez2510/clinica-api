import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import {
  CLINICAL_DOCUMENT_KINDS,
  DOCUMENT_KINDS,
  TEMPLATE_KINDS,
} from '../domain/document-kind';
import { MAX_HEADER_FIELDS } from '../domain/document-template';

/**
 * The module's contract.
 *
 * Responses are schemas too and not bare interfaces: `clinica-web` generates
 * its types from the OpenAPI document, and a response Swagger cannot see
 * arrives on the other side typed as `never`.
 *
 * Wording follows ADR-005: a complete sentence, capitalised, no trailing
 * period, telling the user what to do.
 *
 * ⚠️ THE UPLOADS HAVE NO DTO, AND THAT IS DELIBERATE. A logo arrives as raw
 * `image/png` or `image/jpeg` bytes through `express.raw`, not as base64 inside
 * JSON: base64 inflates a 512 KB file to 700 KB of string that has to be parsed
 * and held in memory before anything can look at it, and the byte cap has to
 * apply BEFORE that (DOC-052). The middleware's `limit` is that cap, applied at
 * the socket.
 */

/** DOC-090. The three a caller holding `record:read` may ask for. */
const CLINICAL_KIND = z.enum(
  CLINICAL_DOCUMENT_KINDS as unknown as [string, ...string[]],
  { error: 'Elija el tipo de documento clínico que quiere imprimir' },
);

/**
 * DOC-030. A kind that has a template of its own. Not `CREDIT_NOTE_RIDE`: it
 * borrows the invoice RIDE's (SRI-089), so publishing one would write a
 * version nothing reads.
 */
const ANY_KIND = z.enum(TEMPLATE_KINDS as unknown as [string, ...string[]]);

/** DOC-001, DOC-002. Which document, of what. */
const renderRequestSchema = z.object({
  kind: CLINICAL_KIND,
  subjectId: z.uuid('Seleccione el documento que quiere imprimir'),
});

/** Body of POST /documents/drafts; `kind` admits only the clinical kinds. */
export class RenderRequestDto extends createZodDto(renderRequestSchema) {}

/** DOC-136. Typed for this signature, and dropped when the request ends. */
const certificatePassword = z
  .string('Escriba la clave de su firma electrónica')
  .min(1, 'Escriba la clave de su firma electrónica')
  .max(200, 'La clave es demasiado larga');

/**
 * DOC-002, DOC-138. Emitting; with `electronicSignature`, signed with the
 * practitioner's certificate. Without it, emitted as always (D-046).
 */
const emitRequestSchema = renderRequestSchema.extend({
  electronicSignature: z.object({ password: certificatePassword }).optional(),
});

/** Body of POST /documents/renders. */
export class EmitRequestDto extends createZodDto(emitRequestSchema) {}

/** base64 of `bytes` plus padding: refused by the schema before decoding. */
const base64Of = (bytes: number, required: string, tooLarge: string) =>
  z
    .string(required)
    .min(1, required)
    .max(Math.ceil(bytes / 3) * 4 + 4, tooLarge)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'El archivo no llegó completo; vuelva a adjuntarlo'); // prettier-ignore

/**
 * DOC-135. The practitioner's .p12, its password and, if the .p12 lacks it,
 * the chain of the accredited entity (intermediate and root, PEM or DER).
 */
const uploadPractitionerCertificateSchema = z.object({
  pkcs12Base64: base64Of(
    64 * 1024,
    'Adjunte el archivo .p12 de su firma electrónica',
    'El archivo es demasiado grande para ser un certificado .p12',
  ),
  password: certificatePassword,
  chainBase64: z
    .array(
      base64Of(
        16 * 1024,
        'Adjunte el certificado de la cadena',
        'El archivo es demasiado grande para ser un certificado de la cadena',
      ),
    )
    .max(10, 'Adjunte como mucho diez certificados de la cadena')
    .default([]),
});
export class UploadPractitionerCertificateDto extends createZodDto(
  uploadPractitionerCertificateSchema,
) {}

/**
 * DOC-007, DOC-108. Emitting a correction.
 *
 * ⚠️ THE ROW ALWAYS HAS A REASON, and `document_render_supersession_states_why`
 * says so in the database: without it, annulling is a way of making what was
 * emitted disappear. Since D-126 NOBODY HAS TO WRITE IT: without `reason` the
 * server writes the one of its cause («Receta anulada», «Examen anulado»,
 * «Certificado anulado», «Nueva versión del documento»). One that arrives is
 * kept, with the same bounds as before.
 */
const supersedeRequestSchema = renderRequestSchema.extend({
  supersedesId: z.uuid('Indique el documento que se está corrigiendo'),
  reason: z
    .string()
    .trim()
    .min(10, 'Escriba por qué se corrige el documento anterior')
    .max(500, 'El motivo no puede superar 500 caracteres')
    .optional(),
  /** DOC-145. Regenerated signed, as emitting is (DOC-138). */
  electronicSignature: z.object({ password: certificatePassword }).optional(),
});

/** Body of POST /documents/renders/supersede. */
export class SupersedeRequestDto extends createZodDto(supersedeRequestSchema) {}

/** DOC-034 to DOC-036. The closed set of slots. Nothing else is accepted. */
const templateSlotsSchema = z.object({
  kind: ANY_KIND,
  accentColour: z
    .string()
    .regex(
      /^#[0-9a-f]{6}$/,
      'El color de acento se escribe como #rrggbb en minúsculas, por ejemplo #1f6f8b',
    ),
  footerText: z
    .string()
    .trim()
    .max(500, 'El pie de página no puede superar 500 caracteres')
    .nullable()
    .default(null),
  headerFields: z
    .array(
      z.object({
        label: z
          .string()
          .trim()
          .min(1, 'Escriba la etiqueta del campo')
          .max(40, 'La etiqueta no puede superar 40 caracteres'),
        value: z
          .string()
          .trim()
          .min(1, 'Escriba el valor del campo')
          .max(120, 'El valor no puede superar 120 caracteres'),
      }),
    )
    .max(
      MAX_HEADER_FIELDS,
      `La cabecera admite como mucho ${MAX_HEADER_FIELDS} campos`,
    )
    .default([]),
  // DOC-034. Art. 5 requires NONE of these three, so printing them is a choice.
  showEstablishmentRuc: z.boolean().default(false),
  showEstablishmentAddress: z.boolean().default(false),
  showEstablishmentPhone: z.boolean().default(false),
});

/** Body of POST /documents/templates (`config:manage`). */
export class PublishTemplateDto extends createZodDto(templateSlotsSchema) {}

/** DOC-039. Body of POST /documents/templates/all-kinds: the slots, no kind. */
export class PublishAllKindsDto extends createZodDto(
  templateSlotsSchema.omit({ kind: true }),
) {}

/**
 * DOC-038. Body of POST /documents/templates/preview: a kind and the slots as
 * the form has them now. NO SITE: the route is `global`, and D-023 (AU-011)
 * keeps a site out of the body of every global route — the preview borrows the
 * identity of the first active site.
 */
export class PreviewTemplateDto extends createZodDto(templateSlotsSchema) {}

// ── responses ──────────────────────────────────────────────────────────────

const renderSummarySchema = z.object({
  id: z.uuid(),
  // Every kind an artefact can be, the credit note's RIDE included (SRI-089).
  kind: z.enum(DOCUMENT_KINDS as unknown as [string, ...string[]]),
  subjectId: z.uuid(),
  siteId: z.uuid(),
  byteSize: z.number().int(),
  /** SC-061. The proof the archived file has not moved. */
  sha256: z.string(),
  mimeType: z.string(),
  pdfProfile: z.string(),
  templateVersion: z.number().int(),
  /**
   * An ISO-8601 INSTANT as a string, not a `Date`.
   *
   * `z.date()` cannot be represented in JSON Schema, so the OpenAPI document
   * would fail to build — and `clinica-web` generates its types from that
   * document. Serialising in the presenter is also what keeps the two sides
   * from disagreeing about whether this is an instant or a calendar date.
   */
  issuedAt: z.iso.datetime(),
  issuedById: z.uuid(),
  supersedesId: z.uuid().nullable(),
  supersedeReason: z.string().nullable(),
  /** DOC-138, DOC-144. Only when the PDF carries a valid PAdES signature. */
  signature: z
    .object({
      level: z.enum(['PAdES-B-T', 'PAdES-B-LT']),
      timestamp: z.iso.datetime(),
      holderName: z.string(),
    })
    .nullable(),
});

/** DOC-137. What is said of a practitioner's certificate: never the file. */
const practitionerCertificateSchema = z.object({
  id: z.uuid(),
  holderName: z.string(),
  subject: z.string(),
  issuer: z.string(),
  serialNumber: z.string(),
  notBefore: z.iso.datetime(),
  notAfter: z.iso.datetime(),
  /** Whether its chain reaches a root: then the signature is PAdES-B-LT. */
  chainComplete: z.boolean(),
  createdAt: z.iso.datetime(),
});
export class PractitionerCertificateDto extends createZodDto(
  practitionerCertificateSchema,
) {}
export type PractitionerCertificateResponse = z.infer<
  typeof practitionerCertificateSchema
>;

/** Response of every route that emits or reads an archived render, clinical documents and RIDEs alike. */
export class DocumentRenderDto extends createZodDto(renderSummarySchema) {}
/** What the presenter returns for it, inferred from the schema. */
export type DocumentRenderResponse = z.infer<typeof renderSummarySchema>;

const templateSchema = z.object({
  id: z.uuid(),
  kind: ANY_KIND,
  version: z.number().int(),
  accentColour: z.string(),
  footerText: z.string().nullable(),
  headerFields: z.array(z.object({ label: z.string(), value: z.string() })),
  showEstablishmentRuc: z.boolean(),
  showEstablishmentAddress: z.boolean(),
  showEstablishmentPhone: z.boolean(),
  publishedAt: z.iso.datetime(),
});

/** Response of listing and publishing templates. */
export class DocumentTemplateDto extends createZodDto(templateSchema) {}
/** What the templates controller returns, inferred from the schema. */
export type DocumentTemplateResponse = z.infer<typeof templateSchema>;

const imageSchema = z.object({
  id: z.uuid(),
  mimeType: z.string(),
  byteSize: z.number().int(),
  /**
   * SC-063. The hash of what is STORED, which is never the hash of what was
   * uploaded: the image is always re-encoded from its pixels.
   */
  sha256: z.string(),
  width: z.number().int(),
  height: z.number().int(),
});

/** Response of uploading a logo, a seal or a signature. */
export class DocumentImageDto extends createZodDto(imageSchema) {}
/** What the identity controller returns, inferred from the schema. */
export type DocumentImageResponse = z.infer<typeof imageSchema>;

/** DOC-094, DOC-095. The public answer: nothing about the patient. */
const verificationSchema = z.object({
  kind: z.enum([
    'PRESCRIPTION',
    'MEDICAL_CERTIFICATE',
    'SERVICE_ORDER',
    'ENCOUNTER_SUMMARY',
  ]),
  /** A clinical date in `America/Guayaquil`, `YYYY-MM-DD`. */
  issuedOn: z.iso.date(),
  establishmentName: z.string(),
  siteName: z.string(),
  practitionerName: z.string(),
  status: z.enum(['VALID', 'ANNULLED', 'EXPIRED']),
  annulledOn: z.iso.date().nullable(),
});

/** Response of GET /documents/verify/:code. */
export class DocumentVerificationDto extends createZodDto(verificationSchema) {}

/** DOC-144. Whether «Firmar y emitir» is offered to the caller. */
const signabilitySchema = z.object({ signable: z.boolean() });

export class SignabilityDto extends createZodDto(signabilitySchema) {}

export type SignabilityResponse = z.infer<typeof signabilitySchema>;

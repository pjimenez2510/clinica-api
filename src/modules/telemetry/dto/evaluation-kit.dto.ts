import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

import { evaluationSchema } from './telemetry.dto';

/**
 * REQ-190. The contract of the kit of the evaluation with doctors.
 *
 * ⚠️ The report carries the doctor's pseudonym, never their user, name, the
 * patient or the attention (TM-045, TM-046). The blind review carries the
 * signed record without who signed it (TM-042, TM-043).
 */

const likert = z.number().int().min(1, 'Elija de 1 a 5').max(5, 'Elija de 1 a 5'); // prettier-ignore
const tlxScale = z
  .number()
  .int()
  .min(0, 'De 0 a 100')
  .max(100, 'De 0 a 100')
  .refine((v) => v % 5 === 0, 'En pasos de 5');

/** TM-037. The words typed: used to count, never kept. */
export const typingTestSchema = z.object({
  typed: z.string().max(20_000, 'La prueba admite hasta 20 000 caracteres'),
});
export class TypingTestDto extends createZodDto(typingTestSchema) {}

export const typingTestResultSchema = z.object({
  wordsPerMinute: z.number().nonnegative(),
});
export class TypingTestResultDto extends createZodDto(typingTestResultSchema) {}

/** TM-040. */
export const questionnaireSchema = z.object({
  sus: z.array(likert).length(10, 'Responda las diez preguntas del SUS'),
  tlx: z.array(tlxScale).length(6, 'Marque las seis escalas del NASA-TLX'),
  perceivedMinutesSaved: z
    .number()
    .int('En minutos enteros')
    .min(-60, 'Entre −60 y 120 minutos')
    .max(120, 'Entre −60 y 120 minutos')
    .nullable(),
});
export class QuestionnaireDto extends createZodDto(questionnaireSchema) {}

export const questionnaireResultSchema = z.object({
  sus: z.number(),
  tlx: z.number(),
});
export class QuestionnaireResultDto extends createZodDto(questionnaireResultSchema) {} // prettier-ignore

/** TM-037, TM-040. What the doctor's screen needs. */
export const kitStatusSchema = z.object({
  evaluation: evaluationSchema.nullable(),
  typingTest: z.object({
    text: z.string(),
    minutes: z.number().int().positive(),
    wordsPerMinute: z.number().nullable(),
  }),
  questionnaireAnswered: z.boolean(),
});
export class KitStatusDto extends createZodDto(kitStatusSchema) {}
export type KitStatusResponse = z.infer<typeof kitStatusSchema>;

const verdict = z.enum(['PRESENT', 'ABSENT', 'INCORRECT']);

/** TM-042. */
export const reviewableCasesSchema = z.object({
  cases: z.array(
    z.object({
      caseId: z.uuid(),
      scriptCode: z.string(),
      scriptTitle: z.string(),
      reviewed: z.boolean(),
    }),
  ),
});
export class ReviewableCasesDto extends createZodDto(reviewableCasesSchema) {}

/** TM-043. No author, no pseudonym, no mark of the assistant. */
export const caseForReviewSchema = z.object({
  caseId: z.uuid(),
  scriptCode: z.string(),
  scriptTitle: z.string(),
  facts: z.array(z.object({ section: z.string(), fact: z.string() })),
  note: z.array(z.object({ key: z.string(), text: z.string() })),
  diagnoses: z.array(z.object({ code: z.string(), display: z.string() })),
  prescription: z.array(z.string()),
  exams: z.array(z.string()),
  certificateRestDays: z.number().int().nullable(),
  scenario: z.object({
    opening: z.string(),
    ifAsked: z.array(z.object({ question: z.string(), answer: z.string() })),
    asks: z.array(z.string()),
    nurse: z.string(),
    findings: z.array(z.string()),
  }),
  reviewed: z.boolean(),
});
export class CaseForReviewDto extends createZodDto(caseForReviewSchema) {}
export type CaseForReviewResponse = z.infer<typeof caseForReviewSchema>;

/** TM-044. */
export const reviewSchema = z.object({
  facts: z.array(verdict).min(1).max(40),
  thorough: likert,
  accurate: likert,
  freeOfInvention: likert,
});
export class ReviewDto extends createZodDto(reviewSchema) {}

const interval = z.object({
  n: z.number().int(),
  median: z.number().nullable(),
  low: z.number().nullable(),
  high: z.number().nullable(),
});
const outcome = z.enum(['ACCEPTED', 'EDITED', 'DISCARDED', 'UNTOUCHED']);
const maybe = z.number().nullable();

/** TM-045. */
export const kitReportSchema = z.object({
  evaluation: evaluationSchema,
  cases: z.array(
    z.object({
      professional: z.string(),
      position: z.number().int(),
      scriptCode: z.string(),
      practice: z.boolean(),
      signed: z.boolean(),
      measuredMs: maybe,
      words: z.number().int(),
      estimatedMs: maybe,
      savedMs: maybe,
      suggestions: z.record(outcome, z.number().int()),
      suggestionsByKind: z.array(z.object({ kind: z.string(), outcome, count: z.number().int() })), // prettier-ignore
      errors: z.object({
        missingProblems: z.number().int(),
        extraProblems: z.number().int(),
        missingMedicines: z.number().int(),
        extraMedicines: z.number().int(),
        forbiddenMedicines: z.number().int(),
        missingExams: z.number().int(),
        extraExams: z.number().int(),
        certificateMismatch: z.boolean(),
        total: z.number().int(),
      }),
      reviews: z.number().int(),
      factsPresent: maybe,
      factsAbsent: maybe,
      factsIncorrect: maybe,
      thorough: maybe,
      accurate: maybe,
      freeOfInvention: maybe,
    }),
  ),
  people: z.array(
    z.object({
      professional: z.string(),
      wordsPerMinute: maybe,
      sus: maybe,
      tlx: maybe,
      perceivedMinutesSaved: maybe,
    }),
  ),
  summary: z.object({
    measuredMs: interval,
    estimatedMs: interval,
    savedMs: interval,
    sus: interval,
    tlx: interval,
  }),
});
export class KitReportDto extends createZodDto(kitReportSchema) {}
export type KitReportResponse = z.infer<typeof kitReportSchema>;

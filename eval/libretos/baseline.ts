import { z } from 'zod';

import { instruction } from '../../src/modules/assistant/application/llm-client.port.ts';
import { caseText } from '../case-text.ts';

import type { Libreto } from './cases.ts';

/**
 * AS-333. The version stored beside every attempt of the baseline. It is not
 * the product's: it is what a clinic would get pasting the transcript into a
 * frontier model, with nothing that checks the answer.
 */
/**
 * libretos-base-2: no nullable field. Anthropic refuses (400) a schema with
 * more than 16 parameters of union type, and base-1 had 22 (run of
 * 16-10-2026): what was not said is "" or 0.
 */
export const BASELINE_PROMPT_VERSION = 'libretos-base-2';
export const BASELINE_PURPOSE = 'eval-libretos-base';

/**
 * AS-333. One prompt, no catalogue, no barrier. The closed lists of the
 * receta go in the prompt only so its fields can be compared with the
 * product's codes: they are the vocabulary of the prescription, not a
 * catalogue of medicines.
 */
export const BASELINE_INSTRUCTIONS = instruction`Eres un médico de atención primaria en Ecuador. Recibes la transcripción automática de una preparación de enfermería y de una consulta externa, una frase por línea, sin decir quién habla. El reconocedor de voz puede equivocarse.

De esa transcripción escribe:
- "note": la nota de la consulta (formato SOAP) en las secciones motivo, enfermedad_actual, antecedentes, examen_fisico y plan. Solo lo que se dijo.
- "vitals": los signos vitales y medidas que tomó enfermería (weightKg, heightCm, headCircumferenceCm, abdominalCircumferenceCm, systolicBp, diastolicBp, heartRate, respiratoryRate, temperatureC, oxygenSaturation, hemoglobinGDl, hemoglobinCorrectedGDl), uno por entrada ({"field": "heartRate", "value": 78}); el que no se tomó o no es creíble no se escribe.
- "diagnoses": los diagnósticos con su código CIE-10 de la OMS (letra, dos cifras, punto y cuarta cifra, o X si la categoría no tiene subdivisiones: J02.9, I10.X).
- "prescription": la receta, una línea por medicamento recetado. form es uno de: TABLET, COATED_TABLET, EXTENDED_RELEASE_TABLET, SUBLINGUAL_TABLET, DISPERSIBLE_TABLET, GASTRORESISTANT_CAPSULE, CHEWABLE_TABLET, CAPSULE, ORAL_SUSPENSION, POWDER_FOR_ORAL_SUSPENSION, SYRUP, ORAL_SOLUTION, ORAL_DROPS, GRANULES, INJECTABLE_SOLUTION, POWDER_FOR_INJECTION, LIPID_POWDER_FOR_INJECTION, NANOPARTICLE_INJECTION, EXTENDED_RELEASE_INJECTION, SUBDERMAL_IMPLANT, CREAM, OINTMENT, GEL, LOTION, EYE_DROPS, EYE_OINTMENT, EAR_DROPS, NASAL_SPRAY, INHALER, NEBULISER_SOLUTION, SUPPOSITORY, VAGINAL_OVULE, VAGINAL_CREAM, TRANSDERMAL_PATCH. doseUnit es uno de: TABLET, CAPSULE, MILLILITRE, DROP, MILLIGRAM, GRAM, MICROGRAM, INTERNATIONAL_UNIT, APPLICATION, PUFF, SPRAY, SUPPOSITORY, OVULE, PATCH, SACHET, AMPOULE. route es uno de: ORAL, SUBLINGUAL, INTRAVENOUS, INTRAMUSCULAR, SUBCUTANEOUS, TOPICAL, OPHTHALMIC, OTIC, NASAL, RECTAL, VAGINAL, INHALATION. frequency es uno de: EVERY_4_HOURS, EVERY_6_HOURS, EVERY_8_HOURS, EVERY_12_HOURS, ONCE_DAILY, AT_BEDTIME, ONCE_WEEKLY, SINGLE_DOSE, o "" si no está en la lista. concentration como en el envase (500 mg, 250 mg/5 mL, 1%). Lo que no se dijo va como "" en los textos y 0 en los números.
- "exams": los exámenes de laboratorio e imagen pedidos, por su nombre.
- "certificate": si se dio certificado de reposo, {"given": true, "restDays": n}; si no, {"given": false, "restDays": 0}.
- "allergies", "noKnownAllergies" y "history": las alergias y los antecedentes personales o familiares dichos (relative: Madre, Padre, Hermano, Hermana, Hijo, Hija, Abuelo, Abuela, Tío o Tía).

Responde solo con JSON.`;

export const baselineAnswer = z.object({
  note: z.object({
    motivo: z.string(),
    enfermedad_actual: z.string(),
    antecedentes: z.string(),
    examen_fisico: z.string(),
    plan: z.string(),
  }),
  vitals: z.array(z.object({ field: z.string(), value: z.number() })),
  diagnoses: z.array(
    z.object({ problem: z.string(), cie10: z.string().max(16) }),
  ),
  prescription: z.array(
    z.object({
      medicine: z.string(),
      form: z.string(),
      concentration: z.string(),
      doseAmount: z.number(),
      doseUnit: z.string(),
      route: z.string(),
      frequency: z.string(),
      durationDays: z.number(),
    }),
  ),
  exams: z.array(z.string()),
  certificate: z.object({ given: z.boolean(), restDays: z.number() }),
  noKnownAllergies: z.boolean(),
  allergies: z.array(z.object({ substance: z.string() })),
  history: z.array(
    z.object({
      kind: z.enum(['PERSONAL', 'FAMILY']),
      description: z.string(),
      relative: z.string(),
    }),
  ),
});

export type BaselineAnswer = z.infer<typeof baselineAnswer>;

/** AS-333. The transcript as the product hears it: lines, nobody named (C1). */
export function baselineRequest(libreto: Libreto) {
  const lines = (part: Libreto['preparation']) => part.map((line) => line.text).join('\n'); // prettier-ignore
  return {
    tier: 'quality' as const,
    purpose: BASELINE_PURPOSE,
    promptVersion: BASELINE_PROMPT_VERSION,
    system: BASELINE_INSTRUCTIONS,
    prompt: caseText(
      `Preparación de enfermería:\n${lines(libreto.preparation)}\n\nConsulta:\n${lines(libreto.consultation)}`,
    ),
    answer: baselineAnswer,
    maxTokens: 4_000,
  };
}

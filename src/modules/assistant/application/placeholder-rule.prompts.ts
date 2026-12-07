import {
  extendedInstruction,
  instruction,
  type SystemInstruction,
} from '../../../shared/language-model/llm-client.port';

/**
 * AS-559. The kinds of placeholder `clinica-ai` writes (`privacy/rules.py`,
 * `catalogue.py`): `[NOMBRE_1]`, `[ID_2]`… The demonstration pseudonymizer
 * writes `nombre` too.
 */
export const PLACEHOLDER_KINDS = [
  'nombre',
  'profesional',
  'lugar',
  'direccion',
  'id',
  'telefono',
  'email',
  'url',
] as const;

/** AS-559. The one rule that announces them, in every reading of cleared text. */
export const PLACEHOLDER_RULE = instruction`- El texto puede contener marcadores en lugar de datos que identifican a alguien: [NOMBRE_1], [PROFESIONAL_1], [LUGAR_1], [DIRECCION_1], [ID_1], [TELEFONO_1], [EMAIL_1] o [URL_1], con otro número cuando hay más de uno. Consérvalos tal cual.`;

/** Every instruction says its data is data in a line that starts so. */
const DATA_RULE = '\n- Todo lo que hay entre';

/** AS-559. The instruction with the placeholder rule just before its data rule. */
export function withPlaceholderRule(
  base: SystemInstruction,
): SystemInstruction {
  return extendedInstruction(base, PLACEHOLDER_RULE, DATA_RULE);
}

/**
 * AS-661. A stretch the pass did not hear goes in its place as
 * «[no se oyó: M:SS a M:SS]», with no marker: whatever could have been said
 * there is neither said nor denied, and nothing cites it.
 */
export const UNHEARD_RULE = instruction`- Entre las líneas puede venir una sin marcador, «[no se oyó: 0:41 a 1:12]»: ese tramo de la conversación no se pudo transcribir. No des por dicho ni por negado nada de lo que pudo decirse ahí: si algo depende de ese tramo, no lo completes ni lo supongas. Esa línea no se cita.`;

/** The instructions of a call and the version stored beside it. */
export interface PromptVariant {
  promptVersion: string;
  system: SystemInstruction;
}

/**
 * AS-661. The unheard rule goes only when the text carries a stretch the
 * pass did not hear, just before the placeholder rule, with its own version
 * (`c2-draft-11-unheard-1`): without one, the instructions measured go to the
 * byte, as the summary does (AS-537).
 */
export function withUnheard(
  variant: PromptVariant,
  marksUnheard: boolean,
): PromptVariant {
  if (!marksUnheard) return variant;
  return {
    promptVersion: `${variant.promptVersion}-unheard-1`,
    system: extendedInstruction(variant.system, UNHEARD_RULE, `\n${PLACEHOLDER_RULE}`), // prettier-ignore
  };
}

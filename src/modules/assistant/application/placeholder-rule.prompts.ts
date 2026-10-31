import {
  extendedInstruction,
  instruction,
  type SystemInstruction,
} from './llm-client.port';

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

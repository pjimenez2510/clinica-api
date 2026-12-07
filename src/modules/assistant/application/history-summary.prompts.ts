import { DRAFT_INSTRUCTIONS, DRAFT_PROMPT_VERSION } from './note-draft.prompts';
import {
  QUESTIONS_INSTRUCTIONS,
  QUESTIONS_PROMPT_VERSION,
} from './note-questions.prompts';
import {
  extendedInstruction,
  instruction,
  type SystemInstruction,
} from '../../../shared/language-model/llm-client.port';
import {
  PROBLEMS_INSTRUCTIONS,
  PROBLEMS_PROMPT_VERSION,
} from './problem-coding.prompts';

/**
 * AS-543, AS-545 (D-313 §5). The instructions of the draft (C2), of
 * «Podría preguntar» (C3) and of the reading of problems (D1) when the chart
 * carries the history summary: the ones before, with the rules of the
 * summary before the shape of the answer. Off, or with a summary that read
 * nothing, the ones before go to the byte (AS-537).
 *
 * The rules are written once per task and joined to the literal they extend
 * by the port (AS-001): both are literals, so what goes is still written here.
 */

/** Where the rules end and the shape of the answer begins, in all three. */
const ANSWER = '\n\nResponde solo con JSON';

const extended = (base: SystemInstruction, rules: SystemInstruction) =>
  extendedInstruction(base, rules, ANSWER);

/** What the three blocks are, said the same way in all three. */
const SUMMARY = instruction`- Dentro de la ficha pueden venir también «Medicamentos activos según las recetas», «Consultas anteriores firmadas» (su motivo, sus diagnósticos y su plan) y «Resultados alterados», cada dato con su antigüedad («hace N días»). Es lo registrado en atenciones anteriores y puede estar desactualizado: el paciente pudo dejar un medicamento, el plan pudo cambiar y un resultado pudo normalizarse.`;

const DRAFT_RULES = instruction`- No escribas en la nota nada que solo esté en esos datos de atenciones anteriores. Un medicamento de la ficha no se escribe como que el paciente lo toma, el plan de una consulta anterior no se escribe como el plan de hoy y un resultado anterior no se escribe como de hoy, salvo que la conversación lo diga; y entonces se escribe lo que dice la conversación, con su línea.`;

const QUESTIONS_RULES = instruction`- No des por cierto hoy nada de esos datos de atenciones anteriores. Si importa para esta consulta y la conversación no lo aclaró, puedes proponer confirmarlo («¿Sigue tomando el losartán?»), con la línea de la conversación que lo motiva.`;

const PROBLEMS_RULES = instruction`- Un diagnóstico de una consulta anterior, un medicamento o un resultado alterado de la ficha no es un problema de esta nota: escribe un problema solo si la nota lo plantea, con su frase copiada de la nota.`;

/** c2-draft-9 with the rules of the summary (AS-543). */
export const DRAFT_HISTORY_PROMPT_VERSION = `${DRAFT_PROMPT_VERSION}-history-1`;
export const DRAFT_HISTORY_INSTRUCTIONS = extended(
  extended(DRAFT_INSTRUCTIONS, SUMMARY),
  DRAFT_RULES,
);

/** c3-questions-5 with the rules of the summary (AS-543, AS-545). */
export const QUESTIONS_HISTORY_PROMPT_VERSION = `${QUESTIONS_PROMPT_VERSION}-history-1`; // prettier-ignore
export const QUESTIONS_HISTORY_INSTRUCTIONS = extended(
  extended(QUESTIONS_INSTRUCTIONS, SUMMARY),
  QUESTIONS_RULES,
);

/** d1-problems-7 with the rules of the summary (AS-545). */
export const PROBLEMS_HISTORY_PROMPT_VERSION = `${PROBLEMS_PROMPT_VERSION}-history-1`; // prettier-ignore
export const PROBLEMS_HISTORY_INSTRUCTIONS = extended(
  extended(PROBLEMS_INSTRUCTIONS, SUMMARY),
  PROBLEMS_RULES,
);

/** AS-537, AS-543. The pair that goes: the new one only with the summary. */
export function instructionsFor(
  task: 'draft' | 'questions' | 'problems',
  withSummary: boolean,
): { promptVersion: string; system: SystemInstruction } {
  const pairs = {
    draft: [
      { promptVersion: DRAFT_PROMPT_VERSION, system: DRAFT_INSTRUCTIONS },
      { promptVersion: DRAFT_HISTORY_PROMPT_VERSION, system: DRAFT_HISTORY_INSTRUCTIONS }, // prettier-ignore
    ],
    questions: [
      { promptVersion: QUESTIONS_PROMPT_VERSION, system: QUESTIONS_INSTRUCTIONS }, // prettier-ignore
      { promptVersion: QUESTIONS_HISTORY_PROMPT_VERSION, system: QUESTIONS_HISTORY_INSTRUCTIONS }, // prettier-ignore
    ],
    problems: [
      { promptVersion: PROBLEMS_PROMPT_VERSION, system: PROBLEMS_INSTRUCTIONS }, // prettier-ignore
      { promptVersion: PROBLEMS_HISTORY_PROMPT_VERSION, system: PROBLEMS_HISTORY_INSTRUCTIONS }, // prettier-ignore
    ],
  } as const;
  return pairs[task][withSummary ? 1 : 0];
}

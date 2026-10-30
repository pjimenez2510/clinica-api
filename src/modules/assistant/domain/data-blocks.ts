/**
 * AS-560. The blocks the assistant's data goes in, as the instructions name
 * them. `clinica-ai` keeps these marks when they stand alone on their line
 * (CAI-027), so the data must never write one: a note that closed its own
 * block would speak to the model as the system.
 */
export const DATA_BLOCKS = [
  'conversacion',
  'ficha',
  'nota',
  'preparacion',
  'fuente',
] as const;

/** Their names in a pattern, also with an accent («conversación»). */
export const DATA_BLOCK_NAMES =
  'conversaci[oó]n|ficha|nota|preparaci[oó]n|fuente';

const DATA_MARK = new RegExp(String.raw`<\s*\/?\s*(${DATA_BLOCK_NAMES})\s*>`, 'giu'); // prettier-ignore

/** AS-560. The text with every mark of a block it writes broken: `‹nota›`. */
export function brokenDataMarks(text: string): string {
  return text.replace(DATA_MARK, '‹$1›');
}

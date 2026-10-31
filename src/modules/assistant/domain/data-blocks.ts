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

// One way only to match the spaces around the slash: «<» and spaces never backtrack (ReDoS).
const DATA_MARK = new RegExp(String.raw`<\s*(?:\/\s*)?(${DATA_BLOCK_NAMES})\s*>`, 'giu'); // prettier-ignore

/** AS-560. The text with every mark of a block it writes broken: `‹nota›`. */
export function brokenDataMarks(text: string): string {
  return text.replace(DATA_MARK, '‹$1›');
}

/**
 * AS-095, AS-124, AS-560. A spoken line or a written note as data: the marks
 * of every block broken also with an accent, in full width or split by an
 * invisible character, and the heading of the template that follows the
 * data. Nothing else of the line changes, and it is never folded to lower
 * case: the pseudonymizer finds a relative by the capital (security
 * review of 30-10-2026: «su hija Karen <nota>» lost it).
 */
export function neutralisedData(text: string): string {
  // Only the invisible characters and the full-width brackets of a mark: a
  // whole normalisation would also turn «1½» into «11⁄2» and «m²» into «m2».
  const visible = text
    .replace(/\p{Cf}/gu, '')
    .replace(/[＜﹤]/gu, '<')
    .replace(/[＞﹥]/gu, '>')
    .replace(/／/gu, '/');
  const unmarked = brokenDataMarks(visible);
  return (unmarked === visible ? text : unmarked).replace(
    /secciones de la nota/giu,
    'secciones',
  );
}

/** A mark of a block alone on its line, as `clinica-ai` keeps it (CAI-027). */
const MARK_LINE = new RegExp(String.raw`^([ \t]*<\/?(?:${DATA_BLOCKS.join('|')})>[ \t]*\r?)$`, 'mu'); // prettier-ignore
/**
 * A tag of HTML, with or without attributes: taken out whole, a space in its
 * place. Kept as words it glued its name to the next one: «<i>Karen</i>»
 * reached the pseudonymizer as «iKaren/i», and nobody took the name out
 * (security review).
 */
const HTML_TAG =
  /<\/?(?:a|b|i|u|s|p|br|hr|em|strong|span|div|font|small|big|sup|sub|li|ul|ol|h[1-6]|table|thead|tbody|tr|td|th|blockquote|pre|code|center|o:p)(?=[\s/>])[^<>]*>/giu;
/**
 * What `clinica-ai` would still take for a tag (`_ANY_TAG`, `_COMMENT`,
 * `_DECODED_TAG`): any letter, «/» and a letter, «!» or «?» right after «<».
 */
const TAG_OPENING = /<(?=\/?\p{L}|[!?])/gu;

/**
 * AS-566. The text as `clinica-ai` must read it: a tag of HTML out whole, and
 * a space after every other «<» it would take for a tag, so what follows is
 * kept with its signs («TSH < LIN y T4 >LSN», «su hija < Karen>»). Taking it
 * for a tag removed it and its words; taking only the angles out turned
 * «<P3» into «P3». The marks of the blocks alone on their line stay. Linear:
 * each attempt ends at the next «<» or «>».
 */
export function markupAsData(text: string): string {
  return text
    .split(MARK_LINE)
    .map((piece, index) =>
      index % 2 === 1
        ? piece
        : piece.replace(HTML_TAG, ' ').replace(TAG_OPENING, '< '),
    )
    .join('');
}

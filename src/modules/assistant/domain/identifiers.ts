/**
 * AS-025, AS-030, AS-565. What no cleared text may still hold, whatever the
 * pseudonymizer answered: the one check of the adapter and of every function
 * before anything reaches a model. It does not lean on `clinica-ai` having
 * taken them out; it only shares its patterns (`privacy/rules.py`), so a
 * text the service cleared is never refused for a figure it left on purpose.
 *
 * Every pattern is bounded or anchored at its start: one with a dot between
 * every letter was tried from every position, 33 seconds for 200 000
 * characters.
 */
const IDENTIFIER = new RegExp(
  [
    // An e-mail, anchored where its local part starts (fifth review).
    String.raw`(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
    // A cédula or a mobile (ten digits), a RUC (thirteen), a chart number.
    String.raw`(?<!\d)(?:\d{13}|\d{10})(?!\d)`,
    // CAI-028. A cédula in groups, from its province: «17 1234 5678»,
    // «17-1234567-8», «171234567-8», with the RUC's 001 after it.
    String.raw`(?<![\w/.,+-])(?:(?:1\d|2[0-4]|30)[ -]\d{4}[ -]?\d{3}[ -]?\d(?:[ -]?001)?|\d{10}[ -]001|\d{9}-\d)(?![\w/]|[.,]\d)`,
  ].join('|'),
  'u',
);

/**
 * A telephone with its prefix, as people write it: «(02) 234-5678»,
 * «099 123 4567», «+593 99 123 4567». The same shape as `_PHONE` in
 * `clinica-ai`, which also hands a date like «05-10-2026» back.
 */
const TELEPHONE =
  /(?<![\w/.,+])(?:\+593[ .-]?\(?0?\d{1,2}\)?|\(?0\d{1,3}\)?)(?:[ .-]?\d{2,4}){2,3}(?![\w/]|[.,]\d)/gu;
const DATE_SHAPED = /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/u;
const TELEPHONE_DIGITS = { least: 7, most: 12 };

export function carriesAnIdentifier(text: string): boolean {
  return IDENTIFIER.test(text) || carriesATelephone(text);
}

function carriesATelephone(text: string): boolean {
  for (const match of text.matchAll(TELEPHONE)) {
    const number = match[0];
    const digits = number.replace(/\D/gu, '').length;
    if (
      digits >= TELEPHONE_DIGITS.least &&
      digits <= TELEPHONE_DIGITS.most &&
      !DATE_SHAPED.test(number)
    ) {
      return true;
    }
  }
  return false;
}

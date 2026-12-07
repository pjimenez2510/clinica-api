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
/** A date and what follows it is neither: «05-10-2026 10:30» (review). */
const NOT_A_DATE = String.raw`(?!\d{1,2}[ ./–-]\d{1,2}[ ./–-]\d{2,4}(?!\d))`;
const IDENTIFIER = new RegExp(
  [
    // An e-mail, anchored where its local part starts (fifth review).
    String.raw`(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+`,
    // A cédula or a mobile (ten digits), a RUC (thirteen), a chart number.
    String.raw`(?<!\d)(?:\d{13}|\d{10})(?!\d)`,
    // A cédula with its check digit apart, or a RUC's 001: «171234567-8».
    String.raw`(?<![\w/.,+–-])(?:\d{10}[ -]001|\d{9}-\d)(?![\w/]|[.,]\d)`,
  ].join('|'),
  'u',
);

/**
 * CAI-028. A cédula in groups, from its province, one kind of separator:
 * «17 1234 5678», «171 234 5678», «17.1234567.8», with the RUC's 001 after
 * it. Only ten digits, or thirteen ending in 001.
 */
const GROUPED_ID = new RegExp(
  String.raw`(?<![\w/.,+–-])${NOT_A_DATE}(?:1\d|2[0-4]|30)\d{0,2}(?<sep>[ .–-])\d{1,8}(?:\k<sep>\d{1,8}){0,3}(?![\w/]|[.,]\d)`,
  'gu',
);

/**
 * A telephone with its prefix, as people write it: «(02) 234-5678»,
 * «099 123 4567», «+593 99 123 4567», «593 99 123 4567». The same shape as
 * `_PHONE` in `clinica-ai`, which counts the digits without the country's
 * prefix and hands a date like «05-10-2026» back.
 */
const TELEPHONE = new RegExp(
  String.raw`(?<![\w/.,+-])${NOT_A_DATE}(?:(?:\+|00)?593[ .-]?\(?0?\d{1,2}\)?|\(?0\d{1,3}\)?)(?:[ .-]?\d{2,4}){2,3}(?![\w/]|[.,]\d)`,
  'gu',
);
const COUNTRY_PREFIX = /^(?:\+|00)?593/u;
const DATE_SHAPED = /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/u;
const TELEPHONE_DIGITS = { least: 7, most: 12 };

export function carriesAnIdentifier(text: string): boolean {
  const plain = asciiDigits(text);
  return (
    IDENTIFIER.test(plain) ||
    some(plain, GROUPED_ID, groupedId) ||
    some(plain, TELEPHONE, telephone)
  );
}

/**
 * Digits of every script and every space as `clinica-ai` reads them: it
 * takes them out, and the check must not lean on it (security review).
 * NFKC turns full-width and mathematical digits into ASCII; any other digit
 * counts as a 0, which is enough to see a run of them.
 */
function asciiDigits(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{Zs}/gu, ' ')
    .replace(/(?![0-9])\p{Nd}/gu, '0');
}

function some(
  text: string,
  pattern: RegExp,
  is: (found: string) => boolean,
): boolean {
  for (const match of text.matchAll(pattern)) {
    if (is(match[0])) return true;
  }
  return false;
}

function groupedId(found: string): boolean {
  const digits = found.replace(/\D/gu, '');
  return (
    digits.length === 10 || (digits.length === 13 && digits.endsWith('001'))
  );
}

function telephone(found: string): boolean {
  const digits = found.replace(COUNTRY_PREFIX, '').replace(/\D/gu, '').length;
  return (
    digits >= TELEPHONE_DIGITS.least &&
    digits <= TELEPHONE_DIGITS.most &&
    !DATE_SHAPED.test(found)
  );
}

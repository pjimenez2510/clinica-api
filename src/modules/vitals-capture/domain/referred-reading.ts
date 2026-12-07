import { spokenNumberRuns } from './vitals-dictation';
import { foldText } from '../../../shared/domain/folded-text';

/** The sentences of a transcript, as `sentencesOf` cuts them. */
export const SENTENCE_END = /(?<=[.?!…])\s+|\s+(?=[¿¡])/u;

const ONE = '(?:\\d+|un|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte|veinticinco|treinta|cuarenta|cincuenta|sesenta|noventa|media|medio|varios|varias|algunos|algunas)'; // prettier-ignore
// «cuarenta y cinco», «dos o tres».
const SMALL = `${ONE}(?: (?:y|o) ${ONE})?`;
const UNIT = '(?:minutos?|horas?|dias?|semanas?|meses|mes|anos?)';

/**
 * AS-514 (D-298 §1). What places a reading at another moment or another
 * place, matched as whole words on the folded text. It holds from where it
 * is said to the end of the sentence, or until something says now («Ayer
 * tuvo fiebre, ahora temperatura…»). A closed list: a reading lost to it is
 * typed by hand, a value of before proposed is a value mixed (D-286 §5).
 */
const ELSEWHERE: readonly RegExp[] = [
  /\b(?<!ama de )(?:casa)\b/,
  /\b(?:domicilio|farmacia|centro de salud|centro medico|subcentro|dispensario|hospital|iess|otra clinica)\b/,
  // Taken there; «es de urgencias», «viene de urgencias» and «eso es seguro»
  // are of now (cuarta ronda).
  // «Acude por emergencia», «llega a urgencias» are how a visit of now opens.
  /\b(?:en|la de|el de|era de|fue de|llego a|al llegar a|lo llevaron a|la llevaron a) (?:la |el )?(?:emergencia|emergencias|urgencia|urgencias)\b/u,
  /\b(?:presion|tension|temperatura|pulso|saturacion|peso|glucosa|glicemia) (?:de|por) (?:la )?(?:emergencia|urgencias?)\b/,
  /\b(?:del|el|al|en el) seguro\b/,
  // «Desde ayer», like «desde hace 3 días», is how long a complaint lasts.
  /\b(?<!desde )(?<!desde la )(?:anoche|ayer|antier|anteayer|madrugada)\b/,
  /\b(?:esta manana|en la manana|en la noche|por la noche|esta tarde|en la tarde|fin de semana|lunes|martes|miercoles|jueves|viernes|sabado|domingo)\b/,
  /\b(?:hoy temprano|mas temprano|hoy en la manana)\b/,
  // «En marzo»; not a date («cinco de marzo», the last period).
  /\ben (?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/,
  // Taken there; «viene del trabajo» is where the patient comes from.
  /\ben (?:el|la) (?:trabajo|colegio|escuela|ambulancia|oficina)\b/,
  /\b(?:medico|consulta|consultorio|clinica) particular\b/,
  // Before: another taking, what is usual. Only said of a reading: «previo
  // reposo», «fontanela anterior», «medicación habitual» are of now.
  /\b(?:presion|tension|peso|temperatura|pulso|saturacion|glucosa|glicemia|talla|toma|valor|medida) (?:anterior|anteriores|previa|previo|habitual|de siempre)\b/,
  /\b(?:normalmente|habitualmente|usualmente|siempre) (?:tiene|tenia|anda|andaba|esta|estaba|es|era|sale|salia|marca|marcaba)\b/,
  // AS-611 (revisión clínica I1). A reading said in the past, by its
  // number —«Antes pesaba 80», «tuve 39», «37 grados tuve»—: whoever measures
  // now never says it so. «Tuve que repetirla» and «el oxímetro marcaba 98»
  // are not. «Tenía» stays of now (the control of AS-514), pending D-354.
  /\b(?:pesaba|pesabas)\b/,
  /\b(?:tuve|tuviste) (?:como |unos |de )?\d/,
  /\b(?:\d+|grados) (?:tuve|tuviste)\b/,
  /\bantes (?:de venir|de llegar|de salir|del|de la|de tomar)\b/,
  /\b(?:la|el|su|mi) ultim[oa] (?:vez|control|consulta|cita|toma)\b/,
  /\b(?:vez|consulta|cita|control|semana|mes|ano) (?:pasad[oa]|anterior)\b/,
  /\b(?:la otra vez|el otro dia)\b/,
  new RegExp(`\\b(?<!desde )hace (?:como |unos |unas |mas o menos |mas de |menos de )?(?:un rato|un ratito|rato|ratito|poco|un momento|un momentito|${SMALL} ${UNIT}|${SMALL} ${SMALL} ${UNIT}|${UNIT})\\b`), // prettier-ignore
];

/**
 * AS-514. What someone else says, or of someone else: it holds for its own
 * stretch, up to the next comma —«Paciente refiere cefalea, temperatura 37»
 * is measured—. Never what an instrument reads now (revisión I2).
 */
const REPORTED: readonly RegExp[] = [
  /\b(?<!(?:monitor|oximetro|pulsioximetro|equipo|aparato) )(?:refiere|refirio|reporta|reporto|segun)\b(?! (?:el |la )?(?:monitor|oximetro|pulsioximetro|equipo|aparato|tensiometro|termometro|balanza)\b)/, // prettier-ignore
  /\b(?:dice|dijo|cuenta) que\b/,
  // Another person: a relative (D-286 §5), or the unborn.
  /\b(?:mi|su|tu|el|la|del) (?:mama|mami|papa|papi|madre|padre|esposo|esposa|marido|hijo|hija|hermano|hermana|abuelo|abuela|abuelito|abuelita|tio|tia|vecino|vecina)\b/,
  /\b(?:fetal|fetales|feto|fcf|producto)\b/,
  /\b(?:frecuencia cardiaca|latidos?|corazon) (?:del|de su|al) (?:bebe|bebito)\b/,
];

const MARKS = [...ELSEWHERE, ...REPORTED];

/** What says now, anywhere in a stretch: «y ahora», «la de ahora», «temperatura actual». */
const NOW_ANYWHERE =
  /\b(?:ahora|ahorita|hoy|actual|actualmente|aqui|aca|en consulta|en este momento)\b/u;

/** What says now, at the start of a stretch: it ends a mark of before. */
const NOW = /^ (?:ahora|ahorita|hoy|actualmente|en este momento|aqui|aca)\b/u;

/**
 * AS-514 (D-298 §2). Besides its marks, the hour it gives and a «no» that
 * stresses it («anoche, no hoy»), the only words of a stretch that does
 * nothing but place the one before it: «Eso fue anoche», «En la casa», «Se
 * la tomaron en la farmacia». «Ayer tuvo fiebre alta» or «Refiere dolor de
 * cabeza» speak of something else, and leave the reading before them.
 */
const ONLY_PLACING = new Set(['eso', 'esa', 'ese', 'esto', 'esos', 'esas', 'fue', 'era', 'es', 'fueron', 'eran', 'son', 'lo', 'la', 'le', 'se', 'me', 'en', 'de', 'del', 'el', 'y', 'pero', 'asi', 'ah', 'si', 'ya', 'que', 'cuando', 'estaba', 'estuvo', 'tenia', 'tuvo', 'tuve', 'tome', 'tomo', 'tomaron', 'tomada', 'tomado', 'midio', 'midieron', 'medida', 'medido', 'marco', 'salio', 'dio', 'dice', 'dijo', 'doctor', 'doctora']); // prettier-ignore
const PLACING_EXTRAS = [
  /\b(?:como |mas o menos )?a la(?:s)? (?:\d+|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)(?: y (?:media|cuarto))?(?: de la (?:manana|tarde|noche))?\b/, // prettier-ignore
  /\bno (?:hoy|aqui|aca|ahora)\b/,
];

/** The words that name a sign, or say its cue: a new stretch starts at each. */
const SIGN_WORDS = new Set(['presion', 'tension', 'pa', 'pulso', 'fc', 'frecuencia', 'temperatura', 'temp', 'fiebre', 'saturacion', 'satura', 'saturando', 'sat', 'oxigeno', 'oxigenacion', 'peso', 'pesa', 'talla', 'estatura', 'mide', 'perimetro', 'cintura', 'hemoglobina', 'respiracion', 'respira', 'fr', 'late', 'latidos', 'latido']); // prettier-ignore

/** A stretch of a sentence, by its offsets in it, and whether it is of now. */
export interface Stretch {
  text: string;
  from: number;
  to: number;
  referred: boolean;
}

/** Folded, without punctuation, single-spaced, with a space at each end. */
function bare(text: string): string {
  return ` ${foldText(text.toLowerCase()).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `; // prettier-ignore
}

const says = (marks: readonly RegExp[], text: string) => {
  const words = bare(text);
  return marks.some((mark) => mark.test(words));
};

/** AS-514. The text says a mark of another moment, another place or another mouth. */
export function saysReferred(text: string): boolean {
  return says(MARKS, text);
}

/** A sentence cut at each comma, semicolon or colon, and before each sign named. */
function stretchesOf(sentence: string): { text: string; from: number; to: number; afterPause: boolean }[] {
  const cuts = new Map<number, boolean>([[0, true]]);
  for (const pause of sentence.matchAll(/[,;:]\s+/gu)) cuts.set(pause.index + pause[0].length, true); // prettier-ignore
  for (const word of sentence.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (word.index > 0 && SIGN_WORDS.has(foldText(word[0].toLowerCase())) && !cuts.has(word.index)) cuts.set(word.index, false); // prettier-ignore
  }
  const starts = [...cuts.keys()].sort((a, b) => a - b);
  return starts
    .map((from, at) => ({ from, to: starts[at + 1] ?? sentence.length, afterPause: cuts.get(from)! })) // prettier-ignore
    .map((each) => ({ ...each, text: sentence.slice(each.from, each.to) }))
    .filter((each) => each.text.trim() !== '');
} // prettier-ignore

/**
 * AS-514 (D-298 §2). A stretch that places the one before it elsewhere:
 * a mark and nothing but `ONLY_PLACING`, and no question.
 */
function placesTheOneBefore(stretch: string, asks: boolean): boolean {
  if (asks || !saysReferred(stretch)) return false;
  // «No, eso fue ayer», «Perdón, eso fue anoche» (segunda ronda, G-C).
  // «No fue en la casa» denies it.
  const opened = bare(stretch).replace(/^ (?:no(?= (?:eso|esa|ese)\b)|(?:perdon|perdone|disculpe|disculpa)(?= (?:eso|esa|ese|fue|era)\b))/u, ' '); // prettier-ignore
  const rest = [...MARKS, ...PLACING_EXTRAS].reduce((left, mark) => left.replace(new RegExp(mark.source, 'gu'), ' '), opened); // prettier-ignore
  return rest.trim().split(' ').every((word) => word === '' || ONLY_PLACING.has(word)); // prettier-ignore
}

/**
 * AS-514 (revisión G1). A number said alone, naming no sign, after a stretch
 * of another moment or place: «Temperatura en la casa. Treinta y nueve.»
 */
function goesOnWith(stretch: string): boolean {
  const words = bare(stretch);
  return spokenNumberRuns(stretch).length > 0 && !NOW.test(words) && !words.split(' ').some((word) => SIGN_WORDS.has(word)); // prettier-ignore
}

/**
 * AS-514. By sentence, its stretches and whether each is of another moment,
 * place or mouth: it says a mark, or one of before still holds; the next
 * stretch —of the same person— places it there; or it only says a number
 * after one that is.
 */
export function referredStretches(
  sentences: readonly string[],
  samePerson: (a: number, b: number) => boolean = () => true,
): Stretch[][] {
  const all: { sentence: number; asks: boolean; afterPause: boolean; stretch: Stretch }[] = []; // prettier-ignore
  const bySentence = sentences.map((sentence, index) => {
    const asks = /[¿?]/u.test(sentence);
    let before = false;
    let reported = false;
    return stretchesOf(sentence).map(({ text, from, to, afterPause }) => {
      if (afterPause || NOW.test(bare(text))) reported = false;
      if (NOW.test(bare(text))) before = false;
      if (says(ELSEWHERE, text)) before = true;
      if (says(REPORTED, text)) reported = true;
      const stretch: Stretch = { text, from, to, referred: before || reported };
      all.push({ sentence: index, asks, afterPause, stretch });
      return stretch;
    });
  });
  const saysANumber = (at: number) => spokenNumberRuns(all[at]!.stretch.text).length > 0; // prettier-ignore
  const namesASign = (at: number) => bare(all[at]!.stretch.text).split(' ').some((word) => SIGN_WORDS.has(word)); // prettier-ignore
  for (let at = 1; at < all.length; at++) {
    const here = all[at]!;
    if (!placesTheOneBefore(here.stretch.text, here.asks)) continue;
    const inSentence = (each: number) => each >= 0 && each < all.length && all[each]!.sentence === here.sentence; // prettier-ignore
    // What it places: back, in its sentence, to the last stretch that says
    // a number («Temperatura 39, en la casa, ahora 37»).
    let back = at - 1;
    while (inSentence(back) && !saysANumber(back)) back -= 1;
    if (inSentence(back)) {
      // Glued to a sign after it, it says where that one was taken («Pulso
      // 80, en la casa temperatura 39»). With a pause, it can be of either,
      // and both are typed (cuarta ronda).
      if (inSentence(at + 1) && !all[at + 1]!.afterPause && namesASign(at + 1)) continue; // prettier-ignore
      for (let each = back; each < at; each++)
        all[each]!.stretch.referred = true;
      continue;
    }
    // Opening its sentence with a reading after it, before anything says
    // now («En la casa, temperatura 39»), it is a lead-in to what follows.
    let leadIn = false;
    for (let later = at + 1; inSentence(later); later++) {
      if (NOW_ANYWHERE.test(bare(all[later]!.stretch.text))) break;
      if (saysANumber(later) || namesASign(later)) { leadIn = true; break; } // prettier-ignore
    }
    if (leadIn) continue;
    // Else the sentence before, whole, and only that one: «Pulso 80. Tuvo
    // fiebre. Eso fue anoche.» leaves the pulse. Over the other person's
    // without a number, and a «Ajá.» or a question, between them.
    let prior = here.sentence - 1;
    // A question may be of the reading («¿Dónde se la tomó?» «En la casa.»):
    // skipping it is the safe side, typed by hand if it was not (sexta ronda).
    const between = (sentence: number) => spokenNumberRuns(sentences[sentence]!).length === 0 && !bare(sentences[sentence]!).split(' ').some((word) => SIGN_WORDS.has(word)) && (!samePerson(sentence, here.sentence) || /[¿?]/u.test(sentences[sentence]!) || bare(sentences[sentence]!).trim().split(' ').length <= 2); // prettier-ignore
    while (prior >= 0 && between(prior)) prior -= 1;
    if (prior < 0 || !samePerson(prior, here.sentence)) continue;
    for (let each = 0; each < at; each++) if (all[each]!.sentence === prior) all[each]!.stretch.referred = true; // prettier-ignore
  }
  // A number alone is read as the sign of the stretch before (`ownedBy`),
  // whoever says it: so it is of before as that stretch is.
  for (let at = 1; at < all.length; at++) {
    const [prior, here] = [all[at - 1]!, all[at]!];
    if (prior.stretch.referred && !here.stretch.referred && goesOnWith(here.stretch.text)) here.stretch.referred = true; // prettier-ignore
  }
  return bySentence;
}

/** AS-514. By sentence, whether any of it is of another moment, place or mouth. */
export function referredSentences(
  sentences: readonly string[],
  samePerson?: (a: number, b: number) => boolean,
): boolean[] {
  return referredStretches(sentences, samePerson).map((stretches) =>
    stretches.some((each) => each.referred),
  );
}

/** AS-514. What a sentence says of now: its stretches of before taken out. */
export function nowOf(stretches: readonly Stretch[]): string {
  return stretches
    .filter((each) => !each.referred)
    .map((each) => each.text)
    .join(' ');
}

/** AS-514. Whether the part of `sentence` from `from` to `to` is of before. */
export function referredBetween(
  stretches: readonly Stretch[],
  from: number,
  to: number,
): boolean {
  return stretches.some((each) => each.referred && each.from < to && each.to > from); // prettier-ignore
}

import type { AnsweredConsultation } from '../../domain/consultation-vitals';
import {
  readDictatedVitals,
  type DictatedVitalField,
} from '../../domain/dictated-vitals';
import { saidIn } from '../../domain/preparation-reading';

/** A line in the first person: the patient's, for the demonstration. */
const FIRST_PERSON = /\b(me|mi|tengo|ten[ií]a|estoy)\b/iu;
/** A line that names a reading or asks: the professional's, for the demonstration. */
const PROFESSIONAL = /([¿?]|\b(presi[oó]n|talla|peso|pesa|pulso|frecuencia|temperatura|saturaci[oó]n|hemoglobina|per[ií]metro|mide|buenos|buenas)\b)/iu; // prettier-ignore

/**
 * AS-432 (D-286). The demonstration's reading of a consultation for Signos,
 * without a network: the rules of «Dictar» on each line alone, each value
 * pointed at that line and called a reading of now; who speaks told by plain
 * patterns. Calling everything «now» is on purpose: what the demonstration
 * shows is the closed list of AS-430 and the barrier of AS-247 at work.
 */
export function consultationVitalsOf(prompt: string): AnsweredConsultation {
  const lines = [...prompt.matchAll(/^\[(L\d+)\] (.*)$/gm)].map((match) => ({
    line: match[1]!,
    text: match[2]!,
  }));
  return {
    lines: lines.map(({ line, text }) => ({
      line,
      role:
        PROFESSIONAL.test(text) && !FIRST_PERSON.test(text)
          ? 'physician'
          : 'patient',
    })),
    values: lines.flatMap(({ line, text }) =>
      Object.entries(
        readDictatedVitals(text, { endAtUnknownWord: true, keepReferred: true })
          .signs,
      ).flatMap(
        // prettier-ignore
        ([field, value]) => {
          const said = saidIn(text, field as DictatedVitalField).find(
            (each) => Math.abs(each - value) < 0.05 || (field === 'heightCm' && Math.abs(each * 100 - value) < 0.05), // prettier-ignore
          );
          if (said === undefined) return [];
          const unit = field === 'heightCm' && said < 3 ? 'm' : 'none';
          return [{ field: field as DictatedVitalField, line, quote: text, said, unit, kind: 'now' } as const]; // prettier-ignore
        },
      ),
    ),
    heightPosition: null,
  };
}

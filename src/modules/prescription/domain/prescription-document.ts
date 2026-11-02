/**
 * PR-020 to PR-053. The prescription as art. 5 obliges it to be emitted.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THE DOCUMENT IS COMPOSED, NEVER STORED
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * Every field here already exists somewhere: the name on the chart, the age
 * frozen on the attention, the diagnosis on `encounter_diagnosis`, the allergy
 * on `patient_allergy`, the city on the site's parish. Copying them onto the
 * prescription would create a second version of each fact that can contradict
 * the first — and the day they disagree, nobody can tell which one the pharmacy
 * was handed. What IS frozen is the medicine (`generic_name`, PR-008), because
 * the CNMB can be reloaded and the archived prescription still has to say what
 * was prescribed.
 *
 * PURE: a shape in, a shape out. The instant of issue and the time zone arrive
 * as parameters, which is the only way PR-050 can be exercised under two zones.
 */

import {
  MEDICATION_ROUTES,
  routeLabel,
  type DispensingContext,
} from './prescription';
import { prescriptionAgeOf, type PrescriptionAge } from './prescription-age';
import { spellQuantity } from '../../../shared/domain/quantity-in-words';
import { allergyHistoryOf } from '../../../shared/clinical/allergy-history';
import { validThrough, validityDaysFor } from './prescription-validity';
import type { ClinicalDate } from '../../../shared/domain/clinic-time';
import type { MedicationRoute } from './prescription';
import type { PrescriptionDocumentSource } from './prescription.repository';

/** PR-028 to PR-031. One line of the printed prescription. */
export interface DocumentItem {
  line: number;
  /** PR-028. Art. 5.c.i — the DCI, «sin siglas ni abreviaturas». */
  genericName: string;
  /** PR-029. Art. 5.c.ii, iii. */
  presentation: string | null;
  concentration: string | null;
  /**
   * PR-029. Art. 5.c.iv, spelled out. «Vía oral» and never «VO»: art. 13
   * forbids abbreviations in an electronic prescription, and `null` when the
   * stored code is not one this system knows — a code it cannot name is a code
   * it must not print.
   */
  route: string | null;
  /** PR-030. Art. 5.c.v — the figure … */
  quantity: number | null;
  /** PR-030. … and the same figure in words, derived from it and never typed. */
  quantityInWords: string | null;
  /** PR-031. Art. 5.c.vi. */
  doseText: string;
  frequencyText: string;
  durationDays: number | null;
  /** PR-125. «Uso continuo»: printed so, never as a number of days. */
  continuousUse: boolean;
  /** PR-037. Art. 5.e.iii — what the doctor added for this line, as typed. */
  instructions: string | null;
  /**
   * PR-037. Art. 5.e.iii — the indications of this line in plain words: DCI,
   * dose, frequency, route and duration, COMPOSED from the fields and never
   * typed, followed by what the doctor added. Composing it is what guarantees
   * no abbreviation slips in: the route comes from the closed list, spelled.
   */
  indications: string;
  /** PR-110. REQ-054: the line is outside the CNMB, and the paper says so. */
  offFormulary: boolean;
  /** PR-110. The reason, only if the prescriber gave one. */
  offFormularyJustification: string | null;
}

/** PR-023, PR-050, PR-053. How long the pharmacy may dispense. */
export interface DocumentValidity {
  days: number;
  /** The LAST calendar day, in Ecuador. */
  through: ClinicalDate;
}

/** The prescription as art. 5 demands it. */
export interface PrescriptionDocument {
  id: string;
  /** PR-020. The pharmacy's check code. NOT the sequential number. */
  verificationCode: string | null;
  /** PR-020. Art. 5.a.i — consecutive per site. `null` on a draft. */
  sequenceNumber: number | null;
  /** PR-038. Art. 5.e.iv — signos de alarma. */
  warningSigns: string | null;
  /** PR-039. Art. 5.e.v — recomendaciones no farmacológicas. */
  nonPharmacologicalAdvice: string | null;
  status: string;
  /** PR-021. Art. 5.a.ii — the instant, which the client renders as DD/MM/AAAA. */
  issuedAt: Date | null;
  /**
   * PR-108, DOC-109. When it was annulled; `null` otherwise, and on one
   * annulled before the register. The screen compares the current PDF with
   * it: one issued earlier does not carry the mark.
   */
  cancelledAt: Date | null;
  /** PR-021. Art. 5.a.ii — the canton of the site's parish. */
  city: string | null;
  /** PR-022. Art. 5.a.iii. */
  establishment: { name: string; mspUnicode: string };
  /** PR-023. `null` while the prescription is a draft: nothing is dispensable. */
  validity: DocumentValidity | null;
  patient: {
    /** PR-024. Art. 5.b.i — «Apellidos y nombres completos». In that order. */
    fullName: string;
    /**
     * PR-024. The parts, so a screen writes «Apellidos, Nombres» as the order
     * and the certificate do.
     */
    familyName: string;
    /** `null` when the chart has no second surname. */
    secondFamilyName: string | null;
    givenName: string;
    /** `null` when the chart has no second given name. */
    secondGivenName: string | null;
    /** PR-025. Art. 5.b.ii — with months under five. `null` if never frozen. */
    age: PrescriptionAge | null;
  };
  /** PR-026. Art. 5.b.iii — the CIE of the attention, principal first. */
  diagnoses: readonly { code: string; display: string }[];
  /** PR-027. Art. 5.b.iv — «Antecedentes de alergias». */
  allergies: readonly string[];
  /**
   * PR-117 (D-157). What the receta SAYS about allergies, in one sentence: the
   * allergies, «Sin alergias conocidas (<who>, <date>)» or «No registradas:
   * pregunte al paciente». Composed here so the screen paints it as it comes,
   * and by the same function the paper prints it with (DOC-116).
   */
  allergyHistory: string;
  prescriber: {
    /** PR-033. Art. 5.d.i. */
    fullName: string;
    /** PR-034. Art. 5.d.ii — the ACESS registration, printed. */
    acessRegistration: string | null;
    /** PR-040. Art. 5.e.vi — the permanent contact number. */
    contactPhone: string | null;
    /**
     * PR-035, PR-036. Art. 5.d.iii. There is no drawn signature and there
     * never will be: «no se aceptarán rúbricas o trazos por firma». What
     * stands for the signature of an electronic prescription is the
     * authenticated prescriber, and the instant it happened is this one.
     *
     * PR-036. Nothing in this system holds a certificate, so every issued
     * receta was signed with the credential and BOTH the screen and the paper
     * say so: «sin certificado de firma electrónica». A signature mode and a
     * certificate serial arrive with the custody of the certificate (D-177.1);
     * until then a document claiming a certified signature would be false.
     */
    signedAt: Date | null;
  };
  /** PR-028 to PR-031. The medicines, in the order they were written. */
  items: readonly DocumentItem[];
}

/**
 * A route code as stored, resolved to the sentence the document prints.
 *
 * `null` FOR A CODE THIS SYSTEM DOES NOT KNOW, and never the raw code: the
 * column is a bare `varchar(32)` with no catalogue behind it (⚠️ **Falta
 * esquema**, PR-029), so whatever an import wrote could be «VO» — the very
 * abbreviation art. 13 forbids. A field the document leaves blank is visible;
 * an abbreviation printed as if it were a route is not.
 */
function labelOf(routeCode: string | null): string | null {
  if (routeCode === null) return null;
  return Object.hasOwn(MEDICATION_ROUTES, routeCode)
    ? routeLabel(routeCode as MedicationRoute)
    : null;
}

/** A second surname or name the chart left empty is no part of the name. */
function present(part: string | null): string | null {
  return part === null || part.trim() === '' ? null : part;
}

/**
 * PR-020 to PR-053. The document, composed from what storage answered.
 *
 * ⚠️ THE VALIDITY IS `null` ON A DRAFT, and it is not laziness: a draft is not
 * dispensable at all, so printing «vigente hasta el 23» on one would be the
 * document asserting something false about a paper that is not a prescription
 * yet.
 *
 * ⚠️ AND `context` IS ALWAYS `AMBULATORY` TODAY (PR-051, supuesto 1). It is a
 * parameter rather than a constant because arts. 18 and 19 make the number
 * depend on it, and a constant would hide the rule the day an emergency exists.
 */
export function composeDocument(
  source: PrescriptionDocumentSource,
  options: {
    context: DispensingContext;
    antimicrobial?: boolean;
    timeZone?: string;
  },
): PrescriptionDocument {
  const { prescription, site, patient, prescriber } = source;

  const days = validityDaysFor(options.context, {
    antimicrobial: options.antimicrobial,
  });

  return {
    id: prescription.id,
    verificationCode: prescription.verificationCode,
    sequenceNumber: prescription.sequenceNumber,
    warningSigns: prescription.warningSigns,
    nonPharmacologicalAdvice: prescription.nonPharmacologicalAdvice,
    status: prescription.status,
    issuedAt: prescription.issuedAt,
    cancelledAt: prescription.cancelledAt,
    city: site.city,
    establishment: { name: site.name, mspUnicode: site.mspUnicode },
    validity:
      prescription.issuedAt === null
        ? null
        : {
            days,
            through: validThrough(
              prescription.issuedAt,
              days,
              options.timeZone,
            ),
          },
    patient: {
      // Art. 5.b.i names them in this order, and it is the order every
      // Ecuadorian official document uses. Reversing it is how a prescription
      // gets filed under the wrong letter. BOTH surnames and both names: the
      // second surname is what tells namesakes apart, and the PDF
      // (`documents`, `fullNameOf`) already printed all four.
      fullName: [
        patient.familyName,
        present(patient.secondFamilyName),
        patient.givenName,
        present(patient.secondGivenName),
      ]
        .filter((part): part is string => part !== null)
        .join(' '),
      familyName: patient.familyName,
      secondFamilyName: present(patient.secondFamilyName),
      givenName: patient.givenName,
      secondGivenName: present(patient.secondGivenName),
      age: prescriptionAgeOf({
        years: patient.ageYears,
        months: patient.ageMonths,
        days: patient.ageDays,
      }),
    },
    diagnoses: source.diagnoses,
    allergies: source.allergies.map((allergy) => allergy.substanceText),
    allergyHistory: allergyHistoryOf(
      source.allergies.map((allergy) => allergy.substanceText),
      source.noKnownAllergies,
      options.timeZone,
    ),
    prescriber: {
      fullName: `${prescriber.familyName} ${prescriber.givenName}`,
      acessRegistration: prescriber.acessRegistration,
      contactPhone: prescriber.contactPhone,
      signedAt: prescription.issuedAt,
    },
    items: prescription.items.map((item) => ({
      line: item.line,
      genericName: item.genericName,
      presentation: item.presentation,
      concentration: item.concentration,
      route: labelOf(item.routeCode),
      quantity: item.quantity,
      quantityInWords:
        item.quantity === null ? null : spellQuantity(item.quantity),
      doseText: item.doseText,
      frequencyText: item.frequencyText,
      durationDays: item.durationDays,
      continuousUse: item.continuousUse,
      instructions: item.instructions,
      indications: indicationsOf({
        genericName: item.genericName,
        concentration: item.concentration,
        doseText: item.doseText,
        frequencyText: item.frequencyText,
        route: labelOf(item.routeCode),
        durationDays: item.durationDays,
        continuousUse: item.continuousUse,
        instructions: item.instructions,
      }),
      offFormulary: item.offFormulary,
      offFormularyJustification: item.offFormularyJustification,
    })),
  };
}

/**
 * PR-037. «Amoxicilina 500 mg: 1 cápsula, cada 8 horas, por vía oral, durante
 * 7 días. Tomar con alimentos». Each part only when it exists: a route this
 * system cannot name is left out rather than printed as the stored code, which
 * could be the very abbreviation art. 13 forbids.
 */
function indicationsOf(line: {
  genericName: string;
  concentration: string | null;
  doseText: string;
  frequencyText: string;
  route: string | null;
  durationDays: number | null;
  continuousUse: boolean;
  instructions: string | null;
}): string {
  const medicine = [line.genericName, line.concentration]
    .filter((part) => part !== null && part.trim() !== '')
    .join(' ');
  const how = [
    line.doseText,
    // Mid-sentence: «Cada 8 horas» as typed reads «cada 8 horas» here.
    line.frequencyText.charAt(0).toLocaleLowerCase('es') +
      line.frequencyText.slice(1),
    line.route === null ? null : `por ${line.route.toLowerCase()}`,
    // PR-125. A chronic treatment says so, never a number of days.
    line.continuousUse
      ? 'de uso continuo'
      : line.durationDays === null
        ? null
        : `durante ${line.durationDays} ${line.durationDays === 1 ? 'día' : 'días'}`,
  ]
    .filter((part): part is string => part !== null && part.trim() !== '')
    .join(', ');
  const extra = line.instructions?.trim();
  return `${medicine}: ${how}${extra ? `. ${extra}` : ''}`;
}

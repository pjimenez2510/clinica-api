import type {
  AllergyCriticality,
  AllergyInformant,
} from '../../../shared/clinical/patient-allergy.port';
import type {
  AllergyAbsenceAssertion,
  AllergyChanges,
  AllergyView,
} from '../domain/patient-allergy.repository';

/** EN-080, EN-083. What recording an allergy needs to be told. */
export interface RecordAllergyRequest {
  patientId: string;
  /** EN-080. A CNMB concept when the allergen is a drug; absent otherwise. */
  substanceConceptId?: string;
  substanceText: string;
  reaction?: string;
  /** EN-083. Asked for, never defaulted into an assertion nobody made. */
  criticality: AllergyCriticality;
  /** EN-323. Who said it; required of whoever does not prescribe. */
  informant?: AllergyInformant;
  /** EN-323. The session holds `record:write`: it is born confirmed. */
  prescribes: boolean;
}

/**
 * EN-082, EN-087. The chart's allergies as the listing serves them.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * TRES ESTADOS, NO DOS — y la lista sola sólo podía expresar dos
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *   - `allergies` con filas                  → hay alergias registradas
 *   - `allergies` vacío, `noKnownAllergies`  → «sin alergias conocidas (quién, cuándo)»
 *   - `allergies` vacío y `null`             → «no se preguntó»
 *
 * `null` es «no se preguntó» y NUNCA «no tiene». Es la dirección segura y la
 * que el estándar obliga: lo contrario sería el sistema afirmando por su cuenta
 * algo que ningún clínico dijo.
 */
export interface AllergyChart {
  /** EN-082. Worst first, refuted ones included. */
  allergies: readonly AllergyView[];
  /** EN-087. The STANDING assertion, or `null` for «no se preguntó». */
  noKnownAllergies: AllergyAbsenceAssertion | null;
}

/** EN-082, EN-224. What ruling one out needs to be told; the reason is optional. */
export interface RefuteAllergyRequest {
  patientId: string;
  allergyId: string;
  notes?: string;
}

/** EN-225. Editing one allergy in its row. */
export interface EditAllergyRequest {
  patientId: string;
  allergyId: string;
  changes: AllergyChanges;
}

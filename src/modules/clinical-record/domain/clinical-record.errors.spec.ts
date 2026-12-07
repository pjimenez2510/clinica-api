import { describe, expect, it } from 'vitest';

import { DOMAIN_ERROR_CODES } from '../../../shared/domain/errors/error-catalogue';
import {
  ConflictError,
  type DomainError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

import {
  AllergyAlreadyConfirmedError,
  AllergyAlreadyRefutedError,
  AllergyInformantRequiredError,
  AllergyNotRefutedError,
  AllergyRefutedAloneError,
  ChartHasAllergiesError,
  ClinicalHistoryChartNotOpenError,
  HistoryAlreadyRefutedError,
  HistoryNotRefutedError,
  NoKnownAllergiesNotStandingError,
  PatientAllergyNotFoundError,
  PatientHistoryNotFoundError,
  PatientHistoryOutOfScopeError,
  RefutationReasonRequiredError,
} from './clinical-record.errors';

/**
 * The error contract of the patient's background, moved from `encounter`
 * with its assertions untouched (BA-3): a stable code, the CATEGORY that
 * decides the HTTP status (`problem-details.filter.ts`), and a sentence the
 * user can act on.
 */

/** Every error this module can throw, instantiated as it would be. */
const EVERY_ERROR: readonly DomainError[] = [
  new PatientAllergyNotFoundError(),
  new AllergyAlreadyRefutedError(),
  // EN-323, EN-325. Lo dicho en la preparación.
  new AllergyInformantRequiredError(),
  new AllergyAlreadyConfirmedError(),
  // EN-085. Los antecedentes, con el régimen de las alergias.
  new PatientHistoryNotFoundError(),
  new HistoryAlreadyRefutedError(),
  // EN-224, EN-226. Reactivar lo vigente y retirar lo que ya no está.
  new AllergyNotRefutedError(),
  new HistoryNotRefutedError(),
  new NoKnownAllergiesNotStandingError(),
  // D-140.1 y D-140.3. La de criticidad alta se descarta con motivo, y una a una.
  new RefutationReasonRequiredError(),
  new AllergyRefutedAloneError(),
  new ChartHasAllergiesError(),
  // EN-318. Los antecedentes se leen donde se atiende al paciente.
  new PatientHistoryOutOfScopeError(),
  // AS-200. La historia sin modelo, traída del asistente (A11, corte 2).
  new ClinicalHistoryChartNotOpenError(),
];

describe('el contrato de errores de los antecedentes', () => {
  it('EN-125 declara todos sus códigos en el catálogo congelado', () => {
    // `error-catalogue.spec.ts` walks the source and asserts the same thing
    // from the other side; this asserts it for the errors this module can
    // actually construct, which is the half a regex cannot see.
    for (const error of EVERY_ERROR) {
      expect(
        DOMAIN_ERROR_CODES,
        `${error.code} no está en el catálogo`,
      ).toContain(error.code);
    }
  });

  it('EN-124 no nombra al paciente en ningún mensaje ni parámetro', () => {
    /**
     * SC-016, and it is stricter here than anywhere else in the system: in the
     * agenda the datum that could leak is an hour, here it is a diagnosis.
     * Every one of these sentences reaches a log or a support screenshot.
     *
     * ⚠️ WHAT IS FORBIDDEN IS A CIE-10 *CODE*, NOT THE NAME OF THE CATALOGUE.
     * `\b[A-TV-Z]\d{2}\d?\b` is the shape of one — `J020`, `E11`, `Z34` —
     * and telling a doctor «búsquelo en el catálogo CIE-10» discloses nothing
     * about anybody. The rule the trigger of EN-042 wrote down is the same
     * one: it stopped interpolating the concept id, and kept the sentence.
     */
    const forbidden =
      /paciente-|patient-\w|\d{10}|cedula|cédula|\b[A-TV-Z]\d{2}\d?\b|diagn[oó]stico de/i;

    for (const error of EVERY_ERROR) {
      const serialised = JSON.stringify({
        message: error.message,
        title: error.userTitle,
        params: error.params,
        errors: error.fieldErrors,
      });
      expect(serialised, `${error.code} filtra datos`).not.toMatch(forbidden);
      // And no `undefined` leaking through a template that lost its value.
      expect(error.message).not.toMatch(/undefined/);
    }
  });

  it('EN-125 escribe en español, para quien lo lee, lo que hay que hacer', () => {
    for (const error of EVERY_ERROR) {
      expect(error.userTitle, `${error.code} no tiene frase`).toBeTruthy();
      // ADR-005: a complete sentence, capitalised, no trailing period.
      expect(error.userTitle?.[0]).toBe(error.userTitle?.[0]?.toUpperCase());
      expect(error.userTitle?.endsWith('.')).toBe(false);
    }
  });

  it('EN-224 EN-225 lo descartado se reactiva antes de editarlo, y reactivar lo vigente responde 409', () => {
    const refuted = new AllergyAlreadyRefutedError();
    expect(refuted.code).toBe('ALLERGY_ALREADY_REFUTED');
    expect(refuted).toBeInstanceOf(ConflictError);
    expect(refuted.userTitle).toContain('reactívela');
    expect(new HistoryAlreadyRefutedError().userTitle).toContain('reactívelo');

    for (const [error, code] of [
      [new AllergyNotRefutedError(), 'ALLERGY_NOT_REFUTED'],
      [new HistoryNotRefutedError(), 'HISTORY_NOT_REFUTED'],
    ] as const) {
      expect(error.code).toBe(code);
      expect(error).toBeInstanceOf(ConflictError);
      expect(error.userTitle).toContain('Actualice la lista');
    }
  });

  it('EN-323 sin decir quién lo dijo responde 422 con el campo informant', () => {
    const error = new AllergyInformantRequiredError();
    expect(error.code).toBe('ALLERGY_INFORMANT_REQUIRED');
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fieldErrors).toEqual([
      expect.objectContaining({
        field: 'informant',
        code: 'ALLERGY_INFORMANT_REQUIRED',
      }),
    ]);
    expect(error.userTitle).toContain('acompañante');
  });

  it('EN-224 descartar una alergia de criticidad alta sin motivo responde 422 con el campo notes (D-140.1)', () => {
    const error = new RefutationReasonRequiredError();
    expect(error.code).toBe('REFUTATION_REASON_REQUIRED');
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.userTitle).toContain('criticidad alta');
    expect(error.fieldErrors).toEqual([
      expect.objectContaining({
        field: 'notes',
        code: 'REFUTATION_REASON_REQUIRED',
      }),
    ]);
  });

  it('EN-226 una alergia de criticidad alta no entra en el descarte en bloque: 409 que dice que se descarta sola (D-140.3)', () => {
    const error = new AllergyRefutedAloneError();
    expect(error.code).toBe('ALLERGY_REFUTED_ALONE');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toContain('una a una');
  });

  it('EN-226 retirar lo que ya no está vigente responde 409, y afirmar con alergias activas sigue frenado', () => {
    const notStanding = new NoKnownAllergiesNotStandingError();
    expect(notStanding.code).toBe('NO_KNOWN_ALLERGIES_NOT_STANDING');
    expect(notStanding).toBeInstanceOf(ConflictError);
    expect(notStanding.userTitle).toContain('Actualice la ficha');

    const active = new ChartHasAllergiesError();
    expect(active.code).toBe('CHART_HAS_ALLERGIES');
    expect(active).toBeInstanceOf(ConflictError);
    expect(active.userTitle).toContain('Descártelas');
  });

  it('EN-325 confirmar dos veces responde 409', () => {
    const error = new AllergyAlreadyConfirmedError();
    expect(error.code).toBe('ALLERGY_ALREADY_CONFIRMED');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle.length).toBeGreaterThan(10);
  });
});

// Moved from `assistant.errors.spec.ts` with the error (A11, second cut).
describe('AS-200 la historia de una ficha que no está abierta', () => {
  it('AS-200 answers CLINICAL_HISTORY_CHART_NOT_OPEN as a 409 that says where to open it', () => {
    const error = new ClinicalHistoryChartNotOpenError();

    expect(error.code).toBe('CLINICAL_HISTORY_CHART_NOT_OPEN');
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.userTitle).toMatch(/historia clínica abierta/);
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});

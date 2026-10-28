import { describe, expect, it } from 'vitest';

import { DOMAIN_ERROR_CODES } from '../../../shared/domain/errors/error-catalogue';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

import {
  AccessContextNotFoundError,
  GenderIdentityBelowMinimumAgeError,
  MergeIntoSelfError,
  MergeNotFoundError,
  MergeUndoConflictError,
  MinimalRegistrationOnlyError,
  PatientAlreadyMergedError,
  PriorityGroupAlreadyClosedError,
} from './patient.errors';

/**
 * El contrato de los códigos que P4 estrena: `code` estable, el estado HTTP
 * —afirmado por la categoría, que es lo que `problem-details.filter.ts` mira— y
 * la frase que lee quien está en admisión.
 *
 * ⚠️ Y LO QUE NO PUEDE DECIR NINGUNO. Ni un nombre, ni el valor de un
 * documento, ni un dato clínico (PA-025, REQ-116, SC-006). Lo único de un
 * paciente que sale de aquí es el MRN, que es un número interno y no un
 * identificador nacional — el mismo criterio que `PATIENT_MERGED`.
 */
describe('los errores de la fusión de duplicados', () => {
  it('PA-046 answers MERGE_INTO_SELF pointing at the chart selector', () => {
    const error = new MergeIntoSelfError();

    expect(error.code).toBe('MERGE_INTO_SELF');
    expect(error).toBeInstanceOf(ValidationError); // 422
    expect(error.userTitle).toBe(
      'Esa es la misma historia: elija la otra ficha',
    );
    expect(error.fieldErrors?.[0]?.field).toBe('targetPatientId');
  });

  it('PA-046 answers PATIENT_ALREADY_MERGED as a conflict naming where that chart went', () => {
    const error = new PatientAlreadyMergedError(
      'targetPatientId',
      'HC0000000042',
    );

    expect(error.code).toBe('PATIENT_ALREADY_MERGED');
    // 409 y no 422: lo enviado es correcto, y lo que lo impide es el estado del
    // registro. Deshecha la otra fusión, la misma petición se acepta.
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.fieldErrors).toEqual([
      {
        field: 'targetPatientId',
        code: 'PATIENT_ALREADY_MERGED',
        message: 'Esa historia ya se unió a HC0000000042: deshaga esa fusión primero', // prettier-ignore
      },
    ]);
    // El MRN y nada más: ni nombre, ni documento.
    expect(error.params).toEqual({ mrn: 'HC0000000042' });
  });

  it('PA-046 answers PATIENT_ALREADY_MERGED without a number when the chart absorbed others', () => {
    // El otro extremo de la cadena: la ficha que se quiere fusionar ya absorbió
    // a otras, así que no hay «a dónde se movió» que nombrar. El mensaje sigue
    // diciendo qué hacer.
    const error = new PatientAlreadyMergedError('patientId');

    expect(error.fieldErrors?.[0]?.message).toBe(
      'Esa historia ya participó en otra fusión: deshágala primero',
    );
    expect(error.params).toEqual({});
  });

  it('AG-073 answers ACCESS_CONTEXT_NOT_FOUND as a 404 that names the appointment, not the patient', () => {
    const error = new AccessContextNotFoundError();

    expect(error.code).toBe('ACCESS_CONTEXT_NOT_FOUND');
    expect(error).toBeInstanceOf(NotFoundError); // 404
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
    expect(error.userTitle).toBe(
      'No se encontró la cita desde la que se abre esta ficha',
    );
  });

  it('PA-047 answers MERGE_NOT_FOUND when there is no merge to undo', () => {
    const error = new MergeNotFoundError();

    expect(error.code).toBe('MERGE_NOT_FOUND');
    expect(error).toBeInstanceOf(NotFoundError); // 404
    // NO es `PATIENT_NOT_FOUND`: el paciente está en la pantalla, y decir «no se
    // encontró el paciente» mandaría a admisión a buscar la ficha que tiene
    // delante. Lo que no existe es el SUCESO.
    expect(error.userTitle).toBe(
      'Esta historia no tiene ninguna fusión que deshacer',
    );
  });

  it('PA-048 answers MERGE_UNDO_CONFLICT naming the class of document and the chart that holds it', () => {
    const error = new MergeUndoConflictError('CEDULA', 'HC0000000042');

    expect(error.code).toBe('MERGE_UNDO_CONFLICT');
    expect(error).toBeInstanceOf(ConflictError); // 409
    expect(error.userTitle).toBe(
      'No se puede deshacer: otra historia tiene ahora ese documento',
    );
    expect(error.fieldErrors).toEqual([
      {
        field: 'patientId',
        code: 'MERGE_UNDO_CONFLICT',
        message: 'La historia HC0000000042 tiene ahora la cédula de esta ficha: corríjala allí antes de deshacer la fusión', // prettier-ignore
      },
    ]);
  });

  it('PA-048 never puts the value of the document in the message', () => {
    /**
     * La prueba que impide el arreglo evidente y equivocado. «Ya existe un
     * paciente con la cédula 1710034065» es lo que se escribe cuando lo que se
     * quiere es que el mensaje sea útil, y ese texto acaba en una captura de
     * pantalla de soporte y en un registro que no se purga (REQ-116, PA-025).
     */
    const error = new MergeUndoConflictError('CEDULA', 'HC0000000042');
    const everythingEmitted = [
      error.userTitle,
      error.message,
      ...(error.fieldErrors ?? []).map((field) => field.message),
      JSON.stringify(error.params),
    ].join(' ');

    // Una cédula suelta: diez dígitos que no van pegados a un `HC`, que es la
    // única cadena de dígitos que este error puede publicar.
    expect(everythingEmitted).not.toMatch(/\b\d{10}\b/);
    expect(everythingEmitted).not.toMatch(/Guamán|María/);
    // La CLASE de documento sí, que es lo que dice dónde mirar.
    expect(error.identifierType).toBe('CEDULA');
  });

  it('PA-044 registers the merge codes in the frozen catalogue', () => {
    // El `code` es contrato público: renombrarlo rompe clientes, y por eso el
    // catálogo se mantiene a mano y esta prueba existe.
    for (const code of [
      'MERGE_INTO_SELF',
      'MERGE_NOT_FOUND',
      'MERGE_UNDO_CONFLICT',
      'PATIENT_ALREADY_MERGED',
    ]) {
      expect(DOMAIN_ERROR_CODES).toContain(code);
    }
  });

  it('PA-064 retires MERGE_REASON_REQUIRED: merging and undoing ask no reason', () => {
    expect(DOMAIN_ERROR_CODES).not.toContain('MERGE_REASON_REQUIRED');
  });
});

describe('el cierre de un grupo prioritario', () => {
  it('PA-037 answers PRIORITY_GROUP_ALREADY_CLOSED as a conflict, without naming the group', () => {
    const error = new PriorityGroupAlreadyClosedError();

    expect(error.code).toBe('PRIORITY_GROUP_ALREADY_CLOSED');
    expect(error).toBeInstanceOf(ConflictError); // 409
    expect(error.userTitle).toBe(
      'Ese registro ya estaba cerrado. Se conserva el primer cierre',
    );
    expect(DOMAIN_ERROR_CODES).toContain('PRIORITY_GROUP_ALREADY_CLOSED');
  });
});

describe('la identidad de género por debajo de la edad del instructivo', () => {
  it('PA-071 answers GENDER_IDENTITY_BELOW_MINIMUM_AGE as a 422 on the gender identity field', () => {
    const error = new GenderIdentityBelowMinimumAgeError();

    expect(error.code).toBe('GENDER_IDENTITY_BELOW_MINIMUM_AGE');
    expect(error).toBeInstanceOf(ValidationError); // 422
    expect(error.userTitle).toBe(
      'La identidad de género sólo se registra desde los 10 años de edad',
    );
    expect(error.fieldErrors?.[0]?.field).toBe('genderIdentityConceptId');
    expect(DOMAIN_ERROR_CODES).toContain('GENDER_IDENTITY_BELOW_MINIMUM_AGE');
  });
});

describe('PA-084 el alta mínima', () => {
  it('PA-084 answers PATIENT_MINIMAL_REGISTRATION_ONLY as a 403 naming the fields, never their values', () => {
    const error = new MinimalRegistrationOnlyError(['phone', 'ethnicityConceptId']); // prettier-ignore

    expect(error.code).toBe('PATIENT_MINIMAL_REGISTRATION_ONLY');
    expect(error).toBeInstanceOf(ForbiddenError); // 403
    expect(error.userTitle).toBe(
      'Con su permiso solo se registran los nombres, el documento, el sexo y la fecha de nacimiento. El resto lo completa recepción',
    );
    expect(error.params).toEqual({ fields: 'phone, ethnicityConceptId' });
    expect(DOMAIN_ERROR_CODES).toContain(error.code);
  });
});

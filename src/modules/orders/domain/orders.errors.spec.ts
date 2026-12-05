import { describe, expect, it } from 'vitest';

import { DOMAIN_ERROR_CODES } from '../../../shared/domain/errors/error-catalogue';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

import {
  CriticalNoticeEditedConcurrentlyError,
  CriticalNoticeNoAnswerStaysError,
  CriticalNoticeNotFoundError,
  CriticalNoticeOfAnotherUserError,
  CriticalNoticeTimeInvalidError,
  CriticalReadBackRequiredError,
  ExamCategoryMismatchError,
  ExamNotOrderableError,
  OrderEncounterNotFoundError,
  OrderDraftOfAnotherPractitionerError,
  OrderIssuerNotLicensedError,
  OrderNotDiscardedError,
  OrderNotDraftError,
  OrderNotIssuedError,
  OrderOfAnotherPractitionerError,
  OrderEncounterNotOpenError,
  OrderItemNotMatchableError,
  OrderItemHasResultsError,
  OrderItemNotPendingError,
  OrderNotFoundError,
  OrderPatientNotFoundError,
  ReportAlreadyCorrectedError,
  ResultAlreadyReportedError,
  CriticalNoticeCallerIncompleteError,
  CriticalNoticeCallerNotFoundError,
  ReportNotCorrectableError,
  ReportNotFoundError,
  ResultAlreadyMatchedError,
  ResultAnalyteUnknownError,
  ResultChartUnmatchedError,
  ResultFlagIsDerivedError,
  ResultNotCriticalError,
  ReportCorrectionIncompleteError,
  ReportIssuedInFutureError,
  ResultNotFoundError,
  ResultSupersededError,
  ResultValueNotAllowedError,
  ResultValueTypeMismatchError,
} from './orders.errors';

/**
 * The error contract: a stable code, the CATEGORY that decides the HTTP status,
 * and a sentence the user can act on.
 *
 * The status is asserted through the category because the mapping lives in
 * `problem-details.filter.ts` — `ValidationError` is 422 there, `ConflictError`
 * 409 and `NotFoundError` 404.
 */
const EVERY_ERROR: readonly DomainError[] = [
  new OrderNotFoundError(),
  new OrderEncounterNotFoundError(),
  new ReportNotFoundError(),
  new ExamNotOrderableError(),
  new OrderEncounterNotOpenError('COMPLETED'),
  new OrderItemNotPendingError(),
  new OrderItemHasResultsError(),
  new OrderNotDraftError(),
  new OrderNotDiscardedError(),
  new OrderNotIssuedError(),
  new OrderDraftOfAnotherPractitionerError(),
  new OrderIssuerNotLicensedError(),
  new ExamCategoryMismatchError(),
  new ReportAlreadyCorrectedError(),
  new ResultAlreadyReportedError(),
  new CriticalNoticeCallerIncompleteError(),
  new CriticalNoticeCallerNotFoundError(),
  new ReportNotCorrectableError('CANCELLED'),
  new ResultAnalyteUnknownError(),
  new ResultValueTypeMismatchError('HB', 'NUMERIC'),
  new ResultValueTypeMismatchError('EMO-NITRITOS', 'CODED'),
  new ResultValueTypeMismatchError('CULTIVO', 'TEXT'),
  new ResultValueNotAllowedError('EMO-NITRITOS', ['Negativo', 'Positivo']),
  new ResultFlagIsDerivedError(),
  new ResultChartUnmatchedError(),
  new OrderPatientNotFoundError(),
  new ResultNotFoundError(),
  new ResultAlreadyMatchedError(),
  new OrderItemNotMatchableError(),
  new ResultNotCriticalError(),
  new CriticalNoticeTimeInvalidError(),
  new ResultSupersededError(),
  new CriticalReadBackRequiredError(),
  new CriticalNoticeNotFoundError(),
  new ReportIssuedInFutureError(),
  new ReportCorrectionIncompleteError(['Glucosa en ayunas']),
];

describe('el contrato de errores de las órdenes', () => {
  it('ORD-090 declara todos sus códigos en el catálogo congelado', () => {
    for (const error of EVERY_ERROR) {
      expect(
        DOMAIN_ERROR_CODES,
        `${error.code} no está en el catálogo`,
      ).toContain(error.code);
    }
  });

  it('ORD-024 no deja viajar ningún valor de laboratorio ni dato del paciente', () => {
    /**
     * Estas frases llegan a un log y a una captura de soporte. Lo que aquí se
     * filtraría es un resultado de laboratorio, que es lo que querrían leer un
     * empleador o una aseguradora.
     *
     * ⚠️ EL CÓDIGO DEL ANALITO SÍ PUEDE APARECER en `params` —`HB`, `GLU`— y no
     * es dato del paciente: es metadato de catálogo. Lo prohibido es un
     * NÚMERO, que es la lectura.
     */
    for (const error of EVERY_ERROR) {
      const sentences = [error.userTitle ?? '', ...(error.fieldErrors ?? []).map((f) => f.message)].join(' '); // prettier-ignore
      expect(sentences, error.code).not.toMatch(/\d+[,.]\d+/);
      expect(Object.values(error.params).join(' '), error.code).not.toMatch(
        /\d+[,.]\d+/,
      );
    }
  });

  it('ORD-192 responde 403 ORDER_ISSUER_NOT_LICENSED y nombra lo que falta y qué hacer', () => {
    const error = new OrderIssuerNotLicensedError();
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.code).toBe('ORDER_ISSUER_NOT_LICENSED');
    expect(error.userTitle).toContain('registro ACESS');
    expect(error.userTitle).toContain('fecha de caducidad');
    expect(error.userTitle).toContain('administración');
  });

  it('ORD-009 responde lo mismo para «no existe» y para «es de otra sede»', () => {
    // Distinguirlas confirmaría órdenes ajenas a quien prueba identificadores
    // de uno en uno. Es la línea de `ENCOUNTER_NOT_FOUND`.
    const order = new OrderNotFoundError();
    expect(order).toBeInstanceOf(NotFoundError);
    expect(order.userTitle).toContain('sedes a las que usted tiene acceso');
  });

  it('ORD-003 rechaza la orden entera y señala el campo de los exámenes', () => {
    const error = new ExamNotOrderableError();
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fieldErrors?.[0]?.field).toBe('items');
  });

  it('ORD-097 rechaza la orden entera y señala el campo de los exámenes', () => {
    const error = new ExamCategoryMismatchError();
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fieldErrors?.[0]?.field).toBe('items');
    expect(error.userTitle).toContain('tipo de la orden');
  });

  it('ORD-096 y ORD-100 son conflictos de estado: borrador y emitida', () => {
    expect(new OrderNotDraftError()).toBeInstanceOf(ConflictError);
    expect(new OrderNotIssuedError()).toBeInstanceOf(ConflictError);
  });

  it('ORD-116 recuperar lo que no está descartado es un conflicto de estado, con su código y su frase', () => {
    const error = new OrderNotDiscardedError();
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe('ORDER_NOT_DISCARDED');
    expect(error.userTitle).toBe(
      'Esa orden ya no está descartada: se recuperó o nunca se descartó. Actualice la pantalla',
    );
  });

  it('ORD-118 corregir una orden que firma otro es un 403, con su código y una frase que da la salida', () => {
    const error = new OrderOfAnotherPractitionerError();
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.code).toBe('ORDER_OF_ANOTHER_PRACTITIONER');
    expect(DOMAIN_ERROR_CODES).toContain('ORDER_OF_ANOTHER_PRACTITIONER');
    expect(error.userTitle).toBe(
      'Esta orden la firma otro profesional y sólo él puede corregirla. Puede anular sus exámenes y pedirlos en una orden suya',
    );
  });

  it('ORD-131 anular un examen con resultados es un 409 con la salida dicha', () => {
    const error = new OrderItemHasResultsError();
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe('ORDER_ITEM_HAS_RESULTS');
    expect(error.userTitle).toBe(
      'Este examen ya tiene resultados y no se anula. Edite el informe o pídalo de nuevo',
    );
  });

  it('ORD-170 el informe que repite una determinación vigente es un 409 que manda corregir', () => {
    const error = new ResultAlreadyReportedError();
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe('RESULT_ALREADY_REPORTED');
    expect(error.userTitle).toBe(
      'Esa determinación ya tiene un valor en un informe vigente de esta orden. Use la corrección del informe vigente',
    );
  });

  it('ORD-175 quien llamó incompleto o de otra sede es un 422 que señala su campo', () => {
    const incomplete = new CriticalNoticeCallerIncompleteError();
    expect(incomplete).toBeInstanceOf(ValidationError);
    expect(incomplete.code).toBe('CRITICAL_NOTICE_CALLER_INCOMPLETE');
    expect(incomplete.fieldErrors?.[0]?.field).toBe('callerName');
    expect(incomplete.userTitle).toBe('Escriba el nombre y el apellido de quien hizo la llamada, o elíjalo de la lista'); // prettier-ignore
    const foreign = new CriticalNoticeCallerNotFoundError();
    expect(foreign).toBeInstanceOf(ValidationError);
    expect(foreign.code).toBe('CRITICAL_NOTICE_CALLER_NOT_FOUND');
    expect(foreign.fieldErrors?.[0]?.field).toBe('callerUserId');
    expect(foreign.userTitle).toBe('Esa persona no aparece entre las cuentas de esta sede. Elija otra o escriba su nombre'); // prettier-ignore
  });

  it('ORD-005 y ORD-008 son conflictos de estado, no de contenido', () => {
    // 409 y no 422: lo enviado es correcto, y lo que lo impide es el estado.
    expect(new OrderEncounterNotOpenError('COMPLETED')).toBeInstanceOf(
      ConflictError,
    );
    expect(new OrderItemNotPendingError()).toBeInstanceOf(ConflictError);
    expect(new ReportAlreadyCorrectedError()).toBeInstanceOf(ConflictError);
    expect(new ReportNotCorrectableError('CANCELLED')).toBeInstanceOf(
      ConflictError,
    );
    // ORD-119. A partial is edited now: the sentence names only the annulled.
    expect(new ReportNotCorrectableError('CANCELLED').userTitle).toBe(
      'Un informe anulado no se edita: ya no afirma nada. Registre uno nuevo',
    );
  });

  it('ORD-035 dice que la marca la calcula el sistema y señala el campo enviado', () => {
    const error = new ResultFlagIsDerivedError();
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fieldErrors?.[0]?.field).toBe('results.abnormalFlag');
    expect(error.userTitle).toContain('la calcula el sistema');
  });

  it('ORD-032 dice qué hacer según el tipo que declara la determinación', () => {
    // Quien lo lee está transcribiendo un informe impreso: «el valor no
    // corresponde al tipo» no le dice qué corregir.
    expect(new ResultValueTypeMismatchError('HB', 'NUMERIC').userTitle).toContain('número'); // prettier-ignore
    expect(new ResultValueTypeMismatchError('EMO-NITRITOS', 'CODED').userTitle).toContain('opciones'); // prettier-ignore
    expect(new ResultValueTypeMismatchError('CULTIVO', 'TEXT').userTitle).toContain('texto'); // prettier-ignore
    // Un tipo que el catálogo aún no conoce no puede dejar al usuario sin frase.
    expect(
      new ResultValueTypeMismatchError('X', 'RATIO').userTitle,
    ).toBeTruthy();
  });

  it('ORD-120 editar un aviso que no es de ese valor es un 404, con su código y una frase que da la salida', () => {
    const error = new CriticalNoticeNotFoundError();
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.code).toBe('CRITICAL_NOTICE_NOT_FOUND');
    expect(DOMAIN_ERROR_CODES).toContain('CRITICAL_NOTICE_NOT_FOUND');
    expect(error.userTitle).toBe(
      'Ese aviso no es de este valor. Actualice el informe y edítelo desde allí',
    );
  });

  it('ORD-120 editar el aviso que dio otra persona es un 403, con su código y una frase que da la salida', () => {
    const error = new CriticalNoticeOfAnotherUserError();
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error.code).toBe('CRITICAL_NOTICE_OF_ANOTHER_USER');
    expect(DOMAIN_ERROR_CODES).toContain('CRITICAL_NOTICE_OF_ANOTHER_USER');
    expect(error.userTitle).toBe(
      'Este aviso lo dio otra persona y sólo ella puede editarlo. Si usted volvió a llamar, registre un aviso nuevo',
    );
  });

  it('ORD-120 pasar a «avisado» un «no contestó» por edición es un 409, con su código y su frase', () => {
    const error = new CriticalNoticeNoAnswerStaysError();
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe('CRITICAL_NOTICE_NO_ANSWER_STAYS');
    expect(DOMAIN_ERROR_CODES).toContain('CRITICAL_NOTICE_NO_ANSWER_STAYS');
    expect(error.userTitle).toBe(
      'Una llamada posterior que sí contestan es un aviso nuevo: regístrelo',
    );
  });

  it('ORD-120 editar sobre una versión del aviso que ya no es la vigente es un 409, con su código y su frase', () => {
    const error = new CriticalNoticeEditedConcurrentlyError();
    expect(error).toBeInstanceOf(ConflictError);
    expect(error.code).toBe('CRITICAL_NOTICE_EDITED_CONCURRENTLY');
    expect(DOMAIN_ERROR_CODES).toContain('CRITICAL_NOTICE_EDITED_CONCURRENTLY');
    expect(error.userTitle).toBe(
      'Otra persona acaba de editar este aviso; recárguelo',
    );
  });

  it('ORD-043 dice qué hacer al que trabaja la cola de resultados sin orden', () => {
    // 404 y 409 y 422, y cada uno por su razón: no está, alguien se te
    // adelantó, o la línea que elegiste no es de esta orden.
    expect(new ResultNotFoundError()).toBeInstanceOf(NotFoundError);
    expect(new ResultNotFoundError().userTitle).toContain(
      'sedes a las que usted tiene acceso',
    );

    expect(new ResultAlreadyMatchedError()).toBeInstanceOf(ConflictError);
    expect(new ResultAlreadyMatchedError().userTitle).toContain('ya está emparejado'); // prettier-ignore

    const line = new OrderItemNotMatchableError();
    expect(line).toBeInstanceOf(ValidationError);
    expect(line.fieldErrors?.[0]?.field).toBe('orderItemId');
    expect(line.userTitle).toContain('Elija una línea de esta orden');
  });

  it('ORD-062 rechaza el aviso de un valor que no es crítico y el de un instante imposible', () => {
    // 422 los dos: la petición se entiende, lo que afirma no puede ser.
    const notCritical = new ResultNotCriticalError();
    expect(notCritical).toBeInstanceOf(ValidationError);
    expect(notCritical.code).toBe('RESULT_NOT_CRITICAL');
    expect(notCritical.userTitle).toContain('no es un valor crítico');

    const time = new CriticalNoticeTimeInvalidError();
    expect(time).toBeInstanceOf(ValidationError);
    expect(time.code).toBe('CRITICAL_NOTICE_TIME_INVALID');
    expect(time.fieldErrors?.[0]?.field).toBe('notifiedAt');
    expect(time.userTitle).toContain('no puede ser futura');
  });

  it('ORD-066 pide el read-back y dice qué hacer si nadie contestó', () => {
    const error = new CriticalReadBackRequiredError();
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.fieldErrors?.[0]?.field).toBe('readBack');
    expect(error.userTitle).toContain('llamada sin respuesta');
  });

  it('ORD-062 un valor ya corregido manda a trabajar el vigente', () => {
    const error = new ResultSupersededError();
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe('RESULT_SUPERSEDED');
    expect(error.userTitle).toContain('informe vigente');
  });

  it('ORD-055 pide que la corrección traiga también lo que no cambia', () => {
    const error = new ReportCorrectionIncompleteError(['Glucosa en ayunas']);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe('REPORT_CORRECTION_INCOMPLETE');
    expect(error.userTitle).toContain('Escriba también las que no cambian');
    // Dice CUÁL falta: en un panel largo, la cuenta sola no sirve.
    expect(error.fieldErrors).toEqual([
      expect.objectContaining({
        field: 'results',
        message: 'Falta: Glucosa en ayunas',
      }),
    ]);
  });

  it('ORD-080 manda buscar a la persona antes de registrarla, nunca dice que se creará sola', () => {
    const error = new ResultChartUnmatchedError();
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.userTitle).toContain('Busque a la persona en Pacientes');
    expect(error.userTitle).toContain('antes de registrarla');
  });

  it('ORD-189 una ficha elegida que no existe es 404 y manda a buscar de nuevo, sin ofrecer registrarla', () => {
    const error = new OrderPatientNotFoundError();
    expect(error).toBeInstanceOf(NotFoundError);
    expect(error.code).toBe('ORDER_PATIENT_NOT_FOUND');
    expect(error.userTitle).toContain('Búsquela de nuevo');
    expect(error.userTitle).not.toContain('registr');
  });
});

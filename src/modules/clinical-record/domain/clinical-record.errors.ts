import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

/**
 * The refusals of the patient's background: allergies, «sin alergias
 * conocidas» and history entries (EN-080 to EN-087, EN-224 to EN-226,
 * EN-323, EN-324). Moved from `encounter` with their codes and sentences
 * untouched (BA-3): the `code` is a public contract.
 *
 * Two refusals are shared with `encounter` and live in `shared`, re-exported
 * here so the use cases name them as their own.
 */
export { PatientChartNotOpenError } from '../../../shared/domain/errors/patient-chart.errors';
export { ConceptWrongCatalogueError } from '../../../shared/domain/errors/catalog-reference.errors';

/**
 * EN-082. The allergy named is not on this chart, nor on any chart it
 * absorbed.
 *
 * ONE ANSWER FOR «NO EXISTE» AND FOR «ES DE OTRA FICHA», the line
 * `ENCOUNTER_NOT_FOUND` already took: telling them apart would confirm, one
 * guess at a time, that a given identifier is an allergy of somebody else's
 * chart — and «esta persona tiene una alergia registrada» is clinical
 * information about a patient the caller may hold nothing on.
 *
 * ⚠️ AND THE LOOKUP THAT PRODUCES IT GOES THROUGH THE CHART SCOPE. An allergy
 * written on an absorbed chart IS refutable from the survivor: after a merge
 * there is one person, and a 404 there would tell a doctor that the penicillin
 * allergy on their screen does not exist.
 */
export class PatientAllergyNotFoundError extends NotFoundError {
  readonly code = 'PATIENT_ALLERGY_NOT_FOUND';
  override readonly userTitle =
    'Esa alergia no consta en la historia de este paciente. Actualice la lista';

  constructor() {
    super('Allergy not found within the chart scope');
  }
}

/**
 * EN-082. The allergy had already been ruled out.
 *
 * ⚠️ NOT TREATED AS IDEMPOTENT, AND THAT IS THE REQUIREMENT. Accepting the
 * second refutation would overwrite `refuted_at` and `refuted_notes` with
 * today's date and today's reason — and who ruled an allergy out and why is
 * «información clínica por derecho propio», which is the entire argument for
 * marking instead of deleting. Silently replacing it deletes it in slow
 * motion.
 *
 * 409 AND NOT 422: the request is well formed and the allergy exists. What
 * refuses it is the state a colleague left it in.
 */
export class AllergyAlreadyRefutedError extends ConflictError {
  readonly code = 'ALLERGY_ALREADY_REFUTED';
  override readonly userTitle =
    'Esa alergia ya está descartada. Si se descartó por error, reactívela';

  constructor() {
    super('Allergy has already been refuted');
  }
}

/**
 * EN-323. Someone who does not prescribe recorded an allergy or «sin alergias
 * conocidas» without saying who said it. FHIR's *asserter*: whether the patient
 * or a companion said it is the error the listening gets wrong one time in ten.
 */
export class AllergyInformantRequiredError extends ValidationError {
  readonly code = 'ALLERGY_INFORMANT_REQUIRED';
  override readonly userTitle =
    'Diga quién lo dijo: el paciente o un acompañante';
  override readonly fieldErrors = [
    {
      field: 'informant',
      code: 'ALLERGY_INFORMANT_REQUIRED',
      message: 'Elija si lo dijo el paciente o un acompañante',
    },
  ];

  constructor() {
    super('An unconfirmed allergy record names who said it');
  }
}

/**
 * EN-325. Confirming what is already confirmed. Not idempotent: the second
 * would have to choose whose confirmation stands.
 */
export class AllergyAlreadyConfirmedError extends ConflictError {
  readonly code = 'ALLERGY_ALREADY_CONFIRMED';
  override readonly userTitle = 'Ya está confirmada';

  constructor() {
    super('Allergy record is already confirmed');
  }
}

/**
 * EN-226, D-140.3. «Descartar estas y afirmar» named an allergy of HIGH
 * criticality. Those are ruled out one by one, each with its reason
 * (`REFUTATION_REASON_REQUIRED`), never as the side effect of asserting
 * «sin alergias conocidas». 409: the request is well formed and what refuses
 * it is what the chart holds; nothing is ruled out.
 */
export class AllergyRefutedAloneError extends ConflictError {
  readonly code = 'ALLERGY_REFUTED_ALONE';
  override readonly userTitle =
    'Las alergias de criticidad alta se descartan una a una, con su motivo. Descártelas antes de afirmar';

  constructor() {
    super('A high-criticality allergy cannot be refuted in bulk');
  }
}

/**
 * EN-087. «Sin alergias conocidas» over a chart that has allergies on it.
 *
 * ⚠️ REFUSED AND NOT MERGED INTO A WARNING. The two statements cannot both be
 * on one chart: whoever reads «sin alergias conocidas» stops reading the list,
 * which is the whole reason the band says it at all. What the caller has to do
 * is refute the allergies that are no longer valid — since EN-226 in the same
 * step, naming each one (`…/none-known/refuting-active`): the list on the
 * screen is the clinical judgement, never a side effect of ticking a box.
 *
 * 409 AND NOT 422: the request is well formed and the chart exists. What
 * refuses it is what is already written on the record.
 *
 * ⚠️ RAISED HERE *AND* GUARDED BY `trg_patient_allergy_absence_empty_chart`.
 * The service can only see the state it read; two simultaneous requests —
 * recording an allergy and asserting there are none — both read a chart that
 * stops being true a millisecond later. Only the database arbitrates that, and
 * only this class turns it into a sentence somebody can act on.
 */
export class ChartHasAllergiesError extends ConflictError {
  readonly code = 'CHART_HAS_ALLERGIES';
  override readonly userTitle =
    'Esta ficha tiene alergias activas. Descártelas antes de afirmar que no hay ninguna';

  constructor() {
    super('Cannot assert no known allergies on a chart with active allergies');
  }
}

/**
 * EN-226. «Retirar» a «sin alergias conocidas» when the chart has none
 * standing: somebody retracted it a moment ago, or an allergy recorded since
 * already made it stop counting. 409, and the way out is to reload.
 */
export class NoKnownAllergiesNotStandingError extends ConflictError {
  readonly code = 'NO_KNOWN_ALLERGIES_NOT_STANDING';
  override readonly userTitle =
    'Esta ficha ya no tiene «Sin alergias conocidas» vigente. Actualice la ficha';

  constructor() {
    super('The chart has no standing no-known-allergies assertion');
  }
}

/**
 * EN-224. «Reactivar» an allergy that is not ruled out. 409: the allergy
 * exists and the request is well formed; what refuses it is its state, which
 * a colleague may have changed a moment ago.
 */
export class AllergyNotRefutedError extends ConflictError {
  readonly code = 'ALLERGY_NOT_REFUTED';
  override readonly userTitle =
    'Esa alergia no está descartada: sigue activa. Actualice la lista';

  constructor() {
    super('Allergy is not refuted');
  }
}

/**
 * EN-085. The history entry is on neither this chart nor one it absorbed.
 * One answer for «no existe» and «es de otra ficha», the line
 * `PATIENT_ALLERGY_NOT_FOUND` already took.
 */
export class PatientHistoryNotFoundError extends NotFoundError {
  readonly code = 'PATIENT_HISTORY_NOT_FOUND';
  override readonly userTitle =
    'Ese antecedente no consta en la historia de este paciente. Actualice la lista';

  constructor() {
    super('History entry not found within the chart scope');
  }
}

/**
 * EN-318 (D-361 §4). The history is read where the person is cared for: the
 * caller holds the permission only at sites where this patient has neither an
 * appointment nor an attention.
 *
 * 403 AND NOT 404: the chart itself is the network's (`GET /patients/:id` is
 * global), so saying it exists reveals nothing; what is missing is a care
 * relationship at the caller's sites. The allergies are not refused this way:
 * they are read network-wide, for the patient's safety.
 */
export class PatientHistoryOutOfScopeError extends ForbiddenError {
  readonly code = 'PATIENT_HISTORY_OUT_OF_SCOPE';
  override readonly userTitle =
    'Los antecedentes se ven en las sedes donde el paciente tiene cita o atención';

  constructor() {
    super('Patient has no appointment or attention at the caller sites');
  }
}

/**
 * EN-085. The entry had already been ruled out. NOT idempotent, for the
 * reason `ALLERGY_ALREADY_REFUTED` gives: a second refutation would overwrite
 * who ruled it out and why.
 */
export class HistoryAlreadyRefutedError extends ConflictError {
  readonly code = 'HISTORY_ALREADY_REFUTED';
  override readonly userTitle =
    'Ese antecedente ya está descartado. Si se descartó por error, reactívelo';

  constructor() {
    super('History entry has already been refuted');
  }
}

/** EN-224. The same as `ALLERGY_NOT_REFUTED`, for a history entry. */
export class HistoryNotRefutedError extends ConflictError {
  readonly code = 'HISTORY_NOT_REFUTED';
  override readonly userTitle =
    'Ese antecedente no está descartado: sigue activo. Actualice la lista';

  constructor() {
    super('History entry is not refuted');
  }
}

/**
 * EN-224, D-140.1. An allergy of HIGH criticality was ruled out without a
 * reason. Back from its retirement with a narrower rule: any other allergy is
 * ruled out without one (D-126.2), but this one is the anaphylaxis, and a
 * refutation nobody can weigh is the risk to the patient D-126.4 excepts.
 *
 * RAISED BY THE ADAPTER UNDER THE ROW LOCK, where the criticality is the one
 * that stands: a colleague may have just raised it from «baja» to «alta».
 * 422 with the field named: the way out is to choose a reason.
 */
export class RefutationReasonRequiredError extends ValidationError {
  readonly code = 'REFUTATION_REASON_REQUIRED';
  override readonly userTitle =
    'Elija por qué se descarta: es una alergia de criticidad alta';
  override readonly fieldErrors = [
    {
      field: 'notes',
      code: 'REFUTATION_REASON_REQUIRED',
      message: 'Elija un motivo para descartar una alergia de criticidad alta',
    },
  ];

  constructor() {
    super('Refuting a high-criticality allergy requires a reason');
  }
}

/**
 * AS-200. The chart whose history was asked for does not exist or was
 * absorbed by a merge: its history is read from the survivor. Same answer for
 * both, so an identifier that names nothing reveals nothing (PA-024).
 * Moved from `assistant.errors.ts` with the history (A11, second cut).
 */
export class ClinicalHistoryChartNotOpenError extends ConflictError {
  readonly code = 'CLINICAL_HISTORY_CHART_NOT_OPEN';
  override readonly userTitle =
    'Ese paciente no tiene historia clínica abierta: si se unificó con otra ficha, ábrala desde la ficha que quedó';

  constructor() {
    super('Patient chart does not exist or was absorbed by a merge');
  }
}

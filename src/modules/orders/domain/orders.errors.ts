import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../../shared/domain/errors/domain-error';

/**
 * What can go wrong ordering an exam and receiving its result, in business
 * terms.
 *
 * No HTTP here: the CATEGORY decides the status in `problem-details.filter.ts`,
 * which is what lets these same rules run from an import script the day a
 * laboratory finally publishes an API.
 *
 * ⚠️ NOT ONE OF THESE MESSAGES NAMES THE PATIENT OR THE VALUE (ORD-024). No
 * name, no document, no analyte reading, no diagnosis. These sentences reach
 * logs and support screenshots, and here the datum that would leak is a
 * laboratory result — which is what an employer or an insurer would want.
 *
 * NOT DECLARED HERE, on purpose: `CATALOG_CONCEPT_NOT_FOUND` and
 * `CATALOG_CONCEPT_NOT_IN_FORCE`. Both live in `shared/domain/errors` PRECISELY
 * so that more than one module can answer them with the same `code`, and the
 * `code` is a public contract: which module emitted it must not change the
 * string a client branches on.
 */

/**
 * ORD-009. The order does not exist — or belongs to a site outside the
 * caller's scope.
 *
 * ONE ANSWER FOR BOTH, and it is the requirement rather than a convenience:
 * telling them apart would confirm orders of other sites to whoever guesses
 * identifiers, one at a time. `ENCOUNTER_NOT_FOUND` and
 * `AGENDA_ENTRY_NOT_FOUND` take the same line for the same reason.
 */
export class OrderNotFoundError extends NotFoundError {
  readonly code = 'ORDER_NOT_FOUND';
  override readonly userTitle =
    'Esa orden no existe en las sedes a las que usted tiene acceso. Actualice la lista';

  constructor() {
    super('Service order not found within the caller site scope');
  }
}

/**
 * ORD-001, ORD-090. The attention the order would hang off does not exist — or
 * belongs to a site outside the caller's scope.
 *
 * ⚠️ IT IS NOT `ENCOUNTER_NOT_FOUND`, AND THE DIFFERENCE IS THE MODULE
 * BOUNDARY. That code belongs to `encounter`, whose error classes this module
 * must not import (`sin-imports-entre-modulos`), and a second class declaring
 * the same string fails `error-catalogue.spec.ts` on the spot. The SENTENCE is
 * deliberately the same one, because what the person in front of the patient
 * has to do is the same.
 */
export class OrderEncounterNotFoundError extends NotFoundError {
  readonly code = 'ORDER_ENCOUNTER_NOT_FOUND';
  override readonly userTitle =
    'Esa atención no existe en las sedes a las que usted tiene acceso. Actualice la lista';

  constructor() {
    super('Encounter not found within the caller site scope');
  }
}

/** ORD-051. The report does not exist, or is out of scope. Same silence. */
export class ReportNotFoundError extends NotFoundError {
  readonly code = 'REPORT_NOT_FOUND';
  override readonly userTitle =
    'Ese informe no existe en las sedes a las que usted tiene acceso. Actualice la lista';

  constructor() {
    super('Diagnostic report not found within the caller site scope');
  }
}

/**
 * ORD-003. The orderable does not exist, or the clinic disabled it.
 *
 * ⚠️ IT REFUSES THE WHOLE ORDER AND NOT THE LINE, which is the requirement. A
 * request for five exams that quietly stores four is a request in which nobody
 * notices which one is missing — and the one missing is the one nobody chases.
 *
 * ONE CODE FOR «no existe» AND «está deshabilitado»: what the caller does next
 * is identical — pick from the list — and the second answer would turn the
 * endpoint into an oracle of the catalogue, walked by trying identifiers.
 *
 * A retired code is DISABLED, never deleted (IHE LCSD): there are historical
 * orders referencing it. So «deshabilitado» is a permanent, ordinary state of
 * this catalogue and not an anomaly.
 */
export class ExamNotOrderableError extends ValidationError {
  readonly code = 'EXAM_NOT_ORDERABLE';
  override readonly userTitle =
    'Ese examen ya no se puede pedir. Elíjalo de la lista de exámenes disponibles';

  constructor() {
    super('Exam definition does not exist or is not active', {}, [
      {
        field: 'items',
        code: 'EXAM_NOT_ORDERABLE',
        message: 'Elija un examen de la lista vigente',
      },
    ]);
  }
}

/**
 * ORD-005. The attention no longer admits new clinical content.
 *
 * 409 AND NOT 422: nothing sent is wrong. The attention was closed, interrupted
 * or annulled, and what the caller does next is open another one — which the
 * message says.
 *
 * ⚠️ IT IS NOT `ENCOUNTER_ALREADY_CLOSED`, AND THE DIFFERENCE IS THE MODULE
 * BOUNDARY, not a nuance. That code belongs to `encounter`, whose error classes
 * this module MUST NOT import (`sin-imports-entre-modulos`), and a second class
 * declaring the same string would fail `error-catalogue.spec.ts` on the spot —
 * two errors answering one code is two situations a client cannot tell apart.
 */
export class OrderEncounterNotOpenError extends ConflictError {
  readonly code = 'ORDER_ENCOUNTER_NOT_OPEN';
  override readonly userTitle =
    'Esa atención ya no admite registrar exámenes. Abra una atención nueva para pedirlos';

  constructor(status: string) {
    super(`Encounter in status ${status} does not admit new orders`, {
      status,
    });
  }
}

/**
 * ORD-008. The line is already completed or already cancelled.
 *
 * 409: the request is well formed and the state refuses it. Cancelling a line
 * whose result already arrived would take a real observation out of the
 * worklist while leaving the observation itself in the chart.
 */
export class OrderItemNotPendingError extends ConflictError {
  readonly code = 'ORDER_ITEM_NOT_PENDING';
  override readonly userTitle =
    'Esa línea de la orden ya no está pendiente: su resultado llegó o ya se anuló';

  constructor() {
    super('The order item is neither REQUESTED nor IN_PROGRESS');
  }
}

/**
 * ORD-131 (D-139.1). The exam already has some result, even if it still waits
 * for others: cancelling it would leave its values under a cancelled line and
 * out of the attention's summary. The report is edited (ORD-119) or the exam
 * is asked for again.
 */
export class OrderItemHasResultsError extends ConflictError {
  readonly code = 'ORDER_ITEM_HAS_RESULTS';
  override readonly userTitle =
    'Este examen ya tiene resultados y no se anula. Edite el informe o pídalo de nuevo';

  constructor() {
    super('The order item already has results');
  }
}

/**
 * ORD-096, ORD-098, ORD-099. The order is no longer a draft.
 *
 * 409: nothing sent is wrong. Somebody issued or discarded it — in another tab,
 * or a second click — and an issued order is corrected by cancelling its lines
 * (ORD-007), never by rewriting it.
 */
export class OrderNotDraftError extends ConflictError {
  readonly code = 'ORDER_NOT_DRAFT';
  override readonly userTitle =
    'Esa orden ya no es un borrador: se emitió o se descartó. Actualice la pantalla';

  constructor() {
    super('The service order is not a DRAFT');
  }
}

/**
 * ORD-116. Undoing a discard of an order that is not discarded.
 *
 * 409: nothing sent is wrong. It was already restored — a second «Deshacer»,
 * another tab — or it never was discarded, and an issued order never goes
 * back to a draft.
 */
export class OrderNotDiscardedError extends ConflictError {
  readonly code = 'ORDER_NOT_DISCARDED';
  override readonly userTitle =
    'Esa orden ya no está descartada: se recuperó o nunca se descartó. Actualice la pantalla';

  constructor() {
    super('The service order is not DISCARDED');
  }
}

/**
 * ORD-192, ST-002, REQ-041, D-437 §1. Whoever issues the order holds no ACESS
 * registration in force on the day of issue: no number, no expiry date, or a
 * date that has passed.
 *
 * A CODE OF ITS OWN and not `PRACTITIONER_NOT_LICENSED`,
 * `PRESCRIBER_NOT_LICENSED` or `CERTIFIER_NOT_LICENSED`: those belong to other
 * modules, no module imports another, and the catalogue admits a code in one
 * class only. Checked at the instant of issue: a registration that lapses on
 * Tuesday stops enabling on Wednesday without anybody touching a row.
 *
 * Also refuses «Corregir» an issued order (ORD-193, D-440): its draft could
 * not be issued, so its exams are not cancelled.
 *
 * NO DATE AND NO REGISTRATION NUMBER in the message: it reaches the logs.
 */
export class OrderIssuerNotLicensedError extends ForbiddenError {
  readonly code = 'ORDER_ISSUER_NOT_LICENSED';
  override readonly userTitle =
    'Su registro ACESS no está vigente o le falta la fecha de caducidad, así que no puede emitir órdenes de exámenes. Actualícelo con administración';

  constructor() {
    super('Order issuer holds no ACESS registration in force');
  }
}

/**
 * ORD-103 (D-123). A draft is corrected, issued or discarded only by the
 * professional the order is signed by — as a receta draft only by its
 * prescriber (PR-100): a colleague's issue would put an order under
 * somebody else's name.
 */
export class OrderDraftOfAnotherPractitionerError extends ForbiddenError {
  readonly code = 'ORDER_DRAFT_OF_ANOTHER_PRACTITIONER';
  override readonly userTitle =
    'Esta orden la firma otro profesional y sólo él puede corregirla, emitirla o descartarla';

  constructor() {
    super('The draft order is signed by another practitioner');
  }
}

/**
 * ORD-118. Correcting an issued order signed by another practitioner.
 *
 * DISTINCT FROM `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER` because the way out
 * differs: a colleague's draft is left alone, while a colleague's issued order
 * can have its exams cancelled (ORD-007, open to anybody who may order) and
 * asked for again in an order of one's own. The new draft goes out under the
 * name of whoever corrects, so a correction by somebody else would put one
 * person's request under another's signature (D-123.1, PR-109).
 */
export class OrderOfAnotherPractitionerError extends ForbiddenError {
  readonly code = 'ORDER_OF_ANOTHER_PRACTITIONER';
  override readonly userTitle =
    'Esta orden la firma otro profesional y sólo él puede corregirla. Puede anular sus exámenes y pedirlos en una orden suya';

  constructor() {
    super('The issued order is signed by another practitioner');
  }
}

/**
 * ORD-100. The order has not been issued.
 *
 * A draft never left the consultation: nothing comes back for it, nobody
 * matches against it, and a line of it is removed in the editor rather than
 * cancelled.
 */
export class OrderNotIssuedError extends ConflictError {
  readonly code = 'ORDER_NOT_ISSUED';
  override readonly userTitle =
    'Esa orden todavía no se ha emitido. Emítala desde la atención antes de registrar nada contra ella';

  constructor() {
    super('The service order is not ISSUED');
  }
}

/**
 * ORD-097. An exam of the order is not of the order's category.
 *
 * THE WHOLE ORDER, like ORD-003: a blood count sent as «imagen» reaches the
 * wrong service, and keeping the other lines would hide which one was wrong.
 */
export class ExamCategoryMismatchError extends ValidationError {
  readonly code = 'EXAM_CATEGORY_MISMATCH';
  override readonly userTitle =
    'Hay exámenes que no son del tipo de la orden. Quítelos o cambie el tipo de la orden';

  constructor() {
    super('An exam definition is not of the order category', {}, [
      {
        field: 'items',
        code: 'EXAM_CATEGORY_MISMATCH',
        message: 'Elija exámenes del tipo de la orden',
      },
    ]);
  }
}

/**
 * ORD-052. The report already has a correction.
 *
 * GUARANTEED BY THE `UNIQUE` ON `diagnostic_report.supersedes_id`; this class
 * is what turns that collision into a sentence. A chain that forks has no
 * «current version», and two clinicians would each be looking at a different
 * final result of the same specimen.
 */
export class ReportAlreadyCorrectedError extends ConflictError {
  readonly code = 'REPORT_ALREADY_CORRECTED';
  override readonly userTitle =
    'Ese informe ya fue corregido. Corrija la última versión, no ésta';

  constructor() {
    super('The diagnostic report has already been superseded');
  }
}

/**
 * ORD-170 (D-168 §1). A report that corrects nothing repeats a determination
 * that already has a standing value on the order. Two standing values with no
 * chain between them is the 25 and the 95 side by side, and the 95 never
 * reaches the worklist of corrections (ORD-143): changing a value that is
 * there is the correction of its report.
 */
export class ResultAlreadyReportedError extends ConflictError {
  readonly code = 'RESULT_ALREADY_REPORTED';
  override readonly userTitle =
    'Esa determinación ya tiene un valor en un informe vigente de esta orden. Use la corrección del informe vigente';

  constructor() {
    super(
      'A standing report of the order already holds a value of that analyte',
    );
  }
}

/**
 * ORD-053. A partial or an annulled report is not corrected.
 *
 * An annulled report asserts nothing, so there is nothing to correct. Since
 * ORD-119 a partial one IS edited —that is how it is completed—, so this only
 * answers an annulled one, and the message names the way out.
 */
export class ReportNotCorrectableError extends ConflictError {
  readonly code = 'REPORT_NOT_CORRECTABLE';
  override readonly userTitle =
    'Un informe anulado no se edita: ya no afirma nada. Registre uno nuevo';

  constructor(status: string) {
    super(`A ${status} report cannot be corrected`, { status });
  }
}

/**
 * ORD-042. The analyte is not in the catalogue.
 *
 * ⚠️ THE WHOLE REPORT IS REFUSED, like ORD-003 refuses the whole order. A
 * hand-written analyte is a value no chart will ever plot and no rule will ever
 * compare, so accepting the other nineteen and dropping this one produces a
 * report that LOOKS complete and is not.
 *
 * The escape valve of form 010 — the few blank cells — is deliberately narrow
 * and visible: somebody always writing the same thing in the blank cell is the
 * signal that a row is missing from the catalogue, and that signal only exists
 * if the blank cell is not the default.
 */
export class ResultAnalyteUnknownError extends ValidationError {
  readonly code = 'RESULT_ANALYTE_UNKNOWN';
  override readonly userTitle =
    'Esa determinación no está en el catálogo. Pida que se añada antes de registrar el resultado';

  constructor() {
    super('Analyte definition does not exist', {}, [
      {
        field: 'results',
        code: 'RESULT_ANALYTE_UNKNOWN',
        message: 'Elija una determinación del catálogo',
      },
    ]);
  }
}

/**
 * ORD-032. The value sent does not match the type the analyte declares.
 *
 * `observation_result_one_value` already guarantees that EXACTLY ONE of the
 * three columns is populated. What it cannot know is WHICH one should be, and
 * that is what this refuses: a haemoglobin typed into `value_text` is a number
 * no graph can plot and no threshold can compare — it is a string that looks
 * like a result.
 */
export class ResultValueTypeMismatchError extends ValidationError {
  readonly code = 'RESULT_VALUE_TYPE_MISMATCH';
  override readonly userTitle: string;
  override readonly fieldErrors: readonly {
    field: string;
    code: string;
    message: string;
  }[];

  constructor(analyteCode: string, expected: string) {
    super(`Analyte ${analyteCode} expects a ${expected} value`, {
      analyteCode,
      expected,
    });
    this.userTitle = TYPE_ADVICE[expected] ?? 'El valor no corresponde al tipo de esa determinación'; // prettier-ignore
    this.fieldErrors = [
      {
        field: 'results',
        code: 'RESULT_VALUE_TYPE_MISMATCH',
        message: this.userTitle,
      },
    ];
  }
}

/** What to do, per declared type. The user is transcribing a printed report. */
const TYPE_ADVICE: Readonly<Record<string, string>> = {
  NUMERIC: 'Esa determinación se registra como número. Escriba el valor numérico que trae el informe',
  CODED: 'Esa determinación se registra eligiendo una de las opciones, no escribiendo un número',
  ORDINAL: 'Esa determinación se registra eligiendo una de las opciones, no escribiendo un número',
  TEXT: 'Esa determinación se registra como texto. Copie la frase que trae el informe',
}; // prettier-ignore

/**
 * ORD-033. The coded value is not one of the answers the analyte admits.
 *
 * ⚠️ THE ADMITTED VALUES TRAVEL IN THE MESSAGE, and that is safe here: they are
 * catalogue metadata — `Negativo`, `Trazas`, `+`, `++` — and say nothing about
 * the patient. What must never travel is the value that was REJECTED, which is
 * the reading itself.
 *
 * Without this, every transcriber writes `POS`, `+`, `Positivo` and `positivo`,
 * and the clinical rule that compares them finds none of the four.
 */
export class ResultValueNotAllowedError extends ValidationError {
  readonly code = 'RESULT_VALUE_NOT_ALLOWED';
  override readonly userTitle: string;
  override readonly fieldErrors: readonly {
    field: string;
    code: string;
    message: string;
  }[];

  constructor(analyteCode: string, allowed: readonly string[]) {
    super(`Analyte ${analyteCode} does not admit that coded value`, {
      analyteCode,
    });
    this.userTitle = `Ese valor no es una de las opciones de la determinación. Las admitidas son: ${allowed.join(', ')}`;
    this.fieldErrors = [
      {
        field: 'results',
        code: 'RESULT_VALUE_NOT_ALLOWED',
        message: this.userTitle,
      },
    ];
  }
}

/**
 * ORD-035. The abnormal flag was sent in the request.
 *
 * ⚠️ IT IS REFUSED AND NOT IGNORED, exactly like `BMI_IS_DERIVED`. Dropping it
 * in silence would leave whoever typed it believing that THEIR mark is the one
 * on the record — and here the mark is what decides whether somebody phones the
 * patient tonight.
 *
 * The flag is computed from the clinic's OWN thresholds (`abnormal-flag.ts`)
 * because many laboratories send only «alto/bajo» and some send nothing: the
 * safety net of A.M. 00002393 art. 39 cannot depend on the sender.
 */
export class ResultFlagIsDerivedError extends ValidationError {
  readonly code = 'RESULT_FLAG_IS_DERIVED';
  override readonly userTitle =
    'La marca de valor anormal la calcula el sistema con los rangos del catálogo. Registre sólo el valor';
  override readonly fieldErrors = [
    {
      field: 'results.abnormalFlag',
      code: 'RESULT_FLAG_IS_DERIVED',
      message: 'No registre la marca: se calcula con el rango del catálogo',
    },
  ];

  constructor() {
    super('The abnormal flag is derived and must not be supplied');
  }
}

/**
 * ORD-080, ORD-081. No live chart carries that cedula.
 *
 * ⚠️ AND NOTHING IS CREATED. Creating a chart from an incoming result is the
 * main cause of duplicate records in the systems that do it the other way
 * round, and `patients` has a whole subsystem — `patient_merge`, PA-043 to
 * PA-060 — built to repair that damage. The way out is to register the patient
 * in the register, on purpose — but only AFTER looking for them: since the
 * lookup is the Ecuadorian cedula alone (ORD-081), a person registered with a
 * foreign document is «not found» here while their chart exists, and a message
 * that said «register them» would make exactly the duplicate ORD-080 forbids.
 *
 * 404 and not 422: the request is perfectly well formed and there is simply
 * nothing there.
 */
export class ResultChartUnmatchedError extends NotFoundError {
  readonly code = 'RESULT_CHART_UNMATCHED';
  override readonly userTitle =
    'Ninguna historia clínica lleva esa cédula ecuatoriana. Busque a la persona en Pacientes por su nombre o por otro documento antes de registrarla: puede estar registrada con un documento extranjero';

  constructor() {
    super('No live patient chart holds that cedula');
  }
}

/**
 * ORD-189. The chart picked in the patient search does not exist. Its own
 * code and not `PATIENT_NOT_FOUND`, which belongs to `patients`: a code is
 * declared by one class, and no module imports another. Like ORD-080, it never
 * offers to register the person.
 */
export class OrderPatientNotFoundError extends NotFoundError {
  readonly code = 'ORDER_PATIENT_NOT_FOUND';
  override readonly userTitle =
    'Esa historia clínica ya no está en el fichero. Búsquela de nuevo por su nombre, su documento o su número de historia';

  constructor() {
    super('No patient chart with that id');
  }
}

/**
 * ORD-120. The notice named is not one of THIS value's — it does not exist,
 * or it belongs to another result.
 *
 * Only reached once the result itself was found within the caller's scope
 * (`RESULT_NOT_FOUND` answers before), so it confirms nothing about other
 * sites. Addressing the notice through its result keeps a client from editing
 * a notice of a value it is not looking at.
 */
export class CriticalNoticeNotFoundError extends NotFoundError {
  readonly code = 'CRITICAL_NOTICE_NOT_FOUND';
  override readonly userTitle =
    'Ese aviso no es de este valor. Actualice el informe y edítelo desde allí';

  constructor() {
    super('Critical notice not found on that result');
  }
}

/**
 * ORD-120, D-133.1. Editing a notice somebody else gave.
 *
 * The record says who made the call; letting a colleague rewrite it would make
 * the current version say that someone called who did not, with the read-back
 * that person never heard. A later call by somebody else is a notice of its
 * own.
 */
export class CriticalNoticeOfAnotherUserError extends ForbiddenError {
  readonly code = 'CRITICAL_NOTICE_OF_ANOTHER_USER';
  override readonly userTitle =
    'Este aviso lo dio otra persona y sólo ella puede editarlo. Si usted volvió a llamar, registre un aviso nuevo';

  constructor() {
    super('The critical notice was given by another user');
  }
}

/**
 * ORD-120, D-133.1. Turning a «no contestó» into a notice given by editing it.
 *
 * The unanswered attempt is a fact the escalation counts (ORD-065, ORD-067).
 * The call that was answered later happened at another moment, and is a
 * notice of its own; editing the attempt would erase that it went unanswered.
 */
export class CriticalNoticeNoAnswerStaysError extends ConflictError {
  readonly code = 'CRITICAL_NOTICE_NO_ANSWER_STAYS';
  override readonly userTitle =
    'Una llamada posterior que sí contestan es un aviso nuevo: regístrelo';

  constructor() {
    super('An unanswered critical notice cannot be edited into a given one');
  }
}

/**
 * ORD-120. The edit was made over a version of the notice that is no longer
 * the current one: somebody saved in between (another tab, a double submit).
 * Saving it anyway would silently discard what that edit said.
 */
export class CriticalNoticeEditedConcurrentlyError extends ConflictError {
  readonly code = 'CRITICAL_NOTICE_EDITED_CONCURRENTLY';
  override readonly userTitle =
    'Otra persona acaba de editar este aviso; recárguelo';

  constructor() {
    super('The critical notice changed since it was read');
  }
}

/**
 * ORD-043. The result does not exist — or belongs to a site outside the
 * caller's scope.
 *
 * ONE ANSWER FOR BOTH, the line `ORDER_NOT_FOUND` and `REPORT_NOT_FOUND`
 * already take: telling them apart would confirm other sites' results to
 * whoever walks the identifiers, and `observation_result.id` is a `bigint`
 * autoincrement, which is the easiest identifier in this system to walk.
 */
export class ResultNotFoundError extends NotFoundError {
  readonly code = 'RESULT_NOT_FOUND';
  override readonly userTitle =
    'Ese resultado no existe en las sedes a las que usted tiene acceso. Actualice la lista';

  constructor() {
    super('Observation result not found within the caller site scope');
  }
}

/**
 * ORD-043. The result already answers an ordered line.
 *
 * 409: the request is well formed and the state refuses it. Two people working
 * the same queue is the ordinary case — one of them wins, and the loser has to
 * be told that rather than silently re-pointing a row somebody already
 * resolved.
 *
 * ⚠️ AND THERE IS NO WAY BACK FROM HERE (⚠️ **Falta esquema**, ORD-043).
 * Undoing a wrong pairing would need to record who undid it and why, exactly
 * as the discard of a prescription does, and `observation_result` has no
 * columns for that. Until it does, the honest answer is to refuse the second
 * write rather than to let the row be re-pointed with no trace.
 */
export class ResultAlreadyMatchedError extends ConflictError {
  readonly code = 'RESULT_ALREADY_MATCHED';
  override readonly userTitle =
    'Ese resultado ya está emparejado con una línea de la orden. Actualice la lista';

  constructor() {
    super('The observation result already answers an ordered line');
  }
}

/**
 * ORD-043. The line named is not a line of THIS result's order, or is
 * cancelled.
 *
 * ONE CODE FOR THE TWO, and the reason is what the caller does next: pick
 * another line from the order this result came in on. That is the same
 * sentence in both cases.
 *
 * ⚠️ AND THE FIRST HALF IS NOT PEDANTRY. An observation whose report belongs to
 * order A, pointed at a line of order B, would make `pending_items` and the
 * completeness rule count a value the order never received — a line closing on
 * somebody else's blood. Nothing in the schema forbids it (⚠️ **Falta
 * esquema**, ORD-043): there is no `CHECK` tying `order_item_id` to the
 * report's order, so this refusal, inside the write's own transaction, is the
 * whole of the guarantee.
 *
 * 422 and not 404: the line may well exist. What is wrong is the pairing.
 */
export class OrderItemNotMatchableError extends ValidationError {
  readonly code = 'ORDER_ITEM_NOT_MATCHABLE';
  override readonly userTitle =
    'Esa línea no es de la orden en la que llegó este resultado, o está anulada. Elija una línea de esta orden';
  override readonly fieldErrors = [
    {
      field: 'orderItemId',
      code: 'ORDER_ITEM_NOT_MATCHABLE',
      message: 'Elija una línea pendiente de esta misma orden',
    },
  ];

  constructor() {
    super('The order item does not belong to this result order, or is cancelled'); // prettier-ignore
  }
}

/**
 * ORD-062. A notice was recorded for a value that carries no critical flag.
 *
 * The notice of A.M. 00002393 art. 39 is the notice of an ALERT value. One on
 * a normal value would fill the safety record with entries that mean nothing,
 * and the critical worklist is only read while what is on it matters.
 */
export class ResultNotCriticalError extends ValidationError {
  readonly code = 'RESULT_NOT_CRITICAL';
  override readonly userTitle =
    'Ese resultado no es un valor crítico: el aviso urgente se registra solo para los valores de alerta';

  constructor() {
    super('The observation result carries no critical flag');
  }
}

/**
 * ORD-062. The instant of the notice is in the future, or before the result it
 * announces.
 *
 * The instant is DECLARED by whoever records it, because the call made at
 * 03:00 is written down at 08:00 and the record has to say 03:00. Neither end
 * of this refusal could have happened.
 */
export class CriticalNoticeTimeInvalidError extends ValidationError {
  readonly code = 'CRITICAL_NOTICE_TIME_INVALID';
  override readonly userTitle =
    'La hora del aviso no puede ser futura ni anterior al resultado. Escriba la hora en que se hizo la llamada';
  override readonly fieldErrors = [
    {
      field: 'notifiedAt',
      code: 'CRITICAL_NOTICE_TIME_INVALID',
      message: 'Entre la hora del resultado y ahora',
    },
  ];

  constructor() {
    super('The notice instant is in the future or before the result');
  }
}

/**
 * ORD-062, ORD-043. The value belongs to a report the laboratory already
 * corrected.
 *
 * Acting on a figure that was retracted means phoning a patient about a result
 * that is not theirs, or closing a line with a value that no longer stands.
 * The one to work is the value that replaced it.
 */
export class ResultSupersededError extends ValidationError {
  readonly code = 'RESULT_SUPERSEDED';
  override readonly userTitle =
    'Ese valor pertenece a un informe que el laboratorio ya corrigió. Trabaje el valor del informe vigente';

  constructor() {
    super('The observation result belongs to a superseded report');
  }
}

/**
 * ORD-175 (D-168 §4). Who made the call, typed, names nobody: fewer than two
 * words once the courtesy title is set aside. «lab» or a lone surname served
 * to judge the notice to oneself with somebody who does not exist.
 */
export class CriticalNoticeCallerIncompleteError extends ValidationError {
  readonly code = 'CRITICAL_NOTICE_CALLER_INCOMPLETE';
  override readonly userTitle =
    'Escriba el nombre y el apellido de quien hizo la llamada, o elíjalo de la lista';
  override readonly fieldErrors = [
    {
      field: 'callerName',
      code: 'CRITICAL_NOTICE_CALLER_INCOMPLETE',
      message: 'Nombre y apellido, o elíjalo de la lista',
    },
  ];

  constructor() {
    super('The typed caller has fewer than two words');
  }
}

/**
 * ORD-175. The account chosen as who made the call is not one of the site's:
 * it does not exist, is inactive, or holds no live role there. One answer for
 * all three, so it confirms nothing about another site's staff.
 */
export class CriticalNoticeCallerNotFoundError extends ValidationError {
  readonly code = 'CRITICAL_NOTICE_CALLER_NOT_FOUND';
  override readonly userTitle =
    'Esa persona no aparece entre las cuentas de esta sede. Elija otra o escriba su nombre';
  override readonly fieldErrors = [
    {
      field: 'callerUserId',
      code: 'CRITICAL_NOTICE_CALLER_NOT_FOUND',
      message: 'Elija una cuenta de esta sede',
    },
  ];

  constructor() {
    super('The chosen caller is not an active account of the site');
  }
}

/**
 * ORD-066, D-111 §4. A notice given without confirming that the recipient
 * repeated the value back.
 *
 * The figure dictated over the phone is the one most often misheard; read-back
 * is the standard safety practice for critical results given by voice.
 */
export class CriticalReadBackRequiredError extends ValidationError {
  readonly code = 'CRITICAL_READ_BACK_REQUIRED';
  override readonly userTitle =
    'Confirme que quien recibió el aviso repitió el valor. Si nadie contestó, regístrelo como llamada sin respuesta';
  override readonly fieldErrors = [
    {
      field: 'readBack',
      code: 'CRITICAL_READ_BACK_REQUIRED',
      message: 'Marque que la persona repitió el valor',
    },
  ];

  constructor() {
    super('A given notice requires the read-back confirmation');
  }
}

/**
 * ORD-030. The laboratory's issue date is in the future.
 *
 * The issue date is what a critical value's deadline runs from (ORD-065) and
 * what bounds the instant of its notice (ORD-062): a future one would leave a
 * critical value «dentro del plazo» and impossible to notify.
 */
export class ReportIssuedInFutureError extends ValidationError {
  readonly code = 'REPORT_ISSUED_IN_FUTURE';
  override readonly userTitle =
    'La fecha de emisión del informe no puede ser futura. Escriba la que imprimió el laboratorio';
  override readonly fieldErrors = [
    {
      field: 'issuedAt',
      code: 'REPORT_ISSUED_IN_FUTURE',
      message: 'La fecha y hora que imprimió el laboratorio, no una futura',
    },
  ];

  constructor() {
    super('The report issue date is in the future');
  }
}

/**
 * ORD-055. A correction that leaves out an analyte of the report it replaces.
 *
 * Superseding a report retracts ALL its values: one the correction did not
 * bring would vanish from the order — and a critical one from the worklist —
 * without the laboratory ever retracting it.
 */
export class ReportCorrectionIncompleteError extends ValidationError {
  readonly code = 'REPORT_CORRECTION_INCOMPLETE';
  override readonly userTitle =
    'La corrección tiene que traer todas las determinaciones del informe que sustituye. Escriba también las que no cambian';

  /**
   * `missing` are catalogue analyte names, not patient values: naming them is
   * what lets the person find the row in a long panel (fourth review).
   */
  constructor(missing: readonly string[]) {
    super(
      `The correction leaves out ${missing.length} analyte(s) of the report it replaces`,
      {},
      [
        {
          field: 'results',
          code: 'REPORT_CORRECTION_INCOMPLETE',
          message: `Falta: ${missing.join(', ')}`,
        },
      ],
    );
  }
}

// ─── The exam catalogue, administered (ORD-103 to ORD-111) ──────────────────

/** ORD-103. The exam does not exist. */
export class ExamDefinitionNotFoundError extends NotFoundError {
  readonly code = 'EXAM_DEFINITION_NOT_FOUND';
  override readonly userTitle =
    'Ese examen no está en el catálogo. Vuelva a la lista de exámenes';

  constructor() {
    super('Exam definition not found');
  }
}

/** ORD-105, ORD-106. The analyte does not exist or is deactivated. */
export class AnalyteNotFoundError extends NotFoundError {
  readonly code = 'ANALYTE_NOT_FOUND';
  override readonly userTitle =
    'Esa determinación no está en el catálogo o está desactivada. Elíjala de la lista';

  constructor() {
    super('Analyte definition not found or inactive');
  }
}

/**
 * ORD-104. Unit, decimals or allowed values that do not fit the value type.
 * Each offending field is named: the screen puts the sentence under it.
 */
export class AnalyteDefinitionInvalidError extends ValidationError {
  readonly code = 'ANALYTE_DEFINITION_INVALID';
  override readonly userTitle =
    'La determinación no casa con su tipo de valor. Revise los campos señalados';

  constructor(fields: readonly { field: string; message: string }[]) {
    super(
      'Analyte definition does not fit its value type',
      {},
      fields.map((f) => ({ ...f, code: 'ANALYTE_DEFINITION_INVALID' })),
    );
  }
}

/** ORD-106. A range that cannot be true, named by its row. */
export class ReferenceRangeInvalidError extends ValidationError {
  readonly code = 'REFERENCE_RANGE_INVALID';
  override readonly userTitle =
    'Hay un rango que no se puede guardar así. Revise las filas señaladas';

  constructor(fields: readonly { field: string; message: string }[]) {
    super(
      'Reference range is not coherent',
      {},
      fields.map((f) => ({ ...f, code: 'REFERENCE_RANGE_INVALID' })),
    );
  }
}

/**
 * ORD-107. Two ranges of the same kind and specificity cover one patient:
 * ORD-036 could not choose between them, and the flag would depend on row
 * order.
 */
export class ReferenceRangeOverlapError extends ValidationError {
  readonly code = 'REFERENCE_RANGE_OVERLAP';
  override readonly userTitle =
    'Dos rangos del mismo tipo se pisan para el mismo paciente. Ajuste el sexo o las edades';

  constructor(fields: readonly { field: string; message: string }[]) {
    super(
      'Two reference ranges of equal specificity overlap',
      {},
      fields.map((f) => ({ ...f, code: 'REFERENCE_RANGE_OVERLAP' })),
    );
  }
}

/**
 * ORD-110. The analyte already has results: its name and its type are what
 * those results froze (ORD-031) and what correcting them compares against
 * (ORD-055). Renaming or retyping it would leave every one of them
 * uncorrectable. A new name is a new analyte.
 */
export class AnalyteHasResultsError extends ConflictError {
  readonly code = 'ANALYTE_HAS_RESULTS';
  override readonly userTitle =
    'Esa determinación ya tiene resultados registrados: su nombre, su tipo y su unidad no cambian. Dé de alta una nueva';

  constructor() {
    super('The analyte has registered results');
  }
}

/**
 * ORD-106. Changing the unit of an analyte that has ranges would leave them in
 * the old unit: a critical glucose in mmol/L read against bounds in mg/dL is
 * a critical value nobody is told about (ORD-060).
 */
export class AnalyteUnitWithRangesError extends ConflictError {
  readonly code = 'ANALYTE_UNIT_WITH_RANGES';
  override readonly userTitle =
    'Sus rangos están en la unidad actual: escriba los rangos en la unidad nueva en el mismo guardado';

  constructor() {
    super('The analyte has ranges in its current unit');
  }
}

/**
 * ORD-110. The exam has issued lines still waiting for their result, and
 * whether each is complete is judged against the exam's structure (ORD-039):
 * changing which analytes it yields would close a line without a value, or
 * keep one open forever.
 */
export class ExamHasOpenOrdersError extends ConflictError {
  readonly code = 'EXAM_HAS_OPEN_ORDERS';
  override readonly userTitle =
    'Hay órdenes de este examen esperando resultado. Cambie sus determinaciones cuando vuelvan, o dé de alta un examen nuevo';

  constructor() {
    super('The exam has pending issued order lines');
  }
}

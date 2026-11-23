import { registerConstraintMeanings } from '../../../shared/http/constraint-meanings';

/**
 * What each billing constraint means to the person who hit it.
 *
 * Lives HERE, beside the adapters and two directories from the migration that
 * creates these constraints, so adding one is a change inside the module that
 * owns it — never an edit to a shared file. Imported for its side effect by
 * `billing.module.ts`.
 *
 * These codes are deliberately NOT in `error-catalogue.ts`: they are produced
 * by PostgreSQL constraints, and this registration is their enumeration.
 */
registerConstraintMeanings({
  // ── The supervisor's sign-off (B26, BI-330, BI-331) ─────────────────────
  // The service asks first; these answer a script or a race the same way.
  cash_session_review_not_own: {
    code: 'CASH_REVIEW_OWN_CLOSE',
    field: 'note',
    message: 'No puede dar el visto bueno a su propio cierre: debe hacerlo otra persona', // prettier-ignore
  },
  cash_session_review_note_required: {
    code: 'CASH_REVIEW_NOTE_REQUIRED',
    field: 'note',
    message: 'Este cierre tiene diferencia: escriba una nota para darle el visto bueno', // prettier-ignore
  },
  cash_session_review_note_not_blank: {
    code: 'CASH_REVIEW_NOTE_REQUIRED',
    field: 'note',
    message: 'La nota no puede quedar en blanco',
  },
  // ── The 024 mark (BI-256) and the procedure's code (BI-286) ──────────────
  // The service refuses it first; this answers the mark and the change of
  // code landing at once, which only the database can arbitrate.
  service_written_consent_code_locked: {
    code: 'SERVICE_CONSENT_TIE_LOCKED',
    field: 'mspCode',
    message: 'Desmárquelo antes de cambiar el procedimiento',
  },
  service_written_consent_needs_a_procedure: {
    code: 'SERVICE_NOT_A_PROCEDURE',
    field: 'mspCode',
    message: 'Elija antes el procedimiento del tarifario',
  },
  service_one_procedure_per_code: {
    code: 'SERVICE_PROCEDURE_TAKEN',
    field: 'mspCode',
    message: 'Otro servicio ya cobra ese procedimiento',
  },
  // ── The catalogue itself (BI-278 to BI-285) ─────────────────────────────
  // What the service checks first and the database keeps under concurrency.
  // BI-298. Behind the service's own check, which names the existing one.
  service_one_consultation_per_visit: {
    code: 'CONSULTATION_DUPLICATE',
    field: 'visitKind',
    message:
      'Ya existe una consulta activa de esa especialidad y visita: edítela',
  },
  service_active_name_unique: {
    code: 'SERVICE_NAME_DUPLICATE',
    field: 'name',
    message: 'Ya hay un servicio activo con ese nombre',
  },
  service_consultation_shape: {
    code: 'SERVICE_KIND_MISMATCH',
    field: 'kind',
    message: 'La especialidad y la duración son de una consulta, y la consulta las necesita', // prettier-ignore
  },
  service_duration_range: {
    code: 'DURATION_NOT_SLOT_MULTIPLE',
    field: 'durationMinutes',
    message: 'La duración va de 5 a 240 minutos, de 5 en 5',
  },
  service_kind_is_fixed: {
    code: 'SERVICE_KIND_MISMATCH',
    field: 'kind',
    message: 'El tipo de un servicio no cambia una vez creado',
  },
  service_exam_kind_admits: {
    code: 'SERVICE_KIND_MISMATCH',
    field: 'exam',
    message: 'Sólo un examen, una imagen o un procedimiento se piden en una orden', // prettier-ignore
  },
  service_code_in_use: {
    code: 'EXAM_CODE_IN_USE',
    field: 'code',
    message: 'Ya se pidió en una orden con este código',
  },
  service_code_invoiced: {
    code: 'SERVICE_CODE_INVOICED',
    field: 'code',
    message: 'Ya facturado con este código',
  },
  service_msp_code_invoiced: {
    code: 'SERVICE_TARIFF_CODE_INVOICED',
    field: 'mspCode',
    message: 'Ya facturado con este Código MSP',
  },
  // ── The payment methods (BI-146) ──────────────────────────────────────────
  // The service refuses the last one first; this answers two administrators
  // switching off the last two at once, which only the database can arbitrate.
  payment_method_one_stays_active: {
    code: 'LAST_ACTIVE_PAYMENT_METHOD',
    field: 'active',
    message:
      'Es el único medio de pago activo: active otro antes de desactivar éste',
  },
  // ── The tariff on the wall (BI-113) ───────────────────────────────────────
  // The adapter numbers the version under the self-pay list's lock, so this
  // only answers a write from below the application.
  tariff_publication_version_unique: {
    code: 'TARIFF_PUBLICATION_VERSION_TAKEN',
    field: 'version',
    message:
      'Otra persona acaba de publicar el tarifario: vuelva a cargar la página',
  },
  // ── Closing without charging (BI-237, D-184.2) ────────────────────────────
  patient_account_settled_states_why_unpaid: {
    code: 'ACCOUNT_NO_CHARGE_REASON_REQUIRED',
    field: 'noChargeReason',
    message: 'No hay nada facturado: indique por qué no se cobra',
  },
  patient_account_no_charge_reason_not_blank: {
    code: 'ACCOUNT_NO_CHARGE_REASON_REQUIRED',
    field: 'noChargeReason',
    message: 'Indique por qué no se cobra',
  },
  // ── The credit note (BI-095, BI-209 to BI-214; fix/corregir-factura) ─────
  //
  // The service and the repository refuse all of these first, with their own
  // codes; what reaches here is a write from below the application — a
  // script, an assistant — and it gets a sentence instead of a 500.
  credit_note_reason_fits_the_voucher: {
    code: 'CREDIT_NOTE_REASON_REQUIRED',
    field: 'reasonText',
    message: 'El motivo de la nota de crédito tiene de 1 a 300 caracteres',
  },
  credit_note_total_is_consistent: {
    code: 'CREDIT_NOTE_TOTAL_INCONSISTENT',
    field: 'chargeIds',
    message: 'El total de la nota de crédito no cuadra con sus subtotales',
  },
  credit_note_matches_its_lines: {
    code: 'CREDIT_NOTE_TOTAL_INCONSISTENT',
    field: 'chargeIds',
    message: 'La nota de crédito no suma sus líneas, o no tiene ninguna',
  },
  credit_note_amount_is_positive: {
    code: 'CREDIT_NOTE_NOTHING_TO_CREDIT',
    field: 'chargeIds',
    message: 'Las líneas elegidas no suman nada que acreditar',
  },
  credit_note_sequential_unique: {
    code: 'CREDIT_NOTE_SEQUENTIAL_TAKEN',
    field: 'chargeIds',
    message:
      'Otra nota de crédito tomó ese número a la vez: vuelva a intentarlo',
  },
  charge_item_corrects_a_credited_charge: {
    code: 'CHARGE_NOT_CREDITED',
    field: 'correctsChargeItemId',
    message:
      'Sólo vuelve a facturarse lo que una nota de crédito acreditó para corregirlo',
  },
  invoice_receiver_editable_only_when_rejected: {
    code: 'INVOICE_NOT_EDITABLE',
    field: 'receiver',
    message:
      'Solo se corrige y se reenvía una factura que el SRI devolvió o no autorizó',
  },

  // ── The tariff (BI-041, BI-042) ─────────────────────────────────────────
  //
  // ⚠️ THE GUARANTEE OF THE WHOLE MODULE, and it is not in TypeScript.
  // `price_temporal_unique` is `UNIQUE (price_list_id, service_id,
  // valid_period WITHOUT OVERLAPS)`. Two administrators editing the tariff at
  // the same moment do not see each other, so a check between the SELECT and
  // the INSERT leaves exactly that window — and the duplicate price does not
  // fail when it is saved: it fails months later, when resolving the price of
  // a date returns two rows and the charge freezes whichever PostgreSQL
  // handed over first.
  price_temporal_unique: {
    code: 'PRICE_PERIOD_OVERLAP',
    field: 'validFrom',
    message: 'Ese servicio ya tiene un precio vigente en esas fechas: cierre la vigencia anterior antes de abrir otra', // prettier-ignore
  },
  price_period_not_empty: {
    code: 'PRICE_PERIOD_EMPTY',
    field: 'validTo',
    message: 'La fecha de fin de la vigencia tiene que ser posterior a la de inicio', // prettier-ignore
  },
  price_is_not_negative: {
    code: 'PRICE_AMOUNT_NEGATIVE',
    field: 'amount',
    message: 'El precio no puede ser negativo. Cero sí es un precio válido',
  },
  tax_rate_code_temporal_unique: {
    code: 'TAX_RATE_PERIOD_OVERLAP',
    field: 'validFrom',
    message: 'Ese código del SRI ya tiene un porcentaje vigente en esas fechas',
  },

  // ── The catalogue (BI-010, BI-030) ──────────────────────────────────────
  service_code_unique: {
    code: 'BILLABLE_SERVICE_CODE_DUPLICATE',
    field: 'code',
    message: 'Ya existe un servicio con ese código',
  },
  // BI-036: the shape of a payer's RUC, the same as the site's. `Ruc` refuses
  // more than this long before the database is reached; this is what a path
  // that skips it (an import, a script) is told.
  payer_ruc_format: {
    code: 'INVALID_RUC',
    field: 'ruc',
    message:
      'El RUC son trece dígitos y termina en un código de establecimiento como 001',
  },
  payer_code_unique: {
    code: 'PAYER_CODE_DUPLICATE',
    field: 'code',
    message: 'Ya existe un pagador con ese código',
  },
  payer_kind_is_known: {
    code: 'INVALID_PAYER_KIND',
    field: 'kind',
    message: 'Valores admitidos: SELF_PAY, PUBLIC_NETWORK, PRIVATE_INSURANCE, COMPANY_AGREEMENT', // prettier-ignore
  },

  // ── The charge (BI-055 to BI-058, BI-061, BI-065) ───────────────────────
  //
  // The three CHECKs of `charge_item` that a hand-written INSERT can still
  // hit. Nothing in this delivery reaches them — the service refuses first, or
  // never writes a discount at all — and that is exactly why they are here: an
  // import or a `psql` writes underneath the application, and when one of them
  // fires the message should say what happened instead of naming a constraint.
  // ── De qué acto viene la línea (BI-153, BI-154) ─────────────────────────
  //
  // ⚠️ LOS TRES ÍNDICES ÚNICOS PARCIALES SON LA IDEMPOTENCIA DE «ENVIAR A
  // CAJA», y no una comprobación previa: dos cajeras pulsando en el mismo
  // segundo leen las dos «todavía no hay nada» e insertan las dos. El
  // repositorio traduce su rechazo a `ACT_ALREADY_CHARGED` antes de que llegue
  // aquí; esto es lo que dice una escritura hecha por debajo de la aplicación.
  charge_item_one_per_encounter_procedure: {
    code: 'ACT_ALREADY_CHARGED',
    field: 'encounterProcedureId',
    message: 'Ese procedimiento de la atención ya tiene un cargo',
  },
  charge_item_one_per_service_order_item: {
    code: 'ACT_ALREADY_CHARGED',
    field: 'serviceOrderItemId',
    message: 'Ese examen de la orden ya tiene un cargo',
  },
  charge_item_one_consultation_per_encounter: {
    code: 'ACT_ALREADY_CHARGED',
    field: 'encounterId',
    message: 'La consulta de esa atención ya tiene un cargo',
  },
  charge_item_origin_is_known: {
    code: 'INVALID_CHARGE_ORIGIN',
    field: 'origin',
    message: 'Valores admitidos: MANUAL, CONSULTATION, PROCEDURE, EXAM',
  },
  charge_item_origin_names_its_act: {
    code: 'CHARGE_ORIGIN_INCOHERENT',
    field: 'origin',
    message: 'Un cargo derivado tiene que señalar el acto del que nació, y uno tecleado no puede señalar ninguno', // prettier-ignore
  },
  charge_item_void_states_who_and_when: {
    code: 'CHARGE_VOID_INCOHERENT',
    field: 'status',
    message: 'Un cargo quitado dice quién y cuándo lo quitó, y uno vivo no lleva motivo de anulación', // prettier-ignore
  },
  charge_item_void_matches_status: {
    code: 'CHARGE_VOID_INCOHERENT',
    field: 'status',
    message: 'Un cargo anulado tiene que decir cuándo se anuló, y uno vivo no puede decirlo', // prettier-ignore
  },
  charge_item_billed_is_frozen: {
    code: 'CHARGE_ITEM_ALREADY_INVOICED',
    field: 'status',
    message: 'Un cargo ya facturado no se corrige: para corregirlo se emite una nota de crédito', // prettier-ignore
  },
  charge_item_change_stamped: {
    code: 'EDIT_NOT_STAMPED',
    field: 'changedAt',
    message: 'Toda corrección de un cargo dice quién y cuándo',
  },
  charge_item_billed_is_not_voided: {
    code: 'CHARGE_ITEM_ALREADY_INVOICED',
    field: 'status',
    message: 'Un cargo ya facturado no se anula: para corregirlo se emite una nota de crédito', // prettier-ignore
  },
  charge_item_quantity_is_positive: {
    code: 'INVALID_CHARGE_QUANTITY',
    field: 'quantity',
    message: 'La cantidad del cargo tiene que ser mayor que cero',
  },
  charge_item_discount_within_line: {
    code: 'DISCOUNT_EXCEEDS_LINE_AMOUNT',
    field: 'discountAmount',
    message: 'El descuento no puede superar el importe de la línea',
  },
  // ── B4: quién y cuándo, y nadie se autoriza a sí mismo (BI-064, BI-066) ──
  // El servicio rechaza antes con su frase; esto es lo que dice una escritura
  // hecha por debajo de la aplicación.
  charge_item_discount_states_who_and_when: {
    code: 'DISCOUNT_INCOHERENT',
    field: 'discountAmount',
    message: 'Un descuento dice quién lo puso y cuándo, y una línea sin descuento no lleva ninguno de los dos', // prettier-ignore
  },
  charge_item_discount_not_self_authorised: {
    code: 'SELF_AUTHORISATION_DENIED',
    field: 'authorisedById',
    message: 'Un descuento por encima del límite lo autoriza otra persona, no quien lo pone', // prettier-ignore
  },
  // BI-066, BI-244. Un disparador: llega por el nombre al frente del mensaje.
  charge_item_discount_is_permanent: {
    code: 'CHARGE_HAS_DISCOUNT',
    field: 'discountAmount',
    message: 'Esta línea tiene un descuento: quítelo antes de cambiar la cantidad o el precio, y un descuento no se edita, se reemplaza', // prettier-ignore
  },

  // ── The account (BI-070, BI-071) ────────────────────────────────────────
  patient_account_status_is_known: {
    code: 'INVALID_ACCOUNT_STATUS',
    field: 'status',
    message: 'Valores admitidos: OPEN, SETTLED, CANCELLED',
  },
  patient_account_closed_states_its_instant: {
    code: 'ACCOUNT_CLOSURE_INCOHERENT',
    field: 'closedAt',
    message: 'Una cuenta cerrada tiene que decir cuándo se cerró, y una abierta no puede decirlo', // prettier-ignore
  },
  patient_account_one_open_per_encounter: {
    code: 'ACCOUNT_ALREADY_OPEN_FOR_ENCOUNTER',
    field: 'encounterId',
    message:
      'Esa atención ya tiene una cuenta abierta: use esa en lugar de abrir otra',
  },

  // ── The invoice (BI-084, BI-085) ────────────────────────────────────────
  invoice_sequential_unique: {
    code: 'INVOICE_SEQUENTIAL_TAKEN',
    field: 'sequential',
    message:
      'Ese secuencial ya se usó en el punto de emisión: vuelva a intentarlo',
  },
  // ⚠️ THE CHECK THAT STOPS A ROUNDING BUG FROM BECOMING A TAX DEFECT.
  // `total = subtotal_taxed + subtotal_untaxed + tax_total - discount_total`.
  // If this ever fires, the arithmetic in `totalsOf` and the columns disagree,
  // and the correct outcome is that NO invoice exists rather than one the SRI
  // will reject and which could never be corrected (D-A-007).
  invoice_total_is_consistent: {
    code: 'INVOICE_TOTAL_INCONSISTENT',
    field: 'total',
    message: 'Los importes de la factura no cuadran: no se emitió nada',
  },
  invoice_final_consumer_identification: {
    code: 'FINAL_CONSUMER_IDENTIFICATION_REQUIRED',
    field: 'receiver.identification',
    message: 'Una factura a Consumidor Final lleva la identificación 9999999999999 del SRI', // prettier-ignore
  },
  // BI-159: the receiver's RUC and cedula, the whole rule of `Ruc` and
  // `Cedula`. `resolveReceiver` refuses the same before the database is
  // reached; this is what a path that skips it (an import, a script) is told.
  invoice_buyer_ruc_valid: {
    code: 'INVALID_RUC',
    field: 'receiver.identification',
    message:
      'El RUC no supera la validación del SRI. Compruebe los trece dígitos y el código de establecimiento',
  },
  invoice_buyer_cedula_valid: {
    code: 'INVALID_CEDULA',
    field: 'receiver.identification',
    message: 'La cédula no es válida: revise los diez dígitos',
  },
  invoice_status_is_known: {
    code: 'INVALID_INVOICE_STATUS',
    field: 'status',
    message: 'Valores admitidos: DRAFT, ISSUED, AUTHORISED, REJECTED, VOIDED',
  },
  invoice_authorised_carries_its_key: {
    code: 'INVOICE_AUTHORISATION_INCOMPLETE',
    field: 'accessKey',
    message: 'Una factura autorizada lleva su clave de acceso y el instante de la autorización', // prettier-ignore
  },
});

/**
 * ⚠️ `trg_invoice_immutable` AND `trg_invoice_no_delete` ARE NOT HERE, AND IT
 * IS NOT AN OVERSIGHT.
 *
 * Both raise from PL/pgSQL with a bare `RAISE EXCEPTION`, so PostgreSQL emits
 * no «violates check constraint "…"» clause and the constraint NAME never
 * travels: they arrive as SQLSTATE `P0001` only, which this registry cannot
 * read. They are told apart by the SENTENCE each raises, in
 * `prisma-billing-account.repository.ts` — exactly as `agenda` resolved the
 * three waiting-list refusals and `patients` those of
 * `trg_patient_merge_not_chained`.
 *
 * THE RULE IS THE TRIGGER, not the translation: it still refuses an import and
 * a `psql`. What the translation decides is only what the rejection MEANS to
 * whoever is at the desk — and here that sentence has to name the way out,
 * because there is no «editar factura» button to look for and there never will
 * be (BI-090).
 */

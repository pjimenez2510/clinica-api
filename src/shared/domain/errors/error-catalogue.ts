/**
 * Every business error code the API can return, in one place.
 *
 * WHY A FROZEN LIST. The README promises that `code` is "stable and never
 * translated: the contract consumed by clients, logs and alerts". Until this
 * existed, those codes were spread across ten files in three layers, nothing
 * prevented two classes declaring the same one — and two of them already did —
 * and there was nowhere to read what the API could answer. A public contract
 * that cannot be enumerated is not a contract.
 *
 * The list is maintained by hand ON PURPOSE. `error-catalogue.spec.ts` reads
 * the source and fails if the two disagree, so renaming a code becomes a line
 * in a diff that somebody reviews instead of a silent change that breaks an
 * integrator's alert at 3am.
 *
 * NOT included: codes produced by the HTTP layer from a status
 * (`NOT_FOUND`, `PAYLOAD_TOO_LARGE`, …) or by the database mapping
 * (`PRACTITIONER_SLOT_TAKEN`, …). Those have their own tables, which are
 * themselves the enumeration.
 */
export const DOMAIN_ERROR_CODES = [
  // AG-073. La ficha se pidió DESDE una cita que no la respalda: no existe, es
  // de otro paciente o de una sede sin `agenda:read`. 404 y un solo mensaje
  // para las tres, como `AGENDA_ENTRY_NOT_FOUND`. Se rechaza en vez de anotar
  // sin contexto: el contexto de una fila de bitácora es evidencia.
  'ACCESS_CONTEXT_NOT_FOUND',
  'ACCOUNT_INACTIVE',
  // Agenda, E2. Los cuatro son la máquina de estados de la cita (SPEC §5) y
  // responden cosas distintas a propósito: la transición no está en la tabla
  // (409, el estado actual la rechaza), la cita ya tiene atención registrada
  // (409, AG-045), la inasistencia se pidió antes de la hora de inicio (422,
  // AG-043 — código fijado por la implementación, la spec no lo nombra), y la
  // entrada no existe o es de otra sede (404, un solo mensaje para ambas:
  // distinguirlas confirmaría citas ajenas a quien adivina identificadores).
  'AGENDA_ENTRY_HAS_ENCOUNTER',
  // AG-153 (D-099 §3): «Marcar atendida» con la atención aún en curso.
  'ATTENTION_STILL_IN_PROGRESS',
  'AGENDA_ENTRY_NOT_FOUND',
  // AG-173 (D-153.6): la llegada de una cita de otro día clínico (409).
  'ARRIVAL_NOT_ON_APPOINTMENT_DAY',
  // AG-174 (D-141.5): corregir la emergencia tras la estancia exige
  // `record:write` (403).
  'EMERGENCY_CORRECTION_NEEDS_CLINICAL_PERMISSION',
  // AG-120 (D-170.2): la ruta de estado no pasa a atención una llegada tardía
  // sin el permiso que fija la sede (403).
  'LATE_ARRIVAL_NOT_AUTHORISED',
  // AG-175: el aviso de emergencia no existe o no es de quien lo marca (404).
  'EMERGENCY_ALERT_NOT_FOUND',
  // AG-162, AG-163 (D-127): la cita se edita en el sitio mientras su estado lo
  // admite, y la inasistencia se deshace el mismo día.
  'AGENDA_ENTRY_NOT_EDITABLE',
  'NO_SHOW_UNDO_EXPIRED',
  // AG-176: la nota del tablero es de una cita con paciente.
  'BOARD_NOTE_NEEDS_A_PATIENT',
  // AG-184: la nota del tablero, sólo en citas de hoy y abiertas.
  'BOARD_NOTE_NOT_TODAY',
  // AG-221 (D-379 §1): «confirmado que la atiende», sólo en citas reservadas
  // o confirmadas, sin liberar y de hoy en adelante (422).
  'ATTENDANCE_CONFIRMATION_NOT_OPEN',
  // AG-138: la vista del tablero de un rol que no existe.
  'BOARD_VIEW_ROLE_NOT_FOUND',
  // AG-063: la cita que salió de la lista de espera no cambia de paciente.
  'APPOINTMENT_FROM_WAITLIST',
  // EN-281, EN-282, PR-121, ORD-181 (A1): el borrador se escribió, firmó o
  // emitió sobre una revisión que ya no es la vigente (412), o sin decir sobre
  // cuál (428). Declarados en `shared/`: nota, receta y orden los lanzan.
  'RECORD_CHANGED',
  'REVISION_REQUIRED',
  // AS-023: la propuesta del asistente ya se aceptó o se descartó, o no existe.
  'SUGGESTION_ALREADY_DECIDED',
  'SUGGESTION_INVALID',
  'SUGGESTION_NOT_FOUND',
  // AS-028, AS-036, AS-037, AS-039, AS-040 (D1): la atención fuera de alcance,
  // de otro profesional o cerrada; la nota vacía; el diagnóstico de otra
  // atención; y la propuesta sin su intento registrado.
  'ASSISTANT_ENCOUNTER_NOT_FOUND',
  'ASSISTANT_NOT_ENCOUNTER_OWNER',
  'ASSISTANT_ENCOUNTER_CLOSED',
  // AS-200 (B1). La ficha de la historia no existe o la absorbió una unificación.
  'CLINICAL_HISTORY_CHART_NOT_OPEN',
  // AS-165, AS-166 (A3): escuchar sin la autorización de grabar del paciente.
  'ASSISTANT_RECORDING_NOT_AUTHORIZED',
  'ASSISTANT_PREPARATION_OVER',
  'ASSISTANT_NOTE_EMPTY',
  'SUGGESTION_DIAGNOSIS_MISMATCH',
  // AS-265: una propuesta de la ficha se acepta con su propio registro.
  'SUGGESTION_CHART_MISMATCH',
  'ASSISTANT_PROPOSAL_NOT_KEPT',
  'ASSISTANT_READING_IN_PROGRESS',
  // AS-006, AS-007, AS-008, AS-017 (D-239): el asistente sin proveedor
  // configurado (502), ningún proveedor respondió o la respuesta no sirvió
  // (503 reintentable / 502), y el techo de gasto del mes (429).
  'ASSISTANT_NOT_CONFIGURED',
  'ASSISTANT_PROVIDER_FAILED',
  'ASSISTANT_SPENDING_CEILING_REACHED',
  // AS-033: el seudonimizador local (clinica-ai) no respondió (503
  // reintentable) o respondió fuera de contrato (502).
  'ASSISTANT_PSEUDONYMIZER_FAILED',
  // AS-621 (D-369 §4): la fila EXPORT que precede al envío a un proveedor no
  // se pudo escribir y no se envió nada (503 reintentable).
  'ASSISTANT_EXPORT_NOT_RECORDED',
  // AS-070, AS-071, AS-073, AS-074 (D2): las alergias que no se pudieron
  // comprobar (503), la línea con alergia exacta (409), la línea que ya no se
  // puede añadir (422) y la receta de otra atención al enlazar (422).
  'ASSISTANT_ALLERGY_CHECK_FAILED',
  'ASSISTANT_ALLERGY_CONTRAINDICATION',
  'ASSISTANT_PRESCRIPTION_LINE_NOT_READY',
  'SUGGESTION_PRESCRIPTION_MISMATCH',
  // AS-109 (D3): la orden con que se enlaza un examen propuesto no es de la
  // atención, no tiene ese examen o el examen no es un candidato (422).
  'SUGGESTION_ORDER_MISMATCH',
  // AS-048, AS-049 (C1): clinica-ai no puede escuchar —sin reconocedor, sin
  // detector de voz o caído— (503), y una orden o una trama en un
  // canal sin escucha abierta (409).
  'ASSISTANT_LISTENING_UNAVAILABLE',
  'ASSISTANT_LISTENING_NOT_OPEN',
  // AS-058: una orden de la escucha falló por algo que no es del médico (la
  // base, un fallo): 503, reintentable.
  'ASSISTANT_LISTENING_FAILED',
  // AS-086, AS-093 (C2): sin transcripción de la que redactar (422), sin la
  // nota abierta en borrador (409), y el borrador interrumpido por un
  // reinicio (503, reintentable); y el que falló por algo que no es del médico.
  'ASSISTANT_TRANSCRIPT_EMPTY',
  'ASSISTANT_NOTE_NOT_OPEN',
  'ASSISTANT_DRAFT_INTERRUPTED',
  'ASSISTANT_DRAFT_FAILED',
  // AS-093: «Volver a pedir» sobre un tramo que ya falló tres veces (429).
  'ASSISTANT_DRAFT_RETRY_LIMIT',
  // AS-143, AS-147 (E1): el borrador se canceló al firmar o porque el médico
  // dejó de esperarlo (409).
  'ASSISTANT_DRAFT_CANCELLED',
  // AS-680: la transcripción cambió entre pedir el borrador y escribirlo (409).
  'ASSISTANT_DRAFT_TRANSCRIPT_CHANGED',
  // AS-648 (ADR-017): pedir a mano una lectura de la conversación con la
  // escucha abierta o su transcripción sin terminar (409).
  'ASSISTANT_TRANSCRIPT_NOT_SETTLED',
  // AS-186 (B2): un dictado de signos sin nada que leer —sin grabación, sin
  // voz, ilegible— (422) y clinica-ai que no puede transcribirlo (503).
  'ASSISTANT_DICTATION_NOT_HEARD',
  'ASSISTANT_DICTATION_UNAVAILABLE',
  // AS-619: otra instancia de la API tiene el candado del asistente (503).
  'ASSISTANT_OTHER_INSTANCE',
  // AS-310 a AS-317 (E17, D-265 §1): la huella de voz del profesional. Sin
  // consentimiento (422), sin voz suficiente (422), sin servicio o modelo de
  // voz (503), «Distinguir mi voz» sin huella (409) y la línea cuya etiqueta
  // se corrige que no existe (404).
  'ASSISTANT_VOICEPRINT_CONSENT_REQUIRED',
  'ASSISTANT_VOICE_NOT_HEARD',
  'ASSISTANT_VOICE_UNAVAILABLE',
  'ASSISTANT_VOICEPRINT_MISSING',
  'ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND',
  // AS-683: el turno cuya persona se corrige ya es parte de otro (409).
  'ASSISTANT_TRANSCRIPT_TURN_MOVED',
  // AS-424 (D-269 §3): la etiqueta de una atención con la 002 firmada.
  'ASSISTANT_TRANSCRIPT_SIGNED',
  // AS-405, AS-408, AS-410 (E22, D-270 §6): la hoja para el paciente antes de
  // firmar la nota (409), guardada sobre una revisión vieja (409) y su PDF
  // antes de entregarla (404, en `documents`).
  'PATIENT_INSTRUCTIONS_NOT_AVAILABLE',
  'PATIENT_INSTRUCTIONS_STALE',
  'PATIENT_INSTRUCTIONS_NOT_DELIVERED',
  // AS-418: la receta cambió después de entregar la hoja (409).
  'PATIENT_INSTRUCTIONS_OUTDATED',
  'INVALID_AGENDA_TRANSITION',
  'NO_SHOW_BEFORE_START',
  // Agenda, E8 (AG-116, AG-117, AG-122, AG-125, AG-127, AG-128). Los
  // desenlaces que la máquina de estados no tenía. `ENTERED_IN_ERROR_REASON_REQUIRED`
  // se retiró el 06-10-2026: retirar una cita registrada por error ya no exige
  // motivo (D-126, AG-117 enmendado).
  //
  //   * `EMERGENCY_ASSESSMENT_REQUIRED` (422, por campo) — la Ley 77 art. 10
  //     obliga a calificar el estado de emergencia AL ARRIBO, y su art. 13 lo
  //     respalda con prisión. Un valor por defecto no prueba que alguien
  //     calificara: prueba que nadie lo tocó.
  //   * `SUBJECT_STATUS_NOT_DERIVABLE` (409) — el eje del paciente no puede
  //     moverse en esa cita: aún no ha llegado (AG-127), ya salió (AG-125) o
  //     es un bloqueo (AG-021). Uno solo para los tres porque en los tres lo
  //     que hay que hacer es lo mismo: nada.
  'EMERGENCY_ASSESSMENT_REQUIRED',
  'SUBJECT_STATUS_NOT_DERIVABLE',
  // Agenda, E14 (D-306 §1, D-307):
  //   * `TRIAGE_REASON_REQUIRED` (422, por campo) — bajar el color de
  //     Manchester dice por qué (AG-194); subirlo no.
  //   * `TRIAGE_NOT_WAITING` (409) — el color se asigna a quien espera o se
  //     prepara, no a quien no llegó, ya está con el médico o se fue (AG-193).
  'TRIAGE_REASON_REQUIRED',
  'TRIAGE_NOT_WAITING',
  //   * `PATIENT_ALREADY_WAITING`, `PATIENT_HAS_APPOINTMENT_TODAY` (409) — el
  //     mismo paciente no entra dos veces a la sala: ya espera, o tiene cita
  //     hoy en la sede y la llegada va en esa cita (AG-203).
  'PATIENT_ALREADY_WAITING',
  'PATIENT_HAS_APPOINTMENT_TODAY',
  // Agenda, E15 (D-306 §4, D-307 §8):
  //   * `REFERRAL_DATE_IN_FUTURE` (422, por campo) — la referencia no se fecha
  //     después del día clínico de la llegada en Guayaquil (AG-201).
  //   * `ARRIVAL_REFERRAL_NOT_FOUND` (404) — la cita no tiene referencia o es
  //     de otra sede; una sola respuesta para las dos (AG-201, AG-202).
  'REFERRAL_DATE_IN_FUTURE',
  'ARRIVAL_REFERRAL_NOT_FOUND',
  //   * `REFERRAL_ATTACHMENT_INVALID` (422) — la hoja no es PDF, JPEG ni PNG
  //     por sus bytes, está vacía o pasa de 10 MB; sólo se rechaza el
  //     adjunto, la llegada queda (AG-202).
  'REFERRAL_ATTACHMENT_INVALID',
  //   * `REFERRAL_ATTACHMENT_NOT_FOUND` (404) — la referencia existe y no
  //     tiene hoja; la descarga no deja fila de bitácora (AG-202).
  'REFERRAL_ATTACHMENT_NOT_FOUND',
  // Agenda, AG-026: PostgreSQL abortó la reserva por serialización y se
  // agotaron los reintentos. NO es un conflicto de cupo: un `40001` no dice
  // nada del horario, así que responder «ese cupo está ocupado» movería la
  // cita de un paciente sin motivo. Sale como 503 con `Retry-After`.
  'BOOKING_RETRY_EXHAUSTED',
  // Agenda, E7 (AG-031 a AG-033): la ventana de reserva de la sede. Los tres
  // son 422 y son tres códigos y no uno porque lo que hay que corregir es
  // distinto en cada caso: la hora ya pasó y no hay hora que valga sin cambiar
  // el día, falta esperar a que se cumpla la antelación mínima —y el error
  // dice desde cuándo—, o la fecha excede lo que la sede publica —y el error
  // dice hasta cuándo—. Un único `BOOKING_OUT_OF_WINDOW` obligaría al cliente
  // a leer el texto en español para saber cuál de las tres.
  'BOOKING_IN_THE_PAST',
  'BOOKING_TOO_FAR',
  'BOOKING_TOO_SOON',
  // Agenda. Los tres son 422 y dicen cosas distintas a propósito: el canal es
  // un valor que el cliente escribió mal, la duración es correcta pero no
  // encaja en los cupos del profesional, y el intervalo cae fuera de toda
  // regla vigente. Un solo código para los tres obligaría a leer el texto para
  // saber qué corregir.
  'INVALID_BOOKING_CHANNEL',
  // Agenda, E4 (AG-035 a AG-039, AG-100, AG-101, AG-103): el sobrecupo y los
  // bloqueos, que son las dos vías DOCUMENTADAS de romper la rejilla (D-005).
  //
  // Son cuatro códigos y no uno porque lo que hay que hacer es distinto en cada
  // caso, y quien lo lee está en el mostrador con el paciente delante:
  //
  //   * `OVERBOOKING_NOT_ALLOWED` (422) — esta sede no admite sobrecupos. No
  //     hay nada que corregir en el formulario: se cambia un parámetro de sede
  //     o no se hace.
  //   * `OVERBOOKING_LIMIT_REACHED` (409) — el profesional ya agotó el tope
  //     del DÍA (D-001: dos). Es 409 y no 422 porque lo enviado es correcto:
  //     lo que lo impide es el estado de la agenda, y mañana el mismo cuerpo
  //     se aceptaría.
  //   * `OVERBOOKING_NOT_AUTHORISED` (403) — quien se indicó como autorizador
  //     no tiene el permiso que la sede exige (AG-101).
  //   * `SELF_AUTHORISATION_DENIED` (403) — quien reserva se puso a sí mismo
  //     como autorizador (AG-103). Distinto del anterior a propósito: ahí
  //     falta un permiso, aquí sobra la misma persona en los dos papeles, y la
  //     salida es pedírselo a otra — el mensaje lo dice.
  //
  // `BLOCK_OVERLAPS_APPOINTMENTS` (409) es del bloqueo: hay citas dentro del
  // intervalo, y el error las ENUMERA (AG-038) con identificador y horas, sin
  // nombre ni motivo (AG-074, SC-006).
  'BLOCK_OVERLAPS_APPOINTMENTS',
  'OVERBOOKING_LIMIT_REACHED',
  'OVERBOOKING_NOT_ALLOWED',
  'OVERBOOKING_NOT_AUTHORISED',
  'OVERBOOKING_PRACTITIONER_UNAVAILABLE',
  'SELF_AUTHORISATION_DENIED',
  // Agenda, E5 (AG-060 a AG-067): la lista de espera, que reparte un recurso
  // escaso —el cupo que otro paciente acaba de liberar— y por eso tiene que
  // poder explicar a quién se le ofreció y por qué.
  //
  //   * `WAITLIST_ENTRY_NOT_FOUND` (404) — no existe, o es de otra sede. Un
  //     solo mensaje para las dos, como `AGENDA_ENTRY_NOT_FOUND`: separarlas
  //     confirmaría quién espera en sedes ajenas a quien prueba identificadores.
  //   * `WAITLIST_ENTRY_CLOSED` (409) — ya está `SCHEDULED`, `EXPIRED` o
  //     `CANCELLED` (AG-067). Es 409 y no 422 porque lo enviado es correcto y
  //     lo que lo impide es el estado; la salida es inscribir de nuevo, y la
  //     entrada nueva empieza a contar antigüedad desde hoy.
  //   * `WAITLIST_ACCEPTANCE_REQUIRED` (422) — se intentó convertir sin que
  //     conste una aceptación. Es la segunda mitad de AG-064 y la garantiza
  //     `trg_waitlist_entry_conversion_consented`: el código sólo convierte su
  //     `CHECK_FAILED` en una frase sobre la que se puede actuar.
  //   * `WAITLIST_PATIENT_MISMATCH` (422) — la cita enlazada es de otra ficha.
  //     Sin identificador ni nombre en el mensaje (AG-074): quien está en el
  //     mostrador puede no tener acceso a esa otra cita.
  //   * `SLOT_NOT_RELEASED` (422) — se pidieron candidatos sobre una entrada
  //     que sigue ocupando calendario. Es la precondición literal de AG-061,
  //     hecha cumplir en vez de supuesta.
  //   * `RELEASED_SLOT_IN_THE_PAST` (422) — el cupo se liberó, pero su hora ya
  //     pasó. NO es `BOOKING_IN_THE_PAST`: aquí no se reserva nada —es un
  //     `GET` sin `startsAt` que corregir—, y aquel obedece a
  //     `allow_past_booking`, que existe para REGISTRAR una atención ya
  //     ocurrida; proponer candidatos es llamar a alguien para que venga, y
  //     ningún parámetro hace asistible una hora que pasó. Ofrecerla gastaba
  //     una llamada real y uno de los intentos de la entrada (AG-066), que es
  //     append-only.
  //   * `WAITLIST_SLOT_ALREADY_CLAIMED` (409) — otra entrada se llevó esa cita
  //     primero. Es la carrera que E5 existe para arbitrar: dos recepcionistas
  //     repartiendo el mismo cupo liberado. Lo impide
  //     `waitlist_entry_one_per_converted_entry`, un índice único PARCIAL que
  //     Prisma resuelve él mismo (P2002) devolviendo la COLUMNA y no el nombre
  //     del índice, así que el adaptador lo traduce por ahí.
  'RELEASED_SLOT_IN_THE_PAST',
  'SLOT_NOT_RELEASED',
  'WAITLIST_ACCEPTANCE_REQUIRED',
  'WAITLIST_ENTRY_CLOSED',
  // AG-064 (D-127): corregir el último intento de una entrada sin llamadas.
  'WAITLIST_NO_CONTACT_ATTEMPT',
  // AG-064: solo quien llamó corrige su llamada, y no si entretanto hubo otra.
  'WAITLIST_CONTACT_OF_ANOTHER',
  'WAITLIST_CONTACT_CHANGED',
  'WAITLIST_ENTRY_NOT_FOUND',
  'WAITLIST_PATIENT_MISMATCH',
  'WAITLIST_SLOT_ALREADY_CLAIMED',
  'INVALID_CEDULA',
  'INVALID_CREDENTIALS',
  'INVALID_MFA_CODE',
  'INVALID_REFRESH_TOKEN',
  // OR-008. El RUC no supera la validación del SRI. Vive en el value object
  // `Ruc` de `shared/domain` y no en `organization`, porque `billing` valida
  // el mismo número para imprimirlo en cada comprobante (REQ-085) y un módulo
  // no importa a otro. Es 422: el dato enviado es incorrecto, no falta.
  'INVALID_RUC',
  'INVALID_SLOT_DURATION',
  'INVALID_TOKEN',
  'INVALID_TOTP_CODE',
  'MFA_ALREADY_ENROLLED',
  // AU-037. Confirmar un cambio de segundo factor que ya no está a medias: o
  // nadie lo empezó, o se empezó otro y el secreto pendiente es distinto. Los
  // dos casos se responden igual porque para quien está delante son el mismo
  // hecho y tienen la misma salida: volver a empezar.
  'MFA_CHANGE_NOT_STARTED',
  'MFA_NOT_ENROLLED',
  'MFA_REQUIRED',
  'MISSING_REFRESH_TOKEN',
  // Catálogos clínicos. Las tres respuestas negativas son distintas a
  // propósito: «no existe» es un error de tecleo, «no vigente» es una historia
  // antigua perfectamente válida, y «no seleccionable» es un capítulo que hay
  // que concretar. Un 404 para las tres haría que la de en medio pareciera
  // corrupción de datos.
  'CATALOG_CONCEPT_NOT_FOUND',
  'CATALOG_CONCEPT_NOT_IN_FORCE',
  'CATALOG_CONCEPT_NOT_SELECTABLE',
  'MISSING_TOKEN',
  // Agenda: el intervalo no lo cubre ninguna regla de horario vigente. La vía
  // documentada para saltárselo es el sobrecupo, que deja constancia por cita.
  'OUTSIDE_SCHEDULE_RULE',
  // Agenda (AG-218, D-367): el profesional atiende en la sede pero su cuenta
  // no tiene allí un rol clínico, así que la cita no podría atenderse.
  'PRACTITIONER_CANNOT_ATTEND_AT_SITE',
  // Registro de pacientes. `PATIENT_MERGED` no es un 404: la historia existió y
  // documentos ya impresos siguen citando su número, así que el cliente
  // necesita saber a dónde se movió.
  'PATIENT_IDENTIFIER_TAKEN',
  'PATIENT_MERGED',
  'PATIENT_NOT_FOUND',
  // Fusión de duplicados (P4: PA-043 a PA-049, REQ-010).
  //
  // Son cinco y no uno porque lo que hay que hacer es distinto en cada caso, y
  // quien lo lee está en admisión con dos fichas de la misma persona delante:
  //
  //   * Fusionar y deshacer ya no exigen motivo (PA-064, D-126):
  //     `MERGE_REASON_REQUIRED` se retiró.
  //   * `MERGE_INTO_SELF` (422) — origen y destino son la misma ficha
  //     (PA-046). Una ficha fusionada consigo misma rechazaría toda operación
  //     remitiendo a sí misma: nadie podría abrirla ni deshacerla.
  //   * `PATIENT_ALREADY_MERGED` (409) — la fusión encadenaría (PA-046): el
  //     DESTINO ya está fusionado, o el ORIGEN ya absorbió otras fichas. Es
  //     409 y no 422 porque lo enviado es correcto y lo que lo impide es el
  //     estado del registro. Lo arbitra `trg_patient_merge_not_chained`, que
  //     además bloquea la ficha destino para que dos fusiones simultáneas no
  //     construyan entre las dos una cadena que ningún constraint vería.
  //   * `MERGE_UNDO_CONFLICT` (409) — al deshacer, el documento que la ficha
  //     absorbida recupera ya lo tiene otra ficha activa (PA-048). NO PUEDE
  //     SALIR DEL MAPA DE CONSTRAINTS: PostgreSQL rechaza por
  //     `patient_identifier_active_unique`, el MISMO índice que un alta
  //     duplicada, y el mapa no puede distinguir las dos operaciones. Sólo
  //     quien pidió el deshacer sabe que lo era, así que la traducción la hace
  //     el servicio. El mensaje NOMBRA el conflicto —qué clase de documento y
  //     qué historia lo tiene ahora— y nunca el valor del documento ni el
  //     nombre de nadie (PA-025, REQ-116).
  //   * `MERGE_NOT_FOUND` (404) — se pidió deshacer sobre una ficha que no
  //     está fusionada, o cuya fusión ya se deshizo. NO es `PATIENT_NOT_FOUND`:
  //     el paciente existe y responder «no se encontró el paciente» mandaría a
  //     admisión a buscar una ficha que tiene delante. Es el hermano de
  //     `AGENDA_ENTRY_NOT_FOUND`: lo que no existe es el SUCESO, no la persona.
  'MERGE_INTO_SELF',
  'MERGE_NOT_FOUND',
  'MERGE_UNDO_CONFLICT',
  'PATIENT_ALREADY_MERGED',
  // PA-027, 17-08-2026. La ficha declara nacionalidad o pueblo indígena sin
  // autoidentificarse como «Indígena». Es 422 y viaja POR CAMPO señalando
  // `nationalityConceptId`, que es el que el formulario del RDACAA activa sólo
  // en ese caso. NO es un `CATALOG_CONCEPT_*`: el concepto enviado existe, es
  // del catálogo correcto y está vigente — lo que no encaja es con el OTRO
  // campo de la ficha, y lo que hay que hacer es distinto (cambiar la etnia o
  // vaciar la nacionalidad). Y no puede ser un `CHECK`: qué fila de `ETHNICITY`
  // es «Indígena» está en otra tabla.
  'NATIONALITY_REQUIRES_INDIGENOUS_ETHNICITY',
  // PA-056, PA-057, PA-059, 19-08-2026 (D-039). Las tres condiciones que el
  // instructivo oficial del RDACAA 2.0 escribe sobre las columnas 7, 12 y 14, y
  // que este sistema no comprobaba. Son 422 y viajan POR CAMPO, señalando en
  // cada caso el campo CONDICIONADO —el que el formulario activa— y no el que
  // lo activa, porque es su valor el que tiene que ceder:
  //
  //   * `PEOPLE_REQUIRES_KICHWA_NATIONALITY` → `peopleConceptId`. El pueblo de
  //     la columna 14 «aplica únicamente para la nacionalidad indígena
  //     "Kichwa"». Es el hermano de `NATIONALITY_REQUIRES_INDIGENOUS_ETHNICITY`
  //     un escalón más abajo de la misma cadena.
  //   * `ETHNICITY_REQUIRES_ECUADORIAN_NATIONALITY` se retiró con PA-065
  //     (D-128): la columna 12 sigue aplicando sólo a ecuatorianos, pero la
  //     API vacía la etnia de una ficha extranjera en vez de rechazarla.
  //   * `SEXUAL_ORIENTATION_BELOW_MINIMUM_AGE` → `sexualOrientationConceptId`.
  //     La columna 7 «aplica a usuarios a partir de los 10 años de edad», y la
  //     edad se DERIVA de la fecha de nacimiento en `America/Guayaquil`.
  //
  // NINGUNO es un `CATALOG_CONCEPT_*`: el concepto enviado existe, es del
  // catálogo correcto y está vigente — lo que no encaja es con OTRO campo de la
  // ficha, y lo que hay que hacer es distinto. Y ninguno puede ser un `CHECK`:
  // los dos primeros dependen de qué fila de otro catálogo es «Kichwa» o
  // «Ecuador», y el tercero de una edad que se mueve sola con el calendario.
  'PEOPLE_REQUIRES_KICHWA_NATIONALITY',
  'SEXUAL_ORIENTATION_BELOW_MINIMUM_AGE',
  // PA-071, 10-10-2026. Column 8 carries the same note as column 7 («aplica a
  // usuarios a partir de los 10 años de edad», instructivo p. 47), with the
  // same derived age and the same field-level 422 on
  // `genderIdentityConceptId`.
  'GENDER_IDENTITY_BELOW_MINIMUM_AGE',
  // Grupos prioritarios del paciente (P3: PA-033..PA-042, D-026, D-027).
  //
  // Son cinco y no uno porque lo que hay que hacer es distinto en cada caso, y
  // quien lo lee está delante del paciente:
  //
  //   * `PRIORITY_GROUP_NOT_RECORDABLE` (422) — se intentó guardar «adulto
  //     mayor» o «niña, niño o adolescente», que salen de la fecha de
  //     nacimiento y NO se guardan (PA-035). Guardarlos sería un dato que
  //     caduca cada cumpleaños.
  //   * `PRIORITY_GROUP_PERIOD_INVALID` (422) — el periodo no se sostiene:
  //     termina antes de empezar, o es un embarazo sin fecha probable de parto
  //     ni fecha de fin (PA-036). Sin fin, el embarazo ordenaría la lista de
  //     espera para siempre, que es exactamente la columna booleana que este
  //     diseño existe para evitar.
  //   * `PRIORITY_GROUP_EVIDENCE_REQUIRED` (422) — se marcó «acreditado» sin
  //     decir con qué documento (PA-038).
  //   * `PRIORITY_GROUP_RESTRICTED` (403) — los cuatro grupos de la SEGUNDA
  //     frase del art. 35 (D-027) exigen `patient:priority:protected` para
  //     REGISTRARSE. Al LEER no se rechaza: se omiten, porque un 403 sobre una
  //     lectura confirmaría que esa fila existe, y eso es el oráculo que
  //     PA-024 evita para el registro entero.
  //   * `PRIORITY_GROUP_NOT_FOUND` (404) — la fila no existe, es de otro
  //     paciente o es una que quien pregunta no puede ver. Las tres responden
  //     igual, por lo mismo que `PATIENT_NOT_FOUND`.
  //   * `PRIORITY_GROUP_ALREADY_CLOSED` (409) — cerrar un registro que ya
  //     estaba cerrado. El primer cierre se conserva (PA-037).
  'PRIORITY_GROUP_ALREADY_CLOSED',
  'PRIORITY_GROUP_EVIDENCE_REQUIRED',
  'PRIORITY_GROUP_NOT_FOUND',
  'PRIORITY_GROUP_NOT_RECORDABLE',
  'PRIORITY_GROUP_PERIOD_INVALID',
  'PRIORITY_GROUP_RESTRICTED',
  // PA-084 (D-314 §1). `PATIENT_MINIMAL_REGISTRATION_ONLY` (403) — quien solo
  // registra llegadas (`agenda:arrival`) abrió una ficha con más que nombres,
  // documento, sexo y fecha de nacimiento. Se rechaza entera: recortarla en
  // silencio perdería lo que se tecleó.
  'PATIENT_MINIMAL_REGISTRATION_ONLY',
  'PERMISSION_DENIED',
  // Configuración, C3 (CF-060..CF-066). `HOLIDAY_DUPLICATE` lo produce la base
  // —`holiday_date_scope_unique`, un índice `UNIQUE NULLS NOT DISTINCT` que
  // cubre los dos alcances de CF-060— y el adaptador lo traduce al código que
  // la spec fija. `PARAM_OUT_OF_RANGE` es 422 y NOMBRA el rango, que es la
  // mitad de CF-065 que sirve de algo. `SITE_PARAMETERS_NOT_FOUND` existe
  // porque `SITE_NOT_FOUND` ya es de `organization`, dueño de la sede, y dos
  // clases con el mismo código son dos situaciones que el cliente no puede
  // distinguir; además es lo único que este módulo puede afirmar con
  // honestidad, porque no es el dueño de la sede.
  'HOLIDAY_DUPLICATE',
  'HOLIDAY_NOT_FOUND',
  'PARAM_OUT_OF_RANGE',
  'SITE_PARAMETERS_NOT_FOUND',
  // D-021, 14-08-2026. La duración configurada no es múltiplo del átomo de la
  // agenda. Lo responden TRES módulos —`specialties` por la duración base
  // (SP-021), `staff` por la excepción del médico (SP-022) y `configuration`
  // por el átomo mismo cuando se cambia (CF-062)— y por eso la clase vive en
  // `shared/domain/errors`, como `CONSULTATION_NOT_FOUND`. NO es
  // `PARAM_OUT_OF_RANGE`: 25 minutos sobre una rejilla de 10 está dentro del
  // rango 5..240 y aun así no se puede reservar, así que un cliente que
  // ramificara por el mismo código tendría que leer el texto en español para
  // saber qué corregir.
  'DURATION_NOT_SLOT_MULTIPLE',
  // Organización, O1 y O2 (ADR-011). Los duplicados y los «en uso» son 409 y
  // los produce la base —índices únicos y FK RESTRICT—: el adaptador los
  // traduce por nombre de constraint al código que la spec fija. «En uso»
  // ofrece desactivar en lugar de borrar, que es la otra mitad de OR-006 y
  // OR-022. `ESTABLISHMENT_NOT_FOUND` no es corrupción de datos: una
  // instalación recién montada no tiene establecimiento hasta que alguien
  // rellena el formulario, y OR-001 prohíbe operar hasta entonces.
  'EMISSION_POINT_CODE_IN_USE',
  'EMISSION_POINT_DUPLICATE',
  'SRI_ESTABLISHMENT_CODE_DUPLICATE',
  'EMISSION_POINT_NOT_FOUND',
  'ESTABLISHMENT_NOT_FOUND',
  'MSP_UNICODE_DUPLICATE',
  'SITE_MSP_UNICODE_IN_USE',
  // SRI (sri/SPEC.md §8). El comprobante electrónico y el certificado del
  // emisor. Uno solo para «no existe» y «fuera de alcance» (SRI-065); uno solo
  // para «no es .p12» y «clave equivocada» (SRI-081), que distinguidos son un
  // oráculo para quien adivina la clave de un fichero robado.
  'SRI_CERTIFICATE_EXPIRED',
  'SRI_CERTIFICATE_INVALID',
  'SRI_CERTIFICATE_STORE_NOT_CONFIGURED',
  'SRI_CERTIFICATE_TOO_LARGE',
  'SRI_RESEND_DAILY_LIMIT',
  'SRI_RESEND_DELIVERY_NOT_FAILED',
  'SRI_RESEND_FAILED',
  'SRI_VOUCHER_NOT_AUTHORISED',
  'SRI_VOUCHER_NOT_FOUND',
  'SRI_VOUCHER_NOT_RETRIABLE',
  // SRI-110 (D-262). Sólo se renumera lo devuelto únicamente con el 45 y
  // nunca autorizado (409).
  'SRI_VOUCHER_NOT_RENUMBERABLE',
  // SRI-116. Antes de renumerar se pregunta al SRI por la clave devuelta: si
  // la autorizó, queda autorizada (409); si no contesta, no se renumera (503).
  'SRI_VOUCHER_AUTHORISED_AFTER_ALL',
  'SRI_RENUMBER_UNCHECKED',
  'SITE_IN_USE',
  // OR-032. La sede nace con su establecimiento: sin él, no hay sede.
  'SITE_ESTABLISHMENT_REQUIRED',
  'SITE_NOT_FOUND',
  'SITE_ROOM_DUPLICATE',
  'SITE_ROOM_IN_USE',
  'SITE_ROOM_NOT_FOUND',
  // Especialidades, C1. Los duplicados y los «en uso» son 409 y los produce la
  // base (índices únicos funcionales y FK RESTRICT): el adaptador los traduce
  // por nombre de constraint al código que la spec fija (SP-003, SP-006,
  // SP-025, SP-026). «En uso» ofrece desactivar en lugar de borrar, que es la
  // otra mitad del requisito. Los dos de asignación son del servicio: SP-005
  // exige exactamente una especialidad principal, y SP-004 prohíbe asignar
  // una especialidad desactivada a un profesional que no la tenía.
  // Profesionales, S1 y S2 (ADR-011). `PRACTITIONER_NOT_FOUND`,
  // `PRIMARY_SPECIALTY_REQUIRED` y `SPECIALTY_INACTIVE` ya existían emitidos
  // desde `specialties`: al saldarse la deuda el 13-08-2026 cambiaron de
  // emisor, no de cadena — el `code` es contrato público y renombrarlo rompe
  // clientes. Los nuevos: el ACESS vencido impide FIRMAR y nunca agendar
  // (D-009, ST-004), y el ausente se distingue del vencido a propósito porque
  // lo que hay que hacer es distinto —registrarlo frente a renovarlo—; el
  // profesional con historial no se borra, se desactiva (ST-010); y una regla
  // o una reserva en una sede donde no atiende se rechaza (ST-007).
  //
  // `SCHEDULE_RULE_OVERLAP` NO está aquí: lo produce el EXCLUDE
  // `schedule_rule_no_overlap` y se registra en `staff.constraints.ts`, que es
  // su enumeración, igual que `PRACTITIONER_SLOT_TAKEN`.
  'ACESS_EXPIRED',
  'ACESS_MISSING',
  'INVALID_SCHEDULE_RULE',
  'PRACTITIONER_IN_USE',
  'PRACTITIONER_NOT_FOUND',
  'PRACTITIONER_NOT_IN_SITE',
  'PRACTITIONER_NOT_SCHEDULABLE',
  'PRIMARY_SPECIALTY_REQUIRED',
  'SCHEDULE_RULE_NOT_EDITABLE',
  'SCHEDULE_RULE_NOT_FOUND',
  // ADR-013 (11-10-2026). `SERVICE_TYPE_*` se fueron con la tabla: la
  // consulta es un servicio. Lo que no es una consulta activa responde esto.
  'CONSULTATION_NOT_FOUND',
  'SPECIALTY_DUPLICATE',
  'SPECIALTY_INACTIVE',
  'SPECIALTY_IN_USE',
  'SPECIALTY_NOT_FOUND',
  // Auth, A2 (AU-020..AU-034): la administración de cuentas, roles y permisos.
  // A diferencia de los códigos de SESIÓN, que son deliberadamente vagos para
  // no enumerar al personal ante un anónimo, estos responden a quien ya tiene
  // `user:manage` y está mirando la lista: ser específico aquí no relaja
  // AU-002, es otro modelo de amenaza.
  //
  // `CANNOT_DEMOTE_SELF` es el que protege la instalación (AU-024) y cubre las
  // tres formas de dejarla sin administrador: desactivarse a uno mismo,
  // quitarse el propio `user:manage`, y borrar o desactivar el último rol que
  // lo concede. Es 422 y no 403 a propósito: quien llama está perfectamente
  // autorizado; lo que pide es un estado al que el sistema no debe poder
  // llegar. `SYSTEM_ROLE_PROTECTED` y `UNKNOWN_PERMISSION` son 422 por lo
  // mismo. `ROLE_IN_USE` es 409 y ofrece desactivar, igual que `SITE_IN_USE`.
  //
  // `CANNOT_GRANT_TO_SELF` no es una regla nueva: `user_role_grant_no_self_grant`
  // está en la base desde la migración de roles, con su porqué al lado —«la
  // pregunta de auditoría "quién dio a esta persona acceso a las historias" no
  // puede responderse "ella misma"»—. Construir las pantallas es lo que le ha
  // dado por fin una forma de alcanzarse, y el código es lo que convierte un
  // `CHECK_FAILED` en una frase sobre la que una clínica puede actuar.
  'CANNOT_DEMOTE_SELF',
  'CANNOT_GRANT_TO_SELF',
  // Auth, A4 (AU-035, D-014). Reiniciar el propio segundo factor. Es 422 por
  // lo mismo que los dos de arriba: quien llama está autorizado, y lo que pide
  // es un estado al que no debe poder llegarse por esta puerta.
  //
  // No es simetría con AU-024. La ruta exige una sesión completa, y una sesión
  // completa significa que el segundo factor YA funcionó: nunca podría ser un
  // camino de recuperación, sólo una forma de que quien tenga una sesión viva
  // de esa cuenta —un portátil desbloqueado— le retire el factor y a partir de
  // ahí entre con la contraseña sola. Y dejaría al autor y al sujeto siendo la
  // misma persona, que es justo lo que hace inútil la entrada de bitácora que
  // AU-035 exige.
  'CANNOT_RESET_OWN_MFA',
  // Auth, primera credencial (AU-021 y AU-026..AU-029, D-013 resuelta el
  // 13-08-2026).
  //
  // `INVALID_CREDENTIAL_TOKEN` es UNO SOLO para tres situaciones —enlace
  // desconocido, ya usado y caducado— y eso es el requisito, no una
  // simplificación: el endpoint es PÚBLICO por necesidad —quien no puede
  // iniciar sesión es justo quien tiene que alcanzarlo— y distinguirlas lo
  // convierte en un oráculo sobre el propio secreto. Es 422 y no 404 porque un
  // 404 diría «este token no existe», que es exactamente lo que no puede
  // decirse.
  //
  // Los dos del correo son fallos de un servicio externo y se distinguen por
  // lo que hay que hacer: `MAIL_NOT_CONFIGURED` (502, no reintentable) es
  // configuración que falta y nombra la variable; `MAIL_DELIVERY_FAILED` (503
  // con `Retry-After`) es un servidor que no aceptó el mensaje y puede
  // aceptarlo dentro de un minuto. Ninguno de los dos hace fracasar el alta de
  // la cuenta (AU-029): la respuesta lleva `invitationSent: false` y el error
  // queda en el registro.
  'INVALID_CREDENTIAL_TOKEN',
  'MAIL_DELIVERY_FAILED',
  'MAIL_NOT_CONFIGURED',
  'ACCOUNT_EMAIL_FIXED',
  'EMAIL_ALREADY_REGISTERED',
  'ROLE_CODE_DUPLICATE',
  'ROLE_IN_USE',
  'ROLE_NOT_FOUND',
  'SYSTEM_ROLE_PROTECTED',
  'UNKNOWN_PERMISSION',
  // El hermano de `UNKNOWN_PERMISSION`, y lo contrario: el código SÍ declara el
  // permiso y es la tabla `permission` de ESTA instalación la que aún no lo
  // tiene. Ocurre entre desplegar una versión que declara uno nuevo y correr
  // `pnpm db:seed:auth`, y hasta ahora salía por la puerta genérica de la base
  // —`RELATED_RECORD_MISSING`, «Datos inválidos»— sobre un formulario donde
  // nada era inválido. Es 409 y no 422 porque lo que impide la operación es el
  // estado de la instalación, no lo que se envió.
  'PERMISSION_NOT_INSTALLED',
  'USER_NOT_FOUND',
  'PRINCIPAL_UNAVAILABLE',
  'REFRESH_TOKEN_REUSE_DETECTED',
  // Agenda, AG-071: el consultorio pedido es de otra sede. Nada en el esquema
  // ata `agenda_entry.room_id` a `agenda_entry.site_id` —la única garantía es
  // la clave foránea contra `site_room(id)`—, así que por el cuerpo de la
  // petición se ocupaba un recurso físico de una sede sobre la que quien
  // reserva no tiene alcance, y la entrada no aparecía nunca en la agenda de
  // esa sede, que filtra por `site_id`. Es 422 y no 403: el dato enviado es
  // incoherente, y responder «acceso denegado» diría de qué sede es el
  // consultorio a quien no puede saberlo.
  'ROOM_NOT_IN_SITE',
  'ROUTE_NOT_SECURED',
  // AU-036. El token de acceso pertenece a una sesión que ya se cerró: se
  // reinició el segundo factor, se cambió la contraseña o se desactivó la
  // cuenta. Es distinto de `INVALID_TOKEN` a propósito —ése es «esto no lo
  // firmamos nosotros», y su motivo se oculta porque separa caducado de
  // falsificado—, y no revela nada a quien ya tiene el token en la mano. Lo que
  // gana es que la interfaz mande a esa persona a iniciar sesión con la frase
  // que corresponde. Ver `SessionRevokedError`.
  'SESSION_REVOKED',
  // AU-040. La sesión llegó a su tope de vida contado desde el inicio de
  // sesión (D-063). No es `SESSION_REVOKED`: nadie la cerró, y la frase de
  // aquél —«cambiaron su contraseña»— sería mentira. Ver `SessionExpiredError`.
  'SESSION_EXPIRED',
  'SESSION_USER_MISSING',
  'SITE_SCOPE_DENIED',
  // Agenda: la hora de inicio no cae en el borde de un cupo de la regla. Es
  // distinto de `INVALID_SLOT_DURATION` a propósito: una cita de 08:10 a 08:30
  // dura exactamente un cupo y aun así parte la rejilla en dos huecos que ya
  // nadie puede reservar. Lo que hay que corregir es la hora de inicio, no la
  // de fin, y un solo código obligaría a leer el texto para saber cuál.
  'SLOT_NOT_ALIGNED',
  'WEAK_PASSWORD',

  // ═════════════════════════════════════════════════════════════════════════
  // Facturación, B1 y B2. Añadidos AL FINAL a propósito: este archivo lo tocan
  // varios módulos a la vez, y reordenar o intercalar convierte un añadido en
  // un diff que nadie puede revisar.
  // ═════════════════════════════════════════════════════════════════════════
  //
  // El catálogo de prestaciones (BI-010 a BI-015) y las tarifas del SRI
  // (BI-013, BI-020, BI-026). `BILLABLE_SERVICE_IN_USE` y `TAX_RATE_IN_USE`
  // son 409 y dicen la salida —desactivar, no borrar—: la prestación que
  // nombra una factura de hace ocho meses tiene que seguir existiendo para
  // que esa factura se pueda leer. `TAX_RATE_REQUIRED` es 422 y vive en el
  // servicio y no sólo en el DTO (D-A-006): el sistema NO deduce la tarifa de
  // ninguna característica de la prestación, porque el 0 % de la LRTI art.
  // 56.2 depende del PRESTADOR y excluye la estética, y una regla que lo
  // dedujera acertaría casi siempre y fallaría donde hay fiscalización.
  'BILLABLE_SERVICE_INACTIVE',
  'BILLABLE_SERVICE_IN_USE',
  'BILLABLE_SERVICE_NOT_FOUND',
  // BI-184. La factura lleva lo que caja vio al emitir: si otra caja cambió
  // los cargos pendientes entretanto, 409 y se vuelve a mirar.
  // BI-362, BI-363, BI-366 (ADR-001 §5): la cabecera `Idempotency-Key` de
  // emitir, cobrar, nota de crédito, enviar a caja y cerrar caja. Declarados en
  // `shared/`: el interceptor que los lanza es transversal.
  'IDEMPOTENCY_KEY_IN_PROGRESS',
  'IDEMPOTENCY_KEY_INVALID',
  'IDEMPOTENCY_KEY_REUSED',
  'INVOICE_CHARGES_CHANGED',
  // BI-278, BI-279, BI-284 (ADR-013). El tipo del servicio dice qué lleva: la
  // especialidad y la duración son de una consulta, la extensión de orden de
  // lo que se pide (422); y una consulta nace con las dos (422).
  'SERVICE_KIND_MISMATCH',
  'CONSULTATION_INCOMPLETE',
  // BI-298. Una consulta activa por especialidad y visita (409).
  'CONSULTATION_DUPLICATE',
  // BI-281. El código que ya salió en una factura no cambia (409).
  'SERVICE_CODE_INVOICED',
  // BI-256, BI-286 (D-159). La marca del 024 va en un procedimiento con su
  // código, y ese código es del tarifario (422).
  'SERVICE_NOT_A_PROCEDURE',
  'SERVICE_PROCEDURE_NOT_IN_TARIFF',
  // BI-256, BI-286: el código de un procedimiento marcado no se mueve, y un
  // procedimiento lo cobra un solo servicio (409).
  'SERVICE_CONSENT_TIE_LOCKED',
  'SERVICE_PROCEDURE_TAKEN',
  // BI-285: el Código MSP que ya salió en facturas no cambia.
  'SERVICE_TARIFF_CODE_INVOICED',
  'TAX_RATE_IN_USE',
  'TAX_RATE_NOT_FOUND',
  'TAX_RATE_REQUIRED',
  // BI-024 (D-172). La revisión firma la tarifa que se vio: si cambió
  // entretanto, 409 y se vuelve a mirar.
  'TAX_REVIEW_RATE_CHANGED',
  // Pagadores (BI-030 a BI-034). Son filas y no un `enum` del código, así que
  // se pueden agotar: `LAST_ACTIVE_PAYER` (409) impide dejar la instalación
  // sin ninguno activo, que es una clínica que no puede abrir una sola cuenta.
  // `PAYER_RUC_REQUIRED` (422) es la ÚNICA ramificación por `kind` del módulo
  // y es distinta de `INVALID_RUC`, que ya existe y comprueba el dígito: aquí
  // el dato falta, allí está mal, y lo que hay que hacer no es lo mismo.
  'LAST_ACTIVE_PAYER',
  'PAYER_INACTIVE',
  'PAYER_IN_USE',
  'PAYER_NOT_FOUND',
  'PAYER_RUC_REQUIRED',
  // Parametrización (BI-140 a BI-147). Los medios de pago son filas como los
  // pagadores, y se agotan igual: `LAST_ACTIVE_PAYMENT_METHOD` (409) impide
  // dejar caja sin ninguno. El nombre repetido lo rechaza la base
  // (`payment_method_name_unique` → `PAYMENT_METHOD_NAME_TAKEN`).
  'DISCOUNT_LIMIT_ROLE_NOT_FOUND',
  // Los descuentos (B4, BI-063, BI-244, BI-246). Por encima del límite del
  // rol, `DISCOUNT_EXCEEDS_LIMIT` (403) dice que falta otra persona;
  // `DISCOUNT_NOT_AUTHORISED` (403), que la nombrada no puede autorizar;
  // autorizarse a sí mismo es `SELF_AUTHORISATION_DENIED`, el de AG-103.
  // `CHARGE_HAS_DISCOUNT` (409) frena cambiar el importe de una línea
  // rebajada, y `CHARGE_NOT_CONFIRMED` (409) rebajar una propuesta.
  'DISCOUNT_EXCEEDS_LIMIT',
  'DISCOUNT_NOT_AUTHORISED',
  'CHARGE_HAS_DISCOUNT',
  'CHARGE_NOT_CONFIRMED',
  'LAST_ACTIVE_PAYMENT_METHOD',
  'PAYMENT_METHOD_NAME_TAKEN',
  'PAYMENT_METHOD_NOT_FOUND',
  // BI-306, BI-307 (D-262). El «próximo número» de un punto de emisión: con
  // motivo (422), y nunca hasta el mayor usado (409, también de la base).
  'NUMBERING_REASON_REQUIRED',
  'NUMBERING_BELOW_USED',
  // BI-306. Un punto de otra sede, o un tipo que no es 01 ni 04 (404).
  'NUMBERING_EMISSION_POINT_NOT_FOUND',
  // Los cobros y el cierre de caja (B6, BI-101 a BI-105, BI-247 a BI-253).
  // El saldo, la caja cerrada y la foto del cierre los arbitra la base
  // (`trg_payment_guard`, `trg_payment_only_reverses`,
  // `cash_session_one_per_day`); el adaptador traduce sus frases a éstos.
  'PAYMENT_EXCEEDS_BALANCE',
  'CASH_SESSION_CLOSED',
  'CASH_SESSION_ALREADY_CLOSED',
  'CASH_SESSION_CHANGED',
  'CASH_SESSION_EMPTY',
  'PAYMENT_NOT_FOUND',
  'CASH_SESSION_NOT_FOUND',
  // B26 (D-360 §5.1, BI-330, BI-331). El visto bueno de quien supervisa:
  // con diferencia pide nota (422), nadie el suyo (422), uno por cierre (409).
  // La base lo garantiza igual (`trg_cash_session_review_guard`, la clave).
  'CASH_REVIEW_NOTE_REQUIRED',
  'CASH_REVIEW_OWN_CLOSE',
  'CASH_SESSION_ALREADY_REVIEWED',
  // BI-355 (D-362 §1). La descarga del CSV de saldos no pudo anotarse en la
  // bitácora: no sale (503, reintentable).
  'EXPORT_NOT_RECORDED',
  'PAYMENT_ALREADY_REVERSED',
  'PAYMENT_METHOD_INACTIVE',
  'PAYMENT_METHOD_MISMATCH',
  'INVOICE_NOT_PAYABLE',
  // El tarifario (BI-040 a BI-047). `PRICE_NOT_FOUND` es 422 y NOMBRA LOS
  // TRES DATOS con los que se buscó —prestación, pagador y fecha de
  // servicio—: quien está en caja tiene que poder decir si falta el precio, si
  // el pagador no es el que toca o si la fecha se tecleó mal, y un error que
  // no los distingue manda a alguien a buscar en el sitio equivocado.
  // El solape de vigencias NO está aquí: lo produce `price_temporal_unique` y
  // sale por el mapeo de PostgreSQL, que tiene su propia tabla.
  'PRICE_ENTRY_NOT_FOUND',
  'PRICE_LIST_NOT_FOUND',
  'PRICE_NEGATIVE_AMOUNT',
  'PRICE_NOT_EDITABLE',
  'PRICE_NOT_FOUND',
  'PRICE_PERIOD_INVALID',
  // El tarifario que se exhibe al público (BI-110 a BI-115, LOS art. 184).
  'TARIFF_PUBLICATION_EMPTY',
  'TARIFF_PUBLICATION_NOT_FOUND',
  // La cuenta y el cargo (BI-033, BI-057, BI-071, BI-072, BI-135).
  // `ACCOUNT_NOT_FOUND` no distingue «no existe» de «es de otra sede», por lo
  // mismo que `AGENDA_ENTRY_NOT_FOUND`: una cuenta confirma que un paciente
  // estuvo. `ACCOUNT_HAS_BILLED_CHARGES` (409) es el cambio de pagador con un
  // cargo ya facturado (BI-198), y `ACCOUNT_HAS_OPEN_CHARGES` (409)
  // ENUMERA los cargos que impiden cerrar, con identificadores y sin nombres
  // de prestación (BI-007).
  // BI-305. Also the database's code for the same fact (BI-070).
  'ACCOUNT_ALREADY_OPEN_FOR_ENCOUNTER',
  'ACCOUNT_CLOSED',
  'ACCOUNT_HAS_BILLED_CHARGES',
  'ACCOUNT_HAS_OPEN_CHARGES',
  // BI-237 (D-184.2): cerrar sin nada facturado pide el motivo de no cobrar.
  'ACCOUNT_NO_CHARGE_REASON_REQUIRED',
  'ACCOUNT_NOT_FOUND',
  'INVALID_CHARGE_QUANTITY',
  // Del acto clínico al cargo (BI-150 a BI-158), que es el paso de la consulta
  // a la caja.
  //
  //   * `BILLING_ENCOUNTER_NOT_FOUND` (404) — la atención no existe o es de
  //     otra sede. **No es `ENCOUNTER_NOT_FOUND`**, que es del módulo clínico:
  //     dicen lo mismo y contestan a preguntas distintas, igual que
  //     `ORDER_ENCOUNTER_NOT_FOUND`.
  //   * `PAYER_REQUIRED_TO_OPEN_ACCOUNT` (422) — enviar a caja una atención sin
  //     cuenta necesita saber quién paga, porque `patient_account.payer_id` es
  //     NOT NULL y de él sale la lista que congela cada cargo (BI-121). NO es
  //     una puerta a la atención: nada clínico llama a esta ruta.
  //   * `CHARGE_NOT_FOUND` (404) — mismo silencio que `ACCOUNT_NOT_FOUND`.
  //   * `CHARGE_ITEM_ALREADY_INVOICED` (409) — BI-056, y el texto NOMBRA LA
  //     SALIDA: no hay botón de editar factura que buscar, hay nota de crédito.
  //   * `CHARGE_ALREADY_VOIDED` (409) — BI-059, un cargo quitado no se quita
  //     otra vez; vuelve con «Deshacer» (BI-195).
  //   * `CHARGE_NOT_REMOVED` (409) — BI-195, deshacer un cargo que no está
  //     quitado. `CHARGE_HAS_AMOUNT` (409) — BI-196, «No se cobra» es del
  //     cargo de $0; uno con importe se quita.
  //   * `ACT_ALREADY_CHARGED` (409) — lo levanta uno de los tres índices únicos
  //     parciales de `charge_item`, no una comprobación previa: es lo que hace
  //     cierto «pulsar dos veces no duplica» con dos cajeras a la vez.
  'ACT_ALREADY_CHARGED',
  'BILLING_ENCOUNTER_NOT_FOUND',
  'CHARGE_ALREADY_VOIDED',
  'CHARGE_HAS_AMOUNT',
  'CHARGE_ITEM_ALREADY_INVOICED',
  'CHARGE_NOT_FOUND',
  'CHARGE_NOT_REMOVED',
  'PAYER_REQUIRED_TO_OPEN_ACCOUNT',
  // La factura (BI-080 a BI-090). Los cuatro primeros son del RECEPTOR, que
  // es la mitad que le cuesta dinero real al paciente:
  //
  //   * `INVOICE_RECEIVER_REQUIRED` (422) — falta un dato del receptor, y el
  //     error dice CUÁL.
  //   * `FINAL_CONSUMER_NOT_CONFIRMED` (422) — «Consumidor Final» es una
  //     excepción explícita y jamás el valor por defecto (D-A-007, BI-081):
  //     emitir así DESTRUYE la rebaja de gastos personales del paciente y
  //     desde 2026 esa factura ya no se puede ni anular. La confirmación es
  //     del SERVIDOR y no de un diálogo, porque una advertencia que sólo vive
  //     en la pantalla desaparece en cuanto alguien llama a la ruta desde un
  //     atajo de caja.
  //   * `INVOICE_RECEIVER_IS_PAYER` (422) — la factura de un reembolso va a
  //     nombre del paciente o del titular de la póliza, nunca de la
  //     aseguradora (BI-087, REQ-084). La spec no le puso código; reutilizar
  //     `INVOICE_RECEIVER_REQUIRED` diría que falta un campo que está lleno.
  //   * `INVOICE_NOT_FOUND` (404) — mismo silencio que `ACCOUNT_NOT_FOUND`.
  //
  // `INVOICE_IMMUTABLE` (409) es el disparador `trg_invoice_immutable`
  // traducido en el repositorio, no una regla escrita otra vez: NINGUNA ruta
  // de este módulo modifica una factura —esa ausencia ES BI-090—, así que
  // llegar aquí significa que alguien escribió por debajo de la aplicación. El
  // texto nombra la salida, la nota de crédito, porque no hay botón de editar
  // que buscar y no lo va a haber.
  'EMISSION_POINT_INACTIVE',
  'FINAL_CONSUMER_NOT_CONFIRMED',
  'INVOICE_HAS_NO_ITEMS',
  'INVOICE_SERVICE_CODE_TOO_LONG',
  'INVOICE_IMMUTABLE',
  'INVOICE_NOT_FOUND',
  'INVOICE_RECEIVER_IS_PAYER',
  'INVOICE_RECEIVER_REQUIRED',
  // Corregir una factura (BI-091 a BI-097, BI-208 a BI-218, inventario CA-8
  // y CA-9). La nota de crédito es la única forma de corregir lo autorizado;
  // lo devuelto por el SRI se corrige y se reenvía con la misma clave.
  // BI-303, BI-304 (D-212 §2).
  'CREDIT_NOTE_NOT_EDITABLE',
  'CREDIT_NOTE_NOT_FOUND',
  'CREDIT_NOTE_REASON_KIND_FIXED',
  'CREDIT_NOTE_WITHDRAWAL_REASON_REQUIRED',
  'CREDIT_NOTE_EXCEEDS_INVOICE',
  'CREDIT_NOTE_FINAL_CONSUMER',
  'CREDIT_NOTE_INVOICE_NOT_AUTHORISED',
  'CREDIT_NOTE_INVOICE_VOIDED',
  'CREDIT_NOTE_LINE_ALREADY_CREDITED',
  'CREDIT_NOTE_LINE_NOT_IN_INVOICE',
  'CREDIT_NOTE_REASON_REQUIRED',
  'CREDIT_NOTE_WINDOW_EXPIRED',
  'CORRECTION_AWAITS_CREDIT_NOTE',
  'INVOICE_NOT_EDITABLE',
  // ─── Encounter, H1/H2/H4 (EN-001 a EN-034, EN-060 a EN-068, EN-126 a
  // EN-147). La atención: abrirla, documentarla y cerrarla.
  //
  // Son muchos y no uno por familia porque lo que hay que hacer es distinto en
  // cada caso, y quien lo lee está con el paciente delante:
  //
  //   * `ENCOUNTER_NOT_FOUND` (404) — no existe, o es de una sede fuera del
  //     alcance. UN SOLO MENSAJE PARA LAS DOS, como `AGENDA_ENTRY_NOT_FOUND`:
  //     distinguirlas confirmaría atenciones ajenas a quien adivina
  //     identificadores.
  //   * `PATIENT_CHART_NOT_OPEN` (409) — la ficha no existe o la absorbió una
  //     fusión. Es el art. 4 del A.M. 00115-2021 —la historia se abre ANTES de
  //     atender— y lo que prohíbe es el atajo de crear la ficha desde la
  //     pantalla de atención, que es como nacen los duplicados que PA-043
  //     existe para arreglar. NO nombra el MRN superviviente, a diferencia de
  //     `PATIENT_MERGED`: aquí quien llama puede no tener la ficha en la mano.
  //   * `ENCOUNTER_APPOINTMENT_MISMATCH` (422) — la cita es de otro paciente.
  //     Lo garantiza `trg_encounter_matches_appointment`; el código es lo que
  //     convierte su rechazo en una frase. Es el peor error posible de este
  //     sistema: atender al paciente equivocado en el cupo de otro escribe el
  //     acto en la historia equivocada.
  //   * `APPOINTMENT_NOT_ATTENDABLE` (409) — la cita está anulada o marcada
  //     como inasistencia. ES EL REVERSO DE `AGENDA_ENTRY_HAS_ENCOUNTER` y con
  //     él se cierra AG-045: aquélla la emite `agenda` al anular, ésta la
  //     emite `encounter` al atender, y entre las dos exactamente una de las
  //     dos operaciones gana.
  //   * `ENCOUNTER_ALREADY_CLOSED` (409) — contenido clínico nuevo sobre una
  //     atención que ya no está viva. La salida es enmendar lo escrito o abrir
  //     otra atención (EN-006), y el mensaje lo dice.
  //   * `DISCHARGE_CONDITION_REQUIRED` (422) — dar el alta o cerrar sin decir
  //     cómo terminó. ES POR ESTE CÓDIGO POR LO QUE NO HAY CIERRE AUTOMÁTICO
  //     (EN-145): un proceso nocturno tendría que inventarse el hecho clínico.
  //   * `ENCOUNTER_STATE_TRANSITION_INVALID` (409) — la tabla de EN-132 no
  //     admite ese par. UNO SOLO PARA TODOS: reabrir una cerrada, saltarse el
  //     alta y suspender una ya dada de alta son el mismo hecho —«desde donde
  //     está, eso no»— y el mensaje dice en qué estado está y qué se puede
  //     hacer desde ahí.
  //   * `ENCOUNTER_CLOSER_NOT_AUTHOR` (403) y
  //     `SUBSTITUTE_CLOSURE_REASON_REQUIRED` (422) — D-A-010. El primero es
  //     «esto lo cierra quien la abrió»; el segundo es lo que cuesta la
  //     excepción cuando quien la abrió ya no está. Con `record:sign` el
  //     primero NO salta: se cierra dejando constancia.
  //   * `PRACTITIONER_PROFILE_REQUIRED` (403) — la cuenta no tiene ficha
  //     profesional y el acto va firmado por un profesional. `closed_by_id`,
  //     `author_id` y `signed_by_id` son claves foráneas a `practitioner`, así
  //     que sin este código el caso salía como `RELATED_RECORD_MISSING` sobre
  //     un formulario donde nada estaba mal.
  //   * `PRACTITIONER_NOT_LICENSED` (403) — el registro ACESS no está vigente
  //     el día de la firma: sin número, sin caducidad o vencido (EN-029,
  //     ST-002). Distinto de `ACESS_EXPIRED` de `staff` a
  //     propósito: aquél responde «no se puede dar de alta», éste «no puede
  //     firmar hoy», y las dos reglas viven donde está su razón de ser.
  //   * `BMI_IS_DERIVED` (422) — se envió el IMC. Se RECHAZA y no se ignora:
  //     `trg_encounter_vitals_bmi` lo sobrescribe, así que descartarlo en
  //     silencio dejaría a quien lo tecleó creyendo que su número es el que
  //     está en el expediente.
  //   * `ANTHROPOMETRY_PENDING` (422) — EN-217 (D-132 B). Se firma la 002
  //     sin la antropometría que el instructivo hace obligatoria en menores
  //     de 5 años y embarazadas. La toma ya no se rechaza (`VITALS_REQUIRED`
  //     se retiró): se guarda, y la firma lo exige; la base también.
  //   * `CLINICAL_NOTE_NOT_FOUND` (404), `UNKNOWN_CLINICAL_FORM` (422) y
  //     `NOTE_CONTENT_INCOMPLETE` (422) — la nota no existe en esa atención,
  //     el formulario no está configurado, o falta una de las secciones que el
  //     art. 6 pone en el contenido mínimo de la HCU.
  //   * `NOTE_ALREADY_SIGNED` (409) — REQ-005. Lo garantiza
  //     `trg_clinical_note_immutable`, que levanta `insufficient_privilege`;
  //     el disparador es la garantía y este código es lo que evita que salga
  //     como un 403 diciéndole al médico que no tiene permisos cuando lo que
  //     pasa es que la nota está firmada.
  //   * `AMENDMENT_REASON_REQUIRED` (422) y `NOTE_NOT_AMENDABLE` (409) — la
  //     enmienda sin motivo, y la enmienda de un borrador, de una versión ya
  //     sustituida o de una retractada. El motivo se exige en el DTO, en el
  //     servicio y en la base, por lo mismo que `CANCELLATION_REASON_REQUIRED`.
  // EN-166, EN-167 (D-077, D-080, D-082). Interrumpir una atención exige
  // motivo y origen; anularla ya no exige motivo (EN-218, D-126.2:
  // `ENCOUNTER_ANNULMENT_REASON_REQUIRED` se retiró). 422 por campo:
  // es el formulario el que se corrige. Y 409 cuando hay un borrador de otra
  // persona que la interrupción dejaría sin firmar (D-085 §2); 409 si la
  // atención tiene actos vivos que retractar antes de anularla (D-099 §1), y
  // 409 si la cita no tiene registrada la llegada (D-099 §2).
  'ENCOUNTER_HAS_LIVE_ACTS',
  'ENCOUNTER_HAS_OTHERS_DRAFTS',
  'APPOINTMENT_ARRIVAL_NOT_RECORDED',
  'ENCOUNTER_INTERRUPTION_REASON_REQUIRED',
  // EN-128. Suspender sin motivo: 422 por campo, en el servicio y en la base
  // (`encounter_on_hold_states_who_when_and_why`).
  'ENCOUNTER_HOLD_REASON_REQUIRED',
  'AMENDMENT_REASON_REQUIRED',
  'ANTHROPOMETRY_PENDING',
  // EN-240. The discharge is signed with block F unanswered.
  'SCREENING_PENDING',
  // EN-313 (D-306 §3, D-307 §10). The discharge is signed without «primera
  // vez o subsecuente» or «prevención o morbilidad»: 422, per field.
  'VISIT_CLASSIFICATION_REQUIRED',
  // EN-242 (D-188 §5). With the discharge given only the notification to the
  // authority is completed: 409, the attention's state is what refuses.
  'SCREENING_LOCKED_AFTER_DISCHARGE',
  // EN-105. The discharge «referido» with no referral standing: 422 on
  // `dischargeCondition`. EN-107. The referral or interconsultation not in
  // this attention (404), or already annulled (409).
  'REFERRAL_REQUIRED_ON_DISCHARGE',
  'REFERRAL_NOT_FOUND',
  'REFERRAL_ALREADY_CANCELLED',
  'APPOINTMENT_NOT_ATTENDABLE',
  'BMI_IS_DERIVED',
  'CLINICAL_NOTE_NOT_FOUND',
  'DISCHARGE_CONDITION_REQUIRED',
  'ENCOUNTER_ALREADY_CLOSED',
  'ENCOUNTER_APPOINTMENT_MISMATCH',
  'ENCOUNTER_CLOSER_NOT_AUTHOR',
  'ENCOUNTER_NOT_FOUND',
  'ENCOUNTER_STATE_TRANSITION_INVALID',
  'NOTE_ALREADY_SIGNED',
  // AS-140, AS-141 (E1, D-247 §7). Firmar mientras el asistente escucha la
  // atención o redacta el borrador de su nota (409): la nota no está terminada.
  'NOTE_SIGN_WHILE_LISTENING',
  'NOTE_SIGN_WHILE_DRAFTING',
  // EN-317 (D-326 a). Firmar el 002 con la atención en espera (409).
  'NOTE_SIGN_WHILE_ON_HOLD',
  // EN-229 (D-139.5). Una sola cadena 002 por atención.
  'CLINICAL_NOTE_ALREADY_OPEN',
  'NOTE_CONTENT_INCOMPLETE',
  'NOTE_NOT_AMENDABLE',
  'NOTE_TEMPLATE_INVALID',
  'NOTE_TEMPLATE_STALE',
  'PATIENT_CHART_NOT_OPEN',
  'PRACTITIONER_NOT_LICENSED',
  'PRACTITIONER_PROFILE_REQUIRED',
  'SUBSTITUTE_CLOSURE_REASON_REQUIRED',
  'UNKNOWN_CLINICAL_FORM',
  // ── H3: el bloque K del RDACAA — diagnósticos y procedimientos ──────────
  //   * `CONCEPT_WRONG_CATALOGUE` (422) — el concepto existe y es de otro
  //     catálogo. La clave foránea apunta a `catalog_concept`, que guarda
  //     TODOS los catálogos, así que garantiza que la fila existe y nada sobre
  //     qué clase de cosa es: sin este código, una parroquia del DPA se
  //     archiva como diagnóstico y lo es para siempre.
  //   * `DIAGNOSIS_CONCEPT_NOT_IN_FORCE` (422) — EN-042, REQ-029. Lo garantiza
  //     `trg_diagnosis_concept_in_force`; el disparador levanta
  //     `integrity_constraint_violation` desde PL/pgSQL, así que PostgreSQL no
  //     emite cláusula «violates … constraint "…"» y el nombre NO viaja. El
  //     mapeo sólo puede responder `INTEGRITY_RULE_FAILED`, que no le dice al
  //     médico qué código elegir. Por eso el adaptador se adelanta con la misma
  //     pregunta dentro de la misma transacción, igual que `NOTE_ALREADY_SIGNED`.
  //   * `DIAGNOSIS_PRIMARY_TAKEN` (409) — EN-043. Lo arbitra el índice único
  //     parcial `encounter_diagnosis_one_primary`; el adaptador lee el rango en
  //     uso en la misma transacción para que el rechazo sea una frase. Dos
  //     principales hacen que el reporte cuente la misma consulta dos veces en
  //     dos causas de morbilidad distintas.
  'CONCEPT_WRONG_CATALOGUE',
  'DIAGNOSIS_CONCEPT_NOT_IN_FORCE',
  'DIAGNOSIS_PRIMARY_TAKEN',
  //   * `DIAGNOSIS_PRINCIPAL_USE_INVALID` (422) — EN-235 (D-147.3). Un
  //     asterisco o una causa externa como principal. Lo garantiza
  //     `trg_encounter_diagnosis_principal_use` y llega por el mapeo; el
  //     adaptador lo pregunta antes, como `DIAGNOSIS_PRIMARY_TAKEN`.
  'DIAGNOSIS_PRINCIPAL_USE_INVALID',
  //   * `DIAGNOSIS_NOT_FOUND` (404) — EN-180, EN-183. No es de esa atención o ya
  //     se quitó: el mismo para las dos, como `ENCOUNTER_NOT_FOUND`.
  //   * `DIAGNOSIS_RETRACTION_REASON_REQUIRED` (422) — EN-214, EN-189.
  //     Con un certificado, una receta o una orden emitidos que imprimieron el código,
  //     quitar un diagnóstico dice por qué; la base lo exige también. Desde
  //     EN-213 la nota firmada y el alta ya no lo piden (D-126.2).
  //   * `DIAGNOSIS_CITED_BY_ISSUED_DOCUMENT` se retiró con ORD-121 (D-117.5):
  //     la orden congela sus diagnósticos al emitirse y ya ningún papel lee los
  //     de la atención; quitar lo que imprimió pide el motivo (EN-214).
  'DIAGNOSIS_NOT_FOUND',
  'DIAGNOSIS_RETRACTION_REASON_REQUIRED',
  //   * `DIAGNOSIS_LAST_AFTER_DISCHARGE` (409) — EN-188. Tras el alta no se
  //     deja la atención sin diagnóstico. La base lo exige también.
  //   * `DIAGNOSIS_PRIMARY_AFTER_DISCHARGE` se retiró con EN-212 (D-127): tras
  //     el alta el principal cambia de un clic, con su versión.
  'DIAGNOSIS_LAST_AFTER_DISCHARGE',
  //   * `DIAGNOSIS_PRIMARY_REQUIRED_AFTER_DISCHARGE` (409) — EN-183, EN-188
  //     (revisión del 06-10-2026). Tras el alta no se desmarca ni se quita el
  //     principal sin que otro quede principal: la salida es marcar otro
  //     (EN-183). Código nuevo y no el retirado de G2, que decía otra cosa.
  'DIAGNOSIS_PRIMARY_REQUIRED_AFTER_DISCHARGE',
  //   * `DIAGNOSIS_EDIT_REASON_REQUIRED` (422) — EN-212 (D-117.14). Cambiar el
  //     código que imprimió un certificado, una receta o una orden emitidos dice por qué.
  //   * `DIAGNOSIS_CORRECTION_REQUIRES_SIGNATURE` (403) — EN-212 (D-117.13).
  //     Tras el alta corrige la codificación quien tiene `record:sign`.
  //   * `DIAGNOSIS_SUPPORTS_MATERNITY_REST` (409) — EN-212 (D-117.15). El
  //     diagnóstico obstétrico de un reposo de maternidad no anulado.
  //   * `ENCOUNTER_ALREADY_REPORTED` (409) — EN-212 (D-117.16). La atención ya
  //     se reportó al RDACAA y nada la reenvía.
  'DIAGNOSIS_EDIT_REASON_REQUIRED',
  'DIAGNOSIS_CORRECTION_REQUIRES_SIGNATURE',
  'DIAGNOSIS_SUPPORTS_MATERNITY_REST',
  'ENCOUNTER_ALREADY_REPORTED',
  //   * `DIAGNOSIS_NOT_RESTORABLE` (409) — EN-213. «Deshacer» lo que ya se
  //     recuperó, o cuyo código volvió a registrarse.
  'DIAGNOSIS_NOT_RESTORABLE',
  //   * `PROCEDURE_NOT_FOUND` (404), `PROCEDURE_RETRACTION_REASON_REQUIRED`
  //     (422) y `PROCEDURE_NOT_RESTORABLE` (409) — EN-244 a EN-246. Corregir,
  //     quitar con motivo y restaurar un procedimiento, como un diagnóstico.
  'PROCEDURE_NOT_FOUND',
  'PROCEDURE_RETRACTION_REASON_REQUIRED',
  'PROCEDURE_NOT_RESTORABLE',
  //   * `CONSENT_024_REQUIRED` (422), `CONSENT_SIGNED_AFTER_PROCEDURE` (422),
  //     `CONSENT_REPRESENTATIVE_REQUIRED` (422), `CONSENT_WITNESS_REQUIRED`
  //     (422), `PROCEDURE_CONSENT_NOT_FOUND` (404) y `CONSENT_NOT_REVOCABLE` (409) —
  //     EN-152 a EN-154 (D-159). El 024 del procedimiento de riesgo mayor, la
  //     negativa con su testigo y la revocación.
  'CONSENT_024_REQUIRED',
  'CONSENT_SIGNED_AFTER_PROCEDURE',
  'CONSENT_REPRESENTATIVE_REQUIRED',
  'CONSENT_WITNESS_REQUIRED',
  'PROCEDURE_CONSENT_NOT_FOUND',
  'CONSENT_NOT_REVOCABLE',
  //   * `PROCEDURE_CORRECTION_REQUIRES_SIGNATURE` (403) — EN-247 (D-194.1).
  //     Tras el alta registra, corrige o quita un procedimiento quien firma
  //     historia en la sede, como el diagnóstico (D-117.13).
  'PROCEDURE_CORRECTION_REQUIRES_SIGNATURE',
  //   * `PROCEDURE_PERFORMED_AT_REQUIRED` (422) y
  //     `PROCEDURE_PERFORMED_OUTSIDE_ENCOUNTER` (422) — EN-247 (D-201). Tras el
  //     alta se dice la hora en que se hizo, y cae dentro de la atención.
  'PROCEDURE_PERFORMED_AT_REQUIRED',
  'PROCEDURE_PERFORMED_OUTSIDE_ENCOUNTER',
  //   * `CONSENT_INFORMER_NOT_AT_SITE` (422) — EN-152, EN-153 (D-199.4). Quien
  //     informó el 024 o la negativa es un profesional activo de la sede.
  'CONSENT_INFORMER_NOT_AT_SITE',
  //   * `VITALS_CORRECTION_REQUIRES_SIGNATURE` (403) — EN-228 (D-134.3). Tras
  //     el alta corrige la toma quien tiene `record:sign` en la sede.
  'VITALS_CORRECTION_REQUIRES_SIGNATURE',
  //   * `DENTAL_INDEX_NOT_APPLICABLE` (422) — EN-052 (D-160). El CEO-D o el
  //     CPO-D fuera de odontología, fuera de su tramo de edad congelada o con
  //     la cuenta del otro índice. Lo dicen el servicio y la base
  //     (`encounter_dental_index_applies`).
  'DENTAL_INDEX_NOT_APPLICABLE',
  // ── H7: los bloques de programa del RDACAA ─────────────────────────────
  //   * `PROGRAM_BLOCK_NOT_APPLICABLE` (422) — EN-090, EN-092, EN-097. El
  //     bloque obstétrico sin el embarazo en la ficha ese día, el SIVAN pasados
  //     los 8 meses o la pregunta del otro tramo. Lo dicen el servicio y la base
  //     (`encounter_obstetric_applies`, `encounter_nutrition_applies`).
  'PROGRAM_BLOCK_NOT_APPLICABLE',
  //   * `PROTECTED_SECTION_REQUIRED` (403) — EN-093, REQ-115. Registrar una
  //     vacunación con HB adulto, cuyo grupo de riesgo puede decir VIH o
  //     trabajo sexual, sin `record:protected` en la sede. Nombra la sección,
  //     no el dato.
  'PROTECTED_SECTION_REQUIRED',
  // ── H6: alergias visibles durante la consulta ──────────────────────────
  //   * `PATIENT_ALLERGY_NOT_FOUND` (404) — EN-082. La alergia no está en esa
  //     ficha ni en ninguna que esa ficha absorbiera. **Uno solo para «no
  //     existe» y para «es de otra ficha»**, la línea de `ENCOUNTER_NOT_FOUND`:
  //     distinguirlas confirmaría, de una en una, que cierto identificador es
  //     una alergia de la historia de otra persona.
  //   * `ALLERGY_ALREADY_REFUTED` (409) — EN-082. **No se trata como
  //     idempotente a propósito**: la segunda refutación reescribiría la fecha
  //     y el motivo de la primera, y saber quién descartó una alergia y por qué
  //     es «información clínica por derecho propio». Aceptarla en silencio es
  //     borrar el dato a cámara lenta, que es justo lo que el requisito impide.
  //     Editar una alergia descartada también lo responde: primero se
  //     reactiva (EN-225).
  //   * `REFUTATION_REASON_REQUIRED` (422) — EN-224, D-140.1. Descartar ya
  //     no exige motivo (D-126.2), SALVO una alergia de criticidad alta: es
  //     la anafilaxia, y un descarte que nadie puede sopesar es el riesgo
  //     para el paciente que D-126.4 exceptúa. El mismo código de antes, con
  //     la regla estrechada.
  //   * `ALLERGY_REFUTED_ALONE` (409) — EN-226, D-140.3. «Descartar estas y
  //     afirmar» nombró una de criticidad alta: se descartan una a una.
  //   * `ALLERGY_NOT_REFUTED` (409) — EN-224. «Reactivar» una alergia que
  //     sigue activa.
  //   * `NO_KNOWN_ALLERGIES_NOT_STANDING` (409) — EN-226. «Retirar» un «sin
  //     alergias conocidas» que ya no está vigente.
  //   * `CHART_HAS_ALLERGIES` (409) — EN-087. Se afirmó «sin alergias
  //     conocidas» sobre una ficha que tiene alergias sin descartar. Las dos
  //     cosas no pueden ser ciertas a la vez, y quien lee la primera deja de
  //     mirar la lista. La salida es descartarlas —desde EN-226 en el mismo
  //     paso, nombrando cada una—, que es un juicio clínico por alergia y no el
  //     efecto colateral de marcar una casilla. Lo arbitra además
  //     `trg_patient_allergy_absence_empty_chart`: el servicio no puede ver las
  //     dos peticiones simultáneas que registran una alergia y afirman que no
  //     hay ninguna.
  // ── H27: alergias dichas en la preparación (D-388) ──────────────────────
  //   * `ALLERGY_INFORMANT_REQUIRED` (422) — EN-323. Quien no prescribe
  //     registra sin decir si lo dijo el paciente o un acompañante.
  //   * `ALLERGY_ALREADY_CONFIRMED` (409) — EN-325. No es idempotente.
  //   * `ALLERGY_INQUIRY_ALREADY_RECORDED` (409) — EN-326. Una vez por atención.
  //   * `ALLERGY_STATUS_KNOWN` (409) — EN-326. La ficha ya dice sus alergias.
  'ALLERGY_ALREADY_CONFIRMED',
  'ALLERGY_INFORMANT_REQUIRED',
  'ALLERGY_INQUIRY_ALREADY_RECORDED',
  'ALLERGY_STATUS_KNOWN',
  'ALLERGY_ALREADY_REFUTED',
  'ALLERGY_NOT_REFUTED',
  'ALLERGY_REFUTED_ALONE',
  'CHART_HAS_ALLERGIES',
  'NO_KNOWN_ALLERGIES_NOT_STANDING',
  'PATIENT_ALLERGY_NOT_FOUND',
  'REFUTATION_REASON_REQUIRED',
  // ── H6: antecedentes (EN-085), con el régimen de las alergias ───────────
  //   * `PATIENT_HISTORY_NOT_FOUND` (404) — el mismo para «no existe» y «es
  //     de otra ficha», por lo mismo que `PATIENT_ALLERGY_NOT_FOUND`.
  //   * `HISTORY_ALREADY_REFUTED` (409) — no es idempotente: reescribiría
  //     quién lo descartó y por qué. Lo arbitra además
  //     `trg_patient_history_append_only`.
  //   * `HISTORY_NOT_REFUTED` (409) — EN-224. «Reactivar» uno que sigue
  //     activo.
  'HISTORY_ALREADY_REFUTED',
  'HISTORY_NOT_REFUTED',
  'PATIENT_HISTORY_NOT_FOUND',
  //   * `PATIENT_HISTORY_OUT_OF_SCOPE` (403) — EN-318 (D-361 §4): sin cita ni
  //     atención en las sedes de quien pide. No 404: la ficha es de red.
  'PATIENT_HISTORY_OUT_OF_SCOPE',
  // ── Receta médica (módulo `prescription`, PR-001 a PR-094) ──────────────
  //
  // La norma que los funda es la **Resolución ACESS-2023-0030** (A.M.
  // 00031-2020), NO el A.M. 1124: el art. 1 de aquél lo limita a «las unidades
  // de salud del Ministerio de Salud Pública» y no alcanza a una clínica
  // privada. El regulador es la **ACESS**, no ARCSA.
  //
  // ⚠️ CINCO DE ESTOS CÓDIGOS DICEN ALGO PARECIDO A UNO DE `encounter` Y AUN
  // ASÍ SON PROPIOS, y conviene dejarlo escrito antes de que alguien los
  // «unifique»: ningún módulo importa de otro (CLAUDE.md §3), así que la clase
  // de `encounter` no es alcanzable desde aquí; y `error-catalogue.spec.ts`
  // falla si dos clases declaran el mismo `code`, porque el cliente ramifica
  // por el código y dos situaciones con un solo código son dos cosas que no
  // puede distinguir. En cada par, además, lo que hay que hacer difiere.
  //
  //   * `PRESCRIPTION_NOT_FOUND` (404) — la receta no existe o es de otra sede.
  //     Un solo mensaje para las dos: distinguirlas confirmaría recetas ajenas
  //     a quien adivina identificadores. Es también el art. 10 —«en ningún caso
  //     pueden ser utilizadas en otros establecimientos»— hecho negativa.
  //   * `PRESCRIPTION_ENCOUNTER_NOT_FOUND` (404) y
  //     `PRESCRIPTION_ENCOUNTER_NOT_OPEN` (409) — la atención sobre la que se
  //     receta. Frente a `ENCOUNTER_NOT_FOUND` y `ENCOUNTER_ALREADY_CLOSED`, lo
  //     que cambia es la salida: allí se enmienda una nota, aquí se abre otra
  //     atención, que es la regla del ministerio («tantas consultas como
  //     atenciones médicas recibidas»).
  //   * `PRESCRIPTION_NOT_EDITABLE` (409) — emitir o anular algo que ya no es
  //     un borrador. Uno solo para los tres pares rechazados: lo que hay que
  //     hacer es lo mismo, mirar en qué estado está.
  //   * `PRESCRIPTION_EMPTY` (422) y `PRESCRIPTION_ITEM_INCOMPLETE` (422) — el
  //     contenido mínimo del art. 5.c. Son dos códigos porque lo que hay que
  //     hacer difiere: añadir un medicamento, o rellenar una casilla. El
  //     segundo viaja POR CAMPO y POR LÍNEA, y **nunca nombra el medicamento**:
  //     un fármaco es un diagnóstico dicho de otra forma —la metformina dice
  //     diabetes y el efavirenz dice VIH—.
  //   * `OFF_FORMULARY_JUSTIFICATION_REQUIRED` se retiró con PR-110 (D-128.6):
  //     recetar fuera del CNMB ya no exige justificación, sólo la marca. La
  //     restricción `prescription_item_off_formulary` responde ahora
  //     `PRESCRIPTION_ITEM_OFF_FORMULARY_UNMARKED`, fuera de este catálogo.
  //   * `CONCEPT_NOT_PRESCRIBABLE` (422) — el concepto es de otro catálogo o no
  //     estaba vigente ese día. La clave foránea apunta a `catalog_concept`,
  //     que guarda TODOS los catálogos: sin este código una parroquia del DPA
  //     se receta como medicamento y lo es para siempre. Es el argumento de
  //     `CONCEPT_WRONG_CATALOGUE`, con código propio por lo dicho arriba.
  //   * `ALLERGY_CONTRAINDICATION` (409) — coincidencia EXACTA de principio
  //     activo con una alergia no refutada. **Es la única alerta que
  //     interrumpe**, y eso es el requisito: en un estudio de 158.023 avisos de
  //     alergia el 81 % se ignoró y, al auditarlos, más del 96 % de esas
  //     omisiones eran correctas, así que una alerta más entrena a cerrar sin
  //     leer. Y NO hay «emitir de todas formas»: no existe columna donde
  //     guardar el motivo, y un motivo que no se guarda es peor que no pedirlo.
  //     La salida es refutar la alergia (EN-082), que deja fila, autor y notas.
  //   * `PRESCRIBER_PROFILE_REQUIRED` (403) — la cuenta no tiene ficha
  //     profesional. `prescription.prescriber_id` es clave foránea a
  //     `practitioner` y no a `app_user`.
  //   * `PRESCRIBER_NOT_LICENSED` (403) — sin número de registro ACESS, sin
  //     su caducidad o vencido en la fecha clínica de la emisión (PR-034,
  //     ST-002). La misma regla que `PRACTITIONER_NOT_LICENSED` con código
  //     propio: ningún módulo importa a otro, y aquí el art. 5.d.ii imprime el
  //     número DENTRO del documento.
  //   * `PRESCRIBER_CONTACT_REQUIRED` (422) — la ficha profesional no tiene
  //     teléfono de contacto permanente (art. 5.e.vi, PR-040): la receta lo
  //     imprime junto a los signos de alarma y no se emite sin él.
  //   * `PRESCRIPTION_ESTABLISHMENT_INCOMPLETE` (422) — la sede no tiene
  //     parroquia, así que no hay ciudad de prescripción que imprimir (art.
  //     5.a.ii). 422 y no 500: no hay nada roto, falta un dato de la
  //     instalación, y el mensaje dice quién lo arregla y dónde.
  'ALLERGY_CONTRAINDICATION',
  'CONCEPT_NOT_PRESCRIBABLE',
  'CONTROLLED_SUBSTANCE_NOT_PRESCRIBABLE',
  //   * `PRESCRIPTION_DRAFT_OF_ANOTHER_PRESCRIBER` (403) — PR-100. Sólo quien
  //     compuso el borrador lo corrige: su nombre va impreso en la receta.
  'PRESCRIPTION_DRAFT_OF_ANOTHER_PRESCRIBER',
  'PRESCRIBER_CONTACT_REQUIRED',
  'PRESCRIBER_NOT_LICENSED',
  'PRESCRIBER_PROFILE_REQUIRED',
  // PR-095. Art. 5.b.iii: la receta sin diagnóstico CIE no se emite.
  'PRESCRIPTION_DIAGNOSIS_REQUIRED',
  'PRESCRIPTION_EMPTY',
  'PRESCRIPTION_ENCOUNTER_NOT_FOUND',
  'PRESCRIPTION_ENCOUNTER_NOT_OPEN',
  'PRESCRIPTION_ESTABLISHMENT_INCOMPLETE',
  'PRESCRIPTION_ITEM_INCOMPLETE',
  'PRESCRIPTION_NOT_EDITABLE',
  'PRESCRIPTION_NOT_FOUND',
  //   * `PRESCRIPTION_OF_ANOTHER_PRESCRIBER` (403) — PR-109. Sólo quien emitió
  //     la receta la corrige: el borrador nuevo sale a su nombre. Otro médico
  //     puede anularla (PR-108) y componer una propia.
  'PRESCRIPTION_OF_ANOTHER_PRESCRIBER',
  // PR-105. Un borrador anterior con «Dosis única» y duración no se emite.
  'PRESCRIPTION_SINGLE_DOSE_WITH_DURATION',
  // ── Certificado médico (módulo `certificates`, CER-001 a CER-016) ────────
  //
  // El formulario SNS-MSP/HCU-form.117/2021 del A.M. 00115-2021. Ninguno de
  // estos reutiliza un código de `encounter` ni de `prescription`, por lo
  // mismo que la receta: ningún módulo importa de otro y dos clases con un
  // mismo código son dos situaciones que el cliente no puede distinguir.
  //
  //   * `CERTIFICATE_ENCOUNTER_NOT_FOUND` (404) — CER-002. La atención no
  //     existe o es de otra sede; un solo mensaje para las dos.
  //   * `CERTIFICATE_ENCOUNTER_NOT_OPEN` (409) — CER-003. `COMPLETED`,
  //     `DISCONTINUED` o `ENTERED_IN_ERROR`: los tres estados de ORD-005.
  //   * `CERTIFIER_PROFILE_REQUIRED` (403) — CER-004. La cuenta no tiene ficha
  //     profesional activa; `issued_by_id` apunta a `practitioner`.
  //   * `CERTIFICATE_TYPE_NOT_SUPPORTED` (422) — CER-005. `FITNESS` y
  //     `DISABILITY_SUPPORT` no son un 117: el de discapacidad es el 116.
  //   * `CERTIFICATE_REST_PERIOD_INVALID` (422, por campo) — CER-006. Lo dice
  //     además `medical_certificate_rest_range` en la base.
  //   * `CERTIFICATE_DIAGNOSIS_REQUIRED` (422) — CER-008. Se pidió el
  //     diagnóstico y la atención no tiene ninguno: no se teclea.
  //   * `CERTIFICATE_NOT_FOUND` (404) — CER-010. No existe o es de otra sede.
  //   * `CERTIFICATE_ALREADY_REVOKED` (409) — CER-012. Anular dos veces
  //     reescribiría quién lo anuló y por qué.
  //   * `CERTIFICATE_BACKDATING_REASON_REQUIRED` (422) — CER-030. Reposo que
  //     empieza antes del día clínico de la atención sin motivo escrito.
  //   * `CERTIFICATE_ESTABLISHMENT_INCOMPLETE` (422) — CER-036. La sede no
  //     tiene parroquia y no hay lugar de emisión. Propio, no el de la receta.
  //   * `CERTIFICATE_ISSUER_REASON_REQUIRED` (422) — CER-039 (D-105 §1). Emite
  //     quien no atendió y no dice por qué.
  //   * `CERTIFICATE_REVOKE_FORBIDDEN` (403) — CER-040 (D-105 §2). Anula quien
  //     no lo emitió y no tiene `certificate:revoke-any` en su sede.
  //   * `CERTIFICATE_MATERNITY_BIRTH_MISMATCH` (409) — CER-050 (D-110 §2).
  //     Otra maternidad de la paciente con otro parto a 9 meses o menos.
  //   * `CERTIFICATE_REST_OVERLAPS` (409) — CER-048 (D-109 §2, D-110 §5). Una
  //     maternidad y otro reposo no anulado de la paciente se solapan.
  //   * `CERTIFICATE_MATERNITY_DIAGNOSIS_REQUIRED` (422) — CER-049 (D-109 §3).
  //     La atención no tiene diagnóstico obstétrico.
  //   * Se retiraron con CER-055 (D-128.7), porque los límites del reposo
  //     avisan y no frenan: `CERTIFICATE_REST_TOO_LONG` (CER-031),
  //     `CERTIFICATE_REST_START_TOO_LATE` (CER-041),
  //     `CERTIFICATE_REST_START_TOO_EARLY` (CER-044),
  //     `CERTIFICATE_REST_ISSUED_TOO_LATE` (CER-045),
  //     `CERTIFICATE_MATERNITY_DATES_TOO_OLD` y
  //     `CERTIFICATE_MATERNITY_BIRTH_TOO_FAR` (CER-046),
  //     `CERTIFICATE_MATERNITY_LEAVE_EXCEEDED` (CER-047) y
  //     `CERTIFICATE_MATERNITY_ADMISSION_TOO_EARLY` (CER-051). La respuesta los
  //     dice en `restNotices`.
  'CERTIFICATE_ALREADY_REVOKED',
  'CERTIFICATE_BACKDATING_REASON_REQUIRED',
  'CERTIFICATE_DIAGNOSIS_REQUIRED',
  'CERTIFICATE_ESTABLISHMENT_INCOMPLETE',
  'CERTIFICATE_ISSUER_REASON_REQUIRED',
  'CERTIFICATE_MATERNITY_BIRTH_MISMATCH',
  'CERTIFICATE_MATERNITY_DIAGNOSIS_REQUIRED',
  'CERTIFICATE_REST_OVERLAPS',
  //   * `CERTIFICATE_REST_IMPLAUSIBLE` (422) — CER-056 (D-133.3). Más de 365
  //     días, o un inicio a más de un año de la atención: un error de tecleo.
  //     Por campo (`restFrom`, `restTo`). La base lo rechaza también.
  'CERTIFICATE_REST_IMPLAUSIBLE',
  'CERTIFICATE_REVOKE_FORBIDDEN',
  'CERTIFICATE_ENCOUNTER_NOT_FOUND',
  'CERTIFICATE_ENCOUNTER_NOT_OPEN',
  'CERTIFICATE_NOT_FOUND',
  'CERTIFICATE_REST_PERIOD_INVALID',
  'CERTIFICATE_TYPE_NOT_SUPPORTED',
  'CERTIFIER_PROFILE_REQUIRED',
  //   * `CERTIFIER_NOT_LICENSED` (403) — CER-059. Quien emite no tiene registro
  //     ACESS vigente el día de la emisión: sin número, sin caducidad o
  //     vencido (ST-002, REQ-041). La regla de `PRACTITIONER_NOT_LICENSED`,
  //     con código propio porque ningún módulo importa a otro.
  'CERTIFIER_NOT_LICENSED',
  // ─── Orders, E1 a E6 (ORD-003 a ORD-009, ORD-032 a ORD-053, ORD-081).
  // Pedir un examen y recibir su resultado.
  //
  //   * `ORDER_NOT_FOUND` (404) y `REPORT_NOT_FOUND` (404) — no existen, o son
  //     de una sede fuera del alcance. **Un solo mensaje para las dos**, la
  //     línea de `ENCOUNTER_NOT_FOUND`: distinguirlas confirmaría órdenes
  //     ajenas a quien prueba identificadores de uno en uno.
  //   * `ORDER_ENCOUNTER_NOT_FOUND` (404) — la atención sobre la que se pide no
  //     existe o está fuera del alcance. **No es `ENCOUNTER_NOT_FOUND`**, que
  //     es de `encounter`: ningún módulo importa de otro, y dos clases con el
  //     mismo `code` rompen este catálogo. La FRASE sí es la misma, porque lo
  //     que hay que hacer es lo mismo.
  //   * `EXAM_NOT_ORDERABLE` (422) — ORD-003. El examen no existe o está
  //     deshabilitado, y **rechaza la orden ENTERA**: un pedido de cinco
  //     exámenes que guarda cuatro es un pedido en el que nadie se fija en cuál
  //     falta, y el que falta es el que nadie reclama.
  //   * `ORDER_ENCOUNTER_NOT_OPEN` (409) — ORD-005. La atención ya no admite
  //     contenido clínico. Distinto de `ENCOUNTER_ALREADY_CLOSED` por lo mismo
  //     que el anterior.
  //   * `ORDER_ITEM_NOT_PENDING` (409) — ORD-008. Anular una línea cuyo
  //     resultado ya llegó sacaría de la cola una observación que sí existe.
  //   * `REPORT_ALREADY_CORRECTED` (409) — ORD-052. Lo arbitra el `UNIQUE`
  //     sobre `diagnostic_report.supersedes_id`; el código convierte esa
  //     colisión en una frase. Una cadena que se bifurca no tiene «versión
  //     vigente», y dos médicos verían dos resultados finales del mismo tubo.
  //   * `REPORT_NOT_CORRECTABLE` (409) — ORD-053. Un informe parcial no se
  //     corrige, se completa; uno anulado ya no afirma nada.
  //   * `RESULT_ANALYTE_UNKNOWN` (422) — ORD-042. La determinación no está en
  //     el catálogo. Rechaza el informe entero, por lo mismo que
  //     `EXAM_NOT_ORDERABLE` rechaza la orden entera.
  //   * `RESULT_VALUE_TYPE_MISMATCH` (422) — ORD-032.
  //     `observation_result_one_value` garantiza que **una** columna está
  //     poblada; lo que la base no puede saber es **cuál debería estarlo**,
  //     porque eso es propiedad del analito y vive en otra tabla. Una
  //     hemoglobina tecleada en `value_text` cumple todos los constraints y
  //     sigue siendo una cadena con aspecto de resultado: ninguna gráfica la
  //     dibuja y ningún umbral la compara.
  //   * `RESULT_VALUE_NOT_ALLOWED` (422) — ORD-033. Sin la lista cerrada, cada
  //     transcriptor escribe `POS`, `+`, `Positivo` y `positivo`, y la regla
  //     clínica que los compare no encuentra ninguno.
  //   * `RESULT_FLAG_IS_DERIVED` (422) — ORD-035. **Se rechaza, no se ignora**,
  //     exactamente como `BMI_IS_DERIVED`: descartarla en silencio dejaría a
  //     quien la tecleó creyendo que su marca es la del expediente, y aquí esa
  //     marca decide si alguien llama al paciente esta noche. La bandera se
  //     calcula con los rangos `CRITICAL` propios, porque muchos laboratorios
  //     mandan solo «alto/bajo» y otros nada (A.M. 00002393 art. 39).
  //   * `RESULT_CHART_UNMATCHED` (404) — ORD-080, ORD-081. Ninguna ficha
  //     vigente lleva esa cédula, **y no se crea ninguna**: crear un paciente
  //     desde un resultado es la causa principal de fichas duplicadas.
  'EXAM_NOT_ORDERABLE',
  'ORDER_ENCOUNTER_NOT_FOUND',
  'ORDER_ENCOUNTER_NOT_OPEN',
  'ORDER_ITEM_NOT_PENDING',
  'ORDER_NOT_FOUND',
  'REPORT_ALREADY_CORRECTED',
  'REPORT_NOT_CORRECTABLE',
  'REPORT_NOT_FOUND',
  // ORD-170 (D-168 §1). Un informe nuevo que repite una determinación con
  // valor vigente: se corrige el informe vigente.
  'RESULT_ALREADY_REPORTED',
  'RESULT_ANALYTE_UNKNOWN',
  'RESULT_CHART_UNMATCHED',
  //   * `ORDER_PATIENT_NOT_FOUND` (404) — ORD-189. La ficha elegida en el
  //     buscador no existe. Propio y no `PATIENT_NOT_FOUND`, que es de
  //     `patients`; tampoco ofrece registrarla (ORD-080).
  'ORDER_PATIENT_NOT_FOUND',
  'RESULT_FLAG_IS_DERIVED',
  'RESULT_VALUE_NOT_ALLOWED',
  'RESULT_VALUE_TYPE_MISMATCH',
  // ─── Orders, E9 (ORD-095 a ORD-102). La orden en borrador y el examen con
  // tipo (revisión de usabilidad del autor, 04-10-2026).
  //
  //   * `ORDER_NOT_DRAFT` (409) — ORD-096, ORD-098, ORD-099. Reescribir, emitir
  //     o descartar lo que ya se emitió o descartó: otra pestaña o un segundo
  //     clic. Una orden emitida se corrige anulando sus líneas.
  //   * `ORDER_NOT_ISSUED` (409) — ORD-100. Un informe, un emparejamiento o una
  //     anulación de línea contra un borrador, que nunca salió de la consulta.
  //   * `EXAM_CATEGORY_MISMATCH` (422) — ORD-097. Un hemograma pedido como
  //     imagen. Rechaza la orden ENTERA, como `EXAM_NOT_ORDERABLE`.
  'EXAM_CATEGORY_MISMATCH',
  'ORDER_NOT_DRAFT',
  'ORDER_NOT_ISSUED',
  //   * `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER` (403) — D-123. El borrador lo
  //     corrige, emite o descarta el profesional que firma la orden.
  'ORDER_DRAFT_OF_ANOTHER_PRACTITIONER',
  //   * `ORDER_ISSUER_NOT_LICENSED` (403) — ORD-192, D-437 §1. Quien emite la
  //     orden no tiene registro ACESS vigente el día de la emisión: sin
  //     número, sin caducidad o vencido (ST-002, REQ-041). La regla de
  //     `PRACTITIONER_NOT_LICENSED`, con código propio porque ningún módulo
  //     importa a otro. También rechaza corregir una orden emitida (ORD-193,
  //     D-440), antes de anular nada.
  'ORDER_ISSUER_NOT_LICENSED',
  // ORD-118. Corregir una orden emitida que firma otro: el borrador nuevo
  // saldría a nombre de quien corrige. Sus exámenes sí se pueden anular.
  'ORDER_OF_ANOTHER_PRACTITIONER',
  // ORD-131 (D-139.1). Anular un examen que ya tiene algún resultado, o
  // corregir una orden cuyos pendientes los tienen todos.
  'ORDER_ITEM_HAS_RESULTS',
  //   * `ORDER_NOT_DISCARDED` (409) — ORD-116. «Deshacer» un descarte de una
  //     orden que ya no está descartada: otra pestaña o un segundo clic.
  'ORDER_NOT_DISCARDED',
  // ─── Orders, E10 (ORD-103 a ORD-111). El catálogo de exámenes, administrado.
  //
  //   * `EXAM_DEFINITION_NOT_FOUND` (404), `ANALYTE_NOT_FOUND` (404).
  //   * `ANALYTE_DEFINITION_INVALID` (422): unidad, decimales o valores
  //     admitidos que no casan con el tipo de valor.
  //   * `REFERENCE_RANGE_INVALID` y `REFERENCE_RANGE_OVERLAP` (422): un rango
  //     imposible, o dos igual de específicos que se pisan (ORD-036 no podría
  //     elegir).
  //   * `ANALYTE_HAS_RESULTS` (409), `ANALYTE_UNIT_WITH_RANGES` (409) y
  //     `EXAM_HAS_OPEN_ORDERS` (409) — ORD-110: lo que ya se registró o se
  //     pidió no cambia por tocar el catálogo.
  'ANALYTE_DEFINITION_INVALID',
  'ANALYTE_HAS_RESULTS',
  'ANALYTE_UNIT_WITH_RANGES',
  'EXAM_HAS_OPEN_ORDERS',
  'EXAM_CODE_IN_USE',
  'ANALYTE_NOT_FOUND',
  'EXAM_DEFINITION_NOT_FOUND',
  // E19 (D-179.1): EXAM_SERVICE_* , EXAM_CODE_DUPLICATE y
  // EXAM_TAX_RATE_NOT_FOUND se retiraron con ADR-013 (ORD-108, ORD-162,
  // ORD-163 sustituidos): el examen es el servicio y nace en facturación.
  'REFERENCE_RANGE_INVALID',
  'REFERENCE_RANGE_OVERLAP',
  // ─── Orders, E7 (ORD-043). Sacar un resultado huérfano de la cola.
  //
  // `GET /orders/results/unmatched` listaba los resultados que no responden a
  // ninguna línea pedida y no había forma de sacarlos de ahí. Una cola que sólo
  // crece deja de mirarse, y una cola que nadie mira no es una red de
  // seguridad: es una lista.
  //
  //   * `RESULT_NOT_FOUND` (404) — ORD-043. El resultado no existe o es de una
  //     sede fuera del alcance. **Uno solo para las dos**, la línea de
  //     `ORDER_NOT_FOUND`: `observation_result.id` es un `bigint`
  //     autoincremental, el identificador más fácil de recorrer del sistema.
  //   * `RESULT_ALREADY_MATCHED` (409) — ORD-043. Ya responde a una línea. Dos
  //     personas trabajando la misma cola es lo normal: una gana, y a la otra
  //     hay que decírselo en vez de volver a apuntar una fila que alguien ya
  //     resolvió. **Y no hay vuelta atrás** mientras no haya columnas para
  //     registrar quién deshizo el emparejamiento y por qué (⚠️ falta esquema).
  //   * `ORDER_ITEM_NOT_MATCHABLE` (422) — ORD-043. La línea no es de la orden
  //     en la que llegó el resultado, o está anulada. **Uno solo para las dos**
  //     porque lo que hay que hacer es idéntico: elegir otra línea de esta
  //     orden. Emparejar contra la línea de OTRA orden cerraría una línea con
  //     la sangre de otra persona, y **no hay `CHECK` que lo impida**: esta
  //     negativa, dentro de la transacción que escribe, es toda la garantía.
  'ORDER_ITEM_NOT_MATCHABLE',
  'RESULT_ALREADY_MATCHED',
  'RESULT_NOT_FOUND',
  // ─── Orders, E5 (ORD-062). La constancia del aviso de un valor crítico.
  //
  // El A.M. 00002393 art. 39 obliga a avisar «de manera urgente» de un valor de
  // alerta, y el aviso es un acto clínico (D-050 §2). Hasta aquí no había
  // dónde dejar constancia y la cola de críticos no se podía vaciar.
  //
  //   * `RESULT_NOT_CRITICAL` (422) — el resultado no lleva bandera crítica.
  //   * `CRITICAL_NOTICE_TIME_INVALID` (422) — la hora del aviso es futura o
  //     anterior al resultado. La declara quien registra, porque la llamada de
  //     las 03:00 se anota a las 08:00.
  'CRITICAL_NOTICE_TIME_INVALID',
  'RESULT_NOT_CRITICAL',
  // ─── Orders, E5 (ORD-043, ORD-062, ORD-066). D-111 y la revisión clínica.
  //
  //   * `RESULT_SUPERSEDED` (422) — el valor es de un informe ya corregido: no
  //     se avisa ni se empareja; se trabaja el que lo sustituye.
  //   * `CRITICAL_READ_BACK_REQUIRED` (422) — un aviso hecho sin confirmar que
  //     quien lo recibió repitió el valor (D-111 §4).
  // ORD-175 (D-168 §4). Quien llamó, escrito con menos de dos palabras, o
  // una cuenta que no es de la sede del valor.
  'CRITICAL_NOTICE_CALLER_INCOMPLETE',
  'CRITICAL_NOTICE_CALLER_NOT_FOUND',
  'CRITICAL_READ_BACK_REQUIRED',
  'RESULT_SUPERSEDED',
  //   * `CRITICAL_NOTICE_NOT_FOUND` (404) — ORD-120. Se pide editar un aviso
  //     que no es de ese valor: no existe o es de otro resultado.
  'CRITICAL_NOTICE_NOT_FOUND',
  //   * `CRITICAL_NOTICE_OF_ANOTHER_USER` (403) — ORD-120, D-133.1. Sólo
  //     quien dio el aviso lo edita.
  'CRITICAL_NOTICE_OF_ANOTHER_USER',
  //   * `CRITICAL_NOTICE_NO_ANSWER_STAYS` (409) — ORD-120, D-133.1. Un «no
  //     contestó» no pasa a avisado por edición: es un aviso nuevo.
  'CRITICAL_NOTICE_NO_ANSWER_STAYS',
  //   * `CRITICAL_NOTICE_EDITED_CONCURRENTLY` (409) — ORD-120. La edición se
  //     hizo sobre una versión que ya no es la vigente.
  'CRITICAL_NOTICE_EDITED_CONCURRENTLY',
  //   * `REPORT_ISSUED_IN_FUTURE` (422) — ORD-030. La emisión del laboratorio,
  //     de la que corre el plazo de un crítico, no puede ser futura.
  'REPORT_ISSUED_IN_FUTURE',
  //   * `REPORT_CORRECTION_INCOMPLETE` (422) — ORD-055. La corrección omite un
  //     analito del informe que sustituye: lo retiraría sin que nadie lo
  //     retractara (tercera revisión clínica).
  'REPORT_CORRECTION_INCOMPLETE',
  // ─── Configuration (ORD-046, ORD-065). El rol que responde de una cola de
  //   resultados tiene que poder trabajarla: `record:read` y `result:write`.
  'ROLE_CANNOT_WORK_RESULTS',
  // ORD-179 (D-207 §2). La persona de guardia de críticos no puede atender la
  // cola en esa sede: cuenta inactiva o sin ver la historia y registrar.
  'PERSON_CANNOT_WORK_RESULTS',
  // ─── Documents, H1 a H4 (DOC-012, DOC-014, DOC-037, DOC-050 a DOC-053).
  // El documento imprimible y el artefacto que queda.
  //
  // D-A-014. Hasta este módulo los documentos se «imprimían» desde el navegador
  // con `@media print`, que no produce NINGÚN artefacto: nada que guardar,
  // firmar, adjuntar al SRI, reimprimir idéntico ni enseñar a un inspector. La
  // Ley 67 art. 8(b) obliga a conservar «con el formato en el que se haya
  // generado», y la ACESS-2023-0030 art. 9 exige que la receta tenga «una copia
  // de respaldo para su archivo».
  //
  //   * `DOCUMENT_RENDER_NOT_FOUND` (404) — el documento archivado no existe, es
  //     de una sede fuera del alcance, o es de una clase que esta ruta no sirve.
  //     **Uno solo para las tres**, la línea de `PRESCRIPTION_NOT_FOUND`:
  //     distinguirlas confirmaría documentos ajenos a quien prueba
  //     identificadores de uno en uno. La tercera importa más de lo que parece:
  //     el RIDE se sirve con `billing:read` y la receta con `record:read`, y un
  //     identificador no dice de qué clase es lo que nombra.
  //   * `DOCUMENT_SUBJECT_NOT_FOUND` (404) — la receta, la orden, el certificado
  //     o la factura que se quiere imprimir no existe o está fuera del alcance.
  //     **No comparte código** con `PRESCRIPTION_NOT_FOUND` ni con
  //     `ORDER_NOT_FOUND`: ningún módulo importa de otro y dos clases no pueden
  //     declarar el mismo `code`. La frase sí se parece, porque lo que hay que
  //     hacer es lo mismo.
  //   * `DOCUMENT_SUBJECT_NOT_ISSUABLE` (409) — DOC-014. El origen todavía puede
  //     cambiar: un borrador de receta, una factura sin emitir. **No niega la
  //     previsualización**, que sigue devolviendo los mismos bytes; lo que niega
  //     es ARCHIVARLOS. Archivar un borrador produce dos ficheros que dicen
  //     cosas distintas y ninguno que sea «la receta».
  //   * `DOCUMENT_TEMPLATE_NOT_PUBLISHED` (422) — DOC-037. No hay ninguna
  //     versión de plantilla publicada para esa clase. 422 y no 500: no hay nada
  //     roto, falta un dato de la instalación, y el mensaje dice quién lo
  //     arregla y dónde. **Y no se inventa una por defecto**: una plantilla que
  //     sólo existe en el código es la versión que ninguna fila registra, así
  //     que el `sha256` de lo que produjera no sería reconstruible.
  //   * `DOCUMENT_TEMPLATE_SLOT_INVALID` (422) — DOC-035, DOC-036. Una ranura
  //     fuera de su forma: el color que no es `#rrggbb`, el séptimo campo de
  //     cabecera. El tope ES la ranura hecha regla; sin él, «unos pocos campos
  //     clave-valor» se convierte en la plantilla editable que D-A-015 rechaza.
  //   * `DOCUMENT_IMAGE_FORMAT_NOT_ALLOWED` (422) — DOC-050, DOC-051. Ni SVG, ni
  //     GIF, ni WebP. **El SVG se rechaza a propósito y para siempre**: SÍ
  //     ejecuta scripts cuando se navega directamente a él, y hay CVE reales de
  //     robo de credenciales por esa vía. El formato se decide por los BYTES
  //     MÁGICOS, nunca por el `Content-Type`.
  //   * `DOCUMENT_IMAGE_TOO_LARGE` (422) — DOC-052, DOC-053. Por bytes **o** por
  //     píxeles, y el mensaje dice cuál. Son dos defensas distintas: un tope de
  //     bytes no ve una bomba de descompresión, donde 40 KB declaran
  //     30 000 × 30 000 píxeles.
  //   * `DOCUMENT_IMAGE_UNREADABLE` (422) — el fichero dice ser PNG o JPEG y no
  //     se puede decodificar. **No es el formato prohibido**: allí el formato
  //     era correcto y se rechaza, aquí se admite y el contenido está roto.
  //     Unirlos le diría a quien subió un PNG truncado que no se admite PNG.
  //   * `DOCUMENT_RENDER_FAILED` (503) — la composición del PDF falló. Es lo
  //     único de este módulo que es un fallo nuestro, y no lleva ningún detalle
  //     al llamador: una traza de un motor de PDF no le dice nada a una
  //     recepcionista y puede sacar el valor de un campo con ella.
  //   * `DOCUMENT_IMAGE_NOT_FOUND` (404) — DOC-061: no hay logo o sello
  //     puestos. La pantalla dice «todavía no hay», no pinta una imagen rota.
  'DOCUMENT_IMAGE_FORMAT_NOT_ALLOWED',
  'DOCUMENT_IMAGE_NOT_FOUND',
  'DOCUMENT_IMAGE_TOO_LARGE',
  'DOCUMENT_IMAGE_UNREADABLE',
  'DOCUMENT_RENDER_FAILED',
  'DOCUMENT_RENDER_NOT_FOUND',
  'DOCUMENT_SUBJECT_NOT_FOUND',
  'DOCUMENT_SUBJECT_NOT_ISSUABLE',
  'DOCUMENT_TEMPLATE_NOT_PUBLISHED',
  'DOCUMENT_TEMPLATE_SLOT_INVALID',
  //   * `DOCUMENT_VERIFICATION_NOT_FOUND` (404) — DOC-096: ningún documento con
  //     ese código, o un código sin forma de código. **El mismo cuerpo para
  //     todos**: distinguirlos dejaría mapear qué códigos existen.
  'DOCUMENT_VERIFICATION_NOT_FOUND',
  //   * `OWN_SEAL_PROFILE_REQUIRED` (403) — DOC-148: quien pide su propio
  //     sello no tiene ficha profesional activa. La misma respuesta sin ficha
  //     y con la ficha desactivada.
  'OWN_SEAL_PROFILE_REQUIRED',
  //   * `CLINICAL_RECORD_COPY_NOT_AVAILABLE` (409) — DOC-118. La solicitud no
  //     es de copia de la historia clínica o no está atendida.
  //   * `ENCOUNTER_SUMMARY_NOT_AVAILABLE` (409) — DOC-111. La atención no tiene
  //     nota 002 firmada, o está anulada: no hay nada que resumir.
  'CLINICAL_RECORD_COPY_NOT_AVAILABLE',
  'ENCOUNTER_SUMMARY_NOT_AVAILABLE',
  // DOC-125 (D-348): la orden emitida todavía no tiene ningún informe (409).
  'ORDER_RESULTS_NOT_AVAILABLE',
  // La firma PAdES del profesional (DOC-135 a DOC-143, ADR-019).
  //   * `PRACTITIONER_CERTIFICATE_INVALID` (422) — el .p12 no abre con esa
  //     clave o no es un .p12. **Uno solo para los dos**: distinguirlos es un
  //     oráculo para quien adivina la clave de un .p12 robado.
  //   * `PRACTITIONER_CERTIFICATE_CHAIN_INVALID` (422) — el .p12 abrió y un
  //     archivo de la cadena no es un certificado.
  //   * `PRACTITIONER_CERTIFICATE_REVOKED` (409) — la entidad lo revocó: ni
  //     se carga ni se firma con él.
  //   * `PRACTITIONER_CERTIFICATE_EXPIRED` (422), `…_TOO_LARGE` (422).
  //   * `PRACTITIONER_CERTIFICATE_NOT_FOUND` (404) — no tiene uno vigente.
  //   * `PRACTITIONER_CERTIFICATE_STORE_NOT_CONFIGURED` (503) — falta la
  //     clave maestra de ADR-004.
  //   * `ELECTRONIC_SIGNATURE_NOT_AVAILABLE` (409) — DOC-139: no es su
  //     documento, no es un certificado médico, está anulado o no hay
  //     certificado vigente.
  //   * `ELECTRONIC_SIGNATURE_PASSWORD_INVALID` (422) — DOC-140.
  //   * `ELECTRONIC_SIGNATURE_UNAVAILABLE` (503) — DOC-140: `clinica-ai` o la
  //     TSA no responden, o la firma no validó. Nada se archivó.
  //   * `ELECTRONIC_SIGNATURE_LOCKED` (429) — DOC-143.
  'PRACTITIONER_CERTIFICATE_INVALID',
  'PRACTITIONER_CERTIFICATE_CHAIN_INVALID',
  'PRACTITIONER_CERTIFICATE_REVOKED',
  'PRACTITIONER_CERTIFICATE_EXPIRED',
  'PRACTITIONER_CERTIFICATE_TOO_LARGE',
  'PRACTITIONER_CERTIFICATE_NOT_FOUND',
  'PRACTITIONER_CERTIFICATE_STORE_NOT_CONFIGURED',
  'ELECTRONIC_SIGNATURE_NOT_AVAILABLE',
  'ELECTRONIC_SIGNATURE_PASSWORD_INVALID',
  'ELECTRONIC_SIGNATURE_UNAVAILABLE',
  'ELECTRONIC_SIGNATURE_LOCKED',
  // Protección de datos (`privacy`, PD-001..PD-075).
  //   * `DATA_SUBJECT_NOT_FOUND` (404) — la ficha no existe. Propio y no
  //     `PATIENT_NOT_FOUND`, que es de `patients`: un código lo declara una sola
  //     clase y ningún módulo importa a otro. Mismo mensaje, mismo porqué.
  //   * `PRIVACY_NOTICE_INVALID` (422), `PRIVACY_NOTICE_VERSION_CONFLICT`
  //     (409) — PD-004, PD-005. El aviso de privacidad (D-221 §2; antes
  //     «texto de consentimiento», con los códigos `CONSENT_TEXT_*`).
  //   * `PRIVACY_AUTHORIZATION_INVALID` (422),
  //     `PRIVACY_AUTHORIZATION_ALREADY_GRANTED` (409),
  //     `PRIVACY_AUTHORIZATION_NOT_FOUND` (404),
  //     `PRIVACY_AUTHORIZATION_ALREADY_REVOKED` (409) — PD-070 a PD-072. Las
  //     autorizaciones opcionales (D-221 §3); la segunda vigente la arbitra
  //     `patient_authorization_one_standing`.
  //   * `DATA_REQUEST_ALREADY_ANSWERED` (409) — una respuesta es una sola
  //     (PD-033); la base tampoco admite otra (PD-038). Editar una respondida
  //     también lo responde (PD-046): su respuesta se rectifica (PD-047).
  //   * `DATA_REQUEST_NOT_ANSWERED` (409) — PD-047. Se rectifica la respuesta
  //     de una solicitud que todavía no tiene ninguna: se responde.
  //   * `DATA_REQUEST_PARTY_NOT_ALLOWED`, `DATA_REQUEST_PATIENT_NOT_DECEASED`,
  //     `CLINICAL_RECORD_COPY_INVALID` (422) — PD-052, PD-053. Quién presenta
  //     la copia de la historia clínica y con qué (A.M. 5216 art. 28).
  //   * `DATA_REQUEST_PATIENT_DECEASED` (422) — PD-065. «El paciente» con la
  //     ficha fallecida (D-203 §8).
  //   * `CLINICAL_RECORD_COPY_REVIEW_REQUIRED`,
  //     `CLINICAL_RECORD_COPY_ALREADY_REVIEWED` (409) — PD-061, PD-062. El
  //     visto bueno de un profesional (D-203 §5, §6).
  'CLINICAL_RECORD_COPY_ALREADY_REVIEWED',
  'CLINICAL_RECORD_COPY_INVALID',
  'CLINICAL_RECORD_COPY_REVIEW_REQUIRED',
  'DATA_EXPORT_NOT_APPLICABLE',
  'DATA_REQUEST_ALREADY_ANSWERED',
  'DATA_REQUEST_NOT_ANSWERED',
  'DATA_REQUEST_NOT_FOUND',
  'DATA_REQUEST_PARTY_NOT_ALLOWED',
  'DATA_REQUEST_PATIENT_DECEASED',
  'DATA_REQUEST_PATIENT_NOT_DECEASED',
  'DATA_REQUEST_RECEIVED_IN_FUTURE',
  'PRIVACY_AUTHORIZATION_ALREADY_GRANTED',
  'PRIVACY_AUTHORIZATION_ALREADY_REVOKED',
  'PRIVACY_AUTHORIZATION_INVALID',
  'PRIVACY_AUTHORIZATION_NOT_FOUND',
  'PRIVACY_NOTICE_INVALID',
  'PRIVACY_NOTICE_VERSION_CONFLICT',
  'DATA_SUBJECT_NOT_FOUND',
] as const;

/**
 * The catalogue as a type. Nothing binds `DomainError.code` to it: what keeps
 * the classes and this list in step is `error-catalogue.spec.ts`.
 */
export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];

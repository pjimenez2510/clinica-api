# SPEC — Módulo `encounter`

**Estado:** borrador · **Fecha:** 19 de agosto de 2026 · **Revisado:** 20 de
agosto de 2026
**Formato:** EARS, según ADR-010 · **Prefijo:** `EN-###`

> **Revisión del 20-08-2026.** Se incorporan las decisiones firmes de
> `../../../../clinica-docs/DECISIONES-TOMADAS-POR-EL-AGENTE.md`: el estado
> explícito de la atención (§11 y §12), quién abre, quién escribe y quién cierra
> (§13), el triaje como capacidad opcional (§14), el consentimiento informado
> (§15), la firma electrónica certificada como parámetro por sede (§16) y el
> plazo de conservación de quince años (§17). Con ellas se cierran **D-044**
> (retención), **D-046** (firma electrónica) y **D-051 §1** (quién abre la
> atención). Siguen abiertas **D-045** y **D-047**.

La atención: el acto clínico que ocurre cuando un paciente se sienta delante de
un profesional. Es **el módulo del que cuelga todo lo demás** —prescripción,
órdenes, certificados, facturación y el reporte mensual al ministerio nacen de
aquí— y es donde el RDACAA se llena de verdad: de los once bloques del
formulario, `organization`, `staff` y `patients` cubren tres, y **los ocho
restantes son de este módulo**.

> **Se escribe ANTES del código, y eso cambia cómo hay que leerlo.** No existe
> `src/modules/encounter/` con nada dentro. Lo que sí existe —y va muy por
> delante— es **el esquema clínico completo de la Fase 0**: catorce tablas, once
> disparadores y quince constraints escritos a mano en
> `20260806022931_clinical_core`, `20260806022956_clinical_core_constraints` y
> `20260806040611_clinical_date_in_ecuador_timezone`, más
> `20260820052524_clinical_flow_states`, que ya trae **el estado explícito de la
> atención, el estado del paciente, el cierre con autor y los parámetros de
> sede** de la revisión del 20-08-2026. Este documento **no reinventa esas
> garantías: las cita por su nombre**, y marca con la nota de esquema pendiente
> que exige `.claude/rules/especificaciones.md` lo que el formulario del
> ministerio pide y la base todavía no puede guardar. Son **treinta y ocho**
> marcas —eran veintisiete antes de la revisión del 20-08-2026, que añadió
> once—, y esa cuenta es el resultado más útil de escribirlo: la Fase 0 modeló el
> acto clínico y **no** los bloques de programa del RDACAA.

> **Cómo se lee.** `CUANDO` = disparador · `MIENTRAS` = estado que dura ·
> `SI … ENTONCES` = comportamiento no deseado · `DONDE` = opcional · sin palabra
> clave = siempre activo. `DEBERÁ` es obligación; no existe «debería».

---

## La norma que este módulo hace cumplir, y la que dejó de estar vigente

**Verificado en fuente el 19-08-2026.** Hasta hoy, `REQUISITOS.md` y
`ESPECIFICACION-SISTEMA-CLINICA-ECUADOR.md` fundaban REQ-001 a REQ-004 y REQ-008
en el **Acuerdo Ministerial 000138 de 1 de abril de 2008**. Ese acuerdo **está
derogado**.

- **Acuerdo Ministerial 00115-2021** (Registro Oficial 378, **26 de enero de
  2021**), _Reglamento para el Manejo de la Historia Clínica Única_. Su
  **Disposición Derogatoria Única** deroga expresamente el A.M. 0138 de 2008 y el
  A.M. 0000116 de 2007. Los formularios pasaron de **16 a 51**.
- **Art. 2** — cumplimiento **obligatorio para todos los profesionales del
  Sistema Nacional de Salud**, que **incluye al sector privado**. Esta clínica no
  está fuera.
- **Art. 4** — la HCU es de **apertura obligatoria ANTES de iniciar la
  atención**, y _«todo profesional de salud que intervenga en la atención debe
  hacer constar su identificación… con firma autógrafa o electrónica, si se trata
  de un sistema informático»_. El formato electrónico lo remite a su norma propia.
- **Art. 5** — orden **cronológico**; datos **objetivos, científicos y veraces**;
  **llenada de forma simultánea a la atención, cuando sea posible**; y refleja
  **todas las fases médicas que comprende un acto clínico**.
- **Art. 6** — la HCU se organiza en **bloques**, con este contenido mínimo:
  identificación del establecimiento · identificación del paciente · **motivo de
  consulta** · **antecedentes personales, patológicos y familiares** ·
  **enfermedad o problema actual** · **constantes vitales y antropometría** ·
  **revisión de órganos y sistemas** · **examen físico regional** ·
  **diagnóstico** · **plan de tratamiento**.
- **Art. 10** — la HCU se identifica con **el número de cédula**, pasaporte o
  carnet de refugiado, o 17 dígitos temporales, según el A.M. 4934 «Uso de un solo
  código de Historia Clínica». La tensión con PA-002 se trata en EN-002.
- **Definición de «consulta médica»** — _«si un usuario/paciente recibe varias
  atenciones en un mismo día, ya sea en la misma sala o servicio, deberá
  registrarse **tantas consultas como atenciones médicas recibidas**»_. Es EN-006,
  y es el requisito que impide la unicidad «una atención por paciente y día» que
  cualquiera pondría por instinto.
- **Disposición Transitoria Primera** — delega a una norma posterior «el archivo,
  depuración, **conservación y eliminación**» de la HCU. **Por eso el plazo de
  retención no está fijado**, y no por descuido: ver EN-032.

**Acuerdo Ministerial 0009-2017** (Registro Oficial 968, 22 de marzo de 2017),
_Reglamento para el manejo de la Historia Clínica Electrónica_, **no derogado**.
Su art. 3 define la historia clínica electrónica como un registro _«certificado
con la **firma electrónica** del profesional de la salud»_.

> ⚠️ **Pendiente de verificar: no se ha leído el texto completo del A.M.
> 0009-2017.** Lo citado es su art. 3. Todo lo que este documento apoya en esa
> norma —EN-028 y la pregunta abierta de la firma electrónica— queda sujeto a
> leerla entera. No se cita ningún otro artículo suyo, a propósito.

**Instructivo del formulario SNS-MSP / Form. 504 / 2019 — «Registro Diario
Automatizado de Consultas y Atenciones Ambulatorias RDACAA 2.0»**, Dirección
Nacional de Estadística y Análisis de Información de Salud, **abril de 2019**.
Está en el repositorio (`clinica-docs/pdfcoffee.com_instructivo-fisico-rdacaa-…pdf`)
y **sus catálogos son imágenes**: no salen al extraer el texto y hay que mirar las
páginas. Todos los valores enumerados en este documento se leyeron de ellas el
19-08-2026 y llevan su página.

---

## Alcance

Este módulo **posee** el acto clínico ambulatorio y todo lo que se registra
dentro de él:

- La atención (`encounter`): su apertura, su vínculo con la cita, la edad
  congelada, la secuencia primera vez / subsecuente y su cierre con condición de
  egreso.
- **El estado de la atención y su avance**: los cinco estados de EN-126 y las
  transiciones que los disparan, que se derivan de documentar y no se teclean.
- **El consentimiento informado** del procedimiento de riesgo mayor —formulario
  **024**—, su negativa y su revocación (EN-151 a EN-154).
- La **nota clínica** (`clinical_note`) y su cadena de enmiendas: los formularios
  002, 004, 005, 007 y 053 de la HCU.
- **Diagnósticos** CIE-10 (`encounter_diagnosis`) y **procedimientos**
  (`encounter_procedure`).
- **Signos vitales y antropometría** (`encounter_vitals`).
- **Tamizaje de violencia** (`violence_screening`) y los **grupos prioritarios y
  vulnerables de la atención** (`encounter_priority_group`).
- **Alergias y antecedentes** (`patient_allergy`), que la tabla vive en
  `patients` y **la regla es de aquí**: REQ-008 exige que sean visibles
  «de manera permanente **durante la consulta**», y la consulta es esto. Con
  ellas, la afirmación de que **no hay ninguna conocida**
  (`patient_allergy_absence`, EN-087): una lista vacía dice «no lo sabemos», y
  «no tiene» sólo lo puede decir una persona.
- **El resumen de la historia durante la atención** (EN-159 a EN-161): las
  alergias activas, las atenciones anteriores con su diagnóstico y sus
  constantes vitales, en una sola respuesta. No es una pantalla aparte: es parte
  de la consulta.
- **Referencia, contrarreferencia, derivación, referencia inversa e
  interconsulta** (`referral`, `interconsultation`).
- Los **bloques de programa** del RDACAA: obstétricos y laboratorio de gestantes,
  SIVAN, vacunas y VIH. Hoy **no tienen ninguna tabla**.
- La marca de **reportado al ministerio** (`encounter.reported_at`) y la fila que
  la exportación mensual compone.

**Fuera de alcance:**

- **La receta** (`prescription`, `prescription_item`) es del módulo
  `prescription` y REQ-050 a REQ-056. Este módulo sólo declara que la atención la
  origina (EN-085) y que las alergias tienen que poder consultarse desde ella.
  **Cómo se consultan ya está construido y no se negocia por módulo**: el puerto
  compartido `ACTIVE_ALLERGY_READER` (`shared/clinical/patient-allergy.port.ts`),
  con un único adaptador en `clinical-record`, que lo exporta por su token.
  `prescription` lo recibe igual que este módulo y **no escribe su propia
  consulta**: dos enunciados del mismo predicado acaban discrepando, y en lo que
  discreparían es en el alcance de ficha (EN-084).
- **Las órdenes y sus resultados** (`service_order`, `diagnostic_report`,
  `observation_result`) son del módulo `orders`. Aquí sólo se cita
  `trg_service_order_item_pending` porque la atención es su padre.
- **Los certificados** (`medical_certificate`) son del módulo `certificates` y
  REQ-070 a REQ-074, que dependen del certificado de firma electrónica
  (bloqueante externo #3).
- **La generación del archivo** de la exportación mensual es del módulo
  `reporting`. Este módulo declara **qué dato tiene que existir en cada atención**
  para que esa fila se pueda componer, que es distinto y es lo que se pierde si no
  se declara ahora.
- **La ficha administrativa del paciente** es de `patients`. Los datos del
  paciente que el RDACAA exige por fila —documento, sexo, etnia, nacionalidad,
  residencia— **no se copian aquí**: se leen de la ficha, y lo único que se congela
  es lo que cambia con el tiempo (la edad, EN-008).
- **La presentación.** Cómo se ve la pantalla de atención es de `clinica-web`.

**Depende de:** `patients` (la ficha, su MRN y sus grupos prioritarios),
`catalogs` (CIE-10, tarifario, CNMB y los catálogos del RDACAA), `staff` (el
profesional, su registro ACESS y su especialidad), `organization` (sede,
consultorio y código único del MSP), `agenda` (la cita de la que nace) y `auth`
(permisos y bitácora).

**Cierra dos deudas de `agenda`.** AG-045 arrastra una nota de esquema pendiente
desde el 12-08-2026 —una atención confirmada después de anular la cita— y su mitad visible
está en la lista de «solo servidor» porque `AgendaEntryDto` no puede publicar si
una cita tiene atención cuando el módulo no existe. Las dos se cierran en H1:
EN-005 y EN-016.

## Vocabulario

| Término                          | Significado exacto en este módulo                                                                                                                                                                                                                                                                           |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Atención**                     | La fila de `encounter`. **Un acto clínico**, no un día ni una cita: si el paciente vuelve por la tarde, son dos                                                                                                                                                                                             |
| **HCU**                          | Historia Clínica Única. El conjunto de todo lo que este módulo escribe sobre un paciente a lo largo del tiempo, no una tabla                                                                                                                                                                                |
| **Consulta de primera vez**      | La primera atención por **una determinada enfermedad o acción de salud y en un determinado servicio**. Otro problema en el mismo servicio vuelve a ser de primera vez (instructivo, p. 11)                                                                                                                  |
| **Subsecuente**                  | La segunda o ulterior atención **por ese mismo problema**. `VisitSequence` en la atención; `DiagnosisOccurrence` por diagnóstico, que es otra cosa                                                                                                                                                          |
| **Nota clínica**                 | Una fila de `clinical_note`: un formulario de la HCU en una versión. `chain_id` la ata a sus enmiendas                                                                                                                                                                                                      |
| **Cadena**                       | Todas las versiones de una misma nota. Una sola vigente (`clinical_note_one_current_per_chain`)                                                                                                                                                                                                             |
| **Enmienda**                     | Una versión nueva que **sustituye** a una firmada, con motivo obligatorio. Nunca una edición                                                                                                                                                                                                                |
| **Retractación**                 | `ENTERED_IN_ERROR`: se retira sin reemplazo. Distinta de `SUPERSEDED`, que siempre apunta a quien la relevó                                                                                                                                                                                                 |
| **Fecha clínica**                | La fecha resuelta con `AT TIME ZONE 'America/Guayaquil'`, nunca con el huso de la sesión                                                                                                                                                                                                                    |
| **Edad congelada**               | `age_years`/`age_months`/`age_days`, calculados una vez por `trg_encounter_freeze_age` el día de la atención y nunca recalculados                                                                                                                                                                           |
| **Prevención / morbilidad**      | La clasificación del RDACAA: prevención son los códigos **Z00–Z99**; morbilidad, todos los demás. Es **por diagnóstico**, no por atención (instructivo, p. 62)                                                                                                                                              |
| **Condición del diagnóstico**    | Los cuatro valores del instructivo (p. 63): presuntivo, definitivo inicial, definitivo inicial confirmado por laboratorio, definitivo control                                                                                                                                                               |
| **Bloque de programa**           | Los cuatro bloques del RDACAA que sólo aplican a una población: obstétricos (G), SIVAN (H), vacunas (I) y VIH (J)                                                                                                                                                                                           |
| **Referencia inversa**           | El usuario que **se autorrefiere** a la emergencia de un establecimiento de mayor nivel. Es una de las cuatro direcciones del subsistema, no un sinónimo de contrarreferencia                                                                                                                               |
| **Estado de la atención**        | `OPEN`, `ON_HOLD`, `DISCONTINUED`, `DISCHARGED`, `COMPLETED`. Es el estado **administrativo** del acto clínico, el que dice si sigue vivo (EN-126). No es el estado de la cita (`AgendaStatus`) ni el avance del paciente por el flujo                                                                      |
| **Estado de avance**             | Dónde está el paciente dentro de la atención: llegó · en preparación · listo · en atención · alta clínica · cerrada. **Se deriva de lo que se documenta** (EN-134) y no se teclea                                                                                                                           |
| **Alta clínica**                 | `DISCHARGED`: el médico firmó la nota y clínicamente el paciente puede irse. **Queda lo administrativo** —cobro, factura, entrega de órdenes, próxima cita—. Es el tramo entre que el médico firma y el paciente sale por la puerta                                                                         |
| **Cerrada**                      | `COMPLETED`: no queda nada, ni clínico ni administrativo, y tiene condición de egreso (EN-009)                                                                                                                                                                                                              |
| **Preparación**                  | _«Conjunto de actividades de enfermería realizadas antes de la consulta, para la atención de salud necesaria. La información se registra en la HCU»_ — art. 3 del A.M. 00115-2021, literal. Es el nombre del paso de enfermería; el color de Manchester de quien espera vive en `agenda` (AG-193, D-307 §9) |
| **Riesgo mayor / riesgo mínimo** | La distinción del A.M. 5316. **Riesgo mínimo** es _«cuando la posibilidad de daño no es mayor de lo que se presenta durante un examen físico de rutina»_ y **no exige consentimiento suscrito**; el riesgo mayor sí, con el formulario **024** (EN-151, EN-152)                                             |

---

## Entregas priorizadas

Nueve entregas. El orden es de **valor y dependencia**, no de comodidad, y cada
una se comprueba sin las demás.

**El criterio, dicho una vez:** una entrega es P1 si sin ella la clínica **no
puede atender legalmente** o si desbloquea a otro módulo que ya está esperando;
P2 si la clínica atiende pero **la fila del reporte mensual sale incompleta** o
falta prueba médico-legal; P3 si duele en un programa concreto o en un flujo que
hoy se resuelve en papel. Duele el día del reporte, no el día de la consulta, es
exactamente la frontera entre P1 y P2.

### H1 — La atención existe, se abre y se cierra _(P1)_

Abrir la atención desde una cita o como espontánea, con la edad congelada, la
secuencia de visita, el establecimiento y el profesional, y cerrarla con
condición de egreso. Aquí va la regla de **tantas atenciones como consultas
recibidas en el día**, y aquí se cierran las dos deudas de `agenda`.

**Por qué es P1:** es la fila de la que cuelga todo lo demás; ningún otro módulo
de la Fase 1 puede empezar sin ella, y es lo único de este documento que ya
tiene esquema completo y probado por disparador. Además REQ-020 y REQ-021 —el
código del establecimiento y la cédula del profesional en **cada** atención— no
se pueden capturar retroactivamente: la atención que se abre sin ellos ya está
mal para siempre.
**Prueba independiente:** abrir dos atenciones para el mismo paciente el mismo
día con el mismo profesional y comprobar que **las dos existen**; abrir una a las
21:00 hora de Guayaquil sobre un neonato y comprobar que `age_days` es el mismo
con la sesión en `UTC` y en `Asia/Tokyo`; y anular una cita mientras se confirma
su atención, comprobando que exactamente una de las dos operaciones gana.
**Cubre:** EN-001 a EN-018, **EN-126 a EN-140** —el estado explícito y su
derivación— y **EN-141 a EN-147** —quién abre, quién escribe y quién cierra—,
**EN-166 a EN-169** —anular e interrumpir con constancia, una atención viva por
cita, lo escrito en una atención terminada no se reescribe (D-080 a D-082,
D-085)—, **EN-239** —recepción suspende y reanuda desde el tablero (D-184.4)— y
**EN-241** —las atenciones de alta con la cuenta liquidada antes de D-184 (D-186)—.

**Por qué el estado entra en H1 y no después:** el estado de hoy es implícito
—`ended_at IS NULL`— y con cinco estados eso deja de funcionar. Añadirlo cuando
ya haya atenciones registradas obliga a **adivinar** en qué estado quedó cada
una: una atención sin `ended_at` de hace tres meses puede ser una que sigue
abierta, una que se interrumpió y una que se dio de alta y nadie cobró, y no hay
dato que las distinga. Es de la misma familia que REQ-020 y REQ-021: no se
captura retroactivamente.

**Solo servidor:** EN-004, EN-005, EN-008, EN-010, EN-017, EN-132, EN-139, EN-145, EN-168, EN-241 (ocurre al desplegar). La carrera con
la anulación, la edad que escribe un disparador, el orden de los instantes, la
fila de bitácora, las transiciones que el servidor rechaza y **la ausencia de
cierre automático** son garantías de almacenamiento: ninguna pantalla puede
enseñar que un `UPDATE` perdió una carrera, ni que un proceso nocturno **no**
existe. EN-168, una atención viva por cita, la garantiza un índice
único parcial: la pantalla nunca ofrece abrir la segunda. EN-004, la cita de
otro paciente, la garantiza `trg_encounter_matches_appointment`: la pantalla
abre la atención con el paciente de la propia cita y no tiene forma de mandar
otro. EN-139, el paciente que pasa a `DEPARTED` al cerrar la cuenta, lo escribe
el disparador de caja en su transacción (EN-131); lo que el tablero enseña del
paciente que ya salió es AG-121 en `agenda`.

### H2 — La nota clínica firmada y su enmienda _(P1)_

El corazón médico-legal: el formulario 002 con el contenido mínimo del art. 6,
la firma que congela el contenido, la enmienda con motivo y la retractación.

**Por qué es P1 y va inmediatamente después de H1:** REQ-005 —una nota firmada no
se edita ni se borra— es lo único de este sistema que se defiende ante un juez, y
es también lo que la base **ya** protege con `trg_clinical_note_immutable` y
`trg_clinical_note_no_truncate`. Escribir la atención sin la nota deja el acto
clínico registrado como estadística y no como historia: exactamente el fallo que
el art. 5 del A.M. 00115-2021 prohíbe al exigir que refleje «todas las fases
médicas que comprende un acto clínico».
**Prueba independiente:** firmar una nota, intentar `UPDATE` de su contenido por
SQL directo y comprobar que PostgreSQL lo rechaza; enmendarla y comprobar que la
versión anterior **sigue siendo legible** y que sólo una está vigente; y que un
`DELETE` y un `TRUNCATE` sobre la tabla fallan los dos.
**Cubre:** EN-020 a EN-034, **EN-155 y EN-156** —la firma electrónica
certificada y su parámetro por sede— y **EN-157 y EN-158**, el plazo de
conservación. Y **EN-219 y EN-220**, el resumen de la atención (su PDF
es DOC-111, en `documents`), y **EN-221**, la edad entera congelada.

**Solo servidor:** EN-023, EN-024, EN-030, EN-031, EN-219, EN-221. Las tres primeras son
negativas que sólo se demuestran contra PostgreSQL —que el `UPDATE` falle, que el
índice parcial rechace la segunda vigente, que `TRUNCATE` no pase—; la cuarta es
que corregir la ficha del paciente **no** toque una nota ya firmada.

**Solo interfaz:** EN-220. Es el botón «Descargar resumen» y cuándo se ofrece; la mitad del servidor —el PDF, su bitácora y `summaryAvailable`— es DOC-111 en `documents` y EN-219 aquí, y ya se prueba con esos números.

### H3 — Diagnósticos CIE-10 y procedimientos _(P1)_

El bloque K del RDACAA: hasta tres diagnósticos con su condición y su
primera-vez/subsecuente, uno solo principal, resueltos con el catálogo vigente
**en la fecha de la atención**, y los procedimientos del tarifario con su
cantidad.

**Por qué es P1 y no P2:** un diagnóstico es la salida clínica de la consulta —lo
que justifica la receta, el certificado y la factura— y REQ-029 (resolver el
código con el catálogo de su fecha) sólo se puede cumplir si el diagnóstico nace
apuntando a la **versión** del concepto, cosa que no se puede reparar después.
Depende del bloqueante externo #1, el catálogo CIE-10 procesable; hasta que
llegue, el catálogo de desarrollo permite construir y probar todo salvo la
carga.
**Prueba independiente:** registrar un diagnóstico contra un concepto CIE-10
cuya vigencia terminó **el día anterior** a la atención y comprobar que la base
lo rechaza; registrar dos diagnósticos con `rank = 1` y comprobar que el segundo
falla; y comprobar que el código y la descripción guardados no se pueden
desincronizar del concepto.
**Cubre:** EN-040 a EN-052, **EN-180 a EN-189** —quitar un diagnóstico con
rastro, cambiar el principal y las propuestas de §19—, **EN-212** —editarlo en
el sitio con versión (§21)—, **EN-235** —lo que no puede ser el principal
(§29, D-147.3)—, **EN-236** —firmar el alta exige el principal (§29)—, **EN-244 a EN-248** —corregir, quitar y restaurar un procedimiento (§30)— y **EN-151 a EN-154**, el consentimiento informado:
va aquí porque el formulario 024 cuelga del **procedimiento** de riesgo mayor
(EN-050), no de la atención.

**Solo servidor:** EN-041, EN-042, EN-043, EN-248. Los tres primeros son disparadores e índices
parciales: la instantánea que no puede mentir, la vigencia en la fecha y el
principal único. EN-248, el aviso a `billing` tras corregir un
procedimiento: caja ve el cargo ya corregido (BI-240 a BI-243).

**Estado (21-08-2026).** Construida la parte que el esquema admite: EN-040 a
EN-051 y EN-151. Cuatro quedan **bloqueadas por esquema** y ninguna se ha
aproximado — EN-052 (CEO-D y CPO-D, sin columnas) y EN-152 a EN-154 (sin tabla
de consentimiento ni clasificación de riesgo de la prestación) —, y una prueba
de integración afirma que el dato **no está**, de modo que falla el día que
llegue. EN-044, EN-046 y EN-049 están construidas **con lo que hay**, con su
coste escrito en el propio requisito: dos valores de condición en vez de
cuatro, la marca prevención/morbilidad derivada del código pero no almacenada, y
la notificación obligatoria marcada a mano porque el concepto no la sabe.

**Estado (07-10-2026, `feat/f04-diagnosticos`).** La mitad visible de los
procedimientos (EN-050, EN-051, EN-151) y del índice odontológico (EN-052, con
su esquema y D-160) se construyen; EN-235 nace con su disparador. EN-152 a
EN-154 **siguen sin construir**, ahora por decisión y no sólo por esquema: el
A.M. 5316 deja a cada establecimiento elaborar y aprobar el contenido del 024
por intervención, y quién clasifica el riesgo mayor y qué guarda el sistema
del papel firmado son preguntas de **D-159**.

**Estado (09-10-2026, `feat/f04-consentimiento-024`).** D-159 resuelta: EN-152
a EN-154 se construyen con `procedure_consent` y su revocación, y la marca por
prestación de `billing` (BI-256). Lo que queda de D-199 (quién tiene la llave
de la marca, el documento del testigo, hasta cuándo se revoca) está construido
con su recomendación.

### H4 — Signos vitales y antropometría _(P1)_

El bloque D del RDACAA y el formulario 020: peso, talla, perímetros, constantes
vitales y el IMC que calcula la base.

**Por qué es P1:** el art. 6 del A.M. 00115-2021 pone «constantes vitales y
antropometría» **en el contenido mínimo de la HCU**, y el instructivo los hace
obligatorios en menores de 5 años y en embarazadas. No es un dato de apoyo: es
uno de los diez bloques que la historia debe tener para ser historia. Y es la
entrega que `ENFERMERIA` necesita para trabajar —los formularios propios de ese
rol se escriben con `nursing:write` (EN-142) y la atención donde colgarlos se
abre con `encounter:open` (EN-141)—, así que sin ella la mitad del personal no
tiene nada que hacer en el sistema.
**Prueba independiente:** registrar peso y talla y comprobar que el IMC **vuelve
calculado** y que enviarlo en la petición no lo cambia; y que un peso de 750 kg
—el dedo que tecleó 750 en vez de 75— se rechaza por la base y no por el DTO.
**Cubre:** EN-060 a EN-068, EN-163, EN-165, **EN-210 y EN-211** —la toma
corregida queda como versión anterior y se ve (D-127, `fix/menos-preguntas`)—,
y **EN-305 y EN-306** —la corrección de prueba, apartada y sin contar (D-306
§8, `fix/receta-dos-hojas`)—, con **EN-315 y EN-316** —quién la marca, dónde y
cómo se anula (D-310 §4–§6, `fix/ajustes-decisiones-2810`)—.

**Solo servidor:** EN-061, EN-062, EN-210, EN-305, EN-316. El IMC lo escribe un disparador, el
rango lo impone un `CHECK` y la versión la archiva otro disparador: un doble que
devuelve lo que le pedimos no demuestra ninguna de las tres.

### H5 — Tamizaje de violencia _(P1)_

El bloque F: el tamizaje como **campo obligatorio de la atención**, con su
régimen de acceso propio y la notificación a la autoridad.

**Por qué es P1 pese a ser un dato de una minoría de atenciones:** REQ-025 lo
declara **obligatorio en cada atención**, no opcional, y el valor que importa es
el que dice «se preguntó y no había signos» frente a «nadie preguntó». Un
tamizaje que se puede omitir no es un tamizaje. Y va antes que los bloques de
programa porque es el dato **más sensible del expediente**: si se construye
después, se construye encima de un régimen de acceso que ya está mal.
**Prueba independiente:** una sesión con `record:read` y sin la segunda llave
abre la atención, **no ve el tamizaje** y no recibe un 403 que confirme que
existe; con la llave lo ve y la lectura deja **una** fila de bitácora; y ningún
listado de atenciones lo lleva, afirmado sobre la respuesta.
**Cubre:** EN-070 a EN-078, EN-240, EN-242.

**Solo servidor:** EN-072, EN-073, EN-075. La puerta con sesión real, la ausencia
en listados y logs, y la fila de bitácora. Una pantalla que decide no pintar algo
no demuestra que no viajó — el defecto de AG-111 fue exactamente confiar en un
doble con los permisos puestos a mano.

### H6 — Alergias y antecedentes visibles _(P2)_

REQ-008: alergias estructuradas, visibles en toda apertura de atención, que se
refutan y no se borran; y los antecedentes personales, patológicos y familiares
que el art. 6 exige.

**Por qué es P2 y no P1, aunque sea seguridad clínica:** `patient_allergy` existe
en el esquema desde la primera migración y **no tiene una sola línea de código**,
así que hoy REQ-008 vale cero. Va después de H5 porque **la mitad que salva vidas
es la comprobación al prescribir**, y prescribir es el módulo 10 del ROADMAP: sin
él, esta entrega deja el dato escrito y visible, que es la mitad. Adelantarla a
P1 no adelantaría la comprobación.
**Prueba independiente:** registrar una alergia a un principio del CNMB, abrir
una atención del mismo paciente y comprobar que viaja en la respuesta de apertura
**sin pedirla aparte**; refutarla y comprobar que la fila sigue existiendo y deja
de contar como activa.
**Cubre:** EN-080 a EN-084, **EN-087** —«sin alergias conocidas» como
afirmación de una persona y no como casilla vacía— y **EN-159 a EN-161** —la
historia a la vista durante la consulta—, **EN-164** —enfermería registra
alergias y antecedentes sin `record:write`—, y **EN-085 y EN-086**, que
estuvieron bloqueadas por esquema hasta `feat/f03-preparacion`: la tabla de
antecedentes y el autor de la alergia. Desde D-127, **EN-224 a EN-226** (§24):
descartar sin motivo, reactivar, editar en la fila con versiones, y «sin
alergias conocidas» en un paso y retirable. Desde D-169.2, **EN-237 y EN-238**: la
atención de una ficha que se fusionó con la consulta abierta lee y escribe
la ficha vigente, y lo dice.

**Solo interfaz:** EN-238. El servidor ya escribe sólo en la ficha vigente y
nombra la alergia por su identificador; decirlo y llevar allí es de la pantalla.

**Solo servidor:** EN-082. Que refutar **no borre** sólo se ve contando filas.
**EN-087** lo es por lo mismo: la inmutabilidad de la afirmación y el rechazo
sobre una ficha con alergias son disparadores, y un disparador que nadie ataca
desde la base es una intención.

### H7 — Los bloques de programa: obstétricos, SIVAN, vacunas y VIH _(P2)_

Los cuatro bloques del RDACAA que hoy **no tienen ninguna tabla**: G (columnas 39
a 50), H (51 a 54), I (55 a 74) y J (75 a 82).

**Por qué es P2 y por qué es una sola entrega:** las cuatro duelen el día del
reporte y no el día de la consulta —la clínica atiende igual—, y las cuatro son
**el mismo trabajo cuatro veces**: una tabla uno-a-uno con la atención, un
catálogo plano del instructivo y un requisito que dice cuándo aplica. Partirlas
en cuatro entregas multiplicaría por cuatro la ceremonia sin adelantar nada, y
juntarlas con H4 mezclaría lo que toda atención tiene con lo que sólo tiene una
embarazada. **Es la entrega con más esquema por escribir de todo el módulo.**
**Prueba independiente:** registrar una atención de embarazada con semanas de
gestación y riesgo obstétrico y comprobar que el bloque **se rechaza** si el
grupo prioritario «Embarazadas» no está registrado en la atención —que es la
condición literal del instructivo, p. 50—; y que el bloque de VIH exige la misma
llave que el tamizaje de violencia.
**Cubre:** EN-090 a EN-095, EN-097, EN-098, EN-249 (`feat/f04-bloques-programa`);
EN-260 y EN-261 —la lactancia de la mujer y el HB adulto que enfermería
reenvía— (`feat/f04-rdacaa-ajustes`, D-195).

EN-096 —los suplementos, columnas 105 a 108— y EN-099 —los grupos prioritarios y
vulnerables de la atención, columnas 29 a 34— no son de los bloques G a J y
pasan a H14.

**Solo servidor:** EN-095, EN-098. Que el bloque de VIH **no viaje** en ningún
listado ni log, y que su lectura deje su fila de bitácora en la misma
transacción, por la misma razón que EN-073.

### H8 — Referencia, contrarreferencia, derivación e interconsulta _(P2)_

El subsistema de R/C completo —sus **cuatro** direcciones—, el destino por
UNICÓDIGO del MSP, y la interconsulta solicitada o recibida.

**Por qué es P2:** hoy se hace en papel y la clínica opera, pero son las columnas
109 a 111 del RDACAA y los formularios 053 y 007 de la HCU. Va después de H7
porque el destino se escribe como texto y **no depende de ningún catálogo que
falte**: es la entrega menos bloqueada del módulo y por eso puede esperar sin
frenar a nadie.
**Prueba independiente:** emitir una referencia, responderla con una
contrarreferencia y comprobar que la respuesta **apunta a la referencia** y que
una contrarreferencia sin referencia se rechaza; y registrar una referencia
inversa, que hoy el esquema no distingue.
**Cubre:** EN-100 a EN-107, EN-243.

**Solo servidor:** EN-102. La coherencia del hilo la imponen
`referral_thread_coherence`, `referral_one_live_response` y `trg_referral_guard`.

**Construido el 08-10-2026** (`feat/f04-referencia`). Lo que queda a decisión
está en D-191: las referencias recibidas de fuera, los estados que pone el
destino y el archivo del papel con QR.

### H9 — La exportación mensual _(P3)_

REQ-028: componer la fila del RDACAA de cada atención del mes y marcarla como
reportada.

**Por qué es P3 pese a ser una obligación legal, y esto hay que decirlo con
cuidado:** no es que importe poco —es lo que la Dirección Distrital revisa—, es
que **no se puede construir todavía**. El formato es el bloqueante externo #4 y
sigue sin confirmarse (EN-112), y una exportación construida contra el formato
equivocado se tira entera. Lo que sí se puede hacer sin esperar a nadie, y es lo
que hacen las ocho entregas anteriores, es **capturar el dato**: el reporte se
puede escribir en una semana el día que llegue la respuesta; una atención de hace
seis meses a la que le falta la columna 84 no se arregla nunca.
**Prueba independiente:** componer la fila de una atención de hace tres meses y
comprobar que la edad, el diagnóstico y la etnia son **los de aquel día** y no los
de hoy, aunque el paciente haya cumplido años y el catálogo CIE-10 se haya
reeditado.
**Cubre:** EN-110 a EN-116.

**Solo servidor:** EN-111, EN-113. La marca de reportado y la resolución
histórica no tienen pantalla.

### H10 — La nota a la medida de la clínica, con lo registrado dentro _(P2)_

Revisión de usabilidad del autor del 04-10-2026: la plantilla de la nota por
especialidad (D-124), las alergias y los antecedentes que se registran desde la
atención y entran en la nota firmada (D-125), y ver la atención de una cita
atendida.
**Prueba independiente:** publicar una plantilla con una sección propia
obligatoria, abrir una nota y comprobar que firmar sin ella se rechaza;
registrar una alergia, firmar sin texto en antecedentes, refutar la alergia y
comprobar que la nota firmada la sigue mostrando y su hash sigue cuadrando.
**Cubre:** EN-200 a EN-208.

**Solo servidor:** EN-200 (la inmutabilidad de las versiones es un
disparador), EN-204 (que publicar no toque una nota ya escrita sólo se ve
comparando filas).

### H11 — Una sola nota de consulta por atención _(P1)_

**Prueba independiente:** abrir la 002 de una atención y volver a pedir abrirla
por la API: `CLINICAL_NOTE_ALREADY_OPEN`, y la atención sigue con una.

**Cubre:** EN-229.

**Solo servidor:** EN-229 (la pantalla ya no abre una segunda).

### H12 — La consulta que se entiende sin leer _(P1)_

Revisión del autor del 06-10-2026, la misma que rehízo caja (B13 de
`billing/SPEC.md`): acciones reconocibles por su icono, nada de avisos que
explican y lo anulado fuera de la vista. Vale para todo lo que el médico ve
desde la atención —la consulta con sus pestañas, la receta, las órdenes y sus
resultados, los certificados— y para las colas de críticos, órdenes
pendientes y resultados sin emparejar. La regla común vive en
`ESTANDAR-UI.md` §9 ter.

**Prueba independiente:** como médico, recorrer una atención: editar y quitar
un diagnóstico desde los iconos de su fila y verlo plegarse tras «1 quitado ·
Ver»; anular una receta y verla plegarse tras «1 anulada · Ver»; ver que
ninguna pestaña tiene un recuadro azul que explique cómo funciona, y que la
alergia del paciente sigue a la vista.

**Cubre:** EN-230 a EN-232. **Solo interfaz:** EN-230, EN-231, EN-232.

### H13 — La CIE-10 oficial de la OMS _(P1)_

**Prueba independiente:** importar la lista de la OMS sobre una base que ya
tiene la edición de desarrollo: desde el día de corte se buscan y eligen sólo
códigos de la OMS (`J02.9`, no `J02`), y un diagnóstico registrado antes sigue
resolviéndose con el concepto con el que se registró.

**Cubre:** EN-233, EN-234.

**Solo servidor:** EN-233 y EN-234 (son el importador y la vigencia del
catálogo; la pantalla de diagnóstico no cambia, sólo lo que ofrece).

### H14 — Suplementos y grupos de la atención _(P2)_

Lo que quedó de H7 fuera de los cuatro bloques: las cuatro casillas de
suplementos (EN-096), propuestas desde la receta (EN-262, construidas en
`feat/f04-rdacaa-ajustes`, D-198.2), y los grupos
prioritarios y vulnerables **de la atención** con sus dos catálogos del
instructivo (EN-099). Cuando EN-099 exista, `trg_encounter_obstetric_applies`
pasa a leer el grupo de la atención y no el de la ficha (D-134.3 §2).
**Prueba independiente:** registrar en una atención «embarazadas» y «personas
con VIH» y comprobar que el segundo exige la segunda llave.

**Cubre:** EN-096, EN-099, EN-262.

### H15 — Las pestañas de la consulta dicen lo que falta _(P1)_

Revisión de producto del 10-10-2026, D-205 §1: las pestañas se quedan y se
mejoran (sustituye a D-A-016). Las marcas dicen lo que de verdad falta, la
barra se agrupa, «Programas» no aparece cuando nada aplica, la cabecera fija
dice cuánto falta para firmar y lleva ahí, `Alt+1…9` cambia de pestaña y el
diálogo de firma da un solo aviso.
**Prueba independiente:** como médico, abrir la atención de una gestante con
la nota, el diagnóstico y el tamizaje listos y sin peso ni talla: «Signos»
marca «Falta peso y talla», la cabecera dice «Falta 1 para firmar» y lleva a
«Signos»; `Alt+3` abre la tercera pestaña; en un adulto sin embarazo
«Programas» no está en la barra.

**Cubre:** EN-263 a EN-268. **Solo interfaz:** EN-263, EN-264, EN-265, EN-266,
EN-267, EN-268 (la API no cambia: las marcas leen lo que ya llega).

### H16 — La evolución de los signos, en gráficas _(P2)_

Revisión de producto del 10-10-2026, D-205 §6: el autor quiere ver cómo cambian
el peso y la tensión arterial sin leer tomas una a una. Una mini tendencia de
peso y TA en la cabecera de la consulta, con las tomas que ya llegan en el
resumen, y una pestaña «Evolución» en la ficha con todos los signos de todas
sus atenciones. La línea de referencia de la TA es un parámetro de sede: el
valor lo confirma un clínico (D-207 §1).
**Prueba independiente:** como médico, abrir la ficha de un paciente con tres
atenciones con signos —una de ellas en la ficha que absorbió y otra anulada—:
«Evolución» dibuja las dos válidas con su edad de ese día, la tabla dice los
mismos valores y la TA lleva la línea de la sede; en la consulta, la cabecera
dibuja la tendencia sin crecer.

**Cubre:** EN-269 a EN-274. **Solo interfaz:** EN-273, EN-274 (leen
`GET /patients/:id/vitals` y el resumen que ya llega). **Solo servidor:**
EN-270, EN-271 (lo que se omite y la bitácora no se ven en una pantalla).

### H17 — La evolución que se elige, en la ficha y en la consulta, y las pestañas en el teléfono _(P2)_

Revisión de producto del 10-10-2026, D-226 §3–§6, con D-214 §2, §5 y §6 (D-223).
Las gráficas pasan al Chart de shadcn-vue como el ejemplo «Area Chart -
Interactive», sin la tabla lateral; se elige qué medidas y qué periodo ver; la
evolución entra en la consulta; y en el teléfono las pestañas no se apilan.
**Prueba independiente:** como médico, abrir la ficha de un paciente con tomas:
peso, IMC y tensión con la línea 140/90 discontinua; tocar un punto dice valor,
fecha y edad; elegir «6 meses» y «Temperatura», recargar y sigue; en la
consulta, «Evolución» enseña lo mismo; a 375 px la consulta elige la sección en
un selector con sus marcas.

**Cubre:** EN-273, EN-275 a EN-280. **Solo interfaz:** EN-273, EN-277, EN-279,
EN-280 (leen `GET /patients/:id/vitals` tal como llega). **Solo servidor:**
ninguno (EN-275 y EN-276 se ven en EN-278).

### H18 — La nota que dos pestañas no pisan _(P1)_

Fase A del asistente (A1, `PLAN-ASISTENTE-IA.md` §7). Hoy la última escritura
del borrador pisa a la otra (`clinical-note.controller.ts`, el `PATCH`): la
nota abierta en dos pestañas —o la que el asistente escriba mañana mientras el
médico teclea— pierde texto sin que nadie lo vea. Cada escritura dice sobre qué
revisión se hizo, y la que llega tarde se rechaza.
**Prueba independiente:** como médico, abrir la misma nota en dos pestañas,
escribir en la primera y esperar a que guarde; escribir en la segunda → «Otra
persona cambió esto; recargue», y la nota deja de guardarse sola; «Recargar»
trae lo de la primera. Firmar desde la pestaña vieja tampoco firma.

**Cubre:** EN-281 a EN-284. **Solo interfaz:** EN-284. **Solo servidor:**
EN-283 (la base sube la revisión: se ve en EN-281).

### H19 — La consulta abierta se entera sola _(P1, 18-10-2026)_

`planes/fix-consulta-en-vivo.md`. El canal de avisos (D-187, AU-054 a AU-058)
ya mueve la agenda y los tableros, pero la consulta abierta no lo escucha y
varios cambios no se anuncian: el médico tenía que recargar para ver los
signos que enfermería acababa de tomar o la alergia que recepción registró.
**Prueba independiente:** con la consulta abierta como médico, guardar los
signos desde la sesión de enfermería y registrar una alergia desde otra:
aparecen sin recargar; lo que el médico tenía escrito sin guardar en la nota
sigue ahí. Lo mismo en una sede donde la persona no tiene cita ni atención: no
llega ningún aviso.

**Cubre:** EN-285 a EN-287, y EN-307 y EN-308: la pantalla que guardó no
relee por el eco de su propio guardado (D-300, D-308; `planes/fix-atencion-decisiones-2710.md`).
**Solo servidor:** EN-285, EN-286, EN-307. **Solo interfaz:** EN-287, EN-308.

### H20 — Un antecedente aceptado una vez se guarda una vez _(P1, 26-10-2026)_

`planes/fix-antecedentes-duplicados.md`. El autor dijo dos veces
«hipertensión» en una consulta y Antecedentes quedó con nueve filas
«Hipertensión arterial · Personal», en dos ráfagas de milisegundos: la
pantalla, con la lectura de las propuestas frenada por el tope de peticiones
(429), ofrecía una propuesta vieja; su ✓ guardaba el antecedente y el enlace
fallaba (404), y cada nuevo intento guardaba otro.
**Prueba independiente:** como médico, con «Hipertensión arterial» propuesta,
pulsar ✓ varias veces seguidas, o desde dos pestañas a la vez → una sola fila
en Antecedentes. «Registrar antecedente» con lo que ya consta, igual, no añade
otra; con otra enfermedad, sí.

**Cubre:** EN-288, EN-289. **Solo servidor:** EN-288. **Solo interfaz:** EN-289.

### H21 — La vista de atención según su especificación _(P1, 26-10-2026)_

`planes/feat-atencion-ui-comun.md`, sobre `clinica-docs/diseno/vista-atencion.md`
(§3 a §8 y §12). Solo cambia cómo se ve y cómo se usa: ninguna acción cambia lo
que hace. **Prueba independiente:** con una atención abierta, cada pestaña
tiene a lo sumo un botón principal; las propuestas del asistente se ven igual
en Nota y Diagnósticos; la barra de cierre dice qué falta para firmar y lleva a
cada pendiente; las pestañas van en cuatro grupos con su estado en palabras.

**Cubre:** EN-290 a EN-298. **Solo interfaz:** EN-290 a EN-298.

### H22 — Los signos que salen de lo habitual se ven sin leer la cifra _(P2, 26-10-2026)_

Pedido del autor del 26-10-2026: «los signos de alarma puedes ir colocando un
color o algo por el estilo, por ejemplo en imc, indicar sobrepeso».
`planes/feat-signos-colores-alerta.md`. Cada valor de la toma de un adulto
lleva, junto a la cifra, una etiqueta corta con color —ámbar fuera de lo
habitual, rojo crítico— con la categoría de la fuente; los umbrales son los de
D-305, pendientes de confirmación clínica. **Prueba independiente:** como
médico, abrir la atención de un adulto con IMC 27,4 y TA 152/96: «Sobrepeso» e
«Hipertensión grado 1» en ámbar junto a sus valores; con SatO2 90, «Hipoxemia»
en rojo; con un menor de 18 años, ninguna etiqueta.

**Cubre:** EN-300 a EN-302. **Solo interfaz:** EN-300 a EN-302 (leen la toma y
la edad que ya llegan; no hay ruta ni columna nueva).

### H23 — El IMC al escribir y las tomas marcadas en la evolución _(P2, 27-10-2026)_

Evaluación del autor del 27-10-2026: el IMC aparecía solo después de guardar, y
la gráfica de tensión dibujaba un 146/89 igual que un 120/80.
`planes/fix-atencion-ux-ajustes.md`. **Prueba independiente:** como
enfermería, escribir peso 80 y talla 165 en la toma de un adulto: «29.38 ·
Sobrepeso» antes de guardar; como médico, abrir Evolución de un adulto con una
toma de 146/89: la sistólica marcada en ámbar con «Hipertensión grado 1» en su
globo y la leyenda bajo la gráfica.

**Cubre:** EN-303, EN-304. **Solo interfaz:** EN-303, EN-304 (leen lo que se
teclea y la serie que ya llega; el IMC guardado sigue siendo el del disparador).

### H24 — La saturación según la altura de la sede y la presión baja en ámbar _(D-308, 27-10-2026)_

Respuesta del autor a D-305 §2 y §4 (D-308). NEWS2 es una escala de nivel
del mar: en Quito un adulto sano satura de 90 a 98 % y veía «Saturación baja»
o «Hipoxemia» a menudo. La sede guarda su altitud (OR-058) y la saturación se
clasifica con los cortes de altura en las sedes de 2 500 m o más. La
sistólica de 81 a 90 pasa a ámbar «Presión baja»; el rojo, solo desde 80.
`planes/fix-signos-altitud-sustituidos.md`. **Prueba independiente:** como
médico, en una atención de una sede a 2 850 m, SatO2 88 se ve «Saturación
baja» en ámbar y 90 sin etiqueta; en una sede a 4 m, 90 es «Hipoxemia» en
rojo; TA 88/58 se ve «Presión baja» en ámbar y 78/50 «Hipotensión» en rojo.

**Cubre:** EN-310 a EN-312. **Solo servidor:** EN-312. **Solo interfaz:**
EN-310 y EN-311 (la categoría se calcula en la pantalla con la altitud que
llega, como la edad).

### H25 — La atención que llega de la sala con prioridad _(P1, 27-10-2026)_

D-306 §3 y §4, con D-307 §10: abrir la atención no pregunta primera vez ni
modalidad —el médico las confirma, propuestas, al firmar— y la referencia de
origen se ve arriba. `planes/feat-llegada-referido-inicio.md`. **Prueba
independiente:** como enfermería, abrir la atención de una llegada sin cita
sin contestar nada; como médico, intentar firmar sin confirmar primera vez y
ver que se pide con la propuesta; en una llegada referida, ver el origen y la
hoja en la cabecera.

**Cubre:** EN-313, EN-314. **Solo interfaz:** EN-314.

### H26 — Los antecedentes donde se atiende y la bitácora de lo escrito en su transacción _(D-361 §4 y §5, 24-11-2026)_

Auditoría de arquitectura M8 (BA-11) y M6 (BA-9), aprobadas por el autor el
23-11-2026. Los antecedentes dejan de leerse desde cualquier sede: sólo donde
el paciente tiene cita o atención; las alergias siguen siendo de red. Y la
fila de bitácora de una escritura clínica se escribe en la transacción de la
escritura: si no queda, la escritura tampoco. `planes/fix-historia-alcance-bitacora.md`.
**Prueba independiente:** como médico con permiso sólo en Norte, abrir la
ficha de un paciente atendido sólo en Sur: los antecedentes dicen por qué no
se ven y las alergias sí se ven; registrar un diagnóstico deja su fila en
`access_audit`.

**Cubre:** EN-318, EN-319, EN-320, EN-321, EN-322. **Solo servidor:** EN-319
(una garantía de la transacción: se demuestra con un disparador que rechaza la
fila), EN-320 (el log), EN-321 (un 404 sin fila). **Solo interfaz:** EN-322.
D-369 §1, §2 y §5 afinaron EN-318 y añadieron EN-320
(`planes/fix-antecedentes-alcance-fino.md`); D-370 §2 y §4 añadieron EN-321 y
EN-322 (`planes/fix-antecedentes-sin-ruido.md`).

### H27 — Las alergias dichas en la preparación, sin confirmar hasta el médico _(D-388 bloque 2, 03-12-2026)_

D-388, aprobada por el autor el 03-12-2026 (respuestas C y D). La enfermera
registra en Signos una alergia, «sin alergias conocidas» o «no se pudo
preguntar», con quién lo dijo; vale desde ese momento y sale «sin confirmar»
hasta el ✓ del médico. `planes/feat-preparacion-alergias.md`. **Prueba
independiente:** como enfermería, en la pestaña Signos registrar «Sulfas ·
ronchas» dicha por el acompañante y ver en la cabecera «Sulfas · sin
confirmar»; como médico, la receta la avisa y el ✓ la confirma; en otra
atención, «No se pudo preguntar» sustituye a «Alergias sin registrar».

**Cubre:** EN-323 a EN-329. **Solo servidor:** EN-324 (lo que cuenta como
activa: se prueba por la receta y el freno de «sin alergias»). **Solo
interfaz:** EN-327, EN-328, EN-329.

### H28 — Lo sin confirmar, donde se receta y en los dos ✓ delicados _(D-394, D-396, D-397, 03-12-2026)_

D-394, D-396 y D-397, aprobadas por el autor el 03-12-2026 («Apruebo todas»)
con su recomendación. `planes/fix-alergias-sin-confirmar-ajustes.md`.
**Prueba independiente:** como médico, descartar una alergia confirmada; como
enfermería, reactivarla diciendo quién lo dijo y ver en la cabecera «sin
confirmar»; como médico, «Confirmar» en «sin alergias conocidas» pregunta
«¿Preguntó al paciente?» antes de confirmar; una alergia oída en la
preparación y no tocada sale en la cabecera como propuesta.

**Cubre:** EN-330 a EN-332. **Solo interfaz:** EN-331, EN-332.

### H29 — «Sin confirmar» en lo que la firma congela _(D-399, 03-12-2026)_

D-399 B (autor, 03-12-2026): todos los documentos que nombran alergias dicen
lo mismo que la receta (D-395). `planes/fix-sin-confirmar-en-documentos.md`.
**Prueba independiente:** con una alergia sin confirmar en la ficha, firmar la
nota y ver «(sin confirmar)» en la nota firmada y en su resumen; confirmarla
después no cambia lo firmado; una nota firmada tras confirmarla no lo dice.

**Cubre:** EN-333, EN-334. **Solo interfaz:** EN-334.

### H30 — El médico también pregunta antes de «Sin alergias conocidas» _(D-411, 03-12-2026)_

D-411 B (autor, 03-12-2026). `planes/fix-alergias-dos-decisiones.md`.
**Prueba independiente:** como médico, en la ficha sin alergias pulsar «Sin
alergias conocidas»: sale «¿Preguntó al paciente?»; cancelar no registra nada;
«Confirmar» lo registra. Lo mismo desde el menú de alergias de la cabecera de
la atención. Como enfermera, el botón sigue preguntando quién lo dijo.

**Cubre:** EN-335. **Solo interfaz:** EN-335.

### Fuera de las nueve

**EN-150** —la emergencia que la atención conserva— tampoco pertenece a ninguna
entrega. EN-148 y EN-149, el triaje como capacidad opcional, se retiraron el
28-10-2026: el color de Manchester vive en `agenda` (AG-193, D-307 §9). Lo que
sigue es el porqué que tenían: eran una **capacidad opcional apagada por defecto** (D-A-001). Una
instalación que nunca la encienda no construye nada de eso y no le falta nada;
por eso se escriben con el patrón `DONDE` y no con `CUANDO`. Encenderla es una
fila de configuración, no un despliegue.

**EN-120 a EN-125** —autorización, alcance por sede y bitácora— no pertenecen a
ninguna entrega **a propósito**: son transversales y se cumplen desde la primera
ruta que este módulo registre. Añadir un endpoint es añadir su declaración de
permiso en el mismo commit, no «después», y `route-authorisation.spec.ts` ya lo
comprueba sobre las rutas que NestJS registró de verdad. Es la misma decisión que
`agenda` tomó con AG-070 a AG-074.

### H31 — Cada consulta relee sólo lo suyo (D-361 §7) _(P2, 04-12-2026)_

D-361 §7 (aprobada el 23-11-2026), auditoría M20 y FA-06.
`planes/feat-aviso-opaco-y-disponibilidad.md`. Con M consultorios abiertos,
cada guardado en uno hacía releer las M atenciones: hasta M × 14 lecturas,
cada una con su fila de bitácora.
**Prueba independiente:** tres atenciones abiertas en la sede: guardar en una
relee esa y no las otras dos (se cuentan las lecturas antes y después); una
alergia registrada desde recepción relee la atención de ese paciente y no las
demás; tras renovarse la clave, el primer aviso relee y la pantalla aprende la
referencia nueva.

**Cubre:** EN-336, EN-337. **Solo servidor:** EN-336. **Solo interfaz:** EN-337.

## Criterios de éxito

Medibles, sin nombrar tecnología, verificados con carga, e2e u observación.
**No empiezan en `SC-001` y no son correlativos**: los identificadores de criterio
son únicos en todo el sistema — `agenda` y `patients` declaran del 001 al 011, y
`billing` del 019 al 026, así que los dos que añade la revisión del 20-08-2026
son el **027** y el **028**.

- **SC-012** — El número de notas clínicas firmadas cuyo contenido difiere de su
  `content_hash` es **cero**, comprobado recalculando el hash de todas las notas
  firmadas del último año.
- **SC-013** — De toda atención de los últimos doce meses se puede decir quién la
  registró, cuándo, con qué diagnóstico y contra qué versión del catálogo, sin
  consultar ningún respaldo.
- **SC-014** — El 100 % de las atenciones cerradas tiene condición de egreso y al
  menos un diagnóstico, o consta por qué no lo tiene.
- **SC-015** — Abrir la atención de un paciente con veinte atenciones previas
  devuelve la historia, las alergias activas y los diagnósticos vigentes en menos
  de **500 ms** en el percentil 95.
- **SC-016** — Ningún listado de atenciones, mensaje de error ni registro de log
  del sistema contiene el resultado del tamizaje de violencia, ningún dato del
  bloque de VIH, ni ningún código CIE-10 de un paciente identificable.
- **SC-017** — El 100 % de las aperturas de atención deja exactamente una fila en
  la bitácora; listar las atenciones del día deja **cero**.
- **SC-018** — La fila del RDACAA de una atención de hace doce meses, recompuesta
  hoy, es **idéntica** a la que se envió: misma edad, mismo diagnóstico, misma
  descripción.
- **SC-027** — De cada cambio de estado de las atenciones del último mes se puede
  nombrar **el hecho documentado que lo disparó** —la toma de signos, la nota, la
  firma, el cierre de la cuenta— salvo en los estados que EN-134 admite teclear.
  El número de cambios de estado sin hecho asociado es **cero**.
- **SC-028** — Ninguna atención del último mes pasó a `COMPLETED` sin que una
  persona identificada lo hiciera: el número de cierres sin autor es **cero**,
  y no existe ningún proceso programado que cierre atenciones (EN-145).

## Supuestos

Decisiones razonables tomadas donde nadie las escribió. Si alguna es falsa, hay
requisitos que cambian.

- **La clínica es ambulatoria.** El RDACAA es de consulta externa y el esquema
  clínico no tiene hospitalización, epicrisis (formulario 006) ni emergencia
  (008). Si la clínica abre internación, este módulo se parte.
- **Un profesional atiende a un paciente por atención.** El art. 4 del A.M.
  00115-2021 dice «todo profesional **que intervenga**», en plural; el esquema
  admite un solo `practitioner_id`. Se acepta porque en consulta externa es la
  realidad, y se anota en EN-011.
- **La atención se registra mientras ocurre**, que es lo que el art. 5 pide
  «cuando sea posible». El sistema no impide registrar después, y por eso
  `started_at` es un dato y no `now()`.
- **El paciente ya existe cuando se abre la atención.** Registrar al paciente es
  de `patients` (PA-003 admite hacerlo sin documento), y la HCU tiene que estar
  abierta **antes** de atender (art. 4).
- **Toda la clínica opera en `America/Guayaquil`.** Galápagos es
  `Pacific/Galapagos` y no hay sede allí.
- Los catálogos del RDACAA se cargan con la misma disciplina que el DPA y la
  CIE-10 —versión, origen y checksum— para que una atención de hace tres años siga
  resolviendo su grupo prioritario con la lista con la que se registró.
- **Los códigos CIE-10 adaptados de planificación familiar tienen cinco
  caracteres** (`Z3001`, `Z3042`, …), y el catálogo estándar no los trae. Ver
  EN-048.

---

## 1. La atención: apertura, identidad y cierre (REQ-001, REQ-020, REQ-021, REQ-027, REQ-160)

- **EN-001** — MIENTRAS un paciente no tenga historia clínica abierta, el sistema
  NO DEBERÁ permitir abrir una atención suya.
  > **Art. 4 del A.M. 00115-2021: la apertura de la HCU es obligatoria ANTES de
  > iniciar la atención.** No es una preferencia de flujo. En este sistema la
  > historia se abre con la ficha —PA-001 emite el MRN en el alta—, así que el
  > requisito se cumple exigiendo que la atención nombre una ficha existente y no
  > absorbida por una fusión (PA-045). Lo que **prohíbe** es el atajo de crear la
  > ficha desde la pantalla de atención con los datos que el médico recuerde: eso
  > es abrir la historia después de empezar, y es como se generan los duplicados
  > que PA-043 existe para arreglar.
- **EN-002** — El sistema DEBERÁ identificar la historia clínica por el **MRN**
  de la ficha (PA-001), y DEBERÁ exponer junto a él el documento de identidad
  vigente del paciente en todo documento y en toda fila del reporte.
  > **Resuelto el 30-09-2026 — D-047, con la recomendación de abajo**: el MRN es
  > la clave interna y el documento el identificador publicado en toda salida.
  > Queda **por verificar fuera** si el A.M. 4934 obliga los 17 dígitos
  > provisionales. Antes: **el art. 10 del A.M. 00115-2021 identifica la
  > HCU con LA CÉDULA; nosotros la anclamos en un número interno.** Registrada
  > como D-047 el 19-08-2026.
  >
  > El reglamento manda usar cédula, pasaporte, carnet de refugiado o 17 dígitos temporales,
  > según el A.M. 4934 «Uso de un solo código de Historia Clínica». PA-002 ancla
  > la historia en un MRN que **no cambia nunca**, y con buen motivo: el recién
  > nacido y el indocumentado no tienen cédula el día que se les atiende, y quien
  > llega con pasaporte puede tener cédula dos años después. Anclar en el
  > documento parte la historia en dos el día que el documento cambia.
  >
  > **Cómo conviven, que es la recomendación:** el MRN es la **clave interna** y
  > el documento es el **identificador publicado**. Toda salida —carátula,
  > receta, certificado, fila del RDACAA— lleva el documento; la base sigue
  > apuntando al MRN. Es lo que ya hace `patients`, y es compatible con el art. 10
  > si el A.M. 4934 admite que el código único se **derive** del documento en
  > lugar de **ser** el documento.
  >
  > **Qué habría que verificar del A.M. 4934, y no se ha podido:** si los 17
  > dígitos temporales son un formato **obligatorio** para el indocumentado —en
  > cuyo caso el MRN `HC` + 10 dígitos de PA-001 no vale como código de historia
  > ante una inspección— o si son una recomendación para quien no tenga otro
  > sistema. **Consecuencia si es obligatorio:** hay que añadir un identificador
  > `PROVISIONAL` de 17 dígitos con su formato, emitirlo al alta sin documento y
  > publicarlo donde hoy va la cédula. No cambia el MRN ni ninguna clave: es una
  > fila más en `patient_identifier`, que ya admite el tipo `PROVISIONAL`.
  > **No bloquea H1**, y por eso este requisito está en la entrega.
- **EN-003** — El sistema DEBERÁ permitir abrir una atención **con cita**
  (`agenda_entry_id`) o **sin ella**, y una atención sin cita NO DEBERÁ requerir
  crear una cita para poder registrarse.
  > La urgencia y el paciente que llega al mostrador sin haber llamado son la
  > mitad de la consulta externa. Obligar a crear una cita para poder atender
  > produce citas ficticias con la hora falseada, que es lo que destruye la
  > métrica de inasistencia de AG-080.
  >
  > **Enmendado por D-184.3 (aceptada por el autor el 08-10-2026,
  > `feat/f04-cierre-atencion`): se da por cumplido con la llegada `WALK_IN`.**
  > El servidor abre una atención sin `agenda_entry_id`, y eso no cambia; la
  > pantalla, en cambio, sólo la abre desde una entrada del tablero, y el
  > paciente que llega sin haber llamado entra por recepción como llegada
  > `WALK_IN` a la hora real de su llegada. Eso no es la «cita ficticia» que
  > este requisito prohíbe: lleva la hora verdadera, la inasistencia la
  > desglosa por canal (AG-080, AG-032) y no se mezcla con las reservadas, y
  > deja al paciente en el tablero, donde enfermería y el médico lo buscan.
  > No se construye «Atender sin cita». Si la clínica llega a atender
  > urgencias que no pasan por recepción, eso es «Atender sin cita» en la
  > ficha del paciente, para el médico, y es una decisión nueva.
- **EN-004** — SI una atención nombra una cita cuyo paciente es distinto,
  ENTONCES el sistema DEBERÁ rechazarla.
  > **Garantía de la base:** `trg_encounter_matches_appointment`, que es
  > `BEFORE INSERT OR UPDATE OF agenda_entry_id, patient_id`. Prisma no puede
  > expresar una clave foránea compuesta entre dos tablas. Sin ella, atender al
  > paciente equivocado en el cupo de otro escribe la atención en la historia
  > equivocada, que es el peor error posible de este sistema.
- **EN-005** — CUANDO se cree una atención a partir de una cita, el sistema
  DEBERÁ comprobar el estado de la cita **dentro de la misma transacción y con la
  fila de agenda bloqueada**, y SI la cita está anulada o marcada como
  inasistencia, ENTONCES DEBERÁ rechazar la creación.
  > **Esto cierra AG-045, que declara `Falta esquema` desde el 12-08-2026.** La
  > revisión adversarial de E2 dejó escrito el resquicio: anular re-arbitra con
  > `encounter IS NULL` dentro de su `UPDATE`, así que la carrera está cerrada
  > hasta el intervalo intra-sentencia, pero **nada en la base ata la creación de
  > una atención al estado de la cita**. Una atención confirmada justo después de
  > ese `UPDATE` deja una cita anulada con atención registrada: los dos hechos son
  > verdad y se contradicen.
  >
  > El cierre es de este módulo y no de una migración de `agenda`, tal como AG-045
  > lo anticipó. `SELECT … FOR UPDATE` sobre `agenda_entry` antes de insertar, o
  > un disparador `BEFORE INSERT ON encounter` equivalente. La prueba afirma
  > **quién gana**, no que «al menos una falle»: dos ganadores es el fallo que se
  > busca.
- **EN-006** — El sistema DEBERÁ admitir **tantas atenciones como consultas
  reciba el paciente en un mismo día**, del mismo o de distinto profesional, y NO
  DEBERÁ imponer unicidad por paciente y fecha.
  > **Es literal del A.M. 00115-2021** y del instructivo (p. 11): _«si un
  > usuario/paciente recibe varias atenciones en un mismo día, ya sea en la misma
  > sala o servicio, deberá registrarse tantas consultas como atenciones médicas
  > recibidas»_. Se escribe como requisito **negativo** porque la restricción que
  > prohíbe es la que cualquiera añadiría por instinto —«un paciente, un día, una
  > atención»— para evitar duplicados de tecleo. Con ella, la paciente que ve al
  > ginecólogo por la mañana y al pediatra de su hijo por la tarde pierde una de
  > las dos, el reporte mensual cuenta la mitad de la producción y no hay forma de
  > saber cuál falta.
  >
  > El duplicado real —dos filas por la misma consulta— se evita **por el flujo**,
  > no por un constraint: la atención nace de un cupo o de una apertura explícita,
  > y `encounter.agenda_entry_id` es `@unique`, así que una cita no puede tener
  > dos atenciones.
- **EN-007** — El sistema DEBERÁ registrar en cada atención si es de **primera
  vez** o **subsecuente** (`VisitSequence`), referida al problema de salud y al
  servicio, y NO DEBERÁ derivarla de que existan atenciones anteriores del
  paciente.
  > **La definición del ministerio no es «¿ha venido antes?».** Es _«la consulta
  > brindada a un paciente por primera vez por una determinada enfermedad o acción
  > de salud y en un determinado servicio»_, y añade: _«en el caso de que el
  > paciente concurra al mismo servicio o a otro por otra enfermedad o acción de
  > salud, se registra nuevamente como consulta de primera vez»_ (instructivo,
  > p. 11). Derivarlo del historial da la respuesta contraria en el caso más
  > corriente: un paciente con veinte atenciones que viene hoy por un problema
  > nuevo es **de primera vez**, y el sistema diría subsecuente.
  >
  > Es distinto de `DiagnosisOccurrence` (EN-045), que es lo mismo **por
  > diagnóstico**: el esquema ya lo separa y el comentario de la migración lo dice
  > —«un paciente puede recibir un diagnóstico de diabetes de primera vez durante
  > una visita subsecuente por hipertensión»—.
- **EN-008** — CUANDO se cree una atención, el sistema DEBERÁ congelar la edad
  del paciente en años, meses y días calculada en la **fecha clínica local**, y NO
  DEBERÁ recalcularla nunca (REQ-027, REQ-160).
  > **Garantía de la base:** `trg_encounter_freeze_age`, que resuelve
  > `(started_at AT TIME ZONE 'America/Guayaquil')::date` y falla si el paciente
  > no había nacido. El `::date` desnudo usaba el huso de la sesión y una consulta
  > a las 21:00 caía al día siguiente: **un día entero de diferencia en
  > `age_days`**, que es como el RDACAA clasifica neonatos. Está corregido desde
  > `20260806040611_clinical_date_in_ecuador_timezone` y es el defecto que dio
  > origen a REQ-160.
  >
  > Congelarla y no derivarla es lo que hace que reprocesar un reporte de hace un
  > año dé los mismos números, y que **corregir una fecha de nacimiento mal
  > tecleada no reescriba en silencio reportes ya entregados al ministerio**.
- **EN-009** — CUANDO se cierre una atención, el sistema DEBERÁ exigir la
  **condición de egreso** (`ALIVE`, `REFERRED`, `DECEASED`, `ABANDONED`) y el
  instante de cierre.
  > Cuatro valores y no un booleano porque son cuatro desenlaces distintos y tres
  > de ellos disparan algo: `REFERRED` exige la referencia de EN-100, `DECEASED`
  > exige la fecha de fallecimiento en la ficha (PA-008), y `ABANDONED` —el
  > paciente que se va antes de terminar— es la única forma honesta de cerrar una
  > atención sin diagnóstico (SC-014).
  >
  > **Precisado el 20-08-2026.** «Cerrar» es pasar a `COMPLETED` (EN-131) o a
  > `DISCONTINUED` (EN-129), que son los dos estados terminales. La condición de
  > egreso la exigen `DISCHARGED` y `COMPLETED` —lo impone
  > `encounter_discharged_states_state_a_condition`—; `DISCONTINUED` está exento
  > porque no concluyó nada clínico, y lo que aporta en su lugar es el motivo
  > escrito de EN-129. **Y es exactamente por este requisito por lo que
  > no hay cierre automático** (EN-145): un proceso nocturno que cerrara las
  > atenciones olvidadas tendría que **inventarse la condición de egreso**, es
  > decir, inventarse un hecho clínico.
- **EN-010** — El instante de cierre de una atención NO DEBERÁ ser anterior al de
  apertura.
  > **Garantía de la base:** `encounter_time_order`.
- **EN-011** — Toda atención DEBERÁ registrar la **sede**, el **profesional** que
  la brinda y, a través de ellos, el código único del MSP del establecimiento y la
  cédula y el registro ACESS del profesional (REQ-020, REQ-021, REQ-042).
  > Se leen de `site` y de `practitioner` y **no se copian** aquí: son datos de
  > administración que corrige el administrador, no hechos de la atención que
  > envejezcan. Lo único que se congela es lo que cambia con el paciente (EN-008)
  > y lo que puede desaparecer del catálogo (EN-041).
  >
  > **Un solo profesional por atención, y el art. 4 dice «todo profesional que
  > intervenga».** El esquema tiene un `practitioner_id`. Se acepta porque en
  > consulta externa el acto lo brinda una persona, y porque quien firma cada nota
  > consta **en la nota** (`clinical_note.signed_by_id`, EN-027): si interviene un
  > segundo profesional, deja su nota y su firma. Queda anotado para el día que
  > haya procedimientos a cuatro manos.
- **EN-012** — El sistema DEBERÁ registrar el **lugar de atención** de cada
  atención, elegido de la lista del instructivo, y NO DEBERÁ reducirlo a
  intramural / extramural.
  > **El catálogo, leído de la imagen del instructivo** (RDACAA 2.0, § 1.2.5,
  > p. 46, el 07-10-2026 en `feat/f04-atencion-y-nota`). Son **dieciséis y
  > «Otros»**, no trece como decía esta nota antes de leer la imagen:
  > 1 Establecimiento de Salud · 2 Comunidad · 3 Instituciones educativas ·
  > 4 Domicilio · 5 Albergues creados por desastre · 6 Albergues para refugiados ·
  > 7 Albergues · 8 Centro de desarrollo infantil (CDI) · 9 Creciendo con
  > Nuestros Hijos (CNH) · 10 Centros de educación inicial (CEI) · 11 Escuelas
  > interculturales familiares comunitarias (EIFC) · 12 Centro de
  > rehabilitación / carcelario · 13 Grupos laborales (fábricas y empresas) ·
  > 14 Centros de recuperación de adicciones · 15 Casa Hogar o Acogimiento
  > Institucional para niños, niñas y adolescentes · 16 Centro Gerontológico ·
  > **98** Otros. El 98 no es un error de tecleo: es el código del formulario.
  >
  > **Construido el 07-10-2026:** `encounter.care_place`, `SMALLINT NOT NULL
DEFAULT 1` con `encounter_care_place_in_catalogue`. Una atención nace en
  > «Establecimiento de salud» —es donde atiende una clínica— y se corrige en el
  > sitio como la modalidad (EN-215, con su versión en `record_version`); no se
  > pregunta al abrir (D-126). `care_setting` ya no se escribe: lo deriva
  > `trg_encounter_care_setting_from_place` (1 → `INTRAMURAL`, el resto →
  > `EXTRAMURAL`).
  >
  > **Un código y no un `CatalogSystem`**, a diferencia de lo que esta nota
  > proponía: una fila de catálogo obliga a que el catálogo esté sembrado antes
  > de poder abrir una atención —en cada base, también en las de prueba— para
  > ganar algo que el ministerio cambia una vez por versión del formulario, y
  > esa versión trae además columnas nuevas, es decir, una migración de todas
  > formas. Lo que el reporte necesita es el código, y es lo que se guarda.
  >
  > Antes: «Falta esquema». `encounter.care_setting` es un enum de dos valores
  > (`INTRAMURAL`, `EXTRAMURAL`).
  >
  > Reducirlos a dos parece razonable —una clínica privada atiende casi siempre en
  > el establecimiento— y rompe la columna del reporte: la Dirección Distrital
  > espera un código, no una etiqueta que este sistema inventó. Un `CatalogSystem`
  > plano (`CARE_PLACE`) resuelve lo mismo que ya resuelven la etnia y el pueblo,
  > y absorbe con un `INSERT` la categoría que el ministerio añada. **El enum
  > actual no se borra**: pasa a derivarse del código elegido.
  >
  > Y hay una regla del instructivo que va con esto: _«cuando el profesional
  > brinde consulta/atención en dos o más lugares el mismo día, utilice diferentes
  > formularios RDACAA»_ — es decir, el lugar es de la **atención**, no de la
  > sede, y por eso vive aquí y no en `organization`.
- **EN-013** — El sistema DEBERÁ registrar en cada atención si pertenece a la
  **estrategia «Médico del Barrio»** del MSP.
  > Columna 3 del formulario, «Estrategia MSP»: _«de ser el caso registre
  > únicamente el código 1, caso contrario registre el código 2»_ (instructivo,
  > § 1.2, p. 46). Es de la atención y no del establecimiento: el mismo
  > profesional atiende dentro y fuera de la estrategia.
  >
  > **Construido el 07-10-2026:** `encounter.medico_del_barrio`, `BOOLEAN NOT
NULL DEFAULT false`; el 1/2 es cosa del reporte (H9). Nace en «No» y se
  > corrige en el sitio junto al lugar de atención; no se pregunta al abrir:
  > una clínica privada casi nunca pertenece a la estrategia, y una pregunta
  > que se contesta igual en cada consulta es la que D-126 quita.
  > Antes: «Falta esquema». No existía la columna.
- **EN-014** — El sistema DEBERÁ registrar el **tipo de atención** de cada
  atención —consulta, procedimiento, actividad— tal como el formulario lo
  distingue, y DEBERÁ permitir que una atención no genere consulta médica y sí
  procedimiento.
  > **Falta esquema.** El bloque K admite **hasta tres tipos de atención** por
  > fila (columnas 83 a 94), cada uno con su código CIE, su clasificación
  > prevención/morbilidad y su condición de diagnóstico. La tabla
  > `encounter_diagnosis` puede llevar tres filas, pero **no tiene la columna que
  > diga si esa fila es prevención o morbilidad** — ver EN-046, que es donde vive
  > la marca.
- **EN-015** — El sistema DEBERÁ exponer, para una ficha, sus atenciones en
  **orden cronológico**, incluidas las de las fichas que esa ficha absorbió.
  > El orden cronológico es el art. 5 del A.M. 00115-2021. Y «incluidas las
  > absorbidas» es D-038 aplicado a este módulo: la fusión **no repunta nada**
  > (D-031), así que las atenciones de la ficha absorbida conservan su
  > `patient_id` y sólo se alcanzan por el enlace. Una lectura con el id desnudo
  > hace desaparecer media historia el día que admisión arregla un duplicado —el
  > defecto exacto que `patient-chart-scope.spec.ts` caza en `patients` y que este
  > módulo tiene que respetar, porque `Encounter.patientId` es una de las lecturas
  > que ese analizador vigila—.
- **EN-162** — El sistema DEBERÁ servir la historia de una ficha **por páginas**,
  con el **número total** de atenciones al lado, y NO DEBERÁ devolver la historia
  entera en una sola respuesta.
  > **Cortar en el cliente no es paginar.** La ficha del paciente traía las
  > ciento treinta y siete atenciones y pintaba veinte: eso reduce lo que el
  > navegador dibuja, **no lo que viaja por la red**. El paciente crónico de diez
  > años es exactamente el caso que lo rompe, y es un paciente ordinario.
  >
  > **`page`/`pageSize`, y el `total` en la respuesta.** Es la misma pareja que
  > el registro de pacientes (PA-006) y el árbol de catálogos ya publican, con la
  > misma forma `{ items, total, page, pageSize }`. Una tercera forma de la misma
  > respuesta es una tercera cosa que cada cliente tiene que aprender. **El
  > `total` es la mitad que hace legible la página**: sin él, una pantalla que
  > enseña veinte no puede distinguir «son veinte» de «son las veinte primeras de
  > ciento treinta y siete», y la única manera de averiguarlo es pedirlas todas.
  >
  > **El tope de `pageSize` es 50, el del registro y no el del catálogo.** Un
  > nivel de un catálogo es una lista cerrada y corta; la historia de una persona
  > crece sin final, así que un tope alto sería volver a ofrecer «tráemelas
  > todas» con otro nombre.
  >
  > **El orden tiene que ser total** —instante y luego identificador—. Dos
  > atenciones del mismo instante —la madre atendida dos veces una mañana, una
  > importación que aterrizó con el mismo `started_at`— no tienen orden propio, y
  > un `LIMIT/OFFSET` sobre ellas puede servir una en la página 1 y la misma en
  > la 2 mientras la otra no sale nunca. Es el mismo desempate que el registro.
  >
  > **El conteo se hace sobre el MISMO predicado que la página** —alcance de
  > ficha y alcance de sede incluidos—, o la pantalla ofrecería páginas de
  > atenciones que la consulta no devuelve.
  >
  > ⚠️ **Y lo que NO cambia: el listado sigue sin llevar contenido clínico**
  > —ni diagnóstico, ni nota, ni signos— (EN-123, EN-124). Es la condición de que
  > esta lectura **no se audite**: un listado con contenido clínico convertiría
  > cada apertura de la pantalla en la lectura de cuarenta historias sin dejar
  > rastro en la bitácora. Paginar cambia cuántos identificadores viajan y nada
  > más; un campo que rompa eso rompe las dos cosas a la vez.
- **EN-016** — El sistema DEBERÁ publicar, para una cita, si tiene atención
  registrada.
  > **Esto cierra la segunda mitad de AG-045**, la que la puso en la lista de
  > «solo servidor» de `agenda` el 15-08-2026: _«`AgendaEntryDto` no lleva ningún
  > campo que diga si la cita tiene un `Encounter` asociado, y no es un descuido
  > del DTO: el módulo `encounter` todavía no existe, así que no hay siquiera dato
  > que publicar»_. Con este campo, la pantalla puede **no ofrecer** «Anular…» ni
  > «No asistió», que es la mitad visible, y AG-045 sale de esa lista.
  >
  > Es un booleano y **no** el identificador de la atención: quien tiene
  > `agenda:read` no tiene por qué poder navegar a contenido clínico.
  >
  > **Precisado el 07-10-2026:** lo publica AG-150 como el **estado** de la
  > atención viva de la cita (`attention`, `null` si no tiene), que dice lo
  > mismo que el booleano y además si sigue en curso. Sigue sin viajar el
  > identificador.
- **EN-017** — CUANDO se abra una atención, el sistema DEBERÁ registrar en la
  bitácora quién la abrió, cuándo, desde qué IP y sobre qué ficha (REQ-110).
- **EN-018** — El sistema DEBERÁ conservar toda atención registrada y NO DEBERÁ
  permitir borrarla; una atención abierta por error DEBERÁ anularse dejando
  constancia del motivo y de quién lo hizo.
  > **La base ya lo sostiene a medias:** todas las claves foráneas que apuntan a
  > `encounter` son `ON DELETE RESTRICT`, así que una atención con nota,
  > diagnóstico o receta no se puede borrar. **Y el estado ya distingue la
  > anulada:** `EncounterStatus.ENTERED_IN_ERROR` (EN-126). Lo que **no** existe
  > es el motivo y el autor de la anulación, ni el disparador que impida el
  > `DELETE` de una atención vacía.
  >
  > **Anular NO es `DISCONTINUED`, y confundirlos borraría producción real.**
  > `DISCONTINUED` (EN-129) es una atención que **ocurrió** y no pudo terminarse:
  > cuenta como atención, tiene condición de egreso y va al reporte. Anular es
  > decir que la atención **no debió existir** —la que se abrió sobre la ficha
  > equivocada—, y es a `encounter` lo que `ENTERED_IN_ERROR` es a la nota
  > clínica (EN-026). Son dos columnas y dos preguntas distintas.
  >
  > **El motivo y el autor entraron el 30-09-2026 (EN-166), y el 07-10-2026 el
  > disparador:** `trg_encounter_no_delete` rechaza el `DELETE` de cualquier
  > atención —también de la vacía, que es la que las claves foráneas dejaban
  > pasar— y `trg_encounter_no_truncate` el atajo que un disparador por fila
  > no ve; los dos dicen que se anule.
  > Antes: «Falta esquema». Una columna de anulación con
  > motivo y autor, y un disparador de inmutabilidad como el de `clinical_note`.
  > Sin él, la atención abierta por error se borra y desaparece del recuento de
  > producción del mes sin dejar rastro.

## 2. La nota clínica: contenido, firma y enmienda (REQ-002, REQ-004, REQ-005, REQ-006, REQ-007)

- **EN-020** — El sistema DEBERÁ registrar la nota de consulta externa
  (**formulario 002**) con, como mínimo: **motivo de consulta**, **antecedentes
  personales, patológicos y familiares**, **enfermedad o problema actual**,
  **constantes vitales y antropometría**, **revisión de órganos y sistemas**,
  **examen físico regional**, **diagnóstico** y **plan de tratamiento**.
  > **Es la enumeración del art. 6 del A.M. 00115-2021, no una lista razonable.**
  > Se escribe entera porque «el contenido mínimo del reglamento» no especifica
  > nada y la lista sí. Dos de los ocho no viven en la nota: las constantes
  > vitales son `encounter_vitals` (EN-060) y el diagnóstico es
  > `encounter_diagnosis` (EN-040) — **son columnas tipadas porque el ministerio
  > reporta sobre ellas y el sistema las consulta**; los otros seis son prosa que
  > sólo se lee y se imprime, y viven en `clinical_note.content` validado contra
  > un JSON Schema por `(form_code, form_version)`.
  >
  > La frontera es la que el comentario del esquema ya fija: _«las columnas
  > tipadas llevan todo lo que el ministerio reporta o el sistema consulta; la
  > prosa que sólo se muestra e imprime vive aquí»_. Meter el motivo de consulta en
  > una columna no compraría nada; sacar el diagnóstico del JSON haría imposible
  > el reporte mensual.
  >
  > **Enmendado el 04-10-2026 (`fix/fallos-inventario`, AT-14 del inventario de
  > D-126).** CUANDO se firme el formulario 002, el sistema DEBERÁ exigir, además
  > de las seis secciones de prosa, **al menos un diagnóstico** registrado en la
  > atención, y SI falta, ENTONCES DEBERÁ rechazar la firma con
  > `NOTE_CONTENT_INCOMPLETE` nombrando `diagnoses` junto a las secciones que
  > falten. Hasta entonces sólo lo frenaba la pantalla, y un cliente de la API
  > —el asistente de IA de D-127.5— firmaba una nota sin diagnóstico: una
  > atención dada de alta que el RDACAA no puede reportar. **Garantía de la
  > base:** `trg_clinical_note_sign_needs_diagnosis`, diferido al final de la
  > transacción, rechaza que una nota 002 pase de `DRAFT` a `SIGNED` si la
  > atención queda con el alta y sin ninguna fila en `encounter_diagnosis`. Lo
  > que cubre es **la firma**: un alta escrita en otra sentencia sin firmar la
  > nota (un `UPDATE encounter` desde `psql`, una importación que inserta la
  > 002 ya firmada) no lo dispara, y hoy el único camino de código que da el
  > alta es esta firma. La firma bloquea la atención (`FOR UPDATE`) antes de
  > contar, así que quitar el último diagnóstico mientras se firma espera a la
  > firma y no se cuela entre el conteo y el alta.
  > Diferido porque interrumpir (EN-167) también firma la 002 y deja la atención
  > `DISCONTINUED` sin exigir diagnóstico, y sólo al confirmar se sabe cuál de
  > las dos fue. La enmienda, que nace firmada, no lo necesita: parte de una
  > 002 que ya pasó por aquí, en una atención que tras el alta no puede
  > quedarse sin diagnóstico. Es la otra mitad de
  > `encounter_diagnosis_last_after_discharge` (EN-188): aquélla impide quitar el
  > último tras el alta, ésta impide llegar al alta sin ninguno. La 005 no lo
  > exige: el art. 6 rige el contenido mínimo de la historia, y aquí lo cumple
  > la 002.
- **EN-021** — El sistema DEBERÁ identificar cada nota por su **código de
  formulario del MSP** guardado como dato, y NO DEBERÁ codificar la lista de
  formularios en el esquema.
  > `clinical_note.form_code` es `VarChar(8)` y `form_version` acompaña. Los
  > formularios que este módulo usa son **002** (consulta externa), **020**
  > (constantes vitales, cuyo contenido tipado es `encounter_vitals`), **005**
  > (evolución y prescripciones), **007** (interconsulta), **053** (referencia,
  > derivación, contrarreferencia y referencia inversa), **022** (administración
  > de medicamentos), **024** (consentimiento informado), **117** (certificado
  > médico) y **120** (intervenciones de enfermería).
  >
  > Tres de ellos —**020**, **120** y **022**— son los que el instructivo asigna
  > a enfermería, y por eso se escriben con `nursing:write` y no con
  > `record:write` (EN-142).
  >
  > **Corregido el 19-08-2026.** Se citaba el formulario **004**, que **no existe**
  > en el Anexo 1 —la lista salta del 003 al 005—; los signos vitales son el
  > **020**. Y la equivalencia «053 = antiguo 011» es falsa: el 011 era la _Hoja de
  > Pegado de Exámenes_, y el 053 nació de desagregar el **006**. Como `form_code`
  > se graba en `clinical_note`, esto habría quedado en los datos.
  >
  > **Y aquí hay un hecho que cambia el tamaño del problema: el A.M. 00115-2021
  > pasó de 16 formularios a 51.** Esta clínica no necesita los 51 —la mayoría
  > son de hospitalización, quirófano y programas que no presta—, pero la
  > diferencia es exactamente la razón por la que el código de formulario es un
  > dato y no un enum: cuando la clínica añada **odontología (033)** o **trabajo
  > social (038)**, es una fila de JSON Schema y no una migración.
  >
  > **Números verificados el 20-08-2026:** 020 constantes vitales —**el 004 no
  > existe**—, 022 administración de medicamentos, 024 consentimiento informado,
  > **033 odontología**, **038 trabajo social**, 053 referencia, 117 certificado
  > médico y 120 intervenciones de enfermería. Los 014 y 016 que este párrafo
  > citaba eran de la numeración **derogada** de 2008, la de los 16 formularios.
- **EN-022** — El sistema DEBERÁ presentar las notas de un paciente en **orden
  cronológico** por su instante de firma, y una nota enmendada DEBERÁ aparecer en
  el lugar de la **versión original**.
  > Art. 5 del A.M. 00115-2021. La segunda mitad importa: si la enmienda se
  > ordenara por su propia fecha, una corrección hecha hoy sobre una consulta de
  > marzo aparecería al final de la historia y quien la lea creería que hubo una
  > consulta hoy.
- **EN-023** — MIENTRAS una nota clínica esté firmada, el sistema NO DEBERÁ
  permitir editar su contenido ni borrarla (REQ-005).
  > **Garantía de la base, y es la más importante de este módulo:**
  > `trg_clinical_note_immutable` (`BEFORE UPDATE OR DELETE`) y
  > `trg_clinical_note_no_truncate` (`BEFORE TRUNCATE`). Un borrador sí es
  > mutable; sobre una nota firmada las **únicas** transiciones permitidas son
  > `SIGNED → SUPERSEDED` con el contenido, el hash, el firmante y el instante
  > intactos, y `SIGNED → ENTERED_IN_ERROR` con el contenido intacto. Cualquier
  > otra cosa levanta `insufficient_privilege`.
  >
  > **Vive en la base y no en el servicio a propósito**: es lo único que también
  > detiene un `UPDATE` por `psql`, una importación o un caso de uso interno que
  > alguien escriba dentro de dos años sin leer esta spec. Un servicio que
  > «no edita notas firmadas» es una costumbre.
- **EN-024** — Una cadena de notas DEBERÁ tener **exactamente una versión
  vigente**, y sus versiones DEBERÁN estar numeradas sin repetición.
  > **Garantía de la base:** `clinical_note_one_current_per_chain`, índice único
  > parcial sobre `chain_id WHERE status IN ('DRAFT','SIGNED')`, y
  > `clinical_note_chain_version_unique` sobre `(chain_id, version)`. Si esto
  > falla, dos médicos abren «la nota actual» del mismo acto clínico y leen cosas
  > distintas.
  >
  > El predicado va sobre `status` y no sobre una columna «me sustituyó alguien»
  > porque la autorrelación de Prisma sólo crea `supersedes_id` en la fila
  > **nueva**, y «nadie me sustituye» no es una columna que un índice pueda mirar.
- **EN-025** — CUANDO se enmiende una nota firmada, el sistema DEBERÁ crear una
  **versión nueva** que apunte a la anterior, DEBERÁ exigir un **motivo escrito**,
  y la versión anterior DEBERÁ seguir siendo legible e imprimible (REQ-005).
  > **Garantía de la base:** `clinical_note_amendment_reason` —`supersedes_id IS
NULL OR amendment_reason IS NOT NULL`— y `supersedes_id` es `@unique`, así que
  > una versión no puede ser enmendada dos veces en paralelo.
  >
  > **Enmendado por EN-216 (D-128.1, 05-10-2026): el motivo se elige en la
  > pantalla de una lista con «Otro»**, y no se redacta cada vez; la API sigue
  > recibiendo `amendmentReason` como texto obligatorio y lo exige **en el
  > servicio** y no sólo en el DTO, porque un `DEBERÁ` que sólo hace cumplir la
  > capa de transporte deja de cumplirse el día que otro caso de uso llame por
  > dentro. Antes decía «texto libre, no desplegable»; D-128.1 lo sustituye a
  > la espera de que lo confirme el asesor legal.
  >
  > Y la enmienda es **un acto clínico**, no un efecto de cómo se almacenan las
  > filas: por eso es una nota nueva y no una tabla versionada por el sistema ni
  > un SCD-2. Tiene que poder leerse, imprimirse y citarse en un proceso judicial.
- **EN-026** — El sistema DEBERÁ permitir **retractar** una nota firmada sin
  reemplazo, marcándola como registrada por error, y una nota retractada NO DEBERÁ
  desaparecer de la historia.
  > `ENTERED_IN_ERROR`, distinto de `SUPERSEDED`. Son dos cosas: «esto lo escribí
  > mal y aquí está lo correcto» y «esto no debió escribirse nunca» —la nota que se
  > guardó en la historia del paciente equivocado—. Colapsarlas obligaría a
  > inventar una enmienda vacía para retractar, y una enmienda vacía dice al
  > lector que el acto ocurrió.
- **EN-027** — CUANDO se firme una nota, el sistema DEBERÁ registrar **quién**
  firma y **cuándo**, y DEBERÁ calcular y almacenar el resumen criptográfico del
  contenido canonicalizado junto con los metadatos de firma.
  > **Garantía de la base:** `clinical_note_signature_coherence` ata las tres
  > cosas: `status = 'DRAFT'` si y sólo si no hay instante de firma, y no hay
  > instante de firma si y sólo si no hay firmante ni hash. No existe la nota
  > «firmada a medias».
  >
  > **El hash existe para no depender del disparador.** El comentario del esquema
  > lo dice: prueba que el contenido no cambió desde la firma **sin confiar en que
  > el disparador de inmutabilidad nunca se haya desactivado**. Es lo que se
  > recalcula en SC-012.
  >
  > **Con el asistente en marcha** no se firma: mientras escucha o redacta el
  > borrador, la firma se rechaza diciendo por qué, y al firmar la 002 o
  > interrumpir se detiene lo que tenía en marcha. Lo especifica el módulo
  > `assistant` (AS-140 a AS-144), que este módulo consulta por el puerto
  > `ASSISTANT_AT_SIGNING` de `shared/clinical`.
- **EN-028** — El sistema DEBERÁ hacer constar la identificación del profesional
  que interviene en cada nota, con **firma electrónica certificada**.
  > **Art. 4 del A.M. 00115-2021**: _«todo profesional de salud que intervenga en
  > la atención debe hacer constar su identificación… con firma autógrafa o
  > electrónica, si se trata de un sistema informático»_. Y el **A.M. 0009-2017,
  > art. 3** define la historia clínica electrónica como un registro _«certificado
  > con la **firma electrónica** del profesional de la salud»_. (Pendiente de
  > verificar: no se ha leído el texto completo de esa norma; ver el aviso del
  > preámbulo.)
  >
  > **Resuelto el 20-08-2026 — D-A-005, y cierra D-046.** El usuario confirmó que
  > **los médicos de esta clínica sí tienen certificado**, así que la exigencia se
  > escribe en su forma estricta y no en la transitoria: se firma con firma
  > electrónica certificada. Lo que **no** se cablea es la exigencia, que es un
  > parámetro por sede encendido por defecto — **EN-155** y **EN-156** lo
  > desarrollan, y ahí está el porqué de que sea parámetro pese a que aquí sí
  > tienen certificado.
  >
  > De las tres opciones que este requisito enumeraba, la respuesta del usuario
  > deja **A** como el comportamiento por defecto y **B** como lo que ocurre con
  > el parámetro apagado, siempre con la constancia visible de EN-156. La opción C
  > —dos regímenes según el documento salga o no de la clínica— **se descarta**:
  > con certificado disponible no compra nada y obliga a explicar al médico por
  > qué a veces su firma vale y a veces no.
  >
  > **Lo que se construye igual:** `signed_by_id`, `signed_at` y `content_hash` ya
  > existen y no cambian. Lo que se añade es la firma electrónica y el rechazo
  > antes de firmar (EN-155).
- **EN-029** — SI el profesional no tiene número de registro ACESS, no tiene su
  fecha de caducidad, o esa fecha es anterior al día clínico de la firma en
  Ecuador, ENTONCES el sistema NO DEBERÁ permitirle firmar una nota clínica
  (REQ-041, ST-002) y DEBERÁ rechazarlo con `PRACTITIONER_NOT_LICENSED`.
  > Ya es ST-002, ST-004 y ST-005 en `staff`, y se repite aquí porque **firmar es
  > una operación de este módulo** y la comprobación tiene que ocurrir en el
  > instante de firmar, no en el de dar de alta al profesional. Un registro que
  > caduca el martes deja de habilitar el miércoles sin que nadie toque una fila.
  > Sin número o sin caducidad tampoco se firma (ST-002): ninguna firma pasa por
  > `staff`, y un registro sin fecha nunca puede mostrarse vigente
  > (fix/acess-sin-caducidad, 05-12-2026). La misma regla rige la enmienda, la
  > salida por interrupción (EN-167), la interconsulta y las correcciones tras el
  > alta (EN-212, EN-228).
- **EN-030** — El sistema NO DEBERÁ permitir borrar ninguna nota clínica, ni
  siquiera un borrador de otro autor, ni vaciar la tabla.
  > **Garantía de la base:** el disparador de `DELETE` rechaza con
  > `insufficient_privilege` y sugiere retractar o enmendar, y el de `TRUNCATE`
  > cubre el atajo que un `DELETE` por fila no cubre. El segundo no es paranoia:
  > `TRUNCATE` no dispara los `BEFORE DELETE` por fila, así que sin él la
  > inmutabilidad tenía un agujero del tamaño de una sentencia.
- **EN-031** — CUANDO se corrija un dato de la ficha del paciente, el sistema NO
  DEBERÁ modificar ninguna nota clínica ya firmada.
  > La ficha es corregible desde P2 de `patients` (PA-031, con histórico). La nota
  > firmada **cita** al paciente por su identificador, no copia su nombre, así que
  > corregir un apellido no la toca. Lo que este requisito prohíbe es el atajo
  > contrario: propagar la corrección al contenido de las notas para que «salgan
  > bien impresas». Eso reescribe el pasado y es exactamente lo que REQ-005
  > impide.
- **EN-032** — El sistema DEBERÁ conservar la historia clínica **quince años desde
  la última atención del paciente** y NO DEBERÁ permitir configurar un plazo por
  debajo de ese mínimo (REQ-006).
  > **Corregido el 20-08-2026 — D-A-011, y cierra D-044.** Este requisito decía
  > «el plazo legal vigente» y su nota decía que **no fijábamos plazo**. Eso era un
  > error, y no uno menor: **no fijarlo incumple la LOPDP**, cuyo **art. 10.i**
  > obliga al responsable a _«establecer plazos para su supresión o revisión
  > periódica»_ y cuyo **art. 51** obliga a **declararlos**. Es decir: el vacío del
  > reglamento sectorial no nos exime, nos traslada la obligación de fijarlo
  > nosotros. El plazo es **quince años (5 de archivo activo + 10 de pasivo)**,
  > **sin purgado automático**, como parámetro de instalación — EN-157 y EN-158.
  >
  > **Por qué quince y no otra cifra:** es el plazo que el MSP tuvo escrito hasta
  > 2021, y cubre la ventana penal — el **COIP art. 417.3.a** fija que la acción
  > pública **nunca prescribe en menos de cinco años** y reinicia otros cinco desde
  > la instrucción. Los «diez años» que este documento citaba como referencia del
  > sector no estaban verificados en fuente y se quedan cortos frente a esa
  > ventana.
  >
  > **Lo que sigue siendo cierto de la nota anterior:** la **Disposición
  > Transitoria Primera del A.M. 00115-2021** delegó «el archivo, depuración,
  > conservación y eliminación» de la HCU a una norma posterior que **no se ha
  > localizado**. Fijar quince años no la sustituye: es el mínimo que la clínica
  > declara mientras esa norma no aparezca, y el día que aparezca gana ella si es
  > mayor.
  >
  > **⚠️ LOS CINCO AÑOS DEL «ARCHIVO PASIVO» NO SON UN PLAZO DE BORRADO, Y
  > CONFUNDIRLOS DESTRUIRÍA HISTORIAS QUE HAY QUE CONSERVAR.** El archivo pasivo
  > es **dónde se archiva** la historia de quien no se atiende hace más de cinco
  > años —un criterio de organización del archivo físico, heredado del manual de
  > estadística—. Leerlo como «a los cinco años se puede borrar» convierte una
  > regla de estantería en una destrucción de prueba médico-legal. Se escribe aquí,
  > junto al requisito, porque es el error que cualquiera cometería al buscar «cinco
  > años» y «historia clínica» en la misma frase. **Los quince años de D-A-011 son
  > justamente 5 + 10: el pasivo es la segunda mitad del plazo, no su final.**
  >
  > **Y el sistema sigue sin borrar nada** (D-004, y AG-102 en la agenda:
  > «retención» significa «deja de verse en los listados operativos», no «deja de
  > existir»). Fijar el plazo y purgar son dos cosas distintas: EN-158 fija la
  > primera y prohíbe la segunda.
- **EN-033** — El sistema DEBERÁ permitir entregar al paciente **su historia
  clínica completa**, y DEBERÁ registrar cada entrega con quién la pidió, quién la
  autorizó y cuándo (REQ-007).
  > La Ley Orgánica de Salud declara la historia **propiedad del paciente** bajo
  > custodia del establecimiento. La entrega es un derecho, no una cortesía, y el
  > registro de la entrega es lo que protege a la clínica de «yo nunca la pedí» y
  > al paciente de «se la dimos a su cuñado».
  >
  > **Enmendado por D-198 §1 (aceptada por el autor el 09-10-2026): el registro
  > de la entrega es la solicitud de copia de la historia clínica de `privacy`**
  > (PD-052 a PD-057), sin una segunda tabla: quién la pidió es quien la
  > presenta —el titular o un tercero del A.M. 5216 art. 28, con su nombre y su
  > documento—, quién la autorizó y cuándo es su respuesta, y la copia
  > certificada en PDF (DOC-118) sólo sale de una solicitud atendida, con su
  > fila `EXPORT` en la bitácora (DOC-119). La bitácora sola no bastaba: registra
  > lecturas del **personal**, no una entrega al titular.
- **EN-034** — El sistema DEBERÁ registrar la fecha y hora reales de la atención
  y NO DEBERÁ tomarlas del instante en que se teclea el registro.
  > El art. 5 pide que la historia se llene «de forma simultánea a la atención,
  > **cuando sea posible**», y esa coletilla es un permiso: la consulta a domicilio
  > y la caída de la red existen. `started_at` es un dato de entrada y no un
  > `DEFAULT now()` precisamente por eso. Lo que el requisito impide es lo
  > contrario: que registrar a las 20:00 una consulta de las 10:00 la escriba a las
  > 20:00 y desplace la edad del neonato de EN-008.

## 3. Diagnósticos y procedimientos — bloque K (REQ-026, REQ-029)

- **EN-040** — El sistema DEBERÁ registrar cada diagnóstico contra la **versión
  del concepto CIE-10** vigente, y NO DEBERÁ aceptar un código escrito a mano que
  no exista en el catálogo.
  > Es una clave foránea a `catalog_concept`, no un `VarChar`. Un código tecleado
  > libremente produce `E119`, `E11.9` y `E 11.9` como tres enfermedades
  > distintas, y el reporte del mes las cuenta por separado.
  >
  > **El agujero que la clave foránea deja abierto (21-08-2026).**
  > `catalog_concept` guarda **todos** los catálogos, así que la clave demuestra
  > que la fila existe y **nada sobre qué clase de cosa es**: una parroquia del
  > DPA se archiva como enfermedad y `trg_diagnosis_snapshot` la acepta, porque
  > el código congelado coincide con el concepto perfectamente. El adaptador
  > comprueba el **sistema del concepto** y responde `CONCEPT_WRONG_CATALOGUE`,
  > que es el mismo código con el que se rechaza un procedimiento que no es del
  > tarifario (EN-050): lo que hay que hacer es idéntico —elegir de la lista
  > correcta— y dos códigos obligarían a cada cliente a modelar la diferencia.
  >
  > **Falta esquema — la coherencia con el sexo y la edad.** Un diagnóstico
  > obstétrico en un paciente masculino, o uno neonatal en un adulto, **debería
  > rechazarse**, y hoy no se puede: el catálogo no dice a quién aplica cada
  > código. Para la CIE-10, `catalog_concept.attributes` guarda
  > `{ level, chapter }` y nada más — lo escribe `seed-cie10.mts` —, así que no
  > hay ni rango de edad ni sexo aplicable contra el que comparar la edad
  > congelada de EN-008 y el sexo de la ficha.
  >
  > **Y no se aproxima por el capítulo**, que es la tentación obvia: el capítulo
  > XV (embarazo, parto y puerperio) trae códigos que se codifican legítimamente
  > en la ficha de un recién nacido, y el capítulo XVI (afecciones perinatales)
  > se codifica en pacientes que ya no son neonatos. Una regla deducida del
  > capítulo rechazaría diagnósticos reales, que es peor que no tener regla: la
  > primera vez que le pase a alguien, la comprobación se desactiva entera. Lo
  > que hace falta es lo que la OMS publica y este catálogo de desarrollo no
  > trae —`sex applicable` y el rango etario por código—, y va con el
  > **bloqueante externo #1**, la edición oficial procesable.
  >
  > Mientras tanto, `test/integration/encounter-diagnoses.spec.ts` afirma que el
  > dato **no está**, y falla el día que llegue.
- **EN-041** — El sistema DEBERÁ guardar en cada diagnóstico el **código y la
  descripción tal como estaban** al registrarlo, y esa copia DEBERÁ coincidir
  siempre con el concepto al que apunta.
  > **Garantía de la base:** `trg_diagnosis_snapshot`. La copia es deliberadamente
  > redundante —en quince años el catálogo puede haberse migrado, podado o
  > recargado y el registro tiene que seguir diciendo qué se diagnosticó, igual
  > que una factura guarda el precio y no sólo el id del producto— y el disparador
  > existe porque **esa misma redundancia es por donde entraría la mentira** si
  > alguien escribiera un código que no es el del concepto.
- **EN-042** — SI se registra un diagnóstico con un concepto CIE-10 que no estaba
  vigente en la **fecha clínica de la atención**, ENTONCES el sistema DEBERÁ
  rechazarlo (REQ-029).
  > **Garantía de la base:** `trg_diagnosis_concept_in_force`, que comprueba
  > `valid_period @> (started_at AT TIME ZONE 'America/Guayaquil')::date`. Esto es
  > REQ-029 hecho automático: en lugar de una consulta que alguien tiene que
  > acordarse de escribir cada vez que se reprocesa un reporte, la resolución
  > histórica es una propiedad de la fila.
  >
  > El mensaje del disparador **no interpola el identificador del concepto**, y el
  > comentario de la migración dice por qué: los mensajes de disparador salen por
  > el mapeo de errores, y un valor bajo control del cliente ahí le permitía elegir
  > qué error reportaba la API.
- **EN-043** — Una atención DEBERÁ tener **como máximo un diagnóstico principal**.
  > **Garantía de la base:** `encounter_diagnosis_one_primary`, índice único
  > parcial sobre `encounter_id WHERE rank = 1`. Dos principales hacen que el
  > reporte cuente la misma consulta dos veces en dos causas de morbilidad.
- **EN-044** — El sistema DEBERÁ registrar la **condición del diagnóstico** con
  los cuatro valores del instructivo: **1 presuntivo**, **2 definitivo inicial**,
  **3 definitivo inicial confirmado por laboratorio**, **4 definitivo control**.
  > **Falta esquema.** `DiagnosisCertainty` tiene **dos** valores
  > (`PRESUMPTIVE`, `DEFINITIVE`) y el instructivo (p. 63, catálogo «Condición de
  > diagnóstico») tiene **cuatro**. Las definiciones están en el propio
  > instructivo (pp. 12 y 13):
  >
  > | Código | Valor                                         | Qué significa exactamente                                                                                                                      |
  > | ------ | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
  > | 1      | Presuntivo                                    | Reconocimiento por signos y síntomas **que requiere confirmación** por proceso auxiliar                                                        |
  > | 2      | Definitivo inicial                            | Reconocimiento por signos y síntomas, sin apoyo de laboratorio                                                                                 |
  > | 3      | Definitivo inicial confirmado por laboratorio | Con resultado de laboratorio, imagen u otro                                                                                                    |
  > | 4      | Definitivo control                            | **La consulta posterior a la primera** de definitivo inicial o confirmado, de la misma patología. Interesa en crónicos: diabetes, hipertensión |
  >
  > Colapsar los cuatro en dos no es una simplificación inocente: el valor 4
  > distingue el control del crónico de un diagnóstico nuevo, que es la mitad de la
  > carga de una consulta externa, y el 3 es el que la vigilancia epidemiológica
  > mira. Reducirlos hace que **dos casillas del reporte salgan siempre iguales**.
  > La corrección es ampliar el enum; mientras la base esté en fase `development`
  > eso es editar el SQL y `pnpm db:reset`, no una migración de compatibilidad.
  >
  > **Y sólo aplica a morbilidad:** el instructivo dice _«únicamente en morbilidad
  > se registra condición de diagnóstico»_. En prevención la casilla va vacía.
- **EN-045** — El sistema DEBERÁ registrar, **por diagnóstico**, si es de primera
  vez o subsecuente, y NO DEBERÁ derivarlo de `VisitSequence` de la atención.
  > Son dos preguntas distintas y el esquema ya las separa
  > (`DiagnosisOccurrence`). El comentario de la migración da el caso: un paciente
  > que viene por hipertensión —subsecuente— y al que hoy se le diagnostica
  > diabetes —de primera vez—. Derivar una de la otra hace que la incidencia de
  > diabetes del mes salga en cero.
- **EN-046** — El sistema DEBERÁ clasificar cada diagnóstico como **prevención**
  o **morbilidad**, y esa clasificación DEBERÁ ser por diagnóstico y no por
  atención.
  > **Falta esquema.** `encounter.care_modality` es un enum
  > (`MORBIDITY`, `PREVENTION`) **en la atención**, y el bloque K del RDACAA lo pide
  > **en cada uno de los tres tipos de atención**: columna 84 (prevención, primera o
  > subsecuente) y columna 85 (morbilidad, primera o subsecuente), por fila de
  > diagnóstico. Una consulta en la que se controla el embarazo (Z34) y además se
  > trata una faringitis (J02) es prevención **y** morbilidad a la vez, y con la
  > marca en la atención hay que elegir una y mentir en la otra.
  >
  > **La regla que la decide es del código, no del que teclea:** prevención son los
  > códigos **Z00 a Z99**, morbilidad todos los demás (instructivo, p. 62). Así que
  > no es una columna que alguien rellene: es **derivable del código CIE-10** y
  > debe derivarse, para que no pueda contradecirlo. Lo que sí hay que guardar es la
  > combinación con EN-045, que es lo que ocupa las columnas 84 y 85.
  >
  > `encounter.care_modality` **no se borra**: sigue sirviendo para decir a qué vino
  > el paciente. Lo que deja de hacer es gobernar el reporte.
- **EN-047** — El sistema DEBERÁ admitir **más de tres diagnósticos** en una
  atención, y la exportación DEBERÁ llevar los **tres primeros por orden de
  prioridad**.
  > El formulario tiene tres casillas (columnas 83 a 94) y la historia clínica no
  > tiene por qué tenerlas. Limitar la historia a tres porque el formulario tiene
  > tres es dejar de registrar lo que el paciente tiene para que quepa en una hoja
  > A3; el recorte es **de la capa de exportación**, igual que la reducción del sexo
  > a hombre/mujer de PA-005. El orden lo da `rank`, con el principal en 1
  > (EN-043).
- **EN-048** — El sistema DEBERÁ admitir los códigos CIE **adaptados para
  Ecuador** de planificación familiar, de **cinco caracteres**.
  > El instructivo (p. 62) los enumera y son estos dieciséis: `Z3001`, `Z3041`,
  > `Z3002`, `Z3042`, `Z3003`, `Z3043`, `Z3004`, `Z3010`, `Z3011`, `Z3012`,
  > `Z3013`, `Z3051`, `Z3053`, `Z3081`, `Z3082` — consejo y prescripción inicial y
  > supervisión de uso de anticonceptivos orales combinados, sólo progestágeno e
  > inyectables; anticonceptivo oral de emergencia; inserción de anillo vaginal,
  > parche transdérmico, implante subdérmico y DIU; retiro de DIU e implante; y
  > condón masculino y femenino.
  >
  > `encounter_diagnosis.cie10_code` es `VarChar(10)`, así que **la columna
  > aguanta**. Lo que falta es que estén **en el catálogo**: la CIE-10 estándar no
  > los trae, y sin fila no hay concepto al que apuntar (EN-040). Es carga de
  > catálogo, no esquema, y va con el bloqueante externo #1: la edición oficial
  > tiene que incluirlos o hay que sembrarlos como release propia.
- **EN-049** — El sistema DEBERÁ marcar los diagnósticos de **notificación
  epidemiológica obligatoria** y exponer esa marca al registrarlos.
  > `encounter_diagnosis.notifiable` existe. Lo que no existe es de dónde sale:
  > hoy es un booleano que alguien tendría que marcar a mano.
  >
  > **Falta esquema.** La
  > lista de códigos notificables del MSP tiene que ser una propiedad del
  > **concepto** —una columna o un catálogo asociado—, para que la marca la ponga
  > el sistema y no la memoria del médico. Un dengue que nadie marca no se
  > notifica.
- **EN-050** — El sistema DEBERÁ registrar los **procedimientos** realizados con
  su código del **tarifario de prestaciones del Sistema Nacional de Salud** y la
  **cantidad** de veces que se realizó cada uno.
  > Columnas 95 a 97 (procedimientos) y 98 a 100 (actividades) del formulario: el
  > instructivo aclara que _«por cada procedimiento se genera una o más actividades
  > las cuales debe registrar la cantidad realizada»_, con el ejemplo de dos
  > exodoncias en la misma atención. `encounter_procedure.quantity` es esa cantidad.
  > El tarifario es el **bloqueante externo #5**: Registro Oficial 751, A.M. 0286,
  > edición 2018 según el instructivo, sin edición posterior confirmada.
  >
  > **Falta esquema — la instantánea del procedimiento no la garantiza nadie
  > (21-08-2026).** `encounter_procedure.procedure_code` y `procedure_display`
  > son la misma redundancia deliberada que la del diagnóstico y **no tienen
  > disparador**: no existe `trg_procedure_snapshot` que corresponda a
  > `trg_diagnosis_snapshot`, así que nada en la base impide que la copia y el
  > concepto acaben diciendo cosas distintas. Hoy la copia la hace el adaptador
  > del concepto que acaba de leer en la misma transacción, que cubre a esta
  > aplicación y no a un import ni a un `psql`. Es exactamente el argumento que
  > EN-041 dejó escrito: _esa misma redundancia es por donde entraría la
  > mentira_.
  >
  > **Falta esquema — la cantidad no tiene `CHECK`.** `quantity` es un
  > `smallint` con `DEFAULT 1` y sin cota inferior, así que la base admite `0` y
  > números negativos. Hoy lo refuta el DTO, que es la regla más débil de las
  > dos: «se realizó cero veces» no es una actividad, es la ausencia de una.
- **EN-051** — El sistema DEBERÁ congelar, en el momento de realizar cada
  procedimiento, el **precio resuelto para el pagador de la atención según la
  lista de precios vigente en la fecha del servicio**.
  > Por lo mismo que la instantánea del diagnóstico: los precios se reeditan y
  > una atención de hace dos años tiene que seguir valiendo lo que valía. Es lo
  > que `billing` factura, en `Decimal(12,2)` y nunca en `Float`.
  >
  > **Deuda declarada: `encounter_procedure.tariff_amount` (21-08-2026).** La
  > columna **existe** —es de `20260806022931_clinical_core`, anterior a la
  > migración de facturación— y este módulo **no la lee ni la escribe**. Congela
  > un importe dentro de una tabla clínica, que es justo la separación que este
  > requisito defiende: _«lo que se hizo» y «lo que se cobra» son dos registros
  > y no pueden ser el mismo_. El hecho clínico no cambia porque el paciente no
  > pague, y borrar un cargo no puede borrar el acto.
  >
  > **Y ya no hace falta**, que es lo que la convierte en deuda y no en
  > alternativa: `20260820052524_clinical_flow_states` trajo `charge_item`, con
  > `encounter_procedure_id`, `service_date`, `unit_amount` congelado,
  > `resolved_price_id` para que la resolución sea auditable años después, y el
  > impuesto tal como se aplicaba ese día. Ése es el sitio.
  >
  > La columna se deja donde está —la base está en fase `development`, así que
  > quitarla es editar el SQL y `pnpm db:reset`, pero es una decisión del módulo
  > `billing`, que es el dueño del concepto— y **no se propaga**: no aparece en
  > el puerto, ni en el adaptador, ni en el DTO, ni en la respuesta.
  > `test/integration/encounter-diagnoses.spec.ts` afirma que la fila que este
  > módulo escribe la deja en `NULL`.
  >
  > **Corrección (19-08-2026).** Este requisito decía «el importe del tarifario».
  > Es un error de concepto: el **Tarifario de Prestaciones del Sistema Nacional de
  > Salud no fija lo que la clínica cobra a un paciente particular** — es el marco
  > de valoración dentro de la Red Pública y sus convenios. El precio sale de la
  > **lista de precios por pagador**, con vigencia `[desde, hasta)`; el tarifario
  > aporta la **nomenclatura y el código** (EN-050), y sigue siendo el importe
  > aplicable **solo** cuando el pagador es la Red Pública.
  > → `clinica-docs/FLUJO-DE-LA-ATENCION.md` §8 y **D-049**.
  >
  > **Falta esquema.** Las cuatro piezas —catálogo de prestaciones sin precio,
  > lista de precios por pagador con vigencia, cargo con precio congelado, y
  > factura inmutable— no existen todavía. **D-049** las bloquea: sin la lista de
  > pagadores de la clínica no se puede modelar la tabla.
  > **Cerrado el 11-10-2026 (D-218 §3).** `encounter_procedure.tariff_amount` (y su copia en `encounter_procedure_retraction`) se retiró: nunca se leyó. El precio lo congela el cargo (BI-060).
- **EN-052** — El sistema DEBERÁ registrar los índices **CEO-D** y **CPO-D** de
  las atenciones odontológicas: dientes cariados, extraídos y obturados en
  pacientes de más de 6 meses y menos de 11 años; y cariados, perdidos y obturados
  a partir de 12 años.
  > Columnas 101 (cariados), 102 (extraídos), 103 (obturados) y 104 (perdidos)
  > del formulario: el CEO-D usa 101, 102 y 103 y el CPO-D 101, 103 y 104
  > (instructivo, p. 46). El instructivo lo restringe a _«profesionales con
  > especialidad odontólogo y odontólogo rural»_.
  >
  > **Esquema (07-10-2026).** `encounter_dental_index`, una fila por atención
  > con las cuatro cuentas, quién y cuándo, versionada al corregirse como la
  > toma de signos (EN-210). `trg_encounter_dental_index_applies` rechaza con
  > `DENTAL_INDEX_NOT_APPLICABLE` la fila de una edad congelada fuera de los
  > dos tramos, y `extraídos` en el CPO-D o `perdidos` en el CEO-D; los
  > `CHECK` acotan cada cuenta, y la suma de las tres del índice, a los
  > dientes que hay (20 temporales, 32 permanentes): cada diente está en una
  > sola categoría. La especialidad la decide el servicio con la misma regla que
  > la plantilla de la nota (EN-203): la base no sabe de especialidades.
  >
  > **D-160 — construido así mientras decide:** se aplica el instructivo al
  > pie de la letra, así que a los 11 años, a los 6 meses o menos y sin edad
  > conocida no se ofrece ninguno de los dos; y cuenta como odontología la
  > especialidad `odontologia` del catálogo. **El índice no se corrige tras
  > el alta** mientras D-160.4 no se decide: se registra y corrige sólo con la
  > atención admitiendo contenido (EN-130). **La especialidad es la de la
  > regla de EN-203** —la del tipo de la cita y, sin ella, la principal del
  > profesional— mientras D-160.5 (que recomienda la del profesional) no se
  > decide. Los rangos de edad son del propio instructivo (p. 66) y se
  > evalúan con la **edad congelada** de EN-008, no con la de hoy: un niño de 10
  > años atendido en marzo sigue teniendo 10 en la fila de marzo para siempre — el
  > mismo razonamiento que PA-005 dejó escrito para «intersexual en menores de un
  > año».

## 4. Signos vitales y antropometría — bloque D (REQ-003, REQ-023)

- **EN-060** — El sistema DEBERÁ registrar por atención **peso**, **talla**,
  **perímetro cefálico**, **perímetro abdominal** y las constantes vitales
  —tensión sistólica y diastólica, frecuencia cardiaca, frecuencia respiratoria,
  temperatura y saturación de oxígeno—, con el instante de la toma.
  > Es el contenido del **formulario 020** (REQ-003) y del bloque D del RDACAA
  > (REQ-023), y las «constantes vitales y antropometría» que el **art. 6** pone en
  > el contenido mínimo de la HCU. Todo existe en `encounter_vitals`.
- **EN-061** — El sistema DEBERÁ calcular el **índice de masa corporal** a partir
  del peso y la talla, y NO DEBERÁ aceptarlo como dato de entrada.
  > **Garantía de la base:** `trg_encounter_vitals_bmi`, `BEFORE INSERT OR UPDATE
OF weight_kg, height_cm`. Es un disparador y no una columna generada de
  > PostgreSQL 18 por dos razones que el esquema deja escritas: Prisma no modela
  > las generadas e intentaría hacer `INSERT` en ella, y una columna `VIRTUAL` no se
  > puede indexar — y el IMC se filtra en el tamizaje nutricional.
- **EN-062** — SI una medida cae fuera del rango fisiológico admisible, ENTONCES
  el sistema DEBERÁ rechazarla.
  > **Garantía de la base:** un `CHECK` por medida, `encounter_vitals_ranges_*`.
  > Peso 0,3–400 kg · talla 20–260 cm · perímetro cefálico 20–80 cm · perímetro
  > abdominal 20–250 cm · sistólica 40–300 mmHg · diastólica 20–200 mmHg ·
  > **sistólica mayor que diastólica** · frecuencia cardiaca 20–300 lpm ·
  > frecuencia respiratoria 4–100 rpm · temperatura 25–45 °C · saturación
  > 30–100 %. Los rangos son **deliberadamente amplios**, y el comentario de la
  > migración explica el criterio: el objetivo es cazar el dedo que tecleó 750 en
  > vez de 75, **no discutir de fisiología con la clínica**. Un `CHECK` demasiado
  > estricto acaba desactivado, y entonces no protege nada.
  >
  > **D-058 (30-09-2026):** temperatura, frecuencias cardiaca y respiratoria y los
  > dos perímetros no tenían límite en ninguna parte; el autor eligió rangos
  > amplios con el mismo criterio que los existentes. Las cinco restricciones
  > nuevas se crean `NOT VALID` —se comprueban en toda escritura desde la
  > migración, sin impedir desplegar donde ya se guardó un valor absurdo— y se
  > promueven con `VALIDATE CONSTRAINT` cuando no quede ninguno.
  >
  > **Una restricción por medida, y no una sola**, porque PostgreSQL sólo nombra
  > la restricción que falló —el valor viaja en la fila, que nunca se lee—: así el
  > 422 `VITALS_OUT_OF_RANGE` señala la casilla (`weightKg`, `temperatureC`…) con
  > un mensaje que dice el rango. El par sistólica/diastólica señala `systolicBp`.
- **EN-063** — MIENTRAS el paciente sea **menor de 5 años**, el sistema DEBERÁ
  exigir peso, talla y perímetro cefálico; MIENTRAS tenga registrado el grupo
  prioritario **embarazada**, DEBERÁ exigir peso y talla (D-129); para el resto
  DEBERÁN ser opcionales.
  > Es literal de la nota del instructivo al bloque D (p. 44): _«los datos
  > antropométricos con \* es obligatorio para usuarios menores de 5 años o que
  > corresponda al grupo prioritario "Embarazadas"; para el resto de usuarios el
  > registro es opcional»_. La edad es la **congelada** de EN-008 y el grupo se lee
  > de `encounter_priority_group` (EN-099), no de la ficha: lo que cuenta es lo que
  > era verdad ese día.
  >
  > **Enmendado el 04-10-2026 (`fix/fallos-inventario`, AT-18 del inventario de
  > D-126).** Hasta entonces sólo se aplicaba la mitad de la edad. Dos
  > precisiones:
  >
  > - **De dónde sale el embarazo.** `encounter_priority_group` no se puede
  >   poblar mientras falte su catálogo (EN-099), así que se lee el registro
  >   `PREGNANT` de la ficha (PA-034) **vigente en la fecha clínica de la
  >   atención** (`America/Guayaquil`), con el alcance de PA-055. Su periodo
  >   fechado es lo que era verdad ese día, que es lo que la frase de arriba
  >   protege. Cuando EN-099 tenga catálogo, la fuente pasa a ser la atención.
  > - **Qué se exige a la embarazada: peso y talla.** El instructivo pone
  >   asterisco también al perímetro cefálico, que la misma página describe como
  >   «la medida… de la cabeza del niño». **D-129** (resuelta por el autor el
  >   05-10-2026) no lo exige en la gestante.
  >
  > **Enmendado por EN-217 (D-132 B, 05-10-2026): «exigir» es al FIRMAR la
  > 002, no al guardar la toma.** La toma se guarda sin la antropometría
  > obligatoria y la respuesta dice qué falta; `VITALS_REQUIRED` se retiró y
  > la firma responde `ANTHROPOMETRY_PENDING`, que nombra los campos y no
  > cuál de las dos condiciones se cumplió.
  >
  > **Enmendado el 07-10-2026 (`feat/f03-cierre-interfaz`): la pantalla lo dice
  > ANTES de guardar.** La apertura de la atención (`GET /encounters/:id`)
  > sirve `anthropometryRequired`, las medidas que la atención exige con
  > independencia de lo medido, y enfermería ve la casilla marcada mientras
  > teclea; sin ella sólo podía saberlo después de la primera toma, porque
  > `GET …/vitals` responde `null` sin toma. **Una sola regla**: la base la
  > escribe en `encounter_anthropometry_required`, y
  > `encounter_anthropometry_pending` pasa a ser «lo exigido que falta en la
  > toma» encima de ella. Viaja sólo en la apertura, que es la lectura con
  > bitácora (EN-122), y nunca en el listado (EN-123).
- **EN-064** — El sistema DEBERÁ registrar **cómo se tomó la talla**: **1 de
  pie** o **2 acostado**.
  > Columna 23 del RDACAA. No es un detalle
  > cosmético: la talla acostado y de pie **no son la misma medida** y el
  > instructivo fija el corte por edad —acostado hasta 1 año 5 meses 29 días, de pie
  > a partir de 1 año 6 meses 0 días—, así que sin este dato una curva de
  > crecimiento mezcla dos escalas en el punto exacto donde el niño cambia de una a
  > otra.
  >
  > **Esquema (`feat/f03-preparacion`):** `encounter_vitals.height_position`,
  > enum `height_position` (`STANDING` = 1, `LYING` = 2). **Garantía de la
  > base:** `encounter_vitals_height_needs_position` —con talla, la posición es
  > obligatoria, y sin talla no hay posición—, creada `NOT VALID` por lo mismo
  > que las cinco de D-058: las tallas ya guardadas no tienen posición y nadie
  > puede inventársela. **El sistema no la deduce de la edad**: el corte del
  > instructivo es la regla de cómo DEBERÍA medirse, y lo que se registra es
  > cómo SE midió; la pantalla recuerda el corte, no lo aplica.
- **EN-065** — El sistema DEBERÁ registrar el valor de **hemoglobina** y el de
  **hemoglobina corregida por altitud**.
  > Columnas 27 y 28 del RDACAA. El instructivo
  > marca `< 11,0 g/dl` como riesgo y explica que la corregida es _«el ajuste que se
  > realiza a los resultados de la hemoglobina de acuerdo a donde se encuentra
  > ubicado el establecimiento (altitud sobre el nivel del mar)»_ — en Ecuador eso
  > no es opcional: entre Guayaquil y Quito hay 2.800 metros y el umbral de anemia
  > cambia. Van en `encounter_vitals` y no en `observation_result` aunque sean de
  > laboratorio, porque el RDACAA los pide **por atención** y en la fila del reporte
  > están junto al peso y la talla.
  >
  > **Esquema (`feat/f03-preparacion`):** `hemoglobin_g_dl` y
  > `hemoglobin_corrected_g_dl`, `numeric(4,1)`. **Las dos se teclean**:
  > calcular la corregida exigiría la altitud de la sede, que no es un dato del
  > esquema, y la tabla de ajuste del MSP. **Garantía de la base:**
  > `encounter_vitals_ranges_hemoglobin_g_dl` y
  > `encounter_vitals_ranges_hemoglobin_corrected_g_dl`, **1–25 g/dl**, con el
  > criterio de D-058 —amplio: caza el 115 tecleado por 11,5 y no discute de
  > fisiología—, y `encounter_vitals_corrected_needs_hemoglobin`: no hay valor
  > corregido sin el valor que se corrigió. Los rangos salen por el mismo 422
  > `VITALS_OUT_OF_RANGE`, por campo.
- **EN-165** — SI la hemoglobina corregida por altitud es **mayor** que la
  hemoglobina medida, ENTONCES el sistema DEBERÁ rechazar la toma entera con
  `VITALS_OUT_OF_RANGE`, señalando la casilla de la **corregida**, sin guardar
  nada; igual o menor DEBERÁ aceptarla.
  > **D-062, punto 3, opción B (resuelta el 30-09-2026).** La corrección de la
  > OMS 2024 —la que el INEC adoptó para la ENDI— **siempre resta**, y al nivel
  > del mar resta cero: por eso igual se admite. Una corregida mayor sólo sale
  > de teclear las dos cifras al revés, y en Quito eso **oculta una anemia**:
  > el umbral de 11,0 g/dl se compara con la cifra equivocada.
  >
  > **Garantía de la base:** `encounter_vitals_corrected_not_above_measured`,
  > **validada** (no `NOT VALID` como las de D-058): mientras la atención
  > está abierta una toma se corrige (EN-143), y una anemia oculta no se
  > arrastra. Las columnas nacen el 30-09-2026 y ninguna instalación fuera de
  > desarrollo tiene tomas; si alguna base tuviera una fila que no cumple en
  > una atención **cerrada**, la migración falla nombrando la restricción y
  > qué hacer (enmienda o `NOT VALID`) es decisión clínica, no del despliegue.
  >
  > Si la corregida además está fuera de 1–25, PostgreSQL informa de una sola
  > de las dos restricciones; las dos frases son verdad y señalan la misma
  > casilla.
  > Sin medida ya la rechaza `encounter_vitals_corrected_needs_hemoglobin`. El
  > mensaje dice que pudieron ingresarse al revés, como la sistólica menor que
  > la diastólica.
  >
  > **Lo que no hace:** calcular la corregida con la altitud de la sede (D-062,
  > punto 3, C). Cuando llegue, esta garantía sigue valiendo.
- **EN-066** — El sistema DEBERÁ permitir registrar los signos vitales **sin
  abrir ni firmar la nota clínica**, con el permiso `nursing:write` y sin
  `record:write`, sobre una atención abierta con `encounter:open`.
  > El personal de enfermería toma los signos antes de que el médico entre, y el
  > rol `ENFERMERIA` **no** lleva `record:write`. Si registrar el peso exigiera una
  > nota, la enfermería no podría trabajar o habría que darle `record:write`, que
  > es lo que la separación de funciones evita. Es la razón de que
  > `encounter_vitals` sea una tabla propia con el id de la atención como clave.
  >
  > **Desbloqueado el 20-08-2026 — D-A-003 y D-A-004, y cierra D-051 §1.** Este
  > requisito era **imposible de cumplir**: `POST /encounters` exigía
  > `record:write`, que solo tiene `MEDICO`, y `encounter_vitals.encounter_id` es
  > clave primaria, así que los signos no existen sin una atención abierta —
  > enfermería no podía abrir la atención donde colgarlos. La salida elegida es la
  > primera de las dos que estaban escritas: **permiso `encounter:open` separado**
  > (EN-141), y no que los signos cuelguen de la llegada y se trasladen, que
  > obligaría a mover dato clínico de una fila a otra.
  >
  > Y el permiso de escritura pasa a ser **`nursing:write`** (EN-142), que cubre
  > los tres formularios de enfermería —020, 120 y 022— en lugar de sólo los
  > signos.
- **EN-067** — Una atención DEBERÁ tener **como máximo una toma** de signos
  vitales.
  > `encounter_vitals.encounter_id` es la clave primaria, así que la base ya lo
  > garantiza. Se escribe porque tiene una consecuencia que hay que decir: **una
  > segunda toma en la misma consulta sustituye a la primera**. Para consulta
  > externa es correcto —se toma una vez—, y el día que la clínica monitorice
  > tensión durante una hora hace falta otra tabla. Queda anotado.
  >
  > **Desde `fix/menos-preguntas` (D-127) la toma sustituida no se pierde**: queda
  > como versión anterior (EN-210) y se ve en la pantalla (EN-211).
- **EN-210** — CUANDO se corrija la toma de signos vitales de una atención, el
  sistema DEBERÁ guardar la toma anterior entera como versión, con quién la
  corrigió y cuándo, en la misma operación; y SI la corrección no dice quién ni
  cuándo, el sistema DEBERÁ rechazarla.
  > **D-127.2**: «la historia la guarda el sistema, no el usuario». La guarda la
  > **base**, con un disparador genérico que cualquier tabla editable reutiliza:
  > `record_version_archive(columna_por, columna_cuando, columna_id)` copia la
  > fila anterior a `record_version` (solo inserción) y rechaza el UPDATE cuyo
  > sello no cambió (`record_version_change_is_stamped` → 422
  > `EDIT_NOT_STAMPED`). Así no hay camino —API, importación, asistente de IA o
  > psql— que edite sin que la versión anterior quede guardada, y la tabla de
  > versiones tampoco se vacía con `TRUNCATE`. En los signos el sello es el de
  > EN-143: `corrected_by` y `corrected_at`, con el instante del reloj de la
  > aplicación. Quién tomó la toma sigue sin cambiar.
  >
  > **Lo que la base NO puede garantizar:** que el autor del sello sea quien
  > ejecuta el UPDATE. La API siempre sella con el usuario de la sesión. Un
  > psql que solo cambie el instante atribuiría la edición al último que
  > corrigió. Cerrarlo pide una identidad de sesión en la base
  > (`SET LOCAL app.user_id`), que el sistema aún no tiene.
  >
  > Dos guardados de la misma toma en el mismo milisegundo no chocan: el
  > adaptador bloquea la fila y pone el sello nuevo después del anterior.
- **EN-211** — El sistema DEBERÁ exponer, a quien puede leer los signos de una
  atención, las tomas que las correcciones sustituyeron, de la más reciente a
  la más antigua, cada una tal como era, con quién la sustituyó y cuándo; y la
  pantalla de signos DEBERÁ mostrarlas junto a la toma vigente.
  > `GET /encounters/:id/vitals/versions`, con `record:read` como la toma
  > vigente, porque es el mismo contenido clínico, solo que anterior. La lectura
  > queda en la bitácora igual que `GET …/vitals`. Fuera de las sedes de quien
  > pide no hay versiones, igual que no hay toma (EN-121). Cada versión se lee
  > con el MISMO mapeo que la toma vigente, para que una cifra sustituida y la
  > que la sustituyó no se puedan pintar distinto.
- **EN-305** — El sistema DEBERÁ permitir marcar una versión archivada de los
  signos de una atención (`record_version` de `encounter_vitals`) como
  **corrección de prueba**, con quién la marcó, cuándo y un motivo con texto,
  sin modificar ni borrar la versión. La marca califica la corrección que
  **sustituyó** esa versión (de la versión n a la n+1). Una marca NO DEBERÁ
  modificarse ni borrarse, una versión NO DEBERÁ tener más de una, y la base
  NO DEBERÁ admitir la marca sobre otro recurso. La orden que la pone NO
  DEBERÁ marcar pasos de una misma toma que no sean seguidos o que no vuelvan
  a los valores de los que partió el primero. La base NO DEBERÁ admitir una
  marca de una cuenta que no esté activa con el rol `ADMIN` vigente
  (`trg_record_version_test_mark_licensed`), y la marca DEBERÁ guardar el
  usuario del sistema operativo que corrió la orden (nunca vacío). CUANDO se
  escriba una marca, por la orden o a mano, la base DEBERÁ escribir en la
  misma sentencia una fila de `access_audit` por versión
  (`trg_record_version_test_mark_trail`: `action` `TEST_MARK`,
  `resource_type` `record_version`, la cuenta que marca y, en `user_agent`,
  la orden y el usuario del sistema). `SUDO_USER` solo cuenta si la orden
  corre como root.
  > **Enmendado por D-310 §4 (28-10-2026).** Antes `--por` admitía cualquier
  > cuenta que existiera y no quedaba rastro: quien tuviera la base podía
  > atribuir la marca a otra persona.
  >
  > D-306 §8. El autor probó los colores de los signos (D-305) corrigiendo el
  > peso cinco veces en la atención que acababa de evaluar con una doctora, y
  > esas correcciones no son parte de la evaluación. La versión es la historia
  > clínica y se queda (EN-210, `trg_record_version_insert_only`); lo que se
  > añade es un dato **al lado**, en `record_version_test_mark`, que la base
  > tampoco deja cambiar. No hay ruta HTTP: la marca se pone con
  > `pnpm evaluacion:marcar-prueba`, que enseña antes las filas y solo escribe
  > con `--aplicar`, tras un respaldo. Es una herramienta del autor para su
  > base de evaluación, no una función de la clínica.
  >
  > Marcar solo la ida (59,9 → 90) dejaría la vuelta (90 → 59,9) como
  > corrección real, y al revés. Por eso la orden exige el tramo entero (lo
  > vio la revisión clínica de la rama). Quién puede marcar, la bitácora, la
  > base de evaluación y la anulación los decidió D-310 §4–§6: EN-305, EN-316 y
  > EN-315.
- **EN-306** — CUANDO una versión de los signos de una atención esté marcada
  como corrección de prueba (EN-305), el sistema DEBERÁ devolverla en
  `GET /encounters/:id/vitals/versions` con su marca (quién, cuándo, motivo),
  y la pantalla de signos DEBERÁ mostrarla aparte, rotulada «Corrección de
  prueba — no cuenta», y NO DEBERÁ contarla en el número de versiones
  anteriores.
  > Sigue en el historial, porque el historial no se borra (D-306 §8). Pero no
  > se mezcla con las correcciones de verdad ni entra en ninguna cifra. Hoy
  > ningún informe lee las correcciones de signos. El que llegue a contarlas DEBERÁ dejar fuera las marcadas, y lo
  > dice este requisito.
- **EN-315** — El sistema DEBERÁ permitir anular una marca de corrección de
  prueba (EN-305) con quién la anuló, cuándo, un motivo con texto y el usuario
  del sistema operativo, en `record_version_test_mark_annulment`, sin modificar
  ni borrar la marca. Una anulación NO DEBERÁ modificarse ni borrarse, una
  marca NO DEBERÁ tener más de una, y la base NO DEBERÁ admitirla de una cuenta
  sin el rol `ADMIN` ni fuera de una base de evaluación (EN-316). CUANDO la
  marca de una versión esté anulada, `GET /encounters/:id/vitals/versions`
  DEBERÁ devolverla con `testMark` `null` —cuenta otra vez, como una
  corrección de verdad— y con `annulledTestMark` (quién, cuándo, motivo), y la
  pantalla de signos DEBERÁ decir «Marca de prueba anulada por … el …». La
  base DEBERÁ escribir una fila de `access_audit` por anulación con `action`
  `TEST_MARK_ANNULLED`, como con la marca. La orden
  (`pnpm evaluacion:marcar-prueba --anular`) NO DEBERÁ anular parte de las
  marcas vigentes de una misma toma: un tramo de prueba se marcó entero y se
  anula entero.
  > D-310 §6 (28-10-2026). Una marca equivocada solo se arreglaba restaurando
  > el respaldo. Una versión cuya marca se anuló no se vuelve a marcar: la
  > marca y su anulación se quedan, como la versión.
- **EN-316** — La base NO DEBERÁ admitir una marca de corrección de prueba
  (EN-305) ni su anulación (EN-315) SI no tiene la fila de
  `evaluation_database` con `database_name` igual a `current_database()`. Esa
  fila DEBERÁ ser única, solo de inserción, con quién la declaró (usuario del
  sistema operativo) y cuándo. `pnpm db:evaluacion` DEBERÁ escribirla al
  sembrar; `pnpm evaluacion:declarar-base --si-evaluacion=<base>` DEBERÁ
  escribirla en otra base de la clínica en esta máquina, nombrada dos veces, y
  NO DEBERÁ hacerlo SI la base ya tiene una declaración, aunque sea de otro
  nombre.
  > D-310 §5 (28-10-2026). En una clínica de verdad, quien tuviera la base
  > podía apartar como «prueba» una corrección real, el peso con el que se
  > dosifica. No es el `COMMENT ON DATABASE 'clinica:base-de-evaluacion'` de
  > `pnpm db:evaluacion`: ese comentario es el permiso para BORRAR la base
  > (`wipe-guard.mts`), y la base del autor, que guarda su evaluación, debe
  > admitir marcas sin volverse borrable. Una copia restaurada con otro nombre
  > lleva la fila de la original y no admite marcas.
- **EN-068** — El sistema DEBERÁ exponer, junto a los signos vitales de una
  atención, los de las atenciones anteriores del mismo paciente en orden
  cronológico.
  > Un peso suelto no dice nada; un peso que bajó cuatro kilos en dos meses sí. Es
  > la mitad del bloque D que sirve para atender y no sólo para reportar, y depende
  > de EN-015 —incluidas las fichas absorbidas—.
  >
  > Se sirve en el resumen de la historia (EN-159): cada atención anterior
  > lleva su toma, **de la más reciente a la más antigua**, y la pantalla de
  > signos las pone junto a la toma de hoy.
- **EN-163** — El sistema DEBERÁ permitir registrar, con la toma de signos
  vitales y con el mismo permiso, el **motivo de la consulta en las palabras
  del paciente**, con su autor, y DEBERÁ mostrarlo a quien atienda junto a los
  signos.
  > Enmienda (D-292 §1, 20-10-2026, AS-467 de `assistant`): el autor
  > decidió un solo motivo de consulta, en la Nota. La pantalla de Signos ya
  > no lo pide ni lo guarda; la toma sigue admitiéndolo por la API y lo ya
  > guardado se sigue mostrando, de solo lectura, junto a los signos.
  > **Paso 2 de FLUJO-DE-LA-ATENCION.md y F-03**: la preconsulta recoge el
  > motivo «en las palabras del paciente». No puede vivir en la sección
  > `motivoConsulta` del 002: esa nota la escribe el médico con
  > `record:write` (EN-020), y **abrirla** lleva al paciente a
  > `RECEIVING_CARE` (EN-137), así que la enfermera que anotase el motivo
  > sacaría al paciente de «listo» antes de que el médico lo llame.
  >
  > **Esquema (`feat/f03-preparacion`):** `encounter_vitals.presenting_complaint`,
  > texto de hasta 500 caracteres, con el autor de EN-143. **No sustituye al
  > motivo del 002**, que sigue siendo obligatorio y del médico: éste es lo que
  > dijo el paciente al llegar, aquél es lo que el médico registra. Es contenido
  > clínico: no viaja en listados ni en logs (EN-124).

## 5. Tamizaje de violencia — bloque F (REQ-025, REQ-115)

- **EN-070** — Toda atención DEBERÁ llevar registrado el resultado del
  **tamizaje de violencia**, con un valor que distinga «no se aplicó» de «se
  aplicó y no había signos».
  > REQ-025 lo declara **campo obligatorio de la atención**. `ViolenceScreening`
  > tiene los cuatro valores y `NOT_APPLIED` por defecto, y esa distinción es todo
  > el requisito: un campo que puede quedar vacío no distingue al profesional que
  > preguntó y no encontró nada del que no preguntó. La segunda es la que hay que
  > poder contar.
- **EN-071** — CUANDO el tamizaje sea positivo, el sistema DEBERÁ registrar **uno
  o varios tipos** de violencia: física, psicológica, sexual, negligencia o
  económica.
  > `ViolenceType[]`, un arreglo y no un enum simple, porque el comentario del
  > esquema lo dice: varios tipos coexisten en un mismo caso. Las tres primeras son
  > las que define la **Ley Orgánica Integral para Prevenir y Erradicar la
  > Violencia Contra las Mujeres** (R.O. 175, 5-02-2018), citada por el propio
  > instructivo.
- **EN-072** — La lectura del tamizaje de violencia DEBERÁ exigir un **permiso
  propio**, distinto de `record:read`, y MIENTRAS quien pregunta no lo tenga, el
  tamizaje DEBERÁ **omitirse** de la respuesta en lugar de rechazarla.
  > **Falta esquema.** Y el propio esquema lo admite: el comentario de
  > `ViolenceScreening` dice que tiene tabla propia «porque su régimen de acceso es
  > distinto» y a continuación reconoce: _«TODO: no existe todavía ningún REVOKE,
  > ni permiso separado, ni flujo distinto. La separación es una intención de
  > diseño, no una propiedad que el esquema tenga hoy»_. Este requisito es lo que la
  > convierte en propiedad.
  >
  > **Se resuelve como `patients` resolvió los grupos restringidos**, que es el
  > precedente y funciona: un segundo permiso —`record:violence` o, mejor, un
  > nombre que **no nombre el dato**, como el `patient:priority:protected` de
  > PA-040— y **omisión al leer, rechazo al escribir**. La asimetría es deliberada
  > y está razonada en PA-034: un 403 sobre una lectura **confirmaría que la fila
  > existe** para esa persona, que es el oráculo que hay que evitar; al escribir no
  > revela nada, porque quien llama nombró el dato él mismo.
  >
  > **Qué falta exactamente:** el código de permiso en `permission.catalogue.ts`
  > —que es cambio de código, porque el catálogo es la enumeración contra la que se
  > valida cada ruta—, su reparto de fábrica, y la omisión en el servicio de
  > lectura. Quién lo lleva es decisión de la clínica y va con la pregunta abierta
  > de D-034: en `patients` la respuesta fue `MEDICO` y `ADMIN`.
- **EN-073** — El resultado del tamizaje NO DEBERÁ viajar en ningún listado de
  atenciones, ni en ningún mensaje de error, ni en ningún registro de log
  (REQ-116).
  > Es SC-016 y es lo mismo que PA-042 para el motivo de la prioridad. Aquí importa
  > más: el motivo de la prioridad dice que alguien es vulnerable, y esto dice
  > **quién le pegó**. El logger poda PHI por lista blanca y falla cerrado, y por
  > eso **nunca se interpolan variables en una llamada de log**: interpolar esquiva
  > la poda y hay regla de ESLint que lo impide.
- **EN-074** — CUANDO se notifique un caso de presunta violencia a la autoridad,
  el sistema DEBERÁ registrar el **número de serie** del formulario oficial, las
  **lesiones**, si se **identifica al presunto agresor** y el **parentesco** con
  él.
  > **Falta esquema.** Columnas 35 a 38, y el instructivo es explícito en que este
  > bloque **sólo se llena cuando el profesional notifica** mediante el «Formulario
  > Obligatorio de Notificación de Casos de Presunta Violencia de Género y Graves
  > Violaciones a los Derechos Humanos»; en caso contrario va en blanco.
  > `violence_screening` tiene `reported_to_authority` como booleano y **nada más**:
  > falta todo lo que se copia de ese formulario. Los catálogos, del instructivo
  > (p. 49):
  >
  > - **Lesiones por presunta violencia** — 1 daño · 2 enfermedad · **3 incapacidad
  >   (más de 3 días)**. El instructivo define los dos primeros: _daño_ es el
  >   perjuicio «aunque la usuaria luego no necesite reposo médico», e _incapacidad_
  >   es reposo «siempre mayor a 3 días, o hasta toda la vida».
  > - **Identifica al presunto agresor** — 1 sí · 2 no · 3 no sabe / no responde.
  > - **Parentesco con el agresor** — 1 amigo · 2 conocido · 3 desconocido ·
  >   4 familiar · 5 vecino · 6 no sabe / no responde.
  >
  > Los tres son listas cerradas y cortas: enum del esquema, no catálogo. El número
  > de serie es del formulario **físico** y viaja como texto.
- **EN-075** — Toda lectura del tamizaje de violencia DEBERÁ quedar en la
  bitácora como acceso a dato de salud, nombrando la ficha (REQ-110).
  > **Lo que no deja fila (revisión de `feat/f04-tamizaje-y-cierre-pendientes`):**
  > un `PUT` que tras el alta se rechaza con `SCREENING_LOCKED_AFTER_DISCHARGE`.
  > Sólo lo intenta quien tiene las dos llaves —que puede leerlo, y esa lectura
  > sí deja fila—, y la respuesta es la misma haya o no tamizaje.
- **EN-076** — El sistema DEBERÁ registrar **quién** aplicó el tamizaje y
  **cuándo**.
  > `screened_by_id` y `screened_at` existen. `screened_by_id` es hoy **nullable y
  > sin clave foránea**.
  >
  > **Falta esquema.** Hay que atarlo a `practitioner` con
  > `RESTRICT`, por lo mismo que `patient_merge.performed_by` es `NOT NULL` con
  > clave foránea — la pregunta que se hace doce meses después es quién.
- **EN-077** — El sistema DEBERÁ registrar la **acción tomada** tras un tamizaje
  positivo.
  > `action_taken` existe como texto. Es texto libre a propósito: lo que se hace
  > ante un caso de violencia depende de la situación y un desplegable se rellenaría
  > en piloto automático, igual que el motivo de enmienda de EN-025.
- **EN-078** — CUANDO el tamizaje registre violencia, el sistema DEBERÁ ofrecer
  registrar el grupo prioritario correspondiente en la ficha del paciente, y NO
  DEBERÁ hacerlo automáticamente.
  > Los cuatro grupos de la segunda frase del artículo 35 —incluidas las víctimas
  > de violencia doméstica y sexual— existen en `patients` (PA-034) y exigen
  > `patient:priority:protected`. **Ofrecer y no hacer** es la línea: escribirlo
  > solo pondría en la ficha permanente del paciente, con otro régimen de acceso y
  > otra puerta, un dato que quien hizo el tamizaje quizá no quiera propagar todavía
  > — y lo haría con la sesión de quien tal vez no lleva esa segunda llave.
- **EN-240** — CUANDO se firme la nota que da el alta, SI la atención no tiene
  respuesta al tamizaje de violencia, el sistema DEBERÁ rechazar la firma con
  `SCREENING_PENDING`; «no se aplicó» ES una respuesta y no la impide.
  > Es lo que hace obligatorio a EN-070: un campo con valor por defecto se
  > llena solo, y entonces «no se aplicó» deja de contar a quien no preguntó
  > para contar a quien no tocó la casilla. Sin fila es «sin responder»; los
  > cuatro valores son respuestas. Interrumpir no da el alta y no lo pide, como
  > la antropometría (EN-217). El error dice que falta responder y nada más:
  > toda atención tiene uno que responder, así que no revela nada del paciente.
  > Consecuencia: quien firma la 002 necesita `record:protected` (D-188).
  >
  > **Enmendado por D-188 §7 (aceptada por el autor el 08-10-2026,
  > `feat/f04-tamizaje-y-cierre-pendientes`): lo garantiza la base.**
  > `trg_clinical_note_sign_needs_screening`, diferido como el de la
  > antropometría (EN-217), rechaza al confirmar la transacción el paso de
  > borrador a firmada de la 002 cuando la atención queda con el alta y no
  > tiene fila en `violence_screening`; lo traduce `encounter.constraints.ts`
  > a `SCREENING_PENDING`. Interrumpir firma la 002 sin dar el alta y no lo
  > pide. Las pruebas que firman notas directo en la base responden antes el
  > tamizaje con `answerScreening` (`test/integration/setup/fixtures.ts`): la
  > regla no se debilita para ellas.
- **EN-241** — CUANDO se despliegue esta entrega, el sistema DEBERÁ cerrar
  **una sola vez** (`COMPLETED`) cada atención con el alta (`DISCHARGED`) cuya
  cuenta caja liquidó antes de D-184, con quien cerró esa cuenta y su
  instante, y pasar a su paciente a `DEPARTED`; y NO DEBERÁ cerrar la que
  tenga una cuenta abierta, una orden en borrador (D-189) o una última cuenta
  liquidada sin nada facturado ni motivo de no cobro (BI-237). Quién y cuándo
  cerró una cuenta liquidada lo exige ya `patient_account_change_stamped`.
  > **D-186 (aceptada por el autor el 08-10-2026).** El disparador de D-184
  > sólo actúa al pasar una cuenta de abierta a liquidada, así que las ya
  > liquidadas dejaban su atención de alta para siempre y al paciente sin
  > «Salió». No es el cierre automático que prohíbe EN-145: no inventa la
  > condición de egreso —la declaró el médico al firmar— ni el instante ni el
  > autor, que son los de la cuenta. La de cuenta en cero sin motivo se queda
  > como está: no consta por qué no se cobró.
  >
  > **Garantía de la base:** la migración
  > `20261008180000_encounter_close_settled_backlog` llama a
  > `encounter_close_settled_backlog()`, que aplica
  > `encounter_completes_when_settled` (la misma de D-184) a cada atención
  > elegible y devuelve cuántas cerró; el historial (EN-133) deja su fila
  > `ACCOUNT_CLOSED` con quien cerró la cuenta. En desarrollo, sin prueba
  > sobre copia (decisión del autor); en la base del autor cierra una.
- **EN-242** — MIENTRAS la atención tenga el alta (`DISCHARGED` o
  `COMPLETED`), CUANDO quien tiene `record:protected` y `record:write` en su
  sede registre o corrija la **notificación a la autoridad** (EN-074) de un
  tamizaje positivo, el sistema DEBERÁ guardarla con **quién** la registró y
  **cuándo**, archivando la respuesta anterior entera; y SI la escritura
  cambia el resultado, los tipos, la acción tomada o el instrumento, quita la
  notificación, o no hay tamizaje positivo que notificar, ENTONCES DEBERÁ
  rechazarla con `SCREENING_LOCKED_AFTER_DISCHARGE` sin cambiar nada. Quien
  aplicó el tamizaje y cuándo (EN-076) NO DEBERÁN cambiar.
  > **D-188 §5 (aceptada por el autor el 08-10-2026).** El plazo para
  > notificar es de 24 horas (D-052 §1) y el formulario 094 se llena muchas
  > veces cuando la 002 ya está firmada. Como la corrección de signos tras el
  > alta (D-134.3), lo que se completa no reescribe lo firmado: el resultado
  > con el que se dio el alta no cambia. Antes del alta la notificación va con
  > el resto del tamizaje (EN-070) y también deja quién y cuándo.
  >
  > **Garantía de la base:** `violence_screening_guard` admite con el alta
  > sólo el `UPDATE` que deja igual todo salvo el bloque de notificación, que
  > **cambia algo de él**, queda notificado y lleva un `notified_at` posterior
  > al anterior (o al del tamizaje) —columnas contra columnas, nunca `now()`—;
  > lo demás lo traduce `encounter.constraints.ts` a
  > `SCREENING_LOCKED_AFTER_DISCHARGE`;
  > `violence_screening_notified_who_and_when` exige quién y cuándo en todo
  > tamizaje notificado. La fila anterior va a `violence_screening_version`
  > con quien la reemplazó. **Lo que no garantiza la base:** quién escribe;
  > las dos llaves las mira la ruta.
  >
  > **En pantalla:** bajo un tamizaje con signos de una atención con el alta,
  > quien tiene las dos llaves ve «Registrar la notificación» (o «Corregir la
  > notificación»), que abre sólo los cuatro campos del formulario oficial.

> **Construido el 08-10-2026 (`feat/f04-tamizaje-violencia`).** El permiso es
> `record:protected` y lo trae `MEDICO` de fábrica (D-188, pendiente). Se lee
> por **una** ruta, `GET /encounters/:id/screening` con `record:read`: sin la
> llave en la sede de la atención responde `200 {}`; con ella, `screening`
> (`null` si nadie respondió) y una fila `encounter_screening`/`READ` en la
> bitácora cuando hay respuesta. Se escribe con `PUT` y las dos llaves
> (`record:protected` y `record:write`), sólo con la atención viva. Los CHECK
> de EN-071, EN-074 y EN-077 y la clave foránea de EN-076 están en
> `20261008170000_violence_screening_block_f`; los tipos sin repetir, la
> respuesta anterior archivada entera en `violence_screening_version` (fuera
> de `record_version`: D-188 §3), y el rechazo de escribir con la atención no
> viva o de borrar, en `20261008170100_violence_screening_history`. La fila
> de bitácora se escribe en la misma transacción que la lectura o el guardado:
> si no se puede escribir, no se muestra ni se guarda nada. Fuera: el
> formulario 094 en papel (D-052 §1). La notificación después del alta es
> EN-242 (D-188 §5, `feat/f04-tamizaje-y-cierre-pendientes`).

## 6. Alergias y antecedentes (REQ-008)

> **Desde el 06-12-2026 el código de esta sección vive en el módulo
> `clinical-record`** (`auditoria-arquitectura.md` BA-3). Los requisitos siguen
> declarados aquí con su `EN-###`; `clinical-record/SPEC.md` los cita. Se
> quedan en `encounter` los que leen los antecedentes desde la atención
> (EN-081, EN-237, EN-159, EN-206, EN-326, EN-333), por contrato.

- **EN-080** — El sistema DEBERÁ registrar las alergias del paciente de forma
  **estructurada**, con la sustancia, la reacción y su criticidad, y NO DEBERÁ
  guardarlas únicamente como prosa dentro de la nota.
  > **La razón está escrita en el esquema y es la que importa:** _«estructurada y
  > no enterrada en el JSON del formulario 002 porque prescribir tiene que
  > comprobarla, y "comprobarla" significa una consulta, no una persona leyendo
  > prosa»_. `patient_allergy` existe desde la primera migración con
  > `substance_concept_id` al CNMB cuando el alérgeno es un fármaco, y
  > `substance_text` cuando no lo es —alimentos, látex, picaduras—.
  >
  > **Y hoy no tiene una sola línea de código.** Ni ruta, ni servicio, ni DTO.
  > REQ-008 vale cero desde que existe el proyecto, y `patients` lo dejó
  > explícitamente fuera de su alcance porque _«sólo se puede comprobar cuando
  > exista la consulta»_. Esta entrega es esa comprobación.
- **EN-081** — CUANDO se abra una atención, el sistema DEBERÁ devolver las
  alergias **activas** del paciente en la misma respuesta, sin que haya que
  pedirlas aparte.
  > Es la mitad literal de REQ-008: «de forma visible **de manera permanente
  > durante la consulta**». Una alergia que hay que ir a buscar a otra pantalla no
  > es visible de manera permanente, y lo que un médico con prisa no ve, no existe.
  > Que viaje con la apertura y no en una petición aparte es además lo que hace que
  > la pantalla no pueda olvidarse de pedirla.
- **EN-082** — El sistema NO DEBERÁ borrar una alergia: una alergia descartada
  DEBERÁ marcarse como **refutada**, con la fecha y la nota de por qué, y DEBERÁ
  dejar de contar como activa.
  > `refuted_at` y `refuted_notes` existen, y el comentario del esquema dice el
  > porqué: _«saber que una alergia se descartó es información clínica por derecho
  > propio»_. El paciente al que le dijeron que era alérgico a la penicilina y
  > resultó no serlo necesita que eso conste, o dentro de dos años alguien vuelve a
  > escribirlo y vuelve a no darle el antibiótico correcto.
  >
  > **Enmendado por EN-224 (D-126.2, 06-10-2026): la nota de por qué es
  > opcional**, de una lista en la pantalla. La fecha y quién la descartó
  > siguen en la fila; lo descartado por error se reactiva (EN-224) y una
  > alergia mal escrita se edita (EN-225), siempre sin borrar.
- **EN-083** — El sistema DEBERÁ registrar la **criticidad** de cada alergia
  —baja, alta o no evaluable— y NO DEBERÁ asignar un valor por defecto que afirme
  algo que nadie evaluó.
  > `AllergyCriticality` tiene `LOW`, `HIGH` y `UNABLE_TO_ASSESS`, y el defecto es
  > el tercero. Es la misma decisión que `NOT_APPLIED` en el tamizaje: el valor por
  > defecto tiene que decir «no se sabe», no «es leve».
- **EN-084** — El sistema DEBERÁ exponer las alergias activas de un paciente a la
  prescripción, para que pueda comprobarlas contra lo que se receta.
  > La comprobación es del módulo `prescription` (REQ-050 a REQ-056) y este
  > requisito es su condición previa. Se declara aquí para que quede escrito que el
  > dato no es decorativo: **es la razón de que sea estructurado**.
- **EN-085** — El sistema DEBERÁ registrar los **antecedentes personales,
  patológicos y familiares** del paciente y exponerlos en toda atención.
  > Es uno de los ocho bloques del **art. 6** y una de las dos mitades de REQ-008
  > —«alergias **y antecedentes**»—. Viven en el contenido del formulario 002
  > (EN-020), y la parte que hay que decidir es qué persiste **entre atenciones**:
  > un antecedente familiar de diabetes no se vuelve a preguntar cada vez.
  >
  > Dejarlos sólo dentro del JSON
  > de cada nota los hace inmutables con la nota (EN-023), que es correcto para el
  > acto clínico y **inservible como estado del paciente**: el antecedente
  > descubierto en marzo no aparecería en la consulta de abril salvo que el médico
  > relea marzo. Hace falta una tabla por paciente, hermana de `patient_allergy` y
  > con su mismo régimen —se refutan, no se borran—, cuya instantánea se copie a la
  > nota al firmarla.
  >
  > **Esquema (`feat/f03-preparacion`):** `patient_history` —tipo
  > (`PERSONAL` o `FAMILY`), descripción, parentesco **obligatorio en los
  > familiares** (`patient_history_family_names_relative`), autor
  > (`recorded_by`, `NOT NULL` con clave foránea), instante, y refutación con
  > instante, motivo y autor, las tres o ninguna
  > (`patient_history_refutation_is_whole`)—. **Garantía de la base:**
  > `trg_patient_history_append_only` rechaza `DELETE`, `TRUNCATE` y todo
  > `UPDATE` que no sea refutar una fila vigente, así que refutar dos veces o
  > reescribir la descripción fallan venga de donde venga. Se leen con
  > `chartScope` —la ficha y las que absorbió—, y viajan en el resumen de la
  > historia de toda atención (EN-159) y en `GET /patients/:id/history`.
  >
  > **La instantánea en la nota al firmarla** es EN-206
  > (`fix/nota-alergias-cita-cerrada`).
  >
  > **Enmendado por EN-318 (D-361 §4, 24-11-2026):** `GET /patients/:id/history`
  > y las demás rutas de antecedentes sólo atienden donde el paciente tiene
  > cita o atención; ya no tienen el alcance de red de las alergias.
  >
  > **Enmendado por EN-224 y EN-225 (D-126, D-127, 06-10-2026).** Refutar ya
  > no exige motivo: `patient_history_refutation_is_whole` pasa a «instante y
  > autor juntos; el motivo, si lo hay, no en blanco». Y la tabla deja de ser
  > de solo-refutar: `trg_patient_history_append_only` admite **editar** lo
  > que el antecedente dice, **refutar** una vez y **reactivar**, cada uno con
  > sello nuevo y la versión anterior en `record_version`. Sigue rechazando
  > `DELETE`, `TRUNCATE` y cambiar el paciente o quién lo registró.
- **EN-086** — Toda mutación de una alergia o de un antecedente DEBERÁ conservar
  quién la hizo y cuándo.
  > Es dato clínico que decide si un paciente recibe un antibiótico: la pregunta
  > «¿quién dijo que era alérgico?» tiene que tener respuesta.
  >
  > **Esquema (`feat/f03-preparacion`):** `patient_allergy.recorded_by` y
  > `refuted_by`, claves foráneas a `app_user` con `RESTRICT`. **Garantía de la
  > base:** `trg_patient_allergy_guard` exige el autor **al insertar** y sólo
  > admite después una escritura —refutar una alergia vigente, sin tocar nada
  > más—; rechaza `DELETE` y `TRUNCATE`. No es un `CHECK NOT VALID` sobre
  > `recorded_by`, que se evalúa en cada `UPDATE` y dejaba sin poder refutar
  > las alergias anteriores a la columna.
  > `patient_allergy_refutation_names_its_author` exige quién la descartó. Las
  > filas anteriores no se inventan autor; para ellas la bitácora sigue siendo
  > la única respuesta.
  >
  > **Enmendado por EN-224 y EN-225 (D-127, 06-10-2026).** «Quién y cuándo» de
  > cada cambio posterior al registro es el sello `changed_by` / `changed_at`
  > de la alergia y del antecedente —editar, refutar o reactivar—, y la fila
  > anterior entera queda en `record_version` (EN-210). `trg_patient_allergy_guard`
  > admite esos tres actos, de uno en uno, y nunca cambiar el paciente ni
  > quién ni cuándo la registró.
- **EN-087** — CUANDO un clínico afirme que el paciente **no tiene alergias
  conocidas**, el sistema DEBERÁ registrar esa afirmación **con su autor y su
  instante**, y DEBERÁ servirla junto a la lista de alergias. El sistema NO
  DEBERÁ afirmar «sin alergias conocidas» a partir de una lista vacía.
  > **Son tres estados, no dos (D-A-018).** El _International Patient Summary_
  > de HL7 —alineado con ISO 27269— distingue `nilknown` de `notasked`, y define
  > el primero así, textualmente:
  >
  > > _«Esto es una afirmación positiva por parte de un usuario clínico, **y no
  > > una posición por defecto afirmada por un sistema informático a falta de
  > > otra información**.»_
  >
  > **Una casilla de alergias vacía no significa «sin alergias». Significa «no lo
  > sabemos».** Los tres estados que la banda tiene que poder distinguir son:
  > _tiene alergias registradas_; _sin alergias conocidas, afirmado por un
  > clínico —con quién y cuándo—_; y _no se preguntó_. «Sin alergias conocidas
  > (Dra. X, 14-03-2026)» **no es lo mismo** que «alergias: no registradas», y el
  > sistema que no las distingue produce el falso negativo que hace daño: el
  > médico que lee «ninguna» y prescribe.
  >
  > `patient_allergy_absence` es ese tercer estado, y es una **tabla y no un
  > booleano** porque lo que hay que guardar es un ACTO: `asserted_by` con clave
  > foránea y `NOT NULL`, y `asserted_at`. Es además **append-only** —una
  > afirmación fechada que se puede reescribir no es una afirmación— así que
  > afirmarlo otra vez son dos filas y no una editada.
  >
  > **Una afirmación deja de servirse en cuanto se registra una alergia
  > posterior, aunque después se refute.** Afirmado en marzo, penicilina en
  > abril, descartada en mayo: la ficha vuelve a estar vacía y **nadie ha
  > preguntado desde entonces**, así que el estado es «no se preguntó» hasta que
  > un clínico diga otra cosa. Mantener viva la de marzo sería exactamente la
  > posición por defecto afirmada por un sistema informático que el estándar
  > prohíbe.
  >
  > **Y no se puede afirmar sobre una ficha que tiene alergias**
  > (`CHART_HAS_ALLERGIES`): las dos cosas a la vez son una contradicción escrita
  > en la historia, y quien lee la primera deja de mirar la lista. La salida es
  > refutarlas **una a una con su motivo** (EN-082), que es un juicio clínico por
  > alergia. Lo comprueba el servicio —para dar una frase legible— y lo arbitra
  > `trg_patient_allergy_absence_empty_chart`, que es lo único que puede decidir
  > entre registrar una alergia y afirmar que no hay ninguna **a la vez**.
  >
  > **Se sirve en las DOS lecturas de la ficha de alergias**, y con el mismo
  > esquema y el mismo presentador: el resumen de la consulta
  > (`GET /encounters/:id/chart-summary`) y el listado por paciente
  > (`GET /patients/:id/allergies`). Servirla sólo en el resumen dejaba la ficha
  > del paciente **sin poder distinguir dos cosas distintas** —«sin alergias
  > conocidas, afirmado por la Dra. X el 14-03-2026» y «nadie lo preguntó»
  > llegaban las dos como una lista vacía—, con lo que la afirmación existía en
  > la base y no se podía leer. Dos presentadores acabarían discrepando, y en lo
  > que discreparían es en `assertedByName`, que es la mitad que convierte esto
  > en la afirmación de una persona.
  >
  > **La ruta que la escribe ya existe** —`POST /patients/:id/allergies/none-known`,
  > con `record:write`—, que es lo que hace alcanzable el tercer estado: sin ella
  > la columna sería decorativa.
  >
  > La afirmación lleva su autor desde que existe; `patient_allergy` lo lleva
  > desde `feat/f03-preparacion` (EN-086).
  >
  > **Enmendado por EN-226 (D-126, D-127, 06-10-2026).** El freno sigue, pero
  > la salida es un paso: la pantalla lista las activas y ofrece «Descartar
  > estas y afirmar» (`…/none-known/refuting-active`), sin motivo. Y la
  > afirmación ya no es solo-inserción: se **retira** cuando fue un error, una
  > vez, con quién y cuándo, sin borrarla. Deja de servirse además en cuanto
  > hay una alergia **activa** en la ficha aunque se registrara antes —una
  > reactivada después de afirmar, o la de una ficha absorbida después—.
- **EN-164** — Registrar una alergia, afirmar «sin alergias conocidas» y
  registrar un antecedente DEBERÁN exigir el permiso `background:write`, que
  DEBERÁN llevar `MEDICO` y `ENFERMERIA`; **refutar** una alergia o un
  antecedente DEBERÁ seguir exigiendo `record:write`.
  > **F-03 y el paso 2 del flujo de la atención**: enfermería registra
  > «alergias y antecedentes» en la preconsulta. Con `record:write` en esas
  > rutas no podía —el rol no lo lleva, y dárselo arrastraría diagnosticar y
  > prescribir (EN-142, LOS art. 198)—. Registrar lo que el paciente declara es
  > anamnesis; **descartar** una alergia o un antecedente es un juicio clínico
  > sobre él (EN-082), y por eso la refutación no cambia de permiso.
  >
  > Es un código **nuevo**, así que `syncAuthorisation` lo concede a los dos
  > roles de sistema que lo declaran también en bases ya sembradas (D-012). ⚠️
  > Un rol **propio** de una clínica que registraba alergias con `record:write`
  > deja de poder hacerlo hasta que se le conceda: los roles son datos, y
  > concederlo en silencio a quien no lo declara es lo que D-012 prohíbe.
- **EN-237** — CUANDO se abra una atención (EN-081), se lea su resumen de la
  historia (EN-159), se proponga «subsecuente» (EN-184) o se firme una de sus
  notas (EN-206) y la ficha de la atención haya sido **absorbida** por una
  fusión, el sistema DEBERÁ leer las alergias activas, los antecedentes y las
  atenciones anteriores de la **ficha superviviente y de todas las que ésta
  absorbió** —la de la atención incluida—, NO DEBERÁ servir como «sin
  alergias conocidas» la afirmación hecha sobre la superviviente (como la
  receta, PR-117: «no registradas»), y la apertura DEBERÁ decir en qué ficha
  se fusionó (`mergedInto`: su `patientId` y su número de historia). Un
  certificado emitido en esa atención DEBERÁ copiar los datos laborales de la
  superviviente (CER-038), los que la pantalla enseña. Sin fusión,
  `mergedInto` DEBERÁ ser `null` y la lectura la de siempre (`chartScope`).
  > **D-169.2 (b), 07-10-2026.** La fusión no mira las atenciones, así que la
  > de la duplicada sigue abierta, y desde ella `chartScope` baja y nunca
  > sube: la banda, la pestaña de receta y el resumen callaban la Penicilina
  > de la ficha real que el servidor ya bloqueaba al emitir (PR-118). Desde
  > esta atención se lee lo que dice la fusión: es la misma persona.
  >
  > Las alergias —la banda, el resumen y la foto que se firma— se leen con
  > **la misma sentencia** que comprueba la receta (`activeForSurvivorOf`,
  > PR-118), para que el médico vea exactamente la lista contra la que se
  > receta (EN-084). Los antecedentes y las atenciones anteriores resuelven
  > primero la superviviente y leen con `chartScope` desde ella: una fusión o
  > un deshacer que cayera entre las dos sentencias deja una lectura del
  > instante anterior. Al deshacer la fusión, la atención vuelve a leer solo
  > su ficha.
  >
  > La bitácora: abrir la atención sigue dejando su fila sobre la atención
  > (EN-122), y leer el resumen la deja sobre la ficha que divulgó, la
  > superviviente (EN-161).
  >
  > «Sin alergias conocidas» se pregunta a la ficha de la atención, como la
  > receta: una absorbida responde «no registradas» (el lado seguro), porque
  > la afirmación se hizo sobre la otra ficha y no en esta atención. Si vale o
  > no para ella es D-169.2 (h), del autor.
  >
  > **Lo que no cambia:** la ficha absorbida sigue sin abrirse
  > (`PATIENT_MERGED`, PA-045) y sin admitir registros (`PATIENT_CHART_NOT_OPEN`).
  > Si una fusión debe rechazar una duplicada con atenciones abiertas, o la
  > atención de una absorbida dejar de admitir contenido, es D-169.2 (a), del
  > autor.
- **EN-238** — MIENTRAS la atención abierta en pantalla sea de una ficha
  absorbida (`mergedInto` no `null`, EN-237), la pantalla DEBERÁ decir «La
  ficha de esta atención se unificó con la historia <número>» con un enlace a
  la ficha vigente; la cabecera, «Ficha completa», las alergias, los
  antecedentes y los datos del paciente DEBERÁN ser los de la ficha vigente,
  y registrar o descartar alergias y antecedentes desde la atención DEBERÁ
  hacerse sobre ella; «sin alergias conocidas» NO DEBERÁ mostrarse ni
  ofrecerse para afirmar o retirar desde esa atención (en la banda y en la
  nota dice, como la receta, «no registradas»), y la pantalla NO DEBERÁ
  ofrecer corregir la identidad o los datos del paciente (documento, campos
  del RDACAA, datos laborales del certificado), que se corrigen en la
  historia vigente; y CUANDO una receta se rechace con
  `ALLERGY_CONTRAINDICATION`, el rechazo DEBERÁ nombrar la sustancia de cada
  alergia que lo impide («Alergia a Amoxicilina») y no su identificador, y
  su enlace a las alergias DEBERÁ llevar a la ficha vigente.
  > **D-169.2 (d).** Sin esto el rechazo listaba `allergies.<uuid>` y
  > enlazaba a la ficha absorbida, que responde `PATIENT_MERGED`; refutar
  > desde ella se rechazaba: bloqueado —seguro— pero en un callejón. Escribir
  > en la vigente no necesita ninguna ruta nueva: es la única ficha que
  > admite registros (PA-045), y la que la fusión dice que es de esta persona.
  > La cuenta de caja de la atención sigue en su ficha: la factura no es
  > historia clínica.

## 7. Los bloques de programa: obstétricos, SIVAN, vacunas y VIH

_Los cuatro bloques, G a J, construidos en `feat/f04-bloques-programa`: una
tabla uno-a-uno con la atención cada uno, con su catálogo del instructivo
(pp. 50 a 61 del PDF, leídas otra vez el 08-10-2026) en `CHECK` y disparadores.
Los cuatro se leen y se escriben por **sus propias rutas** (`/programs`), nunca
con la atención, y ninguno detiene la firma: son dato estadístico (D-A-017 §4).
Lo que el instructivo deja sin resolver está en **D-195**._

- **EN-090** — MIENTRAS la ficha de la paciente tenga el registro
  **embarazada** vigente en la fecha clínica de la atención, el sistema DEBERÁ
  registrar la **información obstétrica**: categorización del riesgo
  obstétrico, plan de parto, plan de transporte, embarazo planificado, método
  para determinar las semanas de gestación, fecha de la última menstruación y
  semanas de gestación; y SI la paciente no lo tiene, ENTONCES DEBERÁ rechazarlo
  con `PROGRAM_BLOCK_NOT_APPLICABLE`.
  > Bloque G, columnas 39 a 45, tabla `encounter_obstetric`. Catálogos
  > (instructivo, pp. 50 a 52 del PDF):
  >
  > - **Categorización del riesgo obstétrico** — 1 bajo riesgo · 2 alto riesgo ·
  >   3 riesgo inminente (`LOW`, `HIGH`, `IMMINENT`).
  > - **Plan de parto**, **plan de transporte** y **embarazo planificado** —
  >   1 sí · 2 no, cada uno.
  > - **Método para determinar las semanas de gestación** — 1 FUM · 2 ECO ·
  >   3 clínico. Con **FUM**, la fecha de la última menstruación es obligatoria
  >   (`encounter_obstetric_lmp_for_fum`): es el dato del método.
  > - **Fecha de la última menstruación** — fecha de calendario, nunca posterior
  >   a la fecha clínica ni de más de 300 días antes —42 semanas y 6 días—
  >   (`encounter_obstetric_lmp_range`, por disparador).
  > - **Semanas de gestación** — entero, **de 1 a 42**
  >   (`encounter_obstetric_weeks_range`). La pantalla las **propone** desde la
  >   FUM (semanas cumplidas); quien registra las corrige.
  >
  > La condición del instructivo es _«únicamente si el grupo prioritario que
  > elige es "embarazadas"»_. Mientras EN-099 no tenga catálogo, el grupo se lee
  > de la ficha —el registro `PREGNANT` de PA-034, vigente en la fecha clínica
  > en `America/Guayaquil`, de la ficha o de una absorbida—, la misma regla que
  > EN-063 y que el autor aceptó en D-134.3 §2. La garantiza
  > `trg_encounter_obstetric_applies`.
- **EN-091** — MIENTRAS la paciente esté embarazada, el sistema DEBERÁ registrar
  los **exámenes de laboratorio a gestantes**: prueba no treponémica, prueba
  treponémica, tratamiento, tratamiento de la pareja y resultado de bacteriuria,
  cada uno optativo.
  > Bloque G, columnas 46 a 50, en la misma fila. Catálogos (instructivo, pp. 52 y 53
  > del PDF):
  >
  > - **No treponémica**, **treponémica** y **tratamiento** — 1 (+) · 2 (−) ·
  >   **3 SD, sin dato**.
  > - **Tratamiento en pareja** — 1 sí · 2 no · **3 no se hizo**.
  > - **Bacteriuria, resultado del examen** — 1 normal · 2 anormal · **3 no se
  >   hizo**.
  >
  > El formulario tiene **una** columna por examen con el rótulo «<20 sem &
  >
  > > 20 sem»: cada atención registra el de su momento, y el tramo sale de las
  > > semanas de gestación de la misma fila (D-195.4). El tercer valor de cada
  > > lista es el que un booleano perdería: «sin dato» y «no se hizo» no son
  > > «negativo».
  >
  > **El tratamiento usa los códigos de la prueba** (numeral 1.8.2.3: «1. (+) 2. (-) 3. SD»), así que el enum es el mismo (`SyphilisResult`); lo que
  > cambia es el rótulo en pantalla: **«Recibió (+)», «No recibió (−)», «Sin
  > dato»** (D-195.13).
- **EN-092** — MIENTRAS el paciente tenga **8 meses de edad o menos** —en meses
  cumplidos de la edad congelada (EN-008)—, el sistema DEBERÁ registrar los
  datos del **SIVAN**; y SI no los tiene, ENTONCES DEBERÁ rechazarlos con
  `PROGRAM_BLOCK_NOT_APPLICABLE`.
  > Bloque H, columnas 52 a 54, tabla `encounter_nutrition`. Tres preguntas,
  > todas 1 sí / 2 no (instructivo, pp. 54 y 55 del PDF):
  >
  > - **Madre en período de lactancia** — siempre.
  > - **Durante las últimas 24 horas recibió sólo leche materna** — sólo de
  >   **0 a 5 meses**.
  > - **Durante las últimas 24 horas consumió alimento sólido, semisólido o
  >   suave** — sólo de **6 a 8 meses**.
  >
  > Cada pregunta, obligatoria en su tramo y vacía fuera de él
  > (`trg_encounter_nutrition_applies`). La madre lactante **como paciente**
  > —el instructivo nombra también a las «madres en período de lactancia»— es
  > EN-260 (D-195.3).
- **EN-093** — CUANDO se administre una vacuna, el sistema DEBERÁ registrar
  **cuál**, **qué dosis** y, para las vacunas que lo piden, a **qué grupo de
  riesgo** pertenece el paciente **en esa dosis**; y SI el grupo de una dosis
  no es uno que su vacuna admite, o falta cuando lo pide, ENTONCES DEBERÁ
  rechazarlo con `VALIDATION_FAILED` sobre `doses`.
  > Bloque I, columnas 55 a 74, tabla `encounter_vaccination`: una fila por
  > atención con sus dosis, y **el grupo de riesgo dentro de cada dosis**
  > (`doses[].riskGroup`), no uno por atención. Es la recomendación de D-195.8
  > que el autor aceptó: en HL7 FHIR cada `Immunization` es una dosis y lleva
  > su propia `programEligibility`, y una trabajadora de salud que recibe dT
  > adulto («edades en riesgo») y HB adulto («personal de la salud») en la
  > misma visita se registra en una sola atención. La columna 74 del formulario
  > tiene un solo grupo: cuál lleva, o si la fila se parte, lo decide la
  > exportación (H9). Catálogos (instructivo, pp. 56 a 58 del PDF):
  >
  > - **Vacunas** — catálogo `VACCINE` y no enum (el esquema cambia por acuerdo
  >   ministerial y no debe costar una migración), con el **número de su
  >   columna** como código: 55 BCG · 56 HB0 · 57 rotavirus · 58 fIPV ·
  >   59 neumococo · 60 pentavalente · 61 SRP · 62 fiebre amarilla · 63 varicela ·
  >   64 bOPV · 65 DPT · 66 HPV · 67 dT adulto · 68 HB pediátrico · 69 SR ·
  >   70 HB adulto · 71 Dt pediátrico · 72 IPV · 73 influenza. Vigente en la
  >   fecha clínica y sin repetir en la atención. La numeración es la de la
  >   imagen del formulario (55 a 73, grupo en la 74), no la del texto («55 a la
  >   70»): **por confirmar con la plantilla de carga del distrito antes de H9**
  >   (D-195.12). La Tdap de la embarazada (esquema 2025) no tiene columna: se
  >   añade como release del catálogo cuando el distrito diga cómo se reporta, y
  >   hasta entonces va en la nota (D-195.6).
  > - **Dosis administradas** — 1 primera · 2 segunda · 3 tercera · 4 cuarta ·
  >   5 quinta · 6 sexta · **7 dosis única**.
  > - **Grupo de riesgo** — 1 edades en riesgo · 2 puérperas · 3 personal de la
  >   salud · 4 personas con enfermedades crónicas · 5 personas privadas de la
  >   libertad · 6 personas con discapacidad · 7 personas viviendo con VIH ·
  >   8 trabajadores/as sexuales · 9 viajero · 10 otros grupos de riesgo, y
  >   **embarazadas**, que los criterios nombran y el catálogo impreso no
  >   numera (D-195.1, confirmado en el instructivo; el código que use la
  >   herramienta del distrito, **por confirmar con la Dirección Distrital**).
  >
  > **Las reglas de coherencia del instructivo las hace cumplir la base**
  > (`trg_encounter_vaccination_valid`), dosis por dosis: dT adulto admite
  > _edades en riesgo_ y _embarazadas_; influenza, además, _puérperas_,
  > _personal de la salud_, _enfermedades crónicas_, _privados de libertad_ y
  > _discapacidad_; HB —el HB adulto, D-195.2— _personal de la salud_,
  > _privados de libertad_, _viviendo con VIH_, _trabajadores sexuales_ y
  > _otros_; SR y fiebre amarilla, _edades en riesgo_ y _viajeros_. En una dosis
  > de esas cinco vacunas el grupo es obligatorio; en las demás va vacío, como
  > en el sistema del ministerio. _Embarazadas_ y _puérperas_ no valen para un
  > hombre.
- **EN-094** — CUANDO se realice una prueba de VIH, el sistema DEBERÁ registrar
  el **motivo**, la **prueba de tamizaje** y su resultado, la **prueba de
  confirmación** y su resultado, la **vía de transmisión**, la **carga viral** y
  el **CD4**; y SI se registra la confirmación —o la vía de transmisión— sin un
  tamizaje reactivo, ENTONCES DEBERÁ rechazarlo con
  `CONFIRMATORY_TEST_WITHOUT_SCREENING`.
  > Bloque J, columnas 75 a 82, tabla `encounter_hiv_test`. Catálogos
  > (instructivo, pp. 59 a 61 del PDF):
  >
  > - **Motivo de la prueba** — 1 embarazada · 2 donación de sangre · 3 prueba
  >   voluntaria · 4 tuberculosis · 5 ITS · 6 sospecha clínica · 7 exposición
  >   ocupacional · 8 personas privadas de la libertad · 9 violencia sexual ·
  >   10 campaña · 11 extramural/comunitaria · 12 pareja de embarazada.
  > - **Dispositivos médicos empleados** (mismo catálogo para la primera y la
  >   segunda prueba) — 1 prueba rápida 3.ª generación · 2 prueba rápida 4.ª
  >   generación · 3 ELISA · 4 CLIA · 5 carga viral · 6 inmunofluorescencia ·
  >   7 NAT.
  > - **Resultado** — reactiva · no reactiva.
  > - **Vías de transmisión** — 1 relaciones sexuales · 2 transfusión de sangre o
  >   trasplante de órganos · 3 uso de drogas intravenosas · 4 materno infantil.
  > - **Carga viral** (copias/mL) y **CD4** (células/mm³) — enteros no negativos,
  >   optativos.
  >
  > _«Si el resultado de la primera prueba es reactiva, el usuario debe
  > realizarse una segunda prueba de confirmación»_: dispositivo y resultado de
  > la segunda van juntos y sólo con la primera reactiva
  > (`encounter_hiv_test_confirmation_needs_reactive`). Y la vía de transmisión
  > —«por la cual el usuario se contagió»— no se registra con la segunda prueba
  > no reactiva (`encounter_hiv_test_route_needs_infection`); con ella reactiva
  > o todavía sin resultado, sí, como el ejemplo del instructivo.
  >
  > **La carga viral y el CD4 se admiten con cualquier resultado**, también con
  > la primera prueba no reactiva (D-195.11): la GPC de VIH del MSP (2019) manda
  > carga viral «en el caso de sospecha de infección retroviral aguda, y
  > resultado indeterminado», que es cuando la prueba rápida sale no reactiva, y
  > en el recién nacido expuesto el diagnóstico es la carga viral; el CD4 no
  > diagnostica y basta con no bloquearlo. **Por confirmar con un clínico.**
- **EN-095** — El bloque de VIH DEBERÁ tener el **mismo régimen de acceso** que
  el tamizaje de violencia (EN-072), y NO DEBERÁ viajar en ningún listado, mensaje
  de error ni log.
  > REQ-115 nombra los tres datos que exigen control adicional: **VIH, salud mental
  > y violencia**. Dos de los tres son de este módulo. Que se resuelvan con el
  > mismo mecanismo —omisión al leer, rechazo al escribir, permiso que no nombra el
  > dato— es lo que evita tener dos regímenes distintos que alguien tenga que
  > recordar. Construido así: `GET /encounters/:id/programs/restricted` con
  > `record:read` y, sin `record:protected` en la sede, `200 {}`; el `PUT` con
  > las dos llaves; una fila de `access_audit` (`encounter_restricted_program`)
  > **en la misma transacción** que la lectura o la escritura; las versiones
  > anteriores en `encounter_hiv_test_version`, **fuera** de `record_version`
  > (que la exportación al titular lee, como D-188 §3); y la ruta nombra la
  > sección, no el contenido. Que la ruta y la bitácora digan que la atención
  > tiene sección restringida es un **riesgo aceptado** (D-195.10): no llevan
  > nombre ni resultado, sólo identificadores, y sólo administración las lee
  > (A.M. 5216, art. 13).
- **EN-096** — MIENTRAS la población de la atención lo alcance, el sistema
  DEBERÁ registrar si se **prescribieron suplementos**: hierro, multivitaminas
  y minerales en polvo (chispas), vitamina A, hierro en jarabe, y hierro con
  ácido fólico, cada uno sí o no y optativo; y SI se registra uno fuera de su
  población, ENTONCES DEBERÁ rechazarlo con `PROGRAM_BLOCK_NOT_APPLICABLE`.
  > Columnas 105 a 108, todas 1 sí / 2 no, tabla `encounter_supplement`, con las
  > poblaciones del instructivo (pp. 67 y 68, leídas el 09-10-2026), sobre la
  > **edad congelada** de la atención en meses cumplidos (EN-008):
  >
  > - **Chispas** — de **6 a 24 meses**.
  > - **Vitamina A** — de **6 a 59 meses**.
  > - **Hierro en jarabe** — de **24 a 59 meses**.
  > - **Hierro con ácido fólico** — mujeres **embarazadas** (el registro de la
  >   ficha en la fecha clínica, la regla de EN-090) y **lactantes** (la
  >   respuesta de EN-260 en la misma atención): la lactancia se pregunta una
  >   vez y la leen los dos bloques (D-195.3, D-198.2).
  >
  > Fuera de su población cada casilla va vacía
  > (`trg_encounter_supplement_applies`), y la lactancia de la mujer no pasa a
  > «no» con el hierro con ácido fólico registrado y sin embarazo
  > (`encounter_nutrition_supplement_depends`): primero se quita el
  > suplemento. **Límite:** el embarazo corregido en la ficha después no se
  > comprueba aquí —`patients` no toca la atención—; la pantalla dice que la
  > casilla ya no corresponde y la quita al guardar, y la exportación (H9)
  > la valida otra vez (EN-113, D-202.3). La lactante fuera de 10 a 49 años
  > se pregunta si la ficha tiene un embarazo terminado hace tres meses o
  > menos (EN-260, D-202.1); los 24 meses, en D-202.2. **No es la receta**: la receta es
  > `prescription` y lleva dosis, vía y frecuencia; estas cuatro casillas dicen
  > si se prescribió, y la pantalla las **propone** desde ella (EN-262). Quien
  > registra es quien prescribe: `record:write`. Se corrige en su sitio con la
  > atención abierta o suspendida, versionada en `record_version` (EN-249).
- **EN-097** — El sistema NO DEBERÁ exigir ningún bloque de programa a una
  atención cuya población no lo alcanza.
  > Es la regla general del instructivo: _«cuando la información solicitada no
  > aplique a la atención, el profesional debe dejar el espacio en blanco, excepto
  > en las variables cuyos catálogos tengan la categoría "0. No aplica"»_. Se
  > escribe como requisito porque el fallo contrario —exigir el bloque obstétrico a
  > todo el mundo— es el que produce pantallas que el personal aprende a rellenar
  > con cualquier cosa.
- **EN-098** — El bloque de VIH y el tamizaje de violencia NO DEBERÁN aparecer en
  la respuesta de listado de atenciones bajo ninguna combinación de permisos.
  > Ni siquiera con la segunda llave. Un listado es una superficie que se pagina,
  > se exporta y se copia; los dos datos se leen **en la atención**, de una en una y
  > con su fila de bitácora (EN-075). Es la misma línea que AG-072 traza para la
  > agenda: listar no audita por fila, y por eso listar tampoco puede llevar lo que
  > exige auditoría.
- **EN-249** — MIENTRAS la atención esté abierta o suspendida, el sistema
  DEBERÁ dejar **corregir en su sitio** cada bloque de programa (G, H, I y J)
  guardando la versión anterior con quién y cuándo la sustituyó; y SI la
  atención ya no admite contenido nuevo, o alguien intenta borrar un bloque,
  ENTONCES DEBERÁ rechazarlo.
  > Corregir es editar (D-127): G, H e I archivan la fila entera en
  > `record_version` con `record_version_archive` y se declaran en
  > `VERSIONED_TABLES`; J, en su propia tabla de versiones, fuera del alcance de
  > la exportación (EN-095). La guarda de estado y el rechazo del `DELETE` son
  > disparadores (`*_guard`), como el del tamizaje; tras el alta no se corrigen,
  > como el CEO-D (EN-052).
- **EN-260** — MIENTRAS la atención sea de una **mujer de 10 a 49 años** —sexo
  femenino y edad congelada (EN-008)— **o de una mujer de cualquier edad cuya
  ficha tenga un embarazo terminado hace tres meses o menos** —el registro
  PREGNANT con `ends_on` antes de la fecha clínica y no antes de tres meses
  de calendario—, el sistema DEBERÁ ofrecer, optativa y
  sin exigirla, la pregunta **«¿está en período de lactancia?»** y guardarla
  como la columna 52 de su fila; y SI se registra fuera de esa población (y
  fuera de la del lactante, EN-092), o con las preguntas del lactante,
  ENTONCES DEBERÁ rechazarlo con `PROGRAM_BLOCK_NOT_APPLICABLE`.
  > D-195.3, aceptada el 09-10-2026 con la investigación: el instructivo dirige
  > el bloque H a «usuarios menores o iguales a 8 meses de edad y madres en
  > período de lactancia» y pide la columna 52 «cuando el profesional de salud
  > pregunte a la madre si se encuentra o no en período de lactancia». La
  > respuesta vive en `encounter_nutrition.mother_breastfeeding` —la misma
  > columna 52—, con las dos preguntas del lactante vacías; de 10 a 49 años es
  > la edad fértil del MSP. Un dato en un sitio: la lee también el hierro con
  > ácido fólico (EN-096). Sin responder no hay fila: nada la exige (EN-097).
  >
  > **D-202.1, aceptada por el autor el 10-10-2026** con la investigación: el
  > MSP da el hierro con ácido fólico a la lactante «hasta los tres meses
  > post-parto», sin edad (_Directrices de consejería para la suplementación
  > con micronutrientes_, 2023); se mantiene el tramo de 10 a 49 y se pregunta
  > además a la puérpera de cualquier edad. «Terminado hace tres meses o
  > menos»: `ends_on` —el fin del embarazo, o la fecha probable de parto que
  > ya pasó— en `[fecha clínica − 3 meses, fecha clínica)`, extremos según
  > ese intervalo, también de una ficha absorbida, como `encounter_is_pregnant`.
  > La base lo dice en `encounter_asks_lactation` (de `encounter_nutrition_applies`
  > y de `encounter_is_lactating`, migración `20261011110000`), sólo con edad
  > congelada, y la lactante de 0 a 8 meses conserva sus preguntas aunque una
  > ficha absorbida traiga un embarazo (la puérpera, de 1 año en adelante).
  > **Límites:** el embarazo se lee en vivo, como el bloque G, así que corregido
  > en la ficha después deja la respuesta guardada fuera de su población —la
  > exportación la revalida (EN-113)—; y un registro PREGNANT cerrado por error
  > cuenta como puerperio tres meses: la pregunta es optativa y sólo abre el
  > hierro con ácido fólico si responde «sí». **Por confirmar fuera:** un
  > clínico, con el puerperio que cuenta tras una pérdida o un registro erróneo.
- **EN-261** — CUANDO quien no tiene `record:protected` en la sede guarde las
  vacunas de una atención que ya lleva un **HB adulto**, el sistema DEBERÁ
  **conservar el grupo de riesgo guardado** de esa dosis si la reenvía sin
  cambiarla —misma dosis y grupo vacío, el que se le mostró—; y SI la quita, le
  cambia la dosis, le pone un grupo o añade un HB adulto nuevo, ENTONCES DEBERÁ
  rechazarlo con `PROTECTED_SECTION_REQUIRED` sin tocar nada.
  > D-195.9, aceptada el 09-10-2026. El HB adulto ya lo ve todo el que lee las
  > vacunas —sólo su grupo, que puede decir «vive con VIH», es dato protegido
  > (REQ-115)—, así que conservarlo no es un oráculo. Lo que se gana: enfermería
  > registra otra vacuna en esa atención sin pedir la llave, y la pantalla le
  > ofrece «Editar» con el HB adulto fijo. Registrar un HB adulto con grupo de
  > riesgo sigue pidiendo la llave: que la clínica la conceda a quien vacuna con
  > HB adulto a grupos de riesgo. Se decide bajo el bloqueo de la atención,
  > contra la fila como está.
- **EN-262** — CUANDO se abra la pestaña de programas, el sistema DEBERÁ
  **proponer** cada suplemento de EN-096 que la población alcance —«Sí» si
  una receta de la atención, emitida o en borrador, lleva un medicamento del
  CNMB que cuenta para esa casilla, y «No» si no—, y DEBERÁ dejar que quien
  registra lo corrija antes de guardar; la propuesta NO DEBERÁ impedir
  registrar «Sí» sin receta.
  > D-198.2, aceptada el 09-10-2026: propuesta Sí/No desde la receta que el
  > médico corrige con un toque, porque el MSP entrega estos suplementos por
  > programa, muchas veces sin la receta de la clínica. Qué cuenta para cada
  > casilla, por código del CNMB (y forma, en el jarabe):
  >
  > - **Chispas** — `B03AE04` hierro, multivitaminas y minerales (polvo).
  > - **Vitamina A** — `A11CA01` retinol, cualquier presentación.
  > - **Hierro en jarabe** — `B03AA07` sulfato ferroso en forma líquida
  >   (suspensión, jarabe, solución o gotas orales), no en tableta.
  > - **Hierro con ácido fólico** — `B03AD` sales de hierro + ácido fólico.
  >
  > **Por confirmar con un clínico** qué presentaciones cuentan; cambiarlo es
  > una línea de una lista (`SUPPLEMENT_MEDICINES`). No cuentan la receta
  > anulada ni la descartada. Lo propuesto no se guarda solo: la casilla se
  > guarda cuando quien prescribe la confirma; lo que la exportación (H9) haga
  > con una atención sin confirmar es suyo.
- **EN-099** — El sistema DEBERÁ registrar en **cada atención** los **grupos
  prioritarios** y los **grupos en situación de vulnerabilidad** que el paciente
  tenía ese día, hasta **tres de cada uno**.
  > **Falta esquema.** Es además el hallazgo que más cambia lo que había que
  > construir.
  > `encounter_priority_group` existe y apunta a `catalog_concept`, pero **el
  > catálogo al que apuntaría no existe**: `catalogSystemSchema` enumera diez
  > sistemas —`CIE10`, `CNMB`, `TARIFF`, `DPA`, `ETHNICITY`, `NATIONALITY`,
  > `GENDER_IDENTITY`, `COUNTRY`, `SEXUAL_ORIENTATION`, `PEOPLE`— y **ninguno es de
  > grupos**. Hoy esa tabla no se puede poblar.
  >
  > **Y no son los diez del artículo 35 que `patients` enumera en PA-034.** El
  > catálogo del RDACAA (instructivo, p. 47) tiene **catorce** y no coincide:
  >
  > 1 embarazadas · 2 personas con discapacidad · 3 personas por desastres
  > naturales · 4 personas por desastres antropogénicos · 5 enfermedades
  > catastróficas y raras · 6 maltrato infantil · 7 personas privadas de la
  > libertad · 8 víctimas de violencia **física** · 9 víctimas de violencia
  > **psicológica** · 10 víctimas de violencia **sexual** · 11 trabajador/a
  > sexual\* · 12 expuesto perinatal\* · 13 planificación familiar\* · 14 HSH\*.
  >
  > El propio instructivo marca con asterisco los cuatro últimos: _«estos grupos no
  > constan en el Art. 35 de la Constitución Ecuatoriana; sin embargo, se incluyó
  > con la finalidad de contar con información»_. Y las diferencias con PA-034 son
  > estructurales, no de redacción: el RDACAA **no** lista adultos mayores ni niños
  > y adolescentes —los deriva de la edad, igual que PA-035—, **parte** las
  > víctimas de violencia en tres, y **añade** cuatro categorías que la Constitución
  > no tiene y que son datos de categoría especial de los más sensibles que existen.
  >
  > **Consecuencia: son dos listas y hay que mantener las dos.** La de `patients` es
  > **código** y gobierna ramas del sistema —quién caduca solo, quién exige segunda
  > llave, cómo se ordena la lista de espera— y esa decisión está razonada en
  > PA-033. La del RDACAA es **catálogo** y sólo sirve para llenar una casilla. La
  > correspondencia entre ambas es un mapeo de la exportación, y **no es
  > uno-a-uno**: `DOMESTIC_OR_SEXUAL_VIOLENCE_VICTIM` se abre en tres códigos y
  > cuatro códigos del ministerio no tienen origen en la ficha. **Esto es trabajo
  > que nadie había visto.**
  >
  > **Y los grupos vulnerables no existen en ninguna parte del sistema.** Son
  > **dieciséis** (instructivo, p. 47), columnas 32 a 34, y son otra lista, no un
  > subconjunto: 1 niños menores de 2 años con desnutrición aguda · 2 embarazo de
  > alto riesgo · 3 enfermedades crónicas descompensadas · 4 personas con
  > discapacidad con morbilidad asociada o en abandono · 5 alcoholismo o consumo de
  > drogas · 6 habitante de calle · 7 inmunosupresión · 8 previamente tratado con
  > drogas antituberculosis · 9 personas con riesgo genético · 10 movilidad humana ·
  > 11 personas con intentos autolíticos · 12 personas con VIH · 13 personas con
  > tuberculosis · 14 riesgo laboral o contacto con enfermedades crónicas
  > transmisibles · 15 contacto con pacientes TB resistente · 16 comorbilidad.
  >
  > El instructivo los define como _«personas que aparte de pertenecer a un grupo
  > prioritario presentan condiciones particulares debilitantes o de riesgo… tienen
  > la más alta prioridad para la atención»_. Al menos cinco de los dieciséis —VIH,
  > intentos autolíticos, tuberculosis, drogas, TB resistente— **exigen el régimen
  > de EN-072**, y por eso este requisito está en H7 y no en H1: registrarlos sin
  > ese régimen sería peor que no tenerlos.

## 8. Referencia, contrarreferencia, derivación e interconsulta

- **EN-100** — El sistema DEBERÁ registrar las **cuatro** direcciones del
  subsistema: **1 referencia**, **2 contrarreferencia**, **3 derivación** y
  **4 referencia inversa**.
  > **Falta esquema.** `ReferralDirection` tiene **tres** valores —`REFERRAL`,
  > `DERIVATION`, `COUNTER_REFERRAL`— y falta la **referencia inversa** (columna
  > 109, instructivo p. 69). No es un sinónimo de ninguna de las otras tres: la
  > **Norma Técnica del Subsistema de Referencia, Derivación, Contrarreferencia,
  > Referencia Inversa y Transferencia del Sistema Nacional de Salud (2014)**,
  > citada por el instructivo, la define como _«cuando un usuario se autorrefiere
  > al servicio de emergencia de un establecimiento de segundo o tercer nivel, en
  > el que debe ser atendido… y de ninguna manera se negará la asistencia sanitaria
  > por no tener una referencia»_.
  >
  > Las cuatro, con la definición de la misma norma:
  >
  > | Código | Dirección          | Qué es                                                                                                                           |
  > | ------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
  > | 1      | Referencia         | Envío a un establecimiento de **mayor o igual** complejidad porque la capacidad instalada no resuelve el problema                |
  > | 2      | Contrarreferencia  | **Obligatorio**: el usuario referido **vuelve** al establecimiento de menor nivel con la información de lo que se le hizo        |
  > | 3      | Derivación         | Envío a un prestador **externo** —de la Red Pública o de la complementaria— del mismo o mayor nivel, **con autorización previa** |
  > | 4      | Referencia inversa | El usuario **se autorrefiere** a la emergencia de un nivel superior                                                              |
  >
  > Sin el cuarto valor, la referencia inversa se registraría como referencia y el
  > reporte diría que esta clínica envió a un paciente que en realidad se presentó
  > por su cuenta.
  >
  > **Construido (08-10-2026):** `REVERSE_REFERRAL` en `referral_direction`. Se
  > emite con `POST /encounters/:id/referrals`, que exige `record:sign` en la
  > sede y una atención viva (EN-130): `trg_referral_guard` rechaza además la
  > fila en una atención terminada y con un paciente que no es el de su
  > atención.
- **EN-101** — El sistema DEBERÁ registrar el establecimiento de destino por su
  **código único del MSP**.
  > `destination_msp_unicode` es texto y **no** una clave foránea, a propósito: el
  > destino está normalmente fuera de esta clínica. El instructivo lo llama
  > «UNICÓDIGO» y da el ejemplo `05176` para el Hospital General de Chone. Va con
  > `destination_name` para que un código que ya no exista siga siendo legible,
  > mismo criterio que la instantánea del diagnóstico.
  >
  > **Garantía de la base (08-10-2026):** `referral_destination_stated` exige
  > código y nombre en la referencia, la derivación y la referencia inversa —la
  > contrarreferencia vuelve a quien refirió y no lo pide—, y
  > `referral_destination_code_format` que el código sea sólo dígitos. La
  > especialidad de destino apunta a `specialty`, el catálogo MSP de la clínica
  > (REQ-149), y no a `catalog_concept`, que nadie usaba.
- **EN-102** — Una **contrarreferencia** DEBERÁ responder a una referencia
  concreta, y una referencia DEBERÁ tener **como máximo una** respuesta.
  > **Garantía de la base:** `referral_thread_coherence` y
  > `referral_one_live_response`. Es una sola tabla con dirección y no dos tablas,
  > porque la contrarreferencia **es la respuesta** a la referencia y pertenece al
  > mismo hilo: separarlas obliga a reconstruir la conversación con una consulta
  > que alguien tiene que acordarse de escribir.
  >
  > **Precisado el 08-10-2026.** «Como máximo una» cuenta las respuestas **vivas**:
  > el `@unique` pasó a un único parcial que ignora las anuladas, porque una
  > contrarreferencia registrada por error y anulada (EN-107) no puede dejar la
  > referencia sin respuesta posible. `trg_referral_guard` exige además que lo
  > respondido sea una **referencia o una derivación** —la norma define la
  > contrarreferencia como el retorno del usuario «referido o derivado» (D-191
  > §5)—, del mismo paciente o de una ficha unificada con la suya (PA-055), y no
  > anulada; y rechaza anular una referencia que tiene respuesta viva. La
  > contrarreferencia responde a una referencia **emitida aquí**: registrar las
  > que otro establecimiento envía es D-191 §1. Todo llega como
  > `COUNTER_REFERRAL_WITHOUT_REFERRAL` (422); una referencia de otra sede es
  > `REFERRAL_NOT_FOUND` (404), como cualquier otra que no existe (EN-121).
  > **Anular y responder a la vez** (revisión clínica, 08-10-2026): la
  > contrarreferencia toma la referencia `FOR SHARE`, que choca con el UPDATE
  > que la anula; gana la respuesta y la anulación se rechaza al verla.
- **EN-103** — El sistema DEBERÁ registrar si la atención **solicitó** o
  **recibió** una interconsulta.
  > **Falta esquema.** Columna 111 del formulario: **1 interconsulta solicitada ·
  > 2 interconsulta recibida**. `Interconsultation` modela la solicitud y su
  > respuesta —`requested_by_id`, `responded_by_id`, `status`— pero **no distingue
  > cuál de los dos papeles juega esta atención**, que es lo que el formulario pide:
  > el médico que responde la interconsulta también registra su atención, y hoy
  > saldría en blanco.
  >
  > **Construido (08-10-2026):** `interconsultation.role` (`REQUESTED`,
  > `RECEIVED`). La **solicitada** guarda quién la pide, la especialidad, el
  > motivo y la pregunta, y nace `REQUESTED`. La **recibida** se registra al
  > contestarla: quién la pidió como texto —suele venir de otro servicio o de
  > fuera—, el motivo y la respuesta escrita, y nace `ANSWERED` con quien
  > responde. `interconsultation_role_shape` lo impone en la base, y
  > `trg_interconsultation_guard` que lo pedido —motivo y cuadro— no cambie y
  > la respuesta se escriba una sola vez.
- **EN-104** — CUANDO se emita una referencia o una contrarreferencia, el sistema
  DEBERÁ generar la nota clínica del **formulario 053** —numeración antigua
  011—, y CUANDO se solicite una interconsulta, la del **formulario 007**.
  > Los dos códigos ya están previstos en el comentario de `clinical_note.form_code`
  > (EN-021). Es lo que hace que el documento que sale por la impresora sea el que
  > la norma nombra y no un PDF que este sistema inventó.
  >
  > **Construido (08-10-2026).** El 053 se escribe para las **cuatro**
  > direcciones —el formulario es «referencia, derivación, contrarreferencia y
  > referencia inversa»—, y el 007 para la interconsulta **solicitada**: la
  > recibida la documenta el 002 de quien la contesta. La nota nace **firmada**
  > en la misma transacción que la fila, con su huella (EN-027) y lo emitido más
  > los diagnósticos del momento, y la fila la nombra en `clinical_note_id`
  > (único). `053` y `007` están en el registro de formularios marcados como
  > **de su propio acto**: la ruta de notas no los abre, no los enmienda y no
  > los retracta —se corrigen anulando la referencia, que pasa su nota a
  > `ENTERED_IN_ERROR`—. `trg_clinical_note_act_form_follows_its_act` rechaza
  > retirar un 053 o 007 cuyo acto sigue vivo. Lo que imprime cada formulario
  > frente al Anexo 1 está en D-191 §6.
- **EN-243** — CUANDO se pida el formulario 053 o 007 de una referencia o una
  interconsulta, el sistema DEBERÁ componerlo en PDF/A desde su nota firmada,
  con la identidad de la clínica y el sello de quien la firmó, DEBERÁ dejar
  constancia del acceso antes de servirlo, y NO DEBERÁ servirlo fuera del
  alcance de sedes de quien lo pide.
  > `GET /documents/clinical-forms/:noteId` con `record:read`, clase
  > `CLINICAL_FORM`. **Se compone al pedirlo y no se archiva**, como el resumen
  > de la atención (DOC-111): lo que imprime es una nota firmada e inmutable con
  > su huella, así que dos descargas dicen lo mismo. Usa la plantilla del
  > resumen y no lleva código de verificación; archivarlo con QR es D-191 §4.
  > Una nota anulada se sirve con «ANULADA» en el título: el papel ya entregado
  > tiene que poder reconocerse.
- **EN-105** — CUANDO la condición de egreso de una atención sea **referido**, el
  sistema DEBERÁ exigir la referencia correspondiente.
  > EN-009 declara `REFERRED` como condición de egreso. Sin este requisito, la
  > condición de egreso dice que se refirió al paciente y no hay ningún documento
  > que diga a dónde: el reporte cuenta una referencia que no existe y el paciente
  > sale por la puerta sin papel.
  >
  > **Construido (08-10-2026).** «La correspondiente» es una referencia, una
  > derivación o una referencia inversa **viva de la misma atención** (D-191 §2).
  > Lo dice la firma bajo el candado de la atención
  > (`REFERRAL_REQUIRED_ON_DISCHARGE`, 422, campo `dischargeCondition`) y lo
  > garantiza la base: `trg_encounter_referred_needs_referral`, diferido, sobre
  > `encounter`, y `trg_referral_guard`, que rechaza anular la última referencia
  > de una atención que salió «referida».
- **EN-106** — El sistema DEBERÁ registrar el **motivo** de toda referencia,
  derivación e interconsulta.
  > `reason` es `NOT NULL` en las dos tablas. Es lo que el establecimiento de
  > destino lee antes de decidir si acepta.
- **EN-107** — El sistema DEBERÁ conservar toda referencia e interconsulta
  emitida y NO DEBERÁ permitir borrarlas; una emitida por error DEBERÁ anularse
  dejando constancia.
  > `ReferralStatus` tiene `ISSUED`, `ACCEPTED`, `REJECTED`, `COMPLETED` y
  > `EXPIRED`, e `InterconsultationStatus` tiene `CANCELLED`.
  >
  > **Construido (08-10-2026, D-103 §3).** `CANCELLED` en `referral_status`, y en
  > las dos tablas `cancelled_at`, `cancelled_by_id` y `cancellation_reason`,
  > todos o ninguno (`*_cancellation_complete`). Se anula con
  > `POST …/referrals/:id/cancel` (`record:sign`) o `…/interconsultations/:id/cancel`
  > (`record:write`), también tras el alta: es corregir lo emitido, no contenido
  > nuevo. `trg_referral_guard` y `trg_interconsultation_guard` sólo dejan
  > cambiar la fila para anularla, y rechazan `DELETE` y `TRUNCATE`.

## 9. La exportación mensual (REQ-028)

- **EN-110** — El sistema DEBERÁ componer, para un periodo y una sede, **una fila
  por atención** con los datos de los once bloques del formulario.
  > La generación del archivo es del módulo `reporting`. Lo que este módulo declara
  > —y es lo que importa hoy— es que **el dato exista en la atención**: las ocho
  > entregas anteriores son exactamente eso.
- **EN-111** — CUANDO una atención se incluya en un envío, el sistema DEBERÁ
  marcarla como reportada con el instante del envío, y una atención NO DEBERÁ
  incluirse dos veces en envíos distintos.
  > `encounter.reported_at` existe, con el índice parcial `encounter_pending_report`
  > sobre `(site_id, started_at) WHERE reported_at IS NULL`: las atenciones **salen
  > del índice** al reportarse, así que la lista de pendientes se mantiene pequeña
  > y en caché por construcción.
- **EN-112** — El sistema DEBERÁ producir el archivo en el formato que exija la
  Dirección Distrital.
  > **[NECESITA ACLARACIÓN]** — **¿RDACAA 2.0 o PRAS, y con qué layout exacto?**
  > Registrada como **D-045** el 19-08-2026.
  >
  > Es el **bloqueante externo #4** y sigue abierto. Lo verificado: el instructivo que
  > este documento usa es el del **formulario físico** SNS-MSP / Form. 504 / 2019,
  > que el propio MSP describe como _«información similar al aplicativo RDACAA
  > v. 2.0»_ — **similar, no idéntica**, y eso es exactamente lo que no se puede
  > adivinar. El PRAS (Plataforma de Registro de Atenciones en Salud) es su sucesor
  > y no se ha localizado su especificación.
  >
  > **Qué hay que preguntar a la Dirección Distrital, en concreto:**
  >
  > 1. ¿Se sigue recibiendo RDACAA 2.0 o ya se exige PRAS?
  > 2. ¿En qué formato —archivo plano, carga en el aplicativo offline, servicio web—
  >    y con qué periodicidad y plazo?
  > 3. ¿Cuál es el **layout de campos** con sus longitudes y códigos, que es lo
  >    único que no se puede deducir del formulario en papel?
  > 4. ¿Los catálogos vigentes son los de 2019 o se reeditaron?
  >
  > **Recomendación mientras tanto: capturar el dato y no construir el archivo.**
  > Es lo que fija el orden de las nueve entregas. Un exportador escrito contra el
  > formato equivocado se tira entero y cuesta una semana; una atención de hace
  > seis meses a la que le falta un campo no se arregla nunca. **Consecuencia de no
  > resolverlo:** la clínica sigue reportando a mano, que es lo que hace hoy, y el
  > sistema no está incumpliendo nada nuevo.
- **EN-113** — La fila de una atención DEBERÁ componerse con los datos que eran
  ciertos **en la fecha de la atención**, no con los de hoy.
  > La edad la congela EN-008; el diagnóstico, su código y su descripción, EN-041;
  > el importe del procedimiento, EN-051. Lo que **no** está congelado es la ficha
  > del paciente —etnia, residencia, sexo—, y ahí la resolución es la contraria y es
  > correcta: si admisión corrige una parroquia mal tecleada, la fila del mes que
  > viene sale bien. Lo que este requisito prohíbe es **recalcular lo que sí se
  > congeló**, que es SC-018.
  >
  > **Las columnas 52 y 108 se vuelven a validar (D-202.3, aceptada por el
  > autor el 10-10-2026):** la exportación DEBERÁ comprobar el hierro con ácido
  > fólico registrado, y la lactancia de la mujer (columna 52 de su propia
  > fila, EN-260), contra la población **del día de la atención tal como la
  > ficha la dice al exportar** —embarazo ese día, mujer de 10 a 49 o
  > puérpera— y, SI ya no la alcanza (el embarazo se corrigió en la ficha
  > después de guardarla), ENTONCES DEBERÁ dejar esa columna **en blanco** y
  > nombrarla en los avisos de la exportación, como hace con lo que falta
  > (EN-115). Se escribe aquí porque `patients` no puede tocar la atención y
  > la casilla guardada no se reescribe.
- **EN-114** — La exportación DEBERÁ reducir el sexo del paciente al catálogo del
  formulario y aplicar la condición del ministerio de que **«intersexual» sólo se
  registra en menores de un año**, evaluada con la **edad de la atención**.
  > **Es el sitio que PA-005 dejó anotado y no construido**, y lo dijo con estas
  > palabras: _«dónde vive entonces, si el ministerio lo exige: en la capa de
  > exportación… la fila del RDACAA se compone con la edad del día de la atención
  > que se reporta, no con la de hoy, así que allí la condición se puede evaluar sin
  > que caduque»_. Aquí está esa capa. Un neonato intersexual atendido en marzo
  > sigue teniendo menos de un año en la fila de marzo para siempre.
- **EN-115** — La exportación DEBERÁ llevar el documento del paciente, su sexo,
  su autoidentificación étnica, su nacionalidad, su residencia por parroquia DPA y
  su edad (REQ-022), y SI alguno falta, ENTONCES DEBERÁ nombrarlo antes de
  generar el archivo.
  > `patients` ya sabe decir qué le falta a una ficha (`rdacaaMissingFields`,
  > PA-032, con la condición de D-037). Lo que falta es usarlo **antes de exportar**
  > y no después de que la Dirección Distrital devuelva el archivo. D-028 decidió
  > que estos campos son opcionales al alta y obligatorios **al cerrar la primera
  > atención**; este requisito es la segunda mitad de esa decisión.
- **EN-116** — La exportación NO DEBERÁ incluir el resultado del tamizaje de
  violencia ni los datos del bloque de VIH salvo en las columnas que el formulario
  reserva para ellos.
  > Es obvio y por eso se escribe: el camino corto para depurar un exportador es
  > volcar la atención entera a un CSV, y ese CSV acaba en el correo de alguien.
  > Las columnas 35 a 38 y 75 a 82 son las únicas donde esos datos salen del
  > sistema.

## 10. Autorización, alcance y bitácora (REQ-110, REQ-111, REQ-116, REQ-118)

- **EN-120** — Toda ruta de este módulo DEBERÁ declarar su permiso, y una ruta sin
  declaración DEBERÁ rechazarse.
  > Cerrado por defecto (REQ-118, ADR-007). `route-authorisation.spec.ts` recorre
  > las rutas que NestJS registró **de verdad** y falla si alguna no lo declara,
  > nombra un permiso inexistente o amplía la superficie pública.
- **EN-121** — El alcance por **sede** DEBERÁ comprobarse además del rol, y una
  atención de una sede fuera del alcance de quien pregunta DEBERÁ responder
  `SITE_SCOPE_DENIED`.
  > `encounter.site_id` existe y es `NOT NULL`. Es la misma comprobación que
  > `agenda` hace sobre `agenda_entry`, y la trampa conocida es D-023: el guard
  > tiene que mirar la sede **de la fila**, no la que viaje en el cuerpo.
- **EN-122** — CUANDO se abra una atención o se lea su contenido clínico, el
  sistema DEBERÁ escribir una fila de bitácora con quién, cuándo, desde qué IP y
  sobre qué ficha (REQ-110).
- **EN-123** — El sistema NO DEBERÁ escribir una fila de bitácora por cada
  atención devuelta en un listado o una búsqueda (REQ-111).
  > AG-072 y PA-023 ya trazan la línea y aquí es la misma: registrar cada fila de
  > cada listado entierra los accesos que importan. Se audita **abrir**, no
  > **listar**.
- **EN-124** — Ninguna respuesta de error ni ningún registro de log DEBERÁ
  contener el nombre del paciente, su documento, su motivo de consulta, un código
  CIE-10 suyo ni ningún otro dato clínico (REQ-116).
  > Es SC-016 y es más estricto aquí que en cualquier otro módulo: en `agenda` el
  > dato que se filtra es una hora; aquí es un diagnóstico. **Nunca se interpolan
  > variables en una llamada de log**: el logger poda PHI por lista blanca y falla
  > cerrado, e interpolar la esquiva.
- **EN-125** — Los mensajes que lee el usuario DEBERÁN estar en español y decir
  **qué hacer** (REQ-163, ADR-005).
  > «Esa nota ya está firmada; para corregirla, enmiéndela indicando el motivo», no
  > «insufficient_privilege on clinical_note».

## 11. El estado de la atención (D-A-008, D-A-010)

_Hoy `encounter` **no tiene columna de estado**: el estado es implícito en
`ended_at IS NULL`. Con dos estados eso funciona; con cinco, no. Esta sección lo
hace explícito, y la §12 ata cada transición a un hecho documentado._

- **EN-126** — La atención DEBERÁ llevar un **estado explícito** con los cinco
  estados del flujo —`OPEN`, `ON_HOLD`, `DISCONTINUED`, `DISCHARGED`,
  `COMPLETED`— y el sistema NO DEBERÁ derivar el estado de que el instante de
  cierre esté vacío.
  > **Garantía de la base:** `encounter.status` (`EncounterStatus`) y
  > `encounter_status_matches_ended_at`, que obliga a que la columna y `ended_at`
  > **no puedan discrepar nunca** en ninguna de las dos direcciones. Sin esa
  > comprobación, la columna sería una segunda fuente de verdad que se separa de
  > la primera el día que alguien escriba una y no la otra.
  >
  > `ended_at IS NULL` distinguía dos cosas —abierta y cerrada— y **no puede
  > distinguir cinco**: una atención sin `ended_at` puede ser una que sigue en
  > curso, una que el paciente dejó a medias para volver, y una que ya tiene alta
  > clínica y espera a que caja cobre. Las tres exigen acciones distintas de
  > personas distintas.
  >
  > **El enum lleva un sexto valor que no es un estado del flujo:**
  > `ENTERED_IN_ERROR`, la atención **anulada** de EN-018 — la que se abrió sobre
  > la ficha equivocada y no debió existir. Se enumera aquí para que nadie lo
  > cuente entre los cinco: no es un desenlace, es la negación del registro, y por
  > eso está exento de condición de egreso.
  >
  > **Es un `enum` y no un catálogo**, y es la excepción que el principio rector
  > de `DECISIONES-TOMADAS-POR-EL-AGENTE.md` deja escrita: los estados de la
  > atención son de lo que **la norma fija y cuyo cambio obligaría a migrar
  > histórico**. Añadir un sexto estado no es configurar la instalación: es
  > cambiar qué significa una fila de `encounter` para todas las anteriores.
  >
  > **Y no es el estado de la cita.** `AgendaStatus` dice qué pasó con el
  > compromiso —reservada, confirmada, anulada, `NO_SHOW`,
  > `LEFT_WITHOUT_BEING_SEEN`—; esto dice qué pasa con el acto clínico. Una cita
  > `CHECKED_IN` puede tener una atención `ON_HOLD`, y las dos frases son verdad.
- **EN-127** — CUANDO se abra una atención, el sistema DEBERÁ dejarla en `OPEN`.
  > Es el único estado inicial. No hay «borrador de atención»: abrirla ya es un
  > hecho —el paciente está aquí— y por eso EN-017 escribe su fila de bitácora en
  > ese mismo instante.
- **EN-128** — CUANDO el paciente salga del establecimiento con intención de
  volver dentro de la misma atención, el sistema DEBERÁ pasarla a `ON_HOLD`
  registrando el motivo, quién lo registró y el instante; y CUANDO el paciente
  vuelva, DEBERÁ devolverla a `OPEN` **sin abrir una atención nueva**.
  > **Esquema y rutas desde el 08-10-2026 (`feat/f04-consulta-huecos`).**
  > `encounter.hold_reason`, `held_by_id` y `held_at` —exigidos en `ON_HOLD` por
  > `encounter_on_hold_states_who_when_and_why`— y `resumed_by_id`/`resumed_at`;
  > el historial (EN-133) copia en su fila `PUT_ON_HOLD` el motivo
  > (`encounter_status_history.reason`), así que la suspensión siguiente no
  > borra la anterior. `POST /encounters/:id/hold` y `POST /encounters/:id/resume`,
  > con `encounter:open` —quien puede abrir la atención puede decir que el
  > paciente salió de ella, recepción tanto como el médico— y sin la regla de
  > quién de las salidas (D-085 §2): no termina ni firma nada y se deshace
  > reanudando; quién lo hizo queda en el historial. Con cita, la misma
  > transacción mueve el eje del paciente (AG-124): suspender a quien está
  > `RECEIVING_CARE` lo pasa a `ON_LEAVE` y reanudar lo devuelve a
  > `RECEIVING_CARE`, sin tocar el estado de la cita, que sigue en curso. A
  > quien todavía no entró a la consulta no se le mueve: reanudar lo pondría
  > «en atención» sin un hecho que lo diga (AG-122).
  >
  > El caso corriente: el médico pide un examen que se hace en
  > el laboratorio de enfrente y el paciente vuelve con el resultado en la mano.
  > Eso **no es una segunda consulta** —EN-006 cuenta atenciones, no idas y
  > venidas—, así que abrir otra atención inflaría la producción del mes.
  >
  > Sin este estado sólo quedan dos salidas y las dos mienten: dejarla `OPEN`, y
  > entonces el tablero dice que hay alguien siendo atendido en un consultorio
  > vacío durante una hora; o cerrarla y volver a abrirla, y **reabrir una
  > atención cerrada es justo lo que EN-132 prohíbe**, porque una atención cerrada
  > ya tiene condición de egreso y puede estar facturada y reportada.
- **EN-239** — CUANDO quien tenga `encounter:open` registre desde el tablero
  que el paciente de una cita **salió y vuelve**, o que **volvió**, el sistema
  DEBERÁ suspender o reanudar la atención viva de esa cita (EN-128) **sin
  publicar su identificador ni nada de su contenido**, y SI la cita no tiene
  una atención en curso (`OPEN` u `ON_HOLD`) en una sede del alcance de quien
  lo pide, ENTONCES DEBERÁ rechazarlo con `ENCOUNTER_NOT_FOUND`.
  > **D-184.4 (aceptada por el autor el 08-10-2026, `feat/f04-cierre-atencion`).**
  > EN-128 ya daba el permiso a recepción, pero el botón vivía dentro de la
  > atención, que pide `record:read`, y el tablero no publica el identificador
  > de la atención (EN-016): recepción sólo podía hacerlo por la API. Las dos
  > rutas `POST /encounters/for-entry/:entryId/hold` y `…/resume` buscan la
  > atención viva por la cita —hay como mucho una (EN-168)— y hacen exactamente
  > lo de EN-128, con su motivo, su autor y su instante en el historial, y la
  > misma transacción del eje del paciente (AG-124). Responden `204`: quien
  > mira el tablero no necesita, ni debe recibir, la atención.
- **EN-129** — CUANDO una atención empezada no pueda terminarse y el paciente no
  vaya a volver, el sistema DEBERÁ pasarla a `DISCONTINUED` exigiendo **motivo
  escrito**, **quién lo decidió** y el instante, y DEBERÁ distinguir si la
  interrupción se originó **en el paciente** o **en el establecimiento**.
  > **Esquema y ruta desde el 30-09-2026 (EN-167, `fix/agenda-estados-y-sobrecupo`).**
  > Antes: el valor existía; el motivo y el origen no.
  >
  > **`DISCONTINUED` está exento de condición de egreso**, y es deliberado:
  > `encounter_discharged_states_state_a_condition` la exige a `DISCHARGED` y a
  > `COMPLETED` y no a éste, porque en una atención interrumpida **no concluyó
  > nada clínico** que declarar. Lo que ocupa su lugar es el motivo escrito, que
  > es exactamente lo que SC-014 admite cuando dice «o consta por qué no lo
  > tiene».
  >
  > Cubre los dos lados, y el segundo es el que se olvida: el
  > paciente que se descompensa y hay que derivar, y también **el médico que tiene
  > una urgencia, el corte de luz y la consulta que se suspende**. Si sólo se
  > modela el lado del paciente, el personal marcará «abandonó» cuando el que se
  > fue fue el médico, y eso es escribir en la historia de un paciente un hecho
  > que no le ocurrió a él.
  >
  > **Por qué la distinción de origen es un requisito y no un adorno:** es la
  > diferencia entre un hecho clínico y un fallo operativo. Sin ella no se puede
  > responder a «¿cuántas consultas perdimos por cortes de luz este mes?» ni
  > separarlas de los pacientes que se van a medias, que es un problema
  > completamente distinto y se arregla de otra manera.
  >
  > `DISCONTINUED` **cuenta como atención**: ocurrió, consta por qué no terminó y
  > va al reporte. No confundir con anular (EN-018), que dice que la atención no
  > debió existir.
- **EN-166** — CUANDO quien tenga `record:write` anule una atención `OPEN` u
  `ON_HOLD` (EN-018) siendo su profesional —o, si es otro, con `record:sign`
  (EN-144, EN-147)—, el sistema DEBERÁ guardar en la propia
  fila el motivo, quién la anuló y el instante, y NO DEBERÁ borrar ni cambiar
  sus notas, signos ni diagnósticos; la base DEBERÁ rechazar una atención
  `ENTERED_IN_ERROR` sin quién ni cuándo.
  > **Enmendado por EN-218 (D-126.2, 05-10-2026):** el motivo es opcional,
  > el sustituto no da motivo, y los borradores de receta y orden se
  > descartan con la anulación en lugar de impedirla.
  > **D-077, D-080 §1 y §2.** La nota abierta al paciente equivocado: lo que no
  > debió existir es la atención, no la cita (AG-147 la devuelve a la sala).
  > `record:write` y no `agenda:write`, porque es un acto sobre la historia
  > clínica; recepción ve el resultado. La nota borrador se queda donde está,
  > legible, dentro de una atención que dice que no debió existir: borrarla
  > haría desaparecer que alguien escribió en la historia equivocada.
  >
  > **D-085 §1 y §2 (01-10-2026).** Solo en curso: firmada, su receta, sus
  > órdenes y sus diagnósticos ya están en la ficha y pueden estar facturados,
  > y lo firmado se retracta nota a nota (EN-026). Y la misma regla de quién que
  > el cierre, con sus mismos códigos (`ENCOUNTER_CLOSER_NOT_AUTHOR`,
  > `SUBSTITUTE_CLOSURE_REASON_REQUIRED`); el sustituto firma en la sede de la
  > atención.
  >
  > **D-099 §1 (01-10-2026).** Tampoco en curso si la atención ya dejó algo
  > vivo en la ficha —receta activa o en borrador, orden con ítems pendientes,
  > nota firmada—: se rechaza con `ENCOUNTER_HAS_LIVE_ACTS`, contándolos, y
  > cada cosa se retracta antes por su vía (PR-010, ORD-007, EN-026). Anulado
  > con la atención, lo emitido seguiría valiendo en papel a nombre del
  > paciente equivocado.
  >
  > **3.ª revisión, m5 (01-10-2026, a petición de la principal).** También un
  > certificado sin revocar, una referencia emitida, aceptada o ya atendida
  > (`ISSUED`, `ACCEPTED`, `COMPLETED`) y una interconsulta pedida o
  > contestada (`REQUESTED`, `ANSWERED`): un certificado de reposo del IESS a
  > nombre del paciente equivocado se puede presentar; lo atendido en otro
  > establecimiento y la opinión escrita de un colega no se deshacen (D-103,
  > resuelta por el autor). Solo dejan pasar `REJECTED`, `EXPIRED` y
  > `CANCELLED`. Una referencia emitida aún no tiene cómo retirarse: su
  > `CANCELLED` llega con la entrega que construya las referencias.
- **EN-167** — CUANDO quien tenga `record:sign` interrumpa una atención `OPEN`
  u `ON_HOLD` (EN-129) siendo su profesional —o, si es otro, en su nombre
  (EN-147, sin motivo desde EN-218)—, el sistema DEBERÁ exigir motivo y origen
  (`PATIENT` o `ESTABLISHMENT`), DEBERÁ guardar el motivo, el origen, quién la
  interrumpió y el instante, y DEBERÁ firmar en el mismo acto las notas en
  borrador de quien interrumpe con lo escrito, sin exigir el contenido mínimo
  de cierre ni condición de egreso y sin dar el alta; la base DEBERÁ rechazar
  una atención `DISCONTINUED` sin motivo, origen, autor e instante.
  > **D-076, D-080 §3, D-082.** El paciente se va a mitad: la médica cierra la
  > nota con lo que hizo y la atención queda interrumpida. Firmar es lo que da
  > responsable a lo escrito; exigir el diagnóstico obligaría a escribir algo
  > que no ocurrió. La firma no da el alta (EN-138) porque nada concluyó. La
  > nota firmada se enmienda como cualquier otra (EN-025).
  >
  > **Solo los borradores de quien interrumpe, y solo los que tienen algo
  > escrito**: firmar el texto de otro es atribuirle lo que no firmó, y firmar
  > un borrador vacío es responder de nada (D-085 §5) —el vacío queda como
  > borrador congelado, y su vacío es la constancia (EN-169)—. **Con un
  > borrador de otra persona la interrupción se rechaza** con
  > `ENCOUNTER_HAS_OTHERS_DRAFTS` (D-085 §2): quedaría sin firma para siempre,
  > el «texto sin responsable» que D-082 descartó.
  >
  > **`record:sign` y no `record:write`** porque interrumpir firma; por la
  > ruta normal, quien no firma recibiría un 403.
  >
  > **D-099 §4 y §5 (01-10-2026).** Cada borrador vacío que no se firma deja
  > su fila en la bitácora (`DRAFT_LEFT_UNSIGNED`), y la pantalla lo dice. Y
  > una nota sin nada escrito no cuenta como acto clínico: sin otro acto, la
  > cita queda «se fue sin ser atendido» y caja no propone la consulta. Con la
  > cita sin llegada registrada la interrupción se rechaza
  > (`APPOINTMENT_ARRIVAL_NOT_RECORDED`, AG-149).
  >
  > **Con lo que se escribe a la vez (M-A, 2.ª revisión).** Anular e interrumpir
  > bloquean la fila de la atención (`FOR UPDATE`), y quien escribe un
  > diagnóstico o un procedimiento bloquea la misma fila y vuelve a leer su
  > estado: o el acto entra antes y la salida lo ve —la cita queda atendida—,
  > o espera, la ve terminada y se rechaza (`ENCOUNTER_ALREADY_CLOSED`). La
  > receta y las órdenes hacen lo mismo en sus módulos (F-05).
- **EN-168** — El sistema DEBERÁ admitir como máximo una atención viva (no
  `ENTERED_IN_ERROR`) por cita, y la base DEBERÁ garantizarlo; una atención
  anulada DEBERÁ seguir atada a su cita.
  > **D-081 §1.** Hasta el 30-09-2026 `agenda_entry_id` era `UNIQUE` y la cita
  > tenía una atención para siempre: anulada la de Carlos, no se le podía abrir
  > la buena sobre su misma cita. El índice pasa a parcial y la relación a 1:n;
  > la anulada queda colgada de la cita como rastro.
- **EN-169** — MIENTRAS una atención esté `DISCONTINUED`, `COMPLETED` o
  `ENTERED_IN_ERROR`, el sistema NO DEBERÁ admitir una nota nueva en borrador
  ni cambiar el contenido de un borrador suyo, y la base DEBERÁ garantizarlo;
  las enmiendas (EN-025) y la firma de los borradores al interrumpir (EN-167)
  quedan fuera, porque no escriben contenido nuevo en un borrador.
  > **Revisión clínica de `fix/agenda-estados-y-sobrecupo`.** `trg_clinical_note_immutable`
  > deja mutar todo borrador, y con la anulación y la interrupción puede quedar
  > uno dentro de una atención terminada: un `PATCH` con `content: {}` vaciaba
  > lo escrito en la ficha equivocada, que D-077 manda conservar.
  > `trg_clinical_note_frozen_in_terminal_encounter` lo impide.
- **EN-130** — CUANDO se firme la nota clínica de la atención, el sistema DEBERÁ
  pasarla a `DISCHARGED`; MIENTRAS la atención esté `DISCHARGED`, el sistema
  DEBERÁ seguir admitiendo el **cobro**, la **emisión de la factura**, la
  **entrega de las órdenes** y el **agendado de la próxima cita**, y NO DEBERÁ
  admitir contenido clínico nuevo salvo por enmienda (EN-025).
  > **`DISCHARGED` es «alta clínica dada, pendiente lo administrativo».** Es el
  > tramo entre que el médico firma y el paciente sale por la puerta, y en una
  > clínica dura entre diez minutos y media hora: caja, factura, las órdenes
  > impresas y la próxima cita.
  >
  > **Garantía de la base:** `encounter_status_matches_ended_at` obliga a que
  > `DISCHARGED` lleve ya `ended_at` —el acto clínico terminó ahí— y
  > `encounter_discharged_states_state_a_condition` le exige la condición de
  > egreso de EN-009. Lo administrativo se cierra después y con su propio
  > instante, `closed_at` (EN-131).
  >
  > **La separación `DISCHARGED` / `COMPLETED` no es invención nuestra: es la de
  > HL7 FHIR R5**, que mantiene los dos estados por esta misma razón. Colapsarlos
  > obliga a elegir cuál se miente: si «cerrada» significa «el médico firmó», caja
  > cobra sobre atenciones cerradas y nadie sabe cuáles quedan por cobrar; si
  > significa «se cobró», el médico no puede terminar su lista del día hasta que
  > caja termine la suya, y el tablero le enseña como pendientes pacientes que
  > para él ya no lo están.
  >
  > **Que la enmienda siga siendo posible es deliberado:** EN-025 no caduca porque
  > la atención avance. Lo que no se admite es seguir escribiendo como si la
  > consulta continuara.
- **EN-131** — CUANDO caja cierre la cuenta de una atención con el alta dada
  (`DISCHARGED`, BI-236), el sistema DEBERÁ pasarla a `COMPLETED` **en la misma
  transacción**, con la **condición de egreso** que declaró quien atendió al
  firmar (EN-009, EN-144) y sin pedir nada al médico, registrando **quién**
  cerró la cuenta y **cuándo**; una atención `COMPLETED` NO DEBERÁ volver a
  ningún otro estado.
  > **Enmendado por D-184.1 (aceptada por el autor el 08-10-2026,
  > `feat/f04-cierre-atencion`).** Antes la cerraba quien la abrió con
  > `POST /encounters/:id/close`, que ninguna pantalla llamaba: ninguna
  > atención llegaba a `COMPLETED` y el SPEC se contradecía —esto decía que es
  > de caja (D-A-008) y EN-144 que de quien la abrió (D-A-010)—, y caja no
  > tiene `record:write`. Ahora el cierre es **un efecto de cerrar la cuenta**:
  > caja no ve un paso nuevo, y el cierre no inventa ningún hecho clínico,
  > porque la condición de egreso ya la declaró el médico al firmar. La ruta
  > `POST /encounters/:id/close` se retira: dos caminos a `COMPLETED` volverían
  > a abrir la contradicción.
  >
  > **Garantía de la base:** `trg_patient_account_closes_its_encounter`, `AFTER
UPDATE OF status` de `patient_account`, pasa la atención de la cuenta a
  > `COMPLETED` cuando la cuenta pasa de `OPEN` a `SETTLED`, sólo si está
  > `DISCHARGED`, con `closed_by_user_id` —quien cerró la cuenta, un USUARIO,
  > clave foránea a `app_user` en `RESTRICT`— y el `closed_at` de la cuenta,
  > que es el reloj de la aplicación y nunca el `now()` de PostgreSQL.
  > `encounter_completed_states_who_and_when` exige quién y cuándo en
  > `COMPLETED`. `closed_by_id` (a `practitioner`) y
  > `closed_by_substitute_reason` se conservan para leer lo anterior, y
  > ningún camino nuevo los escribe.
  >
  > «Cerrar la cuenta» es que no queda nada pendiente, ni clínico ni
  > administrativo: se cobró, se facturó o consta por qué no había que cobrar.
  > Es el hecho que D-A-008 asigna a este estado, y es de caja, no del médico.
  >
  > `COMPLETED` es terminal porque de él cuelgan hechos que ya salieron del
  > sistema: una factura autorizada por el SRI que **no se puede editar** (D-A-007)
  > y, tarde o temprano, una fila enviada al ministerio (EN-111). Reabrir sería
  > dejar que el acto clínico contradiga documentos que ya no se pueden corregir.
- **EN-132** — SI se solicita una transición de estado distinta de las declaradas
  en EN-127 a EN-131, ENTONCES el sistema DEBERÁ rechazarla con
  `ENCOUNTER_STATE_TRANSITION_INVALID` y NO DEBERÁ cambiar el estado.
  > Las únicas transiciones que existen, y se enumeran en lugar de referenciarlas:
  >
  > | Desde                  | Hacia              | Lo dispara                          |
  > | ---------------------- | ------------------ | ----------------------------------- |
  > | _(no existe)_          | `OPEN`             | Abrir la atención (EN-127)          |
  > | `OPEN`                 | `ON_HOLD`          | El paciente sale y volverá (EN-128) |
  > | `ON_HOLD`              | `OPEN`             | El paciente vuelve (EN-128)         |
  > | `OPEN`, `ON_HOLD`      | `DISCONTINUED`     | No se puede terminar (EN-129)       |
  > | `OPEN`                 | `DISCHARGED`       | Se firma la nota clínica (EN-130)   |
  > | `DISCHARGED`           | `COMPLETED`        | Se cierra la cuenta (EN-131)        |
  > | Cualquiera no terminal | `ENTERED_IN_ERROR` | Se anula la atención (EN-018)       |
  >
  > **`DISCONTINUED`, `COMPLETED` y `ENTERED_IN_ERROR` son terminales.** Todo lo
  > demás —reabrir,
  > saltar de `OPEN` a `COMPLETED` sin alta clínica, poner `ON_HOLD` una atención
  > ya dada de alta— se rechaza. La comprobación va **en el servicio y en la
  > base**: el orden de los instantes ya lo impone `encounter_time_order`
  > (EN-010), y el disparador de EN-018 es el sitio natural para el resto.
- **EN-133** — Todo cambio de estado DEBERÁ conservar **quién** lo produjo,
  **cuándo** y **el hecho que lo disparó**, y el sistema NO DEBERÁ permitir
  borrar ni editar esa constancia.
  > Hacía falta el historial de estados: una columna de estado sin historial
  > sólo sabe decir dónde está la atención ahora — no cuánto esperó el paciente,
  > ni quién la dejó a medias.
  >
  > **Construido el 07-10-2026:** `encounter_status_history` (desde, hasta, el
  > hecho, quién y cuándo), escrita por `trg_encounter_status_history` en
  > `AFTER INSERT` y `AFTER UPDATE OF status`. **La escribe la base y no el
  > servicio** porque hoy cambian el estado cuatro caminos —la firma de la 002,
  > el cierre de la cuenta, la salida (anular, interrumpir) y la agenda cuando el
  > paciente se va sin ser visto—, uno de ellos en otro módulo, y un historial
  > que depende de que cada camino se acuerde de escribirlo es el que tiene
  > huecos. **El quién y el cuándo salen de las constancias que cada transición
  > ya escribe** —`opened_by_id` y `created_at` al abrir, `closed_by_id` y
  > `closed_at` al dar el alta y al cerrar, las de EN-166 y EN-167 al anular e
  > interrumpir—, todas con el reloj de la aplicación y nunca con `now()`. El
  > hecho es el documento que lo produjo (abrir, firmar la nota, cerrar la
  > cuenta, interrumpir, anular): con EN-134 el estado no se teclea, así que
  > cada transición tiene exactamente uno. `UPDATE`, `DELETE` y `TRUNCATE`
  > se rechazan, como en `agenda_status_history`.
  >
  > **Las atenciones anteriores a la tabla no tienen historial**, y la rama
  > no lo reconstruye: es D-177.4. Se podría casi entero con datos que no
  > cambian —el alta sale de la 002 firmada (`signed_by_id`, `signed_at`), el
  > cierre de `closed_by_id`, interrumpir y anular de sus constancias—; lo único
  > que no se sabe es quién la abrió. (Corregido en la revisión: este párrafo
  > decía que el cierre sobrescribe lo que dejó el alta, y no es así.)
  >
  > **Y sólo lo escribe su disparador:** `trg_encounter_status_history_insert_guard`
  > rechaza un `INSERT` directo aunque esté bien formado, y una fila que no diga
  > el estado que la atención tiene.
  >
  > Es además lo que hace **verificable** la regla de la §12: si el hecho
  > disparador se guarda con cada cambio, «el estado no se teclea» deja de ser una
  > costumbre y pasa a ser una consulta que SC-027 puede contar. La práctica del
  > sector lo confirma: NextGen guarda la hora del cambio **y quién lo documentó**.

## 12. El estado se deriva de documentar, no se teclea (D-A-008)

- **EN-134** — El sistema NO DEBERÁ ofrecer teclear el **estado de avance** de la
  atención: cada estado DEBERÁ derivarse de un hecho ya documentado, salvo la
  **llegada**, que es un hecho externo y se registra en la cita (`CHECKED_IN`).
  > El estado de avance es un **eje distinto** del estado de EN-126: `OPEN`
  > abarca tres momentos —en preparación, listo y en atención— que el equipo
  > necesita distinguir de un vistazo y que el modelo administrativo no separa.
  > Es la misma partición que HL7 FHIR R5 hace entre `Encounter.status` y el
  > estado del sujeto (`arrived → triaged → receiving-care → departed`), y los dos
  > ejes se cruzan de verdad: un paciente puede estar `RECEIVING_CARE` mientras la
  > atención está `ON_HOLD` porque bajó a rayos.
  >
  > **Vive en `agenda_entry.subject_status`, no en `encounter`**
  > (`PatientSubjectStatus`, con `subject_status_at`), y la razón es de flujo: el
  > paciente está en la sala **antes de que exista ninguna atención**, y el que
  > llega sin cita también tiene fila de agenda (canal `WALK_IN`, AG-029).
  > Colgarlo de la atención dejaría fuera del tablero justo a quien acaba de
  > llegar. Lo protegen `agenda_entry_subject_status_needs_a_patient` —un bloqueo
  > de agenda no es una persona— y
  > `agenda_entry_subject_status_carries_its_instant`, que impide un estado sin su
  > instante.
  >
  > **Por qué es un `NO DEBERÁ` y no una recomendación de pantalla:** el hallazgo
  > más replicado sobre tableros clínicos es que **el que se actualiza a mano
  > miente**. En el estudio longitudinal de referencia, la única expectativa que no
  > se cumplió a los 8-9 meses fue «mantener la información actualizada»; y en un
  > servicio que añadió un marcador manual, de 56 852 pacientes **sólo el 6,9 %
  > fue marcado**. Un estado que sólo se puede fijar a mano acaba desactualizado,
  > y un tablero desactualizado es peor que no tener tablero, porque se le cree.
  >
  > La correspondencia entre los dos, que es lo que hay que implementar:
  >
  > | Avance (`PatientSubjectStatus`)           | Estado (EN-126)                                     | Lo dispara                             |
  > | ----------------------------------------- | --------------------------------------------------- | -------------------------------------- |
  > | `ARRIVED`                                 | la atención puede no existir aún; si existe, `OPEN` | Recepción, a mano — no hay alternativa |
  > | `IN_PREPARATION`                          | `OPEN`                                              | Abrir la toma de signos (EN-135)       |
  > | `READY`                                   | `OPEN`                                              | Guardar los signos (EN-136)            |
  > | `RECEIVING_CARE`                          | `OPEN`                                              | Abrir la nota clínica (EN-137)         |
  > | `ON_LEAVE`                                | `ON_HOLD`                                           | El paciente sale y volverá (EN-128)    |
  > | `RECEIVING_CARE` _(sigue en el edificio)_ | `DISCHARGED`                                        | Firmar la nota (EN-138)                |
  > | `DEPARTED`                                | `COMPLETED`                                         | Cerrar la cuenta (EN-139)              |
  >
  > La fila del alta clínica es la que prueba que **los dos ejes hacen falta**:
  > el médico terminó y el paciente sigue aquí, en caja. Con un solo eje esa
  > media hora no se puede representar.
- **EN-135** — CUANDO se abra la toma de signos vitales de una atención, el
  sistema DEBERÁ registrar que el paciente está **en preparación** (`IN_PREPARATION`).
  > Es el paso que el art. 3 del A.M. 00115-2021 llama **«Preparación»**
  > (A.M. 00115-2021, art. 3), y quien lo abre es enfermería con `nursing:write` (EN-142).
- **EN-136** — CUANDO se guarden los signos vitales de una atención, el sistema
  DEBERÁ registrar que el paciente está **listo** (`READY`).
  > «Listo» no es lo mismo que «llegó», y ésa es toda la utilidad del estado: el
  > médico necesita distinguir de un vistazo a quién puede llamar ya. Guardar los
  > signos es exactamente el hecho que lo prueba, y no hace falta pedirle a nadie
  > que además pulse un botón.
- **EN-137** — CUANDO se abra la nota clínica de una atención, el sistema DEBERÁ
  registrar que el paciente está **en atención** (`RECEIVING_CARE`).
- **EN-138** — CUANDO se firme la nota clínica de una atención, el sistema DEBERÁ
  registrar el **alta clínica** y pasar la atención a `DISCHARGED` (EN-130).
  > Firmar es el acto que dice que el médico terminó. Es el mismo hecho que ya
  > exige EN-027 —firmante, instante y hash—, así que el estado no cuesta un dato
  > más: **cuesta cero, que es la razón de derivarlo**.
- **EN-139** — CUANDO se cierre la cuenta de una atención, el sistema DEBERÁ
  registrar la atención como **cerrada** —`COMPLETED` (EN-131)— y al paciente
  como `DEPARTED`.
  > **Desde D-184 (`feat/f04-cierre-atencion`)** las dos cosas las escribe el
  > mismo disparador que cierra la atención (EN-131), en la transacción de caja
  > y con el instante de la cuenta. Al paciente que ya salió no se le vuelve a
  > sellar el instante.
- **EN-140** — El sistema DEBERÁ exponer el **instante en que la atención entró
  en su estado actual**, y NO DEBERÁ aceptar como dato de entrada el tiempo
  transcurrido en ese estado.
  > El tiempo en el estado actual es lo que hace útil una lista del día —dice a
  > quién se está olvidando alguien—, y **nunca lo teclea nadie**: se calcula
  > desde el instante que ya se guarda —`agenda_entry.subject_status_at` para el
  > avance, el historial de EN-133 para el estado de la atención—. El servidor
  > publica el instante; el tiempo transcurrido es presentación y por tanto de
  > `clinica-web`.

## 13. Quién abre, quién escribe y quién cierra (D-A-003, D-A-004, D-A-010)

- **EN-141** — Abrir una atención DEBERÁ exigir el permiso `encounter:open`, que
  DEBERÁN llevar `RECEPCION`, `ENFERMERIA` y `MEDICO`, y ese permiso NO DEBERÁ
  autorizar a escribir en la historia clínica.
  > **D-A-003, y es lo que desbloquea EN-066.** No es criterio nuestro: el **art.
  > 11 del A.M. 00115-2021** dice que _«la apertura de la historia clínica única…
  > la realizará el **personal de Gestión de Admisiones**»_, y que donde no lo haya
  > _«lo realizará el personal de salud disponible»_. **Abrir es un acto
  > administrativo**, y por eso es un permiso propio en lugar de ensanchar
  > `record:write`, que arrastraría consigo diagnosticar y prescribir.
  >
  > `encounter:open` y `nursing:write` **ya existen** en
  > `shared/authorisation/permission.catalogue.ts` y están repartidos en
  > `modules/auth/domain/default-roles.ts`. Lo que falta es la ruta que los use
  > (`POST /encounters`).
- **EN-142** — Los formularios **020** (constantes vitales), **120**
  (intervenciones de enfermería) y **022** (administración de medicamentos), y el
  visto de cumplimiento del **005**, DEBERÁN escribirse y firmarse con
  `nursing:write`; ese permiso NO DEBERÁ autorizar registrar diagnósticos,
  procedimientos ni recetas.
  > **D-A-004.** Los tres son los que el instructivo del A.M. 00115-2021 asigna a
  > enfermería, y el **art. 4** obliga a que _«todo profesional de salud que
  > intervenga haga constar su identificación… con firma autógrafa o
  > electrónica»_: quien llena, firma. Lo que el requisito **niega** es tan
  > importante como lo que concede — la **LOS art. 198** exige _«limitar sus
  > acciones al área que el título les asigne»_, así que `nursing:write` no puede
  > ser un `record:write` con otro nombre.
  >
  > El visto del 005 es control de cumplimiento de la prescripción del médico —la
  > posconsulta se ejecuta **contra** el 005, no lo reescribe—, así que es
  > escritura de enfermería sobre un documento ajeno y por eso se nombra aparte.
- **EN-143** — Todo dato registrado por enfermería DEBERÁ guardar **en el propio
  dato** quién lo tomó y cuándo.
  > **Esquema (`feat/f03-preparacion`):** `encounter_vitals.recorded_by`,
  > clave foránea a `app_user` —y no a `practitioner`: enfermería no tiene
  > perfil clínico agendable— con `RESTRICT`, y
  > `encounter_vitals_names_its_author`, `NOT VALID` por la misma razón que en
  > EN-086. **Corregir no es tomar**: quien corrige queda en `corrected_by` y
  > `corrected_at`, y ni el autor ni el instante de la toma cambian
  > (`trg_encounter_vitals_keeps_its_author`). La primera versión hacía autor
  > de todas las cifras a quien corregía una sola; la revisión clínica del
  > 30-09-2026 lo paró. **La autoría por medida** —el médico que rehace la
  > temperatura es autor de la temperatura y no del peso— **es D-062**.
  >
  > **Esto es lo que resuelve la contradicción del formulario 002**, que el flujo
  > dejó anotada: el instructivo del 002 dice que _«este formulario debe ser
  > llenado por los médicos»_ y su bloque E son justamente las constantes vitales
  > que en la práctica toma enfermería en preparación. La salida no es partir el
  > formulario ni inventar una segunda atención: **la autoría vive en el dato**
  > —quién tomó el peso y cuándo—, y el formulario sigue siendo del médico que lo
  > firma. Es exactamente lo que hace el estándar con `Observation.performer`, y
  > es coherente con EN-011: la atención la brinda un profesional, pero cada dato
  > sabe quién lo escribió.
- **EN-144** — La **condición de egreso** DEBERÁ declararla **quien atiende**,
  al firmar la nota que da el alta (EN-009, EN-138); y el cierre de la cuenta NO
  DEBERÁ pedirla, cambiarla ni completarla.
  > **Enmendado por D-184.1 (08-10-2026, `feat/f04-cierre-atencion`).** Antes:
  > «el cierre de una atención DEBERÁ hacerlo quien la abrió» (D-A-010). Lo que
  > D-A-010 protegía sigue en pie —la condición de egreso es un hecho clínico y
  > la dice quien sabe qué pasó—, pero ya la dice al firmar, y lo que queda
  > después es administrativo: es de caja (D-A-008, EN-131). Devolverle al
  > médico un botón «Cerrar atención» tras el alta sería devolverle el trámite
  > que D-A-008 le quitó.
- **EN-145** — El sistema NO DEBERÁ cerrar ninguna atención por transcurso del
  tiempo ni por ningún proceso automático.
  > **D-A-010.** Un cierre automático tendría que **inventarse la condición de
  > egreso** que EN-009 exige. No hay valor honesto que poner: `ALIVE` afirma que
  > el paciente salió bien de una consulta que nadie terminó, y `ABANDONED` acusa
  > al paciente de irse cuando quizá fue el médico quien salió corriendo (EN-129).
  > Un dato inventado por un proceso nocturno es indistinguible de uno registrado
  > por una persona, y ésa es la razón de fondo: contamina el expediente sin dejar
  > rastro de que se contaminó.
  >
  > La alternativa que sí se construye es EN-146. El aviso activo al profesional
  > queda para el final, como pidió el usuario.
- **EN-146** — El sistema DEBERÁ exponer, por profesional, el listado de sus
  atenciones **sin cerrar**, con el instante de apertura y el estado de cada una.
  > **Garantía de la base:** el índice parcial
  > `encounter_still_open_by_practitioner` sobre `(practitioner_id, started_at)
WHERE status IN ('OPEN','ON_HOLD')`. Es parcial para que **se mantenga
  > pequeño por construcción**: las atenciones salen del índice al cerrarse, igual
  > que `encounter_pending_report` (EN-111).
  >
  > Es el _Open Items_ del sector: el trabajo sin hora comprometida —notas sin
  > firmar, atenciones sin cerrar— no cabe en la lista del día porque no tiene
  > hora que lo ordene. Y es la única defensa que queda si no hay cierre
  > automático: lo que no se cierra solo, alguien tiene que poder verlo.
  >
  > **Con de quién es (08-10-2026, `feat/f04-consulta-huecos`):** cada fila
  > lleva el nombre y la historia clínica del paciente —sin nada clínico, lo
  > mismo que el tablero del día—, porque una lista que sólo dice «abierta el
  > lunes a las 10:12» no se puede atender. La pantalla es «Sin cerrar» en
  > Atención.
- **EN-147** — SI quien anula o interrumpe una atención —y al interrumpirla
  firma con su nombre las notas que deja escritas (EN-167)— no es su
  profesional, ENTONCES el sistema DEBERÁ exigir `record:sign` y DEBERÁ dejar
  constancia de que **no lo hizo el autor**.
  > **Enmendado por D-184.1 (08-10-2026, `feat/f04-cierre-atencion`).** Decía
  > «quien cierra»: el cierre ya no lo hace una persona sobre la atención sino
  > caja al cerrar la cuenta (EN-131). La regla queda donde de verdad se firma
  > en nombre de otro: anular y interrumpir (EN-166, EN-167), con sus mismos
  > códigos (`ENCOUNTER_CLOSER_NOT_AUTHOR`). Lo de abajo es la historia de la
  > regla, y la constancia de la base sigue valiendo para lo cerrado antes.
  >
  > **Garantía de la base:** `encounter_substitute_closure_states_reason` —o el
  > cierre lo hizo el mismo profesional que la brindó, o **hay motivo escrito**—,
  > con `closed_by_id` en clave foránea a `practitioner` con `RESTRICT`.
  >
  > **D-A-010: el caso es que quien abrió ya no esté** —vacaciones, baja, dejó la clínica— y
  > la atención no puede quedarse abierta para siempre. La constancia es lo que
  > impide que un cierre por sustitución se lea doce meses después como si lo
  > hubiera hecho el médico que atendió: es la misma razón por la que EN-025 exige
  > motivo en la enmienda y no deja que una versión nueva se disfrace de la
  > anterior.

## 14. Triaje: capacidad opcional, apagada por defecto (D-A-001)

_Se escribe con el patrón `DONDE` porque es una **característica de la
instalación**, no un flujo del sistema. Ninguna norma exige triaje a un
establecimiento ambulatorio y no existe escala validada para consulta externa
programada._

- ~~EN-148~~ — DONDE la sede tenga habilitada la capacidad de **triaje**, el
  sistema DEBERÁ registrar el nivel asignado en la escala **Manchester
  Modificado**, con quién lo asignó y cuándo.
  > **Falta esquema.** El interruptor ya existe —`site_parameter.triage_enabled`,
  > **`false` por defecto**—; lo que no existe es **dónde guardar el nivel
  > asignado**, con quién lo asignó y cuándo.
  >
  > **Manchester Modificado y no ESI**, y el motivo es normativo, no de gusto: la
  > tipología de establecimientos (**A.M. 00030-2020**) define la cartera de
  > **urgencia por C, D, E** y la de **emergencia por A, B, C** — es el
  > vocabulario que la norma ecuatoriana ya usa. El ESI se define a sí mismo como
  > herramienta _«para el triaje del servicio de urgencias»_ y por debajo del nivel
  > 2 clasifica por **número de recursos previstos**, que en consulta externa
  > predice ocupación de agenda y no riesgo.
  > **Sustituido el 28-10-2026 por AG-193 a AG-196 (D-306 §1, D-307 §9).** El
  > triaje Manchester deja de ser una capacidad opcional de la atención: es el
  > color de quien espera, en `agenda`, en todas las sedes, con su historial
  > (`agenda_triage_assignment`). `site_parameter.triage_enabled` se retira.
- ~~EN-149~~ — DONDE la sede **no** tenga habilitada la capacidad de triaje —que
  es el valor por defecto—, el sistema NO DEBERÁ exponer ningún nivel de triaje
  en ninguna respuesta, y el paso de enfermería DEBERÁ llamarse
  **«Preparación»**.
  > El nombre no es cosmética: es el **art. 3 del A.M. 00115-2021**, literal —
  > _«**Preparación:** conjunto de actividades de enfermería realizadas antes de la
  > consulta, para la atención de salud necesaria. La información se registra en la
  > HCU»_—. El mismo glosario define «Posconsulta» y **no define «triaje»**, y
  > ningún formulario ambulatorio tiene campo de nivel.
  >
  > **Y apagada por defecto porque encenderla donde no corresponde no es neutro:**
  > asigna niveles «tranquilizadores» con un instrumento fuera de su ámbito
  > validado, lo que puede retrasar a quien sí lo necesitaba, sin evidencia detrás
  > ni defensa documental.
  > **Retirado el 28-10-2026 (D-307 §9):** el color de Manchester se ve en el
  > tablero de todas las sedes (AG-193). El paso de enfermería se sigue
  > llamando «Preparación» (A.M. 00115-2021, art. 3).
- **EN-150** — CUANDO una atención nazca de una llegada calificada como
  **situación de emergencia**, el sistema DEBERÁ conservar esa calificación en la
  atención, **con independencia de que la capacidad de triaje esté habilitada**.
  > **Falta esquema.** La calificación **ya existe en la llegada**
  > —`agenda_entry.emergency_flagged_at`, `emergency_flagged_by_id` y
  > `emergency_note`, con `agenda_entry_emergency_flag_names_who_and_when`, que
  > impide una marca que no diga quién la puso—. **El hueco es la atención
  > espontánea:** EN-003 admite abrir una atención sin cita, y
  > `encounter.agenda_entry_id` es opcional, así que hoy hay un camino por el que
  > la calificación no llega a la atención.
  >
  > Y es lo único de esta sección que **no** es opcional:
  > la **Ley 77, art. 10** obliga a que _«el estado de emergencia del paciente será
  > calificado por el centro de salud **al momento de su arribo**»_; su art. 1
  > nombra expresamente a las clínicas y su **art. 13 lo respalda con prisión de 12
  > a 18 meses — de 4 a 6 años si el paciente desatendido fallece** (D-A-002).
  >
  > **No es un nivel de gravedad ni reordena la agenda**: es la constancia de que
  > la calificación se hizo. La marca se pone en la llegada, que es de `agenda`;
  > este requisito dice que **la atención la conserva**, porque el día de un
  > reclamo lo que hay que poder enseñar es la calificación **junto al acto
  > clínico**, no en dos pantallas distintas.

## 15. Consentimiento informado (A.M. 5316)

- **EN-151** — El sistema NO DEBERÁ exigir consentimiento informado suscrito para
  una intervención de **riesgo mínimo**, ni para una consulta ambulatoria de
  rutina.
  > **Es textual del A.M. 5316** (_Modelo de Gestión de Aplicación del
  > Consentimiento Informado_, R.O. E.E. 510 de 22-II-2016), de obligatoria
  > observancia para todo el Sistema Nacional de Salud, sección **7.6.d**: _«**No
  > se requiere un consentimiento informado suscrito en las intervenciones de
  > riesgo mínimo**»_. Y define riesgo mínimo como _«cuando la posibilidad de daño
  > no es mayor de lo que se presenta durante un examen físico de rutina»_,
  > incluyendo expresamente análisis de orina, punción venosa, EEG y pruebas de
  > alergia.
  >
  > **Se escribe como requisito negativo porque el fallo es construir de más.** Una
  > barrera de consentimiento en la llegada es trabajo inútil que además **entrena
  > a todo el mundo a hacer clic sin leer**, y entonces el consentimiento que sí
  > importa —el del riesgo mayor— se firma con el mismo automatismo que el que no
  > hacía falta.
- **EN-152** — MIENTRAS alguna prestación que cobra un concepto del tarifario
  tenga la marca «exige consentimiento 024» (BI-256), CUANDO el médico registre
  un procedimiento de ese concepto, el sistema DEBERÁ exigir en la misma
  petición, y guardar atado a ese procedimiento, una de dos cosas:
  - el **consentimiento firmado** en papel: quién firmó —el paciente, o su
    representante con su nombre, su parentesco y, si se da, su documento—,
    **quién informó** —el profesional que se elija, propuesto el de la
    atención (D-199.4)— y cuándo se firmó, que NO DEBERÁ ser posterior a cuando se realizó y que, sin decirse,
    es la hora de la realización y nunca la de tecleo; o
  - la **excepción**: emergencia, o procedimiento inesperado durante otro, con
    su **fundamento escrito**, que nunca queda vacío.

  Además:
  - SI falta, ENTONCES DEBERÁ rechazarlo con `CONSENT_024_REQUIRED` y no
    registrar el procedimiento;
  - SI la firma es posterior a la realización, ENTONCES DEBERÁ rechazarlo con
    `CONSENT_SIGNED_AFTER_PROCEDURE`;
  - SI firma un representante sin nombre o sin parentesco, ENTONCES DEBERÁ
    rechazarlo con `CONSENT_REPRESENTATIVE_REQUIRED` (igual en la negativa y
    en la revocación);
  - SI una corrección (EN-244) cambia el procedimiento a un concepto que exige
    el 024 y ningún consentimiento de ese procedimiento lo cubre, ENTONCES
    DEBERÁ rechazarla con `CONSENT_024_REQUIRED`;
  - CUANDO se restaure un procedimiento quitado (EN-246), el restaurado DEBERÁ
    conservar el consentimiento o la excepción del original; SI el original no
    tenía y su concepto ya lo exige, ENTONCES DEBERÁ rechazarlo con
    `CONSENT_024_REQUIRED` y la frase que manda registrarlo de nuevo con su
    consentimiento (como la corrección);
  - SI se corrige a otro concepto un procedimiento con 024, ENTONCES el 024
    DEBERÁ seguir sirviéndose con él;
  - el consentimiento y la excepción DEBERÁN servirse con el procedimiento en
    la atención, con quién lo registró y cuándo;
  - quién informó DEBERÁ ser un **profesional activo de la sede** de la
    atención; SI la petición no lo dice, ENTONCES DEBERÁ ser el profesional de
    la atención; y SI el elegido no es un profesional activo de la sede,
    ENTONCES DEBERÁ rechazarlo con `CONSENT_INFORMER_NOT_AT_SITE` (igual en
    la negativa, EN-153).

  > **D-199.4, aceptada por el autor el 09-10-2026** con la investigación: el
  > literal a del anexo pide la firma _«del profesional de salud que realizará
  > la intervención»_ y el flujograma, que _«los profesionales de salud
  > tratantes realizan el proceso de consentimiento informado»_: manda quién
  > interviene, no quién teclea. Hasta aquí quien informaba era quien
  > registraba; un residente o una enfermera con `record:write` atribuía la
  > información a quien no la dio. La pantalla propone al profesional de la
  > atención y deja elegir otro de la sede; se guarda el elegido
  > (`informed_by_id`, que ya existía) y quien registra sigue en
  > `recorded_by_id`. Sin cambio de esquema.
  > **D-159 (07-10-2026), puntos 1 a 3.** El 024 se firma **en papel** con el
  > texto que aprueba la clínica (el anexo del A.M. 5316 hace del contenido de
  > cada intervención un documento del establecimiento); el sistema registra
  > quién firmó, quién informó y cuándo. El escaneo del papel y su impresión
  > desde el sistema son otra entrega, con `documents`.
  >
  > **Atado al procedimiento** (EN-050) y no a la atención: el A.M. 5316 define
  > el consentimiento como un proceso de comunicación sobre **una**
  > intervención concreta. El consentimiento nombra el concepto que cubre: un
  > 024 de biopsia no ampara el procedimiento si se corrige a endoscopia.
  >
  > **La excepción** son las dos del anexo que D-159.3 admite: la emergencia
  > _«cuando exista la imposibilidad de informar al paciente»_ y el
  > procedimiento inesperado _«en el curso de una intervención»_; las dos con
  > la actuación _«fundamentada por escrito en la historia clínica»_.
  >
  > **Garantía de la base:** `encounter_procedure_consent_required`, un
  > disparador diferido al final de la transacción, rechaza el procedimiento
  > (alta, corrección de concepto o restauración) cuyo concepto exige el 024
  > sin un consentimiento firmado o una excepción del mismo concepto en él o en
  > el procedimiento del que se restauró (`procedure_written_consent_covers`).
  > La pregunta «¿lo exige?» la contesta `procedure_requires_written_consent`,
  > la misma función para la base y para la pantalla, **por el código** del
  > tarifario y no por la edición del concepto (sobrevive a la reimportación). `procedure_consent` nace
  > completo según su clase (CHECK por clase) y no admite `UPDATE`, `DELETE`
  > ni `TRUNCATE`. La marca puesta **después** no invalida lo ya registrado:
  > el disparador mira el alta y el cambio de concepto, no cada edición.
  > **Enmendado el 11-10-2026 (BI-286).** «La prestación que cobra un concepto» es el servicio de tipo procedimiento cuyo código es el del procedimiento (`procedure_requires_written_consent` compara `service.msp_code` con el código del concepto registrado).

- **EN-153** — CUANDO el paciente rechace una intervención del tarifario, el
  sistema DEBERÁ registrar la **negativa** con la intervención, su instante, su
  autor (quien la registra) y quién informó (como en EN-152, D-199.4), y quién se negó: el paciente o su
  representante firmando, o nadie —el paciente no quiere firmar—, y entonces
  el **nombre y el documento del testigo externo**; y NO DEBERÁ registrar el
  procedimiento ni cambiar el estado de la atención. Además:
  - SI la atención no admite contenido nuevo, ENTONCES DEBERÁ rechazarla con
    `ENCOUNTER_ALREADY_CLOSED`;
  - el instante DEBERÁ ser el del reloj de la aplicación al registrarla: la
    petición no lo trae;
  - SI no firma nadie y falta el testigo, ENTONCES DEBERÁ rechazarla con
    `CONSENT_WITNESS_REQUIRED`;
  - las negativas DEBERÁN servirse con los procedimientos de la atención.
  > **D-159.4 y la sección «Rechazo de un procedimiento» del anexo**: _«no
  > significa que el profesional de salud dejará de dar atención al
  > paciente»_. El testigo es el del literal h: _«firma y número de cédula de
  > ciudadanía del testigo (si el paciente no quiere suscribir el
  > documento)»_; el documento se pide sin validar su dígito (D-199.2).
  > **D-199.2, aceptada el 09-10-2026:** el apartado «Negativa a un
  > consentimiento informado» pide un _«testigo externo al establecimiento de
  > salud»_, así que la pantalla rotula el campo «Testigo (no trabaja en la
  > clínica)», sin otra regla. **Por confirmar fuera** (asesor legal): que el
  > pasaporte vale donde el anexo dice «cédula de ciudadanía».
  >
  > **Garantía de la base:** `procedure_consent_refusal_states_who` (quién se
  > negó, con el testigo cuando no firma nadie) y la inmutabilidad de
  > `procedure_consent`.
- **EN-154** — MIENTRAS la atención admita contenido nuevo, CUANDO el paciente
  o su representante revoque un **consentimiento firmado**, el sistema DEBERÁ
  registrar la **revocación** con su instante, quién la expresó y quién la
  recibió, y NO DEBERÁ borrar ni modificar el consentimiento revocado ni el
  procedimiento. Además:
  - SI el consentimiento no es firmado (una excepción o una negativa) o ya
    está revocado, ENTONCES DEBERÁ rechazarlo con `CONSENT_NOT_REVOCABLE`;
  - SI no es de esa atención, ENTONCES DEBERÁ rechazarlo con
    `PROCEDURE_CONSENT_NOT_FOUND`;
  - la revocación DEBERÁ servirse con el consentimiento que revoca.
  > **D-159.4 y el literal i del anexo**: la revocatoria lleva el nombre y la
  > firma del paciente o del representante y _«el profesional sanitario que
  > recibe la revocatoria»_. Hasta cuándo se revoca es D-199.3: mientras la
  > atención admite contenido, el procedimiento está «en curso».
  >
  > Mismo régimen que la alergia refutada (EN-082) y la nota retractada
  > (EN-026): que algo dejó de valer **es información por derecho propio**.
  > Borrar el consentimiento revocado dejaría el procedimiento ya realizado sin
  > el documento que lo amparaba el día que se hizo.
  >
  > **Garantía de la base:** `procedure_consent_revocation` es una fila aparte,
  > una por consentimiento (clave primaria), sólo de uno firmado
  > (`procedure_consent_revocation_of_signed`), sin `UPDATE` ni `DELETE`.

## 16. La firma electrónica certificada (D-A-005)

- **EN-155** — MIENTRAS el parámetro `requireCertifiedSignature` de la sede esté
  habilitado —que es el valor **por defecto**—, el sistema NO DEBERÁ permitir
  firmar una nota clínica sin **certificado de firma electrónica vigente**.
  > **Falta esquema.** El parámetro ya existe
  > —`site_parameter.require_certified_signature`, **`true` por defecto**—; lo
  > que no existe son **las columnas de la firma electrónica en la nota**.
  > `signed_by_id`, `signed_at` y `content_hash` (EN-027) se quedan como están:
  > esto se añade **junto** a ellos, no en su lugar.
  >
  > El usuario confirmó que **los médicos de esta clínica sí tienen certificado**,
  > así que el valor por defecto es el estricto y el A.M. 0009-2017 se cumple sin
  > transitorio. Se comprueba **al firmar**, no al dar de alta al profesional, por
  > lo mismo que EN-029 comprueba el registro ACESS: un certificado que caduca el
  > martes deja de habilitar el miércoles sin que nadie toque una fila.
- **EN-156** — DONDE `requireCertifiedSignature` esté deshabilitado, la nota
  DEBERÁ firmarse con la **credencial única** del profesional, y DEBERÁ quedar
  **constancia explícita** —conservada con la nota y visible en toda impresión y
  en toda exportación— de que esa firma **no lleva certificado**.
  > **Esquema desde el 08-10-2026 (`feat/f04-consulta-huecos`).** La constancia
  > es una columna de la nota, no un texto que la pantalla pinte: si vive en la
  > pantalla, desaparece en el PDF que alguien entrega en una inspección, que es
  > justo donde importa. `clinical_note.signature_method` (`CREDENTIAL` o
  > `CERTIFICATE`) la escribe la base en el acto de firmar
  > (`a_clinical_note_signature_states_its_method`: una firma que no declara
  > otro método es con credencial, el único camino que existe) y queda congelada
  > con el contenido (`trg_clinical_note_immutable`). Las notas firmadas antes
  > de la columna quedan en NULL, que se lee igual: no había otra forma. La nota la publica y el resumen
  > de la atención (DOC-111) la imprime.
  >
  > **Construido así mientras decide D-177.1:** el sistema no custodia todavía
  > ningún certificado, así que **toda firma es `CREDENTIAL`** y lleva la
  > constancia, también con el parámetro encendido. Escribir otra cosa sería
  > afirmar un certificado que no hubo. Que el parámetro encendido **impida**
  > firmar (EN-155) es lo que D-177.1 deja al autor.
  >
  > **Por qué es parametrizable pese a que aquí sí tienen certificado:** el sistema
  > es multi-instalación, y la norma de farmacias privadas
  > (**ARCSA-DE-2022-012-AKRG, Disposición General Décima**) admite para la receta
  > electrónica _«la signatura realizada en el sistema informático mediante el
  > registro con usuario y clave»_. Una clínica sin certificados no puede quedarse
  > sin poder trabajar — pero tampoco puede producir un archivo que **se crea**
  > historia clínica electrónica válida sin serlo, y eso es lo que la constancia
  > evita.

## 17. La conservación de la historia (D-A-011)

- **EN-157** — El plazo de conservación de la historia clínica DEBERÁ ser un
  **parámetro** cuyo valor por defecto es **quince años desde la última atención
  del paciente**, y el sistema NO DEBERÁ admitir configurarlo por debajo de ese
  valor.
  > El parámetro existe —`site_parameter.record_retention_years`, `15` por
  > defecto— y `site_parameter_retention_is_positive` sólo comprobaba que fuera
  > **mayor que cero**. **Construido el 07-10-2026:**
  > `site_parameter_retention_minimum` (`>= 15`), probado contra la base porque
  > quien lo baje por SQL no pasa por ningún DTO. Ninguna ruta lo escribe: la
  > pantalla de parámetros lo enseña y no lo edita.
  >
  > **Es por sede y la historia clínica no lo es**, así que hace falta una regla
  > que resuelva la ambigüedad y aquí está: SI dos sedes declaran plazos
  > distintos, ENTONCES sobre la historia de un paciente atendido en las dos
  > **gana el mayor**. D-A-011 lo llama parámetro de instalación por esta razón;
  > mientras la columna viva en `site_parameter`, la regla del máximo es lo que lo
  > hace equivalente.
  >
  > **La LOPDP obliga a fijarlo**: su **art. 10.i** exige _«establecer plazos para
  > su supresión o revisión periódica»_. No fijar plazo no es prudencia, es
  > incumplimiento — y era lo que este documento decía hasta el 20-08-2026
  > (EN-032). Quince años porque es el plazo que el MSP tuvo escrito hasta 2021 y
  > porque cubre la ventana penal del **COIP art. 417.3.a**, que impide que la
  > acción pública prescriba en menos de cinco años y reinicia otros cinco desde
  > la instrucción.
  >
  > A diferencia de `require_certified_signature` (EN-155), que **sí** es de sede
  > con sentido —los certificados los tiene el personal de un sitio—, la historia
  > clínica de un paciente es una sola aunque se le atienda en dos sedes. De ahí
  > la regla del máximo.
- **EN-158** — El sistema NO DEBERÁ borrar ninguna historia clínica al vencer el
  plazo, y DEBERÁ poder **declarar** el plazo vigente junto a la finalidad del
  tratamiento de los datos.
  > **Fijar el plazo y purgar son dos cosas distintas, y ésta es la que evita el
  > desastre.** D-004 y AG-102 ya lo dicen para la agenda: «retención» significa
  > «deja de verse en los listados operativos», no «deja de existir». Un parámetro
  > que además borre convierte un descuido de configuración en pérdida
  > irreversible de prueba médico-legal.
  >
  > La segunda mitad es el **art. 51 de la LOPDP**, que obliga a **declarar** los
  > plazos: el valor tiene que poder leerse desde el sistema para el aviso de
  > privacidad, no vivir sólo en un archivo de configuración que nadie sabe
  > consultar.
  >
  > **Construido el 07-10-2026:** `GET /configuration/record-retention` sirve
  > el plazo vigente de la instalación —el mayor de las sedes (EN-157)—, desde
  > cuándo cuenta y que nada se purga, y Administración lo enseña junto a los
  > parámetros de la sede. Que el aviso de privacidad lo cite solo, en vez de
  > copiarlo quien lo redacta, queda en la decisión de esta rama.

---

## 18. La historia a la vista durante la consulta (REQ-008, art. 6)

_El paso 4 de `FLUJO-DE-LA-ATENCION.md` lo dice con todas las letras: mientras
atiende, el médico **tiene delante la historia entera** —atenciones anteriores,
diagnósticos, alergias, lo que se recetó la última vez—, y «eso no es una
pantalla aparte a la que hay que ir: es parte de la consulta»._

- **EN-159** — CUANDO se abra una atención, el sistema DEBERÁ exponer en **una
  sola respuesta** el resumen de la historia del paciente: sus **alergias
  activas**, sus atenciones anteriores con el **diagnóstico principal** de cada
  una y las **constantes vitales** de cada una, resueltas por el **alcance de
  ficha**.
  > **Una respuesta y no cinco**, porque el requisito no es «que el dato exista»
  > sino «que esté delante». Una pantalla que tiene que acordarse de pedir cinco
  > cosas es una pantalla que un día pide cuatro, y la que falta es la alergia.
  >
  > **El orden es el de la relevancia clínica medida, no el del esquema.** §7 bis
  > del flujo recoge qué echaban en falta los clínicos en los tableros, por este
  > orden: **constantes vitales, ECG, informes de alta previos, laboratorio
  > previo**. De las cuatro, este sistema tiene hoy la primera; las otras tres
  > llegan con `orders` y con los certificados. Y el problema documentado **no es
  > falta de datos, es fragmentación**: los modelos fragmentados exigen más
  > esfuerzo para entender al paciente, así que la respuesta se compone **de una
  > sola consulta** y no de un cliente uniendo listas.
  >
  > **Por el alcance de ficha, y aquí más que en ninguna otra parte.** Cuando dos
  > fichas de la misma persona se fusionan, leer por `patient_id` devuelve media
  > historia clínica **y no falla ni avisa**: en una consulta eso es una alergia
  > que no aparece. Es la forma exacta de PA-009, y `patient-chart-scope.spec.ts`
  > rompe la compilación si esta lectura se escribe con el identificador desnudo.
- **EN-160** — El resumen NO DEBERÁ llevar el texto libre de las notas
  anteriores, y NO DEBERÁ copiarse dentro de ninguna nota nueva.
  > **Está medido y no es opinión.** De una nota clínica de hoy, **el 18% lo
  > escribió su autor**: el 46% está copiado y el 36% importado. En una década la
  > longitud mediana subió un 60% y la redundancia llegó al 58,8%, y la causa
  > está cuantificada — **cada 1% más de texto importado añade 1,5% de longitud**.
  > La regla que §7 bis saca de ahí es la de este requisito: _«ningún formulario
  > copia datos que ya están en el sistema dentro de un texto. Se enlazan o se
  > muestran al lado, nunca se pegan»_.
  >
  > Por eso el resumen lleva **identificadores y datos estructurados** —el id de
  > la atención, el código CIE-10, la cifra del peso— y no prosa: lo que se
  > enlaza se abre con `GET /encounters/:id/notes`, que ya existe y **deja su
  > propia fila de bitácora** cuando alguien lee de verdad la nota.
- **EN-161** — CUANDO se lea el resumen de la historia, el sistema DEBERÁ dejar
  **una** entrada de bitácora, y NO DEBERÁ dejar una por atención listada.
  > Abrir la historia de un paciente **es el acto que se registra** (EN-122), y
  > este resumen la abre: lleva diagnósticos, que es el dato más sensible del
  > expediente. Pero una fila por cada atención resumida es la forma de enterrar
  > los accesos que importan bajo cuarenta que no dicen nada — la línea que
  > EN-123, AG-072 y PA-023 ya trazaron.

## 19. Corregir y proponer en la pantalla de la atención (REQ-026, D-117)

_Revisión de usabilidad del autor del 04-10-2026: un diagnóstico mal puesto no
se podía quitar, y la pantalla preguntaba lo que el sistema ya sabe. Lo que se
puede deducir **con certeza** se propone con su porqué y se deja corregir; lo
que no, se pregunta con el dato delante. Las cuatro respuestas del autor son
D-117._

- **EN-180** — MIENTRAS la atención admita contenido clínico nuevo (`OPEN` u
  `ON_HOLD`) o tenga el alta (`DISCHARGED` o `COMPLETED`, EN-188), CUANDO el
  médico quite un diagnóstico, el sistema DEBERÁ
  **archivarlo** en `encounter_diagnosis_retraction` —la fila entera, con quién
  lo quitó y cuándo— y retirarlo de la atención, de modo que **deje de contar**
  en todo lo que lee los diagnósticos de la atención: el principal, la receta,
  la orden, el certificado y el RDACAA.
  > **Siempre con rastro, nunca un borrado** (D-117.3). Archivar y retirar, y no
  > una columna «anulado» en `encounter_diagnosis`, por el tamaño de lo que se
  > rompería: una decena de lectores de la tabla —el principal único, el recuento de la
  > receta, los documentos, los disparadores de maternidad de D-109 y D-110, el
  > resumen de la historia, la exportación— tendrían que acordarse de filtrar, y
  > el día que uno no lo haga cuenta un diagnóstico que el médico quitó. Con el
  > archivo, la tabla dice siempre la verdad sin que nadie filtre.
  >
  > **Garantía de la base:** `trg_encounter_diagnosis_delete_archived` rechaza
  > el `DELETE` de un diagnóstico que no esté ya en el archivo, y el archivo no
  > admite `UPDATE`, `DELETE` ni `TRUNCATE`. Sin archivo no hay borrado posible,
  > tampoco desde `psql`.
  >
  > SI la atención está interrumpida (`DISCONTINUED`) o anulada
  > (`ENTERED_IN_ERROR`), ENTONCES el sistema DEBERÁ rechazarlo con
  > `ENCOUNTER_ALREADY_CLOSED`, como al registrar (EN-009).
- **EN-181** — MIENTRAS la atención tenga alguna **nota firmada**, quitar un
  diagnóstico DEBERÁ admitirse sin motivo, y el motivo que se envíe DEBERÁ
  guardarse en el archivo con la fila quitada.
  > **Enmendado por EN-213 (D-126, 05-10-2026).** Antes la nota firmada
  > exigía un motivo escrito (`DIAGNOSIS_RETRACTION_REASON_REQUIRED`); ahora
  > la pantalla confirma una vez y el motivo queda para un papel en manos de
  > un tercero (EN-214).
  >
  > **Alcance (revisión del 04-10-2026, D-117.8).** Firmar la nota de
  > consulta (002) da el alta (EN-009); dentro de la atención viva, lo firmado
  > es una nota de evolución (005). Después del alta también se quita: EN-188.
  > El rastro de quién, cuándo y la fila entera lo guarda el archivo igual.
- **EN-182** — Ningún documento emitido de la atención —receta, orden,
  certificado— DEBERÁ impedir quitar un diagnóstico, editarlo ni cambiar el
  principal: cada uno DEBERÁ conservar los diagnósticos que imprimió al
  emitirse, sin que la corrección de la atención los cambie.
  > **Enmendado por ORD-121 (D-117.5, 05-10-2026).** Antes, una orden emitida
  > con algún examen sin anular lo impedía (`DIAGNOSIS_CITED_BY_ISSUED_DOCUMENT`,
  > retirado), porque la orden leía los diagnósticos de la atención al
  > mostrarse y la salida era anular los exámenes. Ahora la orden congela los
  > suyos al emitirse (`a_service_order_freeze_diagnoses`), como la receta
  > (`a_prescription_freeze_diagnoses`, PR-026) y el certificado (CER-027), y
  > se retiran `encounter_has_document_citing_diagnoses` y
  > `trg_encounter_diagnosis_rank_frozen_when_cited`.
  >
  > Lo que un papel en manos de un tercero imprimió no se corrige en silencio:
  > quitarlo o cambiar su código pide el motivo de lista (EN-212, EN-214).
- **EN-183** — MIENTRAS la atención admita contenido clínico nuevo o tenga el
  alta (EN-188), CUANDO el médico marque otro diagnóstico como **principal**, el sistema DEBERÁ hacerlo
  principal y pasar el anterior principal, si lo había, detrás del último rango
  en uso, en una sola transacción.
  > Es la salida de quitar el principal: sin ella, la atención se queda sin
  > principal y el médico no puede firmar ni arreglarlo salvo quitando y
  > volviendo a registrar. `encounter_diagnosis_one_primary` sigue garantizando
  > que nunca hay dos.
  >
  > **Desde EN-212 (D-127)** los dos cambios de rango son ediciones con sello,
  > así que el rango anterior de cada uno queda como versión; y tras el alta
  > también se hace de un clic.
  >
  > **Tras el alta, nunca sin principal** (revisión del 06-10-2026, M5): SI la
  > atención tiene el alta y se pide desmarcar el principal o quitarlo,
  > ENTONCES el sistema DEBERÁ rechazarlo con
  > `DIAGNOSIS_PRIMARY_REQUIRED_AFTER_DISCHARGE`. La salida es esta misma
  > regla —marcar otro, que pasa el anterior detrás— y después quitar o dejar
  > el anterior. **No se promueve ninguno solo**: ningún camino lo hacía, y
  > cuál es la causa de la consulta lo dice el médico. Antes del alta sigue
  > admitiéndose quedarse sin principal un momento. **Garantía de la base**:
  > `trg_encounter_diagnosis_primary_after_discharge_update` y `…_delete`,
  > diferidos, con `encounter_has_discharge`: al COMMIT una atención con el
  > alta que perdió su principal tiene otro; sólo miran la fila que lo era,
  > así que una atención antigua sin principal no queda bloqueada.
- **EN-188** — MIENTRAS la atención tenga el alta (`DISCHARGED` o
  `COMPLETED`), el médico DEBERÁ poder quitar un diagnóstico (EN-180) y marcar
  otro como principal (EN-183). Siguen valiendo EN-180 (archivo con
  quién y cuándo) y EN-182 (la orden con exámenes vivos lo impide). SI el
  diagnóstico es el **último** de la atención, ENTONCES DEBERÁ rechazarlo con
  `DIAGNOSIS_LAST_AFTER_DISCHARGE`.
  > **Enmendado por EN-213 (D-126, 05-10-2026): quitar tras el alta ya no
  > exige motivo**, sólo una confirmación en la pantalla; el motivo lo pide un
  > papel en manos de un tercero (EN-214).
  >
  > **Enmendado por EN-212 (D-127, 05-10-2026).** La regla de que tras el
  > alta el principal no se reordena —G2, con `DIAGNOSIS_PRIMARY_AFTER_DISCHARGE`,
  > retirado— se quitó: el principal cambia de un clic y el rango anterior
  > queda como versión. Corregir tras el alta pide `record:sign` y registro
  > ACESS vigente (EN-212, D-117.13).
  > **D-117.8, resuelta por el autor el 04-10-2026.** Enmendar la nota 002 no
  > corrige el bloque K que va al RDACAA: éste lee los diagnósticos de la
  > atención (EN-110), no el texto de la nota. Sin esta salida, un código mal
  > puesto viajaba al Ministerio para siempre. Marcar otro como principal entra
  > por lo mismo: quitar el principal sin poder nombrar otro dejaría la atención
  > sin principal en el RDACAA.
  >
  > **Desde EN-215 (D-117.12) tras el alta también se registra un
  > diagnóstico nuevo.** G1 se mantiene: no se quita el último (revisión
  > clínica), porque la atención quedaría un momento con el alta y sin
  > diagnóstico; la salida es registrar el correcto y quitar después el
  > equivocado, o editarlo (EN-212). **Garantía de la base**: el disparador del archivo.
  >
  > Que una atención interrumpida o anulada no admita quitar es **sólo del
  > servicio**, como antes de esta regla.
- **EN-189** — SI un **certificado emitido** de la atención —vigente o
  anulado— imprimió el código CIE-10 del diagnóstico que se quita, ENTONCES
  quitarlo DEBERÁ exigir un **motivo escrito**, y SI falta, el sistema DEBERÁ
  rechazarlo con `DIAGNOSIS_RETRACTION_REASON_REQUIRED`; y la atención DEBERÁ
  servir, con cada diagnóstico, si un certificado emitido lo cita, para que la
  pantalla pida el motivo antes de enviar.
  > **Ampliado por EN-214**: lo mismo con una receta emitida (D-117.14), y el
  > motivo se elige de una lista en la pantalla (D-126.3).
  > **D-117.9, resuelta por el autor el 04-10-2026.** El certificado congeló
  > sus diagnósticos al emitirse (CER-027, `medical_certificate.diagnoses`) y no
  > cambia; la historia tiene que explicar por qué el papel dice otra cosa.
  > **También el anulado**: el papel pudo circular antes de anularse, y pedir
  > una frase cuesta poco. Se compara por **código** porque el certificado
  > guarda el código y no la fila. **Garantía de la base**, en el mismo
  > disparador del archivo.
- **EN-184** — CUANDO el médico elija un concepto CIE-10 para registrar un
  diagnóstico, el sistema DEBERÁ **proponer** «subsecuente» si la misma
  **categoría** —los tres primeros caracteres— consta en una atención anterior
  no anulada del paciente, dentro del alcance de ficha y de sedes de quien
  pregunta, y «primera vez» en otro caso; y DEBERÁ decir **cuál** atención y
  qué código lo justifican.
  > Instructivo RDACAA, p. 13: la subsecuente es _«la consulta médica brindada a
  > un paciente por segunda vez o anterior y por una determinada enfermedad»_. La
  > categoría y no el código exacto (D-117.4): E11.6 tras E11.9 es la misma
  > diabetes. **Es una propuesta y no un dato**: el registro sigue exigiendo que
  > se envíe `occurrence` (EN-045), y el médico la cambia si no aplica.
  >
  > Lee historia clínica, así que deja **una** fila de bitácora (EN-161) y se
  > resuelve por el alcance de ficha (EN-159): con una ficha fusionada, la
  > diabetes registrada en la absorbida cuenta.
- **EN-185** — CUANDO se vaya a abrir la atención de una cita, el sistema DEBERÁ
  decir si el paciente tiene atenciones anteriores no anuladas que puedan ser
  de la **misma especialidad** de la cita; SI no tiene ninguna **en ninguna
  sede**, DEBERÁ proponer «primera vez»; SI tiene, DEBERÁ devolver la última
  dentro del alcance de sedes de quien pregunta —fecha y diagnóstico
  principal— o, si sólo las hay fuera de ese alcance, decir únicamente que las
  hay, y NO DEBERÁ proponer nada.
  > **En ninguna sede, y no en las que ve quien pregunta** (revisión del
  > 04-10-2026): «primera vez» con sólo las sedes propias no es cierta, y se
  > cobra. Fuera del alcance viaja un sí o un no, nunca el contenido. Una
  > atención sin cita o con una cita sin tipo de servicio cuenta como «puede
  > ser del servicio», y la atención de la propia cita no cuenta.
  > **EN-007 no cambia** (D-117.1). Sin ninguna atención en el servicio, la
  > consulta es de primera vez con certeza; con atenciones, depende de si viene
  > por lo mismo, y eso sólo lo sabe quien tiene al paciente delante — el caso
  > más corriente es un paciente conocido con un problema nuevo, que es de
  > primera vez. Por eso la respuesta lleva el dato para decidir y no una
  > casilla marcada. Y la diferencia **se cobra** (BI-158), así que una
  > propuesta equivocada no es inocua.
  >
  > Deja una fila de bitácora, como EN-184.
  >
  > **Enmendado por EN-313 (28-10-2026).** Una llegada sin cita, o una cita
  > sin tipo de servicio o con un servicio sin especialidad, no tiene
  > especialidad que comparar, y por la regla de arriba toda atención que no
  > se sabe de otra especialidad «puede ser del servicio»: sin especialidad
  > cuentan todas. El sistema DEBERÁ proponer «primera vez» sólo si el
  > paciente no tiene ninguna atención no anulada **en ninguna sede** —sin
  > contar la de la propia llegada— y, si tiene alguna, NO DEBERÁ proponer
  > nada ni devolver cuál es ni si está fuera del alcance (`specialtyKnown`
  > falso, `last` nulo, `elsewhere` falso). Antes no se proponía nada, y la
  > llegada sin cita —el caso del referido— llegaba a la firma sin propuesta.
- **EN-186** — El sistema DEBERÁ servir con cada diagnóstico su clasificación
  **prevención** o **morbilidad** derivada del código (EN-046), y la pantalla
  DEBERÁ mostrarla con su porqué sin preguntarla.
  > Instructivo, p. 62: prevención son los códigos **Z00 a Z99** y morbilidad
  > todos los demás (p. 63). El plan de la rama decía Z00–Z13 y Z30–Z39; el
  > instructivo dice el capítulo entero.
- **EN-187** — MIENTRAS la atención admita contenido clínico nuevo, el médico
  DEBERÁ poder **corregir la modalidad** de la atención (morbilidad o
  prevención), y SI el diagnóstico principal es de una modalidad distinta de la
  de la atención, la pantalla DEBERÁ avisarlo y ofrecer la corrección.
  > La modalidad de la atención dice a qué vino el paciente (EN-046) y al abrir
  > no se puede deducir: la cita no lleva un tipo estructurado, sólo el nombre
  > libre del tipo de servicio (D-117.2). Cuando ya hay principal, sí hay algo
  > con qué compararla. **Aviso, no bloqueo**: una consulta de control del
  > embarazo en la que se trata una faringitis es prevención con un principal
  > de morbilidad si el médico así lo ordena.
  >
  > **Ampliado por EN-215 (05-10-2026):** también tras el alta, con
  > `PATCH /encounters/:id`, junto con la primera vez o subsecuente; la ruta
  > `PUT /encounters/:id/care-modality` se retira.

---

## 20. La nota a la medida de la clínica, y lo registrado dentro de ella (REQ-002, REQ-008, D-124, D-125)

_Revisión de usabilidad del autor del 04-10-2026: el médico escribía en la
sección de antecedentes lo que ya estaba registrado como alergia o antecedente,
la nota era la misma para pediatría y para odontología, y una cita atendida no
dejaba ver su atención._

- **EN-200** — El sistema DEBERÁ guardar la plantilla de la nota de consulta
  (002) como **versiones publicadas e inmutables**, cada una con sus secciones
  en orden, quién la publicó y cuándo; publicar DEBERÁ crear la versión
  siguiente y NO DEBERÁ modificar ninguna anterior.
  > Es el patrón de `document_template` (documents/H3). **Garantía de la
  > base:** `trg_clinical_note_template_append_only` rechaza `UPDATE`,
  > `DELETE` y `TRUNCATE`, y `clinical_note_template_version_unique` rechaza
  > dos versiones con el mismo número para la misma especialidad.
  >
  > Publicar dice **sobre qué versión** se editó. SI ya no es la última
  > —otra persona publicó entretanto—, ENTONCES el sistema DEBERÁ rechazarlo
  > con `NOTE_TEMPLATE_STALE` en vez de pisar sus cambios (revisión del
  > 04-10-2026).
  >
  > Sin ninguna versión publicada, la plantilla es la de serie: las seis
  > secciones de EN-020 con su título y su ayuda. Una instalación que nunca
  > entre en la pantalla no pierde nada.
- **EN-201** — SI una versión publicada de la plantilla de la 002 **no contiene
  exactamente una vez** cada sección del mínimo de EN-020 —motivo de consulta,
  antecedentes, enfermedad actual, revisión por órganos y sistemas, examen
  físico y plan de tratamiento—, o marca alguna de ellas como no obligatoria,
  ENTONCES el sistema DEBERÁ rechazarla con `NOTE_TEMPLATE_INVALID` nombrando
  la sección.
  > La clínica cambia el **título visible**, la **ayuda** y el **orden**; la
  > clave de la sección —lo que se guarda en `content` y lo que se valida al
  > firmar— no cambia nunca. Lo que la norma pide no lo quita un
  > administrador.
  >
  > **Y la firma exige el mínimo aunque la plantilla guardada no lo traiga**:
  > una fila escrita fuera de la publicación, o un mínimo que crezca después,
  > no deja firmar una nota sin él. La plantilla decide títulos y orden; el
  > art. 6, lo que no puede faltar.
- **EN-202** — El sistema DEBERÁ permitir añadir a la plantilla **secciones
  propias** de la clínica, de texto o de una lista de opciones, cada una
  obligatoria o no; SI una lista tiene menos de dos opciones o alguna repetida,
  o dos secciones comparten título, ENTONCES el sistema DEBERÁ rechazarla con
  `NOTE_TEMPLATE_INVALID`.
  > La clave de una sección propia la pone el servidor al crearla y se
  > conserva entre versiones, así que renombrarla no deja huérfano lo escrito.
  > **Nunca se reutiliza**: la de una sección quitada no se da a otra nueva,
  > o `content.extra2` querría decir dos cosas en dos notas.
  > Una sección propia de lista guarda **una** opción.
- **EN-203** — DONDE haya una plantilla publicada para la **especialidad** de la
  atención, CUANDO se abra una nota de consulta, el sistema DEBERÁ usar su
  última versión; si no la hay, la última de la plantilla de la clínica; y si
  tampoco, la de serie (D-124).
  > La especialidad es la del tipo de la cita y, sin cita o con una cita sin
  > tipo, la principal del profesional. La plantilla la elige el **servidor**: la pantalla no la
  > manda, porque una nota escrita con una plantilla y validada con otra es el
  > fallo que esto evita.
  > **Enmendado el 11-10-2026 (ADR-013).** La especialidad es la del servicio de consulta de la cita.
- **EN-204** — Cada nota DEBERÁ guardar la **versión de la plantilla** con la
  que se abrió, y el sistema DEBERÁ validarla y presentarla siempre con esa
  versión: publicar una nueva NO DEBERÁ alterar una nota firmada ni un
  borrador abierto.
  > `clinical_note.template_id`, nulo en las notas anteriores y en las de
  > serie. `form_version` sigue siendo la del formulario del MSP: son dos
  > versiones de dos cosas distintas.
- **EN-205** — CUANDO se firme una nota, el sistema DEBERÁ exigir las secciones
  **obligatorias de su plantilla** —las del mínimo y las propias marcadas
  obligatorias— y DEBERÁ rechazar con `NOTE_CONTENT_INCOMPLETE` una sección de
  lista cuyo valor no sea una de sus opciones.
- **EN-206** — CUANDO se firme una nota de consulta o de evolución, el sistema
  DEBERÁ guardar dentro de su contenido, **antes de calcular el hash**, la foto
  de las alergias activas, la afirmación de «sin alergias conocidas» vigente y
  los antecedentes personales y familiares vigentes del paciente en ese
  instante; y NO DEBERÁ aceptar esa foto de la pantalla.
  > Es la instantánea que EN-085 dejó pendiente. Dentro del hash (EN-027)
  > porque es parte de lo firmado: lo firmado no cambia si la ficha cambia
  > después, y si alguien la retocara en la base el hash lo diría.
  >
  > **Una enmienda conserva la foto de la versión que enmienda**: corrige lo
  > que se escribió en aquel acto, y aquel acto sabía lo que sabía. Las notas
  > firmadas antes de esta entrega no tienen foto y no se les inventa.
  >
  > Se lee con `chartScope` (la ficha y las que absorbió), como el resumen de
  > la historia (EN-159), y la toman **todas las firmas**: la de la nota y la
  > de los borradores que firma la interrupción «con lo hecho» (EN-167), que
  > firma antes de cerrar la atención.
  >
  > **Límite aceptado:** la foto se lee justo antes de la transacción de
  > firma, con los lectores compartidos. Lo que se registre o se descarte en
  > esos milisegundos queda en la ficha y en su rastro, y la foto dice lo que
  > la ficha decía en `takenAt`.
- **EN-207** — CUANDO se firme una nota de consulta, el sistema DEBERÁ dar por
  escrita la sección de **antecedentes** si tiene texto, **o** si la foto de
  EN-206 contiene al menos un antecedente personal o familiar, **o** si el
  borrador lleva la constancia **«niega antecedentes»**; una alergia sola y
  «sin alergias conocidas» NO DEBERÁN bastar (D-125, ajustada el 05-10-2026).
  > Así el médico no reescribe lo que ya registró, y el texto queda para lo que
  > no cabe en un antecedente. Ni una alergia ni «sin alergias conocidas» dicen
  > nada de los antecedentes personales ni familiares que pide el art. 6.
  >
  > **La constancia es de la nota, no de la ficha** (`fix/fallos-inventario`):
  > es lo que dijo el paciente en ESTA consulta y puede cambiar en la
  > siguiente, a diferencia de un antecedente registrado. Viaja en el borrador
  > como `backgroundDenied: true` —el único valor del contenido que no es
  > texto, y sólo admite `true`—, se marca con un clic y sin motivo (D-126), y
  > al firmar pasa a la foto como `historyDenied`, dentro del hash (EN-027);
  > quién y cuándo son el firmante y el instante de la firma. **No se congela
  > si algo la contradice**: un antecedente registrado o texto escrito en la
  > sección. La nota diría las dos cosas.
  >
  > **Cada firma decide la suya, también la enmienda** (EN-025): la constancia
  > sale del contenido que se firma, nunca de la foto heredada, así que una
  > enmienda puede retirar una constancia marcada por error. **Una foto firmada
  > antes de esta regla** (sin `historyDenied`) se juzga con la regla con que
  > se firmó, en la que una alergia cubría la sección. Así, enmendar una nota
  > antigua no exige lo que su firma no exigía.
- **EN-208** — El sistema DEBERÁ permitir buscar las atenciones de una ficha
  **por la cita** de la que nacieron, en cualquier estado salvo anulada por
  error, con `record:read`.
  > Es lo que deja **ver** la atención de una cita atendida (AG-160) sin
  > recorrer la historia por páginas (EN-162) y sin que el listado de la agenda
  > publique el identificador de la atención, que EN-016 no publica a
  > propósito.

---

## 21. Corregir es editar: el diagnóstico (D-126, D-127, D-117.13 a D-117.16)

_El autor, 04-10-2026: «no me dejas editar un diagnóstico, sólo quitar… si me
confundí en algo simple tengo que quitar y luego agregar». D-127 sustituye las
reglas que obligaban a quitar y registrar de nuevo, y D-126 pone la fricción:
antes de firmar, ninguna; con lo firmado, una confirmación (de la pantalla);
con un papel en manos de un tercero, un motivo de lista._

- **EN-212** — MIENTRAS la atención admita contenido clínico nuevo o tenga el
  alta, CUANDO el médico edite un diagnóstico, el sistema DEBERÁ cambiar en la
  misma fila lo que se envía —el **concepto CIE-10** (y con él el código y la
  descripción, EN-040 a EN-042), la **condición**, la **ocurrencia** y si es el
  **principal** (EN-183)— y DEBERÁ guardar la versión anterior entera en
  `record_version`, con quién la sustituyó y cuándo; y DEBERÁ exponer esas
  versiones, de la más reciente a la más antigua, a quien puede leer los
  diagnósticos de la atención. Además:
  - SI cambia el código y un **certificado emitido** (EN-189), una **receta
    emitida** (D-117.14) o una **orden emitida** (ORD-121) de la atención
    —vigentes o anulados— imprimió el código anterior, ENTONCES DEBERÁ exigir un motivo y, SI falta, rechazarlo
    con `DIAGNOSIS_EDIT_REASON_REQUIRED`;
  - SI la atención tiene el alta y quien edita no tiene `record:sign` en su
    sede, ENTONCES DEBERÁ rechazarlo con
    `DIAGNOSIS_CORRECTION_REQUIRES_SIGNATURE`; y SI su registro ACESS no está
    vigente, con `PRACTITIONER_NOT_LICENSED` (D-117.13). Vale también para
    marcar el principal (EN-183);
  - SI la atención ya se reportó al RDACAA (`reported_at`, EN-111), ENTONCES
    DEBERÁ rechazarlo con `ENCOUNTER_ALREADY_REPORTED` (D-117.16);
  - SI el cambio de código dejaría sin diagnóstico obstétrico (O00–O99,
    Z34–Z39) a un **reposo de maternidad no anulado** de la atención,
    ENTONCES DEBERÁ rechazarlo con `DIAGNOSIS_SUPPORTS_MATERNITY_REST`
    (D-117.15): la salida es anular el reposo.
  > **D-127.** Sustituye la regla de EN-180 de que lo que un diagnóstico es no
  > se reescribe (`encounter_diagnosis_identity_frozen`, retirado) y la rama
  > G2 de EN-188. Lo que aquellas garantizaban —que lo dicho no se pierda— lo
  > garantiza la versión: `trg_encounter_diagnosis_record_version`
  > (`record_version_archive('edited_by_id', 'edited_at', 'id')`) archiva la
  > fila anterior en la misma sentencia y rechaza la edición sin sello
  > (`EDIT_NOT_STAMPED`). Lo derivado del código —prevención o morbilidad
  > (EN-186)— se recalcula solo; la propuesta de subsecuente (EN-184) la pide
  > la pantalla al elegir el concepto nuevo.
  >
  > **La confirmación es de la pantalla, no de la API (D-126.2):** con una
  > nota firmada o tras el alta, la pantalla confirma una vez. La API no pide
  > nada más que el motivo de arriba: el asistente de IA corrige igual que una
  > persona (D-127.5).
  >
  > **El motivo se guarda en la fila nueva** (`edit_reason`), y la lectura de
  > versiones lo devuelve junto a la versión que esa edición sustituyó. Sólo
  > se debe al cambiar el **código**: la condición y la ocurrencia no las
  > imprime ningún papel.
  >
  > **Y sobrevive a quitar el diagnóstico** (revisión del 06-10-2026): el
  > archivo de los quitados guarda también `edit_reason`, `edited_by_id` y
  > `edited_at` de la fila viva, y `encounter_diagnosis_retraction_matches` los
  > compara, así que el motivo de recodificar lo que un certificado imprimió
  > (J00 → J06) se sigue leyendo en las versiones del diagnóstico quitado. Los
  > archivos anteriores a `20261006062930` los tienen vacíos: ese estado no
  > está en ninguna otra parte y no se inventa.
  >
  > **Garantía de la base**, en `trg_encounter_diagnosis_edit_admits`: el
  > motivo (`encounter_diagnosis_code_on_paper`, la función que también usa el
  > servicio), el reposo de maternidad y el reporte; el código del concepto y
  > su vigencia siguen siendo `trg_diagnosis_snapshot` y
  > `trg_diagnosis_concept_in_force`, que ahora miran también el UPDATE, y la
  > descripción la pone la base. **Lo que la base no garantiza**: que el
  > motivo sea de esta edición y no uno que quedó de la anterior (la API lo
  > escribe siempre), ni `record:sign` (la base no conoce la sesión).
  >
  > **D-117.13 bajo el bloqueo, también la licencia** (revisión del
  > 06-10-2026, M6): el servicio decide, sea cual sea el estado que leyó, si
  > quien corrige firma en la sede **y** tiene el registro vigente, y el
  > adaptador vuelve a preguntar el estado bajo el bloqueo de la atención: un
  > alta que llega entre las dos lecturas se rechaza allí con la misma frase
  > (`DIAGNOSIS_CORRECTION_REQUIRES_SIGNATURE`, `PRACTITIONER_NOT_LICENSED` o
  > `PRACTITIONER_PROFILE_REQUIRED`). `record:sign` sólo en otra sede no basta.
  >
  > **D-117.15, «vigente» es «no anulado»**, la lectura de CER-048: el reposo
  > se sostiene sobre el diagnóstico de la atención (CER-049) mientras no se
  > anule, aunque su período haya pasado. Se aplica antes y después del alta.
- **EN-213** — CUANDO el médico quite un diagnóstico (EN-180), el sistema NO
  DEBERÁ exigir motivo por tener la atención una nota firmada (enmienda EN-181)
  ni por tener el alta (enmienda EN-188); y CUANDO, mientras la atención admita
  contenido clínico nuevo, pida **deshacer** el quitar, el sistema DEBERÁ
  devolver el diagnóstico tal como era —concepto, condición, ocurrencia, nota—
  como fila nueva, con su rango, salvo que fuera el principal y otro haya
  quedado como principal entretanto, en cuyo caso DEBERÁ volver detrás del
  último; y DEBERÁ dejar el archivo marcado, una sola vez, con quién lo
  recuperó, cuándo y como qué fila, y fuera de la lista de quitados. SI ya se
  recuperó, o el mismo código volvió a registrarse en la atención, ENTONCES
  DEBERÁ rechazarlo con `DIAGNOSIS_NOT_RESTORABLE`. Siguen valiendo, al quitar,
  las negativas de EN-212: `record:sign` y licencia tras el alta (D-117.13),
  la atención reportada (D-117.16) y el último diagnóstico obstétrico de un
  reposo de maternidad no anulado (D-117.15), además de EN-188 G1.
  > **D-126.1 y .2.** Antes de firmar, quitar es un clic con «Deshacer» en el
  > aviso; con una nota firmada o el alta, una confirmación en la pantalla. La
  > API no pide nada de eso: el rastro —quién, cuándo, la fila entera— lo
  > guarda el archivo igual que antes. `POST …/diagnoses/:diagnosisId/restore`
  > recibe el identificador que el diagnóstico tenía, que es el de su archivo.
  >
  > **Fila nueva, no la misma**: el identificador del archivo es el de la fila
  > quitada, y un segundo «quitar» del recuperado lo necesitaría. Recuperar es
  > registrar (EN-009): por eso sólo en la atención viva. **«Deshacer» crea un
  > identificador nuevo** (revisión del 06-10-2026, m2): quien guardara el
  > anterior lo encuentra en el archivo, y el archivo dice como qué fila volvió
  > (`restored_as_id`). La lectura de versiones del recuperado sigue ese enlace
  > hacia atrás y devuelve, después de las suyas, las de la fila quitada —cada
  > una con el `version` de su fila—, para que deshacer no esconda lo que se
  > corrigió antes.
  >
  > **Garantía de la base**: `encounter_diagnosis_retraction_frozen`
  > (`encounter_diagnosis_retraction_guard`) admite como única escritura del
  > archivo marcarlo recuperado una vez, hacia un diagnóstico vivo de la misma
  > atención y el mismo concepto (`encounter_diagnosis_retraction_restored_as_itself`);
  > nada más del archivo cambia, ni se desmarca. Que la nota firmada y el alta
  > ya no pidan motivo lo dice `encounter_diagnosis_retraction_needs_reason`,
  > que ahora sólo mira los papeles.
- **EN-214** — SI una **receta emitida** de la atención —vigente o anulada—
  imprimió el código del diagnóstico que se quita (D-117.14), ENTONCES quitarlo
  DEBERÁ exigir un motivo, y SI falta, el sistema DEBERÁ rechazarlo con
  `DIAGNOSIS_RETRACTION_REASON_REQUIRED`, como con un certificado (EN-189); y
  la atención DEBERÁ servir, con cada diagnóstico, si una receta emitida lo
  imprimió (`printedOnPrescription`), para que la pantalla pida el motivo antes
  de enviar.
  > **D-126.3**: el motivo sólo cuando el papel está en manos de un tercero
  > —la farmacia, el empleador, el IESS y, desde ORD-121, el laboratorio:
  > la orden emitida también cuenta, y la lista lo dice con `printedOnOrder`—, y de una lista con «Otro»: «Código
  > mal elegido», «Diagnóstico descartado», «Otro». La lista es de la pantalla;
  > la API guarda el texto. Es la misma regla que EN-212 aplica al cambiar el
  > código, con la misma función: `encounter_diagnosis_code_on_paper`.
- **EN-215** — MIENTRAS la atención tenga el alta (`DISCHARGED` o
  `COMPLETED`), el médico DEBERÁ poder **registrar un diagnóstico nuevo**
  (EN-040 a EN-049), y MIENTRAS la atención admita contenido clínico nuevo o
  tenga el alta, DEBERÁ poder **corregir la modalidad** de la atención
  (EN-187) y si es de **primera vez o subsecuente** (EN-007) con
  `PATCH /encounters/:id`; y el sistema DEBERÁ guardar la atención anterior
  entera en `record_version`, con quién la corrigió y cuándo. Además:
  - SI la atención tiene el alta y quien registra o corrige no tiene
    `record:sign` en su sede, ENTONCES DEBERÁ rechazarlo con
    `DIAGNOSIS_CORRECTION_REQUIRES_SIGNATURE`; y SI su registro ACESS no está
    vigente, con `PRACTITIONER_NOT_LICENSED` (D-117.13);
  - SI la atención ya se reportó al RDACAA, ENTONCES DEBERÁ rechazarlo con
    `ENCOUNTER_ALREADY_REPORTED` (D-117.16);
  - SI la atención está interrumpida o anulada, ENTONCES DEBERÁ rechazarlo con
    `ENCOUNTER_ALREADY_CLOSED`.
  > **D-117.12, bajada a D-126 (05-10-2026).** La recomendación pedía motivo;
  > con D-126 basta **una confirmación en la pantalla**: el RDACAA lee los
  > diagnósticos, la modalidad y la primera vez de la atención, no de la nota,
  > y sin esta salida un código que faltaba no llegaba nunca al Ministerio. La
  > API no pide nada más (D-127.5). «Deshacer» un quitar sigue siendo sólo de
  > la atención viva (EN-213).
  >
  > **Garantía de la base**: `trg_encounter_record_version`
  > (`record_version_archive('corrected_by_id', 'corrected_at', 'id')`) sólo
  > cuando cambia `careModality` o `visitSequence` —el resto de escrituras de
  > la atención no llevan sello—, y rechaza la corrección sin sello nuevo;
  > `trg_encounter_coding_correction_admits` (`encounter_reported`) y
  > `trg_encounter_diagnosis_insert_admits` (`encounter_diagnosis_reported`)
  > rechazan corregir o registrar en una atención reportada. **Lo que la base
  > no garantiza**: `record:sign` y la licencia (la base no conoce la sesión),
  > ni el estado (lo rechaza el servicio, como al quitar, EN-180).
  >
  > ⚠️ **El precio de la consulta no se recalcula.** Cambiar primera vez por
  > subsecuente cambia qué consulta se cobra (BI-158), pero el cargo lo
  > propone `billing` al enviar la atención a caja, y un cargo ya propuesto y
  > sin facturar se queda con la consulta con que nació. Recalcularlo desde
  > aquí cruzaría al módulo `billing` (la resolución del precio vive en su
  > adaptador): queda para caja.
  >
  > **Resuelto por BI-203 (D-134.2, 06-10-2026):** tras la corrección, este
  > módulo avisa a `billing` por el puerto `CONSULTATION_REPRICER` de
  > `shared/billing`, y `billing` re-tarifa el cargo de la consulta que siga
  > sin facturar. El aviso nunca falla hacia la atención.

---

## 22. Corregir es editar: la nota firmada, los signos y la salida de la atención (D-126, D-127, D-128.1, D-132)

_Inventario de `fix/menos-preguntas`, filas AT-13 a AT-23. Lo firmado se edita
en el sitio y la historia la guarda el sistema; los signos no se pierden por
falta de una medida; y salir de la atención pide lo justo._

- **EN-216** — CUANDO quien tenga `record:sign` pulse «Editar» sobre la nota
  firmada vigente, la pantalla DEBERÁ abrir la **enmienda** (EN-025) en el
  mismo panel de la nota, con lo escrito en la versión firmada ya cargado, y
  DEBERÁ pedir el motivo de una lista —«Error de transcripción», «Dato
  omitido», «Otro» con texto— que viaja como `amendmentReason`; y la versión
  firmada NO DEBERÁ cambiar; y la nota enmendada DEBERÁ mostrar el motivo de
  la enmienda vigente, con quién y cuándo («Enmendada: Dato omitido · quién ·
  cuándo»).
  > **D-134.1, construido así mientras el autor decide: «Paciente equivocado»
  > no es un motivo de enmienda.** Enmendar reescribe la nota en la MISMA
  > historia: el texto del otro paciente seguiría legible como versión
  > sustituida, la atención y su RDACAA seguirían a nombre de éste, y el
  > paciente correcto nunca recibiría la nota. Un paciente equivocado no se
  > enmienda: se retira la nota y se escribe en la historia correcta (AT-16,
  > aún sin construir). Queda al asesor si el texto ajeno que ya está en una
  > historia es una brecha (D-131.2). «Paciente equivocado» sigue siendo un
  > motivo de ANULAR la atención (EN-218), que es otra cosa.
  > **D-127.3 y D-128.1.** Para el médico es «Editar»; para la historia, una
  > versión nueva. El original sigue siendo la fila firmada que
  > `trg_clinical_note_immutable` no deja tocar, y se lee entre las versiones
  > anteriores. La lista es de la pantalla (`clinica-web`); la API no cambia:
  > `POST …/notes/:noteId/amend` con el texto, obligatorio
  > (`AMENDMENT_REASON_REQUIRED`, `clinical_note_amendment_reason`). Al firmar,
  > la pantalla dice «Después se podrá corregir con Editar; queda la versión
  > firmada» en lugar de «una nota firmada no se edita» (AT-13).
- **EN-217** — CUANDO se guarden los signos vitales de una atención y falte
  la antropometría que EN-063 hace obligatoria, el sistema DEBERÁ guardar la
  toma igualmente y DEBERÁ servir, al guardarla y al leerla, qué medidas
  faltan (`anthropometryPending`); SI se firma la nota de consulta (002) que
  da el alta mientras falte alguna, ENTONCES DEBERÁ rechazarlo con
  `ANTHROPOMETRY_PENDING`, nombrando cada medida; y MIENTRAS la atención tenga
  el alta, DEBERÁ admitir **corregir** la toma ya registrada —con su versión
  (EN-210)—, y SI la atención ya se reportó al RDACAA, ENTONCES DEBERÁ
  rechazarlo con `ENCOUNTER_ALREADY_REPORTED`; y SI la corrección tras el alta
  dejaría pendiente alguna medida obligatoria, ENTONCES DEBERÁ rechazarla con
  `ANTHROPOMETRY_PENDING`, nombrando cada medida, sin cambiar la toma (D-134.3).
  > **D-132 B.** Rechazar la toma entera perdía la presión arterial de la
  > gestante que no se podía pesar —la cifra que alerta de preeclampsia— o
  > hacía teclear un peso inventado que llegaba falso al RDACAA. Interrumpir
  > (EN-167) firma la 002 sin dar el alta y no lo exige. Tras el alta no se
  > registra una toma **nueva** (EN-130, `ENCOUNTER_ALREADY_CLOSED`): se
  > corrige la que hay, y la corrección no mueve el tablero.
  >
  > **Garantía de la base**: `encounter_anthropometry_pending` es la única
  > lectura de la regla —edad congelada, registro `PREGNANT` de la ficha o de
  > una absorbida vigente en la fecha clínica, extremos incluidos— y la usan
  > la respuesta de la toma, la firma (bajo el bloqueo de la atención) y
  > `trg_clinical_note_sign_needs_anthropometry`, diferido como el de EN-020.
  > Desde la enmienda de EN-063 (07-10-2026) la condición vive en
  > `encounter_anthropometry_required` y `pending` es «lo exigido que falta»
  > encima de ella: sigue siendo una sola regla, con dos preguntas.
  > **Lo que no garantiza la base**: que la corrección de una atención
  > reportada se rechace; lo hace el adaptador bajo el bloqueo.
  >
  > **D-134.3, construido así mientras el autor decide quién corrige tras el
  > alta** (hoy `vitals:write`, sin `record:sign`): ninguna corrección deja
  > pendiente el peso o la talla que la firma exigió. Lectura literal: tras la
  > corrección no puede faltar nada obligatorio, aunque faltara antes (un
  > embarazo registrado después); la salida es completar la medida en la misma
  > corrección. El adaptador lo pregunta a `encounter_anthropometry_pending`
  > bajo el bloqueo de la atención, después de escribir y antes del COMMIT, y
  > responde «La atención ya tiene el alta: la corrección no puede dejar sin
  > peso/talla obligatorios». **Garantía de la base**:
  > `trg_encounter_vitals_anthropometry_after_discharge`, diferido, con
  > `encounter_has_discharge` y la misma función.
  >
  > **En la pantalla** (revisión del 06-10-2026, M7 y P2-1): el diálogo de
  > firmar la 002 avisa ANTES de firmar qué medida falta
  > (`anthropometryPending`) y no deja firmar, como con el diagnóstico (EN-020);
  > «Corregir la toma» sigue a la vista tras el alta para quien tiene
  > `vitals:write`; y tras la firma el aviso de lo pendiente ya no dice «para
  > firmar la nota».
  >
  > **Enmendado por EN-228 (D-134.3, resuelta el 06-10-2026):** tras el alta
  > corrige la toma quien tiene `record:sign` en la sede de la atención, además
  > de `vitals:write`; «Corregir la toma» tras el alta solo se ofrece a quien
  > la puede corregir. Antes del alta sigue bastando `vitals:write`. La regla
  > de que ninguna corrección deja pendiente el peso o la talla se queda.
- **EN-218** — CUANDO se anule una atención (EN-166), el sistema NO DEBERÁ
  exigir motivo —el que se envíe DEBERÁ guardarse— y DEBERÁ guardar quién la
  anuló y cuándo; DEBERÁ descartar en la misma transacción, con quién y
  cuándo, las recetas y las órdenes que sigan en borrador **de quien anula**, y
  SI queda alguna en borrador de otro prescriptor o firmante, ENTONCES DEBERÁ
  rechazarlo con `ENCOUNTER_HAS_OTHERS_DRAFTS` sin descartar nada; y SI queda algún
  papel emitido —receta, orden con exámenes pendientes, nota firmada,
  certificado sin anular, referencia o interconsulta (D-099, D-103)—,
  ENTONCES DEBERÁ rechazarlo con `ENCOUNTER_HAS_LIVE_ACTS` nombrando cada
  papel con su número, uno por entrada de `errors[]` (`acts.<tipo>.<id>`), sin
  descartar nada. Y CUANDO quien anule o interrumpa (EN-167) no sea el
  profesional de la atención, el sistema DEBERÁ exigir `record:sign` en su
  sede y NO DEBERÁ exigir motivo de sustitución.
  > **D-126.2 y AT-19 a AT-23 del inventario.** Anular pide en la pantalla
  > **una confirmación** que dice la consecuencia («la cita vuelve a la
  > sala; lo escrito queda marcado») con un motivo **opcional** de lista
  > («Paciente equivocado», «Duplicada», «Otro»). Interrumpir pide **una**
  > lista que ya lleva el origen —«El paciente se retiró» (`PATIENT`),
  > «Derivado a urgencias», «El profesional tuvo que salir», «Corte de
  > servicio» (`ESTABLISHMENT`), «Otro» con texto y origen a elegir—; la API
  > sigue recibiendo `reason` y `origin`, obligatorios. Actuar en nombre de
  > otro es una confirmación «Lo hará en nombre de Dr. X»: quién lo hizo ya
  > está en `entered_in_error_by_id` / `discontinued_by_id`, y un motivo que
  > se envíe se sigue guardando en `exit_substitute_reason`. El cierre (EN-147)
  > conserva su motivo.
  >
  > **Los borradores propios se descartan solos** (D-126.1): nunca salieron
  > de la consulta. **Los de otro prescriptor o firmante, no** (revisión del
  > 06-10-2026, M3, que sustituye la lectura anterior —«también, a nombre de
  > quien anula»—): son suyos para emitir o descartar (PR-100, D-123.1), y un
  > clic de un colega no se los quita. Anular se rechaza entonces con
  > `ENCOUNTER_HAS_OTHERS_DRAFTS`, como interrumpir (D-085 §2), sin descartar
  > nada, y la pantalla lo dice: «La atención tiene una receta u orden en
  > borrador de otro profesional. Que la emita o la descarte antes de anular».
  > Lo emitido no se toca: cada papel se anula por su puerta (D-127.4), y la
  > pantalla ofrece la suya junto a cada uno.
  >
  > **Interrumpir con la cita sin llegada registrada**
  > (`APPOINTMENT_ARRIVAL_NOT_RECORDED`, D-099 §2) **sigue rechazándose en la
  > API**: la llegada lleva la calificación de emergencia del art. 10 de la
  > Ley 77 (AG-128), que sólo puede contestar una persona. La pantalla la
  > pregunta en el mismo diálogo y registra la llegada antes de interrumpir,
  > en un solo paso para quien lo hace.
  >
  > **Garantía de la base**: `encounter_entered_in_error_states_who_when`
  > (antes `…_who_why_when`): quién y cuándo, y un motivo, si lo hay, no en
  > blanco. Los descartes los garantizan `prescription_discard_states_who_and_when`
  > y `service_order_discard_states_who_and_when`.

## 23. El resumen de la atención (decisión del autor, 06-10-2026)

_El PDF lo compone `documents` (DOC-111 a DOC-113). Aquí van el código que lo
verifica, que es de la atención, y dónde se ofrece._

- **EN-219** — Toda atención DEBERÁ llevar un **código de verificación**
  aleatorio de 16 caracteres, único, que pone la base al crearla
  (`encounter.verification_code`, como el de la orden), y **NO DEBERÁ**
  cambiar después.

  > **Garantía de la base:** el valor por defecto lo genera PostgreSQL, el
  > `UNIQUE` impide dos iguales y la migración da a cada atención existente el
  > suyo al añadir la columna (un valor por defecto volátil se evalúa fila a
  > fila al reescribir la tabla). La prueba de integración lo comprueba contra
  > la base: dos atenciones, dos códigos distintos con la forma esperada.
  > No es el número de nada: un número consecutivo se adivina.

- **EN-220** — MIENTRAS la nota 002 de una atención esté firmada y la atención
  no esté anulada, la pantalla DEBERÁ ofrecer **«Descargar resumen»** en la
  cabecera de la atención y en su fila de la lista de atenciones de la ficha
  del paciente, sin confirmación, y DEBERÁ descargar el PDF de DOC-111; y
  MIENTRAS no lo esté, **NO DEBERÁ** ofrecerlo.

  > Sin confirmación porque no tiene efecto: no cambia nada y no se archiva.
  > La bitácora la escribe el servidor (DOC-111). En la lista, la acción va
  > fuera del enlace de la fila: un botón dentro de un enlace no se puede
  > pulsar con el teclado ni lo anuncia el lector de pantalla.

- **EN-221** — Al crear una atención, la base DEBERÁ congelar en ella, además
  de años, meses y días sueltos, la **edad entera en días** hasta su fecha
  clínica en `America/Guayaquil` (`age_in_days`) y si la fecha de nacimiento
  era **estimada** (`age_estimated`), con el mismo disparador
  (`encounter_freeze_age`); y **NO DEBERÁ** dejar cambiar ninguna de las dos
  después (D-138.1, resuelta por el autor).
  > La usa la bandera de laboratorio (ORD-127). `age_days` no sirve: es el
  > resto tras años y meses (0–30), lo que imprimen el 010 y la receta. Las
  > atenciones anteriores se rellenaron al migrar con la fecha de nacimiento
  > de la ficha de ese momento —la mejor que hay— y su marca de estimada.
  > **Garantía de la base:** el disparador de inserción y
  > `trg_encounter_age_frozen`; la prueba de integración inserta y luego
  > intenta cambiarlas, con control positivo.

---

## 24. Corregir es editar: alergias, antecedentes y «sin alergias conocidas» (D-126, D-127)

_Inventario de `fix/menos-preguntas`, filas PA-1 a PA-7 (rama
`fix/menos-preguntas-pacientes`). Descartar pide una confirmación y no un
texto; lo mal escrito se edita en su fila, y la historia la guarda el sistema._

- **EN-224** — CUANDO se descarte (refute) una alergia o un antecedente, el
  sistema NO DEBERÁ exigir motivo —el que se envíe, de hasta 2000 caracteres,
  DEBERÁ guardarse— y DEBERÁ guardar quién y cuándo; SI la alergia es de
  criticidad `HIGH` y no llega motivo, ENTONCES DEBERÁ rechazarlo con
  `REFUTATION_REASON_REQUIRED` (422, campo `notes`) sin descartarla; y
  CUANDO se **reactive**
  una alergia o un antecedente descartado, el sistema DEBERÁ devolverlo a
  activo y DEBERÁ conservar la refutación —quién, cuándo y por qué— como
  versión anterior, sin borrar nada; y SI lo que se reactiva no está
  descartado, ENTONCES DEBERÁ rechazarlo con `ALLERGY_NOT_REFUTED` o
  `HISTORY_NOT_REFUTED`.
  > **D-126.2, PA-1, PA-2 y PA-5 del inventario.** La pantalla pide **una**
  > confirmación —«Dejará de contar al recetar» para la alergia— con un
  > motivo **opcional** de lista: «Prueba negativa», «Registrada por error»,
  > «Tolera la sustancia», «Otro» (antecedente: «Registrado por error», «Se
  > descartó», «Otro»). La API recibe el texto en `notes`, opcional; un texto
  > en blanco se guarda como ninguno.
  >
  > **D-140.1 (construido así mientras el autor decide).** La de criticidad
  > alta es la anafilaxia: descartarla sin motivo deja una fila que nadie
  > puede sopesar, el riesgo para el paciente que D-126.4 exceptúa. Vale para
  > toda refutación, no solo desde la receta, y lo decide el adaptador **bajo
  > el candado de la fila**, con la criticidad vigente. El código es el de
  > antes de D-126.2, con la regla estrechada.
  >
  > Reactivar (`POST …/reactivate`) pide `background:write`, como registrar:
  > hace que la alergia vuelva a contar, la dirección segura. Una alergia
  > reactivada deja de servir el «sin alergias conocidas» afirmado mientras
  > estaba descartada (EN-087).
  >
  > **Garantía de la base**: `patient_history_refutation_is_whole` exige
  > instante y autor juntos y un motivo, si lo hay, no en blanco;
  > `patient_allergy_refutation_is_coherent` lo mismo para la alergia (sin
  > motivo ni autor mientras no esté descartada). Refutar y reactivar son
  > UPDATE sellados (`changed_by`, `changed_at`), y `record_version_archive`
  > guarda la fila anterior en la misma sentencia.
- **EN-225** — CUANDO se edite una alergia —sustancia, principio activo del
  CNMB, reacción, criticidad— o un antecedente —descripción, tipo,
  parentesco—, el sistema DEBERÁ cambiarlo en su fila y DEBERÁ guardar la
  versión anterior entera, con quién la sustituyó y cuándo, en la misma
  operación; DEBERÁ exponer esas versiones, de la más reciente a la más
  antigua, a quien puede leer la alergia o el antecedente; la comprobación de
  alergias al recetar (EN-084) DEBERÁ leer la versión vigente; y SI lo que se
  edita está descartado, ENTONCES DEBERÁ rechazarlo con
  `ALLERGY_ALREADY_REFUTED` o `HISTORY_ALREADY_REFUTED` (se reactiva antes).
  > **D-127, PA-3 y PA-4.** Ya no se refuta y se registra otra. `PATCH
/patients/:id/allergies/:allergyId` y `PATCH …/history/:historyId`, con
  > `record:write` como refutar: cambiar la sustancia cambia lo que se
  > comprueba al recetar, que es el mismo juicio clínico que descartar
  > (EN-164). Un campo que la ruta no edita se rechaza (`UNKNOWN_FIELD`). La
  > sustancia es una: un principio activo viaja con su texto, y un texto
  > nuevo sin principio activo es texto libre —el concepto anterior no se
  > queda detrás de un nombre que ya no es el suyo—. Pasar a familiar exige
  > parentesco; pasar a personal lo vacía. Versiones en `GET …/versions`, con
  > `record:read` y en la bitácora; la respuesta lleva `changedAt` (no nulo
  > si hay versiones) y `changedBy` (quién hizo ese último cambio).
  >
  > **Revisión de la rama (06-10-2026): el principio activo se conserva.**
  > Un `substanceConceptId` que no llega en el `PATCH` deja el que había,
  > aunque cambie el texto; sólo un `null` explícito lo vacía. Corregir una
  > errata del nombre no puede apagar en silencio la comprobación al recetar
  > (EN-084); la pantalla pide confirmación antes de cambiar o quitar el
  > concepto. Sustituye a la regla anterior («un texto nuevo sin principio
  > activo es texto libre»).
  >
  > **Garantía de la base**: `trg_patient_allergy_guard` y
  > `trg_patient_history_append_only` admiten un UPDATE que sea **uno** de tres
  > actos —editar lo que dice una fila vigente, refutarla una vez, o
  > reactivarla— y nunca cambiar el paciente ni quién ni cuándo la registró;
  > `DELETE` y `TRUNCATE` siguen rechazados. `record_version_archive` exige
  > sello nuevo (`EDIT_NOT_STAMPED`) y archiva la fila anterior. Dos ediciones
  > a la vez se aplican las dos, una tras otra: el adaptador bloquea la fila.
  > **Lo que la base no garantiza**: que el autor del sello sea quien ejecuta
  > el UPDATE (el mismo hueco de EN-210).
- **EN-226** — CUANDO un clínico afirme «sin alergias conocidas» nombrando
  las alergias activas de la ficha, el sistema DEBERÁ descartarlas con el
  motivo «Descartada al afirmar sin alergias conocidas», registrar la
  afirmación en una sola transacción y devolver las que ese paso descartó
  (`refutedAllergyIds`, sin las que otro ya había descartado, que tampoco
  entran en la bitácora); y SI queda alguna alergia activa sin nombrar,
  ENTONCES DEBERÁ rechazarlo con `CHART_HAS_ALLERGIES` sin descartar ninguna;
  y SI alguna alergia activa es de criticidad `HIGH`, ENTONCES DEBERÁ
  rechazarlo con `ALLERGY_REFUTED_ALONE` sin descartar ninguna; y CUANDO se
  **retire** una
  afirmación «sin alergias conocidas» hecha por error, el sistema DEBERÁ
  dejar de servirla, DEBERÁ guardar quién la retiró y cuándo y la versión
  anterior, y NO DEBERÁ borrarla; y SI la ficha no tiene una afirmación
  vigente, ENTONCES DEBERÁ rechazarlo con `NO_KNOWN_ALLERGIES_NOT_STANDING`.
  > **PA-6 y PA-7.** El freno de EN-087 se queda, en un paso: el diálogo de
  > «Sin alergias conocidas» lista las activas y ofrece «Descartar estas y
  > afirmar» (`POST …/allergies/none-known/refuting-active`, `record:write`
  > porque descarta). Retirar (`POST …/allergies/none-known/retract`,
  > `background:write` como afirmar, 204) devuelve la ficha a «no se
  > preguntó»: la afirmación retirada era la última palabra y una anterior no
  > vuelve detrás de ella.
  >
  > **D-140.3 (construido así mientras el autor decide).** Las de criticidad
  > alta no entran en el descarte en bloque: se descartan una a una, con su
  > motivo (EN-224). El adaptador bloquea las alergias **en orden de id**, así
  > dos pasos simultáneos sobre la misma ficha no se interbloquean: el
  > primero las descarta y el segundo no descarta ninguna. «Deshacer» del
  > aviso reactiva las de `refutedAllergyIds` y retira la afirmación.
  >
  > **Garantía de la base**: `trg_patient_allergy_absence_empty_chart` ve las
  > refutaciones de la misma transacción y decide si quedó alguna activa;
  > `trg_patient_allergy_absence_immutable` admite sólo retirar, una vez, sin
  > tocar quién ni cuándo se afirmó (`patient_allergy_absence_retraction_is_whole`),
  > y rechaza `DELETE` y `TRUNCATE`; `record_version_archive` guarda la versión.

---

## 25. El diagnóstico en su fila, y quién corrige los signos tras el alta (D-134.3)

- **EN-227** — CUANDO quien puede corregir la codificación pulse «Editar»
  sobre un diagnóstico (EN-212), la pantalla DEBERÁ volver editable **esa
  fila en su sitio**, sin abrir una ventana —el buscador CIE-10, la
  condición, la ocurrencia y el principal, cargados con lo registrado—, con
  los mismos rechazos, confirmación y motivo de lista de EN-212, EN-213 y
  EN-214 dichos en la fila; y NO DEBERÁ enseñar textos sobre lo que el
  sistema aún no hace (la marca de notificación obligatoria, EN-049).

  > **Solo interfaz** (`clinica-web`, encargo del autor en
  > `fix/menos-preguntas-pacientes`): como el editor de receta en su
  > pestaña. Registrar uno nuevo sigue en su diálogo. La API no cambia:
  > `PATCH …/diagnoses/:id` (EN-212).

- **EN-228** — MIENTRAS la atención tenga el alta (`DISCHARGED` o
  `COMPLETED`), CUANDO se corrija su toma de signos vitales (EN-217), el
  sistema DEBERÁ exigir `record:sign` en la sede de la atención, además de
  `vitals:write`, y SI quien corrige no lo tiene, ENTONCES DEBERÁ rechazarlo
  con `VITALS_CORRECTION_REQUIRES_SIGNATURE` sin cambiar la toma; y la
  pantalla NO DEBERÁ ofrecer «Corregir la toma» tras el alta a quien no lo
  tiene en esa sede. Antes del alta DEBERÁ bastar `vitals:write`.
  > **D-134.3**, como el bloque K (D-117.13, EN-212): la 002 ya está firmada
  > con esas cifras. Enfermería sigue tomando y corrigiendo los signos hasta
  > el alta.
  >
  > **D-140.4 (07-10-2026): y con registro ACESS vigente**, como el
  > diagnóstico tras el alta (D-117.13). Quien firma historia en la sede y no
  > tiene perfil de profesional recibe `PRACTITIONER_PROFILE_REQUIRED`; con el
  > registro vencido el día clínico de hoy, `PRACTITIONER_NOT_LICENSED`; en
  > los dos casos sin cambiar la toma. La pantalla no lo adelanta: el vencimiento
  > lo sabe el servidor el día que se corrige.
  >
  > El servicio lo decide con la sesión (`record:sign` en la sede de la
  > atención) y lo pasa al adaptador, que vuelve a mirar el alta **bajo el
  > bloqueo de la atención**: un alta que llega entre la lectura y la
  > escritura se rechaza igual. **Lo que no garantiza la base**: quién
  > corrige; la base no conoce los permisos de la sesión.

---

## 26. Una sola nota de consulta por atención (D-139.5)

- **EN-229** — Una atención DEBERÁ tener **una sola cadena de nota 002**: SI
  se pide abrir la 002 de una atención que ya tiene una —en borrador, firmada,
  enmendada o retirada—, ENTONCES el sistema DEBERÁ rechazarlo con
  `CLINICAL_NOTE_ALREADY_OPEN` sin escribir nada. Lo que cambia se enmienda
  (EN-025).
  > **D-139.5, resuelta por el autor.** El resumen imprime sólo la última
  > firmada (DOC-111): una segunda cadena dejaba la primera fuera del papel.
  > La pantalla no abre una segunda —sólo ofrece «Abrir nota» si no hay
  > ninguna en curso, y no ofrece retirar—; lo de aquí cierra la puerta a dos
  > pestañas o dos clics.
  >
  > **Garantía de la base:** `clinical_note_one_002_chain_per_encounter`,
  > índice único parcial sobre `encounter_id` de las versiones 1 de la 002.
  > La migración se probó sobre una copia de la base del autor (0
  > atenciones con dos cadenas). Se prueba contra la base con control
  > positivo (otra atención sí abre la suya; otro formulario no choca).

---

## 27. La consulta que se entiende sin leer (ESTANDAR-UI §9 ter, D-144.3)

- **EN-230** — Las acciones de la atención, la receta, las órdenes, los
  certificados y las colas de resultados DEBERÁN ser los botones de tipo fijo
  del sistema: en una fila, editar con lápiz, descargar o imprimir, y quitar,
  anular o descartar en rojo, sólo con icono, que digan su nombre al pasar el
  ratón o al enfocarlos y lo anuncien al lector de pantalla, nombrando de qué
  registro son; y cada pantalla, tarjeta o fila DEBERÁ tener a lo sumo una
  acción principal.
  > Lo mismo que BI-207 en caja. «Hay muchos botones: editar, agregar,
  > descargar… me confundo» (autor).
- **EN-231** — Esas pantallas NO DEBERÁN mostrar avisos de sólo información.
  Lo que pide algo al usuario DEBERÁ decirse como estado en la fila o junto
  al botón al que afecta —un botón deshabilitado dice por qué, pegado a él—;
  y los avisos de riesgo para el paciente —la alergia al medicamento, el
  valor crítico— DEBERÁN quedarse.
  > D-144.3: los ámbar que piden algo pasan a estado donde quepan. Un ámbar
  > que no tiene un botón ni una fila donde vivir se queda como ámbar; la
  > rama lo dice en su plan.
- **EN-232** — Las listas de la atención —diagnósticos, recetas, órdenes y
  sus exámenes, certificados, informes y las versiones anteriores de un
  registro— NO DEBERÁN mostrar por defecto lo quitado, anulado, descartado,
  retirado o sustituido; DEBERÁN decir cuántos hay en una línea discreta que
  los despliega con su estado («2 anuladas · Ver»), y SI todo lo de la lista
  está oculto, ENTONCES DEBERÁN decir que no hay nada vigente en vez de una
  lista vacía.
  > Como BI-206. Lo anulado no se borra —la historia lo conserva y está a un
  > clic—, pero no compite con lo vigente.
  > **Excepción mientras decide D-145:** el valor anterior de un resultado
  > corregido sigue a la vista en su tarjeta, porque quien actuó sobre él
  > tiene que verlo sin buscarlo (ORD, informe sustituido).

---

## 28. La CIE-10 oficial de la OMS (REQ-026)

- **EN-233** — CUANDO se importe la lista tabular de la CIE-10 de la OMS en
  español (edición del DEIS, la que usa el RDACAA), el sistema DEBERÁ
  guardarla como **edición nueva** de `CIE10`: cada código con su punto
  (`J02.9`; los de tres caracteres sin subdivisión, con la `X` de la lista,
  `I10.X`), colgado de su capítulo —los 22 de la OMS, raíces del árbol— y con
  la hoja de la que sale en `attributes.use` (`PRINCIPAL`, `ASTERISK`,
  `EXTERNAL_CAUSE`); y SI el sistema ya tenía conceptos vigentes, ENTONCES
  DEBERÁ **retirarlos** desde el día de corte, sin borrar ninguno. El día de
  corte es el siguiente al de la importación en `America/Guayaquil`, salvo
  que se indique otro (`CIE10_EFFECTIVE_FROM`, AAAA-MM-DD: con una edición
  vigente no se admite uno anterior a mañana); sin edición previa, la edición
  rige desde el 1 de enero de 2019, antes que cualquier atención.

  > La lista trae **sólo códigos de cuatro caracteres** —los que el RDACAA
  > acepta— y ni grupos ni categorías de tres, así que todo lo que cuelga de
  > un capítulo es elegible. Un diagnóstico apunta por id a la versión del
  > concepto vigente en la fecha de su atención (EN-040), y ése no cambia:
  > una atención abierta antes del corte sigue codificando con la edición
  > anterior, y `trg_diagnosis_concept_in_force` sigue admitiéndolo. El corte
  > es mañana y no hoy por eso mismo: una atención de esta mañana con
  > diagnósticos de la edición anterior no puede quedar con conceptos que ya
  > no rigen el día de su atención.
  >
  > La CIE-10-ES de España **no** se usa: es una adaptación con códigos que la
  > OMS no tiene.

- **EN-234** — ANTES de importar una edición de `CIE10`, el importador DEBERÁ
  listar cada código ya registrado en un diagnóstico o en una retirada que la
  edición nueva no trae, con la **equivalencia propuesta** (el código de la
  lista que empieza igual: `A00` → `A00.0`, `A00.1`, `A00.9`), y NO DEBERÁ
  borrar, reescribir ni volver a apuntar ningún diagnóstico.
  > Es información para quien carga el catálogo, no una corrección: lo
  > registrado se queda con el código y el texto que se congelaron (EN-041).

## 29. Lo que no puede ser el diagnóstico principal (D-147.3)

- **EN-235** — SI un diagnóstico fuera a quedar como **principal** (rango 1)
  —al registrarlo, al cambiar su código o al marcarlo principal— con un
  código que la CIE-10 de la OMS trae como **asterisco** o de **causa
  externa** (`attributes.use` `ASTERISK` o `EXTERNAL_CAUSE`, que es V01–Y98),
  ENTONCES el sistema DEBERÁ rechazarlo con `DIAGNOSIS_PRINCIPAL_USE_INVALID`
  y el mensaje «Registre primero la enfermedad o la lesión», sin cambiar
  nada; y la pantalla, al elegir uno de esos códigos, NO DEBERÁ ofrecerlo
  como principal y DEBERÁ decir por qué. Como diagnóstico secundario se
  registra igual, y deshacer el quitar de uno lo devuelve detrás del
  principal.

  > **D-147.3**, resuelta por el autor el 07-10-2026. La regla de la OMS es
  > que el asterisco acompaña a su daga y nunca es el principal —la propia
  > lista del DEIS dice _«permitidos solo para diagnóstico complementario o
  > adicional»_—, y que la causa externa describe la circunstancia, no la
  > morbilidad: el RDACAA contaría la consulta en la causa equivocada.
  >
  > **Garantía de la base:** `trg_encounter_diagnosis_principal_use`, al
  > insertar y al cambiar `rank` o `concept_id`, levanta con el nombre
  > `encounter_diagnosis_principal_use`, que el mapeo de constraints traduce
  > a la frase: una sola fuente para la API, un import y un `psql`.
  >
  > **Lo que no se juzga:** un concepto sin `use` —la edición de desarrollo
  > anterior a la de la OMS— no se rechaza, porque el asterisco no se deduce
  > del código; y las filas que ya eran principal antes de la regla siguen
  > como están mientras no se toque su rango ni su código.

- **EN-236** — CUANDO se firme la nota **002** que da el alta, el sistema
  DEBERÁ exigir que la atención tenga un **diagnóstico principal** (rango 1)
  cuyo código no sea asterisco ni causa externa según el catálogo **en el
  momento de firmar** (EN-235), y SI no lo tiene, ENTONCES DEBERÁ rechazar la firma con
  `NOTE_CONTENT_INCOMPLETE` nombrando `principalDiagnosis` y el mensaje
  «Registre la enfermedad o la lesión como diagnóstico principal antes de
  firmar», sin firmar. Una atención sin ningún diagnóstico sigue nombrando
  `diagnoses` (EN-020).
  > Con EN-235, lo natural en una lesión es registrar primero la causa
  > externa, que queda de rango 2, y la atención podía firmarse sin
  > principal: el RDACAA no sabría en qué causa contar la consulta.
  >
  > **Garantía de la base:** `trg_clinical_note_sign_needs_diagnosis`,
  > diferido, levanta además `clinical_note_sign_needs_principal_diagnosis`
  > cuando la firma deja el alta sin ninguna fila de rango 1 cuyo concepto
  > cumpla `COALESCE(attributes->>'use','') NOT IN ('ASTERISK','EXTERNAL_CAUSE')`:
  > un principal anterior a EN-235, o reclasificado por una reimportación del
  > catálogo, no da el alta (revisión clínica, I1). Un concepto sin `use` no se
  > juzga, como en EN-235. Como EN-020,
  > sólo con el alta: firmar los borradores de una interrupción (EN-167) no lo
  > exige.

## 30. Corregir y quitar un procedimiento, como un diagnóstico (pedido del autor, 08-10-2026, D-194)

_El autor, 08-10-2026: «por qué no me permite editar ni quitar los
procedimientos». Hasta aquí `encounter_procedure` sólo se registraba (EN-050):
un procedimiento mal elegido o con la cantidad equivocada se quedaba en la
atención —y en lo que caja propone cobrar— para siempre. Mismo patrón que el
diagnóstico (EN-180, EN-212, EN-213): se edita en su fila con la versión
anterior guardada, y se quita archivándolo, nunca borrándolo._

- **EN-244** — MIENTRAS la atención admita contenido clínico nuevo (`OPEN` u
  `ON_HOLD`) o tenga el alta (EN-247), CUANDO el médico corrija un
  procedimiento, el sistema DEBERÁ
  cambiar en la misma fila lo que se envía —el **concepto del tarifario** (y
  con él el código y la descripción copiados, EN-050), la **cantidad** y la
  **nota**— y DEBERÁ guardar la versión anterior entera en `record_version`,
  con quién la sustituyó y cuándo; y DEBERÁ exponer esas versiones, de la más
  reciente a la más antigua, a quien puede leer los procedimientos de la
  atención. Además:
  - SI la atención está interrumpida o anulada, ENTONCES DEBERÁ rechazarlo
    con `ENCOUNTER_ALREADY_CLOSED`; tras el alta valen las negativas de
    EN-247 (D-194.1);
  - SI el concepto nuevo no es del tarifario, ENTONCES DEBERÁ rechazarlo con
    `CONCEPT_WRONG_CATALOGUE`, como al registrarlo;
  - SI el procedimiento no es de esa atención, ENTONCES DEBERÁ rechazarlo con
    `PROCEDURE_NOT_FOUND`.
  > **Garantía de la base:** `trg_encounter_procedure_record_version`
  > (`record_version_archive('edited_by_id', 'edited_at', 'id')`) archiva la
  > fila anterior en la misma sentencia y rechaza la edición sin sello. El
  > instante del sello es el reloj de la aplicación, no `now()`. Lo que la
  > base **no** garantiza: que la atención esté viva (lo dice el servicio bajo
  > el bloqueo de la atención, como al registrar) ni que el código copiado sea
  > el del concepto — sigue sin haber `trg_procedure_snapshot` (EN-050).
  >
  > **Nada se corrige sin cambiar algo:** una edición que no cambia nada no
  > deja versión.
- **EN-245** — MIENTRAS la atención admita contenido clínico nuevo o tenga el
  alta (EN-247), CUANDO el médico quite un procedimiento con un **motivo**, el
  sistema DEBERÁ
  **archivarlo** en `encounter_procedure_retraction` —la fila entera, con quién
  lo quitó, cuándo y por qué— y retirarlo de la atención, de modo que **deje
  de contar** en todo lo que lee los procedimientos: la lista, el acto clínico
  de la atención (`clinicalActExists`) y lo que caja propone cobrar (BI-151).
  SI falta el motivo, ENTONCES DEBERÁ rechazarlo con
  `PROCEDURE_RETRACTION_REASON_REQUIRED`; y la atención DEBERÁ servir los
  quitados aparte, con quién, cuándo y por qué.
  > **Siempre con rastro, nunca un borrado**, por la razón de EN-180: archivar
  > y retirar, y no una columna «anulado» que cada lector tuviera que filtrar.
  > El motivo se elige en la pantalla de una lista —«Registrado por error»,
  > «No se realizó», «Otro»— con el primero propuesto (D-194.2): un
  > procedimiento sostiene un cargo, y caja ve por qué desapareció su línea.
  >
  > **Garantía de la base:** `trg_encounter_procedure_delete_archived` rechaza
  > el `DELETE` de un procedimiento que no esté ya en el archivo;
  > `trg_encounter_procedure_retraction_admits` exige que el archivo sea la
  > fila viva tal cual (`encounter_procedure_retraction_matches`) y que nazca
  > sin recuperar; `encounter_procedure_retraction_reason_not_blank`; y el
  > archivo no admite `DELETE` ni `TRUNCATE`, ni la tabla viva `TRUNCATE`.
- **EN-246** — MIENTRAS la atención admita contenido clínico nuevo, CUANDO el
  médico pida **restaurar** un procedimiento quitado, el sistema DEBERÁ
  devolverlo tal como era —concepto, código, cantidad, instante en que se
  hizo, nota— como fila nueva, y DEBERÁ dejar el archivo marcado, una sola
  vez, con quién lo restauró, cuándo y como qué fila, y fuera de la lista de
  quitados. SI ya se restauró, ENTONCES DEBERÁ rechazarlo con
  `PROCEDURE_NOT_RESTORABLE`.
  > **Fila nueva, no la misma** (EN-213): el identificador del archivo es el
  > de la fila quitada, y un segundo «quitar» del restaurado lo necesitaría.
  > Restaurar es registrar (EN-009): por eso sólo en la atención viva.
  >
  > **Garantía de la base:** `encounter_procedure_retraction_guard` admite
  > como única escritura del archivo marcarlo restaurado una vez, hacia un
  > procedimiento vivo de la misma atención y el mismo concepto
  > (`encounter_procedure_retraction_restored_as_itself`).
- **EN-247** — MIENTRAS la atención tenga el alta (`DISCHARGED` o
  `COMPLETED`), el médico DEBERÁ poder **registrar** un procedimiento nuevo
  (EN-050, EN-152), **corregirlo** (EN-244) y **quitarlo** (EN-245), con las
  mismas reglas que antes del alta y además:
  - SI quien lo hace no tiene `record:sign` en la sede de la atención,
    ENTONCES DEBERÁ rechazarlo con `PROCEDURE_CORRECTION_REQUIRES_SIGNATURE`;
    SI no tiene ficha profesional, con `PRACTITIONER_PROFILE_REQUIRED`; y SI
    su registro ACESS no está vigente, con `PRACTITIONER_NOT_LICENSED`
    (D-117.13);
  - SI la atención ya se reportó al RDACAA (`reported_at`, EN-111), ENTONCES
    DEBERÁ rechazarlo con `ENCOUNTER_ALREADY_REPORTED` (D-117.16);
  - al **registrar**, la petición DEBERÁ decir **a qué hora se hizo**
    (`performedAt`) —tras el alta «ahora» no es la hora del acto—: SI falta,
    ENTONCES DEBERÁ rechazarlo con `PROCEDURE_PERFORMED_AT_REQUIRED`; y SI no
    cae entre el inicio y el fin de la atención, con
    `PROCEDURE_PERFORMED_OUTSIDE_ENCOUNTER` (D-201). La firma del 024, sin
    decirse, es esa misma hora (EN-152), y la fecha de servicio del cargo
    también (BI-197);
  - **restaurar** un quitado (EN-246) sigue siendo sólo de la atención abierta
    o suspendida, como «Deshacer» un diagnóstico (EN-213): tras el alta se
    registra de nuevo; y la **negativa** (EN-153) y la **revocación** del 024
    (EN-154) también, porque se registran cuando el paciente las expresa
    (D-199.3).

  Y la pantalla, a quien escribe en la historia:
  - MIENTRAS la atención admita contenido nuevo, cada fila DEBERÁ ofrecer
    «Editar» (en la fila, EN-227) y «Quitar» (con el motivo, en una
    confirmación), y cada quitado «Restaurar»;
  - MIENTRAS tenga el alta, DEBERÁ ofrecer «Registrar procedimiento»,
    «Editar» y «Quitar» sólo a quien tiene `record:sign` en la sede, con
    **una confirmación** que dice que la atención ya tiene el alta (D-126.2):
    el guardar de la fila confirma, y la confirmación de quitar lo dice;
  - MIENTRAS esté interrumpida o anulada —o tenga el alta y quien mira no
    firme en la sede—, NO DEBERÁ ofrecer ninguna de esas acciones y DEBERÁ
    decirlo en una línea bajo la lista;
  - al **registrar** tras el alta, el campo de la hora DEBERÁ venir con la
    **hora del alta** y decir, en el propio campo, que es una propuesta
    —«Propuesta: la hora del alta; cámbiela si sabe la hora»— (D-201);
  - y DONDE se lea un procedimiento registrado **después del alta**
    (`recorded_at` posterior al fin de la atención), el sistema DEBERÁ decir
    **«Registrado el <fecha> por <autor>, tras el alta»**, con quién lo
    registró (`recorded_by_id`) y el día de `recorded_at` en
    America/Guayaquil; sin autor guardado —lo registrado antes de
    `20261011110000`— sólo la fecha (D-201).

  > **D-194.1, aceptada por el autor el 09-10-2026** con la investigación
  > (HL7 FHIR R4, `EventStatus`: `entered-in-error` y `not-done` valen
  > también tras el cierre). Es la regla de los diagnósticos (EN-212, EN-215,
  > D-117.13) porque el RDACAA lee las columnas 95 a 100 de estas filas y no
  > de la nota, y porque caja propone el cargo **después** del alta (D-162):
  > es entonces cuando el médico ve en la cuenta que puso dos exodoncias y fue
  > una. Hasta el 09-10-2026 los procedimientos no se corregían tras el alta.
  >
  > **El servicio decide y el adaptador vuelve a preguntar bajo el bloqueo de
  > la atención** (EN-212, M6): un alta que llega entre las dos lecturas se
  > rechaza allí con la misma frase.
  >
  > **La hora, revisión clínica de la rama (G1):** registrado el 12-10 el
  > procedimiento de una atención del 09-10, «ahora» ponía en la historia, en
  > la firma del 024 y en el precio del cargo un día que no fue. La pantalla
  > propone la hora del alta, editable (D-201).
  >
  > **D-201, aceptada por el autor el 10-10-2026** con la investigación: la
  > hora por defecto equivocada es el error más frecuente de los valores por
  > defecto de la HCE (Pennsylvania Patient Safety Authority, 2013), así que el
  > campo dice que es una propuesta; y la anotación tardía se identifica con
  > su fecha y su autor (CMS, PIM cap. 3, §3.3.2.5). El autor sale de
  > `encounter_procedure.recorded_by_id` (`20261011110000`), quien lo tecleó,
  > con `recorded_at`: un registro tardío al que nadie responde no sirve. Toda
  > fila nueva los lleva (`encounter_procedure_recorded`), no cambian después
  > (`encounter_procedure_keeps_its_recorder`) y el archivo de lo quitado los
  > guarda tal cual; lo restaurado es de quien lo restaura (EN-246, sólo con
  > la atención viva). «Tras el alta» es `recorded_at` posterior a `ended_at`,
  > el instante de la firma que dio el alta, leído bajo el bloqueo. Hoy
  > sólo la lista de procedimientos de la atención los lee; el resumen PDF
  > (DOC-111) no lista procedimientos, y el día que los liste llevará la misma
  > línea. **Por confirmar fuera:** un clínico, la hora de la firma del 024
  > registrado tras el alta.
  >
  > **Garantía de la base:** `trg_encounter_procedure_admits_unreported`
  > (`encounter_procedure_reported`) rechaza registrar, corregir o archivar un
  > procedimiento de una atención reportada, también desde `psql`; y
  > `encounter_procedure_performed_within_encounter`, al registrar en una
  > atención que ya terminó, que la hora caiga dentro de ella. Lo que la
  > base **no** garantiza: `record:sign` y la licencia (no conoce la sesión),
  > ni el estado (lo rechaza el servicio, como al registrar).

- **EN-248** — CUANDO se registre, se corrija, se quite o se restaure un
  procedimiento, el sistema DEBERÁ avisar a `billing`, después de su propia
  transacción, para que el cargo que nació de él siga a la atención (BI-240 a
  BI-243), y el aviso NO DEBERÁ fallar nunca hacia la atención.
  > **Registrar avisa desde el 09-10-2026 (D-194.1):** tras el alta caja ya
  > puede tener la cuenta abierta, y el procedimiento registrado entonces
  > tiene que llegar a ella sin otro «Pasar a caja» (BI-242).
  > `encounter` no importa `billing`: avisa por el puerto
  > `PROCEDURE_CHARGE_SYNC` de `shared/billing`, como la consulta
  > (`CONSULTATION_REPRICER`, BI-203). Lo clínico ya está guardado; lo que
  > caja no pueda seguir solo lo ve en la cuenta.

---

## 31. Las pestañas de la consulta dicen lo que falta (D-205 §1)

- **EN-263** — MIENTRAS la nota de la atención no esté firmada, la marca de
  cada pestaña DEBERÁ decir lo que esa pestaña tiene pendiente para la firma
  o lo que tras el alta ya no se registra: «Signos», la antropometría
  obligatoria que falta («Falta talla»), haya toma o no; «Nota», los apartados
  vacíos y, a quien tiene la segunda llave, el tamizaje sin responder;
  «Diagnósticos», la falta de diagnóstico o de principal y el índice dental que
  aplica sin registrar; y NO DEBERÁ marcar como completa una pestaña con algo
  de eso pendiente.
  > Hoy «Signos» decía «Tomados» con la talla de un menor de cinco años por
  > tomar, y «Diagnósticos» «1 registrado» sin principal: las dos bloquean la
  > firma (EN-217, EN-236). El índice dental no bloquea (EN-052), pero se dice
  > en su marca porque después del alta ya no se registra. Una sección que
  > pide atención vuelve a la barra aunque el médico la ocultara (D-A-017).
- **EN-264** — La barra de pestañas DEBERÁ agrupar las secciones, en este
  orden y con un separador entre grupos, en **Contexto** (historia, signos) ·
  **Acto** (nota, diagnósticos) · **Órdenes y papeles** (receta, exámenes,
  certificado, referencia) · **Reporte** (programas, ficha); y el orden que
  el médico elija en «Ajustar las pestañas» DEBERÁ aplicarse dentro de su
  grupo.
  > El nombre del grupo va en el nombre accesible de cada pestaña y en los
  > ajustes; en la barra, sólo el separador. «Programas» pasa a Reporte: sus bloques
  > son del RDACAA, como la ficha (`STATISTICAL`).
- **EN-265** — SI a la atención no le aplica ningún bloque de programa
  condicional —obstétrico, SIVAN o lactancia, suplementos— y no tiene nada
  registrado en sus bloques no restringidos, ENTONCES la barra NO DEBERÁ mostrar
  «Programas»; y DEBERÁ poder abrirse desde «Ajustar las pestañas» para esa
  atención, para registrar una vacuna o, con la segunda llave, la prueba de
  VIH.
  > Las vacunas y la prueba de VIH no dependen de la edad ni del embarazo, así
  > que «nada aplica» se lee sobre los bloques condicionales. **La prueba de
  > VIH no cuenta, ni registrada:** viaja aparte con la segunda llave
  > (EN-095), y una pestaña que apareciera por ella se lo diría a quien no la
  > tiene. Si las vacunas deben tener entrada propia en la barra lo decide el
  > autor (D-210).
- **EN-266** — MIENTRAS la atención esté viva y sin alta, su nota sin firmar y la sesión
  tenga `record:sign` en la sede de la atención, SI algo impide firmar,
  ENTONCES la cabecera fija DEBERÁ decir cuántas cosas faltan («Falta 1 para
  firmar», «Faltan 3 para firmar»), y CUANDO se pulse DEBERÁ llevar a la
  pestaña de lo que falta —si es más de una cosa, ofreciendo cada una con su
  pestaña—; sin nada que impida firmar NO DEBERÁ mostrarse.
  > Lo que impide firmar es lo mismo que la barra de cierre y el diálogo
  > (EN-020, EN-217, EN-236, EN-240): una sola lista, `signChecklist`.
- **EN-267** — CUANDO se pulse `Alt` (`Opción` en macOS) con un número del 1
  al 9, el sistema DEBERÁ abrir la pestaña que ocupa esa posición en la barra;
  y NO DEBERÁ interceptar la combinación con `Ctrl`, `Cmd` o `AltGr`, ni en
  macOS mientras el foco esté en un campo de texto.
  > En el teclado español de macOS `Opción+1`, `+2` y `+3` escriben `|`, `@` y
  > `#`, y en Windows `AltGr` llega como `Ctrl+Alt`: interceptarlos dejaría de
  > escribir un correo en la nota. Chrome y Firefox en Windows y macOS cambian
  > de pestaña con `Ctrl`/`Cmd+número`, no con `Alt`. Cada pestaña anuncia su
  > atajo (`aria-keyshortcuts`).
- **EN-268** — El diálogo de firma DEBERÁ decir lo que falta en **un solo
  aviso**, como lista, en la que lo que no impide firmar —el índice dental—
  vaya señalado como tal; y sin nada pendiente NO DEBERÁ mostrar ningún aviso.
  > Antes eran hasta seis avisos apilados. La lista es la de EN-266, más el
  > principal que el servidor acaba de rechazar. La referencia que exige
  > «Referido» (EN-105) no entra: se dice pegada a esa opción, sólo al
  > elegirla (EN-231).

## 32. La evolución de los signos, en gráficas (D-205 §6)

- **EN-269** — CUANDO se pida `GET /patients/:id/vitals` con `record:read`, el
  sistema DEBERÁ devolver las tomas de signos de las atenciones de la ficha **y
  de las fichas que absorbió** (alcance de ficha, PA-055), dentro del alcance
  por sede de quien llama, cada una con **todas** las cifras de la toma —peso,
  talla y su posición, perímetros cefálico y abdominal, IMC, TA sistólica y
  diastólica, frecuencias cardiaca y respiratoria, temperatura, saturación,
  hemoglobina medida y corregida—, su `measuredAt`, la atención y su sede, y la
  **edad congelada** de la atención (EN-221); de la más reciente a la más
  antigua, **acotadas a 100**, con el total que hay; y una fila sin ninguna
  cifra —sólo el motivo de consulta— NO DEBERÁ servirse ni contarse.
  > Acotada y no paginada, como el resumen (EN-159) y por lo mismo: un límite
  > que pide el cliente es una extracción en bloque con una sola fila de
  > bitácora. Cien tomas son veinticinco años de un crónico visto cada
  > trimestre; el total dice si hay más. Sin el motivo de consulta (EN-163):
  > es texto del paciente, no una cifra que se dibuje.
- **EN-270** — Las tomas de una atención **anulada** (`ENTERED_IN_ERROR`) NO
  DEBERÁN servirse ni contarse.
  > Se anula la atención abierta al paciente equivocado (D-077): su peso es de
  > otra persona, y en una gráfica sería un salto de doce kilos que nadie tuvo.
- **EN-271** — CUANDO se lean las tomas, el sistema DEBERÁ dejar **una**
  entrada de bitácora sobre la ficha (`patient_vitals_history`), y no una por
  toma; SI la ficha no existe o la absorbió una fusión, ENTONCES DEBERÁ
  responder `PATIENT_CHART_NOT_OPEN` sin servir nada ni dejar bitácora.
  > Como los antecedentes (EN-085): se lee la vigente, y una fila por
  > identificador adivinado llenaría el rastro de ruido (PA-024).
- **EN-272** — Cada sede DEBERÁ tener una **línea de referencia de la TA**
  —sistólica y diastólica— que se cambia en sus parámetros con
  `settings:manage`, sin desplegar; NO DEBERÁ admitir una sistólica fuera de
  100–200 mmHg, una diastólica fuera de 60–120 ni una diastólica igual o mayor
  que la sistólica (`PARAM_OUT_OF_RANGE`, nombrando el campo); y la respuesta de
  EN-269 DEBERÁ llevar la línea de **una** sede activa de su alcance —la de
  sistólica más baja, con su diastólica—.
  > **El valor no lo decide este sistema** (D-207 §1, por confirmar con un
  > clínico): nace en 140/90, la etapa 2 del ACC/AHA 2017 (la recomendación de
  > D-207 §1), precisamente porque se cambia sin desplegar. La más baja de
  > las sedes, porque una gráfica tiene una sola línea y la más estricta señala
  > de más y no de menos; en una clínica de una sede es la suya. El par, de
  > una sola sede: el mínimo de cada columna por separado dibujaría uno que
  > nadie configuró (130/90 y 140/80 darían 130/80). Una sede cerrada no
  > cuenta. Quién fija la línea —hoy `settings:manage`, un rol sin acceso
  > clínico— es D-214 §3.
- **EN-273** — MIENTRAS la sesión tenga `record:read`, la ficha del paciente
  DEBERÁ tener la pestaña «Evolución», con una gráfica por cada cifra elegida
  (EN-277) que la dibuje en el tiempo con línea y puntos, sin relleno debajo,
  y con la fecha de la última toma siempre en el eje:
  el peso, la TA (sistólica y diastólica, con la línea de EN-272
  **discontinua** sólo si todas sus tomas son de los 18 años o más), el IMC,
  la talla acostado y la de pie en curvas distintas, la hemoglobina
  **corregida** —con la medida de esa toma en su tooltip— y las demás cifras
  que tengan al menos una toma; CUANDO se pase o se toque un punto, su tooltip
  DEBERÁ decir la cifra, la fecha y la edad de ese día; los mismos valores
  DEBERÁN llegar a un lector de pantalla como tabla, sin pintarse al lado; sin
  ninguna toma DEBERÁ decirlo en un estado vacío, y con más de las que llegan,
  cuántas se muestran de cuántas.
  > **D-226 §3 quita la tabla lateral** «Fecha · Edad · Valor»: el valor y la
  > fecha salen en el tooltip. Los números no se pierden para quien no ve la
  > curva: la tabla sigue en el árbol accesible (`sr-only`). La línea guardada
  > es un umbral de adultos (D-207 §1); en un niño la hipertensión va por
  > percentil (AAP 2017), y 118/78 bajo una línea de 140/90 se leería
  > «normal» (D-214 §1). Talla acostado y de pie, aparte, por EN-064.
  > **Sin relleno bajo la línea** (recorrido de la principal): en un signo
  > vital sugiere una cantidad acumulada. La «banda de referencia como área
  > suave» de D-226 §3 se pinta sólo donde el sistema tenga un rango de
  > referencia del signo, y hoy no tiene ninguno: los `min`/`max` de captura
  > (EN-062) cazan errores de tecleo, no son rangos normales. Queda la línea
  > de la TA.
  > **Hemoglobina, una sola gráfica (D-214 §2, D-226 §3):** la corregida, que
  > es a la que se aplica el umbral de anemia, con la medida en el tooltip. La
  > base admite medida sin corregida y no al revés
  > (`encounter_vitals_corrected_needs_hemoglobin`): esas tomas no se mezclan
  > en la curva de la corregida —la medida en Quito diría «normal» a un niño
  > anémico— y van en una gráfica aparte, «Hemoglobina sin corregir», sólo si
  > existen. **Confirmar con:** clínico.
- **EN-274** — CUANDO la consulta tenga al menos **dos** tomas de peso o de TA
  entre las anteriores del resumen (EN-159) —nunca de una atención anulada
  (EN-270)— y la de la atención, la cabecera
  fija DEBERÁ dibujar su tendencia en pequeño, con las cifras por escrito para
  quien no ve la línea, sin crecer en alto; en el teléfono (menos de 640 px)
  NO DEBERÁ dibujarla, y con menos de dos tomas NO DEBERÁ dibujar nada.
  > Una tendencia de un punto no es una tendencia. Sin backend nuevo: son las
  > cinco tomas que el resumen ya trae. En el teléfono la línea de datos de la
  > cabecera fija ya se parte en dos y la tendencia sumaba una tercera; allí
  > las tomas siguen en «Historia» y en la ficha.

## 33. La evolución que se elige, también en la consulta, y las pestañas en el teléfono (D-226 §3–§6, D-214 §2, §5 y §6)

- **EN-275** — CUANDO se sirvan las tomas (EN-269), cada una DEBERÁ decir si
  su atención es de una ficha que la pedida **absorbió** (`fromMergedChart`).
  > D-214 §6: la edad de esa toma se congeló con la fecha de nacimiento del
  > duplicado, que pudo estar mal. Lo que cambia es cómo se lee el punto, no
  > si se dibuja: sigue siendo el peso de la misma persona (PA-055).
- **EN-276** — La respuesta de EN-269 DEBERÁ decir si existen tomas válidas
  —con alguna cifra, de una atención no anulada, de la ficha o de las que
  absorbió— en sedes **fuera del alcance** de quien llama
  (`hasTakingsOutsideScope`), sin servirlas ni contarlas; con alcance de todas
  las sedes DEBERÁ ser `false`.
  > D-214 §5 (D-223): la curva une los puntos de las sedes de quien mira sin
  > decir que faltan otros, y un hueco de un año se leería como un año sin
  > medir. Revelar que **existen**, sin cuántas ni dónde, lo aceptó el autor;
  > la cifra seguiría siendo EN-121. El predicado es el de EN-269 y EN-270
  > sin el filtro de sede: una fila sólo con el motivo de consulta o de una
  > atención anulada no es una toma que falte.
- **EN-277** — Encima de las gráficas de evolución DEBERÁ haber un selector de
  **medidas** —sólo las que el paciente tiene; por defecto peso, IMC y
  tensión de entre ellas, y si no tiene ninguna de las tres, la primera que
  tenga— y uno de **periodo** —3 meses · 6 meses · 1 año · Todo, contado
  hacia atrás desde hoy; por defecto Todo—; lo elegido DEBERÁ recordarse por
  usuario en ese navegador, en la ficha y en la consulta por igual, y SI lo
  guardado no se puede leer, ENTONCES DEBERÁ usarse lo de por defecto; una
  medida elegida sin tomas en el periodo DEBERÁ decirlo en su tarjeta.
  > D-226 §4. Que siga al usuario entre equipos sería una preferencia en el
  > servidor: no se construye sin que el autor lo pida. Una medida guardada
  > que este paciente no tiene no se ofrece ni se pierde: sigue elegida para
  > el siguiente. **Las dos hemoglobinas se eligen juntas** (revisión
  > clínica): una toma de marzo sólo medida y una de enero corregida son la
  > misma cifra, y elegir sólo la corregida enseñaría la de enero como
  > «Última».
- **EN-278** — Un punto de una toma de ficha unificada (EN-275) DEBERÁ pintarse
  distinto de los demás y su tooltip DEBERÁ decir «De una ficha unificada»; y
  CUANDO la respuesta diga que hay tomas fuera del alcance (EN-276), bajo las
  gráficas DEBERÁ leerse «Hay tomas en otras sedes que usted no atiende», sin
  cifras.
  > D-214 §6 y §5. Sin la tabla (D-226 §3), la marca va en el punto y en su
  > tooltip, y en la tabla del lector de pantalla. Con alguna toma de tensión
  > de ficha unificada **no se dibuja la línea de adultos** (EN-272): su edad
  > pudo congelarse con la fecha de nacimiento equivocada del duplicado. Sin
  > tomas en sus sedes y con tomas en otras, el estado vacío no dice «no hay
  > signos» sino «No hay signos tomados en sus sedes», con la línea debajo.
  > **Confirmar con:** clínico (§5).
- **EN-279** — MIENTRAS la sesión tenga `record:read`, la atención DEBERÁ tener
  la pestaña «Evolución» en el grupo **Contexto**, tras Historia y Signos, con
  su `?seccion=evolucion`, su atajo `Alt+número` por posición (EN-267) y el
  mismo componente de gráficas que la ficha; y DEBERÁ pedir las tomas
  (EN-269) **sólo al abrirse**, nunca al entrar en la atención.
  > D-226 §5. Cada lectura deja una fila de bitácora (EN-271), y entrar en la
  > consulta no es mirar la evolución: aunque el médico la ponga primera,
  > sin `?seccion=` la consulta no se abre por ella. Su marca nunca pide atención: es una
  > superficie de lectura, como Historia.
- **EN-280** — MIENTRAS la pantalla mida menos de 640 px, las secciones de la
  atención DEBERÁN elegirse con un selector «Sección» agrupado en Contexto ·
  Acto · Órdenes y papeles · Reporte, con la marca de estado de cada una, y
  NO DEBERÁN pintarse como pestañas en varias filas ni en una barra que haya
  que desplazar.
  > D-226 §6. Sustituye la barra desplazable del pie (30-09-2026): con once
  > secciones, lo que quedaba fuera sólo se anunciaba con una flecha. En el
  > selector se ven todas a la vez con su estado, y la que pide atención lo
  > dice con palabra.

## 34. La nota que dos pestañas no pisan (A1, REQ-175)

- **EN-281** — CUANDO se edite el borrador de una nota (EN-023), la petición
  DEBERÁ traer en `If-Match` la revisión de la nota que leyó quien escribe
  (`"<revision>"`). SI la revisión es otra, el sistema DEBERÁ rechazarla con
  `RECORD_CHANGED` (412) sin escribir nada; SI falta o no es una revisión, con
  `REVISION_REQUIRED` (428). La nota que se devuelve DEBERÁ traer su
  `revision`, y toda nota servida también.
  > RFC 9110 §13.1.1 y RFC 6585 §3. El autor eligió 412 y 428 en lugar de 409
  > (11-10-2026). La comparación va en el mismo `UPDATE … WHERE` que ya
  > condiciona por `DRAFT`, así que no hay hueco entre leer y escribir.
- **EN-282** — CUANDO se firme una nota (EN-027), la petición DEBERÁ traer en
  `If-Match` la revisión que vio quien firma; SI es otra, el sistema DEBERÁ
  rechazarla con `RECORD_CHANGED` sin firmar ni dar el alta.
  > La firma sella el contenido DEL SERVIDOR (EN-027). Si otra pestaña lo
  > cambió, quien firma pondría su nombre bajo un texto que no leyó.
- **EN-283** — CADA VEZ que se actualice una nota en borrador, la base DEBERÁ
  poner su `revision` en la anterior más uno, sea cual sea el valor que mande
  quien escribe; la de una nota que ya no es borrador NO DEBERÁ cambiar.
  > En la base y no en la aplicación: un `psql`, una importación o el
  > asistente también invalidan lo que otra pestaña leyó. Lo firmado lo
  > congelan sus propios disparadores, y la revisión no los toca.
- **EN-284** — CUANDO guardar o firmar la nota responda `RECORD_CHANGED`, o
  llegue del servidor una revisión más nueva con algo escrito aquí sin
  guardar, la pantalla DEBERÁ dejar de guardar sola, bloquear las casillas y
  decir «Esta nota cambió en otra pestaña o la cambió otra persona», con lo
  escrito aquí y no guardado a la vista, un botón «Copiar» y un botón
  «Recargar», que DEBERÁ traer la nota del servidor; y SI la nota se firmó en
  otro sitio con algo escrito aquí sin guardar, DEBERÁ decirlo y dejar ese
  texto a la vista para copiarlo. Nada escrito aquí DEBERÁ perderse en
  silencio.
  > Seguir guardando cada segundo y medio repetiría el mismo rechazo con cada
  > frase. Recargar pierde lo escrito en esta pestaña después del último
  > guardado: por eso se dice y se ofrece copiarlo antes. Casi siempre es el
  > mismo médico con dos pestañas, no otra persona: el mensaje lo dice así
  > (recorrido de la principal, 11-10-2026).

### La consulta que se entera sola (H19)

- **EN-285** — CUANDO se guarde con éxito un cambio de una atención —abrirla,
  sus signos, el estado (retener, reanudar, interrumpir, anular), firmar,
  enmendar o retirar su nota, sus diagnósticos y procedimientos, sus órdenes,
  recetas, certificados, referencias e interconsultas, su índice dental y sus
  bloques de programa, la hoja de indicaciones, la corrección de un informe
  de sus órdenes, la corrección de sus signos tras el alta y lo que se acepta
  del asistente—, el sistema DEBERÁ
  publicar el aviso `encounter` de la sede de esa atención, con su tipo y su
  sede y nada más (AU-055), sólo para quien tenga `record:read` en ella
  (AU-056); el guardado del borrador de la nota NO DEBERÁ publicarlo, y el
  tamizaje de violencia y la prueba de VIH tampoco.
  > El borrador se guarda solo cada segundo y medio: anunciarlo despertaría
  > cada consulta abierta de la sede sin parar, y la nota en dos pestañas ya
  > tiene su propia defensa (EN-281 a EN-284). El tamizaje y el VIH no se
  > anuncian por AU-055: ni siquiera el «cuándo» de esos registros sale del
  > servidor. El aviso se publica DESPUÉS de responder bien la escritura: un
  > fallo no anuncia nada, y anunciar nunca hace fallar lo guardado (AU-058).
  > Fuera, a sabiendas (revisión de la rama): emparejar un resultado que
  > llegó sin orden —su identificador no es un uuid y la orden se conoce
  > después— y la pantalla de una orden abierta, que no escucha el aviso.
  > Se ven al volver a la ventana, como antes.
- **EN-286** — CUANDO se guarde con éxito un cambio de la ficha de una
  persona —sus datos, contacto e identificadores, sus alergias y «sin
  alergias conocidas», sus antecedentes, sus grupos prioritarios, unificarla
  con otra o deshacerlo, y la autorización de grabar la consulta o su
  revocación (AS-175)—, el sistema DEBERÁ publicar `encounter` y `agenda` en
  cada sede donde esa persona —cualquiera de sus fichas unificadas
  (PA-055)— tenga una atención sin terminar (abierta o retenida) o una cita
  no anulada ni perdida en el día clínico de hoy en `America/Guayaquil`, y en
  NINGUNA otra sede.
  > La ficha no es de una sede (ADR-007): el aviso va a donde hay una
  > pantalla que la está mostrando hoy, la consulta y los tableros. Una sede
  > donde la persona no está hoy no se entera de que existe.
- **EN-287** — MIENTRAS una atención esté abierta en pantalla, CUANDO llegue
  el aviso `encounter` de su sede, `resync` o el canal vuelva tras un hueco,
  la pantalla DEBERÁ volver a pedir en silencio lo que muestra de esa
  atención y de su ficha —la cabecera y su estado, los signos, la nota, los
  diagnósticos, las órdenes, las recetas, los certificados, las alergias y la
  ficha— sin recargar la página, UNA vez por ráfaga de avisos; NO DEBERÁ
  volver a pedir lo que se lee una sola vez por apertura —el tamizaje de
  violencia (EN-075), la prueba de VIH (EN-095), los programas—; con la
  pestaña oculta NO DEBERÁ pedir nada y lo pedirá al volver; y NO DEBERÁ
  reemplazar nada escrito y no guardado: la nota sigue EN-284, la enmienda
  en curso se conserva, y los signos en edición conservan su borrador.
  > Sin sondeo de respaldo: cada lectura de la atención deja su fila en la
  > bitácora, y la consulta ya se relee al volver a la ventana. Un aviso de
  > otra atención de la misma sede también la relee: el aviso no dice cuál
  > (AU-055), y lo pedido es lo de una atención, no la sede entera.
- **EN-307** _(D-300, D-308)_ — CUANDO una escritura por una ruta que
  anuncia (EN-285, EN-286) responda bien, la respuesta DEBERÁ llevar la
  cabecera `X-Live-Announces` con los tipos que esa escritura va a publicar
  (`encounter`, y `agenda` para la ficha), expuesta al navegador por CORS; una
  escritura que no anuncia —el borrador de la nota, el tamizaje, el VIH, una
  ruta sin el decorador— y una lectura NO DEBERÁN llevarla.
  > Es la respuesta a quien escribió, no el canal: el aviso sigue siendo
  > `{ kind, siteId }` y nada más (AU-055). La cabecera dice «tu guardado
  > avisará», sin sede ni identificador; las sedes se buscan después de
  > responder (AU-058) y por eso no viajan aquí.
- **EN-308** _(solo interfaz; enmienda EN-287; D-300, D-308)_ — CUANDO la
  atención abierta en pantalla reciba una respuesta suya con
  `X-Live-Announces: encounter` (EN-307), la pantalla NO DEBERÁ volver a
  pedir por el PRIMER aviso `encounter` de su sede que llegue en los 3 s
  siguientes: es el eco de lo que ya guardó y ya releyó. Cada guardado
  propio descuenta UN aviso; los demás que lleguen en esos 3 s, y todos los
  que lleguen después, DEBERÁN releerla como en EN-287, y `resync` o la
  vuelta del canal tras un hueco SIEMPRE la releen.
  > Uno por guardado y no «3 s de sordera» (D-300 lo proponía por tiempo):
  > así el aviso de otro equipo que llega a la vez que el eco se lee igual.
  > El borrador de la nota, que se guarda cada segundo y medio y no anuncia
  > (EN-285), no descuenta nada: con un descuento por tiempo, mientras el
  > médico escribe nunca le llegarían los signos de enfermería. El aviso se
  > publica cuando la respuesta ya salió (EN-307), y aun así, si el eco llega
  > antes que su respuesta, la pantalla lo empareja con ella: un aviso de la
  > sede que ya releyó sin descuento en los 3 s anteriores cuenta como el eco
  > de la respuesta que llega después, y esa respuesta no deja descuento. Lo
  > que se pierde, a sabiendas: si un guardado propio no llega a publicar en
  > la sede de la pantalla (la búsqueda de su sede falla, AU-058, o la ficha
  > no está hoy en ninguna sede, EN-286) y otro equipo guarda en esos 3 s, ese
  > aviso se toma por el eco y se ve al volver a la ventana o con el aviso
  > siguiente. Los guardados que publican desde su servicio y no por la ruta
  > —los signos, la firma— no llevan la cabecera: siguen releyendo su eco.

- **EN-336** _(enmienda EN-285, EN-286; D-361 §7)_ — CUANDO se publique el
  aviso `encounter` por un cambio de una atención o de algo suyo (EN-285), el
  aviso DEBERÁ llevar la referencia opaca de esa atención (AU-097); CUANDO se
  publique por un cambio de la ficha (EN-286), DEBERÁ publicarse uno por cada
  atención de esa persona —también las de las fichas que absorbió (PA-055)—
  abierta o retenida, o empezada o terminada hoy y no anulada, en cada sede,
  con su referencia, y uno sin referencia en las sedes donde sólo tiene cita
  hoy; CUANDO la ficha se haya unido a otra o separado de ella hoy (PA-043,
  PA-047), DEBERÁN contar también las atenciones de esa otra ficha. Un cambio que no es
  de ninguna atención (una orden sin atención) se publica sin referencia. La
  lectura de una atención (`GET /encounters/:id`) DEBERÁ devolver su
  referencia vigente (`liveRef`), y sólo a quien puede leerla.
- **EN-337** _(solo interfaz; enmienda EN-287 y EN-308; D-361 §7)_ — MIENTRAS
  una atención esté abierta en pantalla, CUANDO llegue un aviso `encounter`
  de su sede con referencia, la pantalla DEBERÁ releerla (EN-287) sólo si la
  referencia es la suya, o si es de una clave distinta de la que conoce —no
  puede saberlo, y releer le trae la nueva—; un aviso sin referencia o con la
  de otra atención NO DEBERÁ releerla ni descontar su eco (EN-308). `resync`
  y la vuelta del canal tras un hueco SIEMPRE la releen.
  > La campana de avisos y la cola de órdenes siguen oyendo todo `encounter`
  > de la sede: lo que miran no es una atención. La atención con alta dada
  > sigue en la pantalla del médico mientras entrega los documentos, y la de
  > la ficha superviviente mostraba los datos de la absorbida hasta que se
  > deshizo la unión: por eso cuentan las de hoy y las de la otra ficha
  > (revisión clínica del 04-12-2026). Una terminada otro día y abierta hoy
  > sólo se entera al volver a la ventana.

---

## 35. Un antecedente se guarda una vez (H20)

- **EN-288** — CUANDO se registre un antecedente (EN-085) y la ficha —o una
  que absorbió (PA-055)— ya tenga uno vigente, sin refutar, del mismo tipo,
  con la misma descripción y el mismo parentesco —sin distinguir mayúsculas,
  tildes ni espacios de más—, el sistema NO DEBERÁ crear otra fila: DEBERÁ
  devolver el que consta. Lo DEBERÁ garantizar también ante peticiones
  simultáneas del mismo paciente, que se esperan una a otra en la base.
  > El 26-10-2026 nueve filas iguales en dos ráfagas de milisegundos
  > (`planes/fix-antecedentes-duplicados.md`). Un índice único no sirve: la
  > base del autor ya tiene los duplicados y la migración no aplicaría; un
  > bloqueo por paciente dentro de la transacción del alta sí, y no toca lo
  > que ya hay. Uno refutado no cuenta: volver a registrarlo es un acto nuevo.
  > «Hipertensión» y «Hipertensión arterial» son dos textos: para eso está
  > «Ya consta como» (AS-292).
- **EN-289** — MIENTRAS se esté guardando en la ficha una propuesta del
  asistente, la pantalla NO DEBERÁ mandar otra petición para el mismo
  antecedente o alergia del mismo paciente, aunque se pulse ✓ otra vez o lo
  pida otro bloque de la misma pestaña: DEBERÁ esperar a la que va en camino.
  > La API ya no duplica (EN-288); esto evita la carrera y el ruido de
  > peticiones que acaban en 404.

## 36. La vista de atención, según su especificación (diseno/vista-atencion.md)

- **EN-290** — Todo estado de la vista de atención DEBERÁ mostrarse como una
  insignia (`Badge`) sin cursor de mano ni acción al tocarla, con la variante
  del tema que le corresponde: `success` (Emitida, Firmada, Aceptado), `info`
  (Pedido, En proceso), `warning` (Borrador, Sin emitir, Falta), `secondary`
  (contexto: alergias, antecedentes, «Con asistente») y `proposal` (Propuesta,
  Sugerido: contorno del color de marca).
- **EN-291** — MIENTRAS el asistente tenga propuestas por decidir en una
  pestaña, la pestaña DEBERÁ mostrar arriba un resumen (`Alert`) con cuántas
  propone y cuántas van aceptadas, un botón de contorno «Aceptar todas (n)»
  —o «Aceptar las n»— cuyo número DEBERÁ coincidir con las propuestas que se
  pueden aceptar tal cual, y cada propuesta DEBERÁ llevar la insignia
  «Propuesta», un «Descartar» de texto (ghost) y un «Aceptar» de contorno; SI
  no queda ninguna por decidir, el resumen DEBERÁ reducirse a una línea.
  > La X roja para descartar y el relleno en «Aceptar las n» competían con la
  > acción que cierra la pestaña (§3 de la especificación).
- **EN-292** — La vista de atención NO DEBERÁ mostrar más de un botón de
  variante `default` a la vez; «Terminar y firmar» DEBERÁ ser `default` solo en
  las pestañas sin acción principal propia, y de contorno en Nota, Diagnósticos,
  Receta y Exámenes.
- **EN-293** — MIENTRAS la atención esté en curso y quien la ve pueda firmar, la
  barra de cierre DEBERÁ quedar fija al pie y decir «Faltan N para firmar:» con
  cada pendiente como enlace a su pestaña; los avisos que no bloquean (una orden
  de exámenes en borrador sin emitir) DEBERÁN ir en una segunda línea con «Ir».
- **EN-294** — Las pestañas de la atención DEBERÁN ir en cuatro grupos con su
  rótulo —Antecedentes, Consulta, Indicaciones, Cierre— y cada pestaña con
  algo que decir DEBERÁ llevar su estado en palabras en una insignia pequeña
  (✓, Por aceptar, Falta, Borrador, Emitida…); NO DEBERÁ haber puntos de color
  sin texto.
- **EN-295** — El encabezado de la atención DEBERÁ reunir Suspender,
  Interrumpir y Anular en un menú «Más acciones» (botón de solo icono con su
  nombre accesible), cada opción con una línea que dice qué hace; Interrumpir y
  Anular DEBERÁN ser opciones destructivas que piden confirmación con su
  motivo. Cada antecedente DEBERÁ aparecer una sola vez en el encabezado.
- **EN-296** — En la pestaña Nota, cada sección propuesta DEBERÁ llevar en su
  fila de título la insignia «Propuesta» y, a la derecha, «Descartar» (ghost) y
  «Aceptar» (contorno); el pie de la nota DEBERÁ decir «Para firmar la nota
  falta:» con la lista de lo que falta, cada punto con su enlace, y «Firmar
  nota» DEBERÁ ser el único botón principal de la pestaña, deshabilitado con
  su porqué mientras falte algo.
- **EN-297** — En la pestaña Diagnósticos, el tipo de atención DEBERÁ decirse
  con sus rótulos («Tipo de atención: Morbilidad · Consulta: Subsecuente»);
  SI falta el diagnóstico principal, DEBERÁ decirlo un aviso (`Alert`) de tono
  `warning`; y la propuesta DEBERÁ ofrecer los códigos candidatos como opciones
  excluyentes (`RadioGroup`) con el sugerido marcado «Sugerido».
- **EN-298** — La pestaña Signos DEBERÁ agrupar los valores en «Signos
  vitales» y «Antropometría», cada uno en una tarjeta pequeña con el rótulo
  arriba y el valor con su unidad, y un valor fuera de rango DEBERÁ decir por
  qué en palabras; la pestaña Evolución DEBERÁ abrir con todas las medidas
  elegidas («Todas (n)»), y una medida con un solo punto DEBERÁ decir que la
  línea aparece desde la segunda medición.

## 37. Los signos que salen de lo habitual (H22)

Una etiqueta que **informa y no decide**: no bloquea el guardado, no cambia lo
registrado y no es un diagnóstico —una toma aislada no diagnostica
hipertensión ni obesidad—. Los umbrales son una decisión clínica pendiente
(D-305); se construyen con la recomendación de la fuente. Fuentes: IMC, OMS
(_Body mass index — BMI_, clasificación de adultos); presión arterial, ESH 2023
(_2023 ESH Guidelines for the management of arterial hypertension_, clasificación
en consultorio) con el umbral de hipotensión de NEWS2; frecuencia cardiaca,
frecuencia respiratoria, temperatura y saturación, NEWS2 (Royal College of
Physicians, 2017; un parámetro con 3 puntos es la «puntuación roja»). La glucosa
capilar no existe en la toma; el perímetro abdominal y la hemoglobina dependen
del sexo y del embarazo y no se clasifican en esta entrega.

- **EN-300** — CUANDO se muestre un valor de la toma de signos de un paciente
  de 18 años o más, el sistema DEBERÁ mostrar junto al valor la categoría que le
  corresponde según los umbrales de D-305 para IMC, presión arterial,
  frecuencia cardiaca, frecuencia respiratoria, temperatura y saturación de
  oxígeno, en ámbar si está fuera de lo habitual y en rojo si es crítico, y
  ninguna etiqueta si está en lo habitual.
- **EN-301** — SI el paciente tenía menos de 18 años en la fecha de la atención
  (la edad que la atención congeló, no la de hoy) o esa edad no se conoce, el
  sistema NO DEBERÁ mostrar ninguna categoría: el IMC infantil necesita las
  curvas OMS por edad y sexo, y los rangos de signos pediátricos no están
  decididos.
- **EN-302** — La categoría DEBERÁ decirse en palabras (no solo con color),
  también su gravedad —la roja no repite las palabras de la ámbar del mismo
  signo—, y como clasificación de la medida, no como diagnóstico, dicho a la
  vista; NO DEBERÁ impedir ni alterar el guardado de la toma.
- **EN-303** — MIENTRAS se escriben el peso y la talla de la toma de signos, el
  sistema DEBERÁ mostrar el IMC que resultará de guardarlos, calculado como el
  disparador de EN-061 (peso / talla² redondeado a dos decimales), con la
  categoría de EN-300 a EN-302 y su aclaración a la vista. Es una vista previa:
  lo que se guarda y se lee después es el IMC de la base, y NO DEBERÁ enviarse
  en la petición. Un resultado que la columna no puede guardar (por encima de
  999,99) no se muestra.
- **EN-304** — CUANDO se muestre la evolución de un signo que D-305 clasifica,
  el sistema DEBERÁ marcar cada toma fuera de lo habitual con un triángulo ámbar
  y cada toma crítica con uno rojo —en la tensión, cada valor por separado—,
  con el rojo mayor que el ámbar, decir la categoría en palabras en el globo y
  en la tabla accesible de la toma, y poner bajo la gráfica una leyenda con lo
  que significa cada marca y que no es un diagnóstico (la fuente no se recita
  en pantalla, ESTANDAR-UI §10). SI el paciente tenía
  menos de 18 años en la fecha de esa toma o no se conoce, ENTONCES esa toma NO
  DEBERÁ marcarse (EN-301).

## 38. La saturación según la altura de la sede y la presión baja (H24)

Decisión del autor del 27-10-2026 (D-308, sobre D-305 §2 y §4). Cada sede
guarda su altitud (OR-058); el corte de 2 500 m y los cortes de saturación
de altura salen de las fuentes de abajo, no de un valor razonable.

**Fuentes de los cortes de altura.**

- **Adultos sanos en Quito (2 850 m):** 66 voluntarios de 25 a 50 años,
  SpO2 media 94,4 ± 2,3 %, mediana 95 %, intervalo del 95 % de 89,8 a 98,0 %
  (Vélez-Páez JL, Castro-Bustamante C, Avellanas-Chavala ML. _Gasometry and
  altitude: investigation of normal ranges in Quito, Ecuador (2,850 m above sea
  level)_. Med Intensiva 2025;49(6):502140,
  <https://www.medintensiva.org/en-gasometry-altitude-investigation-normal-ranges-articulo-S2173572725000153>).
  Por debajo de 90 % queda fuera de lo esperable en un adulto sano de Quito.
- **Dónde empieza a contar la altura:** el percentil 2,5 de la SpO2 de niños
  sanos es 90 % hacia los 2 500 m y 85 % hacia los 3 200 m (Subhi R, Smith K,
  Duke T. _When should oxygen be given to children at high altitude? A
  systematic review to define altitude-specific hypoxaemia_. Arch Dis Child
  2009;94:6–10, doi:10.1136/adc.2008.138362); la OMS usa también 2 500 m para
  bajar el umbral de oxígeno en niños (_Oxygen therapy for children_, 2016); y
  en 6 289 personas sanas de 1 a 80 años en 15 lugares de los Andes peruanos la
  SpO2 cae sobre todo por encima de 2 500 m (Rojas-Camayo J et al. _Reference
  values for oxygen saturation from sea level to the highest human habitation
  in the Andes in acclimatised persons_. Thorax 2018;73:776–778,
  doi:10.1136/thoraxjnl-2017-210598). **Subhi y la OMS son de niños**: en
  adultos el corte de 2 500 m es una extrapolación que apoyan Rojas-Camayo
  (que incluye adultos) y Vélez-Páez (adultos de Quito). La OMS no da un
  percentil: baja el umbral de oxígeno a 87 % por encima de 2 500 m.
- **El rojo por debajo de 85 %:** el valor que dio el autor (D-308), que
  coincide con el percentil 2,5 pediátrico a unos 3 200 m (Subhi 2009); no
  hay fuente de adultos para él.

No se halló una escala de alerta temprana validada para adultos en altura
(NEWS2 adaptada); los cortes son la decisión del autor con estas fuentes.
Lo que no decide la fuente queda en D-309.

- **EN-310** _(enmienda EN-300)_ — CUANDO se clasifique la saturación de
  oxígeno de un adulto en una atención cuya sede tiene altitud de 2 500 m o
  más, el sistema DEBERÁ mostrar «Saturación baja» en ámbar de 85 a 89 %,
  «Hipoxemia» en rojo por debajo de 85 %, y ninguna etiqueta desde 90 %; con
  la sede por debajo de 2 500 m, sin altitud registrada, o con la atención
  fuera de la sede (`careSetting` `EXTRAMURAL`: domicilio, comunidad,
  escuela…, donde la altitud de la sede no es la del paciente), DEBERÁ usar
  los de NEWS2 (EN-300: ámbar 92–93 %, rojo ≤ 91 %), que marcan más y no
  menos (D-309 §3 y §7). La nota a la vista (EN-302) DEBERÁ decir con qué
  cortes se clasificó y por qué: los de altura con la altitud de la sede, los
  de nivel del mar, o los de nivel del mar porque la sede no tiene altitud o
  porque la atención fue fuera de la sede. Las marcas de la evolución (EN-304)
  DEBERÁN usar los mismos cortes, cada toma con la altitud de la sede de su
  atención y su lugar.
- **EN-311** _(enmienda EN-300 y EN-304)_ — CUANDO la sistólica de un adulto
  sea de 81 a 90 mmHg, el sistema DEBERÁ mostrar «Presión baja» en ámbar; solo
  con 80 o menos, «Hipotensión» en rojo, en la tarjeta de signos y en la marca
  de la evolución. Una diastólica alta en la misma toma DEBERÁ seguir
  clasificándose por ESH 2023 cuando la sistólica no esté baja.
- **EN-312** _(enmendado por D-309 §8, 28-10-2026)_ — CUANDO se abra una
  atención, el sistema DEBERÁ congelar en ella la altitud que su sede tiene en
  ese momento (`trg_encounter_freeze_altitude`, como la edad de EN-008), o
  `null` si la sede no la tiene, y DEBERÁ rechazar en la base cualquier cambio
  posterior (`trg_encounter_altitude_frozen`). La atención
  (`GET /encounters/:id`) y cada toma de la evolución de signos DEBERÁN
  exponer esa altitud congelada como `siteAltitudeMeters`, y cada toma su
  `careSetting`: corregir o cambiar después la altitud de la sede no cambia
  cómo se leen las tomas de las atenciones ya abiertas. CUANDO una atención
  cambie de sede, DEBERÁ tomar la altitud que tiene la sede nueva; un cambio
  que nombre la misma sede NO DEBERÁ recalcularla. Las atenciones
  anteriores a la columna toman la altitud que su sede tenía al crearla, la
  misma con la que ya se leían.

- **EN-313** — CUANDO se abra una atención, el sistema NO DEBERÁ preguntar ni
  admitir primera vez o subsecuente (EN-007) ni prevención o morbilidad; y
  CUANDO se firme la nota que da el alta, DEBERÁ exigir las dos EN EL CUERPO
  DE LA FIRMA, siempre, aunque la atención ya las tenga, y, SI falta alguna,
  ENTONCES DEBERÁ rechazar la firma con `VISIT_CLASSIFICATION_REQUIRED`, por
  campo; SI un valor del cuerpo difiere de uno ya dicho en la atención,
  ENTONCES DEBERÁ tratarlo como corrección (EN-215): sello, versión anterior
  y fila `UPDATE` de `encounter` en la bitácora. La pantalla las DEBERÁ
  proponer como dice EN-185 y, la modalidad, por el diagnóstico principal
  (EN-186).
  > D-306 §3, D-307 §10, revisión clínica M-3 y M-5: enfermería abre la
  > atención para preparar sin contestar preguntas que son del médico, y lo
  > que el RDACAA cuenta es lo que contestó el médico que da el alta, no lo
  > que alguien dijo antes y la firma heredó. **EN-007 no cambia**: el sistema
  > propone lo cierto y el médico confirma; sólo cambia **cuándo** se
  > pregunta. `POST /encounters` ya no tiene los dos campos (si un cliente
  > los manda, el esquema los descarta). Hasta la firma quedan vacíos
  > (`encounter.visitSequence` y `careModality` admiten `NULL`) o con lo que
  > se dijo con `PATCH /encounters/:id` (EN-215); la firma del alta los
  > escribe en su misma transacción, antes del alta.
  > `encounter_discharge_is_classified` exige las dos a toda atención
  > `DISCHARGED` o `COMPLETED`, y `encounter_reported_is_classified` a toda
  > atención reportada. Rellenar un vacío en una atención viva (`OPEN`,
  > `ON_HOLD`, sin reportar) no es corrección y no deja sello; cambiar o
  > vaciar un valor dicho, o rellenar en una atención que ya no está viva, sí.
  > Si la firma cambia primera vez o subsecuente ya dicha, `billing` lo oye
  > como en EN-215 (`CONSULTATION_REPRICER`, BI-203). La nota que no da el
  > alta —una evolución, la que interrumpe (EN-138)— no las pide y, si el
  > cuerpo las trae, las ignora: no clasifica. Caja no las lee para el precio
  > (BI-158).
  >
  > **La propuesta en la llegada sin cita** (verificación en pantalla, 28-10-2026).
  > Sin servicio no hay especialidad que comparar y EN-185 no proponía nada,
  > así que la llegada sin cita —el caso del referido— llegaba a la firma sin
  > propuesta. Con la regla de EN-185 —toda atención que no se sabe de otra
  > especialidad «puede ser del servicio»—, sin especialidad cuentan todas:
  > «primera vez» es cierta y se propone sólo si el paciente no tiene ninguna
  > atención no anulada en ninguna sede; si tiene alguna, no se propone ni se
  > dice cuál.
- **EN-314** — CUANDO la atención nazca de una llegada referida (AG-201), la
  pantalla DEBERÁ mostrar arriba de la atención el establecimiento de origen,
  el motivo si lo hay y la hoja adjunta si la hay.

  > Lo lee de `GET /agenda/sites/{siteId}/entries/{entryId}/referral`
  > (AG-201), con `record:read` y su fila de bitácora; la hoja se abre con
  > `…/referral/attachment` (AG-202).

- **EN-317** — MIENTRAS la atención esté en espera (`ON_HOLD`, EN-128), el
  sistema NO DEBERÁ firmar la nota que da el alta (002) y DEBERÁ responder
  `NOTE_SIGN_WHILE_ON_HOLD` con «Reanude la atención para firmar», sin firmar
  la nota, sin cambiar la atención y sin avisar a caja. La pantalla DEBERÁ
  mostrar «Firmar nota» y «Terminar y firmar» deshabilitados con ese motivo
  junto al botón, y DEBERÁ mostrar en el sitio ese motivo SI el servidor lo
  devuelve. Una nota que no da el alta (005) se sigue firmando en espera.

  > D-326, opción a (autor, 31-10-2026). La firma admitía `OPEN` y `ON_HOLD`
  > (EN-130), pero el alta solo se escribe desde `OPEN` y no hay
  > `ON_HOLD → DISCHARGED`: el 002 quedaba firmado, la atención en espera sin
  > alta ni condición de egreso, caja oía el alta, y al reanudarla no había
  > forma de darla —solo interrumpirla, y el RDACAA la contaba como
  > interrumpida—. Se comprueba dentro de la transacción de la firma, bajo el
  > `FOR UPDATE` de la atención: una salida que llegue a la vez espera a la
  > firma o la firma la ve. La máquina de estados no cambia.

- **EN-318** — CUANDO alguien pida los antecedentes de un paciente —leerlos,
  sus versiones, registrar, descartar, corregir o reactivar uno— con el permiso
  de la ruta sólo en algunas sedes, el sistema DEBERÁ atenderlo SÓLO SI la
  persona —su ficha, las que absorbió, la que la absorbió y las hermanas
  (PA-055)— tiene alguna cita o alguna atención en una de esas sedes, sin
  contar la atención `ENTERED_IN_ERROR` ni la cita `CANCELLED` o
  `ENTERED_IN_ERROR`; SI no, DEBERÁ responder 403
  `PATIENT_HISTORY_OUT_OF_SCOPE` sin leer ni escribir, y DEBERÁ dejar una fila
  `READ_DENIED` de `patient_history` con la ficha pedida y quién, con falla
  abierta como una lectura. Quien tiene el permiso en todas las
  sedes no se filtra. Las alergias (EN-082) NO DEBERÁN filtrarse así: se leen
  desde cualquier sede. La pantalla DEBERÁ decir en la sección de antecedentes
  «Los antecedentes se ven en las sedes donde el paciente tiene cita o
  atención», sin «Reintentar».

  > D-361 §4 (autor, 23-11-2026), auditoría M8 / BA-11. Fuentes: A.M. 5216
  > arts. 14, 16 y 27 (el acceso a la historia ligado a la cadena de atención);
  > Caine y Tierney (PMC4265224). Enmienda la parte de EN-085 que leía los
  > antecedentes con alcance de red «como las alergias»: la alergia protege la
  > receta en una sede que nunca vio al paciente; el antecedente no. 403 y no
  > 404: la ficha es de red (`GET /patients/:id`) y su existencia no es
  > secreto. El resumen de la atención (EN-159) ya llega por la atención, que
  > es de una sede del usuario, y no cambia. El acceso de emergencia con motivo
  > queda como opción para después. ADR-007, enmienda del 24-11-2026.
  >
  > **Enmendado por D-369 §1 y §2 (autor, 24-11-2026).** Contaba cualquier
  > cita o atención en cualquier estado: una atención anulada por error (el
  > homónimo equivocado) o una cita cancelada abrían los antecedentes para
  > siempre, y quien agenda en la sede podía abrirlos reservando y
  > cancelando. No cuentan (la cita cancelada tampoco cuenta en EN-285); la
  > cita `ENTERED_IN_ERROR` (AG-117, «el hecho nunca existió») tampoco, por
  > la misma razón que la atención. `NO_SHOW` y los demás sí, y sin plazo: el A.M. 5216 liga el
  > acceso a la cadena de atención, no a una fecha, y un plazo dejaría sin
  > antecedentes al control anual. El intento rechazado es lo que más
  > conviene vigilar: deja su fila (`READ_DENIED`, sin carga), y si la fila no
  > se escribe la respuesta sigue siendo el 403. `access_audit.action` es
  > `varchar(32)` sin CHECK: sin migración.

- **EN-320** — CUANDO una fila de bitácora con falla abierta —una lectura, un
  `READ_DENIED`— no se pueda escribir, el sistema DEBERÁ dejar en el log una
  línea de error por CADA fila perdida, con su tipo de recurso, su
  identificador si es interno (un UUID), el acto y quién, y nada del paciente.
  > D-369 §5 (autor, 24-11-2026). En un lote sólo se nombraba la primera fila,
  > y ni eso: `resource_type` y `resource_id` no estaban en la lista blanca
  > del log, que los quitaba en silencio. Una línea por fila deja contar
  > cada pérdida cuando haya métrica con alerta (D-369 §5, espera a la
  > observabilidad). El identificador sólo si es un UUID interno: el de una
  > consulta de identidad es el HMAC de la cédula (IL-006) y no sale.

- **EN-321** — CUANDO se pida descartar, corregir o reactivar un antecedente,
  o ver sus versiones, con un identificador de paciente que no es ninguna
  ficha, el sistema DEBERÁ responder 404 `PATIENT_HISTORY_NOT_FOUND` ANTES de
  comprobar el alcance de EN-318, sin leer ni escribir y sin dejar ninguna
  fila en `access_audit`. Una ficha que existe —también la absorbida por una
  fusión, que se sigue corrigiendo desde la superviviente— DEBERÁ seguir
  pasando por EN-318.
  > D-370 §4 (autor, 24-11-2026). Registrar y listar ya comprobaban la ficha
  > antes del alcance; estas cuatro no, y un UUID cualquiera daba 403 y una
  > fila `READ_DENIED` con un id que no es ninguna ficha, en una bitácora que
  > no se purga. La existencia de la ficha es de red (`GET /patients/:id`):
  > contestarla igual a todos no dice nada nuevo.

- **EN-322** — CUANDO la ficha del paciente reciba 403
  `PATIENT_HISTORY_OUT_OF_SCOPE` al pedir los antecedentes, la pantalla NO
  DEBERÁ volver a pedirlos para ese paciente —ni al recuperar el foco, ni al
  releer tras otra escritura, ni por reintento— mientras siga en esa ficha;
  al cambiar de paciente o recargar la página DEBERÁ pedirlos otra vez, una
  sola.
  > D-370 §2 (autor, 24-11-2026). La respuesta no cambia hasta que haya cita
  > o atención, y cada petición rechazada deja su fila `READ_DENIED`: releer
  > sola convertía la señal de EN-318 —intentos sobre una historia sin
  > relación de atención— en ruido de cargas automáticas.

- **EN-319** — CUANDO se escriba contenido clínico —un antecedente, una alergia
  o su ausencia, un diagnóstico, un procedimiento, la nota y su borrador, los
  signos, un consentimiento o su rechazo, el odontograma, una referencia, un
  bloque de programa, una receta, la corrección de una orden o la anulación de
  una de sus líneas, un resultado o su emparejamiento, un certificado, la
  apertura de la atención o su salida—, el
  sistema DEBERÁ escribir su fila de `access_audit` en la MISMA transacción, y
  SI la base rechaza esa fila, NO DEBERÁ quedar la escritura. Las lecturas NO
  DEBERÁN bloquearse por la bitácora: si su fila falla, se avisa en el log y la
  lectura sigue. Varias filas de una petición DEBERÁN escribirse en una sola
  inserción.
  > D-361 §5 (autor, 23-11-2026), auditoría M6 / BA-9. Fuentes: NIST SP 800-53
  > AU-5(4); microservices.io, «transactional outbox». Hasta hoy la fila se
  > escribía después del commit, en otra conexión, y su fallo se tragaba: un
  > diagnóstico podía quedar en la historia sin quién lo escribió (REQ-110). El
  > servicio entrega el sello (`WriteAudit`: quién, desde dónde, tipo y acto) y
  > el repositorio lo inserta con el id de lo escrito, por el escritor
  > compartido (`recordInTransaction`); el VIH, el tamizaje de violencia y el
  > aviso de resultado crítico ya escribían su fila en su transacción por su
  > cuenta y no cambian. Una IP que la columna `inet` no admite
  > se descarta y la fila conserva quién y qué, como BI-273. `recordMany`
  > (falla abierta) para los bucles de lectura. Abrir la atención y sus salidas
  > (anular, interrumpir, poner en espera, reanudar) entraron tras fusionar
  > `fix/cita-flujo-atencion`; al interrumpir, la fila de la atención y una
  > por cada borrador firmado o dejado vacío van en una sola inserción.
  >
  > Lo que EN-319 no cubría (D-369 §3, §4) sigue el mismo patrón en su
  > módulo: los actos de la orden de servicio (ORD-191), la fusión de fichas y
  > los grupos de prioridad (PA-085), la hoja de indicaciones y el borrado de
  > la escucha (AS-620); el `EXPORT` a un proveedor de IA falla cerrado
  > (AS-621).

## 39. Las alergias dichas en la preparación (H27)

D-388 (autor, 03-12-2026): la preparación es un registro corto en cinco
bloques; éste es el de alergias. Fuentes en D-388: NICE CG183 (1.2.1, 1.2.6:
tres estados, y quien prescribe revisa el estado de alergias); HL7 FHIR
AllergyIntolerance (`verificationStatus` _unconfirmed_ → _confirmed_; quien lo
registra, _recorder_, no es quien lo dijo, _asserter_); y la escucha
automática, donde casi uno de cada diez errores es de atribución (lo dijo el
acompañante). Enmienda D-062 §2: la enfermera registra (opción A) y quien
prescribe confirma, ahora con un estado en el dato.

- **EN-323** — CUANDO quien no tiene `record:write` registre una alergia
  (`POST /patients/:id/allergies`) o afirme «sin alergias conocidas»
  (`…/allergies/none-known`) con `background:write` (EN-164), el sistema
  DEBERÁ guardarla **sin confirmar** (`verificationStatus: 'UNCONFIRMED'`) y
  con **quién lo dijo** (`informant`: `PATIENT` o `COMPANION`), que DEBERÁ
  exigir (`ALLERGY_INFORMANT_REQUIRED`, 422, campo `informant`); y CUANDO lo
  haga quien tiene `record:write`, DEBERÁ guardarla confirmada, con él como
  quien confirma en el mismo instante, y `informant` opcional. La base DEBERÁ
  garantizar que una sin confirmar tiene `informant` y no tiene confirmador, y
  que una confirmada tiene su confirmador y su instante juntos o ninguno de los
  dos: sin confirmador, la confirmó quien la registró al registrarla (y así
  quedan las anteriores a esta entrega). Todo camino que registra DEBERÁ decir
  su verificación: el puerto no tiene valor por defecto.
  > **Quién confirma es quien prescribe** (NICE 1.2.6): `record:write`, el
  > mismo permiso que descartar (EN-164). Las alergias y afirmaciones
  > anteriores a esta entrega quedan confirmadas por quien las registró: hasta
  > hoy no había otro estado y nadie las leyó como dudosas.
- **EN-324** — Una alergia sin confirmar DEBERÁ contar como **activa** en todo
  lo que hoy cuenta las activas —la cabecera y el resumen (EN-081, EN-237), la
  comprobación de la receta (EN-084, PR-118) y el freno de «sin alergias»
  (EN-087)—, y toda lectura de alergias y de «sin alergias conocidas» DEBERÁ
  servir su `verificationStatus`, su `informant` y, confirmada, `confirmedBy`
  y `confirmedAt`.
  > D-388 D: «una alergia dicha por el paciente protege desde ese momento». Una
  > alergia sin confirmar que no bloqueara la receta sería peor que no
  > registrarla.
- **EN-325** — CUANDO un clínico con `record:write` confirme una alergia sin
  confirmar (`POST /patients/:id/allergies/:allergyId/confirm`) o el «sin
  alergias conocidas» en pie sin confirmar (`…/allergies/none-known/confirm`),
  el sistema DEBERÁ marcarla confirmada con él y el instante del reloj de la
  aplicación, con el sello de cambio y la fila anterior en `record_version`, y
  nada más. Confirmar lo ya confirmado DEBERÁ responder
  `ALLERGY_ALREADY_CONFIRMED` (409); una alergia descartada,
  `ALLERGY_ALREADY_REFUTED`; y sin «sin alergias» en pie,
  `NO_KNOWN_ALLERGIES_NOT_STANDING`. La base DEBERÁ admitir confirmar una vez
  y nunca volver a «sin confirmar».
- **EN-326** — CUANDO quien tiene `background:write` marque en una atención
  abierta que **no se pudo preguntar** por las alergias
  (`POST /encounters/:id/allergy-inquiry/unascertained`, con un motivo
  opcional de hasta 240 caracteres), el sistema DEBERÁ guardarlo con su autor y
  su instante, una vez por atención (`ALLERGY_INQUIRY_ALREADY_RECORDED`, 409),
  y rechazarlo si la ficha tiene una alergia activa o un «sin alergias» en pie
  (`ALLERGY_STATUS_KNOWN`, 409). El resumen de la atención (EN-159)
  DEBERÁ servirlo (`allergyInquiry`) mientras la ficha siga sin alergias
  activas ni «sin alergias» en pie; no cambia la ficha.
  > El tercer estado de NICE (_unable to ascertain_) es un hecho de esta
  > preparación, no de la ficha: en la consulta siguiente vuelve a ser «no se
  > preguntó». D-391 pregunta si debe ser de la ficha y si el motivo es
  > obligatorio; esto es la recomendación.
- **EN-327** _(solo interfaz)_ — En la pestaña Signos, quien tiene
  `background:write` DEBERÁ ver un bloque **Alergias** con las de la ficha y
  su marca, y poder, sin salir de la pestaña, **registrar una alergia**
  (sustancia del cuadro o texto, reacción, criticidad y **Quién lo dijo:**
  Paciente o Acompañante, con Paciente marcado), afirmar **Sin alergias
  conocidas** (con quién lo dijo) o marcar **No se pudo preguntar**. Los
  controles DEBERÁN medir 44 px y la pestaña no DEBERÁ desbordar.
- **EN-328** _(solo interfaz)_ — La cabecera, la lista de alergias de la nota y
  la de la ficha DEBERÁN marcar cada alergia sin confirmar **«Sin confirmar»**
  con quién lo dijo y quién la registró, y «Sin alergias conocidas» sin
  confirmar igual; a quien tiene `record:write` DEBERÁN ofrecerle **Confirmar**
  (✓), que la confirma sin diálogo. Con «no se pudo preguntar», la cabecera
  DEBERÁ decir **«No se pudo preguntar»** con quién y su motivo en lugar de
  «Alergias sin registrar».
- **EN-329** _(solo interfaz)_ — En la pestaña Receta, mientras la ficha tenga
  alergias o un «sin alergias conocidas» sin confirmar, el médico DEBERÁ ver un
  aviso que las nombra con **Confirmar** en cada una; el aviso no bloquea
  emitir (D-392).

## 40. Lo sin confirmar, donde se receta y en los dos ✓ delicados (H28)

D-394, D-396 y D-397 (03-12-2026). Seguimiento de §39.

- **EN-330** — CUANDO quien no tiene `record:write` reactive (EN-224) una
  alergia **confirmada**, el sistema DEBERÁ dejarla **sin confirmar**
  (`UNCONFIRMED`, sin confirmador) con quién lo dijo: el `informant` que envíe
  o, si no envía, el que la alergia ya tenía; SI no hay ninguno, ENTONCES
  DEBERÁ rechazarlo con `ALLERGY_INFORMANT_REQUIRED` (422, campo `informant`)
  sin reactivarla. Quien tiene `record:write` la reactiva con la verificación
  que tenía, y una sin confirmar vuelve sin confirmar. La base DEBERÁ admitir
  que la verificación vuelva de confirmada a sin confirmar —y que cambie quién
  lo dijo— **sólo** en la misma actualización que la reactiva, vaciando
  confirmador y fecha; y NO DEBERÁ admitirlo en una alergia vigente, ni
  cambiar quién lo dijo fuera de esa vuelta. La versión anterior queda en
  `record_version`.

  > D-397 B: lo que enfermería reactiva es otra vez una afirmación sin
  > confirmar; protege (vuelve a bloquear) y la marca no engaña.

- **EN-331** _(solo interfaz)_ — CUANDO quien tiene `record:write` pulse
  **Confirmar** en un «sin alergias conocidas» sin confirmar —en la cabecera,
  en el aviso de la receta o en la ficha—, la pantalla DEBERÁ preguntar
  **«¿Preguntó al paciente?»** y confirmarlo sólo con **Confirmar** en esa
  pregunta; cerrar la pregunta NO DEBERÁ confirmar nada. Confirmar una alergia
  sigue siendo un toque (D-396 B).
- **EN-332** _(solo interfaz)_ — Mientras la preparación tenga propuestas de
  alergia o de «sin alergias» sin decidir (AS-629), la cabecera de la atención
  DEBERÁ mostrarlas a quien tiene `record:write`, como propuestas —no como
  alergias— con quién lo dijo, aunque no tenga `assistant:use` (D-394 B).

## 41. «Sin confirmar» en lo que la firma congela (H29)

D-399 (03-12-2026). La copia de EN-206 es lo que el resumen y la copia de la
historia imprimen (DOC-111, DOC-118): si no guarda la verificación, el papel
dice «Alergias: Sulfas.» de lo que nadie que prescribe confirmó.

- **EN-333** — CUANDO se firme una nota (EN-206), la copia de los antecedentes
  DEBERÁ guardar, dentro del contenido y antes del hash, que una alergia o el
  «sin alergias conocidas» estaba **sin confirmar** en ese instante
  (`unconfirmed: true`), y NO DEBERÁ guardarlo de lo confirmado. Confirmarla
  después NO DEBERÁ cambiar una nota ya firmada; una enmienda conserva la
  copia de la versión que enmienda (EN-206).
  > Sólo la clave cuando está sin confirmar: una copia firmada antes de esta
  > entrega no la tiene y se lee confirmada, como D-395 dejó lo anterior.
- **EN-334** _(solo interfaz)_ — La nota firmada en pantalla DEBERÁ marcar
  «(sin confirmar)» la alergia y el «sin alergias conocidas» que su copia
  guardó sin confirmar, con las mismas palabras que el papel (DOC-130).

## 42. La misma pregunta en los cuatro caminos (H30)

D-411 B (03-12-2026). Con EN-331 y AS-632, confirmar un «sin alergias» de
enfermería y aceptar uno oído preguntan; el botón del médico lo registraba
confirmado de un toque, y un toque accidental en el teléfono no se nota.

- **EN-335** _(solo interfaz)_ — CUANDO quien tiene `record:write` pulse
  «Sin alergias conocidas» en la ficha (Alergias y antecedentes) sobre una
  ficha sin alergias activas, o en el menú de alergias de la cabecera de la
  atención, la interfaz DEBERÁ preguntar antes **«¿Preguntó al paciente?»**
  con las palabras de EN-331, y registrarlo sólo con «Confirmar»: cerrar o
  cancelar NO DEBERÁ registrar nada. Sin `record:write` (EN-323) no se
  pregunta: se elige quién lo dijo y queda sin confirmar.
  > NICE CG183 1.2.6: «ninguna» es lo que el que receta lee y deja de buscar;
  > que unos caminos pregunten y otros no enseña a contestar sin leer. Sobre
  > una ficha con alergias activas, el diálogo de EN-226 ya es el paso
  > deliberado (las lista y pide «Descartar estas y afirmar»): no se le
  > añade un segundo diálogo.

## Códigos de error nuevos

Todos entran en `shared/domain/errors/error-catalogue.ts` con su prueba de
contrato —`code`, estado y mensaje—, salvo los que se indican.

| Código                                       | HTTP      | Cuándo                                                                                                                                                                                                                                                                                                                                                                                                                          | Requisito                              |
| -------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `RECORD_CHANGED`                             | 412       | Se guardó o firmó la nota sobre una revisión que ya no es la vigente: otra pestaña o persona la cambió. **Declarado en `shared/`**: la receta y la orden lo lanzan también, y un código lo declara una sola clase                                                                                                                                                                                                               | EN-281, EN-282                         |
| `REVISION_REQUIRED`                          | 428       | Falta `If-Match` o no es una revisión (`"<n>"`). En `shared/http`, junto a quien lee la cabecera                                                                                                                                                                                                                                                                                                                                | EN-281                                 |
| `ENCOUNTER_NOT_FOUND`                        | 404       | La atención no existe o es de una sede fuera del alcance. **El mismo para ambas**: distinguirlas confirmaría atenciones ajenas a quien adivina identificadores                                                                                                                                                                                                                                                                  | EN-121                                 |
| `PATIENT_CHART_NOT_OPEN`                     | 409       | Se intentó abrir una atención de una ficha inexistente o absorbida por una fusión                                                                                                                                                                                                                                                                                                                                               | EN-001                                 |
| `ENCOUNTER_APPOINTMENT_MISMATCH`             | 422       | La cita nombrada es de otro paciente                                                                                                                                                                                                                                                                                                                                                                                            | EN-004                                 |
| `APPOINTMENT_NOT_ATTENDABLE`                 | 409       | La cita está anulada o marcada como inasistencia. **Es el reverso de `AGENDA_ENTRY_HAS_ENCOUNTER`**, que ya existe: aquélla la emite `agenda` al anular, ésta la emite este módulo al atender                                                                                                                                                                                                                                   | EN-005                                 |
| `NOTE_TEMPLATE_STALE`                        | 409       | Se publicó una plantilla sobre una versión que ya no es la última: otra persona publicó entretanto                                                                                                                                                                                                                                                                                                                              | EN-200                                 |
| `NOTE_TEMPLATE_INVALID`                      | 422       | Una versión de la plantilla de nota sin una sección del mínimo, con una del mínimo no obligatoria, con una lista de menos de dos opciones o repetidas, o con títulos repetidos                                                                                                                                                                                                                                                  | EN-201, EN-202                         |
| `ENCOUNTER_ALREADY_CLOSED`                   | 409       | Se intentó registrar contenido clínico en una atención ya cerrada                                                                                                                                                                                                                                                                                                                                                               | EN-009                                 |
| `DISCHARGE_CONDITION_REQUIRED`               | 422       | Cerrar sin condición de egreso                                                                                                                                                                                                                                                                                                                                                                                                  | EN-009                                 |
| `NOTE_SIGN_WHILE_ON_HOLD`                    | 409       | Se firma la nota que da el alta con la atención en espera: hay que reanudarla antes                                                                                                                                                                                                                                                                                                                                             | EN-317                                 |
| `PATIENT_HISTORY_OUT_OF_SCOPE`               | 403       | Se piden los antecedentes de un paciente sin cita ni atención en las sedes donde quien pide tiene el permiso. No 404: la ficha es de red                                                                                                                                                                                                                                                                                        | EN-318                                 |
| `SCREENING_PENDING`                          | 422       | Se firma la nota que da el alta con el tamizaje de violencia sin responder. No dice nada del paciente: toda atención tiene uno                                                                                                                                                                                                                                                                                                  | EN-240                                 |
| `SCREENING_LOCKED_AFTER_DISCHARGE`           | 409       | Con el alta dada se pide cambiar algo del tamizaje que no es la notificación a la autoridad, quitarla, o notificar sin tamizaje con signos. No repite ningún valor                                                                                                                                                                                                                                                              | EN-242                                 |
| `REFERRAL_REQUIRED_ON_DISCHARGE`             | 422       | Egreso `REFERRED` sin referencia emitida; o anular la última referencia de una atención que salió «referida»                                                                                                                                                                                                                                                                                                                    | EN-105                                 |
| `VISIT_CLASSIFICATION_REQUIRED`              | 422       | Se firma la nota que da el alta sin primera vez o subsecuente, o sin prevención o morbilidad, en el cuerpo de la firma —aunque la atención ya las tenga—. Por campo (`visitSequence`, `careModality`)                                                                                                                                                                                                                           | EN-313                                 |
| `REFERRAL_NOT_FOUND`                         | 404       | La referencia o la interconsulta no existe, no es de esa atención o es de otra sede                                                                                                                                                                                                                                                                                                                                             | EN-107                                 |
| `REFERRAL_ALREADY_CANCELLED`                 | 409       | Anular lo que ya está anulado                                                                                                                                                                                                                                                                                                                                                                                                   | EN-107                                 |
| `NOTE_ALREADY_SIGNED`                        | 409       | Editar una nota firmada. **Traducido por el servicio**, no por el mapa de constraints: el disparador levanta `insufficient_privilege`, que a secas saldría como 403 y diría al médico que no tiene permisos cuando lo que pasa es que la nota está firmada                                                                                                                                                                      | EN-023                                 |
| `AMENDMENT_REASON_REQUIRED`                  | 422       | Enmendar sin motivo. Se exige **en el servicio** además del DTO, por lo mismo que `CANCELLATION_REASON_REQUIRED`                                                                                                                                                                                                                                                                                                                | EN-025                                 |
| `NOTE_NOT_AMENDABLE`                         | 409       | Enmendar un borrador, una nota ya sustituida o una retractada                                                                                                                                                                                                                                                                                                                                                                   | EN-025, EN-026                         |
| `PRACTITIONER_NOT_LICENSED`                  | 403       | Firmar sin número de registro ACESS, sin su caducidad o con ella vencida (ST-002)                                                                                                                                                                                                                                                                                                                                       | EN-029                                 |
| `CONCEPT_WRONG_CATALOGUE`                    | 422       | El concepto existe y es de otro catálogo —una parroquia del DPA archivada como enfermedad, un diagnóstico registrado como procedimiento, una enfermedad CIE-10 archivada como la sustancia a la que alguien es alérgico—. **Uno solo para los tres**: lo que hay que hacer es idéntico, elegir de la lista correcta, y el mensaje nombra **cuál**. En la alergia el campo señalado es `substanceConceptId` y no `conceptId`     | EN-040, EN-050, EN-080                 |
| `PROCEDURE_NOT_FOUND`                        | 404       | El procedimiento no existe o no es de esa atención                                                                                                                                                                                                                                                                                                                                                                              | EN-244, EN-245, EN-246                 |
| `PROCEDURE_RETRACTION_REASON_REQUIRED`       | 422       | Quitar un procedimiento sin motivo, o con uno en blanco; campo `reason`                                                                                                                                                                                                                                                                                                                                                         | EN-245                                 |
| `PROCEDURE_NOT_RESTORABLE`                   | 409       | Restaurar un procedimiento que ya se restauró                                                                                                                                                                                                                                                                                                                                                                                   | EN-246                                 |
| `PROCEDURE_PERFORMED_AT_REQUIRED`            | 422       | Registrar un procedimiento tras el alta sin decir a qué hora se hizo; campo `performedAt` (D-201)                                                                                                                                                                                                                                                                                                                               | EN-247                                 |
| `PROCEDURE_PERFORMED_OUTSIDE_ENCOUNTER`      | 422       | La hora del procedimiento registrado tras el alta no cae dentro de la atención; campo `performedAt`                                                                                                                                                                                                                                                                                                                             | EN-247                                 |
| `PROCEDURE_CORRECTION_REQUIRES_SIGNATURE`    | 403       | Registrar, corregir o quitar un procedimiento de una atención con el alta sin `record:sign` en su sede (D-194.1, D-117.13)                                                                                                                                                                                                                                                                                                      | EN-247                                 |
| `CONSENT_024_REQUIRED`                       | 422       | El procedimiento exige el consentimiento 024 y no llega firmado ni con excepción                                                                                                                                                                                                                                                                                                                                                | EN-152                                 |
| `CONSENT_SIGNED_AFTER_PROCEDURE`             | 422       | La firma del 024 es posterior a la realización                                                                                                                                                                                                                                                                                                                                                                                  | EN-152                                 |
| `CONSENT_REPRESENTATIVE_REQUIRED`            | 422       | Firma, niega o revoca un representante sin nombre ni parentesco                                                                                                                                                                                                                                                                                                                                                                 | EN-152 a EN-154                        |
| `CONSENT_WITNESS_REQUIRED`                   | 422       | Negativa sin firma y sin testigo                                                                                                                                                                                                                                                                                                                                                                                                | EN-153                                 |
| `PROCEDURE_CONSENT_NOT_FOUND`                | 404       | El consentimiento no es de esa atención                                                                                                                                                                                                                                                                                                                                                                                         | EN-154                                 |
| `CONSENT_NOT_REVOCABLE`                      | 409       | Revocar una excepción, una negativa o un consentimiento ya revocado                                                                                                                                                                                                                                                                                                                                                             | EN-154                                 |
| `CONSENT_INFORMER_NOT_AT_SITE`               | 422       | Quien informó, elegido para el 024 o la negativa, no es un profesional activo de la sede de la atención; campo `informedById` (D-199.4)                                                                                                                                                                                                                                                                                         | EN-152, EN-153                         |
| `DIAGNOSIS_PRIMARY_TAKEN`                    | 409       | Segundo diagnóstico principal. Lo arbitra `encounter_diagnosis_one_primary`; el adaptador lee el rango en uso dentro de la misma transacción para que el rechazo sea una frase, así que el código llega por **las dos vías**                                                                                                                                                                                                    | EN-043                                 |
| `DIAGNOSIS_CONCEPT_NOT_IN_FORCE`             | 422       | El código CIE-10 no estaba vigente en la fecha de la atención. **Lo emite el adaptador**, no el mapeo de constraints: `trg_diagnosis_concept_in_force` levanta `integrity_constraint_violation` desde PL/pgSQL, así que el nombre del disparador nunca viaja al cliente                                                                                                                                                         | EN-042                                 |
| `VITALS_OUT_OF_RANGE`                        | 422       | Medida fuera de rango. Del mapeo de constraints: `encounter_vitals_ranges_*`, una por medida (D-058). **Por campo**, señalando cuál y diciendo el rango                                                                                                                                                                                                                                                                         | EN-062                                 |
| `VITALS_REQUIRED`                            | —         | **Retirado por EN-217 (D-132 B)**: la toma ya no se rechaza por la antropometría                                                                                                                                                                                                                                                                                                                                                | EN-063                                 |
| `ANTHROPOMETRY_PENDING`                      | 422       | Se firma la 002 (da el alta) sin la antropometría obligatoria del menor de 5 años o de la embarazada, o una corrección de la toma tras el alta la dejaría pendiente (D-134.3); nombra cada campo                                                                                                                                                                                                                                | EN-217                                 |
| `VITALS_CORRECTION_REQUIRES_SIGNATURE`       | 403       | Corregir la toma de una atención con el alta sin `record:sign` en su sede (D-134.3)                                                                                                                                                                                                                                                                                                                                             | EN-228                                 |
| `CLINICAL_NOTE_ALREADY_OPEN`                 | 409       | Abrir la nota 002 de una atención que ya tiene una (D-139.5)                                                                                                                                                                                                                                                                                                                                                                    | EN-229                                 |
| `NOTE_CONTENT_INCOMPLETE`                    | 422       | Firmar sin una sección obligatoria, o la 002 sin ningún diagnóstico en la atención (`diagnoses`), o sin diagnóstico principal (`principalDiagnosis`). Nombra lo que falta, nunca su contenido                                                                                                                                                                                                                                   | EN-020, EN-236                         |
| `BMI_IS_DERIVED`                             | 422       | Se envió el IMC en la petición                                                                                                                                                                                                                                                                                                                                                                                                  | EN-061                                 |
| `PERMISSION_DENIED`                          | 403       | Se intentó **registrar** el tamizaje sin la segunda llave: el de la guarda, sin código propio que nombre el dato. Al **leer** no se rechaza: se omite                                                                                                                                                                                                                                                                           | EN-072                                 |
| `PERMISSION_DENIED`                          | 403       | Lo mismo para el bloque de VIH, con el permiso de la guarda: **no hay** `HIV_DATA_RESTRICTED`, que nombraría el dato                                                                                                                                                                                                                                                                                                            | EN-095                                 |
| `PROGRAM_BLOCK_NOT_APPLICABLE`               | 422       | Se registró un bloque de programa que la población de la atención no alcanza —obstétrico sin embarazo, SIVAN fuera del rango de edad, la pregunta del SIVAN de otro tramo, la lactancia fuera de la mujer de 10 a 49 años o de la puérpera de tres meses, o un suplemento fuera de su población—. Lo dicen el servicio y la base (`encounter_obstetric_applies`, `encounter_nutrition_applies`, `encounter_supplement_applies`) | EN-090, EN-092, EN-096, EN-097, EN-260 |
| `CONFIRMATORY_TEST_WITHOUT_SCREENING`        | 422       | Segunda prueba de VIH, o vía de transmisión, sin primera reactiva. Lo dicen el servicio y la base (`encounter_hiv_test_confirmation_needs_reactive`)                                                                                                                                                                                                                                                                            | EN-094                                 |
| `COUNTER_REFERRAL_WITHOUT_REFERRAL`          | 422       | Contrarreferencia que no responde a una referencia o derivación viva del mismo paciente. Del mapeo de constraints: `referral_thread_coherence`                                                                                                                                                                                                                                                                                  | EN-102                                 |
| `REFERRAL_ALREADY_ANSWERED`                  | 409 / 422 | Una segunda contrarreferencia viva (`referral_one_live_response`, 409), o anular una referencia que ya tiene la suya (`referral_answered_cannot_be_cancelled`, 422). Del mapeo de constraints                                                                                                                                                                                                                                   | EN-102                                 |
| `ENCOUNTER_ALREADY_REPORTED`                 | 409       | Incluir en un envío una atención ya reportada                                                                                                                                                                                                                                                                                                                                                                                   | EN-111                                 |
| `RDACAA_FIELDS_MISSING`                      | 422       | Exportar con fichas incompletas. Nombra **los campos**, nunca a los pacientes                                                                                                                                                                                                                                                                                                                                                   | EN-115                                 |
| `ENCOUNTER_STATE_TRANSITION_INVALID`         | 409       | Transición de estado que la tabla de EN-132 no admite: reabrir una cerrada, saltarse el alta clínica, suspender una ya dada de alta. **Un solo código para todas**: el mensaje dice en qué estado está y qué se puede hacer desde ahí                                                                                                                                                                                           | EN-132                                 |
| `ENCOUNTER_HAS_LIVE_ACTS`                    | 409       | Anular una atención en curso que ya tiene receta emitida, orden con exámenes pendientes, nota firmada, certificado sin anular, referencia o interconsulta (D-103): cada papel se anula antes por su puerta, y `errors[]` los nombra uno a uno (`acts.<tipo>.<id>`, EN-218). Los borradores ya no lo impiden: se descartan con la anulación                                                                                      | EN-166, EN-218                         |
| `APPOINTMENT_ARRIVAL_NOT_RECORDED`           | 409       | Interrumpir la atención de una cita sin llegada registrada (D-099 §2)                                                                                                                                                                                                                                                                                                                                                           | EN-167                                 |
| `ENCOUNTER_HAS_OTHERS_DRAFTS`                | 409       | Interrumpir una atención con un borrador de nota de otra persona, que quedaría sin firma para siempre (D-085 §2); o anularla con una receta u orden en borrador de otro prescriptor o firmante, que es suya para emitir o descartar (M3). Un título por acto                                                                                                                                                                    | EN-167, EN-218                         |
| `ENCOUNTER_ANNULMENT_REASON_REQUIRED`        | —         | **Retirado por EN-218 (D-126.2)**: anular ya no exige motivo                                                                                                                                                                                                                                                                                                                                                                    | EN-166                                 |
| `ENCOUNTER_INTERRUPTION_REASON_REQUIRED`     | 422       | Interrumpir una atención sin motivo escrito o sin origen (D-082: sin condición de egreso, que no se exige). Se exige **en el servicio** además del DTO, por lo mismo que `AMENDMENT_REASON_REQUIRED`                                                                                                                                                                                                                            | EN-129                                 |
| `ENCOUNTER_HOLD_REASON_REQUIRED`             | 422       | Suspender una atención sin decir por qué sale el paciente. Se exige en el servicio y en la base (`encounter_on_hold_states_who_when_and_why`)                                                                                                                                                                                                                                                                                   | EN-128                                 |
| `ENCOUNTER_CLOSER_NOT_AUTHOR`                | 403       | Cierra alguien que no la abrió y no lleva `record:sign`. Con `record:sign` **no falla**: cierra dejando constancia de la sustitución                                                                                                                                                                                                                                                                                            | EN-144, EN-147                         |
| `NURSING_SCOPE_DENIED`                       | 403       | Se intentó registrar diagnóstico, procedimiento o receta con `nursing:write`. **Distinto de un 403 genérico de permiso**: dice que el acto está fuera del ámbito del título, no que falte una casilla en el rol                                                                                                                                                                                                                 | EN-142                                 |
| `CERTIFIED_SIGNATURE_REQUIRED`               | 422       | Firmar sin certificado vigente con `requireCertifiedSignature` habilitado. **No es 403**: el profesional tiene permiso para firmar; lo que falta es el certificado                                                                                                                                                                                                                                                              | EN-155                                 |
| `TRIAGE_NOT_ENABLED`                         | —         | **Retirado (D-307 §9)**: el triaje ya no es una capacidad que se enciende; vive en `agenda` (AG-193)                                                                                                                                                                                                                                                                                                                            | ~~EN-148~~, ~~EN-149~~                 |
| _(no expuesto)_                              | —         | Ninguna ruta escribe el plazo: lo rechaza la base (`site_parameter_retention_minimum`)                                                                                                                                                                                                                                                                                                                                          | EN-157                                 |
| `PATIENT_ALLERGY_NOT_FOUND`                  | 404       | Se refutó una alergia que no existe en esa ficha ni en las que absorbió. **El mismo para «no existe» y «es de otra ficha»**, por lo mismo que `ENCOUNTER_NOT_FOUND`                                                                                                                                                                                                                                                             | EN-082                                 |
| `ALLERGY_ALREADY_REFUTED`                    | 409       | Se refutó una alergia ya refutada. **No es idempotencia**: la segunda refutación reescribiría la fecha y el motivo de la primera, y quién la descartó y por qué es información clínica por derecho propio. También al **editar** una descartada: primero se reactiva (EN-225)                                                                                                                                                   | EN-082, EN-225                         |
| `REFUTATION_REASON_REQUIRED`                 | 422       | Retirado por EN-224 (D-126.2) para toda refutación **salvo** la de una alergia de criticidad alta, que lo vuelve a exigir (D-140.1). Campo `notes`                                                                                                                                                                                                                                                                              | EN-082, EN-224                         |
| `ALLERGY_REFUTED_ALONE`                      | 409       | «Descartar estas y afirmar» sobre una ficha con una alergia activa de criticidad alta: se descarta una a una (D-140.3)                                                                                                                                                                                                                                                                                                          | EN-226                                 |
| `ALLERGY_NOT_REFUTED`                        | 409       | «Reactivar» una alergia que sigue activa                                                                                                                                                                                                                                                                                                                                                                                        | EN-224                                 |
| `HISTORY_NOT_REFUTED`                        | 409       | «Reactivar» un antecedente que sigue activo                                                                                                                                                                                                                                                                                                                                                                                     | EN-224                                 |
| `NO_KNOWN_ALLERGIES_NOT_STANDING`            | 409       | «Retirar» un «sin alergias conocidas» cuando la ficha no tiene uno vigente: otro lo retiró, o una alergia registrada después ya lo dejó sin efecto                                                                                                                                                                                                                                                                              | EN-226                                 |
| `PATIENT_HISTORY_NOT_FOUND`                  | 404       | Se refutó un antecedente que no existe en esa ficha ni en las que absorbió. El mismo para las dos, por lo mismo que `PATIENT_ALLERGY_NOT_FOUND`                                                                                                                                                                                                                                                                                 | EN-085                                 |
| `HISTORY_ALREADY_REFUTED`                    | 409       | Se refutó un antecedente ya refutado, o se editó uno descartado. Lo arbitra además `trg_patient_history_append_only`                                                                                                                                                                                                                                                                                                            | EN-085, EN-225                         |
| `VITALS_HEIGHT_POSITION_REQUIRED`            | 422       | Talla sin posición, o posición sin talla. Del mapeo de constraints (`encounter_vitals_height_needs_position`), señala `heightPosition`                                                                                                                                                                                                                                                                                          | EN-064                                 |
| `CHART_HAS_ALLERGIES`                        | 409       | Se afirmó «sin alergias conocidas» sobre una ficha con alergias sin descartar. Las dos no pueden ser ciertas a la vez, y quien lee la primera deja de mirar la lista. La salida es descartarlas —desde EN-226 en el mismo paso, nombrando cada una—, que es un juicio clínico por alergia y no el efecto colateral de marcar una casilla. Lo arbitra además `trg_patient_allergy_absence_empty_chart`                           | EN-087, EN-226                         |
| `ALLERGY_INFORMANT_REQUIRED` | 422 | Quien no tiene `record:write` registró una alergia o «sin alergias conocidas» sin decir quién lo dijo, o reactivó una confirmada sin que se sepa quién lo dijo. Campo `informant` | EN-323, EN-330 |
| `ALLERGY_ALREADY_CONFIRMED` | 409 | Se confirmó una alergia o un «sin alergias conocidas» ya confirmado | EN-325 |
| `ALLERGY_INQUIRY_ALREADY_RECORDED` | 409 | «No se pudo preguntar» ya está marcado en esta atención | EN-326 |
| `ALLERGY_STATUS_KNOWN` | 409 | «No se pudo preguntar» sobre una ficha con alergias activas o «sin alergias conocidas» en pie: el estado ya se sabe | EN-326 |
| `DIAGNOSIS_NOT_FOUND`                        | 404       | El diagnóstico no es de esa atención, o ya se quitó. **El mismo para ambas**, por lo de `ENCOUNTER_NOT_FOUND`                                                                                                                                                                                                                                                                                                                   | EN-180, EN-183                         |
| `DIAGNOSIS_RETRACTION_REASON_REQUIRED`       | 422       | Quitar un diagnóstico sin motivo cuando un certificado, una receta o una orden emitidos imprimieron su código. Se exige **en el servicio** y en la base. Desde EN-213, la nota firmada y el alta ya no lo piden                                                                                                                                                                                                                 | EN-189, EN-214                         |
| `EDIT_NOT_STAMPED`                           | 422       | Una edición de algo versionado que no dice quién ni cuándo, o repite el sello anterior. La API siempre lo pone; solo lo ve un acceso directo a la base                                                                                                                                                                                                                                                                          | EN-210                                 |
| `DIAGNOSIS_LAST_AFTER_DISCHARGE`             | 409       | Quitar el último diagnóstico de una atención con el alta                                                                                                                                                                                                                                                                                                                                                                        | EN-188                                 |
| `DIAGNOSIS_EDIT_REASON_REQUIRED`             | 422       | Cambiar el código de un diagnóstico que un certificado o una receta emitidos imprimieron, sin motivo. Por campo (`reason`). Se exige en el servicio y en la base                                                                                                                                                                                                                                                                | EN-212                                 |
| `DIAGNOSIS_CORRECTION_REQUIRES_SIGNATURE`    | 403       | Corregir los diagnósticos de una atención con el alta sin `record:sign` en su sede                                                                                                                                                                                                                                                                                                                                              | EN-212                                 |
| `DIAGNOSIS_SUPPORTS_MATERNITY_REST`          | 409       | Cambiar de capítulo el último diagnóstico obstétrico de una atención con un reposo de maternidad no anulado. Se anula primero el reposo                                                                                                                                                                                                                                                                                         | EN-212                                 |
| `ENCOUNTER_ALREADY_REPORTED`                 | 409       | Corregir los diagnósticos de una atención ya reportada al RDACAA                                                                                                                                                                                                                                                                                                                                                                | EN-212, EN-213                         |
| `DIAGNOSIS_PRIMARY_REQUIRED_AFTER_DISCHARGE` | 409       | Desmarcar o quitar el principal de una atención con el alta sin que otro quede principal. Se marca otro antes (EN-183). Lo exigen el servicio y la base                                                                                                                                                                                                                                                                         | EN-183, EN-188                         |
| `DIAGNOSIS_NOT_RESTORABLE`                   | 409       | Deshacer el quitar de un diagnóstico ya recuperado, o cuyo código volvió a registrarse                                                                                                                                                                                                                                                                                                                                          | EN-213                                 |
| `DIAGNOSIS_PRINCIPAL_USE_INVALID`            | 422       | Dejar como principal un código asterisco o de causa externa (D-147.3). Llega por el mapeo de constraints (`encounter_diagnosis_principal_use`), campo `conceptId`, y está en el catálogo congelado como `DIAGNOSIS_PRIMARY_TAKEN`: es contrato público                                                                                                                                                                          | EN-235                                 |
| `DENTAL_INDEX_NOT_APPLICABLE`                | 422       | Registrar el CEO-D o el CPO-D fuera de odontología, fuera de su tramo de edad, o con la cuenta del otro índice. Lo dicen el servicio y la base                                                                                                                                                                                                                                                                                  | EN-052                                 |

`DIAGNOSIS_PRIMARY_AFTER_DISCHARGE` (EN-188, G2) se retiró con EN-212, y
`DIAGNOSIS_CITED_BY_ISSUED_DOCUMENT` (EN-182) con ORD-121.

**Los que NO entran en el catálogo congelado** son los derivados del mapeo de
PostgreSQL —`VITALS_OUT_OF_RANGE`, `COUNTER_REFERRAL_WITHOUT_REFERRAL`—: tienen
su propia tabla en `encounter.constraints.ts`, que ya es la enumeración, igual
que `PRACTITIONER_SLOT_TAKEN` en la agenda.

**Corrección (21-08-2026): `DIAGNOSIS_PRIMARY_TAKEN` y
`DIAGNOSIS_CONCEPT_NOT_IN_FORCE` SÍ entran**, y estaban fuera por un error de
lectura del mapeo. La razón es distinta en cada uno y las dos importan:

- `DIAGNOSIS_CONCEPT_NOT_IN_FORCE` **no puede llegar por el mapeo**. Su
  disparador levanta `integrity_constraint_violation` desde PL/pgSQL, así que
  PostgreSQL no emite la cláusula de la que `database-problem.ts` lee el nombre
  del constraint: llega sólo por SQLSTATE `23000`, que sale como
  `INTEGRITY_RULE_FAILED` y no le dice al médico qué código elegir. Lo emite el
  **adaptador**, con la misma pregunta hecha dentro de la misma transacción. Es
  el orden de `NOTE_ALREADY_SIGNED`: el disparador es la regla, la aplicación es
  la explicación.
- `DIAGNOSIS_PRIMARY_TAKEN` sí llega por el mapeo —el índice único parcial da su
  nombre— y **además** lo emite el adaptador, que lee el rango en uso en la
  misma transacción. Las dos vías responden el mismo código: el cliente bifurca
  una sola vez, y quien escriba por `psql` recibe la misma frase.

Ninguna de las dos deja de ser una garantía de la base por estar en el catálogo:
lo que la aplicación añade es la frase, nunca la regla.

**Ninguno de estos mensajes nombra al paciente** (EN-124). `ENCOUNTER_NOT_FOUND`
no dice de quién era la atención; `RDACAA_FIELDS_MISSING` dice «faltan la
parroquia y la etnia en 3 fichas», no cuáles.

## Notas de esquema

Las notas de esquema pendiente de este documento, agrupadas por lo que hay que
escribir: **treinta** filas —las de EN-064, EN-065, EN-085, EN-086 y EN-143
las cerró `feat/f03-preparacion`—. **Ninguna es una migración correctiva**: la
base está en fase `development` (`scripts/database-phase.mjs`), así que el bucle
es editar el SQL y `pnpm db:reset`, y varias migraciones se pueden fusionar en
una.

| Qué falta                                                                                                                                   | Dónde                                                                | Requisitos                        |
| ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------- |
| Ampliar `DiagnosisCertainty` de 2 a **4** valores                                                                                           | enum                                                                 | EN-044                            |
| Marca prevención/morbilidad **por diagnóstico**, derivada del código Z00–Z99                                                                | `encounter_diagnosis`                                                | EN-046                            |
| Sexo y rango de edad aplicables a cada código, para la coherencia clínica                                                                   | `catalog_concept.attributes`                                         | EN-040                            |
| Disparador de instantánea del procedimiento, que el diagnóstico sí tiene                                                                    | `encounter_procedure`                                                | EN-050                            |
| `CHECK (quantity >= 1)`: «se realizó cero veces» no es una actividad                                                                        | `encounter_procedure`                                                | EN-050                            |
| Retirar `tariff_amount`, que congela dinero en una tabla clínica                                                                            | `encounter_procedure`                                                | EN-051                            |
| Lugar de atención: catálogo de **13** valores en vez del enum de 2                                                                          | `encounter`, `catalog_system`                                        | EN-012                            |
| Estrategia «Médico del Barrio»                                                                                                              | `encounter`                                                          | EN-013                            |
| Anulación de la atención con motivo y autor, y disparador de inmutabilidad                                                                  | `encounter`                                                          | EN-018                            |
| CEO-D y CPO-D                                                                                                                               | tabla nueva o `encounter`                                            | EN-052                            |
| Marca de código notificable como propiedad del **concepto**                                                                                 | `catalog_concept`                                                    | EN-049                            |
| Autor del tamizaje con clave foránea y `NOT NULL`; bloque de notificación de violencia con sus tres catálogos                               | `violence_screening`                                                 | EN-074, EN-076                    |
| Permiso propio del tamizaje y del bloque VIH                                                                                                | `permission.catalogue.ts`                                            | EN-072, EN-095                    |
| ~~**Bloque obstétrico** completo y laboratorio de gestantes~~ — `encounter_obstetric` (`feat/f04-bloques-programa`)                         | tabla nueva                                                          | EN-090, EN-091                    |
| ~~**SIVAN**~~ — `encounter_nutrition`                                                                                                       | tabla nueva                                                          | EN-092                            |
| ~~**Vacunas**: catálogo, dosis, grupo de riesgo y sus reglas de coherencia~~ — `VACCINE`, `encounter_vaccination`                           | tablas y catálogo nuevos                                             | EN-093                            |
| ~~**VIH**: motivo, dos pruebas, vía de transmisión, carga viral y CD4~~ — `encounter_hiv_test`                                              | tabla nueva                                                          | EN-094                            |
| ~~Prescripción de suplementos~~ — `encounter_supplement` (`feat/f04-rdacaa-ajustes`)                                                        | tabla nueva                                                          | EN-096                            |
| ~~Grupo de riesgo por dosis~~ — `encounter_vaccination.doses[].riskGroup`, sin la columna `risk_group` (`feat/f04-rdacaa-ajustes`, D-195.8) | cambio de columna, sin relleno                                       | EN-093                            |
| Catálogos de **grupos prioritarios (14)** y **grupos vulnerables (16)** del RDACAA                                                          | `catalogSystemSchema`, `catalog_concept`, tabla nueva de vulnerables | EN-099                            |
| `REVERSE_REFERRAL` en `ReferralDirection`; anulación en `ReferralStatus`                                                                    | enums                                                                | EN-100, EN-107                    |
| Interconsulta solicitada / recibida                                                                                                         | `interconsultation`                                                  | EN-103                            |
| Registro de entrega de la historia al paciente                                                                                              | la solicitud de copia de `privacy` (D-198 §1)                        | EN-033                            |
| Motivo, autor e instante de la **suspensión** (`ON_HOLD`)                                                                                   | `encounter`                                                          | EN-128                            |
| Motivo, autor e **origen** de la interrupción —paciente o establecimiento—                                                                  | `encounter`                                                          | EN-129                            |
| **Historial de estados** con el hecho que disparó cada cambio                                                                               | tabla nueva                                                          | EN-133                            |
| **Nivel de triaje** asignado, con autor e instante                                                                                          | `agenda_triage_assignment`, en `agenda`                              | AG-193 _(sustituye a ~~EN-148~~)_ |
| Calificación de emergencia en la **atención espontánea**, la que no tiene fila de agenda                                                    | `encounter`                                                          | EN-150                            |
| **Consentimiento informado**: clasificación de riesgo de la prestación, formulario 024 atado al procedimiento, negativa y revocación        | catálogo de prestaciones, tabla nueva                                | EN-152, EN-153                    |
| Firma electrónica en la nota y **constancia de firma sin certificado**                                                                      | `clinical_note`                                                      | EN-155, EN-156                    |
| Mínimo de quince años en el `CHECK` del plazo de conservación                                                                               | `site_parameter`                                                     | EN-157                            |

**Lo que la revisión del 20-08-2026 encontró YA construido**, y por eso no lleva
nota: `encounter.status` con `encounter_status_matches_ended_at` y
`encounter_discharged_states_state_a_condition` (EN-126, EN-130),
`agenda_entry.subject_status` con sus dos `CHECK` (EN-134), `closed_by_id`,
`closed_at` y `encounter_substitute_closure_states_reason` (EN-131, EN-147), el
índice `encounter_still_open_by_practitioner` (EN-146), la calificación de
emergencia en la llegada (EN-150), y los parámetros de sede
`require_certified_signature` y `record_retention_years` (EN-155, EN-157);
`triage_enabled` se retiró con D-307 §9.

**Lo que NO falta y conviene no volver a descubrir:**

- `encounter_priority_group` **existe** y es una tabla de unión y no diez
  booleanos, por la razón que su comentario deja escrita: cuando el ministerio
  añada una categoría, la absorbe con un `INSERT`; diez booleanos exigen migración
  y dejan cada fila histórica en `false` donde lo honesto es «no se valoró». Lo
  que le falta no es la tabla: es el catálogo al que apunta (EN-099).
- `clinical_note.content` es `JsonB` validado por JSON Schema con clave
  `(form_code, form_version)`. **No hace falta una columna por sección del
  formulario 002**: la frontera está en EN-020.
- `observation_result` usa `BigInt` y no UUID, y es deliberado: es la única tabla
  clínica con recuento de filas genuinamente alto —un perfil metabólico son unas
  veinte— y sólo se lee a través de su informe.
- `service_order.pending_items` está desnormalizada y la mantiene
  `trg_service_order_item_pending`. **Existe sólo para que la lista de resultados
  pendientes pueda ser un índice parcial**, porque el predicado de un índice no
  admite subconsultas. Es de `orders`, no de este módulo, y se cita para que nadie
  la «corrija».
- El IMC es un disparador y **no** una columna generada de PostgreSQL 18: Prisma
  no modela las generadas e intentaría hacer `INSERT`, y una `VIRTUAL` no se
  indexa.

## Rutas

Todas bajo `/api/v1`. Alcance por **sede** (EN-121), a diferencia de `patients`,
que es global: una atención ocurre en un sitio.

| Método     | Ruta                                                             | Permiso                                                                      | Requisitos                                                                                                                                                    |
| ---------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`      | `/encounters`                                                    | `record:read`                                                                | EN-015, EN-098, EN-123, **EN-162**                                                                                                                            |
| `POST`     | `/encounters`                                                    | `encounter:open`                                                             | EN-001 a EN-014 _(EN-012, EN-013 opcionales, D-177.3)_, EN-017, EN-127, EN-133, EN-141                                                                        |
| `GET`      | `/encounters/:id`                                                | `record:read`                                                                | EN-063, EN-081, EN-122, EN-237                                                                                                                                |
| `GET`      | `/encounters/:id/status-history`                                 | `record:read`                                                                | **EN-133**                                                                                                                                                    |
| `GET`      | `/encounters/:id/screening`                                      | `record:read` (+ `record:protected` en la sede para verlo; sin él, `200 {}`) | **EN-072**, **EN-073**, **EN-075**                                                                                                                            |
| `PUT`      | `/encounters/:id/screening`                                      | `record:protected` + `record:write`                                          | **EN-070**, **EN-071**, **EN-074**, **EN-076**, **EN-077**                                                                                                    |
| `GET`      | `/configuration/record-retention`                                | `settings:read`                                                              | **EN-157**, **EN-158** _(ruta de `configuration`: el plazo es un parámetro de sede)_                                                                          |
| `GET`      | `/encounters/open`                                               | `record:read`                                                                | EN-146                                                                                                                                                        |
| `POST`     | `/encounters/:id/hold`                                           | `encounter:open`                                                             | EN-128                                                                                                                                                        |
| `POST`     | `/encounters/:id/resume`                                         | `encounter:open`                                                             | EN-128                                                                                                                                                        |
| `POST`     | `/encounters/for-entry/:entryId/hold`                            | `encounter:open`                                                             | **EN-239**                                                                                                                                                    |
| `POST`     | `/encounters/for-entry/:entryId/resume`                          | `encounter:open`                                                             | **EN-239**                                                                                                                                                    |
| `POST`     | `/encounters/:id/discontinue`                                    | `record:sign`                                                                | EN-129, EN-132, **EN-167**                                                                                                                                    |
| `POST`     | `/encounters/:id/enter-in-error`                                 | `record:write`                                                               | EN-018, **EN-166**                                                                                                                                            |
| ~~`POST`~~ | ~~`/encounters/:id/close`~~                                      | —                                                                            | **Retirada por D-184.1**: la atención la cierra caja al cerrar la cuenta (EN-131, BI-236)                                                                     |
| `GET`      | `/patients/:id/encounters`                                       | `record:read`                                                                | EN-015, EN-068                                                                                                                                                |
| `POST`     | `/encounters/:id/notes`                                          | `record:write`                                                               | EN-020 a EN-022                                                                                                                                               |
| `PATCH`    | `/encounters/:id/notes/:noteId`                                  | `record:write`                                                               | EN-023 (borrador)                                                                                                                                             |
| `POST`     | `/encounters/:id/notes/:noteId/sign`                             | `record:sign`                                                                | EN-027 a EN-029                                                                                                                                               |
| `POST`     | `/encounters/:id/notes/:noteId/amend`                            | `record:sign`                                                                | EN-025                                                                                                                                                        |
| `POST`     | `/encounters/:id/notes/:noteId/retract`                          | `record:sign`                                                                | EN-026                                                                                                                                                        |
| `PUT`      | `/encounters/:id/vitals`                                         | `vitals:write`                                                               | EN-060 a EN-067, EN-136, EN-142, EN-143, **EN-163**                                                                                                           |
| `GET`      | `/encounters/:id/vitals/versions`                                | `record:read`                                                                | **EN-211**                                                                                                                                                    |
| `POST`     | `/encounters/:id/vitals/start`                                   | `vitals:write`                                                               | EN-135                                                                                                                                                        |
| `POST`     | `/encounters/:id/nursing-notes`                                  | `nursing:write`                                                              | EN-142 _(formulario 120)_                                                                                                                                     |
| `POST`     | `/encounters/:id/medication-administrations`                     | `nursing:write`                                                              | EN-142 _(formulario 022)_                                                                                                                                     |
| ~~`PUT`~~  | ~~`/encounters/:id/triage`~~                                     | —                                                                            | Retirada (D-307 §9): `POST /agenda/sites/:siteId/entries/:entryId/triage`, `agenda:triage` (AG-193)                                                           |
| `POST`     | `/encounters/:id/diagnoses`                                      | `record:write` _(tras el alta, además `record:sign`)_                        | EN-040 a EN-049, **EN-215**                                                                                                                                   |
| `GET`      | `/encounters/:id/diagnoses`                                      | `record:read`                                                                | EN-043, EN-046, EN-047                                                                                                                                        |
| `POST`     | `/encounters/:id/procedures`                                     | `record:write` _(tras el alta, además `record:sign`)_                        | EN-050, EN-151, **EN-152** _(con su consentimiento o su excepción)_, **EN-247**, EN-248                                                                       |
| `GET`      | `/encounters/:id/procedures`                                     | `record:read`                                                                | EN-050, **EN-245** _(con los quitados aparte)_, **EN-152** a **EN-154** _(consentimiento, negativas y revocación)_                                            |
| `PATCH`    | `/encounters/:id/procedures/:procedureId`                        | `record:write` _(tras el alta, además `record:sign`)_                        | **EN-244**, **EN-247**, EN-248                                                                                                                                |
| `GET`      | `/encounters/:id/procedures/:procedureId/versions`               | `record:read`                                                                | **EN-244**                                                                                                                                                    |
| `POST`     | `/encounters/:id/procedures/:procedureId/retract`                | `record:write` _(tras el alta, además `record:sign`)_                        | **EN-245**, **EN-247**, EN-248                                                                                                                                |
| `POST`     | `/encounters/:id/procedures/:procedureId/restore`                | `record:write`                                                               | **EN-246**, EN-248                                                                                                                                            |
| `GET`      | `/encounters/:id/procedure-consent-requirement?conceptId=`       | `record:read`                                                                | **EN-152**                                                                                                                                                    |
| `POST`     | `/encounters/:id/procedure-refusals`                             | `record:write`                                                               | **EN-153** _(con quién informó, D-199.4)_                                                                                                                     |
| `POST`     | `/encounters/:id/procedure-consents/:consentId/revoke`           | `record:write`                                                               | **EN-154**                                                                                                                                                    |
| `GET`      | `/patients/:id/allergies`                                        | `record:read`                                                                | EN-080 a EN-083, **EN-087**                                                                                                                                   |
| `POST`     | `/patients/:id/allergies`                                        | `background:write`                                                           | EN-080, EN-086, **EN-164**                                                                                                                                    |
| `POST`     | `/patients/:id/allergies/none-known`                             | `background:write`                                                           | EN-087, **EN-164**                                                                                                                                            |
| `POST`     | `/patients/:id/allergies/:allergyId/refute`                      | `record:write`                                                               | EN-082, EN-086, **EN-224**                                                                                                                                    |
| `POST`     | `/patients/:id/allergies/:allergyId/reactivate`                  | `background:write`                                                           | **EN-224**, **EN-330**                                                                                                                                        |
| `PATCH`    | `/patients/:id/allergies/:allergyId`                             | `record:write`                                                               | **EN-225**                                                                                                                                                    |
| `GET`      | `/patients/:id/allergies/:allergyId/versions`                    | `record:read`                                                                | **EN-225**                                                                                                                                                    |
| `POST`     | `/patients/:id/allergies/none-known/refuting-active`             | `record:write`                                                               | **EN-226**                                                                                                                                                    |
| `POST`     | `/patients/:id/allergies/none-known/retract`                     | `background:write`                                                           | **EN-226**                                                                                                                                                    |
| `POST` | `/patients/:id/allergies/:allergyId/confirm` | `record:write` | **EN-325** |
| `POST` | `/patients/:id/allergies/none-known/confirm` | `record:write` | **EN-325** |
| `POST` | `/encounters/:id/allergy-inquiry/unascertained` | `background:write` | **EN-326** |
| `GET`      | `/patients/:id/history`                                          | `record:read`                                                                | **EN-085**                                                                                                                                                    |
| `GET`      | `/patients/:id/vitals`                                           | `record:read`                                                                | **EN-269** a **EN-272**                                                                                                                                       |
| `POST`     | `/patients/:id/history`                                          | `background:write`                                                           | **EN-085**, EN-164                                                                                                                                            |
| `POST`     | `/patients/:id/history/:historyId/refute`                        | `record:write`                                                               | **EN-085**, EN-164, **EN-224**                                                                                                                                |
| `POST`     | `/patients/:id/history/:historyId/reactivate`                    | `background:write`                                                           | **EN-224**                                                                                                                                                    |
| `PATCH`    | `/patients/:id/history/:historyId`                               | `record:write`                                                               | **EN-225**                                                                                                                                                    |
| `GET`      | `/patients/:id/history/:historyId/versions`                      | `record:read`                                                                | **EN-225**                                                                                                                                                    |
| `GET`      | `/encounters/:id/chart-summary`                                  | `record:read`                                                                | EN-159 a EN-161                                                                                                                                               |
| `GET`      | `/encounters/:id/programs`                                       | `record:read`                                                                | **EN-090**, **EN-092**, **EN-093**, **EN-096**, **EN-097**, **EN-260**, **EN-262**                                                                            |
| `PUT`      | `/encounters/:id/programs/obstetric`                             | `record:write`                                                               | **EN-090**, **EN-091**, **EN-249**                                                                                                                            |
| `PUT`      | `/encounters/:id/programs/nutrition`                             | `vitals:write` _(médico y enfermería, como la toma, D-195.5)_                | **EN-092**, **EN-249**, **EN-260**                                                                                                                            |
| `PUT`      | `/encounters/:id/programs/vaccination`                           | `vitals:write` _(D-195.5)_                                                   | **EN-093**, **EN-249**, **EN-261**                                                                                                                            |
| `PUT`      | `/encounters/:id/programs/supplements`                           | `record:write` _(quien prescribe)_                                           | **EN-096**, **EN-249**                                                                                                                                        |
| `GET`      | `/encounters/:id/programs/restricted`                            | `record:read` (+ `record:protected` en la sede para verlo; sin él, `200 {}`) | **EN-094**, **EN-095**, **EN-098**                                                                                                                            |
| `PUT`      | `/encounters/:id/programs/restricted`                            | `record:protected` + `record:write`                                          | **EN-094**, **EN-095**, **EN-249**                                                                                                                            |
| `GET`      | `/encounters/:id/referrals`                                      | `record:read`                                                                | EN-100 a EN-103 _(lo de la atención y las referencias del paciente que aún pueden responderse)_                                                               |
| `POST`     | `/encounters/:id/referrals`                                      | `record:sign`                                                                | EN-100 a EN-102, EN-104, EN-106                                                                                                                               |
| `POST`     | `/encounters/:id/referrals/:referralId/cancel`                   | `record:sign`                                                                | EN-105, EN-107                                                                                                                                                |
| `POST`     | `/encounters/:id/interconsultations`                             | `record:write`                                                               | EN-103, EN-104, EN-106                                                                                                                                        |
| `POST`     | `/encounters/:id/interconsultations/:interconsultationId/cancel` | `record:write`                                                               | EN-107                                                                                                                                                        |
| `GET`      | `/documents/clinical-forms/:noteId`                              | `record:read`                                                                | EN-243                                                                                                                                                        |
| `POST`     | `/encounters/:id/procedures/:procedureId/consent`                | `record:write`                                                               | EN-152 _(formulario 024)_                                                                                                                                     |
| `POST`     | `/encounters/:id/procedures/:procedureId/consent/refusal`        | `record:write`                                                               | EN-153                                                                                                                                                        |
| `POST`     | `/encounters/:id/consents/:consentId/revoke`                     | `record:write`                                                               | EN-154                                                                                                                                                        |
| `GET`      | `/reports/rdacaa`                                                | `audit:read` _(por decidir)_                                                 | EN-110, EN-115                                                                                                                                                |
| `POST`     | `/reports/rdacaa/submissions`                                    | `audit:read` _(por decidir)_                                                 | EN-111                                                                                                                                                        |
| `POST`     | `/encounters/:id/diagnoses/:diagnosisId/retract`                 | `record:write` _(tras el alta, además `record:sign`)_                        | EN-180, EN-182, EN-188, EN-189, **EN-213**, **EN-214** _(la lista sirve `printedOnOrder`, ORD-121)_                                                           |
| `POST`     | `/encounters/:id/diagnoses/:diagnosisId/restore`                 | `record:write`                                                               | **EN-213**                                                                                                                                                    |
| `POST`     | `/encounters/:id/diagnoses/:diagnosisId/primary`                 | `record:write` _(tras el alta, además `record:sign`)_                        | EN-182, EN-183, EN-188, **EN-212**                                                                                                                            |
| `PATCH`    | `/encounters/:id/diagnoses/:diagnosisId`                         | `record:write` _(tras el alta, además `record:sign`)_                        | **EN-212**                                                                                                                                                    |
| `GET`      | `/encounters/:id/diagnoses/:diagnosisId/versions`                | `record:read`                                                                | **EN-212**                                                                                                                                                    |
| `GET`      | `/encounters/:id/diagnoses/occurrence-proposal`                  | `record:read`                                                                | EN-184                                                                                                                                                        |
| `GET`      | `/encounters/visit-sequence-proposal`                            | `record:read`                                                                | EN-185 _(lleva el diagnóstico principal de una atención anterior)_                                                                                            |
| `PATCH`    | `/encounters/:id`                                                | `record:write` _(tras el alta, además `record:sign`)_                        | EN-187, **EN-215**, **EN-012**, **EN-013** _(modalidad, primera vez o subsecuente, lugar de atención y Médico del Barrio; sustituye a `PUT …/care-modality`)_ |

**Las tres rutas de alergias son las únicas de alcance `'global'`, y es
deliberado.** Una atención ocurre en una sede; el sistema inmunitario de una
persona no. No hay nada que un manejador pueda estrechar, así que declararlo
`'query'` sería prometer un filtro que nadie aplica. Lo que sigue acotando a
quien llama es el permiso: `record:read` y `record:write` no los lleva recepción.

**Los signos vitales van por `PUT` y no por `POST`**: hay como máximo una toma
por atención (EN-067), así que la operación es idempotente y repetirla no crea una
segunda fila. Lo mismo con los bloques de programa, que son uno-a-uno con la
atención. Los diagnósticos y los procedimientos sí son `POST`: son varios.

**Firmar, enmendar y retractar son rutas propias y no `PATCH` del estado**, por
lo mismo que `POST …/merge/undo` en `patients`: son actos clínicos con autor,
instante y —dos de los tres— motivo obligatorio propio, no cambios de un campo. Y
las tres exigen `record:sign`, que `ENFERMERIA` no lleva.

**Y por la misma razón el estado no tiene ruta propia salvo en tres casos.**
`DISCHARGED` y las tres fases de avance **no se piden**: las produce firmar la
nota, abrir la toma de signos, guardarlos y abrir la nota (EN-135 a EN-139). Sólo
tienen ruta los cambios que **no** se derivan de documentar nada porque son
hechos externos —suspender, reanudar, interrumpir, anular— y el cierre de la
cuenta, que es un hecho de caja. Una ruta `PATCH /encounters/:id/status` sería exactamente la
casilla que EN-134 prohíbe.

**`POST /encounters` pasa a exigir `encounter:open` y no `record:write`**
(EN-141). Es lo que desbloquea EN-066: con `record:write`, `ENFERMERIA` no podía
abrir la atención donde colgar los signos que toma **antes** de que el médico
entre. Abrir no autoriza a escribir en la historia, y el reparto de fábrica ya
está en `default-roles.ts` para `RECEPCION`, `ENFERMERIA` y `MEDICO`.

**Las rutas de enfermería exigen `nursing:write` y no `record:write`** (EN-142):
formularios 020, 120 y 022. `nursing:write` **no** aparece en ninguna ruta de
diagnósticos, procedimientos, recetas ni firma de la nota de consulta, y esa
ausencia es el requisito: es la separación de funciones de la LOS art. 198 hecha
tabla de rutas.

**El permiso de la exportación está por decidir** y se marca como tal en lugar de
elegirlo aquí: `audit:read` es lo más cercano que existe, pero exportar al
ministerio no es auditar. Va con la pregunta abierta de EN-112.

## Trazabilidad

Toda prueba que cubra un requisito lo nombra en su título:

```ts
it('EN-042 refuses a diagnosis whose CIE-10 code expired before the encounter', …)
```

`spec-traceability.spec.ts` lee este archivo y los títulos de las pruebas. En
`borrador` sólo comprueba que el documento esté bien formado y que ninguna prueba
cite un ID inexistente; el día que pase a `vigente`, **cada `EN-###` necesita su
prueba o el CI falla**.

| Requisitos                                                     | Nivel de prueba obligatorio                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EN-004, EN-008, EN-010, EN-041, EN-042, EN-043, EN-061, EN-062 | **Integración contra PostgreSQL real.** Son disparadores, `CHECK` e índices parciales: un doble que devuelve lo que le pedimos no demuestra que existan. Regla de `CLAUDE.md` §5, sin excepción por comodidad                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| EN-008                                                         | Además, **unitario con el huso alterado**, como `clinical-date-timezone.spec.ts`: la misma atención bajo `UTC` y bajo `Asia/Tokyo` da el mismo `age_days`. Es el defecto real que originó REQ-160                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| EN-005                                                         | **Concurrencia contra PostgreSQL real**, afirmando **quién gana**: anular y atender a la vez, exactamente un ganador. «Al menos una falla» no es la aserción; dos ganadores es el fallo que se busca                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| EN-023, EN-024, EN-030                                         | **Integración**, atacando la base directamente: `UPDATE` del contenido de una nota firmada, segunda versión vigente en la misma cadena, `DELETE` y `TRUNCATE`. Las cuatro tienen que fallar, y la de `TRUNCATE` es la que un `DELETE` por fila no cubre                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| EN-025, EN-026, EN-027                                         | Contrato HTTP + integración: la enmienda deja legible la versión anterior, la retractada no desaparece, y el hash se recalcula y coincide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| EN-006, EN-007, EN-045                                         | **Unitario de dominio**: dos atenciones el mismo día existen las dos; primera vez / subsecuente **no** se deriva del historial; y el caso del esquema —diabetes de primera vez en una visita subsecuente por hipertensión—                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| EN-046, EN-048                                                 | Unitario de dominio: la clasificación prevención/morbilidad se deriva del rango `Z00`–`Z99` y **no** de lo que teclee nadie, con los códigos adaptados de cinco caracteres entre los casos                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| EN-180, EN-181, EN-182                                         | **Integración contra PostgreSQL real**, con control positivo: el `DELETE` sin archivo se rechaza y con archivo pasa; el archivo no admite `UPDATE` ni `DELETE`; un motivo en blanco no es motivo; con una receta o una orden emitidas (exámenes vivos incluidos) se reordena y se quita —con el motivo de lo que imprimieron— y el papel sigue diciendo lo que emitió. Y **contar filas**: quitar no borra nada de la historia                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-188, EN-189                                                 | **Integración contra PostgreSQL real**, con control positivo: con el alta se quita sin motivo y el último no; con un certificado emitido —vigente o anulado— que imprimió el código, sin motivo se rechaza y con un certificado que imprimió otro código pasa. HTTP: quitar y cambiar el principal con el alta responden; interrumpida responde `ENCOUNTER_ALREADY_CLOSED`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| EN-183                                                         | Integración: el principal cambia y el anterior pasa a un rango libre en una transacción; `encounter_diagnosis_one_primary` sigue sin admitir dos; con el alta la base no deja sin principal —ni rango ni `DELETE`— y sí el cambio de los dos rangos en una transacción. HTTP: desmarcar y quitar el principal tras el alta responden 409, y marcar otro primero deja quitarlo                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| EN-213, EN-214                                                 | **Integración contra PostgreSQL real**, con control positivo: con nota firmada y con el alta se quita sin motivo; con una receta emitida —vigente o anulada— que imprimió el código, sin motivo no y con otra receta sí; el último obstétrico de un reposo de maternidad no anulado no, y anulado sí; reportada no; el archivo se marca recuperado una vez, hacia ese diagnóstico, y nada más de él cambia. HTTP: deshacer devuelve el diagnóstico y deja de figurar entre los quitados, dos veces no, un principal ocupado lo deja detrás, sólo en la atención viva; `printedOnPrescription`; `record:sign` tras el alta                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| EN-212                                                         | **Integración contra PostgreSQL real**, con control positivo: sin sello no se edita y con sello sí, y la fila anterior está en `record_version`; el código editado es el de su concepto y regía ese día; tras el alta el principal cambia; con un certificado o una receta que imprimieron el código, sin motivo no y con motivo sí, y la condición sin motivo; reportada no; el reposo de maternidad no anulado no deja sacar del capítulo y sí dentro de él, y anulado sí. HTTP: la edición, las versiones con su motivo, `record:sign` y la licencia tras el alta, y los cuatro códigos                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| EN-217                                                         | **Integración contra PostgreSQL real**, con control positivo: la toma sin la antropometría se guarda y la firma de la 002 con alta no; tras el alta, corregir la temperatura conservando las medidas entra y dejar sin peso se rechaza, en el adaptador (`ANTHROPOMETRY_PENDING` por campo) y en la base (`trg_encounter_vitals_anthropometry_after_discharge`), con la toma intacta. HTTP: el 422 con su título de corrección                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-224, EN-225, EN-226                                         | **Integración contra PostgreSQL real**, con control positivo: refutar sin motivo entra y a medias o en blanco no; reactivar deja la refutación en `record_version`; editar con sello entra y sin sello, cambiando el paciente o el autor, o borrando, no; la comprobación al recetar lee la versión vigente; dos ediciones a la vez se aplican las dos con dos versiones; «descartar estas y afirmar» es todo o nada; retirar una vez, sin borrar. Por su nombre y con el camino que sólo para ese objeto: `patient_allergy_guard` (editar una descartada, descartar y editar a la vez, reescribir el descarte), `patient_allergy_refutation_is_coherent` y `patient_allergy_absence_retraction_is_whole`. D-140: la de criticidad alta sin motivo no se descarta y no entra en el bloque; editar sin concepto lo conserva; dos pasos en bloque simultáneos con las alergias en orden inverso terminan los dos sin interbloqueo y el segundo no descarta ninguna. HTTP: los permisos con sesión real, los 409 nuevos, `UNKNOWN_FIELD`, el parentesco y las versiones |
| EN-184, EN-185                                                 | Integración contra la base con fichas fusionadas y una atención anulada, con el reloj inyectado: la categoría cuenta, la anulada no, la absorbida sí; y **una** fila de bitácora por propuesta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-063, EN-090, EN-092, EN-096, EN-097                         | Unitario de dominio **con la edad congelada de la atención**, no con la de hoy: los cuatro son condiciones por población y todos caducan si se evalúan contra la fecha actual. Es el mismo razonamiento que PA-005 dejó escrito                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-072, EN-073, EN-095, EN-098                                 | **Seguridad dirigida, con sesión real.** Sin la llave el dato **se omite** y no hay 403; con ella se ve y deja **una** fila de bitácora; y no viaja en ningún listado bajo ninguna combinación de permisos, afirmado sobre la respuesta. Con sesión de verdad y no con un doble con los permisos puestos a mano — el defecto de AG-111 fue exactamente eso                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| EN-017, EN-075, EN-122, EN-123                                 | Seguridad dirigida: **contar filas** de bitácora. Abrir deja una; listar cincuenta atenciones deja cero; un 404 no deja ninguna                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-015, EN-068                                                 | Integración contra PostgreSQL real: tras fusionar A→B, la historia leída desde B **incluye las atenciones de A**, y `patient-chart-scope.spec.ts` caza la lectura por `patient_id` desnudo. Un doble no puede demostrarlo: depende de que el enlace se recorra en la base                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| EN-162                                                         | Integración contra PostgreSQL real: la página y el `total` salen del **mismo predicado** —hay una atención de otra sede que ni cuenta ni aparece—, y tres páginas seguidas no repiten ni pierden ninguna. Contrato HTTP: el defecto es la primera página, `pageSize` por encima del tope es 422, y la página **sigue sin llevar contenido clínico**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| EN-020, EN-021                                                 | Contrato HTTP + unitario: el JSON Schema del formulario 002 rechaza una nota sin motivo de consulta, y el código de formulario viaja como dato                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-244, EN-245, EN-246                                         | **Integración contra PostgreSQL real**, con control positivo: sin sello no se edita y con sello sí, y la fila anterior está en `record_version`; el `DELETE` sin archivo se rechaza y con archivo pasa; un archivo que no es la fila viva, nacido restaurado o con motivo en blanco no entra; el archivo se marca restaurado una vez, hacia ese procedimiento, y nada más de él cambia ni se borra; y **contar filas**: quitar no borra nada. HTTP: editar, versiones, quitar con y sin motivo, restaurar dos veces, y `ENCOUNTER_ALREADY_CLOSED` tras el alta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-237                                                         | **Integración contra PostgreSQL real con la fusión de verdad** (`PatientMergeService`), con control positivo: tras fusionar la ficha de una atención abierta, su apertura, su resumen y la instantánea al firmar leen la alergia, el antecedente y la atención anterior de la superviviente, y `mergedInto` lleva su número; sin fusión no leen nada de la otra ficha y `mergedInto` es `null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-238                                                         | Unitario de la pantalla (la ficha vigente de una atención; el rechazo con la sustancia) y **recorrido F-04** con la fusión hecha por la API a mitad de consulta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-016, EN-081                                                 | Contrato HTTP: la respuesta de la cita lleva el booleano y **no** el identificador de la atención; la apertura de atención lleva las alergias activas sin pedirlas aparte                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| EN-029                                                         | Integración: un profesional con registro ACESS vencido **ayer**, o sin fecha de caducidad, no puede firmar hoy, sin que nadie haya tocado su fila                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| EN-082, EN-086, EN-107, EN-018                                 | Integración: **contar filas** tras refutar, anular y cerrar. Que algo no se borre sólo se demuestra contando                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| EN-087                                                         | **Integración contra PostgreSQL real.** Lo garantiza la base y sólo la base: el disparador de inmutabilidad —`UPDATE`, `DELETE` y `TRUNCATE`, y el de `TRUNCATE` no lo cubre un `DELETE` por fila—, el que rechaza la afirmación sobre una ficha con alergias **incluidas las de la ficha absorbida**, y la regla de que una alergia posterior deja de servirla aunque después se refute. Un doble devuelve lo que se le pida y no demuestra ninguna de las tres                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| EN-100 a EN-106                                                | Contrato HTTP + integración: la contrarreferencia apunta a su referencia, una segunda respuesta se rechaza, y el egreso `REFERRED` sin referencia también                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| EN-110, EN-111, EN-113, EN-114                                 | Integración: recomponer la fila de una atención de hace un año tras cambiar la fecha de nacimiento del paciente y recargar el catálogo CIE-10, y comprobar que **es idéntica**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-120, EN-121, EN-124, EN-125                                 | Contrato HTTP + `route-authorisation.spec.ts` sobre las rutas que NestJS registró de verdad, y una prueba dirigida que afirma que **ningún** mensaje de error de este módulo contiene nombre, documento ni código CIE-10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| EN-126, EN-132                                                 | **Unitario de dominio exhaustivo sobre la máquina de estados**: las seis transiciones de la tabla de EN-132 se admiten y **todas las demás combinaciones se rechazan**, generadas del producto de los cinco estados. Enumerar sólo las que se recuerdan es cómo se cuela la reapertura de una atención cerrada                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-128, EN-129, EN-131                                         | Contrato HTTP + integración: suspender y reanudar **no** crea una segunda atención (contar filas de `encounter`); interrumpir sin motivo, sin origen o sin condición de egreso falla; y una `COMPLETED` rechaza todo cambio posterior                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| EN-130                                                         | Contrato HTTP: MIENTRAS la atención está `DISCHARGED` el cobro, la factura y el agendado de la próxima cita **siguen admitiéndose**, y registrar contenido clínico nuevo se rechaza salvo por enmienda. Es la prueba que demuestra que los dos estados no son uno                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| EN-133, EN-134 a EN-139                                        | **Integración contra PostgreSQL real, contando filas del historial**: recorrer una atención entera —abrir, tomar signos, guardarlos, abrir la nota, firmarla, cerrar la cuenta— y comprobar que cada estado tiene su fila con **el hecho que lo disparó**, y que ninguna ruta admite fijar el estado directamente                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| EN-141, EN-142                                                 | **Seguridad dirigida con sesión real**, no con un doble: una sesión de `ENFERMERIA` abre la atención y escribe los formularios 020, 120 y 022, y **falla** al registrar un diagnóstico, un procedimiento o una receta con `NURSING_SCOPE_DENIED`. El defecto de AG-111 fue confiar en un doble con los permisos puestos a mano                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-143                                                         | Integración: los signos guardados por enfermería llevan **su** autor, y firmar el formulario 002 con la sesión del médico **no lo sobrescribe**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-064, EN-065                                                 | **Integración contra PostgreSQL real, con control positivo**: la base rechaza talla sin posición y hemoglobina 115, y acepta la toma buena en la misma prueba                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| EN-165                                                         | **Integración contra PostgreSQL real, con control positivo**: 10,9 medida y 12,4 corregida se rechaza señalando la corregida y no guarda nada; 12,4/12,4 y 12,4/10,9 se aceptan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-085                                                         | **Integración contra PostgreSQL real**: el antecedente reaparece en la atención siguiente y desde la ficha que absorbió la suya; refutarlo no borra (contar filas); `DELETE`, `TRUNCATE` y reescribir la descripción fallan atacando la base                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| EN-163, EN-164                                                 | Contrato HTTP con sesión real: enfermería guarda el motivo con los signos y registra alergia, afirmación y antecedente; **falla** al refutar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| EN-144, EN-145, EN-147                                         | Integración y **observación**: cierra quien abrió; otro con `record:sign` cierra dejando la constancia de sustitución; otro sin él falla; y una atención abierta hace cuarenta días **sigue abierta**, porque no existe ningún proceso que la cierre                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ~~EN-148~~, ~~EN-149~~                                         | Retirados (D-307 §9). Era: contrato HTTP con la capacidad **apagada** —que es el defecto—: la ruta de triaje responde `TRIAGE_NOT_ENABLED` y **ninguna respuesta del módulo lleva nivel de triaje**, afirmado sobre el cuerpo. Con la capacidad encendida, el nivel se registra con su autor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| EN-235                                                         | **Integración contra PostgreSQL real, con control positivo**: un asterisco y una causa externa no entran como rango 1 ni por `INSERT` ni por `UPDATE` de rango o de concepto, y como rango 2 sí; un código `PRINCIPAL` sí; un concepto sin `use` sí. HTTP: registrar, editar el código y marcar principal responden `DIAGNOSIS_PRINCIPAL_USE_INVALID` con la frase, y deshacer devuelve el asterisco detrás                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| EN-236                                                         | **Integración contra PostgreSQL real, con control positivo**: la base rechaza firmar la 002 que da el alta con diagnósticos y ninguno de rango 1, y la firma con el principal; también con un rango 1 que el catálogo reclasificó como asterisco o causa externa, y la firma vuelto a `PRINCIPAL`; firmar los borradores de una interrupción no lo exige. HTTP: `NOTE_CONTENT_INCOMPLETE` en `principalDiagnosis`, sin firmar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| EN-240, EN-241, EN-242                                         | **Integración contra PostgreSQL real, con control positivo**: la base rechaza firmar la 002 que da el alta sin tamizaje y la firma con «No se aplicó», e interrumpir no lo pide; el relleno de D-186 cierra la atención de alta con cuenta facturada y liquidada —autor e instante de la cuenta, paciente fuera, fila del historial— y no toca la de cuenta abierta, en cero sin motivo ni con orden en borrador; tras el alta la base admite sólo completar la notificación —archivada la anterior, con quién y cuándo— y rechaza cambiar el resultado, quitarla o un tamizaje nuevo. HTTP: las dos llaves y `SCREENING_LOCKED_AFTER_DISCHARGE`                                                                                                                                                                                                                                                                                                                                                                                                                     |
| EN-052                                                         | **Integración contra PostgreSQL real, con control positivo**: la base rechaza el CEO-D a los 11 años y a los 6 meses, `extraídos` en el CPO-D, `perdidos` en el CEO-D y una cuenta por encima de los dientes que hay, y acepta las dos buenas; corregir deja la anterior en `record_version`. HTTP: fuera de odontología `DENTAL_INDEX_NOT_APPLICABLE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| EN-151, EN-152, EN-153, EN-154                                 | Contrato HTTP: un procedimiento de riesgo mínimo se registra **sin consentimiento alguno**; uno de riesgo mayor sin 024 se rechaza; la negativa **no cierra** la atención; y revocar deja el consentimiento anterior legible (contar filas)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| EN-155, EN-156                                                 | Integración con el parámetro en sus dos posiciones: encendido, firmar sin certificado vigente falla; apagado, la nota se firma **y la constancia de que no lleva certificado viaja en la nota**, no en la pantalla                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| EN-157, EN-158                                                 | Unitario + integración: configurar catorce años se rechaza; y **contar filas** después de vencer el plazo sobre datos de prueba envejecidos — no se borra ninguna                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| EN-285, EN-286                                                 | Unitario del interceptor (publica tras responder bien, nada si falla, nada en lecturas ni en el borrador) y de las rutas (cada anuncio lleva su parámetro en la URL; tamizaje y VIH sin anuncio) + **integración contra PostgreSQL real, con control positivo**: la sede de una atención y de su receta; las sedes de una ficha con atención abierta o retenida y cita de hoy, y no la de una atención anulada, ni una cita de ayer, de mañana, anulada o perdida; por HTTP, la sede B no oye lo de A                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| EN-287                                                         | Unitario del composable (aviso de su sede relee, de otra no, tamizaje y VIH no, una ráfaga es una lectura, pestaña oculta no pide) y de la enmienda (una relectura igual no la borra) + **recorrido F-04 con dos contextos**: con el autoguardado retenido, una alergia de otra sesión llega a la cabecera y la nota sin guardar sigue; enfermería guarda signos y la consulta los muestra sin recargar                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| EN-317                                                         | **Integración contra PostgreSQL real** (`encounter-http.spec.ts`), con control positivo: en espera la firma del 002 responde 409 `NOTE_SIGN_WHILE_ON_HOLD`, la nota sigue en `DRAFT` y la atención `ON_HOLD` sin `ended_at`; reanudada, la misma firma da el alta y caja oye un solo aviso. Unitario del servicio (la 005 sigue firmándose en espera) y del contrato del error. En `clinica-web`, unitario de la Nota, la barra de cierre y el diálogo de firma                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-318                                                         | **Integración contra PostgreSQL real, por HTTP** (`patient-history-scope-http.spec.ts`), dos sedes y control positivo: sin cita ni atención en Norte, las seis rutas responden 403 sin fila `READ`; con una cita en Norte —o en la ficha que la superviviente absorbió— el mismo médico lee; con el permiso en toda la clínica, no se filtra; las alergias se sirven. Unitario del servicio. En `clinica-web`, unitario de la sección de antecedentes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| EN-321 | **Integración contra PostgreSQL por HTTP** (`patient-history-scope-http.spec.ts`): un paciente que no existe da 404 `PATIENT_HISTORY_NOT_FOUND` en descartar, corregir, reactivar y versiones, sin ninguna fila en `access_audit`; control positivo: la ficha real fuera de alcance sigue dando 403 con su fila `READ_DENIED`. Unitario del servicio |
| EN-322 | En `clinica-web`, unitario del composable y de la sección de antecedentes: tras el 403 no se pide otra vez al volver la pestaña visible ni al invalidar la rama; otro paciente sí se pide; control positivo: un 500 sí se relee por foco |
| EN-319                                                         | **Integración contra PostgreSQL real, con control positivo por camino**: un disparador de prueba rechaza la fila de bitácora del tipo del recurso y la escritura clínica no queda; sin él, quedan la escritura y su fila (`patient-history.spec.ts` y las de cada módulo). Unitario de los servicios: el sello viaja con la escritura y no por el registrador que falla abierto                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| EN-307                                                         | Unitario del interceptor: una escritura que anuncia responde con `X-Live-Announces: encounter` (`encounter, agenda` la ficha); una lectura, el borrador (`null`) y una escritura con parámetro que no es uuid, sin ella; publica cuando la respuesta ya salió (`close`), no antes. Unitario de `configureApp`: `exposedHeaders` la incluye                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| EN-308                                                         | Unitario en `clinica-web` del cliente (la cabecera anota el guardado propio) y de `useEncounterLiveRefresh` (el primer aviso tras el guardado no relee, el segundo sí, a los 3 s ya no descuenta, `resync` relee siempre, un guardado sin cabecera no descuenta, el eco que llega antes que su respuesta se empareja y el aviso ajeno siguiente relee) + recorrido `f04-completar-nota` (una sola revisión al detener)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| EN-290 a EN-298                                                | Unitario de cada pieza en `clinica-web` (variantes de `Badge`, resumen de propuestas, barra de cierre, pestañas, «Más acciones», pie de la nota, propuesta de diagnóstico, tarjetas de signos y evolución) + guardián del estándar (un solo `default` visible) + **recorrido F-04** a 1440, 1024 y 390, claro y oscuro                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| EN-310, EN-311                                                 | Unitario de `classifyVital` en `clinica-web` en cada borde (89/90 y 84/85 % con 2 500 m; 91/92 con 2 499 m; sin altitud y fuera de la sede = nivel del mar; sistólica 80/81 y 90/91; la nota de la sistólica baja sin ESH) + `VitalsCard` (nota con la altitud) + `evolution.spec.ts` (cada toma con su sede y su lugar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| EN-312                                                         | Integración: `GET /encounters/:id` y la evolución de signos devuelven la altitud de la sede, y `null` sin ella                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| EN-300, EN-301, EN-302                                         | Unitario de `classifyVital` en `clinica-web` en cada borde de D-305 (24,99/25, 29,99/30, 139/140, 89/90, 179/180, 109/110, 90/91 sistólica, 91/92 saturación, 35,0/35,1 °C…), menor de 18 y edad desconocida sin etiqueta, rojo y ámbar de un signo nunca con las mismas palabras + componente `VitalsCard` (texto, tono y nota visible) + recorrido F-04: adulto con captura y menor de 17 con la edad de la atención, sin etiqueta                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| EN-323, EN-325, EN-326 | **Integración contra PostgreSQL real, con control positivo**: la base rechaza una alergia o un «sin alergias» sin confirmar sin `informant`, una confirmada sin confirmador, volver a «sin confirmar», confirmar dos veces y cambiar algo más al confirmar; confirmar una vez pasa y deja la versión anterior en `record_version`. Por HTTP: enfermería guarda sin confirmar y el médico confirmado; «no se pudo preguntar» una vez y nunca sobre una ficha con estado. Unitario de los servicios y del contrato de los errores |
| EN-324 | Integración: una alergia sin confirmar bloquea la emisión de la receta (`ALLERGY_CONTRAINDICATION`) y el «sin alergias» (`CHART_HAS_ALLERGIES`), y se sirve con su estado en el resumen y en la apertura |
| EN-330 | **Integración contra PostgreSQL real, con control positivo**: la base admite reactivar una confirmada dejándola sin confirmar con otro informante y vacía el confirmador; rechaza pasar una vigente de confirmada a sin confirmar, cambiar quién lo dijo fuera de esa vuelta y volver sin confirmar sin informante. Por HTTP: enfermería reactiva una confirmada → sin confirmar con su informante; el médico la reactiva → confirmada (control); enfermería sin informante sobre una sin él → `ALLERGY_INFORMANT_REQUIRED` |
| EN-335 | Unitario en `clinica-web` del panel de la ficha (la pregunta sale con `record:write`; cancelar no llama a la API; Confirmar sí; enfermería no la ve) y de la regla compartida que usa la cabecera (`asksBeforeAssertingNoneKnown`) + recorrido F-04 (`f04-alergias-dos-decisiones.spec.ts`: ficha y cabecera, cancelar y confirmar, en el teléfono) |
| EN-331, EN-332 | Unitario en `clinica-web` de la pregunta (cerrar no confirma; Confirmar sí) y de las propuestas en la cabecera + recorrido F-04 |
| EN-333 | **Integración contra PostgreSQL real, con control positivo**: firmar con una alergia y con un «sin alergias» sin confirmar deja `unconfirmed` en el contenido guardado; confirmarlos después no cambia la nota firmada; firmar otra tras confirmar no lo lleva. Unitario de `backgroundSnapshotOf` |
| EN-334 | Unitario en `clinica-web` de `BackgroundSnapshotList` (con y sin la marca; copia sin la clave, sin marca) + recorrido F-04 |
| EN-327, EN-328, EN-329 | Unitario en `clinica-web` del bloque de alergias de Signos, de la marca y de Confirmar + **recorridos F-03 y F-04**: enfermería registra en Signos y el médico confirma desde la receta |

**Ninguna prueba usa datos de una persona real.** Las cédulas llevan dígito
verificador calculado, y los diagnósticos de prueba son códigos CIE-10 reales
sobre pacientes inventados.

## Preguntas abiertas

**Quedan dos que bloquean**, más las confirmaciones de fuera de la tabla
siguiente. Están **junto al requisito que bloquean**, que es donde bloquean
algo, y registradas en `../../../../clinica-docs/DECISIONES-PENDIENTES.md` con su
recomendación y sus consecuencias:

| #         | Pregunta                                                                                                             | Dónde  | Bloquea                                                                           |
| --------- | -------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------- |
| **D-045** | **El formato de la exportación mensual**: RDACAA 2.0 o PRAS, y con qué layout                                        | EN-112 | La entrega H9 entera. Bloqueante externo **#4**                                   |
| **D-047** | **El art. 10 identifica la HCU con la cédula y nosotros anclamos en el MRN.** Qué habría que verificar del A.M. 4934 | EN-002 | Nada. Si los 17 dígitos son obligatorios, es una fila más en `patient_identifier` |

**Por confirmar fuera** (aceptadas por el autor el 09-10-2026; se construyó la
recomendación y lo de fuera sólo puede cambiar una lista o un mapeo de H9):

| #            | Qué se confirma                                                                                                                                                                                   | Con quién                                      | Dónde                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ---------------------- |
| **D-195.1**  | El código con que la herramienta del distrito recibe el grupo «Embarazadas» de dT adulto e influenza                                                                                              | Dirección Distrital                            | EN-093, H9             |
| **D-195.6**  | Cómo se reporta la Tdap de la embarazada, que el formulario 2.0 no tiene; entonces, release del catálogo `VACCINE`                                                                                | Dirección Distrital                            | EN-093                 |
| **D-195.12** | Columnas del bloque I: 55 a 73 y el grupo en la 74 (imagen) o «55 a la 70» (texto); y cuál grupo lleva la columna 74 si una atención tiene dos                                                    | Dirección Distrital, con la plantilla de carga | EN-093, H9             |
| **D-195.11** | Que una carga viral o un CD4 con la primera prueba no reactiva es seguimiento real                                                                                                                | Un clínico                                     | EN-094                 |
| **D-198.2**  | Qué presentaciones del CNMB cuentan para cada casilla de suplementos                                                                                                                              | Un clínico                                     | EN-262                 |
| **D-202**    | Aceptada el 10-10-2026 (§1 la puérpera de ≤ 3 meses a cualquier edad, EN-260; §3 la exportación revalida la columna 108, EN-113). Por confirmar fuera: §1 y los 24 meses de chispas y jarabe (§2) | Un clínico                                     | EN-096, EN-113, EN-260 |

**Cerradas el 20-08-2026**, y se dejan escritas para que nadie las reabra por
inercia:

| #            | Pregunta                                                      | Resuelta por                                                                                                                                                           | Dónde quedó                    |
| ------------ | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| **D-044**    | El plazo de retención de la historia clínica                  | **D-A-011**: quince años desde la última atención (5 activo + 10 pasivo), sin purgado, como parámetro de instalación. No fijarlo **incumplía la LOPDP art. 10.i y 51** | EN-032, EN-157, EN-158         |
| **D-046**    | ¿Tienen certificado de firma electrónica los médicos?         | **D-A-005**: sí lo tienen. Se exige firma certificada, con `requireCertifiedSignature` por sede encendido por defecto                                                  | EN-028, EN-155, EN-156         |
| **D-051 §1** | Enfermería no podía abrir la atención donde colgar los signos | **D-A-003** y **D-A-004**: permiso `encounter:open` para `RECEPCION`, `ENFERMERIA` y `MEDICO`; `nursing:write` para los formularios 020, 120 y 022                     | EN-066, EN-141, EN-142, EN-143 |

**Y una quinta que no es una pregunta al usuario sino una decisión de ingeniería
que este documento deja tomada, dicha en voz alta:** los grupos prioritarios de
`patients` (diez, del artículo 35, en código) y los del RDACAA (catorce, del
instructivo, en catálogo) **son dos listas distintas y se mantienen las dos**,
con un mapeo en la exportación que no es uno-a-uno. Está razonada en EN-099. Si
resulta equivocada, lo que cambia es EN-099 y el mapeo, no PA-034: la lista que
gobierna el comportamiento del sistema tiene que seguir siendo la de la
Constitución.

---

## Documentos relacionados

- [`REQUISITOS.md`](../../../../clinica-docs/REQUISITOS.md) — los `REQ-###` que
  este módulo refina
- [`ESPECIFICACION-SISTEMA-CLINICA-ECUADOR.md`](../../../../clinica-docs/ESPECIFICACION-SISTEMA-CLINICA-ECUADOR.md)
  — la normativa completa
- [ADR-003](../../../../clinica-docs/ADR-003-modelo-clinico.md) — por qué el
  modelo clínico es así
- [ADR-010](../../../../clinica-docs/ADR-010-desarrollo-guiado-por-especificacion.md)
  — por qué esta spec existe y qué la hace fallar
- [`DECISIONES-TOMADAS-POR-EL-AGENTE.md`](../../../../clinica-docs/DECISIONES-TOMADAS-POR-EL-AGENTE.md)
  — D-A-001 a D-A-012, las decisiones firmes que la revisión del 20-08-2026
  incorpora
- [`FLUJO-DE-LA-ATENCION.md`](../../../../clinica-docs/FLUJO-DE-LA-ATENCION.md)
  — el flujo completo del que salen §11 a §15
- `src/modules/agenda/SPEC.md` — AG-045, que este módulo cierra
- `src/modules/patients/SPEC.md` — PA-002, PA-005, PA-034 y PA-055, que este
  módulo cita constantemente

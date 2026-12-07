# SPEC — Módulo `assistant`

**Estado:** borrador · **Fecha:** 11 de octubre de 2026
**Fase:** Asistente de IA, fase A · **Formato:** EARS, según ADR-010

El asistente propone y el médico acepta, corrige o descarta
(`clinica-docs/PLAN-ASISTENTE-IA.md`). Este módulo es la única puerta por la
que el sistema habla con un proveedor de modelos de lenguaje. Esta primera
entrega (A4) construye esa puerta y no muestra nada al médico: el puerto
`LlmClient`, los adaptadores de Gemini, Anthropic y OpenAI, el enrutado con
respaldo que decidió el autor en **D-239 §5**, el registro de cada llamada en
`ai_run` y el techo de gasto. Se copia y adapta de SigmAI
(`TESIS/PROYECTO/sigmai-api/src/core/llm`, `infrastructure/llm`), que midió lo
que aquí se toma.

> **Desde el 06-12-2026 la puerta es otro módulo** (`src/modules/ai-gateway/`,
> auditoría A11): el puerto, los adaptadores, el enrutado, `ai_run`,
> `ai_exchange`, el techo y el seudonimizador viven allí, y el contrato en
> `src/shared/language-model/`. Los requisitos `AS-###` de esa puerta siguen
> declarados aquí, sin renumerar; `ai-gateway/SPEC.md` dice cuáles implementa.
>
> **Y desde el corte 2 (06-12-2026)**, la hoja del paciente (AS-405 a AS-410,
> AS-446, AS-449) es el módulo `patient-instructions` y la historia sin modelo
> (AS-200 a AS-207) es de `clinical-record`; sus AS siguen declarados aquí, sin
> renumerar. La propuesta de la hoja (AS-411 a AS-415) y el contexto de la
> ficha que lee la historia (AS-538 a AS-545, §76) siguen en este módulo, y leen por
> `PATIENT_SHEET_SOURCE` y `CLINICAL_HISTORY_READER`.
>
> **Y desde el corte 3 (07-12-2026)**, la escucha —el ticket y el socket, el
> audio temporal, la pasada definitiva y la entera, la conversación por
> turnos, «Mi voz» y el borrado de transcripciones (§16, §42, §51, §63, §70,
> §75, §84 a §86, §91, §94, §99 a §101, §103, §104)— es el módulo `listening`;
> sus AS siguen declarados aquí, sin renumerar, y `listening/SPEC.md` dice
> cuáles implementa. Lo que lee la escucha (el borrador, las propuestas, la
> firma) sigue en este módulo, por los puertos de
> `src/shared/listening/`.
>
> **Y desde el corte 4 (07-12-2026)**, los signos —los dictados en Signos, la
> preparación leída y los dichos en la consulta (§48 a §50, §52 a §54, §61,
> §62, §65, §69, §71, §74; E13, E14, E24, E27)— son el módulo
> `vitals-capture`; sus AS siguen declarados aquí, sin renumerar, y
> `vitals-capture/SPEC.md` dice cuáles implementa. Este módulo le pide la
> lectura de la preparación al asentarse su transcripción por
> `PREPARATION_VITALS_READING` (AS-654).

> **Cómo se lee.** `CUANDO` = disparador · `MIENTRAS` = estado que dura ·
> `SI … ENTONCES` = comportamiento no deseado · `DONDE` = opcional · sin palabra
> clave = siempre activo. `DEBERÁ` es obligación; no existe «debería».

---

## Alcance

Este módulo **posee**:

- el puerto `LlmClient` y el tipo `PseudonymizedText`, único tipo de texto
  clínico que el puerto admite (P4 del plan);
- los adaptadores de Gemini, Anthropic y OpenAI, y el **proveedor falso** con
  que se prueban;
- la cadena de respaldo y la tabla de modelos por nivel (`model-routing.ts`);
- la tabla de precios versionada (`llm-pricing.json`) y el techo de gasto;
- las tablas `ai_run` (una fila por intento, sin texto) y `ai_exchange` (el
  texto seudonimizado, sólo si se enciende), con la purga de la segunda;
- la tabla `ai_suggestion`: cada propuesta, de dónde sale y qué hizo con ella
  quien decide, con el enlace a lo que se guardó (A1);
- la **escucha** de la consulta (C1): el canal de audio del navegador, su reloj
  en `listening_session` y la transcripción en `transcript_segment`, con su
  purga;
- el **borrador de la nota** (C2): cada borrador pedido en `note_draft`, su
  redacción desde la transcripción y sus secciones propuestas en
  `ai_suggestion`;
- las **preguntas para completar la nota** (C3): cada revisión en
  `note_question_check` y sus preguntas en `ai_suggestion`.
- la lectura de los **signos dictados** (B2): la transcripción de un dictado
  corto y su lectura en una propuesta para las casillas de la toma, sin
  guardar nada.
- lo que pasa **al firmar** (E1): firmar no se admite mientras se escucha o
  se redacta; al firmar se detiene la escucha, se cancelan los borradores en
  curso y cada sección propuesta queda revisada en `ai_suggestion_review`, con
  la distancia a lo que la nota firmada dice.

**Fuera de alcance:**

- **El seudonimizador**: es A5 (`clinica-ai`). Hasta que exista, ningún
  código de producción puede fabricar un `PseudonymizedText`, y por tanto
  ninguno llama a un proveedor (AS-001).
- **El interruptor por sede y el permiso `assistant:use`**: es A3. Este módulo
  no expone ninguna ruta HTTP; quien la exponga declara su permiso (REQ-118).
- Escribir en la nota: la sección aceptada la guarda la pantalla por la ruta
  de la nota, con su `If-Match` (EN-281); el asistente sólo enlaza (P1).
- Distinguir la voz del médico de la del paciente (dato biométrico, plan §3).

**Depende de:** la configuración (`shared/config`) y la base. `encounter`
depende de él por un solo puerto de `shared/clinical`
(`ASSISTANT_AT_SIGNING`, E10): antes de firmar pregunta qué está en marcha y,
después, avisa de la firma.

## Por qué se guarda lo que se guarda (LOPDP)

| Tabla           | Qué guarda                                                                                                                                                                                 | Por qué                                                                                                                                     | Cuánto                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `ai_run`        | proveedor, modelo, nivel, propósito, versión de prompt, resultado, tokens, costo, latencia, respaldo y su motivo                                                                           | Contar el gasto (techo), medir proveedores (fase F) y responder qué proveedor recibió qué llamada. **Ningún texto**: ni prompt ni respuesta | Como la bitácora técnica; no identifica a nadie fuera de la atención que enlaza       |
| `ai_suggestion` | lo propuesto, sus fuentes (minuto de la conversación o dato de la ficha), el intento que lo produjo, la decisión con quién y cuándo, la distancia a lo guardado y el enlace a ese registro | Que cada dato diga de dónde salió (P2) y que la decisión sea del médico (P1, LOPDP art. 20); medir cuánto se corrige                        | Sin purga mientras el autor no decida (D-243 §2)                                      |
| `ai_exchange`   | instrucciones, prompt **seudonimizado** y respuesta cruda de un intento                                                                                                                    | Depurar y medir lo que el modelo hizo con lo que vio. Apagado de fábrica (`ASSISTANT_EXCHANGE_LOG`)                                         | **45 días tras firmar** la nota de su atención (D-239 §3); sin atención, ver D-241 §2 |

Seudonimizar no es anonimizar (D-239 §1): por eso el texto sólo se guarda si
alguien lo enciende, y caduca.

## Vocabulario

| Término                     | Significado exacto en este módulo                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Petición**                | Lo que pide quien llama: nivel, propósito, versión de prompt, instrucciones, prompt seudonimizado y esquema de la respuesta                               |
| **Intento**                 | Una petición enviada a **un** proveedor. Una petición tiene uno o más intentos; cada uno es una fila de `ai_run`                                          |
| **Cadena**                  | El orden de proveedores de D-359: OpenAI, después Gemini, después Anthropic, menos los que no están configurados                                          |
| **Respaldo**                | Pasar la misma petición al siguiente proveedor de la cadena                                                                                               |
| **Resultado**               | Cómo terminó un intento: `ok`, `invalid-answer`, `cut-off`, `refused`, `timeout`, `rate-limited`, `provider-error`, `cancelled`                           |
| **Fallo de disponibilidad** | `timeout`, `rate-limited` o `provider-error`: el proveedor no pudo atender, no que la petición estuviera mal                                              |
| **Peor caso**               | Lo más que puede costar un intento antes de hacerlo: entrada contada a un token por cada dos caracteres y toda la salida permitida                        |
| **Propuesta**               | Lo que el asistente ofrece para un campo —una sección de la nota, un diagnóstico, una línea de receta u orden— con sus fuentes, antes de que nadie decida |
| **Decisión**                | Lo que hace quien la recibe: aceptarla tal cual, aceptarla con cambios o descartarla. Una sola vez                                                        |
| **Distancia**               | Cuánto cambió lo guardado respecto de lo propuesto: la distancia de edición entre los dos textos dividida por la longitud del más largo, de 0 a 1         |
| **Mes de gasto**            | El mes calendario en `America/Guayaquil` en que empezó el intento                                                                                         |

---

## Entregas priorizadas

### E1 — Puerto, respaldo y registro de llamadas _(A4, 11-10-2026)_

D-239 §5, enmendado por D-356, D-358 y D-359: el principal es GPT (OpenAI);
ante un fallo de disponibilidad la misma petición pasa a Gemini y después a
Claude Sonnet, sin que el médico haga nada, y `ai_run` registra quién
respondió.

**Por qué va primero:** todo lo demás del asistente (borrador, CIE-10, receta)
llama por este puerto; sin él cada función inventaría su propio cliente y su
propio registro.
**Prueba independiente:** con proveedores falsos, el primero devolviendo 503,
una petición la responde el segundo y quedan dos filas en `ai_run` —la del
503 y la del respaldo con su motivo— sin una palabra del prompt.
**Cubre:** AS-001 a AS-019.
**Solo servidor:** AS-001 a AS-019. Esta entrega no tiene pantalla.

### E2 — La procedencia de cada propuesta _(A1, 11-10-2026)_

`PLAN-ASISTENTE-IA.md` §4: hoy ninguna tabla clínica dice de dónde salió un
dato. En vez de una columna en cada tabla, la propuesta guarda su estado y el
id de lo que se guardó.
**Prueba independiente:** contra PostgreSQL, proponer una sección de nota con
su fuente; aceptarla con cambios enlaza a la nota de la misma atención con
distancia mayor que cero y deja la propuesta original en `record_version`;
decidir otra vez se rechaza.
**Cubre:** AS-020 a AS-024.
**Solo servidor:** AS-020 a AS-024. Sin pantalla ni ruta: el permiso
`assistant:use` es de A3, y la pantalla de la fase B/C.

### E3 — CIE-10 propuesto por problema _(D1, 11-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 D1 y §3 («Problemas y CIE-10»): al abrir
Diagnósticos el médico ve, sin modelo, lo que este paciente ya tuvo y lo que la
clínica codifica más; con «Proponer por problema», el modelo lee la nota, nombra
los problemas con la frase que los dice y escribe sus códigos, y el sistema
**sólo muestra los que existen en el catálogo OMS** (P5). Nada se registra sin
que el médico lo acepte: aceptar abre el mismo diálogo de «Registrar
diagnóstico» con el código puesto (P1).

**Por qué va así:** sin catálogo, un modelo acierta un tercio de los códigos
(Soroush, NEJM AI 2024); SigmAI midió que la línea base historial + frecuencia
llega a R@5 33,6 % sin leer nada (doc 17) y que el modelo escribiendo los
códigos sin lista, validados después, es lo que mejor funciona (D-083, T-162).
El reordenador local (−8,8 puntos) y el índice de la OPS (copyright) no se
traen.
**Prueba independiente:** con el seudonimizador y el proveedor falsos, una
nota que dice «odinofagia de tres días» da el problema con esa cita y el código
J02.9 con su nombre del catálogo; un código que el modelo inventa (`J02.7`) no
aparece; el médico acepta J02.9 y la propuesta queda «aceptada» enlazada al
diagnóstico registrado.
**Cubre:** AS-025 a AS-029, AS-035 a AS-044.
**Solo servidor:** AS-025 (el puerto; la pantalla lo ve como AS-040), AS-041
(lo que no llega al log) y AS-042 (el arnés de evaluación, fuera del verify).
**Solo interfaz:** AS-043, AS-044. Son la tarjeta de la propuesta y su fallo
en la pestaña Diagnósticos; la mitad del servidor es AS-027, AS-028, AS-035 y
AS-040, que ya se prueban con esos números.

### E4 — La escucha de la consulta _(C1, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 C1 y §3 («Escucha»): el médico inicia, pausa y
detiene la escucha desde la consulta y ve la transcripción mientras habla. El
audio va del navegador a `clinica-api` y de ahí a `clinica-ai` (whisper.cpp con
detector de voz, en esta máquina), y **no se escribe en ningún sitio**: queda el
texto, que se borra 45 días después de firmar (D-239 §3). Se trae de SigmAI la
lógica medida —reloj de la sesión, pausa y detención que esperan al reconocedor,
reconexión (E-031: 6/6 frases, 0 duplicadas)— y se corrigen sus dos fallos:
cualquier médico podía escuchar la atención de otro (M-02) y el token viajaba en
la URL.

**Por qué va así:** el borrador (C2) se escribe desde esta transcripción; sin
una escucha que no pierda ni repita frases, el borrador omite o inventa.
**Prueba independiente:** con un reconocedor falso que confirma cada ventana,
una escucha de seis frases con una pausa, un corte del canal a mitad de frase,
una reconexión y una detención deja seis segmentos, en orden y sin repetir; un
segundo médico de la misma sede recibe 403 al pedir el vale; ninguna tabla de
la escucha tiene una columna binaria.
**Cubre:** AS-045 a AS-062.
**Solo servidor:** AS-047, AS-049, AS-050, AS-052, AS-053, AS-055, AS-057,
AS-058 y AS-062 (el guion de medición, fuera del verify). La pantalla los ve
como AS-059 y AS-060.
**Solo interfaz:** AS-059, AS-060 y AS-061. Son el control y la transcripción
en la consulta, la reconexión del navegador y el audio de prueba; su mitad del
servidor es AS-045, AS-046, AS-051 y AS-056, que ya se prueban con esos
números.

### E5 — El seudonimizador local, `clinica-ai` _(A5, 11-10-2026)_

P4 del plan: al proveedor sólo va texto seudonimizado, y el seudonimizador corre
en la máquina de la clínica (`clinica-ai`, su `SPEC.md` con `CAI-###`). Aquí,
el adaptador HTTP que implementa el puerto `Pseudonymizer` (AS-025) con el
secreto compartido. Hasta esta entrega el puerto sólo tenía
`MissingPseudonymizer`, que falla cerrado.

**Prueba independiente:** con un `fetch` falso que responde como `clinica-ai`,
una nota sale como `PseudonymizedText` con su mapa; sin secreto, con una URL
que no es de esta máquina por `http`, o con el servicio caído, nada sale y el
error no lleva una palabra de la nota.
**Cubre:** AS-030 a AS-034.
**Solo servidor:** AS-030 a AS-034. Esta entrega no tiene pantalla.

### E6 — La receta propuesta desde la consulta _(D2, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 D2 y §3 («Receta»): con «Proponer la receta», el
modelo lee la nota y dice qué se recetó tal como se escribió; el sistema lo
busca en el CNMB con su forma y su concentración, el modelo elige entre lo que
la búsqueda encontró y una barrera quita lo que el cuadro no tiene (P5). Las
alergias se comparan **después del modelo y sin él**, con la misma regla que
la emisión (PR-060, PR-065, PR-114), y si no se pueden comprobar la propuesta
**falla cerrada** (P5, bug F-01 de SigmAI). Nada se escribe sin el médico:
«Confirmar la receta» pone las líneas aceptadas en el borrador de siempre, que
se guarda por su ruta con su `If-Match` (PR-100, PR-121), y **nunca lo emite**
(P1).

**Por qué va así:** SigmAI midió en E-072 un acierto del mapeo de 73,2 % con
Sonnet, y 27 de sus 45 errores fueron abstenciones ante un nombre sin
concentración; el CNMB trae forma y concentración por presentación (PR-115),
que es lo que esta entrega añade. El bucle de herramientas y MCP no se traen
(E-072: +4,2 puntos sin significancia, 4,6× la latencia).
**Prueba independiente:** con el seudonimizador y el proveedor falsos, una
nota que dice «Amoxicilina 500 mg, una tableta cada 8 horas por 7 días»
propone `J01CA04` en su presentación de 500 mg con la cantidad 21 marcada
«Nadie lo dijo»; con una alergia a la amoxicilina en la ficha la línea sale
con el aviso y no se puede confirmar; con el lector de alergias caído no sale
ninguna línea; confirmar devuelve las líneas sin escribir nada, y guardar el
borrador las enlaza.
**Cubre:** AS-063 a AS-082.
**Solo servidor:** AS-078 (lo que no llega al log) y AS-079 (el arnés de
evaluación, fuera del verify).
**Solo interfaz:** AS-080 a AS-082. Son la tarjeta de la propuesta en la
pestaña Receta y su paso al editor; la mitad del servidor es AS-063, AS-069,
AS-070 y AS-073, que ya se prueban con esos números.

### E7 — El borrador de la nota con su fuente _(C2, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 C2 y §3 («Redactor con procedencia»): mientras la
consulta se escucha, el asistente redacta la nota en la plantilla con que se
abrió —la de la especialidad del profesional (D-124)—, cada frase con el minuto
de la conversación que la dice, y lo que nadie dijo marcado. Se rehace cada 3
minutos de conversación y al detener la escucha. El médico lo compara lado a
lado con lo que ya escribió y acepta o descarta cada sección; aceptar escribe en
el borrador de la nota por su ruta de siempre, con `If-Match`, y **no firma**.
Se trae de SigmAI el redactor medido (`note-writer.adapter.ts`, estilo
`written`, respuesta por objetos: E-049, 0 secciones inventadas y 105/108
hechos) y se corrige su R-02: un borrador a la vez **por atención**, no para
todas.

**Por qué va así:** P1 y P2. El error típico de un escriba es la omisión y la
invención (UC Davis 2026: 18 % y 11,5 %); la procedencia por frase y «Nadie lo
dijo» son lo que deja al médico revisar en segundos en vez de releer la
consulta.
**Prueba independiente:** con la transcripción de una consulta inventada, el
seudonimizador y el proveedor falsos, el borrador trae «Enfermedad o problema
actual» con cada frase en su minuto y una frase sin marcador marcada «Nadie lo
dijo»; ninguna sección de lista ni fuera de la plantilla; aceptar «Motivo de
consulta» con la nota guardada la deja «aceptada» enlazada a esa nota, que
sigue en borrador y sin firma.
**Cubre:** AS-086 a AS-102.
**Solo servidor:** AS-087 (lo pide la escucha), AS-091, AS-092, AS-093, AS-095
(lo que no llega al log) y AS-098 (el arnés, fuera del verify). La pantalla
los ve como AS-096 y AS-100.
**Solo interfaz:** AS-100, AS-101 y AS-102. Son el bloque «Borrador del
asistente» en la pestaña Nota, aceptar escribiendo en la nota y releer al oír
el evento; su mitad del servidor es AS-086, AS-094, AS-096 y AS-097, que ya se
prueban con esos números.

### E8 — Los exámenes pedidos en la consulta _(D3, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 D3: lo que el médico pide en la nota o en voz alta
(la transcripción de C1) llega a la pestaña Exámenes con la frase que lo pide y
hasta 5 candidatos del **catálogo de servicios de la clínica** (ADR-013: un
`Service` de tipo `LAB_EXAM` o `IMAGING` con su extensión de orden). El médico
elige uno y **él** lo añade a la orden en borrador por la ruta de siempre, con
su `If-Match` (ORD-181); el asistente nunca compone, guarda ni emite una orden
(P1), y un examen que la clínica no tiene no se muestra nunca (P5).

**Por qué va así:** la orden de la clínica se escribe con su propio catálogo
(BI-284), no con un vocabulario externo, y es corto: el modelo elige de la
lista entera numerada en un solo intento (P6, buscar y elegir; ninguna
herramienta). La barrera es el número: sólo cuenta uno que se le ofreció.
**Prueba independiente:** con el seudonimizador y el proveedor falsos, una
nota que dice «Se solicita biometría hemática y glucosa en ayunas» propone dos
líneas con su frase y `LAB-BH` y `LAB-GLUCOSA-AYUNAS` entre sus candidatos; un
número que no estaba en la lista no aparece; «Trae biometría hemática previa»
no propone nada; guardar el borrador con `LAB-BH` y enlazar deja la propuesta
«aceptada» con distancia 0, y enlazar con una orden de otra atención se
rechaza.
**Cubre:** AS-103 a AS-117.
**Solo servidor:** AS-113 (lo que no llega al log) y AS-114 (el arnés de
evaluación, fuera del verify).
**Solo interfaz:** AS-115 a AS-117. Son el bloque «Propuesta del asistente» de
la pestaña Exámenes y su paso al borrador; la mitad del servidor es AS-103,
AS-106, AS-108 y AS-109, que ya se prueban con esos números.

### E9 — «Para completar la nota» _(C3, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 C3: en la pestaña Nota, lo que todavía falta. Dos
capas, como en SigmAI (`modules/drafting/questions.ts`, RC-20): la primera
**sin modelo** —las secciones de la plantilla que siguen vacías, que se ven
también con el asistente apagado—; la segunda, hasta **5 preguntas** que el
médico todavía podría hacer, cada una con la línea de la conversación que la
motiva, pedidas **a demanda o al detener la escucha** y nunca como
interrupción. Una pregunta deja de verse cuando la nota ya la responde. Nada
de esto entra en la nota ni impide firmar (P1, P8).

**Por qué va así:** el error típico de un escriba es la omisión (UC Davis 2026:
18 % de las notas). Lo que la plantilla pide y está vacío no necesita modelo;
lo que la conversación dejó a medias, sí, y una pregunta cuya razón el médico
no puede comprobar es peor que ninguna: sin su línea no se muestra, como un
código que no está en el catálogo (P5).
**Prueba independiente:** con la nota abierta y «Motivo de consulta» escrito,
«Para completar la nota» nombra las demás secciones vacías, con el asistente
apagado; con la transcripción del audio de prueba, el seudonimizador y el
proveedor falsos, «Sugerir preguntas» trae preguntas, cada una con su línea y
su minuto, y ninguna cuya línea no se dio; escrita en la nota la respuesta de
una, la revisión siguiente ya no la trae.
**Cubre:** AS-118 a AS-133.
**Solo servidor:** AS-124 (lo que no llega al log), AS-126 (el arnés, fuera del
verify) y AS-127 (el guion). La pantalla los ve como AS-123 y AS-129.
**Solo interfaz:** AS-118, AS-128 a AS-133. Son el bloque en la pestaña Nota
(«Sugerir preguntas» y «Podría preguntar», AS-128, probado en
`NoteToComplete.spec.ts`), pedir al detener y revisar de nuevo al escribir; su mitad del servidor es
AS-119, AS-122 y AS-123, que ya se prueban con esos números.

### E10 — Revisión al firmar _(E1, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 E1 y D-247 §7: firmar es declarar que la nota está
terminada, y no lo está mientras el asistente sigue oyendo la consulta o
escribiendo su borrador. Firmar se niega entonces, y la pantalla dice por qué
junto al botón (SigmAI U-03: «Firmar» se bloqueaba sin decir por qué). Al
firmar, lo que el asistente tenía en marcha se detiene —la escucha, los
borradores en cola o redactándose— y cada sección que propuso queda revisada:
qué hizo el médico con ella y cuánto se parece lo que firmó a lo propuesto. Es
lo que la fase F y el tablero de E2 miden (SigmAI RF-I02, `note-distance.ts`).

**Por qué va así:** P1. La firma es el acto del médico; nada del asistente
puede seguir escribiendo en una atención firmada ni gastando en ella. La
distancia se calcula en el servidor y contra la nota firmada, no contra lo
que la pantalla dice: es un dato del sistema para el estudio.
**Prueba independiente:** contra PostgreSQL, una atención con borrador de dos
secciones —una aceptada y retocada después, otra sin decidir—: firmar con un
borrador en cola se rechaza; dejar de esperarlo lo deja cancelado; firmar
entonces detiene la escucha y deja dos revisiones con la nota firmada, su
estado y una distancia mayor que cero en la retocada; una revisión de una nota
sin firmar se rechaza.
**Cubre:** AS-140 a AS-152.
**Solo servidor:** AS-143 (lo que corre al firmar), AS-145 (la base) y AS-146
(lo que no llega al log). La pantalla los ve como AS-148 y AS-150.
**Solo interfaz:** AS-148, AS-149, AS-150 y AS-152. Son «Firmar…» deshabilitado con su
motivo, el rechazo dicho en el diálogo y lo que queda tras firmar; su mitad del
servidor es AS-140, AS-141 y AS-147, que ya se prueban con esos números.

### E11 — El interruptor por sede y la autorización de grabar _(A3, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 A3, P7 y D-221 §3. Cada sede enciende o apaga el
asistente en **Parámetros por sede** (D-254 §1: la pantalla «Funciones» de
D-207 §7 aún no existe); con la sede apagada ninguna ruta del asistente
responde sobre sus atenciones y el médico no ve nada de IA. Grabar la consulta
para el asistente es una **autorización opcional y revocable** más de D-221
§3: recepción la registra junto al teléfono en la ficha o al registrar la
llegada, y el médico de la atención cuando el paciente se la da en el
consultorio (D-254 §3). Sin ella no se escucha, y «Escuchar» dice por qué.
Las demás funciones, que leen lo que el médico escribió, obedecen sólo al
interruptor (D-254 §6).

**Por qué va así:** P7 —medir antes de encender, por sede— y LOPDP art. 7 y
8: grabar la voz del paciente para mandarla a un proveedor no es atenderlo
(art. 31.1 no lo cubre), así que pide su autorización, que puede revocar.
Un 404 y no un 403 en una sede apagada, como AS-026: la pantalla no debe
saber que existe.
**Prueba independiente:** contra PostgreSQL, una sede apagada: el CIE-10, la
escucha y el borrador de una atención suya responden 404, y los de otra sede
encendida responden (control); un vale de escucha sin autorización se rechaza
con `ASSISTANT_RECORDING_NOT_AUTHORIZED` y, registrada por el médico desde la
atención, se da; revocada con el canal abierto, la escucha se detiene.
**Cubre:** AS-160 a AS-175.
**Solo servidor:** AS-161 (la base), AS-163 y AS-166 (el canal). La pantalla
los ve como AS-171 y AS-174.
**Solo interfaz:** AS-170 a AS-175. Son el interruptor en Parámetros, la
atención sin IA, el interruptor de la ficha y de la llegada y «Escuchar» sin
autorización; su mitad del servidor es AS-160, AS-162, AS-164, AS-165, AS-167
y AS-168, que ya se prueban con esos números.

### E12 — La historia sin modelo _(B1, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 B1: de un vistazo y **sin modelo de lenguaje**, lo
que el médico necesita antes de hablar. En la pestaña Historia de la consulta,
los resultados de laboratorio **del paciente** —no sólo de esta atención— con
el rango y la bandera con que el laboratorio los informó, lo fuera de rango
marcado; los medicamentos recetados, activos o terminados y desde cuándo; y una
línea de tiempo que junta, por día, las visitas, los medicamentos que empiezan
o terminan y los resultados fuera de rango. En Evolución, las tendencias de los
exámenes junto a las de los signos, con la misma gráfica (D-214, D-226 §3).
Se adapta `modules/history/` de SigmAI (`timeline.ts`; E-066: P95 12 ms). Su
`reference-range.ts` **no** se trae: aquí el rango y la bandera se guardan
estructurados en cada resultado (ORD-035 a ORD-038, ORD-122) y se muestran
tal cual, sin volver a leer texto.

**Por qué va así:** la pestaña Historia decía «sólo las de esta atención: las
anteriores todavía no llegan al resumen del paciente». Un resultado de hace
tres meses que el médico no ve es un examen que se repite o una anemia que no
se sigue. Sin modelo no hay omisión que medir (E-067 apagó el resumen con
modelo por omitir fármacos activos): la lista es la de la base, entera hasta
su tope y con el total dicho.
**Prueba independiente:** contra PostgreSQL, una ficha con una ficha absorbida,
dos sedes, una atención anulada, un informe corregido y otro cancelado, una
receta anulada y otra con un medicamento de 7 días: la historia trae los
resultados vigentes de las dos fichas y de las sedes de quien mira, con las
mismas cifras, rango y bandera que el informe de su orden; nada de la atención
anulada, del informe sustituido o cancelado, ni de la receta anulada; el
medicamento sale activo hasta el séptimo día y terminado después; y la
lectura queda en la bitácora una vez.
**Cubre:** AS-200 a AS-216.
**Solo servidor:** AS-207 (el tope y la bitácora). La pantalla lo ve como
AS-212.
**Solo interfaz:** AS-210 a AS-216. Son las pestañas de Historia, la línea de
tiempo y las tendencias de Evolución; su mitad del servidor es AS-200 a
AS-206, que ya se prueban con esos números.

### E13 — Signos dictados _(B2, 12-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 B2: en la pestaña Signos, enfermería (en la
preparación, F-03) o el médico (en la consulta, F-04) pulsa **«Dictar»**, dice
«presión 120 sobre 80, pulso 72, temperatura 36 y medio…» y las casillas se
llenan como **propuesta**: nada se guarda sin «Guardar». La lectura es la de
SigmAI (`modules/vitals/dictation.ts` y `plausibility.ts`), copiada tal cual:
**determinista, sin modelo de lenguaje**; el audio lo transcribe `clinica-ai`
en esta máquina y no se guarda nunca. Lo que no se entiende con certeza —sin
número, dudado, imposible— no se propone: se marca para teclearlo.

**Por qué va así:** el vocabulario de los signos es cerrado y SigmAI midió que
un intérprete de reglas basta (E-055: 93,9 % de los valores sin ruido, 0
graves, sin llamar a ningún modelo), así que no hay texto que seudonimizar ni
proveedor que esperar. Un valor mal leído es peor que una casilla vacía: la
casilla vacía la ve quien guarda; el 170 leído por 117, no.
**Prueba independiente:** con `clinica-ai` en marcha y el audio de prueba,
«Dictar» y «Terminar» en la pestaña Signos llenan presión, pulso, temperatura,
saturación, peso y talla con su marca de propuesta, la frecuencia respiratoria
dicha «trescientos» queda marcada sin valor, y la toma no existe en la base
hasta «Guardar»; el arnés da ≥ 93 % y 0 graves sobre el set inventado.
**Cubre:** AS-180 a AS-196 y AS-198 (AS-197 quedó muerto).
**Solo servidor:** AS-184 (lo que no se guarda ni llega al log), AS-187 (el
catálogo y los roles) y AS-188 (el arnés, fuera del verify). La pantalla los ve
como AS-191.
**Solo interfaz:** AS-189 a AS-195 y AS-198. Son el botón, la grabación, las marcas de
propuesta y los fallos en la pestaña Signos; su mitad del servidor es AS-180,
AS-182, AS-185 y AS-186, que ya se prueban con esos números.

### E14 — La preparación escuchada _(B3, 13-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 B3 y la decisión del autor del 13-10-2026: las
reglas de B2 no entienden cada forma de dictar («presión sistólica 120,
presión diastólica 100», «talla 160, perímetro cefálico 48…») y en la
preparación el motivo lo dice el paciente. En la pestaña Signos, quien
prepara pulsa **«Escuchar»**: la misma escucha de C1, en un ámbito propio y
con la autorización de grabar; al **«Detener»**, el asistente lee la
conversación seudonimizada y propone cada medida y el motivo, **cada uno con
su frase y con quién la dijo**, deducido por lo que se dice y nunca por la
voz. Las barreras son código (P5): un número que no está en su frase no se
propone, la plausibilidad de B2 sigue, y sin proveedor se lee con las reglas.

**Por qué va así:** la huella de voz quedó descartada (`PLAN-ASISTENTE-IA.md`
§3: 85,8 % y dato biométrico), y lo que hacía preferir las reglas era que un
modelo puede escribir un número que nadie dijo: aquí el número lo pone la
frase, no el modelo.
**Prueba independiente:** con `clinica-ai` en marcha, el modo de
demostración y el audio de prueba, «Escuchar» y «Detener» en la pestaña Signos
de un paciente con la autorización llenan las casillas como propuesta, cada
una con su frase y su hablante, y el motivo con la frase del paciente; sin
autorización, «Escuchar» dice por qué y «Dictar» sigue; el arnés da 0 números
fuera de su frase.
**Cubre:** AS-240 a AS-259.
**Solo servidor:** AS-242 (lo que no leen el borrador, las preguntas ni la
firma), AS-252 (lo que no se guarda ni llega al log) y AS-255 (el arnés, fuera
del verify). La pantalla los ve como AS-257.
**Solo interfaz:** AS-256 a AS-259. Son «Escuchar», la propuesta con su
procedencia, los hablantes y los fallos en la pestaña Signos; su mitad del
servidor es AS-240, AS-243, AS-245 y AS-251, que ya se prueban con esos
números.

### E15 — El asistente llena como lo haría el médico _(13-10-2026)_

El autor leyó el libreto de la amigdalitis con el modelo real y pidió cinco
cosas: las alergias y los antecedentes dichos llegan como **registros** de sus
tablas y no como prosa (corrige D-249 §1, D-261); cada código CIE-10 se
registra **de un toque** y sin códigos de síntoma sueltos; la receta llega
**completa** —concentración, presentación, forma, vía, dosis y unidad— con lo
deducido marcado «Nadie lo dijo»; cada medicamento pasa al borrador de la
receta **con un solo ✓**; y una pregunta no vuelve con otra redacción.

**Por qué va así:** un toque no quita el acto del médico (P1): registra por la
misma ruta y con las mismas validaciones que el botón de hoy, con el médico
como autor, y nada se registra sin él. Lo que la conversación no dijo y el
sistema deduce del CNMB se escribe, pero se marca: el médico ve qué revisar.
**Prueba independiente:** con el modo de demostración, el libreto produce en
Antecedentes «Sin alergias conocidas» e «Hipertensión arterial · Madre» con ✓;
en Diagnósticos J03.9 de un toque y ningún código R; en Receta la amoxicilina
500 mg cápsula oral, 1 cápsula cada 8 horas 7 días, y el paracetamol 500 mg
tableta oral, 1 tableta cada 8 horas, con la vía y la tableta marcadas «Nadie
lo dijo»; y cada ✓ los deja registrados o en el borrador de la receta.
**Cubre:** AS-260 a AS-279.
**Solo servidor:** AS-262 (las barreras de lo leído), AS-266 (la base enlaza
el registro de la ficha) y AS-277 (el arnés, fuera del verify). La pantalla los
ve como AS-263 y AS-265.
**Solo interfaz:** AS-261, AS-268, AS-271, AS-274 y AS-279. Son los ✓ de
Antecedentes, Diagnósticos y Receta, las marcas de lo deducido y el teléfono; su mitad del
servidor es AS-263, AS-265, AS-037, AS-267, AS-269, AS-270, AS-272, AS-073 y AS-275, que ya se prueban con esos números.

### E16 — La talla dicha con «y» y el motivo redactado _(13-10-2026)_

Lo que vio el autor al probar «Escuchar» con el modelo real (13-10-2026): el
reconocedor escribió «ciento cincuenta y ocho» como «150 y 8» y la barrera
dejó la talla en ámbar, porque «158» no está en la frase; y el motivo salió
literal, con su «Ay, señorita». La forma «decena y unidad» se lee como un
número antes de la barrera, con una regla del código, y el motivo se
propone redactado como lo escribe la enfermera, con la frase del paciente
como fuente y las mismas barreras de los signos (D-263).

**Por qué va así:** la regla es determinista, así que el número sigue sin
salir del modelo; la redacción sí sale del modelo, y por eso sólo se cree si
cada palabra, número y negación que lleva está en la frase; si no, se
propone la frase entera, como antes.
**Prueba independiente:** con el modo de demostración, el guion de Rosa
(«…la talla 150 y 8 centímetros…», «Ay, señorita, tengo un dolor de
cabeza…») propone la talla 158 con su frase y el motivo sin «Ay, señorita»,
con «Paciente · 00:07 «…»» debajo; «presión 120 y 80», «36 y medio» y «18 y
97» siguen siendo lo que eran; y el arnés da 0 números fuera de su frase.
**Cubre:** AS-280 a AS-286.
**Solo servidor:** AS-284 (el arnés, fuera del verify).
**Solo interfaz:** AS-285 y AS-286. Son la casilla «Motivo de consulta» y la
fuente del motivo en la pestaña Signos; su mitad del servidor es AS-282, que
ya se prueba con ese número.

### E17 — Lo que la prueba de Carmen enseñó _(16-10-2026)_

El autor corrió el libreto de Carmen Hidalgo (cistitis aguda) con el modelo
real y ocho cosas salieron mal, cada una con su causa en los registros: la
impresión diagnóstica dicha no llegaba a Diagnósticos, un antecedente de la
ficha escrito de otro modo se proponía otra vez, «siga con su losartán» salía
como receta, «3/10» se leía como una fecha no dicha, el motivo se cortaba en
la primera línea del paciente, una FR dicha «frecuencia cardíaca» se perdía
sin aviso, las preguntas respondidas seguían a la vista y el certificado dicho
no se proponía (D-265 §2 y §4).

**Por qué va así:** cada arreglo es una barrera o una regla en la máquina, sin
llamadas nuevas al modelo; lo dudoso se muestra con su aviso y nunca se guarda
solo (P1, P5).
**Prueba independiente:** con la transcripción de Carmen, la preparación
propone el motivo de tres líneas y la FR 16 en ámbar; Antecedentes dice «Ya
consta como HIPERTENSO»; Diagnósticos propone «Cistitis aguda» con sus
síntomas como «Incluye»; Receta no trae losartán ni anticonceptivos; y
Certificados propone «Reposo · 1 día» con su frase.
**Cubre:** AS-290 a AS-301.
**Solo servidor:** AS-301 (el arnés, fuera del verify).
**Solo interfaz:** AS-293, AS-296, AS-298 y AS-300. Su mitad del servidor es
AS-292, AS-295, AS-122 y AS-299.

### E19 — Calidad y costo del asistente en pantalla _(E2, 16-10-2026)_

`PLAN-ASISTENTE-IA.md` §7 E2. Lo que E1 (E10) y el registro de llamadas (E1)
ya guardan, contado en la base y puesto en una pantalla: por atención, qué
propuso el asistente por tarea y qué hizo el médico con cada propuesta, cuánto
costó, cuántos tokens fueron de caché y cuánto tardó; por semana y sede, lo
mismo sumado, con la adopción y la distancia mediana entre borrador y nota
firmada. Sin una palabra de texto clínico.

**Por qué va así:** para saber cómo le fue al asistente en la prueba de Carmen
hubo que leer la base a mano. Las cifras salen de `ai_run`, `ai_suggestion` y
`ai_suggestion_review` contadas por SQL; ni `ai_exchange` ni el texto de la
propuesta salen de la base —el ámbar se cuenta con una condición sobre el
JSON, sin leerlo—. Fuera del interruptor (como E12): no llama a ningún modelo.
**Prueba independiente:** contra PostgreSQL, dos atenciones de una semana en
una sede —una con intentos y propuestas en los cuatro estados, una en ámbar,
y revisiones al firmar; otra sin asistente— y una de otra sede: el desglose
de la primera y la semana de la sede dan exactamente las sumas, medianas y
conteos de esas filas; la otra sede no entra; el médico de otra atención
recibe 404; y ninguna respuesta lleva el texto sembrado.
**Cubre:** AS-345 a AS-356.
**Solo servidor:** AS-349 (lo que la respuesta no lleva).
**Solo interfaz:** AS-354, AS-355 y AS-356. Son la pantalla «Calidad del
asistente», el desglose de una atención y el ancho a 375 px; su mitad del
servidor es AS-345 a AS-353, que ya se prueban con esos números.

### E18 — Distinguir la voz del profesional, opcional _(16-10-2026)_

El reconocedor corta por silencios, no por turnos: en la prueba de Carmen una
línea juntaba la pregunta de la médica y la respuesta de la paciente. El autor
resolvió D-265 §1: cada médico o enfermero puede registrar su voz en «Mi voz» y
encender «Distinguir mi voz de la del paciente», **apagado de fábrica**. En la
escucha, la voz de la sala se separa en dos grupos y el más parecido a la
huella es el profesional; las líneas se cortan también por cambio de voz y se
corrigen hacia atrás. Se porta de SigmAI (`analisis/26-ATRIBUCION-EN-VIVO.md`),
donde dio 215/219 líneas bien al mostrarse y 219/219 al final, en medición
exploratoria.

**Por qué va así:** la huella es un dato biométrico (LOPDP art. 26): se guarda
sólo el vector, con el consentimiento de su dueño, borrable sin rastro y sin
versión; la voz del paciente se compara en memoria en `clinica-ai` y no sale
de allí. Sin huella o con el interruptor apagado, la escucha es la de hoy.
**Prueba independiente:** con el modo de demostración, `medico@` graba «Mi
voz» desde el audio de prueba, enciende el interruptor y en la escucha cada
línea lleva su nombre corto («A. Torres») o «Paciente»; con el interruptor apagado, las líneas
salen como hoy; al borrar la voz, la fila no existe.
**Cubre:** AS-310 a AS-323 y AS-529.
**Solo servidor:** AS-312 (el borrado sin rastro), AS-316 (la base sólo deja
cambiar la etiqueta), AS-319 (ningún vector de la escucha sale de `clinica-ai`)
y AS-323 (la medición, fuera del verify). La pantalla los ve como AS-320 y
AS-321.
**Solo interfaz:** AS-320 y AS-321. Son «Mi voz» en «Mi cuenta» y la etiqueta de
cada línea; su mitad del servidor es AS-310, AS-311, AS-313, AS-315, AS-317 y
AS-318.
**Pendiente:** AS-322 (las lecturas usan la etiqueta) toca la lectura de la
preparación, el borrador y las preguntas, que lleva `fix/ia-carmen`; se
construye tras fusionarla.

### E20 — La atención con menos ruido, y lo que dejó abierto Carmen _(D-267 §5, 16-10-2026)_

El autor aprobó una maqueta de la atención con menos ruido (D-267 §5): la
cabecera del paciente compacta, «Faltan N» en lugar del bloque «Para firmar»,
un solo control de voz con una píldora de grabación fija y sutil, un botón
principal por pantalla, la receta en filas numeradas y la propuesta del
asistente en una línea. Con ella se cierran tres cosas que la prueba de Carmen
dejó abiertas: el perímetro abdominal dicho dos veces (74 y luego 64) salía
como uno solo, un «3 de 10» admitía cualquier «3/10» de la nota, y «cistitis
aguda» dicha por su nombre salía tras N39.0.

**Por qué va así:** lo dudoso se muestra con sus frases y se elige con un
toque, nunca solo (P1, P5); el orden del CIE-10 es una regla sin llamada nueva.
**Prueba independiente:** con la transcripción de Carmen, la preparación
propone el perímetro abdominal en ámbar con «74 centímetros» y «64
centímetros»; Diagnósticos pone N30.0 primero; la atención se recorre a 390,
820 y 1440 px con la cabecera compacta y la píldora fija.
**Cubre:** AS-365 a AS-377.
**Solo interfaz:** AS-366, AS-370, AS-371, AS-372, AS-373, AS-374, AS-375,
AS-376 y AS-377. Son la pantalla de la atención; la mitad del servidor de
AS-366 es AS-365, la de AS-370 es la ruta del certificado de E17, y lo demás
no tiene servidor.

### E21 — Lo que enseñó la batería de libretos _(16-10-2026)_

La batería de 25 libretos (`clinica-docs/evaluacion/EVALUACION-ASISTENTE.md`
§2.1) mostró que el asistente no inventa pero pierde contra el modelo a pelo
en CIE-10 y antecedentes, y que es lento. Esta entrega mide primero lo que
`fix/ia-carmen` ya arregló, con el arnés fiel al producto (el certificado por
reglas, el orden de AS-369, las lecturas a la vez), y arregla solo lo que siga
bajo la meta: «sin alergias» dicho con un «No.» suelto, los antecedentes
familiares, el certificado dicho «por 3 días» y la cifra de adopción del
tablero (D-266 §4).

**Por qué va así:** cada arreglo es una barrera o una regla sin llamada nueva
al modelo; los días del certificado son solo los dichos (D-270 §1); lo que
cambie una cifra de la tesis se mide antes y después con su corrida.
**Prueba independiente:** con L03, Antecedentes propone «Infarto · Padre»;
con L12, «Sin alergias conocidas» desde el «No.» del paciente; con L19,
Certificados propone «Reposo · 3 días»; el tablero cuenta como atención con
asistente solo la que tuvo un intento respondido de una tarea del médico.
**Cubre:** AS-385 a AS-396 (AS-397 a AS-404, reservados para lo que pida la
medición, se escriben antes de su código).
**Solo servidor:** AS-386 a AS-388 (el arnés, fuera del verify salvo sus
pruebas).
**Solo interfaz:** AS-392. Su mitad del servidor es AS-391.

### E22 — La hoja para el paciente _(D-270 §6, D-265 §3, 16-10-2026)_

Al terminar la consulta el paciente se lleva una hoja con lo que tiene que
hacer, escrita para que la entienda: qué tiene, cada medicamento como dice la
receta, qué evitar, los signos de alarma y cuándo volver. Se porta de SigmAI
(`sigmai-api/src/modules/patient-instructions`), que la arma sin modelo desde
la receta; aquí el modelo redacta, además, las secciones en prosa desde el
Plan firmado, y la hoja se mide con Fernández-Huerta y SMOG en español.

**Por qué va así:** los medicamentos son lo que más daño hace si se reescribe,
así que nunca pasan por el modelo (P1); lo que el modelo redacta cita su
fuente y pasa barreras de cifras y fármacos, como las demás lecturas (P5); la
legibilidad avisa y no bloquea, porque la decide el médico (D-270 §6).
**Prueba independiente:** `medico@` firma una atención con receta, abre la
hoja, la ve con sus cinco secciones, los medicamentos de la receta y su
legibilidad; pide la propuesta, la corrige, la guarda y descarga el PDF.
Con el modelo diciendo otra dosis, la hoja dice la de la receta.
**Cubre:** AS-405 a AS-418 (AS-418, de la revisión clínica; AS-419,
reservado).
**Solo interfaz:** AS-416 y AS-417. Son la pantalla de la hoja y su entrada
desde la atención firmada; su mitad del servidor es AS-405 a AS-415.

### E23 — La huella se cierra con el permiso y la etiqueta con la firma _(D-269 §1–§3, D-270 §5, 17-10-2026)_

La revisión de la huella (D-269) dejó tres cabos. Una huella se quedaba
guardada —y se seguía mandando— cuando su dueño perdía `assistant:voiceprint`
o su cuenta se desactivaba; la etiqueta de una línea se podía corregir con la
atención ya firmada; y la frase que el agrupamiento no sabe a quién dar se
forzaba a «Profesional» o «Paciente». El autor resolvió las tres con su
recomendación (16-10-2026).

**Por qué va así:** la huella es un dato biométrico que sólo se justifica por
el permiso (LOPDP art. 26, minimización): al irse el permiso se va el dato, y
el borrado lo hace la base para que ningún camino —pantalla, semilla, SQL— lo
olvide. La nota firmada no cambia (REQ-005) y quién dijo cada línea es parte
de lo que el médico firmó. Una etiqueta dudosa que se muestra como cierta es
peor que ninguna; estimar cuántas voces hay y calibrar el umbral necesita
voces reales de la clínica (D-270 §5) y queda fuera.
**Prueba independiente:** `medico@` registra su voz; `admin@` quita
`assistant:voiceprint` al rol Médico y la fila desaparece con su `DELETE` en
la bitácora; con la 002 firmada la hoja muestra la etiqueta sin botón y la
API responde 409.
**Cubre:** AS-420 a AS-426.
**Solo servidor:** AS-420, AS-421, AS-422 y AS-423 (la base y la escucha). La
pantalla los ve como «Mi voz» sin registrar.
**Solo interfaz:** AS-425. Su mitad del servidor es AS-424.

### E24 — Los signos dichos en la consulta, propuestos en Signos _(D-286, 18-10-2026)_

El autor esperaba que, al detener «Escuchar» en la consulta, los signos
dichos aparecieran en Signos; hoy sólo se escribía la nota. Decidió un solo
botón (D-286 §1): la misma conversación se lee también para Signos, sin pisar
lo que tomó enfermería (§2), en paralelo a la nota (§3), y «súper seguro»:
sólo lo medido ahora a este paciente, nunca lo de antes, de otra persona, una
meta o una dosis (§5), y con quién lo dijo cuando la huella lo sabe (§6).

**Por qué va así:** la lectura es la de la preparación (AS-245 a AS-251), con
su barrera; lo nuevo son dos filtros que se suman y no se sustituyen —el
modelo dice de cada valor si es de ahora, y una lista cerrada de palabras
excluye la frase entera— y la etiqueta de la huella en lugar de deducir quién
habla. Se activa sólo si la medición del reservado no mezcla ningún valor
(`ASSISTANT_CONSULTATION_VITALS`, apagado de fábrica).
**Prueba independiente:** con el modo de demostración y el audio de prueba,
el médico escucha, detiene, abre Signos y ve la propuesta con su frase; una
casilla ya tomada no cambia y dice lo que se dijo; enfermería recibe 403; el
arnés da 0 valores mezclados en el reservado.
**Cubre:** AS-427 a AS-441.
**Solo servidor:** AS-433 (lo que no se guarda ni llega al log), AS-436 (el
arnés, fuera del verify) y AS-439 (la guarda de arranque, D-286 §7). La pantalla los ve como AS-437.
**Solo interfaz:** AS-437, AS-438 y AS-441 (retirados por E26, D-291). Su mitad del servidor es AS-427 a AS-432, AS-434 y AS-440.

### E25 — La hoja dice qué hacer en casa, con palabras respetuosas y sin repetir _(D-290, 18-10-2026)_

El autor vio en una hoja real «Qué evitar» con «Beba abundante agua», «hacer
pis», la fiebre dos veces y cada signo de alarma con «Vuelva» bajo un título
que ya lo dice. La sección pasa a «Qué hacer en casa», el título de los signos
dice la acción y debajo a quién acudir, la instrucción al modelo pide acciones
concretas, palabras respetuosas, una idea por línea y signos sin el verbo
genérico, y el servidor quita los repetidos exactos y avisa de los
coloquialismos al médico.

**Por qué va así:** las guías de comunicación (CDC, Project RED) piden decir
cómo hacer la conducta, con palabras comunes y sin coloquialismos, y a quién
llamar si aparece un signo; un título que no casa con su contenido confunde
más que ninguno. El modelo no deja de citar: las barreras de AS-412 a AS-414
no cambian, y la red de repetidos sólo quita lo idéntico. La revisión clínica
añadió que la cita compara también las cifras y que ningún signo de la receta
se pierde en la propuesta (AS-452).
**Prueba independiente:** `medico@` abre la hoja y ve «Qué hacer en casa» y,
bajo los signos, el teléfono y la dirección de la sede; pide la propuesta y no
ve una frase dos veces; el PDF dice lo mismo. El arnés da 0 inventados y 0
coloquialismos en el set de desarrollo.
**Cubre:** AS-445 a AS-452.
**Solo servidor:** AS-447 (la instrucción) y AS-450 (el arnés, fuera del
verify).
**Solo interfaz:** AS-451. Su mitad del servidor es AS-445, AS-446, AS-448 y
AS-449.

### E26 — Un solo «Escuchar» que cambia con la pestaña _(D-291, 18-10-2026)_

Leer los signos de toda la consulta (E24) propuso 74 de 114 en su reservado
(64,9 %): el filtro que impide mezclar valores de antes o de otra persona
descarta frases enteras. Dictarlos (E15) acertó 92 de 92 en el suyo, porque
quien pulsa dice sólo signos de ahora y de ese paciente. El autor pidió un
solo botón en la cabecera que diga lo que va a hacer según la pestaña:
«Escuchar signos» en Signos, que dicta a sus casillas, y «Escuchar consulta»
en las demás, que escribe la nota como antes de E24.

**Por qué va así:** se reusa el dictado de E15 tal cual —la misma ruta, la
misma revisión antes de guardar—; lo nuevo es sólo de pantalla: el rótulo,
que el modo quede fijo hasta «Detener» y que lo dictado espere a Signos si se
cambió de pestaña. La consulta deja de pedir la lectura de signos de E24, que
sigue en el servidor tras su interruptor, apagado de fábrica (AS-428).
**Enmienda (19-10-2026, D-291 §2 cambiada por el autor):** «Escuchar signos»
deja de grabar como «Dictar» y abre la escucha de la preparación (E14,
AS-256…AS-259): la transcripción queda guardada, la lectura dice quién habló
y de qué frase sale cada valor, y propone el motivo (AS-454, AS-460).
**Prueba independiente:** `medico@` abre una atención: en Nota ve «Escuchar
consulta»; en Signos, «Escuchar signos»; dicta con el audio de prueba, va a
Nota mientras se graba y la píldora sigue diciendo «Escuchando signos»;
detiene, vuelve a Signos —con su punto— y ve los signos propuestos, que sólo
se guardan con «Confirmar lo dictado» y «Guardar signos». La escucha de la
consulta no deja nada en Signos.
**Cubre:** AS-453 a AS-456 y AS-461.
**Solo interfaz:** AS-453, AS-454, AS-455 y AS-456. Su mitad del servidor es
AS-180 a AS-187 y AS-196 (el dictado); AS-427 y AS-428 siguen, sin quien los
pida desde la pantalla.

### E27 — Los signos dictados, leídos por el asistente _(18-10-2026)_

El dictado de E15 nunca tuvo modelo: whisper.cpp transcribe y unas reglas
leen. Con E26 «Escuchar signos» quedó sólo con esas reglas, y el autor lo
pidió al revés: «tan solo que la IA no esté funcionando se queda el dictado;
caso contrario no». Lo transcrito pasa por el lector de la preparación
(E14, el mismo que propone el motivo), y las reglas leen sólo si él no puede.

**Prueba independiente:** con el proveedor falso, dictar «presión ciento
veinte sobre ochenta y el pulso en setenta y dos» y recibir la propuesta del
asistente; con el proveedor caído, recibir la de las reglas sin error.
**Cubre:** AS-457, AS-458.

### E28 — Lo que enseñó la consulta de prueba del 20-10-2026 _(D-292, 20-10-2026)_

En una consulta de control de hipotiroidismo con el modelo real, el médico
dijo «le resumo entonces hipotiroidismo» y el reconocedor dejó «estable» en
la línea siguiente: la impresión se marcó «Nadie lo dijo» y la codificación
propuso E07.9 desde el motivo. «Podría preguntar» repitió preguntas ya
hechas cuyas respuestas cortas el reconocedor perdió; la receta dejó vacíos
los signos de alarma y las recomendaciones que el médico sí dijo; Exámenes
dijo «no encontró» cuando lo encontrado ya estaba propuesto; y la atención
tenía dos «Motivo de consulta», uno en Signos y otro en la Nota. El autor
decidió uno solo, en la Nota (D-292 §1), «Subsecuente» en los controles
(§2) y un botón por cosa (§3).

**Por qué va así:** cada arreglo se queda en la barrera que ya existía —la
línea siguiente que ya acepta AS-368, la frase de origen de AS-247—, sin
creer más de lo que se dijo.
**Prueba independiente:** con el modo de demostración, una consulta de
control cuyo resumen cae en dos líneas deja la impresión en el Plan y el
diagnóstico como «Subsecuente»; las preguntas ya hechas no vuelven; la
receta propone los signos de alarma y la recomendación con su frase; Signos
no pide el motivo.
**Cubre:** AS-462 a AS-469.
**Solo interfaz:** AS-468 y AS-469. Son «Escuchar signos» con el dictado
tras la consulta y la pantalla encendida mientras se graba; su mitad del
servidor es la del dictado (AS-180 a AS-187, AS-457) y la de la escucha, que
no cambian.

### E29 — Lo que no es seguro se propone en ámbar _(D-293, 24-10-2026)_

El autor, tras la consulta de prueba con ruido («legotiroxina de 50
gramos»: la receta salió vacía): «proponer siempre en ámbar cuando algo no
está seguro… nunca dejar nada; si algo no está claro, hacer la sugerencia:
es peor que se pierda». Lo que el asistente oyó y no puede respaldar del
todo ya no se descarta: se propone en ámbar, con la frase de la nota y el
motivo de la duda, y el médico lo confirma con un toque, lo corrige o lo
descarta. Lo dicho claramente retirado, negado o descartado se ve como tal,
con su frase, y no se registra ni se receta desde la propuesta.

**Por qué va así:** las barreras de las rondas de revisión (AS-063, AS-103,
AS-028, AS-389, AS-462, AS-476) siguen decidiendo lo que es seguro; lo que
antes tiraban ahora se ve. El ámbar nunca entra con lo verde: cada cosa en
ámbar pide su propio toque, también en el servidor.
**Prueba independiente:** con el modo de demostración o un proveedor falso,
una nota con «Legotiroxina de 50 gramos, una tableta al día» propone
«¿Levotiroxina?» en ámbar sin concentración; «Se suspende el ibuprofeno» se
ve como «No se receta» sin «Añadir»; un examen «previo» o fuera del
catálogo se ve en ámbar; «Se descarta neumonía» se ve como descartada.
**Cubre:** AS-486 a AS-502.
**Solo interfaz:** AS-491, AS-494, AS-496, AS-498 y AS-500: la mitad visible de lo que el servidor ya marca.

### E30 — «Uso continuo» en la receta propuesta _(D-293 §6, 24-10-2026)_

La nota de L13 dice «levotiroxina … de uso continuo»: la propuesta trae
«Uso continuo» y deja la cantidad a dispensar en ámbar para el médico, sin
calcularla; Historia la cuenta como activa sin fin, y la hoja dice «De uso
continuo».

**Prueba independiente:** con el modo de demostración o un proveedor falso,
una nota con «Levotiroxina 50 microgramos, una tableta al día, de uso
continuo» propone la línea con `continuousUse: true` y `quantity: null`;
«Continuar amoxicilina 500 mg cada 8 horas por 3 días» no.
**Cubre:** AS-503 a AS-507.
**Solo interfaz:** AS-505.

### E31 — «Uso continuo sin renovar» en Historia _(D-296 §4, 25-10-2026)_

Un medicamento de uso continuo cuenta activo seis meses de calendario desde
su última receta; después va a «Uso continuo sin renovar», nunca a
«Terminados».

**Prueba independiente:** una levotiroxina de uso continuo emitida hace siete
meses llega `NOT_RENEWED` en `GET /patients/:id/clinical-history` y se ve en
«Uso continuo sin renovar» con «sin renovar desde el …»; otra emitida hace
cinco meses sigue `ACTIVE`.
**Cubre:** AS-508.

### E36 — La presentación sustituida, en «Terminados» _(D-308, 27-10-2026)_

D-297 §1: si hay activa otra presentación del mismo principio, la anterior
deja de salir «sin renovar». `planes/fix-signos-altitud-sustituidos.md`.

**Prueba independiente:** levotiroxina 100 mcg de uso continuo de hace nueve
meses y 112 mcg de uso continuo de hace cinco: la de 100 mcg llega `ENDED` con
`supersededBy` y se ve en «Terminados» con «sustituido por Levotiroxina 112
mcg el …»; un enalapril sin renovar junto a un losartán activo sigue «sin
renovar».
**Cubre:** AS-535.

### E37 — El asistente sabe que el paciente viene referido _(D-306 §4, 27-10-2026)_

`planes/feat-llegada-referido-inicio.md`. **Prueba independiente:** abrir la
atención de una llegada referida de «Centro de Salud Tipo C» y comprobar que
el contexto que se manda al proveedor lo dice como dato de la llegada, y que
no lleva la hoja.
**Cubre:** AS-536.

### E38 — La historia del paciente como contexto, apagada hasta medir _(D-306 §6, D-313, 28-10-2026)_

Con el interruptor de la sede encendido, el borrador, «Podría preguntar» y los
diagnósticos reciben, dentro de la ficha, los medicamentos activos, las tres
últimas consultas firmadas y los resultados todavía alterados, cada uno con su
antigüedad; nada de eso se escribe como dicho hoy. Apagado —como se fusiona—,
el pedido es el de antes. `planes/feat-ia-contexto-historia.md`.

**Prueba independiente:** con la sede encendida, una paciente con losartán
activo, una consulta firmada de hace 40 días con «Plan: losartán 50 mg» y una
glucosa de 182 mg/dL de hace 20 días recibe en el pedido del borrador
«Medicamentos activos», «Consultas anteriores» y «Resultados alterados»; una
glucosa alta de hace dos meses seguida de una normal no va; la frase «Toma
losartán 50 mg» citada a una línea que no lo dice queda «Nadie lo dijo».
Apagada, el pedido es byte a byte el de main. La receta y los exámenes
propuestos no reciben nada de esto.
**Cubre:** AS-537 a AS-547.
**Solo servidor:** AS-537 a AS-547.

### E39 — Un solo patrón para toda la IA _(D-320, 29-10-2026)_

Cuando el asistente o `clinica-ai` no responden, la atención lo dice antes de
pulsar nada y sus botones quedan deshabilitados con el motivo; ninguna
propuesta desaparece en silencio. Diagnósticos, receta, exámenes y ficha se
aceptan de uno en uno; «Aceptar todo» queda en la nota, la hoja del paciente
y los signos, y en la nota es una sola petición atómica. `planes/feat-ia-flujo-unificado.md`.

**Prueba independiente:** con `clinica-ai` apagado, `GET …/assistant/status`
responde `service: unreachable` sin llamar al modelo y la banda del paciente
lo dice; «Proponer» se ve deshabilitado. Con tres secciones propuestas,
«Aceptar las 3» manda una sola petición que deja la nota en la revisión
siguiente y las tres aceptadas; con una de ellas ya descartada en otra
pestaña, la nota no cambia y ninguna queda aceptada.
**Cubre:** AS-548 a AS-557.
**Solo servidor:** AS-548, AS-549.
**Solo interfaz:** AS-550 a AS-557.

### E40 — Lo que el asistente envía _(estudio `ia-lo-que-se-envia.md` §14, 30-10-2026)_

Una frase de la nota con una fecha ya no se pierde en CIE-10, receta,
exámenes ni en la hoja del paciente, y lo propuesto no lleva la fecha
corrida; las instrucciones anuncian los marcadores que el seudonimizador
escribe; las marcas de bloque llegan al modelo y ningún dato finge una.
`planes/fix-ia-envio-3010.md`.

**Prueba independiente:** con un seudonimizador falso que corre las fechas
30 días, «Amoxicilina 500 mg hasta el 05/11/2026» de la nota vuelve como
línea de receta con su frase y su fecha; una nota que escribe `</nota>` llega
al modelo con la marca rota.
**Cubre:** AS-558 a AS-560.
**Solo servidor:** AS-558 a AS-560.

### E41 — Lo que el asistente comprueba y lo que sus instrucciones dicen _(estudio `ia-lo-que-se-envia.md` §14, 30-10-2026)_

Una frase del borrador que cambia una cifra de su línea sale en ámbar; el
dictado de signos tiene su propia instrucción; los JSON de ejemplo son
respuestas válidas de su esquema; la elección de la presentación recibe la
forma con su nombre. `planes/fix-ia-barrera-borrador-3010.md`.

**Prueba independiente:** «Amoxicilina 500 mg cada 8 horas por 7 días» que
cita «amoxicilina de quinientos cada ocho horas por diez días» se propone en
ámbar; la misma frase con «por 10 días» o «por diez días», no.
**Cubre:** AS-561 a AS-564.
**Solo servidor:** AS-561 a AS-564.

### E42 — Ningún identificador sale, y lo escrito entre «<» y «>» tampoco se pierde _(estudio `ia-lo-que-se-envia.md` §14, obs. 12; 30-10-2026)_

La comprobación final de lo que vuelve del seudonimizador reconoce también
los teléfonos y las cédulas escritos por grupos, con una sola regla para el
adaptador y las nueve funciones; lo que un paciente o un médico escribió entre
«<» y «>» llega al modelo como dato. `planes/fix-ia-identificadores-3010.md`.

**Prueba independiente:** un seudonimizador que devuelve «llamar al (02)
234-5678» o «CI 17 1234 5675» no deja salir nada; «Sat < 90 … FC > 100» y una
fecha «05-10-2026 10:30» salen; «me duele <mucho>» llega como «me duele < mucho>».
**Cubre:** AS-565, AS-566.
**Solo servidor:** AS-565, AS-566.

### E43 — El CIE-10 solo con la sede de la atención, y el ámbar de una cifra dice por qué _(estudio `ia-lo-que-se-envia.md` §14, obs. 11; 30-10-2026)_

La lectura de los problemas manda los diagnósticos anteriores de la sede de
la atención, como el borrador y las preguntas, y no los de todas las sedes
que lee quien la pide; y una frase del borrador en ámbar por una cifra, un
lado o un periodo que su línea no dice lo dice así, no «Nadie lo dijo».
`planes/fix-ia-minimizar-y-motivo-3010.md`.

**Prueba independiente:** un médico que lee dos sedes pide los problemas de
una atención de la primera: lo enviado lleva el diagnóstico de esa sede y no
el de la otra. «Amoxicilina 500 mg por 7 días» sobre «por diez días» se ve
en ámbar con «Esa cifra nadie la dijo»; «dolor en rodilla derecha» sobre
«me duele la rodilla», con «Ese lado nadie lo dijo»; «Amoxicilina 250 mg
cada 12 horas por 7 días» sobre la misma línea, con «Nadie lo dijo».
**Cubre:** AS-567, AS-568.
**Solo servidor:** AS-567.

### E44 — El lado que la frase omite, la levotiroxina sin unidad y lo que el modelo da al paciente en un dictado _(D-325 §3 a §5; 31-10-2026)_

Una frase del borrador que escribe la parte del cuerpo sin el lado que su
línea dice sale en ámbar con su motivo; la levotiroxina sin unidad dicha
también; y en un dictado de signos lo que el modelo da al paciente queda
en duda en su casilla. `planes/fix-ia-barrera-lado-y-paciente-3110.md`.

**Prueba independiente:** «Dolor de rodilla» sobre «me duele la rodilla
derecha» se ve en ámbar con «Falta el lado que se dijo»; «Dolor de rodilla
derecha», no. «Levotiroxina 100 mg» sobre «levotiroxina de cien», en ámbar.
En un dictado, «Pesa como setenta kilos» dado al paciente deja el peso
vacío y marcado; dado a quien mide, se propone.
**Cubre:** AS-569 a AS-571.
**Solo servidor:** AS-570, AS-571.

### E45 — «Proponer exámenes» sin la autorización de grabar lee solo la nota _(D-254 §6; 31-10-2026)_

Sin la autorización de grabar vigente, «Proponer exámenes» no manda la
conversación al proveedor: lee solo la nota, como el CIE-10 y la receta.
`planes/fix-ia-examenes-sin-autorizacion-3110.md`.

**Prueba independiente:** con la autorización revocada, una atención cuya
nota pide una biometría y cuya conversación pide una ecografía propone la
biometría y no la ecografía, y lo enviado al proveedor no lleva la
conversación; con la autorización vigente, propone las dos. Sin nota, con
la autorización revocada, responde `ASSISTANT_NOTE_EMPTY` sin llamar a
nadie.
**Cubre:** AS-572.
**Solo servidor:** AS-572.

### E46 — La fecha de control de la hoja sale de la cita agendada _(D-324 b, 31-10-2026)_

La hoja propuesta trae la fecha de la cita de control que el paciente ya
tiene agendada; sin cita, las frases del Plan que la dicen, tal cual; y si no
hay ninguna, no inventa una. El modelo ya no escribe fechas de control.
`planes/feat-hoja-fecha-control-cita-3110.md`.

**Prueba independiente:** con una cita reservada tras la atención para el
paciente con el mismo médico en la misma sede, «Proponer» deja en «Cuándo
volver» «Su próxima cita es el …» con su día, fecha y hora; sin cita, la
frase del Plan «Control el 15/11/2026 en ayunas» tal cual; sin cita ni
fecha en el Plan, ninguna línea de fecha. Con la línea del sistema, una
frase del modelo «Regrese en noviembre» no se propone.
**Cubre:** AS-574.
**Solo servidor:** AS-574.

### E32 — Las propuestas, iguales en todas partes; «talla 1 con 40» _(25-10-2026)_

La talla dicha en metros con una palabra en medio se propone; la ficha no
vuelve a proponer lo que ya tiene o lo que ya se aceptó; y todas las
propuestas se ven y se aceptan igual, con un «Aceptar los N».

**Prueba independiente:** «perfecto talla 1 con 40 ahora le voy a medir la
cintura» propone 140 cm, y «su mamá mide 1 con 50» no propone nada. Con tres
borradores, «sin alergias» y «padre: infarto» se ven una sola vez cada uno, y
ya no se ven después de aceptarlos. La propuesta de «creatinina, electrolitos
y perfil lipídico» se ve en tres filas con «Aceptar los 2»: la creatinina tiene
dos candidatos y se elige en su propia fila.
**Cubre:** AS-509 a AS-513, y AS-532: «Aceptar los N» en el CIE-10 pide
antes el principal (D-299 §1, D-308).
**Solo interfaz:** AS-511 a AS-513, AS-532.

### E33 — Borrar ahora las transcripciones de una sede _(D-294 §3, 26-10-2026)_

El día que el autor cierra la evaluación con pacientes reales, administración
borra de una vez, por sede, lo que se guardó de la conversación —las frases de
la escucha de la consulta y de la preparación, y los textos que el asistente
mandó y recibió— sin esperar a la purga de AS-015 y AS-057. Quedan la nota
firmada, las propuestas y sus decisiones, los intentos de `ai_run` y las cifras
de la evaluación: «dejar solo lo medido».

**Prueba independiente:** contra PostgreSQL, con dos sedes con frases e
intercambios, borrar la sede A deja cero frases y cero intercambios en A y los
mismos de antes en B (control positivo); la nota firmada, las propuestas, los
`ai_run` y la telemetría de A siguen iguales; queda una fila del borrado con
quién, cuándo y cuánto, que la base no deja cambiar ni borrar; la escucha de
esas atenciones dice cuándo se borró; sin `assistant:erase-transcripts`, 403.
**Cubre:** AS-520 a AS-528 y AS-530.
**Solo interfaz:** AS-526 y AS-528. Su mitad del servidor es AS-520, AS-524 y
AS-525.
**Fuera del sistema:** AS-527. D-360 §2: retirado el 24-11-2026 con «Tiempo por tarea» y el módulo `telemetry`; ya no hay evaluación que cerrar, y borrar todas las sedes sigue en Parámetros (AS-526).

### E34 — Lo dicho «en la casa» o «anoche» no se propone _(D-298, 26-10-2026)_

Un valor dicho con una marca de otro momento o de otro lugar —en su frase, o
en la siguiente de la misma persona— deja la casilla vacía, con reglas y con
asistente, en el dictado, la preparación y la consulta; y el número que se
cree por una pista sin nombre de signo va pegado a ella.

**Prueba independiente:** se dicta «Pulso ochenta. Temperatura en la casa
treinta y nueve»: se propone el pulso 80 y la temperatura queda vacía, para
escribirla; con «… Temperatura treinta y seis y medio» al final se propone
36,5. «Tenía treinta y nueve. Eso fue anoche.» no propone nada, y «Está
respirando con dificultad, treinta y ocho» no propone frecuencia
respiratoria.
**Cubre:** AS-514, AS-515.

### E47 — El audio temporal de la escucha _(ADR-014 E1, D-336 §1, 01-11-2026)_

La pasada definitiva de ADR-014 (E2) necesita volver a oír la consulta entera.
Esta entrega pone el almacén temporal y sus borrados, detrás de un interruptor
apagado: con él apagado nada cambia. Encendido, el audio que la escucha ya
acepta se guarda cifrado en un depósito propio del MinIO y se borra al
detener, al revocar, al descartar, al borrar ahora y, en todo caso, a las
24 h. Nada lo lee todavía salvo sus pruebas y la interfaz que usará E2.
`planes/feat-escucha-audio-temporal.md`.

**Prueba independiente:** con el interruptor encendido y un MinIO real, una
escucha de 70 s deja tres trozos cifrados (lo que hay en el depósito no
contiene el audio, y cambiado un byte no se descifra) que se leen de vuelta
por intervalo; detenerla los borra del depósito y deja en la bitácora el
guardado y el borrado; lo de otra atención y del otro ámbito sigue. Con el
interruptor apagado, ninguna fila ni objeto.
**Cubre:** AS-053, AS-575 a AS-580.
**Solo servidor:** AS-053, AS-575 a AS-580. Esta entrega no tiene pantalla.

### E48 — La API conduce la pasada definitiva y guarda las palabras _(ADR-014 E4a, 01-11-2026)_

La pasada definitiva de `clinica-ai` (ADR-014 E2, CAI-036) vuelve a oír el
audio guardado; esta entrega la pide mientras se escucha y al «Detener», guarda
las palabras confirmadas y su avance, sobrevive a reinicios y borra el audio
cuando lo definitivo queda guardado. Detrás de `ASSISTANT_FINAL_PASS`, apagado:
con él apagado nada cambia, y nada de lo que se lee hoy lee las palabras (E5).
`planes/feat-pasada-definitiva-api.md`.

**Prueba independiente:** con el interruptor encendido, MinIO y PostgreSQL
reales y un doble de `final-pass` con el contrato de `clinica-ai`, una escucha
de 40 s pide la pasada cada 5 s, guarda sus palabras en orden y, al
«Detener», pide el cierre, guarda las últimas y borra el audio; reiniciada la
API a mitad, retoma sin duplicar ni perder palabras; revocada la autorización,
no se pide ni se guarda nada más; sin el audio, queda `audio-missing`.
**Cubre:** AS-581 a AS-588.
**Solo servidor:** AS-581 a AS-588. Esta entrega no tiene pantalla.

### E49 — Una conversación definitiva, con quién dijo cada palabra _(ADR-014 E4b-api y E5, 01-11-2026)_

La API manda a la pasada definitiva la sesión y la huella para que `clinica-ai`
diga quién dijo cada palabra (E3, CAI-042 a CAI-047), la guarda en cada
palabra y la corrige mientras la pasada sigue; arma con ellas los turnos de la
conversación y los da a la pantalla (`final`); y, con su propio interruptor,
los lectores —signos, borrador, preguntas, órdenes y preparación— leen una
sola conversación hecha de esos turnos. La firma con alta espera la
definitiva con un tope (D-338). Detrás de `ASSISTANT_FINAL_PASS` y
`ASSISTANT_FINAL_TURNS_READING`, apagados: con ellos apagados nada cambia.
`planes/feat-conversacion-definitiva-api.md`.

**Prueba independiente:** con los dos interruptores encendidos, PostgreSQL y un
doble de `final-pass` con el contrato de E3, una escucha guarda la voz de cada
palabra y aplica los cambios de voz hasta el cierre; la lectura de la escucha
da los turnos con «no-se» dentro; «frecuencia» | «cardíaca» | «90» partidos en
tres líneas provisionales se leen como un signo del profesional; una frase del
paciente no se toma como dictado; apagados, todo como hoy.
**Cubre:** AS-589 a AS-598, AS-322.
**Solo servidor:** AS-589 a AS-598, AS-322. La pantalla es de `clinica-web`
(`feat/conversacion-definitiva-web`).

### E50 — «Proponer de nuevo» igual en toda la atención, y el ámbar que quedó fuera _(autor, 02-11-2026)_

El autor vio «Proponer de nuevo» de dos formas —un botón de contorno sin
icono encima de la transcripción en Signos, y la acción del asistente en la
línea «Asistente · …» de la Nota— y creyó que «Aceptar» no funcionaba porque
lo marcado en ámbar no entró y desapareció. Solo interfaz; la regla del ámbar
no cambia (D-349). `planes/fix-proponer-de-nuevo-igual.md`.

**Prueba independiente:** en Signos con una lectura, «Proponer de nuevo» sale
con el destello del asistente en la línea «Asistente», a la derecha, como en la
Nota; en la Nota, aceptar una sección con dos frases en ámbar sin tocar deja
dicho en la sección que quedaron fuera, con las dos frases a la vista, y
tocar una la añade a lo aceptado.
**Cubre:** AS-599, AS-600.
**Solo interfaz:** AS-599, AS-600.

### E51 — El diagnóstico probable de la consulta, contrastado con los resultados _(D-350, 02-11-2026)_

Cuando la nota no da la impresión diagnóstica, «Proponer por problema» deja de
proponer un código por síntoma: propone el diagnóstico presuntivo que los
síntomas y los exámenes pedidos apuntan, y hasta dos más «en estudio», cada uno
con las frases de la nota que lo respaldan y marcado como sugerido por el
asistente; y lo contrasta con los resultados ya registrados de las órdenes de
la atención y de los últimos 14 días. `planes/feat-diagnostico-presuntivo.md`.

**Prueba independiente:** con el proveedor de prueba, una nota con cefalea,
fiebre y tos y un hisopado de influenza pedido, sin impresión diagnóstica,
propone «Influenza» sugerida con sus frases y el hisopado pedido para
estudiarla; con el resultado positivo de la atención, la línea que la apoya y,
aun así, certeza propuesta presuntiva; con «Impresión diagnóstica: faringitis
aguda», nada sugerido (control). Registrar uno sugerido exige `confirmed: true`.
**Cubre:** AS-601 a AS-606.
**Solo servidor:** AS-601 a AS-605. AS-606 es de `clinica-web`.

### E52 — La huella nombra al profesional como en vivo, y la voz dudosa no es de nadie _(D-351, 03-11-2026)_

La pasada definitiva nombra al profesional por cercanía relativa a la huella
(CAI-044 corregido, en `clinica-ai`), y la API deja de pegar una palabra
«no-se» al turno de otra persona (AS-592) y de leerla como de la paciente en
la preparación (AS-607). `planes/fix-huella-relativa.md`.

**Prueba independiente:** con palabras `other-1` | `unsure` | `professional`,
lo dudoso es un turno sin voz, que se corrige a mano; cuatro dudosas entre dos
de la paciente, también (tres, dentro: control). Una preparación sin turno del
profesional y con «peso 56 kilos» propone el peso; con la enfermera
reconocida, «¿Cuánto pesa?» | «Setenta kilos.» dudoso no propone nada. Una preparación con todas sus líneas
«no-se» que dicen «peso 56 kilos» propone el peso; la misma frase en un turno
`other-1`, nada (control).
**Cubre:** AS-592, AS-594, AS-607.
**Solo servidor:** AS-592, AS-594, AS-607.

### E53 — Lo que enseñaron las 10 grabaciones: la corrección, los valores iguales y los grados _(D-352, 03-11-2026)_

El autor grabó en vivo, con dos personas más, los 10 guiones del consultorio.
En la preparación, «Frecuencia cardíaca 88.» | «Perdón,» (voz dudosa) | «86.»
proponía 88; dos signos con el mismo número (peso 78 y pulso 78; diastólica 92
y saturación 92) quedaban en duda; «Termómetro. 36 grados con 8.» ponía en duda
la respiración de antes y no leía la temperatura; y «suturación», como oyó
whisper «saturación», daba su 96 al pulso. `planes/fix-turnos-y-lectura.md`; en
`clinica-ai`, CAI-043 corregido y CAI-050 (los bordes de turno).

**Prueba independiente:** con las palabras de `prep-02` tal como las da la
pasada definitiva, la lectura propone pulso 86, diastólica 92, saturación 92,
respiración 20 y temperatura 36,8; una línea dudosa con un número («Perdón,
70.») sigue sin ser la toma (control); «Frecuencia cardíaca 88.» y «Frecuencia
cardíaca 86.» sin nada entre ellas siguen pidiendo elegir (control).
**Cubre:** AS-608, AS-609, AS-610.
**Solo servidor:** AS-608, AS-609, AS-610.

### E54 — La voz deja de filtrar lo que se lee _(D-353 §1, 03-11-2026)_

La preparación del autor del 03-11 (habló él solo) salió con «el peso tiene 65
kilos» y «el perímetro abdominal está en 65» oídos bien, pero con trozos «no-se»
y «otra voz 1»: la lectura los borraba por su voz y no propuso ni el peso ni el
perímetro. Desde D-353 §1 ninguna frase se deja de leer por quién la dijo, y una
frase que la voz partió en trozos se lee entera. `planes/fix-lectura-sin-filtro-voz.md`.

**Prueba independiente:** con las palabras de esa preparación tal como las dio la
pasada definitiva, las reglas proponen peso 65, talla 170, perímetro abdominal
65, presión 120/90, pulso 80, respiración 16, temperatura 36,5 y saturación 98,
cada uno citando su frase entera; la misma frase en un turno marcado a mano como
de la paciente no propone nada (control); «Me tomé 38 en la casa» de otra voz
sigue apartado por lo que dice (AS-514, control); y la respuesta del modelo que
da un valor de una línea «no-se» o `other-n` se cree si el modelo no la dio a la
paciente.
**Cubre:** AS-611, AS-612.
**Solo servidor:** AS-611, AS-612.

### E55 — La escucha de la preparación propone las alergias y los antecedentes _(D-388 bloque 2, 03-12-2026)_

D-388 C (autor, 03-12-2026): al detener «Escuchar signos», la lectura de la
ficha de AS-260 lee también la conversación de la preparación, y la enfermera
ve lo que propone, con su frase, su minuto y quién la dijo, y lo acepta o lo
descarta; lo que no toque le llega al médico como propuesta.
`planes/feat-preparacion-alergias.md`.

**Prueba independiente:** con el proveedor falso, una preparación donde el
paciente dice «soy alérgico a las sulfas» propone «Sulfas» a la enfermera con
su frase y «Paciente»; la acepta y queda sin confirmar (EN-323); otra
propuesta que no toca le sale al médico en Antecedentes con «Dicho en la
preparación»; la misma alergia dicha en la consulta se ve una vez.
**Cubre:** AS-623 a AS-628.
**Solo interfaz:** AS-627, AS-628.

### E56 — Lo que la enfermera oyó y no tocó, donde receta el médico _(D-394, 03-12-2026)_

D-394 B (autor, 03-12-2026): las propuestas de alergia de la preparación que
nadie aceptó ni descartó salen en el aviso de Receta y en la cabecera, sin
depender de `assistant:use`. `planes/fix-alergias-sin-confirmar-ajustes.md`.

**Prueba independiente:** con una propuesta «Sulfas» de la preparación sin
tocar, un médico sin `assistant:use` la ve en la Receta con su frase y quién
la dijo, la acepta y queda registrada y enlazada; otra la descarta y deja de
verse; una propuesta de antecedente no sale.
**Cubre:** AS-629 a AS-631.
**Solo interfaz:** AS-631.

### E57 — El ✓ de un «sin alergias» oído pregunta antes _(D-398, 03-12-2026)_

D-398 B (autor, 03-12-2026). `planes/fix-sin-confirmar-en-documentos.md`.
**Prueba independiente:** un médico pulsa ✓ en una propuesta «Sin alergias
conocidas» y la pantalla pregunta «¿Preguntó al paciente?»; cerrarla no la
registra, Confirmar sí; una propuesta de alergia sigue de un toque.
**Cubre:** AS-632.
**Solo interfaz:** AS-632.

### E58 — Proponer una sola vez, sobre la transcripción terminada _(ADR-017 D, D-417 a D-419, 03-12-2026)_

`planes/feat-escucha-una-pasada.md`. Sin escucha en vivo; la pasada cada 5 s
es lo que se ve; todo se propone una vez, con C6 lista (o con la pasada si C6
falla, dicho); citas por solape y borrador por versión de la transcripción.
**Prueba independiente:** una consulta escuchada y detenida no propone nada
hasta que C6 queda lista; entonces llega un borrador y sus citas abren su
línea aunque C6 haya movido los bordes; «Proponer» otra vez devuelve el mismo;
con C6 fallida llega igual, marcado; con la pestaña cerrada sin «Detener», a
los 5 min se detiene sola y propone.
**Cubre:** AS-644 a AS-655.
**Solo interfaz:** AS-653 a AS-655.

### E59 — La propuesta única no se pierde ni se adelanta _(seguimientos de ADR-017 D y D-423 B, 03-12-2026)_

`planes/fix-propuesta-robusta.md`. Lo que dejó dicho la revisión de `feat/escucha-una-pasada`, sobre el camino de
por-tramos.
**Prueba independiente:** la API cae entre guardar la tanda terminada y avisar; al arrancar, la propuesta llega una vez.
Signos recargada antes de terminar muestra sola los signos leídos. Una cuenta que perdió su permiso no propone en
segundo plano. Un borrador cuya transcripción cambió no se escribe sobre la vieja.
**Cubre:** AS-678 a AS-684.
**Solo interfaz:** AS-682, AS-684.

## Criterios de éxito

- **SC-089** — Con `ASSISTANT_ALLOW_REMOTE` distinto de `true`, el número de
  peticiones de red a un proveedor es **cero**, haya o no claves.
- **SC-090** — Ninguna fila de `ai_run`, línea de log ni mensaje de error del
  módulo contiene texto del prompt, de las instrucciones ni de la respuesta.
- **SC-091** — En el set simulado (`eval/casos/nota.json`, 10 consultas
  inventadas, 105 hechos) y en el reservado (`eval/casos/nota-reservada.json`,
  8 consultas que no se usan para ajustar el prompt), el borrador del producto
  trae **0 secciones inventadas** —ninguna fuera de la plantilla ni ninguna
  cuyas frases sean todas «Nadie lo dijo»— y **≥ 95 %** de los hechos
  esperados de las secciones que escribe (E-049: 105/108), con el proveedor
  principal. Los hechos de diagnóstico se informan aparte: el borrador no
  escribe diagnósticos (D-249 §2 y §10).
- **SC-092** — En esa misma corrida, el **p90** de lo que tarda un borrador es
  **≤ 15 s** (plan §5).

- **SC-093** — En el set simulado (`eval/casos/nota.json`) y en el reservado,
  con el proveedor principal: **0** preguntas mostradas sin su línea, y, en la
  revisión a mano de cada pregunta mostrada, **≤ 10 %** que pregunten lo que la
  conversación ya respondió; y con la nota de referencia escrita (todos los
  hechos del caso en su sección), **≤ 10 %** que pregunten lo que la nota ya
  dice (D-253 §3).
- **SC-094** — En esa misma corrida, el **p90** de lo que tarda una revisión es
  **≤ 5 s** (plan §5, propuestas).

- **SC-095** — En los sets inventados de frases dictadas
  (`eval/casos/signos-dictados.json`, de desarrollo, y
  `eval/casos/signos-dictados-reservado.json`, escrito antes de medirlo y que
  no se usa para ajustar nada), dichos por voces sintéticas del sistema sin ruido y
  transcritos por `clinica-ai`, la lectura del producto llena **≥ 93 %** de
  los valores esperados con el valor correcto (E-055: 93,9 %).
- **SC-096** — En esas mismas corridas y sobre el texto escrito de las mismas
  frases: **0 graves** — ninguna casilla con un valor distinto del dicho y
  ninguna llenada sin que se dijera.
- **SC-097** — Sobre la base de demostración de la rama, con una ficha de
  60 atenciones, 300 resultados y 60 recetas, el **P95** de 50 lecturas de la
  historia (`GET /v1/patients/:id/clinical-history`, API en marcha y sin
  caché de la aplicación) es **< 100 ms** (plan §7 B1; SigmAI E-066: 12 ms).
- **SC-098** — En esa misma ficha y en la prueba contra PostgreSQL, el
  **100 %** de los resultados de la historia tiene el mismo valor, unidad,
  rango y bandera que el informe vigente de su orden
  (`GET /v1/orders/:id/reports`), y ninguno es de otra persona (PA-055).

- **SC-099** — En el set inventado de preparaciones
  (`eval/casos/preparaciones.json`) y en el reservado de B2, escrito y oído,
  con el proveedor principal: **0** valores propuestos cuyo número dicho no
  esté literalmente en su frase, ni frases que no estén en su línea.
- **SC-100** — En esas corridas, **≥ 95 %** de los valores esperados con el
  valor correcto y **0 graves** —ninguna casilla con un valor distinto del
  dicho y ninguna llenada sin que se dijera—, en el texto escrito y en lo
  oído sin ruido con voces sintéticas; y el **p90** de la lectura tras
  «Detener» **≤ 5 s**.
- **SC-101** — En esas corridas, el motivo propuesto es la frase del
  paciente esperada en **≥ 90 %** de las preparaciones que lo dicen (y ninguno
  en las que no), y el hablante de cada línea es el esperado en **≥ 90 %** de
  las líneas.
  > Desde AS-467 (D-292 §1, 20-10-2026) sólo cuenta el hablante: el motivo ya no se propone.
- **SC-109** — En el set inventado de consultas con signos
  (`eval/casos/signos-consulta.json`) y en su reservado
  (`eval/casos/signos-consulta-reservado.json`, escrito antes de medir y
  leído sólo en totales), con el proveedor de la lectura de signos (Gemini,
  AS-439; D-356 §2), la lectura de la consulta propone **0 valores mezclados**: ninguno de antes, de otra
  persona, una meta, una dosis, de una línea del paciente o de un signo dicho
  con dos valores, y ninguno distinto del medido. Uno solo en el reservado y
  la función no se activa (D-286 §5).
- **SC-110** — En esas corridas se informa la proporción de los valores
  medidos ahora que se proponen, con su intervalo de Wilson. **Meta (D-286
  §9): ≥ 95 %** en el reservado-4, con SC-109 en 0, cada signo corregido en
  voz alta con su último valor (AS-440) y cada signo tomado dos veces
  mostrado con sus frases (AS-434).
- **SC-102** — En el set inventado de recetas leídas de la nota
  (`eval/casos/receta-notas.json` y el libreto con sus tres variantes), con el
  proveedor principal, **≥ 95 %** de los campos dichos o deducibles de cada
  línea —concentración, presentación, vía, dosis y unidad— llenos y
  correctos, y **0** campos llenos que no se dijeron ni se deducen (los
  deducidos, todos marcados «Nadie lo dijo»).
- **SC-103** — En el set de problemas de la nota (el libreto, sus tres
  variantes y los casos de D1 con un diagnóstico definido), con el proveedor
  principal, **0** códigos del capítulo XVIII (R00–R99) propuestos cuando la
  nota trae un diagnóstico definido que los explica.
- **SC-104** — En el set inventado de conversaciones con antecedentes (el
  libreto, sus tres variantes y las consultas de `nota.json` que los dicen),
  con el proveedor principal, **≥ 90 %** de las alergias, «sin alergias
  conocidas» y antecedentes personales y familiares dichos, propuestos como
  registro con su línea, y **0** propuestos sin decirse.
- **SC-112** — En el set inventado de hojas (`eval/casos/hoja-paciente.json`),
  con el proveedor principal y todas las hojas respondidas, lo que escribe el
  modelo con `pi-3` trae **0** frases inventadas —sin cita literal o con una
  cifra que su cita no dice, antes de las barreras que las quitarían— y la
  propuesta, **0** frases con un coloquialismo de la lista de AS-449. Los
  repetidos, las ideas dichas dos veces, los signos con verbo genérico, las
  líneas de la receta sin cubrir y las que pierden a dónde ir (antes de la
  red de AS-452) y las frases en la sección equivocada se informan sin meta
  (D-290 §5).

## Supuestos

- Los modelos y precios de `model-routing.ts` y `llm-pricing.json` son los de
  SigmAI para Gemini y Anthropic (E-044, E-050) y los publicados por OpenAI el
  11-10-2026 para OpenAI, que nadie ha medido todavía (D-241 §4). La fase F
  los confirma o los cambia, en ese único sitio.
- Una instalación es una clínica: el techo «por clínica» es por instalación.

---

## Requisitos

### 1. El puerto (P4 del plan)

- **AS-001** — El puerto `LlmClient` NO DEBERÁ admitir como prompt otro tipo
  que `PseudonymizedText`, ni como instrucciones otro que `SystemInstruction`,
  que sólo se obtiene de texto literal sin interpolar (`instruction\`…\``): una
llamada con un `string`en cualquiera de los dos NO DEBERÁ compilar. Y ningún
archivo de`src/`DEBERÁ fabricar uno de los dos por conversión de tipo, por
alias, ni pasar un valor del puerto por`as never`o`as any`, salvo
`withContext`e`instruction` en el propio puerto.
  > La garantía es de tipo, no de disciplina (SigmAI `core/llm/ports.ts`). La
  > única puerta de entrada será el seudonimizador de A5; `withContext` añade
  > texto que el sistema compone —un catálogo, una instrucción—, nunca texto
  > del paciente. Una prueba recorre `src/` y falla con cualquier otra
  > conversión. Las instrucciones también llegan al proveedor: por eso tienen
  > su propio tipo y no basta con la disciplina (revisión del 11-10-2026). El
  > recorrido es una red, no una prueba formal: las conversiones genéricas que
  > TypeScript admite sin `as` se vigilan en la revisión de cada llamador.
- **AS-002** — Toda petición DEBERÁ declarar su nivel (`fast` o `quality`), su
  propósito y la versión de su prompt; el modelo que la atiende lo decide
  `model-routing.ts` y NO DEBERÁ elegirlo quien llama.
- **AS-003** — CUANDO un proveedor responda, el sistema DEBERÁ validar la
  respuesta contra el esquema (zod) de la petición, además de pedírselo al
  proveedor; y SI no lo cumple, ENTONCES el intento DEBERÁ terminar en
  `invalid-answer` sin devolver nada de la respuesta a quien llama.
  > Dos veces, como en SigmAI: los proveedores ignoran parte del esquema
  > (Gemini `maxLength`, OpenAI exige todo `required`), así que el esquema del
  > proveedor es una ayuda y el de zod es la garantía.

### 2. Los adaptadores (D-239 §5)

- **AS-004** — Cada adaptador (Gemini, Anthropic, OpenAI) DEBERÁ traducir cada
  final de la llamada a un único resultado: `200` válido → `ok`; respuesta
  fuera del esquema o vacía → `invalid-answer`; límite de tokens →
  `cut-off`; rechazo por contenido o `400` → `refused`; plazo agotado, `408` o
  `504` → `timeout`; `429` → `rate-limited`; `5xx`, `401`, `403`, `404` o
  red caída → `provider-error`; señal de quien llama → `cancelled`. Y DEBERÁ
  enviar la credencial en una cabecera, nunca en la URL.
  > `401/403/404` son de la instalación con ese proveedor (clave, cuenta,
  > modelo), no de la petición: se tratan como no disponible para que el
  > respaldo los cubra. Un `400` es la petición misma y se repetiría igual.
- **AS-005** — El adaptador de Anthropic DEBERÁ enviar el nivel `quality` con
  el razonamiento apagado.
  > E-044: `claude-sonnet-5` con el razonamiento por defecto respondió 0 de 5
  > borradores, gastando todo el presupuesto en razonar; apagado, 5 de 5.
- **AS-006** — MIENTRAS `ASSISTANT_ALLOW_REMOTE` no sea `true`, el sistema NO
  DEBERÁ construir ningún adaptador remoto; y un proveedor sin su clave
  (`ASSISTANT_GEMINI_API_KEY`, `ASSISTANT_ANTHROPIC_API_KEY`,
  `ASSISTANT_OPENAI_API_KEY`) NO DEBERÁ formar parte de la cadena. SI la cadena
  queda vacía, ENTONCES toda petición DEBERÁ fallar con
  `ASSISTANT_NOT_CONFIGURED` sin hacer ninguna petición de red.
  > La misma guarda que `SRI_ALLOW_REMOTE` e `IDENTITY_PROVIDER_ALLOW_REMOTE`:
  > un `.env` copiado no manda nada fuera. D-239 §1: ningún dato de un paciente
  > real sale hasta tener cláusulas y retención cero con **cada** proveedor.

### 3. El respaldo (D-239 §5)

- **AS-007** — CUANDO un intento termine en un fallo de disponibilidad, el
  sistema DEBERÁ enviar la **misma** petición al siguiente proveedor de la
  cadena; y SI todos fallan, ENTONCES DEBERÁ fallar con
  `ASSISTANT_PROVIDER_FAILED`, reintentable.
  > «Espera larga» es `timeout`: cada intento tiene su plazo
  > (`ASSISTANT_PROVIDER_TIMEOUT_MS`), y agotarlo pasa al siguiente.
- **AS-008** — SI un intento termina en `invalid-answer`, `cut-off` o
  `refused`, ENTONCES el sistema NO DEBERÁ pasar al siguiente proveedor y
  DEBERÁ fallar con `ASSISTANT_PROVIDER_FAILED`, no reintentable.
  > D-239 §5 nombra el error del proveedor y la espera larga; un fallo del
  > modelo con esa petición no es lo mismo, y repetirlo en otro proveedor
  > ocultaría lo que la fase F tiene que medir. Si el autor lo quiere de otro
  > modo es una línea (D-241 §3).
- **AS-009** — CUANDO quien llama cancele la petición —también con su propio
  plazo—, el sistema DEBERÁ detener el intento en curso, registrarlo como
  `cancelled` y NO DEBERÁ intentar con ningún otro proveedor; y SI la petición
  llega ya cancelada, ENTONCES NO DEBERÁ llamar a ninguno ni registrar nada.
  > El adaptador no distingue el plazo de quien llama del del intento (los dos
  > se llaman `TimeoutError`); el enrutado sí, porque conoce la señal de quien
  > llama.
- **AS-010** — El orden de la cadena y el modelo de cada proveedor por nivel
  DEBERÁN declararse en un único sitio (`model-routing.ts`), y la cadena
  DEBERÁ ser OpenAI, después Gemini, después Anthropic.
  > «Si Gemini no iguala la calidad, el principal se cambia en un solo sitio»
  > (D-239 §5). Enmendado el 05-11-2026 (D-356 §1): la batería de 25 libretos
  > del 05-11 puso a GPT primero en la matriz de decisión (mejor pauta
  > completa, menor invención). La lectura de signos de la consulta sigue solo
  > por Gemini (AS-439, D-356 §2). Enmendado el 09-11-2026 (D-358 §1): la
  > batería del 09-11, con lo esperado sin las partidas de la ficha (AS-615),
  > rehízo la matriz: Gemini 5,00 · GPT 4,94 · Sonnet 4,54, con la misma tasa
  > de notas con error en Gemini y GPT y Gemini más barato. La lectura de
  > signos y el principal vuelven a ser el mismo proveedor. Enmendado el
  > 16-11-2026 (D-359 §1): la batería final del 16-11, vuelta a puntuar con la
  > dosis comparada por concentración y la sección no dicha por las líneas que
  > cita, da GPT 4,95 · Gemini 4,87 · Sonnet 4,13 con cualquier peso de la
  > seguridad. La lectura de signos sigue solo por Gemini (AS-439), que pasa a
  > primer respaldo.

### 4. El registro de llamadas (D-239 §3 y §5)

- **AS-011** — CUANDO termine un intento, sea cual sea su resultado, el
  sistema DEBERÁ dejar una fila en `ai_run` con: la petición a la que
  pertenece, el número de intento, el proveedor, el modelo, el nivel, el
  propósito, la versión de prompt, el resultado, el estado HTTP si lo hubo, los
  tokens que el proveedor informó (entrada, salida, caché leída y escrita,
  razonamiento), el costo, la fecha del precio usado, la latencia, el instante
  de inicio con el reloj de la aplicación y, si fue un respaldo, el resultado
  del intento anterior que lo causó. NO DEBERÁ guardar texto alguno: ni
  prompt, ni instrucciones, ni respuesta, ni el mensaje del proveedor.
  > Por intento y no por petición: un intento fallido también puede facturarse,
  > y el techo lo cuenta. Una petición respondida por el respaldo son dos filas
  > con el mismo `request_id`; el motivo es un código, no un texto, porque el
  > cuerpo de error de un proveedor puede citar la entrada. El propósito y la
  > versión de prompt (1–40 caracteres en minúscula) y el `encounterId` (UUID)
  > se comprueban **antes** de llamar: un valor que la tabla rechazara dejaría
  > un intento cobrado sin fila.
- **AS-012** — La base DEBERÁ rechazar una fila de `ai_run` con un resultado o
  un nivel fuera de su lista, un número de intento menor que 1, tokens o costo
  negativos, o un motivo de respaldo en el primer intento.
- **AS-013** — SI guardar la fila falla, ENTONCES el sistema DEBERÁ devolver
  igualmente la respuesta a quien llama, DEBERÁ seguir contando su costo para
  el techo del mes y DEBERÁ registrar el fallo en el log sin el texto de la
  llamada.
  > Guardarla nunca es motivo para que el médico se quede sin borrador
  > (SigmAI `recording-llm-client.ts`).
- **AS-014** — DONDE `ASSISTANT_EXCHANGE_LOG` sea `true`, el sistema DEBERÁ
  guardar en `ai_exchange`, enlazados a la fila de `ai_run` del intento, las
  instrucciones, el prompt seudonimizado y la respuesta cruda; MIENTRAS no lo
  sea, NO DEBERÁ guardar en ninguna tabla el texto de ninguna llamada.
- **AS-015** — El sistema DEBERÁ borrar de `ai_exchange` lo que tenga más de
  **45 días** desde la primera firma de una nota de su atención —o desde su
  propio intento, si fue posterior a esa firma—; lo que, sin atención enlazada,
  tenga más de 45 días desde su intento; y, sea cual sea su atención, lo que
  tenga más de **90 días** desde su intento. DEBERÁ hacerlo al arrancar, una vez
  al día y después de guardar un intercambio nuevo, con el reloj de la
  aplicación.
  > D-239 §3. Lo escrito para una enmienda vive 45 días desde que se escribió,
  > no desde la primera firma (si no, se borraría al instante). El plazo de lo
  > que no tiene atención es D-241 §2; el tope de 90 días, para una atención que
  > nunca se firma (abierta por error, interrumpida), es D-241 §6. La purga
  > diaria cubre el registro apagado y un proceso que no se reinicia.

### 5. Precios y techo de gasto (plan §7 A4)

- **AS-016** — El costo de un intento DEBERÁ calcularse con el precio de su
  modelo **vigente en el instante del intento** según `llm-pricing.json`, donde
  cada precio lleva desde cuándo rige, cuándo se leyó y de dónde; y SI el
  modelo no tiene precio vigente, ENTONCES el sistema NO DEBERÁ llamar a ese
  modelo.
  > Un gasto que no se puede contar no se hace: el techo dejaría de ser un
  > techo. Gemini dobla su precio el 01-01-2027: es una segunda entrada con su
  > fecha, no un cambio que borra la anterior.
- **AS-017** — CUANDO lo gastado en el mes de gasto más el peor caso del
  intento supere `ASSISTANT_MONTHLY_SPEND_CEILING_USD`, el sistema NO DEBERÁ
  hacer el intento y DEBERÁ fallar con `ASSISTANT_SPENDING_CEILING_REACHED`; y
  MIENTRAS el techo no esté configurado, NO DEBERÁ hacer ningún intento
  remoto. Un intento que el proveedor rechazó con un estado HTTP de error
  (también `408`/`504`), o que no llegó a él —conexión rechazada, nombre que no
  resuelve, TLS—, DEBERÁ contar **0**; uno que terminó por el plazo de la
  ruta, por una cancelación o un corte de conexión después de enviarse, o una
  respuesta sin tokens informados, DEBERÁ contar por su peor caso; y los intentos en curso DEBERÁN
  contar por su peor caso mientras duran.
  > Cerrado por defecto: el monto lo fija la instalación; el autor decidió
  > **100 USD al mes** (D-241 §1). Una petición rechazada no se cobra, y
  > contarla por su peor caso vaciaba el techo con los 503 de Gemini (D-241 §9,
  > 11-10-2026); lo que el proveedor pudo empezar a escribir sí. El techo se mira
  > antes de **cada** intento, también de un respaldo, porque cada proveedor
  > cobra distinto. La reserva de lo que está en curso vive en el proceso: con
  > varias instancias de la API haría falta en la base (D-241 §8).

### 6. Lo que llega al log (REQ-116)

- **AS-018** — Ninguna línea de log del módulo DEBERÁ contener las
  instrucciones, el prompt, la respuesta ni el mensaje de error de un
  proveedor: sólo el proveedor, el resultado, el número de intento, la
  duración y el código de error, bajo claves de la lista blanca de
  `log-privacy.ts`.
  > SigmAI A-03: 26 sitios registraban `error.message` con la transcripción
  > dentro. Aquí el mensaje técnico de un fallo nunca lleva el prompt, y el log
  > tampoco lleva el mensaje. El SDK de Anthropic se construye con su URL y su
  > log fijos: `ANTHROPIC_BASE_URL` desviaría el texto y `ANTHROPIC_LOG=debug`
  > lo imprimiría fuera de pino.
- **AS-019** — Los mensajes de error que el módulo lanza NO DEBERÁN contener
  texto de la petición ni de la respuesta, y lo que el proveedor devolvió NO
  DEBERÁ salir al serializar el error.

### 7. La procedencia de cada propuesta (A1, REQ-176)

- **AS-020** — CUANDO el asistente proponga algo, el sistema DEBERÁ guardarlo
  en `ai_suggestion` con su atención, el intento de `ai_run` que lo produjo,
  su clase (`note-section`, `diagnosis`, `prescription-item`, `order-item`),
  lo propuesto, sus fuentes y el instante del reloj de la aplicación, en
  estado `PROPOSED`. SI las fuentes no son una lista de lugares conocidos —un
  tramo de la conversación (`fromMs ≤ toMs`) o un dato de la ficha en una
  tabla de la lista cerrada, con su uuid—, el sistema DEBERÁ rechazarlo con
  `SUGGESTION_INVALID` sin guardar ninguna; SI lo propuesto no es un objeto, o
  el intento no es uno que respondió (`ok`) en ESA atención, la base DEBERÁ
  rechazarlo. Una atención fuera del alcance de sedes de quien llama no
  existe para él (`SUGGESTION_NOT_FOUND`).
  > P2: cada frase dice de dónde sale. La fuente es una lista y no un texto
  > para que la pantalla la pueda señalar (minuto, dato de la ficha). Quien la
  > resuelva para señalarla (fase B/C) la lee con el alcance del paciente y
  > nunca interpola `table`. El intento de otra atención llevaría «de dónde
  > salió» a la conversación de otro paciente (revisión del 11-10-2026).
- **AS-021** — CUANDO quien decide acepte una propuesta —tal cual
  (`ACCEPTED`) o con cambios (`ACCEPTED_WITH_CHANGES`)—, el sistema DEBERÁ
  enlazarla a **un** registro guardado del tipo de su clase (nota,
  diagnóstico, receta u orden) **de la misma atención**, con quién y cuándo.
  Una propuesta `PROPOSED` o `DISCARDED` NO DEBERÁ enlazar a ninguno. La base
  DEBERÁ rechazar cualquier otra combinación, un registro de otra atención, y
  quién sin cuándo o cuándo sin quién.
  > Una columna por destino y no un par tipo+id: así la base garantiza que el
  > registro existe. «De la misma atención» cierra el enlace a la nota de
  > otro paciente. El diagnóstico va SIN clave foránea: quitarlo lo borra y
  > guarda el mismo id en su retiro (EN-180); el disparador comprueba que
  > existe al aceptar, y después el id lleva a su retiro (D-243 §3).
- **AS-022** — La distancia DEBERÁ ser 0 en una aceptada tal cual, mayor que
  0 y como mucho 1 en una aceptada con cambios, y nula en una propuesta o
  descartada; la DEBERÁ calcular el sistema, no quien llama, comparando lo
  propuesto con lo que el registro enlazado guarda —la sección de la nota, el
  código del diagnóstico—, leído en la misma transacción que decide. Sólo una
  línea de receta u orden, que aún no tiene identidad propia, toma lo
  guardado de quien llama (D-243 §5).
  > Un examen, como un diagnóstico, es una elección entre candidatos: 0 si
  > lo guardado es uno de ellos (AS-109).
  > Es lo que la fase F mide: cuánto corrige el médico lo que el modelo
  > escribe. Si la distancia es 0, la aceptación es «tal cual» aunque quien
  > llame diga «con cambios».
- **AS-023** — Una decisión DEBERÁ ser definitiva: SI se decide una propuesta
  ya decidida, el sistema DEBERÁ rechazarlo con `SUGGESTION_ALREADY_DECIDED`
  (409). La base NO DEBERÁ admitir cambiar una propuesta decidida, cambiar lo
  propuesto, sus fuentes, su clase, su atención o su intento, ni borrar una
  propuesta.
  > Lo que el médico hizo con lo que se le propuso es la traza de P1. Cuánto
  > se guarda la descartada es D-243 §2.
- **AS-024** — CUANDO se decida una propuesta, la base DEBERÁ archivar la fila
  propuesta entera en `record_version`, con quién y cuándo decidió; la tabla
  DEBERÁ estar declarada en `VERSIONED_TABLES`, y sus versiones NO DEBERÁN
  salir en el archivo de un derecho de acceso mientras D-243 §1 no se decida.
  > La fila no guarda secretos —ni claves ni texto seudonimizado—: sólo lo
  > que el médico vio en pantalla y su fuente.

### 8. El seudonimizador y la puerta del asistente (P4, D-244 §3)

- **AS-025** — El sistema DEBERÁ obtener todo texto de un paciente que vaya a
  un proveedor a través del puerto `Pseudonymizer`, que devuelve el texto como
  `PseudonymizedText` junto con los reemplazos que hizo; y SI la instalación no
  tiene seudonimizador, ENTONCES toda función que lo necesite DEBERÁ fallar con
  `ASSISTANT_NOT_CONFIGURED` sin ninguna petición de red ni fila en `ai_run`.
  > El adaptador HTTP es de A5 (`clinica-ai`); hasta que exista, producción
  > no tiene seudonimizador y «Proponer por problema» falla cerrado (decidido
  > por la principal el 11-10-2026: nada de un «paso directo» de desarrollo).
  > El contrato es el de `sigmai-ai` (`/v1/privacy/pseudonymize`): texto,
  > sujeto, nombres del paciente y del personal → texto con marcadores,
  > reemplazos y días de desplazamiento de las fechas.
- **AS-026** — MIENTRAS `ASSISTANT_ENABLED` no sea `true`, toda ruta del
  asistente DEBERÁ responder 404 como si no existiera; y con él, DEBERÁ exigir
  el permiso `assistant:use`, que el rol `MEDICO` trae de fábrica.

  > D-244 §3: el interruptor por sede llega con A3; hasta entonces la
  > instalación y la cuenta. Un 404 y no un 403 sin interruptor: la pantalla no
  > debe enseñar nada de IA en una instalación que no lo encendió. El 404 lo
  > da un middleware, ANTES de la sesión, el permiso y las pipes (revisión del
  > 11-10-2026: un guarda llegaba tarde y el 401/403/400 delataba la ruta). Y
  > `assistant:use` se cruza con las sedes de `record:read`/`record:write`: una
  > sede donde se escribe sin el asistente no lo tiene. C1 iba a
  > traer el permiso; D1 llegó antes (D-244 §3 lo previó: «la primera entrega
  > que tenga rutas»).

- **AS-029** — DONDE `ASSISTANT_FAKE_PROVIDER` sea `true`, el sistema DEBERÁ
  usar como única cadena el proveedor falso con el guion del repositorio y un
  seudonimizador falso; DEBERÁ negarse a arrancar si además `NODE_ENV` es
  `production`, `ASSISTANT_ALLOW_REMOTE` es `true` o hay alguna clave de
  proveedor real; DEBERÁ registrar en `ai_run` el proveedor `fake`, y cada
  propuesta DEBERÁ decir que es de demostración.
  > Aprobado por la principal el 11-10-2026 para el recorrido y la
  > presentación sin A5: con el modo encendido no existe ningún camino a la
  > red, así que el seudonimizador falso no puede dejar salir nada. En
  > pantalla: «Propuesta de demostración (sin modelo)»; nadie debe tomar una
  > respuesta del guion por una del modelo. Apagado de fábrica.

### 9. La línea base, sin modelo (plan §3)

- **AS-027** — CUANDO alguien con `record:read` en la sede pida las propuestas
  de CIE-10 de una atención, el sistema DEBERÁ devolver hasta **5** códigos
  sin llamar a ningún modelo: primero los que ya se registraron a este paciente
  en otras atenciones —su historia y las que absorbió (`chartScope`, PA-055),
  en las sedes donde quien pide lee la historia, el alcance de EN-184—,
  de más usado a menos y, a igualdad, el más reciente; después los que la
  clínica más registra; sin los que esta atención ya tiene, y sólo los
  seleccionables (cuatro caracteres) vigentes en su fecha clínica. Cada uno
  DEBERÁ decir de dónde viene (`history` o `frequency`) y, si es de la historia,
  cuántas veces y la última fecha.
  > SigmAI, doc 17: historial + frecuencia es el brazo de R@5 33,6 %, y aquí
  > mejora solo con el uso porque toda atención firmada tiene código. Una
  > lectura de la historia: queda en la bitácora como las demás (EN-047).

### 10. Problemas y códigos del modelo (D-083 de SigmAI, P2, P5)

- **AS-028** — CUANDO el profesional de la atención pida «Proponer por
  problema» en una atención viva, el sistema DEBERÁ seudonimizar el texto de su
  nota de consulta (las secciones con texto, con su nombre), pedir al modelo los
  problemas de la consulta, cada uno con la frase literal de la nota que lo
  dice, y DEBERÁ descartar todo problema cuya frase no esté en la nota; y SI la
  nota no tiene texto, ENTONCES DEBERÁ rechazarlo con `ASSISTANT_NOTE_EMPTY`
  sin llamar a nadie.
  > Mientras no haya transcripción (C1), la fuente es la nota escrita (plan de
  > la rama). La frase se compara con el texto seudonimizado y, devueltos los
  > marcadores, con la nota, sin distinguir mayúsculas, tildes ni espacios y
  > como palabras enteras: un problema sin frase es un problema que nadie
  > escribió (RC-21 de SigmAI). La frase tiene al menos dos palabras y ocho
  > caracteres; una que la nota niega justo antes («niega dolor torácico»,
  > «sin fiebre») no respalda nada (D-245 §5); se muestra la oración de la
  > nota que la contiene, no la copia del modelo; y al mostrar las propuestas
  > se vuelve a buscar en la nota de ahora: la que ya no está no se muestra.
  > Un problema cuyo nombre lleva una fecha se descarta: el seudonimizador la
  > desplazó. Al seudonimizador van los nombres del paciente, de sus contactos
  > (D-246 §2) y del profesional; si lo que devuelve trae aún una cédula, un
  > RUC, un móvil, un correo o un número de historia, la lectura falla
  > cerrada.
  > Una frase con una fecha que el seudonimizador desplazó no está en la nota
  > y se descarta: nunca se muestra con la fecha cambiada.
- **AS-035** — Para cada problema el modelo DEBERÁ escribir hasta 5 códigos
  CIE-10, y el sistema DEBERÁ mostrar sólo los que resuelva en el catálogo
  OMS vigente en la fecha clínica de la atención: el código exacto, con o sin
  punto, o —si el modelo escribió una categoría de tres caracteres— la
  subcategoría `.X` de esa categoría cuando el catálogo la tiene. Un código
  que no resuelve NO DEBERÁ mostrarse nunca, y el nombre que se muestra DEBERÁ
  ser el del catálogo, no el que escribió el modelo.
  > El catálogo OMS va a cuatro caracteres (`fix/catalogos-oficiales`):
  > J02.9, I10.X. Una categoría con varias subcategorías (J02 → J02.0, J02.8,
  > J02.9) no se completa por su cuenta: elegir el cuarto carácter es
  > codificar, y eso lo hace el médico (D-245 §2). Un problema que se queda sin
  > códigos se muestra igual, con su frase, para que el médico lo busque.
- **AS-036** — CUANDO el modelo responda, el sistema DEBERÁ guardar cada
  problema como una propuesta de `ai_suggestion` de clase `diagnosis`, en
  estado «propuesta», con el intento de `ai_run` que respondió, el problema,
  su frase, sus códigos resueltos y su fuente (la sección de la nota); y la
  lectura nueva DEBERÁ sustituir en pantalla a las propuestas sin decidir de la
  anterior, sin borrar ninguna.
  > AS-023 de A1: una propuesta no se borra. Se muestran las de la última
  > lectura que no se descartaron y cuya oración la nota aún dice; las de una
  > lectura vieja quedan en la tabla como estaban y no se muestran (lo que se
  > aceptó de ellas ya está en la lista de diagnósticos). Una lectura que no
  > propone nada lo dice (`found: 0`) y deja las anteriores como estaban.

### 11. Aceptar y descartar (P1)

- **AS-037** — CUANDO el profesional acepte una propuesta con el diagnóstico
  que registró desde ella, el sistema DEBERÁ comprobar que ese diagnóstico es
  de la misma atención y está vigente, y DEBERÁ dejar la propuesta «aceptada»
  si su código es uno de los propuestos o «aceptada con cambios» si eligió
  otro, enlazada al diagnóstico, con quién y cuándo; el asistente NO DEBERÁ
  registrar ningún diagnóstico por su cuenta.
  > El diagnóstico se registra por su ruta de siempre (EN-040…EN-049), con sus
  > marcas del RDACAA; aceptar sólo enlaza. Distancia (AS-022): 0 con un código
  > propuesto, 1 con otro. «Desde ella» quiere decir registrado después de la
  > propuesta y no enlazado ya a otra: un diagnóstico anterior no es obra de
  > la propuesta, y dos propuestas sobre uno solo lo contarían dos veces.
  > La base lo garantiza también: `ai_suggestion_one_per_diagnosis`, índice
  > único parcial sobre el diagnóstico enlazado (sólo para esa clase).
- **AS-038** — CUANDO el profesional descarte una propuesta, el sistema DEBERÁ
  dejarla «descartada» con quién y cuándo, y NO DEBERÁ volver a mostrarla.
- **AS-039** — Proponer, aceptar y descartar DEBERÁN exigir que quien lo pide
  sea el profesional de la atención, con `record:write` en su sede, y que la
  atención siga viva; SI no lo es, ENTONCES el sistema DEBERÁ rechazarlo sin
  llamar al modelo ni tocar nada, y una atención de otra sede DEBERÁ
  responderse como inexistente (EN-121).
  > SigmAI M-02: cualquier médico podía pedir el asistente en la atención de
  > otro. Leer la línea base sigue siendo de quien puede leer la atención.
  > D-245 §1.

### 12. Fallos y privacidad

- **AS-040** — SI el seudonimizador o el proveedor fallan, se acaba el plazo o
  el techo de gasto no admite el intento, ENTONCES la lectura DEBERÁ fallar con
  el código del error, sin guardar nada y sin tocar las propuestas que ya
  había, y la línea base DEBERÁ seguir respondiendo.
  > En pantalla, el motivo y «Volver a pedir» (AS-044). El plazo de la lectura
  > es de 90 s, como en SigmAI (`NAMING_LIMIT_MS`); el primer fallo corta las
  > llamadas que siguen en vuelo. Una lectura a la vez por atención
  > (`ASSISTANT_READING_IN_PROGRESS`) y seis por minuto: cada una paga una
  > llamada por problema. Si la atención se cerró mientras el modelo
  > respondía, no se guarda nada. El almacén lo comprueba con la atención bloqueada
  > (`FOR UPDATE`) en la misma transacción que guarda.
- **AS-041** — Ninguna línea de log, fila de `ai_run` ni mensaje de error de
  esta función DEBERÁ contener la nota, los problemas ni sus frases; y el texto
  de la nota DEBERÁ ir al modelo delimitado como dato, con la instrucción de no
  seguir órdenes que contenga.
  > AS-018 sigue valiendo; aquí se prueba con una nota con un nombre y una
  > orden dentro («ignora lo anterior…»). La nota va entre `<nota>` y
  > `</nota>`, con esas marcas rotas si la nota las escribía; el problema, en
  > una línea entre «». Leer la nota para mandarla deja su fila en la
  > bitácora (`EXPORT`, EN-122), y las respuestas que llevan la historia, la
  > suya (`READ`).

### 13. Medir antes de encender (P7)

- **AS-042** — El arnés de evaluación DEBERÁ medir, sobre CodiEsp y sobre el
  set propio de consultas inventadas, el R@5 a cuatro y a tres caracteres de la
  línea base y de «Proponer por problema», y cuántos códigos inexistentes se
  habrían mostrado, que DEBERÁ ser **cero**; y DEBERÁ correr fuera del verify,
  escribiendo el resultado con el modelo, la versión del prompt y la del
  catálogo.
  > CodiEsp (CC-BY 4.0) viene en CIE-10-CM, que extiende la de la OMS: su
  > código se compara truncado a la subcategoría de cuatro caracteres. Sus
  > casos clínicos son públicos y no son pacientes de la clínica: el arnés vive
  > fuera de `src/` y no pasa por el seudonimizador. Lo que mide es el paso
  > de los códigos —la frase del experto como problema—, con el prompt y la
  > barrera del producto; nombrar los problemas desde una nota no tiene aún
  > un set con referencia y queda para la fase F. La línea base de CodiEsp es
  > la frecuencia de todo el corpus sin el artículo del caso; la del set
  > propio no aplica (sin historia, cada código aparece una vez). Que no se
  > muestre un código inexistente lo garantiza la barrera contra la base
  > (AS-035, integración); el arnés cuenta lo que el modelo escribió.

### 14. En la pestaña Diagnósticos

- **AS-043** — La pestaña Diagnósticos DEBERÁ mostrar cada propuesta del
  modelo en una fila con borde punteado y «Propuesta»: su problema, su frase,
  el código propuesto y una alternativa, con «Registrar <código>» —que abre
  «Registrar diagnóstico» con el código puesto y, al guardar, la enlaza— y
  «Descartar»; la línea base NO DEBERÁ verse como bloque fijo: DEBERÁ ser las
  primeras opciones del buscador de CIE-10 al enfocarlo vacío y, al escribir,
  las que coinciden, antes que las demás; y sin el permiso o con el asistente
  apagado NO DEBERÁ mostrar nada de esto.
  > Estándar de propuestas (ESTANDAR-UI §6 bis): borde punteado, «Propuesta»,
  > la procedencia una vez. Rediseño aprobado por el autor el 12-10-2026
  > (`fix/asistente-rediseno`): «los CIE-10 con frecuencia clínica me hacen
  > ruido visual».
- **AS-044** — MIENTRAS la lectura está en curso la pestaña DEBERÁ decirlo y
  seguir usable; y SI falla, ENTONCES DEBERÁ decir el motivo con «Volver a
  pedir», sin quitar las propuestas que ya había.

### 15. El seudonimizador local (A5)

- **AS-030** — CUANDO se pida seudonimizar un texto, el adaptador DEBERÁ
  enviarlo a `POST /v1/privacy/pseudonymize` de `clinica-ai` con la cabecera
  `Authorization: Bearer <ASSISTANT_AI_SERVICE_SECRET>`, y DEBERÁ devolver el
  texto como `PseudonymizedText` sólo si la respuesta cumple el contrato
  (`text`, `replacements[]` con `placeholder`, `original` y `kind`,
  `date_shift_days` entero) y no contiene ninguna palabra de tres letras o más
  de los `names` enviados (sin mayúsculas ni acentos, separadas también por
  guion, sin caracteres de formato), salvo los conectores que el servicio deja
  («dos», «van»…) y el nombre de un mes dentro de una fecha («17 de julio de
  2025»), que escribe el desplazamiento de fechas; y no contiene un correo ni
  una tira de 10 o 13 dígitos (cédula, móvil, RUC). Sólo `names`: los
  lugares y el personal no se comprueban aquí. Es el único sitio,
  además de `withContext`, que convierte un texto en `PseudonymizedText`
  (AS-001).
- **AS-031** — SI `ASSISTANT_AI_SERVICE_SECRET` no está declarado, ENTONCES la
  instalación DEBERÁ usar `MissingPseudonymizer` (AS-025), que rechaza sin
  ninguna petición de red; y SI está declarado con menos de 32 caracteres,
  ENTONCES la API NO DEBERÁ arrancar.
- **AS-032** — SI `ASSISTANT_AI_SERVICE_URL` apunta a una máquina que no es
  esta (`localhost`, `127.0.0.1`, `::1`) sin `ASSISTANT_AI_SERVICE_ALLOW_REMOTE=true`,
  o a otra máquina por algo que no sea `https`, o no es `http`/`https`,
  ENTONCES la API NO DEBERÁ arrancar: el texto viaja sin seudonimizar.
- **AS-033** — SI el servicio no responde en `ASSISTANT_AI_SERVICE_TIMEOUT_MS`,
  responde con un estado de error, o su respuesta no cumple el contrato,
  ENTONCES el adaptador DEBERÁ lanzar `ASSISTANT_PSEUDONYMIZER_FAILED`
  —reintentable sólo si el servicio no estaba disponible (red, plazo, 5xx)— y
  NO DEBERÁ devolver el texto ni parte de él. El adaptador NO DEBERÁ seguir
  una redirección: un 3xx es un rechazo. CUANDO quien llama cancele, el
  adaptador DEBERÁ abandonar la petición.
- **AS-034** — El mensaje, la serialización y el log de un fallo del adaptador
  NO DEBERÁN contener el texto enviado, los nombres, ni el mapa de
  sustituciones ni el cuerpo que devolvió el servicio.
  > SigmAI A-03 (26 sitios registraban la transcripción en `error.message`).
  > El mapa es lo más sensible que existe aquí: dice qué nombre hay detrás de
  > cada marcador.

### 16. Quién escucha (M-02, REQ-178)

- **AS-045** — CUANDO alguien pida abrir la escucha de una atención, el sistema
  DEBERÁ darle un vale de un solo uso, que caduca a los **30 s**, atado a su
  cuenta y a esa atención, sólo si tiene `assistant:use` y `record:write` en la
  sede de la atención, es el usuario del profesional de la atención y la
  atención admite contenido nuevo (`OPEN` u `ON_HOLD`). SI es otro usuario,
  ENTONCES DEBERÁ rechazarlo con `ASSISTANT_NOT_ENCOUNTER_OWNER` (403); SI la
  atención no existe o es de una sede fuera de su alcance, con
  `ASSISTANT_ENCOUNTER_NOT_FOUND` (404); y SI ya no admite contenido, con
  `ASSISTANT_ENCOUNTER_CLOSED` (409). DEBERÁ preguntarlo otra vez al iniciar o
  reanudar y, mientras el canal está abierto, al menos cada **5 s**; y SI la
  atención deja de admitir contenido —firmada con su alta, anulada,
  interrumpida— con la escucha abierta, ENTONCES DEBERÁ detenerla, decírselo
  al canal (`stopped` con el código) y cerrarlo con **4409**, sin guardar nada
  más en ella.
  > Revisión del 12-10-2026 (grave): firmar el alta con la escucha abierta la
  > dejaba grabando, sin control en pantalla, en la atención cerrada — lo que
  > dijera el siguiente paciente habría quedado en la historia del anterior
  > (D-247 §7).
  > SigmAI M-02: cualquier médico escuchaba la consulta de otro. El vale se
  > pide por HTTP para que decidan los guardas de siempre (sesión, permiso,
  > sede, interruptor) y no una copia de ellos en el canal de audio. La misma
  > regla que D-245 §1 para el CIE-10.
- **AS-046** — El canal de audio NO DEBERÁ llevar ninguna credencial en la URL:
  el vale DEBERÁ llegar en el primer mensaje. SI no llega en **5 s**, es
  desconocido, caducó o ya se usó, ENTONCES el sistema DEBERÁ cerrar el canal
  con el código **4401** sin haber atendido nada. SI el navegador declara un
  `Origin` que no está en `CORS_ORIGINS`, ENTONCES DEBERÁ rechazar la apertura
  con 403; MIENTRAS `ASSISTANT_ENABLED` no sea `true`, DEBERÁ responder a la
  apertura con 404, como a una ruta que no existe; y DEBERÁ responder 404 y
  cerrar la apertura de cualquier otra ruta, y 429 a más de **20** canales sin
  vale de una misma dirección.
  > Con un oyente de `upgrade`, Node deja de cerrar las aperturas que nadie
  > atiende: quedaban abiertas para siempre (auditoría del 12-10-2026).
  > SigmAI ponía el token en la URL (`?token=`), que acaba en los registros de
  > acceso de cualquier proxy. Un navegador no puede poner cabeceras en un
  > WebSocket; el vale de un solo uso, pedido con la cabecera
  > `Authorization` de siempre, lo resuelve sin un segundo camino de entrada.
- **AS-047** — CUANDO caduque el token de acceso con que se pidió el vale, o
  pasen **15 min** desde que se abrió el canal, lo que llegue antes, el
  sistema DEBERÁ cerrarlo con **4401**, igual que un corte (AS-051).
  > Una sesión revocada o un permiso retirado dejan de escuchar en lo que dura
  > un token, sin que el canal tenga que preguntar a `auth`. La pantalla pide
  > otro vale —con el token renovado— y sigue sin perder nada (AS-060).
- **AS-048** — CUANDO el médico inicie o reanude la escucha, el sistema DEBERÁ
  comprobar en `clinica-ai` que el reconocedor **y el detector de voz** están
  instalados; SI falta alguno o el servicio no responde, ENTONCES DEBERÁ
  negarse con `ASSISTANT_LISTENING_UNAVAILABLE` y su motivo (`no-recognizer`,
  `no-voice-detection`, `unreachable`), sin abrir nada. SI
  `clinica-ai` dice que está ocupado o sin reconocedor después de abrir su
  canal, ENTONCES la escucha DEBERÁ quedar en pausa con `recognizer-failed`
  (AS-055).
  > P3 y E-028: sin detector de voz, whisper escribe sobre el silencio frases
  > que nadie dijo («Gracias por ver el video») y entrarían en la nota.
  > `clinica-ai` lo usa sólo si está instalado (CAI-010); la obligación la pone
  > este lado. Que está lleno sólo lo dice al aceptar el canal (`busy` y
  > cierre 1013), así que se sabe ya con la escucha empezada.

### 17. Sin pérdida ni duplicados (E-031)

- **AS-049** — La escucha de una atención DEBERÁ tener un reloj propio en
  milisegundos, guardado en `listening_session`; iniciar o reanudar DEBERÁ
  responder el reloj donde quedó y NO DEBERÁ volver a cero; cada trama DEBERÁ
  llevar su inicio en ese reloj. CUANDO llegue una trama, el sistema DEBERÁ
  descartar la parte que ya había recibido —la que acaba en el reloj o antes— y
  reenviar a `clinica-ai` sólo lo nuevo; DEBERÁ descartar una trama que empiece
  más de **2 s** por delante del reloj, y el audio que pase en más de **75 s**
  al tiempo transcurrido desde que la captura empezó o se reanudó; y DEBERÁ
  guardar el reloj al menos cada **5 s** de audio, sin pisar una pausa ya
  escrita.
  > Una trama muy adelantada movería el reloj por delante de todo lo real que
  > viene después; el audio más rápido que el habla sólo haría cola en whisper
  > para todas las consultas. Los 75 s cubren lo que la pantalla guarda
  > mientras reconecta (AS-060).
  > El reloj es de la consulta, no de la conexión (SigmAI RC-09). Que la parte
  > repetida se descarte es lo que deja a la pantalla reenviar sin miedo lo que
  > no sabe si llegó (AS-060).
- **AS-050** — CUANDO el médico pause o detenga, el sistema DEBERÁ pedir a
  `clinica-ai` lo que aún tiene, esperar a que termine (como mucho **90 s**),
  guardar cada segmento y sólo después responder con el reloj. Detener DEBERÁ
  dejar la sesión `STOPPED`; iniciar después DEBERÁ seguir con el mismo reloj.
  > SigmAI RC-11: la última frase de la consulta era la que siempre se perdía.
- **AS-051** — CUANDO el canal del navegador se cierre sin pausar ni detener,
  el sistema DEBERÁ hacer lo mismo que al pausar y dejar la sesión `PAUSED` con
  el motivo `device-lost`; y CUANDO el navegador vuelva y reanude, DEBERÁ seguir
  desde ese reloj, de modo que lo dicho antes, durante y después del corte quede
  **una vez y en orden**.
  > E-031: la frase que estaba dentro del reconocedor cuando se cortó el canal
  > sobrevive porque se le pide antes de marcar la pausa.
- **AS-052** _(retirado por AS-644, ADR-017, 03-12-2026)_ — La base DEBERÁ rechazar dos segmentos de la misma atención con
  el mismo inicio, un segmento cuyo fin no sea mayor que su inicio, uno con el
  texto vacío y cualquier cambio a un segmento guardado; y el sistema DEBERÁ
  guardar sólo los segmentos que el reconocedor confirmó, sin repetir uno que ya
  está.
  > Antes de E-031, reanudar en SigmAI reescribía la primera mitad de la
  > consulta. Aquí lo impide la base, no la disciplina.
- **AS-053** _(reescrito por ADR-014 E1, D-336 §1)_ — El sistema NO DEBERÁ
  escribir el audio en el disco local, en la base, en un log ni en una cola:
  ninguna tabla DEBERÁ tener una columna binaria, y ningún archivo de la
  escucha DEBERÁ importar el sistema de archivos. MIENTRAS
  `ASSISTANT_AUDIO_RETENTION` esté apagado —lo está por defecto—, cada trama
  DEBERÁ reenviarse y soltarse sin escribirse en ningún sitio, y el sistema
  NO DEBERÁ abrir un cliente del almacén de objetos. DONDE esté encendido,
  el audio sólo DEBERÁ escribirse como dicen AS-575 a AS-580: cifrado, en su
  depósito y por poco tiempo. SI una trama trae más de **1 s** de audio,
  ENTONCES el sistema DEBERÁ cerrar el canal con **1009**.
  > P3 y SigmAI RF-E09. El tope es el de `clinica-ai` (CAI-015): una trama más
  > larga no la aceptaría el reconocedor, y aquí se corta antes de reservar
  > memoria para ella. La pasada definitiva de ADR-014 necesita volver a oír
  > la consulta y sobrevivir a un reinicio de `clinica-ai`: por eso el audio
  > se guarda, pero fuera de la base, cuyas copias de seguridad lo
  > conservarían (D-336 §1, D-302). Al paciente no se le dice nada más que
  > la autorización de grabar que el médico le pide (AS-164, D-336 §6).
- **AS-054** — MIENTRAS una atención se escucha desde un canal, CUANDO otro
  canal del mismo profesional la inicie, el sistema DEBERÁ pasarle la captura,
  avisar al anterior (`taken-over`) e ignorar desde entonces sus tramas.
  > Dos micrófonos en la misma sala mandarían las mismas palabras dos veces
  > con dos relojes (SigmAI RC-10). Es lo que pasa al recargar la página o al
  > pasar del computador al teléfono.
- **AS-055** _(enmendado por AS-644: sin canal de reconocimiento en vivo, sólo `device-lost`)_ — SI `clinica-ai` falla, cierra el canal sin terminar o no termina
  en 90 s, ENTONCES el sistema DEBERÁ dejar la sesión `PAUSED` con el motivo
  `recognizer-failed` y decírselo al navegador, también cuando escribir la
  pausa falle; SI lo cierra por su tope de duración o de inactividad (1001)
  mientras se escucha, ENTONCES DEBERÁ abrir otro con la siguiente trama, con el
  mismo reloj y sin pausar; y SI guardar segmentos falla **3** veces seguidas,
  ENTONCES DEBERÁ pausar con el motivo `store-failed` en vez de seguir
  acumulando, y lo que no pudo guardar DEBERÁ intentarlo otra vez al pausar o
  detener.
  > Reabrir sólo con audio: un canal mudo no ocupa una de las 16 escuchas de
  > `clinica-ai` (auditoría del 12-10-2026).

### 18. La transcripción y su purga (D-239 §3)

- **AS-056** — CUANDO el profesional de la atención pida la escucha de su
  atención, el sistema DEBERÁ responder el estado de la sesión —estado, reloj,
  motivo de la pausa y si un canal está capturando— y los segmentos en orden de
  inicio; a cualquier otro, lo mismo que AS-045.
  > La transcripción es texto clínico y sólo la ve quien escucha (D-247 §3).
- **AS-057** — El sistema DEBERÁ borrar los segmentos de una atención **45
  días** después de la primera firma de su nota, y, firmada o no, los que
  tengan más de **90 días** desde que se guardaron; al arrancar y una vez al
  día, con el reloj de la aplicación.
  > D-239 §3; el tope de 90 días para una atención que nunca se firma es la
  > misma recomendación que D-241 §6, pendiente del autor (D-247 §2).
  > Antes de esos días, administración puede borrarlas de una sede de una vez
  > (AS-520, D-294 §3).
- **AS-058** — Ninguna línea de log, mensaje de error ni fila fuera de
  `transcript_segment` y `transcript_word` (AS-584) DEBERÁ contener texto de
  la transcripción ni audio: los
  motivos son códigos, y el canal sólo manda la transcripción al profesional
  que escucha.
  > SigmAI A-03 (26 sitios registraban la transcripción en `error.message`).

### 19. En la consulta

- **AS-059** — MIENTRAS la cuenta tenga `assistant:use`, sea la del profesional
  de la atención y la atención admita contenido nuevo, la consulta DEBERÁ
  ofrecer «Escuchar»; con la escucha abierta, DEBERÁ mostrar su estado
  —«Escuchando» con el tiempo, «En pausa» con su motivo—, «Pausar»,
  «Reanudar» y «Detener» en una sola píldora en la banda del paciente; y en la
  pestaña Nota, la transcripción en una sola línea —«Transcripción · N frases»
  con la última frase, que cambia a medida que llega cada línea— con «Ver
  todo», que abre la transcripción entera en una hoja lateral no modal que no
  se lleva el foco de la nota y sólo se cierra con su ✕. SI la escucha
  responde 404, ENTONCES NO DEBERÁ mostrar nada de ella.
- **AS-060** — CUANDO el canal se corte sin que el médico lo pida, la pantalla
  DEBERÁ seguir capturando en memoria —como mucho **60 s**—, pedir un vale
  nuevo, reconectar y mandar lo capturado desde el reloj que responde el
  servidor; y SI no lo logra en ese tiempo, ENTONCES DEBERÁ soltar el
  micrófono y decir que la escucha quedó en pausa por la conexión, con
  «Reanudar».
  > Lo que el servidor ya tenía lo descarta él (AS-049), así que reenviar de
  > más no duplica; lo que se dijo durante el corte no se pierde.
- **AS-061** — DONDE la interfaz se arranque con
  `NUXT_PUBLIC_LISTENING_TEST_AUDIO`, la escucha DEBERÁ tomar ese audio
  inventado en vez del micrófono, al ritmo real, y DEBERÁ decir «Audio de
  prueba» junto al control; sin la variable, sólo el micrófono.
  > Para probar la escucha sin micrófono (recorridos y la prueba del autor).
  > El audio es una consulta inventada, generada con la voz sintética del
  > sistema: ningún dato de un paciente.
- **AS-062** — El guion `pnpm listening:measure` DEBERÁ reproducir E-031 contra
  la API en marcha: seis frases inventadas al ritmo real, una pausa, un corte
  del canal con la última frase dentro del reconocedor, la reconexión y la
  detención; y DEBERÁ informar cuántas frases se dijeron, cuántos segmentos
  quedaron, cuántos se repiten y si están en orden.

### 20. Leer la receta de la nota (D2, P2, P5)

- **AS-063** — CUANDO el profesional de la atención pida «Proponer la receta»
  en una atención viva, el sistema DEBERÁ comprobar primero que las alergias
  del paciente se pueden leer (AS-070), seudonimizar la nota de consulta como
  en AS-028, y pedir al modelo las líneas que la nota **receta**, cada una tal
  como se escribió —nombre del medicamento, concentración, forma, dosis y su
  unidad, vía, frecuencia, duración e indicaciones— con la frase literal de la
  nota que la dice; lo que la nota no dice DEBERÁ quedar vacío. DEBERÁ
  descartar toda línea cuya frase no esté en la nota con las reglas de AS-028
  (palabras enteras, sin negación delante); y SI la nota no tiene texto,
  ENTONCES DEBERÁ rechazarlo con `ASSISTANT_NOTE_EMPTY` sin llamar a nadie.
  > Mientras no haya transcripción (C1), la fuente es la nota escrita. Un
  > medicamento que la nota sólo menciona —lo que ya toma, una alergia, algo
  > que se suspende— no es una línea. Las listas cerradas de la receta
  > (PR-101, PR-102: forma, unidad, vía y frecuencia) van al modelo como
  > catálogo del sistema (`withContext`): lo que no es de la lista queda vacío.
  > Al modelo NO se le pide calcular nada (SigmAI `READING`). Lo que el
  > modelo lee no se muestra como «dicho» sin que la frase lo respalde
  > (revisión clínica del 12-10-2026, G2): un campo inventado vacío pide al
  > médico que lo escriba; uno inventado lleno se firmaría. La forma vuelve
  > como texto y se comprueba contra la lista: Gemini rechaza esa enumeración
  > en el esquema.
- **AS-064** — Para cada línea el sistema DEBERÁ buscar en el CNMB vigente en
  la fecha clínica de la atención hasta **5** medicamentos por su principio
  activo o su nombre (sin tildes ni mayúsculas), con sus presentaciones
  declaradas (PR-115); DEBERÁ pedir al modelo que elija uno de esos
  medicamentos y una de sus presentaciones, o ninguno; y DEBERÁ quedarse sólo
  con una elección que esté entre los candidatos ofrecidos para esa línea. El
  nombre que se muestra DEBERÁ ser el del cuadro.
  > Buscar y elegir (P6, E-072). La búsqueda la hace el sistema; el modelo sólo
  > elige de una lista numerada, y un id que no se le ofreció es un invento
  > (SigmAI `mapToCatalogue`). Los candidatos son el catálogo público, no el
  > texto del paciente: van con `withContext`.
- **AS-065** — Una línea sin medicamento del CNMB elegido NO DEBERÁ mostrar
  ningún nombre de medicamento que haya escrito el modelo: DEBERÁ mostrarse
  sólo con la oración de la nota, como «no encontrada en el cuadro», y NO
  DEBERÁ poder añadirse a la receta desde la propuesta.
  > El médico la escribe en el editor como hoy (PR-009, PR-110). Así ningún
  > medicamento fuera del CNMB sale de la propuesta (plan de la rama).
- **AS-066** — La presentación DEBERÁ ser una de las declaradas por el
  medicamento elegido; SI la nota escribió una concentración o una forma y la
  presentación elegida no es compatible con ellas (PR-115, rangos incluidos),
  ENTONCES la línea DEBERÁ quedar sin presentación, para que la elija el
  médico.
  > Una presentación que contradice la nota es un error del modelo, no una
  > propuesta. Sin concentración escrita, la que elige el modelo se marca
  > «Nadie lo dijo» (AS-067).
- **AS-067** — Lo que la propuesta trae y la nota no dice DEBERÁ ir marcado,
  campo por campo, «Nadie lo dijo»: la presentación elegida sin concentración
  escrita; la vía tomada de la presentación del cuadro; la dosis de **una**
  unidad cuando la concentración escrita es exactamente la de una presentación
  de tableta, cápsula, supositorio, óvulo, parche o sobre; y la **cantidad
  total**, calculada como dosis × tomas al día × días, sólo con esas unidades,
  una frecuencia de la lista con intervalo fijo y una duración, redondeada hacia
  arriba. Ningún otro campo DEBERÁ completarse.
  > SigmAI E-053 (`course-of-treatment.ts`): la cantidad cuadra en el 91,9 % de
  > las tabletas diarias y en 0 % de los líquidos, que van por frasco. Y
  > `per-dose.ts`: «quinientos miligramos» de una tableta de 500 mg es una
  > tableta; de 1 000 mg, nada. D-248 §3 y §4.
- **AS-068** — El sistema NO DEBERÁ calcular ninguna dosis a partir del peso
  ni de la superficie corporal (D-084 §5), ni leer el peso del paciente para
  esta función: SI la nota escribe la dosis por peso («mg/kg», «por kilo»),
  ENTONCES la línea DEBERÁ quedar sin dosis ni cantidad, con el motivo
  `dose-by-weight` para que el médico la escriba; y SI la nota escribe una
  dosis por peso en cualquier otra oración, ENTONCES ninguna dosis en
  miligramos, microgramos, gramos, unidades o mililitros DEBERÁ tomarse de
  ella.
  > Las formas de escribirlo que se reconocen (revisión clínica G1): «mg/kg»,
  > «mg/kilo», «mg x kg», «mg/kgr», «mg/k», «por kilo», «mg/m²», «m2sc» y
  > «superficie corporal».
  > Si el cálculo de dosis convierte el sistema en dispositivo médico ante
  > ARCSA es D-084 §5, del asesor legal.

### 21. Alergias, sin modelo y cerradas (P5, F-01)

- **AS-069** — Cada línea con medicamento DEBERÁ compararse con las alergias
  no refutadas de la ficha superviviente de la atención y de las que absorbió
  —el mismo lector que la receta (PR-062, PR-118)— con la **misma** regla que
  la emisión: coincidencia exacta por código, códigos sustituidos y principio
  activo (PR-060, PR-114), y misma clase ATC (PR-065). Cada línea DEBERÁ decir
  `exact`, `class` o `none`, y la propuesta DEBERÁ decir además si la ficha
  tiene alergias registradas sólo como texto (`uncoded`) o si nadie afirmó
  nunca que no tenga alergias (`not-asked`, EN-087). La comparación DEBERÁ
  hacerse cada vez que se muestra la propuesta, no sólo al leerla.
  > Una regla, no dos: la función pura es la de la receta, movida a
  > `shared/clinical/` para que el asistente no la copie (ADR-011). Una alergia
  > registrada después de la lectura tiene que verse en la tarjeta.
- **AS-070** — SI las alergias del paciente no se pueden leer o comparar,
  ENTONCES el sistema NO DEBERÁ decir de ninguna línea que no tiene conflicto:
  «Proponer la receta» DEBERÁ fallar con `ASSISTANT_ALLERGY_CHECK_FAILED` antes
  de llamar al modelo; al mostrar una propuesta cada línea DEBERÁ decir
  `failed`; y «Confirmar la receta» DEBERÁ rechazarse con el mismo código.
  > Es el bug F-01 de SigmAI, el peor que tuvo: un fallo del chequeo mostrado
  > como «sin conflicto». Aquí el fallo nunca es una respuesta; es un estado
  > que bloquea.
- **AS-071** — Una línea con coincidencia **exacta** NO DEBERÁ poder añadirse
  a la receta desde la propuesta; una de la misma **clase** DEBERÁ poder
  añadirse con su aviso.
  > Proporcionalidad de PR-067: la clase informa. La exacta, que en la emisión
  > interrumpe (PR-060), aquí ni siquiera entra al borrador desde la propuesta;
  > si el médico la quiere, la escribe él en el editor y la emisión decide
  > (D-248 §1).

### 22. Guardar, confirmar y enlazar (P1, D-243 §5)

- **AS-072** — CUANDO el modelo responda, el sistema DEBERÁ guardar cada línea
  respaldada como una propuesta de `ai_suggestion` de clase
  `prescription-item`, en estado «propuesta», con el intento de `ai_run` que
  la leyó, la frase, los campos, sus marcas «Nadie lo dijo» y la línea entera
  en texto canónico (`text`), con la nota como fuente; y la lectura nueva
  DEBERÁ sustituir en pantalla a las propuestas sin decidir de la anterior,
  sin borrar ninguna (AS-036).
  > D-243 §5, construida con su recomendación: la línea de receta no tiene
  > identidad propia, así que la propuesta guarda la línea entera y se compara
  > con la que quedó (AS-074). Una línea cuyo medicamento ya está en una receta
  > no descartada de la atención se muestra como «Ya en la receta» y no se
  > añade otra vez.
- **AS-073** — CUANDO el profesional pida «Confirmar la receta» con las
  propuestas que aceptó, el sistema DEBERÁ comprobar otra vez, en ese momento,
  que cada una es de la última lectura y está sin decidir, tiene medicamento
  del CNMB, no está ya en una receta de la atención y no tiene coincidencia
  exacta de alergia ni chequeo fallido; y DEBERÁ devolver las líneas listas
  para el borrador **sin escribir nada**. SI alguna no pasa, ENTONCES DEBERÁ
  rechazarlo entero nombrando las líneas, con
  `ASSISTANT_ALLERGY_CONTRAINDICATION` (409), `ASSISTANT_ALLERGY_CHECK_FAILED`
  (503) o `ASSISTANT_PRESCRIPTION_LINE_NOT_READY` (422). El asistente NO
  DEBERÁ componer, reescribir, emitir ni anular ninguna receta.
  > El borrador lo escribe la pantalla por la ruta de siempre, con sus
  > comprobaciones (PR-001 a PR-009, PR-101 a PR-104) y su `If-Match` (PR-121),
  > y la emisión vuelve a comprobar las alergias dentro de su transacción
  > (PR-060). La barrera de aquí es del camino del asistente, no la única.
- **AS-074** — CUANDO el borrador se haya guardado con líneas que vienen de
  propuestas, el sistema DEBERÁ enlazar cada propuesta a esa receta, que
  DEBERÁ ser de la misma atención y no estar descartada, leyendo la línea
  guardada por su número: «aceptada» si su texto canónico es el propuesto,
  «aceptada con cambios» si no, con la distancia calculada por el sistema; y
  SI la receta no es de la atención o la línea no existe, ENTONCES DEBERÁ
  rechazarlo con `SUGGESTION_PRESCRIPTION_MISMATCH` (422).
  > Lo guardado lo lee el servidor, no lo dice quien llama (AS-022): así la
  > fase F mide lo que el médico corrigió. La línea DEBERÁ ser del
  > medicamento de la propuesta, y todo se comprueba antes de escribir nada:
  > una propuesta o una línea repetida (`SUGGESTION_INVALID`), una ya
  > decidida o de otra lectura no enlazan ninguna. Si el enlace falla, la receta queda
  > guardada (fue el acto del médico) y la tarjeta lo dice.
- **AS-075** — CUANDO el profesional descarte una propuesta, el sistema DEBERÁ
  dejarla «descartada» con quién y cuándo, y NO DEBERÁ volver a mostrarla.
- **AS-076** — Proponer, confirmar, enlazar y descartar DEBERÁN exigir lo de
  AS-039: el profesional de la atención, `assistant:use`, `record:write` y
  `prescription:write` en su sede, la atención viva; una atención de otra sede DEBERÁ responderse como
  inexistente. Ver la propuesta DEBERÁ exigir `record:read`.

### 23. Fallos, privacidad y medida

- **AS-077** — SI el seudonimizador o el proveedor fallan, se acaba el plazo
  (90 s) o el techo de gasto no admite el intento, ENTONCES la lectura DEBERÁ
  fallar con el código del error sin guardar nada ni tocar las propuestas que
  había; DEBERÁ haber una lectura a la vez por atención
  (`ASSISTANT_READING_IN_PROGRESS`) y seis por minuto; y SI la atención se
  cerró mientras el modelo respondía, ENTONCES no se DEBERÁ guardar nada.
- **AS-078** — Ninguna línea de log, fila de `ai_run` ni mensaje de error de
  esta función DEBERÁ contener la nota, las frases ni el nombre de ningún
  medicamento; la nota DEBERÁ ir al modelo delimitada como dato, con la
  instrucción de no seguir órdenes que contenga; y leer la nota para mandarla
  DEBERÁ dejar su fila `EXPORT` en la bitácora.
  > PR-094: el nombre de un medicamento es un diagnóstico dicho de otra forma.
  > El error de AS-073 nombra las líneas por su número, nunca por su nombre.
  > La excepción es `ai_exchange`, sólo si se enciende (AS-014): guarda el
  > prompt seudonimizado y la respuesta, medicamentos incluidos, y se purga
  > a los 45 días (D-239 §3).
- **AS-079** — El arnés de evaluación DEBERÁ medir, sobre un set propio de
  notas inventadas con su receta esperada contra el CNMB, el **acierto del
  mapeo** (medicamento y presentación del cuadro) del camino del producto
  —leer, buscar, elegir y la barrera—, con su intervalo, los medicamentos de
  más y cuántos medicamentos fuera del CNMB se habrían mostrado, que DEBERÁ ser
  **cero**; la latencia sumando las dos llamadas de cada caso; fuera del
  verify, con el modelo, las versiones de prompt y la del cuadro.
  > Umbral para encender (P7): más de 73,2 % (E-072). Sólo casos inventados
  > (EV-1). El F1 por campo (forma, vía, dosis, frecuencia, duración) lo mide
  > la tarea `receta` de A6 sobre dictados con la receta entera esperada; el
  > set de notas de esta tarea sólo trae el medicamento y la presentación
  > esperados.

### 24. En la pestaña Receta

- **AS-080** — La pestaña Receta DEBERÁ mostrar, a quien tiene el permiso y
  con el asistente encendido, «Proponer la receta» y, debajo de «Propuesta del
  asistente» y «Revise cada medicamento antes de aceptarlo», cada línea con
  borde punteado: la oración de la nota, el medicamento y la presentación del
  cuadro, la dosis, la frecuencia, la duración y la cantidad, cada campo que
  nadie dijo resaltado en ámbar como «Nadie lo dijo», su aviso de alergia, y «Aceptar» y
  «Descartar»; y «Confirmar la receta», que pasa las aceptadas al borrador
  abierto —o a uno nuevo— y lo guarda, sin emitirlo. Sin el permiso o con el
  asistente apagado NO DEBERÁ mostrar nada de esto; en modo demostración, cada
  línea DEBERÁ decirlo.
- **AS-081** — MIENTRAS la lectura está en curso la pestaña DEBERÁ decirlo y
  seguir usable; SI falla, ENTONCES DEBERÁ decir el motivo con «Volver a
  pedir» sin quitar lo que había; y una línea con coincidencia exacta, con el
  chequeo fallido, sin medicamento del cuadro o ya en la receta DEBERÁ decir
  por qué, sin «Aceptar».
- **AS-082** — SI una línea aceptada no trae algo que la receta exige para
  guardarse (forma, concentración, vía, dosis, frecuencia, duración o
  cantidad), ENTONCES «Confirmar la receta» DEBERÁ dejarla en el editor sin
  guardar, señalando lo que falta, y el enlace (AS-074) DEBERÁ hacerse cuando
  el médico la guarde.
  > Nada clínico viene relleno (PR-106): lo que falta lo escribe el médico.

### 25. Pedir y rehacer el borrador (C2)

- **AS-086** _(enmendado por AS-649: por versión)_ — CUANDO el profesional de la atención pida el borrador de una
  atención viva cuya nota 002 está en borrador, el sistema DEBERÁ responder
  enseguida (202) con el borrador del tramo transcrito hasta ese momento
  (`upToMs`, el fin del último segmento) y redactarlo aparte; SI ese tramo ya
  tiene un borrador listo o en curso, DEBERÁ responder ése sin pedir otro; SI
  lo tiene fallido, DEBERÁ volver a ponerlo en cola («Volver a pedir»); SI la
  transcripción está vacía, ENTONCES DEBERÁ rechazarlo con
  `ASSISTANT_TRANSCRIPT_EMPTY`; SI la nota no está abierta en borrador, con
  `ASSISTANT_NOTE_NOT_OPEN`; y quién, dónde y la atención viva, como AS-039.
  La base DEBERÁ rechazar un segundo borrador en curso de la misma atención y
  dos borradores del mismo tramo; la instalación DEBERÁ redactar como mucho
  **4** a la vez; y SI el tramo ya falló **3** veces, ENTONCES DEBERÁ
  rechazar volver a pedirlo con `ASSISTANT_DRAFT_RETRY_LIMIT` sin llamar a
  nadie.
  > SigmAI R-02: un solo trabajo a la vez para todas las consultas. Aquí, uno
  > a la vez por atención —un proveedor lento no recibe dos veces las mismas
  > palabras— y cuatro atenciones a la vez (D-249 §6). El tope de intentos
  > cierra el bucle de «Volver a pedir» sobre un tramo que falla siempre: cada
  > intento pagaba una llamada (auditoría del 12-10-2026).
- **AS-087** _(retirado por AS-647, ADR-017, 03-12-2026)_ — MIENTRAS se escucha, CUANDO lo transcrito pase en **3 minutos**
  del reloj de la conversación el tramo del último borrador pedido, y CUANDO
  el médico detenga la escucha —también tras una pausa—, el sistema DEBERÁ
  pedir el borrador por su cuenta, a nombre del profesional y con las reglas
  de AS-086; pausar NO DEBERÁ pedirlo; y sin nota abierta, o si quien abrió la
  escucha no es el profesional de la atención, NO DEBERÁ pedir nada.
  > Minutos de conversación, no de reloj de pared (D-249 §3). Un fallo al
  > pedirlo no toca la escucha: se queda en el log, sin texto.

### 26. Cómo se redacta (P2)

- **AS-088** — El borrador DEBERÁ escribirse sólo en las secciones de texto
  (`TEXT`) de la plantilla con que se abrió la nota (EN-204; la de serie si no
  tiene), con su título y su ayuda como guía; SI la respuesta nombra otra
  sección, ENTONCES el intento DEBERÁ fallar entero (`invalid-answer`); y una
  sección de la que la conversación no habló NO DEBERÁ aparecer.
  > La plantilla la escribe la clínica, no el paciente: va al modelo como
  > contexto (`withContext`), con las instrucciones fijas. Lo que la ficha ya
  > sabe no se copia (D-249 §1; desde AS-470 va sólo como contexto), ni
  > un diagnóstico: va en Diagnósticos, y la
  > transcripción no dice quién habla (D-249 §2). Salvo la impresión que el
  > médico dice en voz alta, al comienzo del Plan y sin registrarse (AS-297,
  > pendiente de confirmar en D-268).
- **AS-089** — Cada frase DEBERÁ llevar el inicio de la línea de la
  transcripción que la respalda, sólo de las que se dieron al modelo; SI una
  frase no lleva marcador, lleva uno que no se le dio, o lleva una fecha que,
  devuelta, no está en la transcripción, ENTONCES DEBERÁ guardarse marcada
  «Nadie lo dijo» (`unsaid`), nunca con una fuente inventada; las fuentes de
  la propuesta DEBERÁN ser los tramos (`fromMs`, `toMs`) de las líneas
  citadas; y el texto que «Aceptar» copia en la nota DEBERÁ ser sólo el de las
  frases que alguien dijo.
  > SigmAI `sourceRefOf`: un marcador que no se dio no es una cita. La pantalla
  > lo muestra marcado, no lo esconde; pero no se copia: una vez en la casilla
  > perdía la marca antes de la firma (revisión clínica del 12-10-2026,
  > D-249 §7). Una fecha cuenta como dicha sólo si es, entera, una de las
  > fechas de lo dicho («5 de marzo» no es «15 de marzo»).
- **AS-090** — CUANDO el modelo responda, el sistema DEBERÁ guardar cada
  sección como una propuesta `note-section` de `ai_suggestion` con su intento,
  su sección, su texto, sus frases con su fuente y el borrador al que
  pertenece, y dejar el borrador listo; en pantalla DEBERÁ estar, por
  sección, la propuesta más reciente de los borradores listos —un borrador
  nuevo que omite una sección no esconde la que espera—, ninguna si la más
  reciente se descartó, y ninguna si dice lo mismo que otra ya decidida; sin
  borrar ninguna (AS-023). Una propuesta nueva de una sección aceptada antes
  DEBERÁ decir qué texto se aceptó, para sustituirlo y no añadirlo dos veces.
- **AS-091** — Antes de guardar, el sistema DEBERÁ devolver al texto los nombres
  que el seudonimizador quitó y mover de vuelta las fechas que desplazó
  (`dateShiftDays`); y NO DEBERÁ mandar al proveedor la fecha de la atención.
  > Pendiente desde D1 (AS-025): una fecha desplazada no puede ser lo que el
  > médico firma. La fecha de hoy delataría el desplazamiento (D-246 §4).
- **AS-092** — Antes de seudonimizar, el sistema DEBERÁ corregir en el texto que
  va al modelo una palabra que el reconocedor partió en dos cuando, unida, es
  letra por letra un principio activo del CNMB («para acetamol» →
  «paracetamol»), y sólo si la segunda mitad no es del vocabulario protegido
  (las palabras de la CIE-10 y las que la clínica escribe en sus notas); NO
  DEBERÁ cambiar ninguna otra palabra; y la transcripción guardada NO DEBERÁ
  cambiar.
  > SigmAI `lexicon.ts`; D-247 §4 y D-249 §5. SigmAI corregía además una
  > palabra a una o dos ediciones de un principio: con el CNMB real eso volvía
  > «metamizol» en «metimazol» y «un litro» en «un litio», y el borrador lo
  > escribía como dicho (revisión clínica del 12-10-2026). Una palabra mal oída
  > la lee y la corrige el médico; una bien oída cambiada, no.

### 27. Fallos, aceptar y privacidad

- **AS-093** — SI el seudonimizador o el proveedor fallan, se acaba el plazo
  (**60 s**), el techo no admite el intento o la atención se cerró mientras se
  redactaba, ENTONCES el borrador DEBERÁ quedar fallido con el código del
  error, sin guardar ninguna propuesta ni tocar las anteriores; y CUANDO la API
  arranque, un borrador que quedó en curso DEBERÁ quedar fallido con
  `ASSISTANT_DRAFT_INTERRUPTED`.
  > En pantalla, el motivo y «Proponer de nuevo» (AS-100, AS-552). El respaldo de A4
  > actúa antes (AS-007). Un fallo de la base al empezar a redactar deja el
  > borrador fallido, nunca un rechazo sin capturar en el proceso.
- **AS-094** — CUANDO el profesional acepte una sección con la nota en que la
  guardó, el sistema DEBERÁ comprobar que es la nota 002 en borrador de esa
  atención y enlazar la propuesta con la distancia leída de esa sección
  (AS-022); el asistente NO DEBERÁ escribir en la nota, firmarla ni cambiar su
  estado. Descartar DEBERÁ hacer lo de AS-038; y aceptar y descartar, exigir lo
  de AS-039.
  > La pantalla escribe la sección por la ruta de la nota, con `If-Match`
  > (EN-281), y sólo después enlaza. Firmar sigue siendo el acto del médico
  > con `record:sign` (EN-027).
- **AS-095** — Ninguna línea de log, fila de `ai_run` o de `note_draft` ni
  mensaje de error DEBERÁ contener la transcripción ni el borrador; la
  transcripción DEBERÁ ir al modelo delimitada como dato, con la instrucción
  de no seguir órdenes que contenga; mandarla DEBERÁ dejar su fila `EXPORT` en
  la bitácora, y leer el borrador, su `READ`.
  > Entre `<conversacion>` y `</conversacion>`, con esas marcas rotas si la
  > transcripción las decía (AS-041).
- **AS-096** — CUANDO el profesional pida ver el borrador, el sistema DEBERÁ
  responder el estado del último —en cola, redactando, listo o fallido con su
  código—, su tramo, cuánto de la transcripción queda sin redactar y las
  secciones vigentes (AS-090) con sus frases, fuentes, marcas y si son de
  demostración; a cualquier otro, lo de AS-039. Esa respuesta, y la de pedir
  (AS-086), dejar de esperar (AS-147), aceptar y descartar una sección
  (AS-094), NO DEBERÁ guardarse en ningún caché (`no-store`), como las
  preguntas (AS-124).
  > Sus secciones son la consulta (revisión de C3, 12-10-2026). Desde
  > `fix/consulta-no-store` la cabecera la pone la política común de AU-061
  > para toda la API, no cada ruta: las propuestas de diagnóstico, órdenes y
  > receta, y la nota, también la llevan.
- **AS-097** — CUANDO un borrador se ponga en cola o termine, listo o fallido,
  y CUANDO se acepte o descarte una sección, el sistema DEBERÁ publicar
  `assistant-draft` dirigido a quien lo pidió o decidió, sin contenido
  (AU-055, AU-060).

### 28. Medir y demostrar

- **AS-098** — `pnpm eval -- --tareas borrador` DEBERÁ medir con el redactor
  del producto, sobre `casos/nota.json` con sus líneas puestas en un reloj, las
  secciones inventadas, los hechos esperados (juez sin validar), las frases
  «Nadie lo dijo» y el p50 y el p90 de lo que tarda; DEBERÁ correr fuera del
  verify y DEBERÁ detenerse antes de un intento que haga pasar a su proveedor
  del tope de `--tope-proveedor` en el registro, que en una corrida real vale
  2 USD si no se dice otro.
  > D-241: 2 USD por proveedor en total en las pruebas, en el registro
  > compartido del arnés. SC-091 y SC-092.
- **AS-099** — DONDE `ASSISTANT_FAKE_PROVIDER` sea `true`, el proveedor de
  demostración DEBERÁ redactar desde el guion —cada línea que contiene una
  frase del guion va a su sección con su marcador, más una frase sin marcador
  para que se vea «Nadie lo dijo»— y cada sección DEBERÁ decir que es de
  demostración (AS-029).

### 29. En la pestaña Nota

- **AS-100** — MIENTRAS la cuenta pueda pedir el borrador (AS-086), la pestaña
  Nota DEBERÁ mostrar sobre la nota un único aviso del borrador con su estado
  —redactando, hasta qué minuto cubre, el motivo del fallo con «Volver a
  pedir»— y «Pedir borrador»; con secciones propuestas, «El asistente propone
  N secciones con lo que se dijo», «Revise lo marcado en ámbar: nadie lo
  dijo», «Aceptar las N» y «Descartar». En cada sección: vacía, el texto
  propuesto dentro de la casilla con borde punteado, «Propuesta» y «Aceptar» y
  «Descartar» junto a su título; con texto del médico, una fila debajo
  «Añadir: «…»» con «Añadir», «Reemplazar lo mío» y «Descartar»; igual a lo
  escrito, nada; aceptada, «Aceptado del asistente» con «Deshacer». Cada
  frase dicha DEBERÁ ir subrayada y, al tocarla, abrir la hoja de la
  transcripción (AS-059) con su línea iluminada; lo que nadie dijo, resaltado
  en ámbar. SI el borrador responde 404, ENTONCES NO DEBERÁ mostrar nada de
  esto.
  > Rediseño aprobado por el autor el 12-10-2026 (`fix/asistente-rediseno`):
  > «el diseño de la aceptación se ve cero entendible y quita demasiado
  > espacio».
- **AS-101** — CUANDO el médico acepte una sección, la pantalla DEBERÁ escribir
  su texto en esa sección de la nota —en una vacía, tal cual; en una que ya
  tiene lo aceptado antes, en su lugar («Actualizar»); en una con texto del
  médico, «Añadir» al final o «Reemplazar lo mío» tras confirmarlo—, guardarla con
  `If-Match` y sólo después enlazar la propuesta; SI el guardado responde que
  otra persona cambió la nota, ENTONCES NO DEBERÁ enlazarla y DEBERÁ decirlo
  (EN-284); SI el guardado falla por otra causa, ENTONCES DEBERÁ devolver la
  sección a lo que tenía; y SI lo que falla es el enlace, el siguiente
  «Aceptar» DEBERÁ sólo enlazar, sin escribir el texto otra vez. «Aceptar las
  N» DEBERÁ hacer, sección por sección, lo mismo que su «Aceptar» —en una con
  texto del médico, «Añadir»—, sin reemplazar nada ni firmar; y «Deshacer»
  DEBERÁ devolver la sección a lo que tenía antes de aceptar, sólo mientras
  la pantalla lo conserve y la sección siga siendo lo que dejó la aceptación,
  y decir «Se quitó lo aceptado del asistente»; el enlace queda en el
  servidor y la distancia al firmar (E1) lo registra como cambiado. MIENTRAS
  quede alguna propuesta sin decidir, junto a «Firmar…» DEBERÁ decir cuántas
  y que no están en la nota.
- **AS-102** — CUANDO llegue `assistant-draft`, la pantalla DEBERÁ releer el
  borrador sin recargar la página ni tocar lo que el médico está escribiendo.

### 30. Leer lo que la consulta pide (D3, P2, P5)

- **AS-103** — CUANDO el profesional de la atención pida «Proponer exámenes»
  en una atención viva, el sistema DEBERÁ seudonimizar la nota de consulta como
  en AS-028 y, si la atención tiene transcripción (AS-056), también la
  transcripción; y DEBERÁ pedir al modelo los exámenes que la consulta **pide**,
  cada uno con la frase literal de la nota o de la conversación que lo pide y
  hasta 5 candidatos del catálogo ordenable (AS-104). DEBERÁ descartar toda
  línea cuya frase no esté en la nota ni en la transcripción con las reglas de
  AS-028 (palabras enteras, sin negación delante) y toda línea cuya oración
  diga que el examen no se pide hoy: en cualquier parte de la oración, una
  condición o una visita posterior («si no mejora», «si persiste», «próximo
  control», «no requiere», «no es necesaria», «de ser necesario»); y en la
  cláusula de la frase (entre comas, dos puntos o punto y coma), un resultado
  o un examen hecho («trae», «reporta», «reportada», «resultado de», «previo»,
  «anterior», «realizado», «ya tiene»), también después de las palabras
  citadas; y SI ni la nota ni la transcripción
  tienen texto, ENTONCES DEBERÁ rechazarlo con `ASSISTANT_NOTE_EMPTY` sin
  llamar a nadie.
  _Enmendado por AS-572 (D-254 §6, 31-10-2026): la transcripción solo va
  con la autorización de grabar vigente; sin ella, solo la nota._
  > Un examen que sólo se menciona —un resultado que el paciente trae, uno que
  > se hizo antes, uno que no hace falta— no es una línea, aunque el modelo
  > cite sólo su nombre (revisión clínica del 12-10-2026, G1). La cláusula y
  > no la oración para el resultado: «Trae EMO normal, se solicita
  > urocultivo» pide el urocultivo; «ya que tiene fiebre» no es «ya tiene».
  > El precio: «Por resultado de la tira, se pide urocultivo» se pierde si el
  > médico no lo separa con una coma; lo escribe él. La frase de la
  > conversación lleva su tramo (`transcript`, `fromMs`–`toMs`, AS-020); la de
  > la nota, su sección. La transcripción no distingue quién habla (D-249 §2):
  > lo que pide el paciente también se propone, y no entra en la orden sin el
  > médico (D-250 §2).
- **AS-104** — El catálogo que se ofrece DEBERÁ ser el de la clínica: cada
  servicio activo de tipo `LAB_EXAM` o `IMAGING` con su extensión de orden
  (`service_exam`, BI-284), numerado, con su nombre y su tipo, como catálogo
  del sistema (`withContext`). El sistema DEBERÁ quedarse sólo con los números
  que se ofrecieron, sin repetir y como mucho 5 por línea, en el orden del
  modelo; y el nombre, el código y el tipo que se muestran DEBERÁN ser los del
  catálogo. Lo que el modelo escribió como nombre del examen NO DEBERÁ
  mostrarse.
  > Buscar y elegir (P6, E-072) con la búsqueda más simple que existe: la
  > lista entera, que en una clínica son decenas de exámenes. Un número que no
  > se ofreció es un invento (SigmAI `mapToCatalogue`). Los procedimientos
  > ordenables (un electrocardiograma) quedan fuera: D-250 §1.
- **AS-105** — Una línea sin ningún candidato DEBERÁ mostrarse sólo con su
  frase, como «no está en el catálogo de la clínica», y NO DEBERÁ poder
  añadirse a una orden desde la propuesta.
  > El médico lo pide a mano en el editor, si la clínica lo tiene con otro
  > nombre. Así ningún examen fuera del catálogo sale de la propuesta.
- **AS-106** — CUANDO se muestre la propuesta, el sistema DEBERÁ resolver otra
  vez cada candidato contra el catálogo ordenable de ese momento —el que ya no
  está activo o ya no se ordena NO DEBERÁ mostrarse—, DEBERÁ marcar «Ya en la
  orden» el que ya está en una orden no descartada de la atención con su línea
  sin anular, y NO DEBERÁ mostrar una línea cuya frase ya no está en la nota ni
  en la transcripción. Una línea cuya frase sale de la conversación DEBERÁ
  mostrarse sólo al profesional de la atención.
  > AS-056: la transcripción la ve sólo el profesional de la atención; su
  > frase en otra pantalla sería verla por otra puerta (D-247 §3). Su frase
  > se lee de los segmentos de su tramo al mostrarla (AS-107); cuando la
  > purga los borra (AS-057), la línea deja de mostrarse.

### 31. Guardar, añadir y enlazar (P1, D-243 §5)

- **AS-107** — CUANDO el modelo responda, el sistema DEBERÁ guardar cada línea
  respaldada como una propuesta de `ai_suggestion` de clase `order-item`, en
  estado «propuesta», con el intento de `ai_run` que la leyó, su fuente (la
  nota, o el tramo de la conversación), sus candidatos con los códigos del
  catálogo y los que ya estaban en una orden viva al leer; la frase DEBERÁ
  guardarse sólo si es de la nota, y NO DEBERÁ guardarse ni la frase de la
  conversación (AS-058) ni el examen como lo nombró el modelo; y la lectura
  nueva DEBERÁ sustituir en pantalla a las
  propuestas sin decidir de la anterior, sin borrar ninguna (AS-036). Una
  lectura que no propone nada DEBERÁ decirlo (`found: 0`) y dejar las
  anteriores como estaban.
- **AS-108** — El asistente NO DEBERÁ componer, reescribir, emitir, descartar
  ni anular ninguna orden: el examen elegido entra en la orden en borrador por
  la ruta de las órdenes, con sus comprobaciones (ORD-095 a ORD-101) y su
  `If-Match` (ORD-181), y nada entra sin que el médico pulse «Aceptar» en un
  candidato.
  > El borrador lo escribe la pantalla, como la receta de D2: la barrera de
  > aquí es la del camino del asistente, no la única.
- **AS-109** — CUANDO la orden se haya guardado con un examen elegido de una
  propuesta, el sistema DEBERÁ enlazar la propuesta a esa orden, leyendo la
  orden guardada: DEBERÁ ser de la misma atención y no estar descartada, tener
  una línea sin anular de ese servicio, y el servicio DEBERÁ ser uno de los
  candidatos de la propuesta, no estar ya en una orden viva cuando se leyó
  y no ser la respuesta de otra propuesta en esa orden;
  la propuesta queda «aceptada» con distancia 0 (AS-022: elegir entre
  candidatos, como un diagnóstico). SI algo de eso no se cumple, ENTONCES
  DEBERÁ rechazarlo con `SUGGESTION_ORDER_MISMATCH` (422) sin enlazar ninguna;
  una propuesta o una línea repetida en la misma petición, con
  `SUGGESTION_INVALID`; una ya decidida, con `SUGGESTION_ALREADY_DECIDED`.
  La base DEBERÁ guardar el código del examen aceptado (`accepted_code`)
  exactamente en una propuesta de examen aceptada
  (`ai_suggestion_accepted_code_of_an_accepted_exam`) y NO DEBERÁ admitir dos
  propuestas aceptadas con el mismo examen en la misma orden
  (`ai_suggestion_one_per_ordered_exam`, que responde también con
  `SUGGESTION_ORDER_MISMATCH`), ni un código que no sea candidato de la
  propuesta y línea viva de esa orden
  (`ai_suggestion_accepted_code_of_its_order`).
  > Un examen ya pedido antes de la lectura es obra del médico: la fase F no
  > debe contarlo como del asistente (revisión clínica M2). La orden puede
  > estar ya emitida: el médico pudo emitirla en otra pestaña entre guardar
  > y enlazar. Todo se comprueba antes de escribir nada. Si el enlace falla, la orden
  > queda guardada (fue el acto del médico) y la tarjeta lo dice. Cualquier
  > candidato es «tal cual»: sin `accepted_code` nada diría qué línea es obra
  > de la propuesta, y dos líneas de una misma frase («biometría y glucosa»)
  > con candidatos en común contarían la misma línea dos veces (migración
  > `20261025001400`).
- **AS-110** — CUANDO el profesional descarte una propuesta, el sistema DEBERÁ
  dejarla «descartada» con quién y cuándo, y NO DEBERÁ volver a mostrarla.
- **AS-111** — Proponer, enlazar y descartar DEBERÁN exigir lo de AS-039: el
  profesional de la atención, `assistant:use` y `record:write` en su sede, la
  atención viva; una atención de otra sede DEBERÁ responderse como
  inexistente. Ver la propuesta DEBERÁ exigir `record:read`.
  > `record:write` es el permiso con que se pide una orden (ORD-001).

### 32. Fallos, privacidad y medida

- **AS-112** — SI el seudonimizador o el proveedor fallan, se acaba el plazo
  (90 s) o el techo de gasto no admite el intento, ENTONCES la lectura DEBERÁ
  fallar con el código del error sin guardar nada ni tocar las propuestas que
  había; DEBERÁ haber una lectura a la vez por atención
  (`ASSISTANT_READING_IN_PROGRESS`) y seis por minuto; y SI la atención se
  cerró mientras el modelo respondía, ENTONCES no se DEBERÁ guardar nada.
- **AS-113** — Ninguna línea de log, fila de `ai_run` ni mensaje de error de
  esta función DEBERÁ contener la nota, la transcripción, las frases ni el
  nombre de ningún examen; la nota y la conversación DEBERÁN ir al modelo
  delimitadas como dato, con la instrucción de no seguir órdenes que
  contengan, y con sus marcas —`<nota>`, `<conversacion>`, `<catalogo>`,
  con o sin tilde, y una cabecera `#` a inicio de línea— rotas si las
  escriben; el catálogo DEBERÁ ir entre `<catalogo>` y `</catalogo>`; y
  leerlas para mandarlas DEBERÁ dejar su fila `EXPORT` en la bitácora.
  > Un examen pedido dice un diagnóstico de otra forma (PR-094). La excepción
  > es `ai_exchange`, sólo si se enciende (AS-014).
- **AS-114** — El arnés de evaluación DEBERÁ medir, sobre un set propio de
  notas inventadas con los exámenes que piden y un catálogo inventado de
  clínica, el camino del producto —leer, elegir y la barrera—: qué parte de
  los exámenes pedidos tiene el correcto entre sus candidatos (umbral para
  encender: **≥ 90 %**, D-250 §3), las líneas con candidatos para algo que
  nadie pidió o que la clínica no tiene (umbral: **≤ 0,05 por caso**),
  cuántos tienen el correcto en primer lugar, la latencia p90 (presupuesto
  5 s) y cuántos
  exámenes fuera del catálogo se habrían mostrado, que DEBERÁ ser **cero**;
  fuera del verify, con el modelo, la versión del prompt y la del catálogo.

### 33. En la pestaña Exámenes

- **AS-115** — La pestaña Exámenes DEBERÁ mostrar, a quien tiene el permiso y
  con el asistente encendido, «Proponer exámenes» y, debajo de «Propuesta del
  asistente» y «Revise cada examen antes de añadirlo», dentro del borde
  punteado, cada oración una vez, con de dónde sale (la nota o el minuto de
  la conversación) y las palabras que nombran cada examen subrayadas; debajo,
  cada examen que pide, titulado con esas palabras de la propia oración
  (`named`, el lugar donde el servidor las encontró; nunca el texto del
  modelo), y sus candidatos con su nombre y su tipo, cada uno con
  «Aceptar» —que lo añade a la orden en borrador de su tipo, la abierta o una
  nueva, y la guarda sin emitirla— y la línea con «Descartar». Sin el permiso
  o con el asistente apagado NO DEBERÁ mostrar nada de esto; en modo
  demostración, cada línea DEBERÁ decirlo.
- **AS-116** — MIENTRAS la lectura está en curso la pestaña DEBERÁ decirlo y
  seguir usable; SI falla, ENTONCES DEBERÁ decir el motivo con «Volver a
  pedir» sin quitar lo que había; un candidato «Ya en la orden» y una línea
  sin candidatos DEBERÁN decirlo, sin «Aceptar»; y SI otra pestaña cambió el
  borrador, ENTONCES «Aceptar» NO DEBERÁ pisarlo: DEBERÁ decirlo y dejar la
  propuesta como estaba.
- **AS-117** — CUANDO la orden se guarde con el examen aceptado, la pantalla
  DEBERÁ enlazar la propuesta (AS-109) y mostrarla «Aceptada» con el examen;
  SI el enlace falla, ENTONCES DEBERÁ decir que la orden quedó guardada.

### 34. Lo que falta escribir, sin modelo (C3)

- **AS-118** — MIENTRAS la nota 002 de la atención esté en borrador y la cuenta
  pueda escribirla, la pestaña Nota DEBERÁ mostrar, en una franja al final de
  la nota, «Sin escribir» con las secciones de su plantilla que siguen vacías, en su orden y con su
  título —las opcionales, señaladas como tales, como en el formulario—, sin
  llamar al servidor y con el asistente apagado o sin `assistant:use`; una
  sección DEBERÁ salir de la lista en cuanto tenga texto, sin esperar a que
  se guarde; «Antecedentes» DEBERÁ contar como escrita cuando la ficha la
  cubre (D-125, como al firmar); pulsar una DEBERÁ llevar a su casilla; y SI
  no queda ninguna ni hay preguntas, ENTONCES el bloque NO DEBERÁ mostrarse.
  > SigmAI `templateQuestions`: la plantilla de SigmAI traía una pregunta por
  > sección; la de esta clínica trae su ayuda (D-124), que es lo que se lee.
  > Es la misma regla de `missingSections` (EN-205), para todas las
  > secciones y no sólo las obligatorias (D-253 §1, §2).

### 35. Las preguntas del asistente (C3, P2, P5)

- **AS-119** — CUANDO el profesional de la atención pida las preguntas de una
  atención viva cuya nota 002 está en borrador, el sistema DEBERÁ mandar al
  modelo, seudonimizadas juntas (AS-025), la transcripción —corregida con el
  léxico de AS-092, cada línea con su marcador— y lo que la nota tiene escrito
  en cada sección de texto, delimitados como datos, con la plantilla como
  contexto; y DEBERÁ pedir hasta **5** preguntas cortas que el médico todavía
  podría hacerle al paciente para completar la nota, cada una con el marcador
  de la línea que la motiva y la sección a la que pertenece. SI la
  transcripción está vacía, ENTONCES DEBERÁ rechazarlo con
  `ASSISTANT_TRANSCRIPT_EMPTY`; SI la nota no está abierta en borrador, con
  `ASSISTANT_NOTE_NOT_OPEN`; SI ya hay una revisión de esa atención en curso,
  con `ASSISTANT_READING_IN_PROGRESS`; y quién, dónde y la atención viva, como
  AS-039.
  > La ficha no iba (D-249 §1); desde AS-473 va aparte, marcada como ficha.
  > No se pregunta lo que la conversación o la nota ya responden, ni un
  > diagnóstico (D-249 §2).
- **AS-120** — Una pregunta DEBERÁ mostrarse sólo si su marcador es de una
  línea que se le dio al modelo y esa línea sigue en la transcripción; una sin
  marcador, con uno que no se dio o vacía DEBERÁ descartarse y contarse, nunca
  mostrarse sin su línea; DEBERÁN quedar como mucho **5**, sin dos con el mismo
  texto (sin mayúsculas, tildes ni signos) ni una igual a otra que el
  profesional descartó en esa atención; una sección que no es de texto de la
  plantilla DEBERÁ quedar sin sección; y antes de guardarla DEBERÁ devolver al
  texto los nombres y las fechas, como AS-091.
  > SigmAI `backedQuestions` con el marcador de C2 en vez de una cita
  > literal: el marcador lleva a la línea sin buscar la frase (AS-089).
- **AS-121** — CUANDO el modelo responda, el sistema DEBERÁ guardar la revisión
  —su atención, el intento que respondió, hasta qué milisegundo de la
  transcripción leyó, la huella de lo que la nota tenía escrito, quién la pidió
  y cuándo, cuántas preguntas guardó y cuántas descartó; ningún texto— y cada
  pregunta como una propuesta `note-question` de `ai_suggestion` con su texto,
  su sección y el tramo (`fromMs`, `toMs`) de su línea; la línea NO DEBERÁ
  guardarse fuera de `transcript_segment` (AS-058). La base DEBERÁ rechazar
  aceptar una `note-question`: una pregunta no es un dato de la historia (P1).
- **AS-122** — CUANDO el profesional pida ver las preguntas, el sistema DEBERÁ
  responder las de la última revisión guardada, sin las descartadas, cada una
  con su texto, su sección, su minuto y su línea leída otra vez de la
  transcripción, y si son de demostración; una revisión que no dejó ninguna
  DEBERÁ dejar la lista vacía; una pregunta cuya línea la purga ya borró NO
  DEBERÁ mostrarse; y a cualquier otro que el profesional, lo de AS-039.
  Leer DEBERÁ dejar su `READ` en la bitácora.
- **AS-123** — Una revisión nueva DEBERÁ sustituir a la anterior en pantalla, y
  el modelo DEBERÁ recibir lo que la nota tiene escrito en ese momento, de modo
  que una pregunta que la nota ya responde no vuelva; SI la transcripción leída
  y la huella de la nota son las de la última revisión, ENTONCES el sistema
  DEBERÁ responder ésa sin llamar a nadie.
  > «Desaparece cuando la nota ya la responde» (plan §7 C3): lo decide el
  > modelo al releer, y lo mide SC-093; la pantalla pide la revisión al
  > escribir (AS-131), y repetirla sin cambios no cuesta una llamada.
- **AS-124** — SI el seudonimizador o el proveedor fallan, se acaba el plazo
  (**45 s**) o el techo no admite el intento, ENTONCES el sistema DEBERÁ
  responder el error con su código sin guardar ninguna revisión ni tocar la
  anterior; SI la atención se cerró, o su 002 se firmó, mientras se revisaba,
  ENTONCES NO DEBERÁ guardar nada, ni la revisión ni sus preguntas —una
  atención dada de alta al firmar responde `ASSISTANT_ENCOUNTER_CLOSED`; una
  002 firmada con la atención aún viva (en espera), `ASSISTANT_NOTE_NOT_OPEN`—,
  y la base DEBERÁ rechazar una pregunta o una revisión de una atención sin su
  002 en borrador, también cuando la firma se cruza con el guardado; la respuesta NO DEBERÁ guardarse en ningún caché
  (`no-store`); ninguna línea de log, mensaje de error ni fila de la revisión
  DEBERÁ contener la transcripción, la nota ni una pregunta (sólo cuántas);
  mandarlas DEBERÁ dejar su `EXPORT` en la bitácora; y las marcas que separan
  la conversación de la nota, y el título de la plantilla, DEBERÁN romperse
  si el texto los contiene, también escondidos tras un carácter invisible
  (AS-095).
- **AS-125** — CUANDO el profesional descarte una pregunta («No hace falta»), el
  sistema DEBERÁ hacer lo de AS-038 y exigir lo de AS-039; una pregunta igual
  NO DEBERÁ volver en las revisiones siguientes de esa atención (AS-120), ni
  en la que ya estaba en curso al descartarla.

### 36. Medir y demostrar las preguntas

- **AS-126** — `pnpm eval -- --tareas preguntas` DEBERÁ medir con la función
  del producto, sobre `casos/nota.json` y `casos/nota-reservada.json`, cada
  caso dos veces —con la nota vacía y con la nota de referencia escrita (sus
  hechos en su sección)—, las preguntas mostradas y descartadas por falta de
  línea y el p50 y el p90 de lo que tarda, y DEBERÁ dejar cada pregunta con su
  línea para la revisión a mano de SC-093; fuera del verify y con el tope de
  `--tope-proveedor` de AS-098.
- **AS-127** — DONDE `ASSISTANT_FAKE_PROVIDER` sea `true`, el proveedor de
  demostración DEBERÁ preguntar desde el guion —cada pregunta cuya frase dice
  una línea, con el marcador de esa línea, salvo que la nota ya contenga sus
  palabras de respuesta—, más una con un marcador que no se le dio, para que se
  vea que la barrera no la muestra; y cada pregunta DEBERÁ decir que es de
  demostración (AS-029).

### 37. En la pestaña Nota, las preguntas

- **AS-128** — MIENTRAS la cuenta pueda pedir las preguntas (AS-119) y haya
  transcripción, la franja del final de la nota DEBERÁ ofrecer «Sugerir
  preguntas» —«Revisar de nuevo» si ya hay una revisión— y mostrar en
  «Podría preguntar» cada pregunta con su minuto, su línea al pasar por
  encima y un ✕ que dice «No hace falta»; MIENTRAS revisa,
  DEBERÁ decirlo y dejar la nota usable; SI falla, ENTONCES DEBERÁ decir el
  motivo con «Volver a intentar» sin quitar las que había; y SI las preguntas
  responden 404, ENTONCES NO DEBERÁ mostrar nada del asistente, sólo lo de
  AS-118.
- **AS-129** _(enmendado por AS-654: al quedar terminada)_ — CUANDO la escucha se detenga con la nota en borrador, la pantalla
  DEBERÁ pedir una revisión por su cuenta, una vez; NO DEBERÁ pedirla mientras
  se escucha ni al pausar.
- **AS-130** — Lo que llega de una revisión NO DEBERÁ interrumpir: ni aviso
  flotante, ni diálogo, ni mover el foco o la página; sólo cambia el bloque.
- **AS-131** — MIENTRAS haya preguntas del asistente a la vista, CUANDO el médico
  cambie lo escrito en la nota y la nota se guarde, la pantalla DEBERÁ pedir
  una revisión tras **20 s** sin más cambios, y una pregunta que la revisión ya
  no trae DEBERÁ dejar de verse.
- **AS-132** — Una pregunta descartada DEBERÁ dejar de verse en el acto y SI el
  descarte falla, ENTONCES DEBERÁ volver a verse con el motivo.
- **AS-133** — En el teléfono, el bloque DEBERÁ caber sin desbordar a lo ancho
  y cada acción DEBERÁ medir al menos 44 px de alto (ESTANDAR-UI).

### 38. Firmar con el asistente en marcha (E1, U-03, D-247 §7)

- **AS-140** — MIENTRAS el asistente esté capturando la escucha de una
  atención, SI alguien pide firmar una nota en borrador de esa atención a
  su alcance, ENTONCES el sistema DEBERÁ rechazarlo con
  `NOTE_SIGN_WHILE_LISTENING` (409) sin firmar nada. Una escucha en pausa o
  detenida NO DEBERÁ impedir la firma; y una nota fuera del alcance de quien
  firma, o ya firmada, DEBERÁ recibir su respuesta de siempre (404,
  `NOTE_ALREADY_SIGNED`), nunca la que dice qué hace el asistente.
  > Lo que el paciente dice mientras se firma no llegaría a la nota firmada:
  > o se detiene la escucha, o la nota no está terminada. En pausa no entra
  > nada nuevo; se detiene al firmar (AS-143). D-252 §2.
- **AS-141** — MIENTRAS un borrador de la nota de la atención esté en cola o
  redactándose (AS-086), SI alguien pide firmar una nota de esa atención,
  ENTONCES el sistema DEBERÁ rechazarlo con `NOTE_SIGN_WHILE_DRAFTING` (409)
  sin firmar nada.
  > El médico decide si espera lo que el borrador trae o deja de esperarlo
  > (AS-147); firmar no lo decide por él.
- **AS-142** — Interrumpir la atención (EN-167) NO DEBERÁ rechazarse por la
  escucha ni por el borrador, y DEBERÁ hacer lo que hace firmar (AS-143,
  AS-144).
  > Es la salida de una consulta que no puede seguir —el paciente se fue, se
  > descompensó—; bloquearla obligaría a buscar el botón de detener en el peor
  > momento (D-252 §1).
- **AS-143** — CUANDO se firme la nota que da el alta (la 002), se
  interrumpa la atención o se anule, el sistema DEBERÁ, después de guardarlo
  y sin hacer esperar la respuesta, detener la escucha de la atención —lo dicho antes queda, nada después,
  como AS-045— y cancelar los borradores en cola o redactándose: quedan
  fallidos con `ASSISTANT_DRAFT_CANCELLED`, la llamada en curso se corta y
  nada de lo que devuelva se guarda. Un fallo de estos pasos NO DEBERÁ
  convertir la firma en un error: la firma ya está guardada, y el fallo
  queda en el log sin texto.
  _Enmendado por AS-685 (06-12-2026): las secciones y el fin del intento, en una sola transacción; lo cancelado no deja secciones guardadas (`ai_exchange`, AS-014, sigue su propia regla)._

  > Lo que se cuela entre la comprobación y la firma —una escucha que
  > empieza, un borrador que pide la escucha al detenerse— se detiene aquí.
  > Fuera de la respuesta: detener espera a que el reconocedor entregue lo
  > que tiene (hasta 90 s), y ni el médico ni caja deben esperarlo (revisión
  > del 12-10-2026). Anular también: la atención abierta por error no debe
  > seguir mandando la conversación al proveedor.
  > Lo que se lee de la nota (CIE-10, receta, exámenes) responde a un clic y
  > no corre aparte: una atención cerrada mientras lee no guarda nada (AS-039).

- **AS-151** — CUANDO el profesional detenga la escucha desde un canal que
  no tiene la captura —otra pestaña, un equipo que perdió la red con el canal
  medio abierto—, el sistema DEBERÁ detenerla igual, avisar al canal que la
  tenía (`taken-over`, como AS-054) e ignorar desde entonces sus tramas.
  > Antes se rechazaba: la firma quedaba bloqueada (AS-140) sin nada que
  > detener a la vista, y la única salida era interrumpir una consulta
  > terminada (revisión clínica del 12-10-2026, M1).

### 39. La revisión de lo propuesto (E1, P1, SigmAI RF-I02)

- **AS-144** — CUANDO se firme la 002 de una atención con borrador, el
  sistema DEBERÁ guardar en `ai_suggestion_review`, por cada sección propuesta
  que el médico tuvo delante —las que decidió y las vigentes sin decidir
  (AS-090); no las que un borrador posterior sustituyó sin que nadie las
  decidiera—, la nota firmada, el estado de la propuesta al firmar y la
  **distancia** (AS-022) entre lo propuesto y lo que la nota firmada dice en
  esa sección (vacía si no dice nada). SI no pudo hacerlo al firmar,
  ENTONCES DEBERÁ hacerlo al arrancar la API y después cada día, para toda
  nota firmada a la que le falte.
  > Contra lo FIRMADO: la primera versión firmada de la 002, aunque el
  > barrido llegue después de una enmienda (EN-025). El barrido aísla cada
  > atención: una que falla no deja sin revisar a las demás.
  > «Para cada nota con borrador»: una sección descartada y escrita igual a
  > mano también se mide —es lo que dice si «Descartar» se usa para copiar a
  > mano—. La de una sección aceptada con «Añadir» cuenta lo que el médico ya
  > tenía, como AS-022 (D-252 §4).
- **AS-145** — La base DEBERÁ rechazar una revisión de una propuesta que no
  sea `note-section`, de una nota que no sea la 002 firmada (o sustituida
  por su enmienda) de su atención, con un estado
  distinto del que la propuesta tiene, o con una distancia fuera de [0, 1]; una
  segunda revisión de la misma propuesta; y cualquier cambio o borrado de una
  revisión.
- **AS-146** — Ninguna revisión, línea de log ni mensaje de error DEBERÁ
  contener el texto de la nota ni el de la propuesta: sólo ids, estados,
  distancias y cuántas.

### 40. Dejar de esperar el borrador (E1)

- **AS-147** — CUANDO el profesional de la atención pida dejar de esperar el
  borrador, el sistema DEBERÁ cancelar el que esté en cola o redactándose como
  AS-143, publicar `assistant-draft` (AS-097) y responder lo que la Nota
  muestra (AS-096); sin ninguno en curso, DEBERÁ responder igual sin cambiar
  nada. Quién, dónde y la atención viva, como AS-039. Un borrador cancelado se
  puede volver a pedir (AS-086): lo que aún termine del intento cancelado NO
  DEBERÁ fallar, empezar ni terminar el intento pedido de nuevo, ni mostrarse
  en la Nota ni leer la historia (AS-090, AS-260); y cancelar NO DEBERÁ cortar
  un intento pedido después.
  _Enmendado por AS-685 (06-12-2026): las secciones y el fin del intento, en una sola transacción; lo cancelado no deja secciones guardadas (`ai_exchange`, AS-014, sigue su propia regla)._

### 41. En la pestaña Nota (solo interfaz)

- **AS-148** — MIENTRAS la escucha esté capturando, o el borrador en cola o
  redactándose, «Firmar…» —y «Terminar y firmar», la salida de la atención—
  DEBERÁ verse deshabilitado y, junto a él, el motivo:
  «Detenga la escucha para firmar.» o «El asistente está redactando el
  borrador.» con «Dejar de esperar» (AS-147); CUANDO la escucha se detenga o
  el borrador termine, DEBERÁ habilitarse sin recargar la página.
- **AS-152** — MIENTRAS la escucha de la atención se capture en otra
  pestaña o equipo, «Firmar…» y «Terminar y firmar» DEBERÁN esperar con «La
  consulta se está escuchando en otra pestaña o equipo: deténgala para
  firmar.», y «Detener» de esta pantalla DEBERÁ detenerla (AS-151).
- **AS-149** — SI el servidor rechaza la firma por AS-140 o AS-141 (la escucha
  o el borrador de otra pestaña), ENTONCES el diálogo de firma DEBERÁ decir el
  motivo con las mismas palabras y la nota DEBERÁ seguir en borrador en
  pantalla.
- **AS-150** — CUANDO la nota quede firmada, la pantalla NO DEBERÁ seguir
  mostrando el control de la escucha ni el bloque «Borrador del asistente».

### 42. El interruptor por sede (A3, P7, D-254)

- **AS-160** — Cada sede DEBERÁ tener el parámetro `assistantEnabled`, que se
  lee y se cambia con los demás parámetros de la sede (`settings:read`,
  `settings:manage`, CF-062 a CF-066) y deja su cambio en la bitácora; una
  sede creada DEBERÁ nacer con él apagado.
  > D-254 §2: las sedes que existían al migrar quedan encendidas, como
  > estaban, para no apagar la presentación; una instalación real migra con
  > ellas apagadas. La respuesta dice además si la instalación tiene el
  > asistente (`assistantAvailable`, `ASSISTANT_ENABLED`): sin él la pantalla
  > no ofrece el interruptor (AS-026).
- **AS-161** — MIENTRAS una sede tenga `assistantEnabled` apagado, toda ruta
  del asistente sobre una atención de esa sede DEBERÁ responder lo mismo que
  a una atención fuera del alcance de quien pide
  (`ASSISTANT_ENCOUNTER_NOT_FOUND`, 404), sin leer la nota, sin llamar al
  seudonimizador ni al proveedor y sin escribir en `ai_run` ni en
  `ai_suggestion`.
  > La sede apagada se resta de las sedes donde se usa el asistente
  > (`withAssistant`, AS-026), como una sede sin `assistant:use`.
  > También el dictado de los signos (AS-180, `withDictation`; D-255 §2),
  > que no pide la autorización de grabar: no guarda ni manda la voz. Se lee en
  > cada petición: encenderla o apagarla no espera a reiniciar la API.
- **AS-162** — CUANDO alguien con `site:read` pida en qué sedes de su alcance
  está encendido el asistente, el sistema DEBERÁ responder sus ids; ninguno
  MIENTRAS `ASSISTANT_ENABLED` no sea `true`.
  > Para que recepción sepa si ofrecer la autorización de grabar (AS-172,
  > AS-173) sin `settings:read` ni `assistant:use`.
- **AS-163** — SI la sede de una atención se apaga con su escucha abierta,
  ENTONCES en la siguiente comprobación (AS-045, cada 5 s como mucho) el
  sistema DEBERÁ detenerla, decírselo al canal (`stopped` con
  `ASSISTANT_ENCOUNTER_NOT_FOUND`) y cerrarlo con **4409**.

### 43. La autorización de grabar (D-221 §3, D-254 §3 a §5)

- **AS-164** — La finalidad `ASSISTANT_RECORDING` —grabar la consulta para el
  asistente— DEBERÁ registrarse, revocarse y listarse como las demás
  autorizaciones opcionales (PD-068 a PD-075), sin canal, una vigente por
  persona; y DEBERÁ valer para todas las atenciones del paciente hasta que se
  revoque.
- **AS-165** — SI la ficha de la atención —o la vigente, si se unificó en
  otra— no tiene una autorización `ASSISTANT_RECORDING` vigente, ENTONCES el
  sistema DEBERÁ rechazar el vale de la escucha (AS-045) con
  `ASSISTANT_RECORDING_NOT_AUTHORIZED` (409) sin darlo, y lo mismo al iniciar
  o reanudar por el canal. Las comprobaciones de AS-045 (atención, sede,
  profesional) DEBERÁN responder antes que ésta.
- **AS-166** — SI la autorización se revoca con la escucha abierta, ENTONCES
  en la siguiente comprobación (AS-045) el sistema DEBERÁ detenerla, decírselo
  al canal (`stopped` con `ASSISTANT_RECORDING_NOT_AUTHORIZED`) y cerrarlo con
  **4409**; lo ya transcrito queda hasta su purga (AS-057), y lo que el
  reconocedor retenía —oído después— DEBERÁ descartarse sin guardarse. Lo
  mismo al apagarse la sede (AS-163).
  > D-254 §4: se grabó con autorización; borrarlo es otra decisión. Lo
  > retenido se descarta (auditoría de seguridad del 12-10-2026, M-2).
- **AS-167** — La lectura de la escucha (AS-056) DEBERÁ decir si la ficha
  tiene la autorización vigente (`recordingAuthorized`).
- **AS-168** — CUANDO el profesional de la atención —con lo que pide AS-045
  salvo la autorización— registre desde la atención la autorización de grabar
  que el paciente le da, el sistema DEBERÁ guardarla como PD-068 con su
  instante y su usuario (PD-069) y una fila `CREATE` en la bitácora (PD-074),
  y responder la lectura de AS-167; SI ya había una vigente, DEBERÁ responder
  igual sin escribir nada.
  > D-254 §3: el paciente la da en el consultorio, delante del médico, que no
  > tiene `patient:write`. Revocarla sigue siendo de la ficha (PD-072).
- **AS-169** — El CIE-10, la receta y los exámenes NO DEBERÁN depender de
  la autorización de grabar: sólo del interruptor de la instalación, el de la
  sede y el permiso. El borrador y las preguntas, que leen la conversación,
  SÍ: sin la autorización vigente, pedirlos DEBERÁ rechazarse con
  `ASSISTANT_RECORDING_NOT_AUTHORIZED` (409) sin llamar a nadie; y SI la
  autorización se revoca o la sede se apaga, ENTONCES ningún borrador
  pedido solo, en cola o pendiente DEBERÁ llegar al proveedor, y el que se
  esté redactando DEBERÁ cancelarse (`ASSISTANT_DRAFT_CANCELLED`).
  _Enmendado por AS-572 (31-10-2026): pedir los exámenes no depende de la
  autorización, pero la transcripción que leen sí._
  _Enmendado por AS-685 (06-12-2026): revocada entre las secciones y el fin del borrador, no queda ninguna sección del intento._
  _Enmendado por AS-573 (31-10-2026): se pregunta otra vez justo antes del
  modelo, no solo al empezar._
  > D-254 §6: el CIE-10, la receta y los exámenes leen lo que el médico
  > escribió, no la voz del paciente (los exámenes, también la conversación
  > con la autorización: AS-572, D-330). Revisión clínica del 12-10-2026 (G1):
  > la transcripción guardada salía al proveedor después de revocar, por el
  > borrador automático y a mano, y por las preguntas.

### 44. En pantalla (solo interfaz)

- **AS-170** — En **Feriados y parámetros → Parámetros por sede**, MIENTRAS la
  instalación tenga el asistente, la pantalla DEBERÁ ofrecer a administración
  el interruptor «Asistente de IA» de la sede, que se guarda con los demás
  parámetros; sin la instalación, NO DEBERÁ mostrarlo.
- **AS-171** _(confirmado por D-323: gana sobre AS-550)_ — MIENTRAS la sede de la atención tenga el asistente apagado, la
  atención NO DEBERÁ mostrar nada del asistente: ni «Escuchar», ni el
  borrador, ni las propuestas de CIE-10, receta o exámenes, ni las preguntas.
- **AS-172** — En la ficha, junto al teléfono, MIENTRAS alguna sede del
  alcance de quien la mira tenga el asistente encendido (AS-162), la pantalla
  DEBERÁ mostrar el interruptor «Grabar la consulta para el asistente»:
  encenderlo la registra; apagarlo la revoca y pregunta antes (PD-072).
- **AS-173** — Al registrar la llegada, MIENTRAS la sede tenga el asistente
  encendido, quien registra con `patient:write` DEBERÁ ver el mismo
  interruptor, con su estado, para preguntárselo al paciente; NO DEBERÁ
  condicionar la llegada.
- **AS-174** — MIENTRAS la ficha no tenga la autorización vigente, la atención
  DEBERÁ mostrar «Escuchar» con «El paciente no ha autorizado grabar la
  consulta.» en su ayuda emergente (AS-373); al tocarlo DEBERÁ pedir confirmar
  que el paciente la dio, avisando de que al confirmar empieza a escuchar, y,
  confirmada, **empezar a escuchar** sin otro toque (autor, 18-10-2026); SI no
  se confirma, nada más; SI la escucha se detiene por
  AS-163 o AS-166, ENTONCES DEBERÁ decir por qué.
- **AS-175** — CUANDO recepción registre o revoque la autorización con la
  atención abierta en otra pantalla, la atención DEBERÁ reflejarlo al volver a
  leer la escucha (al enfocar la ventana o tras detener), sin recargar.

### 42. La historia del paciente, sin modelo (B1, P7)

- **AS-200** — CUANDO alguien con `record:read` pida la historia de una ficha
  (`GET /v1/patients/:patientId/clinical-history`), el sistema DEBERÁ
  responder con sus resultados de laboratorio, sus medicamentos y su línea de
  tiempo leídos de la ficha **y de las que absorbió** (`chartScope`, PA-055),
  sólo de las atenciones de las sedes de su alcance (EN-121) y nunca de una
  atención anulada; SI la ficha no existe o fue absorbida, ENTONCES DEBERÁ
  rechazarlo con `CLINICAL_HISTORY_CHART_NOT_OPEN` (409) sin dejar rastro en
  la bitácora, porque no se reveló nada (PA-024). La ruta NO DEBERÁ depender
  de `ASSISTANT_ENABLED` ni de `assistant:use`: no llama a ningún modelo ni
  saca nada de la base (D-256 §1, como AS-118).
  > La respuesta dice si la ficha tiene atenciones en sedes que quien mira no
  > atiende (`hasEntriesOutsideScope`), sin contarlas (D-214 §5, EN-276): de
  > ellas cuelgan los resultados y las recetas que no ve.
- **AS-201** — Un resultado DEBERÁ venir de una orden de laboratorio emitida
  y de un informe **vigente** —ni sustituido por una corrección ni
  cancelado (ORD-151, ORD-152)— y DEBERÁ llevar su determinación, su valor
  (número, código o texto), su unidad, el rango de referencia y la bandera
  **congelados en el informe** (ORD-037, ORD-122), cuándo se observó, la
  orden y la atención de las que sale, si su informe es una **corrección**
  de otro (ORD-151: la pantalla dice «Corregido») y si viene de una ficha
  absorbida (EN-275); los más recientes primero.
- **AS-202** — La bandera de un resultado DEBERÁ ser la que el informe
  guardó, **nunca recalculada** con la edad, el sexo o los rangos de hoy: un
  informe de hace tres años se lee con los rangos de hace tres años. Un
  resultado sin bandera DEBERÁ decirse «sin rango de referencia» y NO DEBERÁ
  contarse como normal ni como fuera de rango (ORD-038).
- **AS-203** — Cada medicamento recetado en una receta **emitida** —ni
  borrador, ni descartada, ni anulada— DEBERÁ salir una vez **por
  presentación**: su concepto del CNMB (o, sin él, su nombre genérico) con su
  concentración, su forma y su vía —el CNMB tiene un concepto por código ATC,
  y prednisona de 20 mg y de 5 mg, o enalapril oral e intravenoso, NO DEBERÁN
  juntarse—, con cuándo se recetó la primera y la última vez, cuántas veces,
  **todas** las dosis y frecuencias que su última receta escribe para esa
  presentación (una pauta en dos líneas son dos dosis) y, si la última
  receta dice cuántos días, hasta qué
  día del calendario de Guayaquil dura: el más lejano que alcanza alguna de
  sus recetas (el día de la emisión es el primero), para que una de cinco
  días escrita mientras corre una de treinta no la acorte.
- **AS-204** — El estado de un medicamento DEBERÁ ser «activo» MIENTRAS el día
  de hoy —por el reloj de la aplicación, en `America/Guayaquil`— no pase del
  último día de su última receta; «terminado» cuando ya pasó; y «sin duración
  escrita» SI su última receta no dice cuántos días, que NO DEBERÁ leerse ni
  como activo ni como terminado. Una receta que **no** lo incluye NO DEBERÁ
  terminarlo (D-256 §2): la receta de un catarro no suspende el enalapril.
- **AS-205** — La línea de tiempo DEBERÁ agrupar por día del calendario de
  Guayaquil, del más reciente al más antiguo: cada visita (el motivo de
  consulta de su nota 002 —la última versión de su cadena: el borrador
  mientras no se firma, y firmada, la última firmada, porque una enmienda
  se firma al escribirse; SI esa última está anulada (`ENTERED_IN_ERROR`),
  ENTONCES ninguna, tampoco la versión que reemplazó—; para las atenciones anteriores a AS-467 sin ese motivo, el que
  se tomó en la preparación; si no, «Consulta»), con sus diagnósticos vigentes por
  rango, y su sede); cada medicamento el día que empieza —la primera vez, o
  de nuevo tras haber terminado— y el día que termina, si ya pasó y nadie lo
  volvió a recetar antes; y cada resultado **fuera de rango** —bajo, alto o
  crítico— con su valor y su bandera. Lo que se repite NO DEBERÁ escribirse
  otra vez: un medicamento renovado antes de terminar, o hasta **7 días**
  después de su último día, sigue, sin línea nueva (D-256 §2): la receta
  mensual recogida un día tarde no es un tratamiento que se suspende.
  «Termina» DEBERÁ nombrar el curso que terminó, y cada línea de un
  medicamento DEBERÁ decir si su receta es de una ficha absorbida. SI las
  recetas leídas se cortaron por el tope (AS-207), ENTONCES la más antigua
  leída de cada medicamento NO DEBERÁ escribir «Empieza»: pudo empezar
  antes.
  > Enmendado por AS-467 (revisión clínica, 20-10-2026): sin el motivo en
  > Signos, la historia perdía el de las visitas nuevas y decía «Consulta».
- **AS-206** — Las tendencias DEBERÁN poder dibujarse sin juntar lo que no se
  compara: cada resultado numérico DEBERÁ llevar la clave de su serie
  (`seriesKey`: la determinación del catálogo, o su nombre, **con su unidad**),
  de modo que la misma determinación en dos unidades sean dos series.
- **AS-207** — La lectura DEBERÁ dejar **una** entrada en la bitácora de
  accesos, de tipo `patient_clinical_history`, antes de devolver nada, y
  nunca una por resultado (EN-123); y DEBERÁ acotarse sin parámetro de la
  petición: los 300 resultados, las 100 visitas y las 200 recetas más
  recientes; cada lista DEBERÁ llevar su total, su tope y, si se cortó, el
  día del más antiguo leído, para que la pantalla diga «300 de 412, desde el
  …» sin conocer el tope.

### 43. En la pestaña Historia (solo interfaz)

- **AS-210** — La pestaña Historia de la consulta DEBERÁ abrir por «Línea de
  tiempo», que pinta los días de AS-205 con la fecha y, en cada línea, qué es
  (visita, empieza, termina, resultado); un resultado fuera de rango DEBERÁ
  llevar su bandera en palabras («Alto», «Crítico bajo») y su color, nunca el
  color solo.
- **AS-211** — «Laboratorio» DEBERÁ mostrar los resultados **del paciente**
  (AS-201), por día y orden, con su valor, su rango y su bandera en las mismas
  palabras y tonos que el informe de la orden (`flagLabel`, `resultTone`);
  arriba, cuántos fuera de rango tiene el último día con resultados; y NO
  DEBERÁ decir ya «sólo las de esta atención».
- **AS-212** — «Medicamentos» DEBERÁ sustituir a «Recetas»: los medicamentos
  de AS-203 en tres grupos —«Activos» con «hasta el …», «Sin duración
  escrita» y «Terminados» con «terminó el …»—, cada uno con la última dosis y
  frecuencia y «recetado N veces desde …». Las recetas de esta atención
  siguen en la pestaña Receta, y no se repiten aquí.
- **AS-213** — Cada pestaña DEBERÁ decir, cuando aplique, «Hay … en otras
  sedes que usted no atiende» (AS-200), lo que el tope cortó y desde qué día
  (AS-207) —la línea de tiempo, de cada lista que se cortó—, marcar lo que
  viene de una ficha unificada y lo corregido; mientras la historia no ha
  llegado DEBERÁ verse que carga, y NO DEBERÁ decir «no hay» (la regla de
  `PatientRecordTabs`); sin `record:read` DEBERÁ decir que no tiene acceso,
  nunca cargar sin fin.
- **AS-214** — Con más de cuatro pestañas, Historia DEBERÁ usar la pieza de
  pestañas compartida (PA-083, ESTANDAR-UI §12.6 bis), y a 375 px nada DEBERÁ
  desbordar en horizontal.

### 44. En Evolución, las tendencias de los exámenes (solo interfaz)

- **AS-215** — La pestaña Evolución —de la ficha y de la consulta— DEBERÁ
  dibujar, **debajo** de los signos y con la misma gráfica (`VitalsChart`),
  una tendencia por cada serie de AS-206 con **dos o más** valores, en el
  mismo periodo elegido (EN-277); el tooltip de cada punto DEBERÁ decir el
  valor con su unidad, la fecha y la bandera en palabras; y un punto fuera de
  rango DEBERÁ distinguirse sin depender del color; la misma determinación
  en dos unidades DEBERÁ titularse con su unidad; y SI los resultados se
  cortaron, ENTONCES DEBERÁ decir desde qué día se dibujan. NO DEBERÁ repetir una
  cifra que ya es un signo (la hemoglobina tomada en preparación sigue en
  signos; la del laboratorio, aquí).
- **AS-216** — Las tendencias de los exámenes DEBERÁN pedirse sólo al abrir
  Evolución, y sin resultados numéricos repetidos la sección NO DEBERÁ
  mostrarse.

### 48. Dictar los signos (B2)

- **AS-180** — CUANDO alguien con `assistant:dictate-vitals` y `vitals:write`
  en la sede de una atención viva mande la grabación de un dictado a
  `POST /v1/encounters/:id/assistant/vitals-dictation`, el sistema DEBERÁ
  transcribirla con `clinica-ai` en esta máquina y responder lo que se oyó
  (`heard`), los signos leídos como **propuesta** (`signs`, con los nombres de
  la toma: `systolicBp`, `diastolicBp`, `heartRate`, `respiratoryRate`,
  `temperatureC`, `oxygenSaturation`, `weightKg`, `heightCm`) y los que se
  nombraron sin poder leerse (`unclear`); sin llamar a ningún proveedor de
  modelo y sin escribir nada en la atención.
  > Es una propuesta para el formulario, nunca una toma: la toma la escribe
  > «Guardar» por `PUT /v1/encounters/:id/vitals` con su autor (EN-143), como
  > siempre (P1).
- **AS-181** — La lectura DEBERÁ ser la de SigmAI (`dictation.ts`), sin
  modelo: cada signo nombrado se queda con lo dicho hasta que se nombra el
  siguiente; números en cifras o en palabras («ciento cuarenta y cinco»),
  «y medio», «punto» y «coma», la presión «120 con 80», «120 sobre 80»,
  «120/80» y el «110,70» con que whisper escribe «con»; el peso en libras
  pasado a kilos con un decimal; el peso con sus gramos («setenta y dos
  kilos con quinientos» es 72,5); la talla en metros pasada a centímetros;
  y ante «perdón», «no», «digo», «corrijo» o «mejor dicho» seguidos de un
  número, lo que viene después, salvo que antes de la corrección, o entre ella
  y su número, se diga algo ajeno a la lectura: entonces el signo queda para
  escribirlo a mano. Leída con el asistente (AS-457), un signo que sólo leen
  las reglas y que no leen igual en las frases de quien mide —sin las del
  paciente ni las que hablan de la casa, de antes o de otra persona— queda
  para escribirlo a mano; esas frases nunca proponen ni cambian un valor.
  Lo dicho de otro momento o de otro lugar no se lee (AS-514).
- **AS-182** — SI un signo nombrado no se puede leer con certeza —no se dijo
  un número, se dudó («no sé», «espera», «creo», puntos suspensivos), se
  dijeron dos valores distintos para él, está fuera de lo que una persona
  puede medir (`plausibility.ts`) o la diastólica no queda por debajo de la
  sistólica—, ENTONCES el sistema NO DEBERÁ proponer ningún valor para él y
  DEBERÁ nombrarlo en `unclear`. Lo que no se nombró NO DEBERÁ aparecer en
  `signs` ni en `unclear`.
  > Nunca adivina: una casilla vacía la ve quien guarda; un valor mal leído
  > no. Los límites de SigmAI son algo más estrechos que los de la base
  > (EN-062): lo que queda entre los dos se teclea (D-255 §4).
- **AS-183** — La temperatura dicha «axilar» o «bucal» DEBERÁ proponerse en
  `temperatureC`, la única casilla de temperatura de la toma; SI se dicen las
  dos con valores distintos, ENTONCES `temperatureC` DEBERÁ ir en `unclear`.
  > El formulario 020 no distingue el sitio (D-255 §3).
- **AS-184** — Ni la grabación, ni lo que se oyó, ni la propuesta DEBERÁN
  guardarse en la base, en disco del servidor ni en el log; la grabación
  DEBERÁ pasar a `clinica-ai` en memoria y olvidarse al terminar la petición;
  la respuesta DEBERÁ llevar `Cache-Control: no-store`; y un fallo DEBERÁ
  registrarse sólo con su motivo, sus cifras (bytes, segundos) y la atención
  (`encounter_id`), sin texto.
  > SigmAI RF-E09, P3. No se audita como lectura: no lee nada de la historia.
  > En el navegador, los valores propuestos siguen el borrador local de la
  > toma como lo tecleado —con su marca, y se borran al guardar o descartar—;
  > lo oído no se guarda allí (D-255 §8).
- **AS-185** — Quién: sin `assistant:dictate-vitals` en ninguna sede la ruta
  DEBERÁ responder 403; SI la atención no existe o es de una sede donde quien
  pide no tiene a la vez `vitals:write` y `assistant:dictate-vitals`,
  ENTONCES DEBERÁ responder `ASSISTANT_ENCOUNTER_NOT_FOUND` (404); SI la
  atención ya no admite contenido nuevo, ENTONCES
  `ASSISTANT_ENCOUNTER_CLOSED` (409); y con `ASSISTANT_ENABLED` apagado,
  404 antes de todo (AS-026). NO DEBERÁ exigir `assistant:use` ni ser el
  profesional de la atención: la toma la hace enfermería (D-255 §1). Admite
  hasta **30 dictados por minuto** por dirección, como las demás rutas con
  límite (D-251).
- **AS-186** — Fallos, sin llenar nada: una grabación vacía, o que
  `clinica-ai` no pudo leer o en la que no oyó ninguna voz →
  `ASSISTANT_DICTATION_NOT_HEARD` (422), con un título que dice qué hacer y,
  cuando se sabe, cuántos segundos llegaron; más de **8 MB** →
  413 `PAYLOAD_TOO_LARGE` del propio lector del cuerpo, antes de que llegue a
  este módulo ni a `clinica-ai` (como DOC-052); y
  `clinica-ai` sin reconocedor, sin secreto, caído o sin responder en
  **60 s** → `ASSISTANT_DICTATION_UNAVAILABLE` (503), también con más de
  **2 dictados en curso** en la API (el reconocedor es el mismo de la
  escucha). La ruta espera 65 s, no los 15 s de las demás; y SI la pantalla
  abandona la petición, ENTONCES la transcripción DEBERÁ cancelarse.
- **AS-187** — El catálogo DEBERÁ tener el permiso `assistant:dictate-vitals`,
  y los roles de fábrica `ENFERMERIA` y `MEDICO` DEBERÁN traerlo (D-255 §1).
- **AS-196** — CUANDO la pantalla pregunte por el dictado de una atención
  (`GET /v1/encounters/:id/assistant/vitals-dictation`), el sistema DEBERÁ
  responder, con los mismos permisos y rechazos de AS-185, lo que dura como
  mucho un dictado (`maxSeconds`, 120).
  > Es lo que deja a la pantalla ocultar «Dictar» con el 404 del asistente
  > apagado, como las demás funciones (AS-026), sin grabar nada para saberlo.

### 49. Medir el dictado (B2)

- **AS-188** — El arnés de evaluación DEBERÁ medir, con
  `pnpm eval:dictado` y fuera del verify, la lectura del producto —la misma
  función de AS-181 a AS-183— sobre los sets de desarrollo y reservado
  (frases inventadas, `"origin": "invented"`) en dos brazos: el **texto
  escrito** de cada frase y lo que `clinica-ai` **oyó** de ella dicha por
  voces sintéticas del sistema, sin ruido; y DEBERÁ informar, por brazo, por
  voz y por signo, los valores correctos, mal leídos, vacíos e inventados con
  su intervalo de Wilson al 95 %, y cada grave con su texto. No DEBERÁ llamar
  a ningún proveedor de modelo ni leer ninguna base.
  > SigmAI E-055 (`frases.tsv`, `oir.py`, `interpretar.mts`). La voz es la
  > síntesis de macOS, no la de ninguna persona; lo oído se guarda como caso
  > inventado y el audio se borra. Se probó además no leer los números a los
  > que whisper dio poca confianza (CAI-016): ningún umbral dejó a la vez
  > ≥ 93 % y 0 graves en los dos sets —whisper duda también de muchos números
  > correctos y escribió uno mal con seguridad—, así que no entró y su
  > requisito, AS-197, queda muerto (D-255 §7).

### 50. En la pestaña Signos (solo interfaz)

- **AS-189** _(enmendado por AS-553: la entrada se llama «Escuchar signos»; D-320 §4)_ — MIENTRAS la toma de la atención se pueda escribir y la cuenta
  tenga `assistant:dictate-vitals`, el formulario de la pestaña Signos DEBERÁ
  ofrecer **«Dictar»**; con el asistente apagado o la atención fuera del
  alcance (AS-196 responde 404) NO DEBERÁ mostrarlo.
- **AS-190** — CUANDO se pulse «Dictar», la pantalla DEBERÁ abrir el
  micrófono —o, en desarrollo, el audio de prueba, y decirlo—, con sólo
  «Cancelar» mientras se abre, y mostrar «Dictando…» con el tiempo,
  «Terminar» y «Cancelar»; al llegar a `maxSeconds` DEBERÁ terminar sola, sin
  mandar más de `maxSeconds` de audio. «Cancelar» —también mientras el
  navegador abre el micrófono—, cerrar la tarjeta o que el formulario deje de
  poder escribirse DEBERÁN soltar el micrófono sin mandar nada, y una
  respuesta que llegue después NO DEBERÁ llenar nada. El audio vive sólo en
  la memoria de la pestaña hasta mandarlo.
- **AS-191** — CUANDO llegue la propuesta, cada signo leído DEBERÁ escribirse
  en su casilla con el borde punteado y «Propuesta» (ESTANDAR-UI §6 bis);
  cada signo de `unclear` DEBERÁ vaciar su casilla y marcarla en ámbar con
  «No se entendió: escríbalo»; las casillas no dichas DEBERÁN quedar como
  estaban, con sus marcas de un dictado anterior; y DEBERÁ verse «Se oyó:
  «…»» con todo lo oído en esa toma. Nada DEBERÁ enviarse a la toma hasta
  «Guardar», ni abrir la preparación (AG-122) lo que sólo propuso el
  dictado. La marca de una casilla DEBERÁ irse al cambiarla o al confirmar
  (AS-198), y todas al guardar o al cancelar la corrección; y DEBERÁ
  conservarse con el borrador del navegador, de modo que cambiar de pestaña
  o recargar no convierta un valor dictado en uno tecleado.
- **AS-192** — SI el dictado cambia una casilla que ya tenía un valor
  tecleado, ENTONCES la marca DEBERÁ decir ese valor («Propuesta · antes
  118», «No se entendió: escríbalo · antes 18»), también tras varios
  dictados.
- **AS-193** — SI el dictado falla —micrófono denegado, ausente o perdido a
  mitad, sin voz, demasiado largo, reconocedor no disponible u ocupado—, ENTONCES la pestaña DEBERÁ
  decir en el formulario qué pasó y qué hacer, sin llenar nada ni perder lo
  tecleado.
- **AS-194** — SI la propuesta no trae ningún signo ni ninguno sin entender,
  ENTONCES DEBERÁ decir «No se reconoció ningún signo» con lo que se oyó.
- **AS-198** _(enmendado por AS-553: «Guardar signos» acepta lo propuesto y espera solo por lo ámbar, sin «Confirmar lo dictado»; sigue sin poder pulsarse mientras se lee; D-320 §4)_ — MIENTRAS quede alguna casilla con «Propuesta», «Guardar
  signos» NO DEBERÁ poder pulsarse, y junto a él DEBERÁ decirse «Compare lo
  dictado con lo que midió antes de guardar.» con **«Confirmar lo
  dictado»**, que quita las marcas de propuesta (no las de duda); cambiar una
  casilla a mano también la confirma. Tampoco mientras se lee un dictado.
  > Un número mal oído es plausible (SC-096 en rojo, D-255 §7): sólo quien
  > lo compara con lo que midió lo ve. Es la opción (b) de §7, con un solo
  > clic para todas; el autor decide si queda así.
- **AS-195** — A 375 px de ancho, «Dictar», «Terminar» y «Cancelar» DEBERÁN
  medir al menos 44 px de alto y la pestaña no DEBERÁ desbordar.

### 51. Escuchar la preparación (B3)

- **AS-240** — CUANDO alguien con `assistant:dictate-vitals` y `vitals:write`
  en la sede de una atención viva, con el asistente encendido en esa sede,
  pida escuchar la preparación
  (`POST /v1/encounters/:id/assistant/preparation-listening/ticket`), el
  sistema DEBERÁ darle un vale de la escucha **de la preparación** con las
  reglas de AS-045 (un uso, 30 s, en memoria) sin exigir que sea el
  profesional de la atención ni `assistant:use`; SI el paciente no tiene
  vigente la autorización de grabar (AS-164), ENTONCES DEBERÁ responder
  `ASSISTANT_RECORDING_NOT_AUTHORIZED` (409); SI la atención ya tiene escucha
  de la consulta, ENTONCES `ASSISTANT_PREPARATION_OVER` (409): la preparación
  termina donde empieza la consulta; y como AS-185: sin el permiso en
  ninguna sede 403, fuera del alcance 404, atención cerrada 409, asistente
  apagado 404 antes de todo. Cada vale deja su `CREATE` en la bitácora
  (`assistant_preparation_listening`).
  > Se graba la conversación con el paciente, no sólo la voz de quien dicta:
  > por eso pide la autorización que «Dictar» no pide (D-255 §2, D-260).
- **AS-241** — Con el vale de la preparación, el canal de la escucha
  (`/api/v1/assistant/listening`) DEBERÁ comportarse como en AS-046 a AS-055
  —reloj, pausa, reconexión sin pérdida ni duplicados, el audio fuera del
  disco— con **su propio estado y sus propias líneas**, aparte de los de la
  consulta de la misma atención. La base DEBERÁ admitir una escucha por
  atención y ámbito (`CONSULTATION`, `PREPARATION`) y un segmento por
  atención, ámbito e inicio, y rechazar cualquier otro ámbito.
- **AS-242** — Lo transcrito en la preparación NO DEBERÁ leerlo el borrador
  (AS-086), las preguntas (AS-119) ni la revisión al firmar (AS-140), ni
  pedir el borrador por su cuenta (AS-087), ni continuarlo la escucha de la
  consulta; y DEBERÁ purgarse con las reglas de AS-057.
  > La consulta se midió con su propia conversación (SC-091 a SC-094); juntar
  > la de la sala es decisión del autor (D-260 §1).
  >
  > **Enmendado por AS-623 (D-388 C, 03-12-2026):** la lectura de la ficha sí
  > lee la preparación, aparte de la de la consulta.
- **AS-243** — CUANDO la pantalla lea la escucha de la preparación
  (`GET /v1/encounters/:id/assistant/preparation-listening`), el sistema
  DEBERÁ responder su estado, sus líneas en orden y si el paciente tiene la
  autorización de grabar (`recordingAuthorized`), con los permisos y rechazos
  de AS-240 salvo la autorización y la consulta empezada, y dejar su `READ`
  en la bitácora; con la atención ya cerrada, sólo a su profesional
  (`ASSISTANT_ENCOUNTER_CLOSED` a los demás).
  > La leen quienes pueden tomar los signos en la sede, no sólo el
  > profesional (D-260 §2; contrasta con D-247 §3).
- **AS-244** — MIENTRAS la escucha de la preparación esté abierta, al iniciar
  o reanudar y cada ≤ 5 s, el sistema DEBERÁ volver a comprobar la sede
  encendida, la autorización de grabar, que la consulta no haya empezado a
  escucharse y que la atención admita contenido; SI algo falta, ENTONCES
  DEBERÁ detenerla, sin guardar lo que el reconocedor retenía cuando la
  causa es la autorización, la sede o la consulta, y decir por qué, como
  AS-045, AS-163 y AS-166. Firmar la nota también la detiene (AS-143).
  > Los permisos de quien escucha se leen al dar el vale y el canal vive como
  > mucho lo que su sesión (15 min); no se releen cada 5 s, como en la
  > escucha de la consulta (D-260 §12).

### 52. Leer la preparación (B3, P2, P5)

- **AS-245** — CUANDO quien puede escuchar la preparación (AS-240, también
  con la autorización) pida leerla
  (`POST /v1/encounters/:id/assistant/preparation-reading`), el sistema
  DEBERÁ leer la transcripción **guardada** de la preparación, seudonimizarla
  (AS-025), mandarla al nivel `fast` con cada línea marcada (`[L1]`…) y
  delimitada como dato, y responder la propuesta, sus líneas y hasta qué
  minuto cubre (`upToMs`); NO DEBERÁ escribir nada en la toma. SI la
  transcripción no tiene ninguna línea con texto, ENTONCES
  `ASSISTANT_TRANSCRIPT_EMPTY` (422). Mandarla deja su `EXPORT` en la
  bitácora (`assistant_preparation_reading`, EN-122). Admite 30 lecturas por
  minuto por dirección.
- **AS-246** — La propuesta DEBERÁ poder traer cada medida de la toma
  —`weightKg`, `heightCm` y su posición (`heightPosition`: de pie o
  acostado), `headCircumferenceCm`, `abdominalCircumferenceCm`,
  `systolicBp` y `diastolicBp` (dichas juntas o por separado), `heartRate`,
  `respiratoryRate`, `temperatureC`, `oxygenSaturation`, `hemoglobinGDl` y
  `hemoglobinCorrectedGDl`— y el motivo (`presentingComplaint`), **cada uno
  con el inicio de su línea y la frase exacta** de donde sale; lo que no se
  habló NO DEBERÁ aparecer.
  > Sin el motivo de consulta desde AS-467 (D-292 §1, 20-10-2026): se escribe una sola vez, en la Nota.
- **AS-247** — El sistema DEBERÁ proponer un valor sólo si su frase está en
  su línea de la transcripción guardada —comparadas sin mayúsculas, tildes ni
  signos, tras devolver los nombres que quitó el seudonimizador— y el número
  **dicho** está en la frase, escrito en cifras o en palabras («ciento
  veinte», «treinta y seis y medio», «uno sesenta», «22.5»); el modelo DEBERÁ
  dar el número tal como se dijo y su unidad, y el paso de libras a
  kilogramos y de metros a centímetros DEBERÁ hacerlo el código. Además: dos
  números sólo se leen como uno («uno sesenta», «treinta y seis ocho») si se
  dijeron seguidos y para el campo que les corresponde (metros para la
  talla, décimas para temperatura y hemoglobina); el número DEBERÁ ser del
  campo que lo nombra —el último nombrado antes de él en su frase, o en la
  frase anterior si es la respuesta a una pregunta («¿Cuánto pesa?»
  «Setenta kilos»), o el que le sigue con «de» («treinta y seis y medio de
  temperatura»)— y no estar retirado por una corrección posterior
  («perdón», «mejor dicho»); y la unidad DEBERÁ ser la dicha (libras sólo
  donde se dijo libras, nunca kilos donde se dijo libras; metros sólo bajo
  tres; ninguna para lo que no la lleva). SI no se cumple, ENTONCES el campo
  NO DEBERÁ proponerse y DEBERÁ nombrarse en `unclear`. **Ningún número de
  la propuesta sale del modelo.** Lo que dice el **paciente** (lo que se
  midió en casa, lo que cree que pesa) NO DEBERÁ proponerse: no es la toma.
  > Es lo que hacía preferir las reglas: el modelo puede elegir de qué frase
  > sale un número y a qué casilla va, nunca escribirlo.
  > Con `ASSISTANT_FINAL_TURNS_READING` (AS-596), la frase anterior sólo se
  > mira entre dos líneas en vivo, o de una en vivo del profesional a la
  > confirmada del profesional justo antes y a menos de 30 s (D-343 §1): un
  > turno definitivo, como lo leen los lectores, trae su frase entera.
- **AS-248** — SI un valor que pasa AS-247 está fuera de lo que una persona
  puede medir —los límites de B2 (`vitals-plausibility.ts`) y, para los
  campos que B2 no tenía, los de la base: perímetro cefálico 20–80 cm,
  abdominal 20–250 cm, hemoglobina 1–25 g/dl—, la diastólica no queda bajo
  la sistólica, la corregida supera a la medida, o se proponen dos valores
  distintos para el mismo campo, ENTONCES NO DEBERÁ proponerse y DEBERÁ ir
  en `unclear`. La posición de la talla DEBERÁ proponerse sólo si su frase
  dice «de pie», «parado», «acostado», «echado» o «decúbito», y nunca sin la
  talla en la misma lectura.
- **AS-249** _(retirado por D-292 §1 y AS-467, 20-10-2026)_ — El motivo DEBERÁ ser la **frase entera** (≤ 500 caracteres)
  de la transcripción que la lectura atribuye al **paciente** y que contiene
  lo que el lector señaló, así una negación («no me duele el pecho») nunca
  queda fuera; SI no la hay, ENTONCES NO DEBERÁ proponerse ningún motivo.
  > En palabras del paciente, como pide el formulario 020: no se resume ni se
  > reescribe, así no puede inventarse (D-260 §5).
  > Desde AS-282 (D-263), esta frase es la **fuente** del motivo, y lo que
  > se propone en la casilla es su redacción, si pasa sus barreras.
  > Desde AS-460 (19-10-2026), también la que afirma quien prepara.
- **AS-250** — La lectura DEBERÁ hacerse **por frase**: cada línea de la
  transcripción partida tras un punto, una interrogación o una exclamación
  (no el punto entre cifras), cada frase con un inicio estimado dentro de su
  línea; y cada frase de la respuesta DEBERÁ llevar quién la dijo
  —`nursing`, `patient` u `other`— deducido por el lector **por lo que
  dice** (quién pregunta, quién responde, quién cuenta su molestia); una
  frase sin etiqueta del modelo DEBERÁ ir como `other`. Ningún vector de
  voz DEBERÁ llegar al lector; la etiqueta de la huella (AS-315), cuando la
  línea la tenga, la usará el lector por AS-322.
  > El reconocedor corta por silencios, no por turnos: una línea de la
  > escucha junta la pregunta de enfermería y la respuesta del paciente
  > (visto en el recorrido de F-03, 13-10-2026).
  > La huella de voz es un dato biométrico (LOPDP art. 26). El 85,8 % con
  > que se descartó era la cifra secundaria (umbral absoluto); el método de
  > dos grupos dio 219/219 líneas en SigmAI, exploratorio. D-265 §1 la
  > admite opcional por persona (AS-310 a AS-322).
- **AS-251** — La lectura con proveedor DEBERÁ pedir, además de
  `ASSISTANT_ALLOW_REMOTE`, su propio interruptor
  `ASSISTANT_PREPARATION_REMOTE`, apagado de fábrica hasta medirla (P7).
  SI el asistente no puede leer —cualquiera de los dos apagado, el techo no
  admite el intento, el seudonimizador o el proveedor fallan, o pasan
  **20 s**—, ENTONCES el sistema DEBERÁ leer la transcripción con las
  reglas (AS-253) y responder `reader: rules`, sin hablantes ni motivo, cada
  valor con la única frase que lo dice y, si no hay una sola, en `unclear`;
  sin mandar nada al proveedor si está apagado. La misma preparación leída
  otra vez sin nada nuevo dicho DEBERÁ responderse de memoria (10 min), sin
  volver a pagarla.
- **AS-252** — Ni la propuesta, ni la transcripción, ni las frases DEBERÁN
  guardarse fuera de `transcript_segment` ni llegar al log, a `ai_run` o a un
  mensaje de error; la respuesta DEBERÁ llevar `Cache-Control: no-store`; un
  fallo se registra con su código, la atención y cifras.
  > Con `ASSISTANT_EXCHANGE_LOG` encendido, el texto seudonimizado queda en
  > `ai_exchange` con su purga (AS-014), como el de las demás funciones.
- **AS-253** — La lectura con reglas (AS-181), la misma de «Dictar», DEBERÁ
  además entender la sistólica y la diastólica dichas por separado
  («presión sistólica 120», «diastólica 80»), los perímetros cefálico y
  abdominal, la hemoglobina y la corregida, la posición de la talla («de
  pie», «parado», «acostado»), y responderlos en `signs`, `unclear` y
  `heightPosition`. Al leer una **conversación** (AS-251, AS-254), además,
  una palabra que no es de un signo, un número, una unidad, un enlace ni una
  corrección, dicha **después** del número, DEBERÁ cerrar ese signo; y SI a
  tres palabras o menos de ese cierre se dice otro número, ENTONCES el signo
  DEBERÁ quedar en `unclear`.
  > Lo que falló cuando el autor dictó a su manera (13-10-2026): las reglas
  > no conocían esas palabras y pegaban el número al signo anterior. El
  > cierre no se aplica a «Dictar»: medido con el arnés de B2, convertía un
  > nombre mal oído («hueso» por «peso») en un valor equivocado; sin él,
  > «Dictar» da lo mismo que antes (D-260 §8).
- **AS-254** — DONDE `ASSISTANT_FAKE_PROVIDER` sea `true`, el proveedor de
  demostración DEBERÁ leer la preparación sin red: cada línea con las reglas,
  el hablante por su contenido (la pregunta, enfermería; «me duele»,
  «tengo», el paciente) y el motivo de la primera línea del paciente que lo
  cuenta; y la respuesta DEBERÁ decir que es de demostración (AS-029).
  > Sin el motivo de consulta desde AS-467 (D-292 §1, 20-10-2026): se escribe una sola vez, en la Nota.

### 53. Medir la preparación (B3, P7)

- **AS-255** — El arnés DEBERÁ medir con `pnpm eval:preparacion`, fuera del
  verify, la lectura del producto —la misma función que usa la ruta— sobre
  el set inventado de preparaciones (≥ 40, de estilos distintos, escrito
  antes de medir, `"origin": "invented"`) y el reservado de B2, en dos
  brazos: el texto escrito por líneas y lo que `clinica-ai` **oyó** de cada
  línea dicha por una voz sintética distinta por persona, sin ruido; y DEBERÁ
  informar SC-099, SC-100 y SC-101 con su intervalo de Wilson, cada grave
  con su texto y la latencia p50/p90, mirando antes de cada intento el tope
  por proveedor del registro compartido (D-241).

### 54. En la pestaña Signos, la escucha (solo interfaz)

- **AS-256** _(enmendado por AS-553: sin autorización de grabar, la única entrada es «Escuchar signos», que dicta; D-320 §4)_ — MIENTRAS la toma se pueda escribir y la lectura de la escucha
  de la preparación responda (AS-243), la pestaña Signos DEBERÁ ofrecer
  **«Escuchar»**; SI el paciente no autorizó grabar, ENTONCES en su lugar
  DEBERÁ ofrecer **«Dictar signos»**, y nada más; SI la atención ofrece la
  escucha de la consulta (AS-059), ENTONCES Signos NO DEBERÁ ofrecer control
  de voz propio, y uno abierto se cierra (AS-373). Escuchando,
  DEBERÁ mostrar el estado con el tiempo, las líneas con su minuto a medida
  que llegan y **«Detener»**; con el asistente apagado (404), nada.
- **AS-257** _(enmendado por AS-654: al quedar terminada)_ — CUANDO se detenga la escucha (o se pulse **«Leer de
  nuevo»**), la pantalla DEBERÁ decir «Leyendo…» y llenar cada valor propuesto
  como el dictado de B2 —borde punteado y «Propuesta», «No se entendió:
  escríbalo», «antes …», nada guardado sin «Confirmar lo dictado» y
  «Guardar» (AS-191, AS-192, AS-198)—, con debajo de cada casilla su
  procedencia («Paciente · 00:12 «…»»); el motivo propuesto, igual, en su
  casilla; y con `reader: rules`, **«Leído sin asistente»**.
- **AS-258** — Cada línea DEBERÁ mostrar quién la dijo (Enfermería, Paciente u
  Otro); un toque la cambia **sólo en la pantalla** («Pulse si esto lo dijo
  …»), y la procedencia de las casillas DEBERÁ seguir la etiqueta corregida.
- **AS-259** — SI la escucha o la lectura fallan, ENTONCES la pestaña DEBERÁ
  decir qué pasó sin llenar nada ni perder lo tecleado, y «Dictar» DEBERÁ
  seguir disponible; a 375 px «Escuchar» y «Detener» DEBERÁN medir al menos
  44 px y la pestaña no DEBERÁ desbordar; y el médico DEBERÁ verlo igual en
  la pestaña Signos de la consulta.

### 55. Las alergias y los antecedentes dichos, como registros (D-261, P1, P2)

- **AS-260** — CUANDO se escriba el borrador de la nota de una atención
  (AS-086), el sistema DEBERÁ leer además, de la misma conversación
  seudonimizada y en una llamada aparte (`chart-background`, nivel
  `quality`), lo que se dijo de la ficha del paciente: **«sin alergias
  conocidas»**, cada **alergia** con su sustancia y su reacción si se dijo, y
  cada **antecedente** personal o familiar con su descripción y, si es
  familiar, el parentesco; y DEBERÁ guardarlo como propuestas de la clase
  `chart-allergy`, `chart-no-allergy` y `chart-history`, cada una con el minuto
  de su línea (P2). Lo que esa llamada no pueda leer no DEBERÁ hacer fallar el
  borrador: el borrador se guarda y la lectura de la ficha queda en el log con
  su código.
  > Cambia D-249 §1 (D-261): lo que la conversación dice de la ficha va a la
  > ficha y no a la prosa. La ficha registrada no iba al modelo; desde AS-470
  > (D-292 §4) va al borrador, aparte y marcada, pero no a esta lectura.
- **AS-261** _(solo interfaz)_ — En la sección de antecedentes de la nota,
  bajo **Alergias** y bajo **Antecedentes**, cada propuesta de la ficha DEBERÁ
  verse en su fila con «Propuesta», lo que se registraría («Sin alergias
  conocidas», «Amoxicilina · ronchas», «Hipertensión arterial · Madre») y su
  frase subrayada con su minuto, un ✓ y un ✕. El ✓ DEBERÁ registrarla por la
  ruta de siempre, con el médico como autor, y enlazarla (AS-265); la fila
  desaparece y el registro aparece en su tabla. El «sin alergias» en conflicto
  (AS-264) DEBERÁ decir «La ficha tiene alergias registradas» y no tener ✓.
- **AS-262** — El sistema DEBERÁ descartar, sin mostrarlas y contándolas, las
  propuestas de la ficha cuya línea no existe; la alergia cuya sustancia no se
  dice en su línea; el antecedente familiar sin parentesco de la lista cerrada
  (`Madre`, `Padre`, `Hermano`, `Hermana`, `Hijo`, `Hija`, `Abuelo`, `Abuela`,
  `Tío`, `Tía`) o cuyo parentesco no se dice en su línea («mamá» dice
  `Madre`); y el «sin alergias» de una lectura que también propone una
  alergia. La descripción va en el español de la clínica («Hipertensión
  arterial»), no como la dijo el paciente («es hipertensa»).
- **AS-263** — `GET /v1/encounters/:id/assistant/chart` DEBERÁ responder, al
  profesional de la atención con `assistant:use`, las propuestas de la ficha
  de la última lectura, sin las descartadas ni las que la ficha ya tiene: una
  alergia activa de la misma sustancia, un antecedente vigente con la misma
  clase, descripción y parentesco, o un «sin alergias» vigente. Cada una con su
  frase, su minuto y su estado.
  > **Enmendado por AS-626 (D-388 C):** también las de la preparación sin
  > decidir, marcadas, y lo repetido una sola vez.
- **AS-264** — SI la ficha tiene una alergia activa, el sistema DEBERÁ mostrar
  el «sin alergias» propuesto con `conflict: 'active-allergy'` y nunca
  aceptarlo: lo dicho hoy contradice lo registrado, y lo decide el médico en la
  ficha.
- **AS-265** — CUANDO el médico registre una propuesta por la ruta de siempre
  (`POST /v1/patients/:id/allergies`, `…/allergies/none-known` o `…/history`,
  con sus validaciones y él como autor) y pida
  `POST /v1/encounters/:id/assistant/chart/:suggestionId/accept` con el id de
  lo registrado, el sistema DEBERÁ enlazar la propuesta a ese registro si es
  de la ficha del paciente de la atención, de la clase de la propuesta, lo
  registró quien acepta y después de proponerse; si no, `SUGGESTION_CHART_MISMATCH`
  (422) y nada cambia. `…/discard` la descarta (AS-038).
- **AS-266** — La base DEBERÁ garantizar que una propuesta de la ficha
  aceptada enlaza exactamente un registro de su clase (`patient_allergy`,
  `patient_allergy_absence` o `patient_history`) y que ese registro es del
  paciente de su atención.

### 56. Diagnósticos de un toque y sin síntomas sueltos (D1, P5)

- **AS-267** — SI entre los problemas leídos de la nota hay uno cuyo código
  propuesto no es del capítulo XVIII de la CIE-10 (R00–R99), el sistema NO
  DEBERÁ proponer ningún código de ese capítulo: el problema que sólo tiene
  códigos R se muestra como frase del primer problema con diagnóstico
  (`symptoms`) y no como problema aparte, y los códigos R de las alternativas
  se quitan. Sin diagnóstico definido, los síntomas se proponen como hoy.
  > La convención de la CIE-10 (cap. XVIII): un síntoma que explica un
  > diagnóstico definido no se codifica aparte.
- **AS-268** _(solo interfaz)_ — Cada código ofrecido de un problema, el
  propuesto y la alternativa, DEBERÁ ser su propio botón ✓ «J03.9 Amigdalitis
  aguda, no especificada»; un toque DEBERÁ registrar el diagnóstico por la ruta
  de siempre con **Presuntivo**, la ocurrencia que propone el sistema (EN-184)
  y **principal** si la atención no tiene uno, y enlazar la propuesta
  (AS-037). La fila DEBERÁ decir entonces «Registrado · <código>» con
  **Editar**, que abre el diálogo de hoy; ✕ descarta. SI la propuesta de la
  ocurrencia no llega, el toque DEBERÁ abrir «Registrar diagnóstico» con el
  código puesto, como hoy.

### 57. La receta completa (D2, P5)

- **AS-269** — La concentración escrita DEBERÁ leerse en la forma del cuadro:
  «500 miligramos», «500mg» y «500 mg» son `500 mg`; y una cifra sola («de
  500») DEBERÁ tomarse como la concentración de la única presentación del
  medicamento que la tiene en su unidad, marcada «Nadie lo dijo»
  (`unsaid: 'presentation'`). Con más de una, la concentración queda vacía.
- **AS-270** — SI el modelo no elige presentación, o elige una que contradice
  lo escrito, el sistema DEBERÁ elegir la **única** presentación del
  medicamento compatible con la forma y la concentración escritas; con
  ninguna o más de una, la deja vacía y dice por qué (`presentationGap:
'none' | 'several'`).
- **AS-271** _(solo interfaz)_ — Lo que el sistema dedujo y nadie dijo —la
  presentación o su forma, la vía, la dosis de una unidad, la cantidad total—
  DEBERÁ verse llenado y marcado «Nadie lo dijo» campo por campo, en la fila y
  en la línea del borrador; y SI quedó una presentación vacía, su porqué en una
  línea («Hay varias presentaciones: elíjala»).
- **AS-272** — La forma dicha («cápsula», «tableta») DEBERÁ ser la forma de
  la línea cuando la presentación la admite, y la vía oral del cuadro DEBERÁ
  llenarse marcada «Nadie lo dijo»; una dosis dicha en unidades («una
  cápsula») sin su unidad escrita DEBERÁ tomar la unidad de la forma. Las
  barreras de D2 siguen: la alergia falla cerrada (AS-070) y no se calcula
  ninguna dosis por peso (AS-068, D-084 §5).
- **AS-273** — El borrador de la nota DEBERÁ escribir cada medicamento del
  plan con todo lo que se dijo de él: concentración, forma, dosis, vía,
  frecuencia, duración y la condición («si tiene fiebre o dolor»), para que la
  receta lo lea; y NO DEBERÁ escribir en prosa las alergias, «sin alergias» ni
  las enfermedades del paciente o de su familia, que van a la ficha (AS-260):
  en antecedentes, sólo lo demás que se dijo (`c2-draft-4`).

### 58. Un ✓ por medicamento (D2, P1)

- **AS-274** _(solo interfaz)_ — Cada línea de la receta propuesta que se
  puede añadir DEBERÁ tener un ✓ «Añadir a la receta»; un toque DEBERÁ pasarla
  al borrador de la receta (AS-073), guardarlo sin emitir y enlazar la
  propuesta (AS-074), y la fila DEBERÁ decir «En la receta» con **Quitar**,
  que la saca del borrador y lo guarda. Desaparecen «Aceptada» y «Confirmar la
  receta». Una línea bloqueada por alergia, fuera del CNMB o ya recetada no
  tiene ✓ (AS-071).
- **AS-275** — `GET …/assistant/prescription` DEBERÁ decir de cada línea
  enlazada si su medicamento sigue en el borrador o la receta enlazada
  (`inPrescription`), para que la fila diga «En la receta» o «Se quitó de la
  receta» también tras recargar.

### 59. Las preguntas sin repetir (C3)

- **AS-276** — Dos preguntas DEBERÁN considerarse la misma cuando dicen lo
  mismo con otras palabras: las mismas palabras de contenido en cualquier
  orden, sin tildes ni mayúsculas, sin las palabras vacías ni los verbos de
  pregunta («presenta», «tiene», «ha tenido»), o casi todas (≥ 0,75 de
  coincidencia). Una pregunta igual a una ya propuesta en la atención DEBERÁ
  mostrarse con la redacción de la primera; una revisión no DEBERÁ mostrar dos
  iguales; y una descartada no DEBERÁ volver con ninguna redacción.

### 60. Medir y demostrar (P7)

- **AS-277** — El arnés DEBERÁ medir, fuera del verify, SC-102 a SC-104 con
  el camino del producto: la receta (`prescription-from-note`) y los problemas
  (`cie10-by-problem`) sobre sus sets con el libreto y tres variantes, y una
  tarea nueva `chart-background` sobre conversaciones inventadas con sus
  alergias y antecedentes esperados; sin ningún dato real.
- **AS-278** — El guion del modo de demostración DEBERÁ responder a la
  conversación del libreto: «sin alergias conocidas» e «Hipertensión
  arterial · Madre»; el problema «Amigdalitis aguda» con J03.9 y J02.9 y los
  síntomas «Dolor de garganta» (R07.0) y «Fiebre» (R50.9), que la barrera de
  AS-267 vuelve frases; y la amoxicilina y el paracetamol con lo que el
  libreto dice de ellos.
- **AS-279** _(solo interfaz)_ — A 375 px de ancho, cada ✓ y cada ✕ de las
  propuestas de Antecedentes, Diagnósticos y Receta DEBERÁN medir al menos
  44 px de alto y la página no DEBERÁ desbordar a lo ancho.

### 61. La talla dicha con «y» y el motivo redactado (B3, D-263, P2, P5)

- **AS-280** — El lector de números (el de «Dictar», las reglas y la
  barrera de AS-247) DEBERÁ leer como **un solo número**, en la talla y en
  las medidas que se dicen enteras (presión, pulso, frecuencia
  respiratoria, saturación), una decena o una centena escrita en cifras
  (20, 30… 90, 110… 190, 210…; en la talla, sólo desde 110; nunca 100, 200
  ni un número que no termine en cero) seguida de «y» y de una sola unidad
  del 1 al 9, en cifras o en palabras, que no cuente otra cosa («litros»,
  «l», «lpm», «veces», «días»…): «talla
  150 y 8» es 158, «saturación 90 y 4» es 94, «talla 150 y ocho» es 158; y
  «ciento cincuenta y ocho», como hasta hoy, 158. La frase citada DEBERÁ
  seguir siendo la dicha. NO DEBERÁ unir lo que no es esa forma —«presión
  120 y 80», «36 y medio», «18 y 97», «70 y 2.5», «saturación 90 y 3
  litros»— ni nada en la temperatura, los perímetros, la hemoglobina y el
  peso, ni en una talla bajo 110, que siguen como antes («temperatura 40 y
  2» es 40,2; «peso 70 y 5» y «talla 50 y 5» no se proponen; D-263 §3). En esos campos, la barrera de AS-247 NO DEBERÁ
  proponer ninguno de los dos números de un «X y U»: «peso 80 y 3» no es
  un peso de 3.
  > Whisper escribe así lo que se dice «ciento cincuenta y ocho»; es la
  > forma que el reconocedor deja, no la que alguien dicta. En los campos
  > con décimas «40 y 2» ya era 40,2 (revisión clínica G1).
- **AS-281** _(retirado por D-292 §1 y AS-467, 20-10-2026)_ — La lectura del asistente DEBERÁ pedir al modelo, para el
  motivo, además de la línea y la frase copiada del paciente, su
  **redacción** (`written`): como la escribe la enfermera, en tercera
  persona o sin persona, sin muletillas ni vocativos («ay», «señorita»,
  «doctora», «mire») y concisa; y el modelo DEBERÁ dar el número de «150 y
  8» como 158.
- **AS-282** _(retirado por D-292 §1 y AS-467, 20-10-2026)_ — El motivo propuesto DEBERÁ ser la redacción SÓLO SI, frente
  a la frase entera de AS-249 (su **fuente**): (a) no es más larga que
  ella ni que 500 caracteres; (b) cada palabra suya la dijo el paciente
  **en el mismo orden** —comparadas sin mayúsculas, tildes ni signos: la
  misma palabra o con otro género o número, nunca por una raíz común, y
  «dolor» por «duele» (nunca por «dolió» ni «dolía»), «mareo» por
  «mareada», «siente» por «siento»—, salvo
  las de enlace y de redacción («de», «con», «desde», «hace», «sensación»,
  «refiere»…; nunca «al», «por» ni «para», que añaden una causa, ni
  «unos», «varios», que cambian una cantidad); (c) cada palabra con
  contenido que dijo el paciente está en ella, salvo muletillas,
  vocativos, la primera persona y verbos de apoyo en presente («tengo»,
  «me siento», «vengo»); (d) dice los mismos números que la fuente, «un
  día» como 1; y (e) no niega nada. Y NO DEBERÁ creerse ninguna redacción si la fuente niega
  algo (sin contar el «no sé» que duda ni el «¿no?» final), nombra a otra
  persona («mi mamá», «mi hijito», «mi señora», «la guagua», «le duele»,
  «a ella»…), lleva un posesivo («mi», «su»…), se aparta de otro con «yo»
  o «a mí», o usa un verbo de otra
  persona («tiene», «está», «siente»: «el niño tiene fiebre y yo tengo
  tos»), dice derecha e izquierda, o trae más de
  una duración o más de un número: lo que una comparación palabra por
  palabra no distingue; ni una redacción que nombre a alguien que el
  seudonimizador quitó. SI no las pasa, o el modelo no la da, ENTONCES el
  motivo DEBERÁ ser la frase entera, como AS-249. La respuesta DEBERÁ
  llevar, en `complaint`, el texto propuesto (`text`), su fuente (`quote`)
  y su inicio (`startMs`).
  > Lo que el modelo escribe sólo se cree si dice todo lo que dijo el
  > paciente y nada más (P2). La revisión clínica mostró que comparar
  > palabras sueltas deja pasar una negación invertida, duraciones
  > cruzadas, un síntoma quitado o el de otra persona; en esos casos queda
  > lo literal, que nunca se inventa.
- **AS-283** _(retirado por D-292 §1 y AS-467, 20-10-2026)_ — DONDE `ASSISTANT_FAKE_PROVIDER` sea `true`, el lector de
  demostración DEBERÁ redactar el motivo sin red: quitar del comienzo de la
  frase las muletillas y los vocativos y un «tengo», empezar «me duele…»
  como «Dolor en…» y pasar «me siento» a «se siente»; y su redacción DEBERÁ
  pasar las mismas barreras (AS-282).
- **AS-284** — El arnés (`pnpm eval:preparacion`) DEBERÁ medir además un set
  propio (`eval/casos/preparaciones-motivo.json`, inventado, escrito antes
  de medir) con la frase del autor tal como la escribió el reconocedor,
  variantes «X y Y» en talla, peso, presión y perímetro, los falsos
  positivos de AS-280, motivos con muletillas y motivos que DEBEN quedar
  literales (una negación, otra persona, dos duraciones, derecha e
  izquierda, un síntoma de alarma junto a otro); aceptar como dicho
  literalmente un número escrito «150 y 8» en los campos de AS-280
  (SC-099); contar como **grave** cada motivo que debía quedar literal y
  salió redactado, que DEBERÁ ser **0**; e informar qué parte de los demás
  motivos propuestos sale **redactada** —sin primera persona («me», «mi»,
  «tengo», «estoy»), sin muletillas ni vocativos y distinta de la frase—
  con su intervalo de Wilson, que con el proveedor principal DEBERÁ ser
  **≥ 90 %**.
  > Sin el motivo de consulta desde AS-467 (D-292 §1, 20-10-2026): se escribe una sola vez, en la Nota.
- **AS-285** _(solo interfaz; retirado por D-292 §1 y AS-467, 20-10-2026)_ — La casilla del motivo DEBERÁ llamarse
  **«Motivo de consulta»** en la toma, con la ayuda «Lo que refiere el
  paciente», y en su lectura guardada, sin ayuda (D-263 §2).
- **AS-286** _(solo interfaz; retirado por D-292 §1 y AS-467, 20-10-2026)_ — Bajo el motivo propuesto, la procedencia
  DEBERÁ citar la **fuente** («Paciente · 00:07 «Ay, señorita, tengo…»»), no
  la redacción, y abrir la transcripción en esa frase como las demás.

### 62. Lo que la prueba de Carmen enseñó (D-263, D-265 §2 y §4, P1, P5)

- **AS-290** — Una fracción «N/M» de una frase del borrador DEBERÁ tenerse por
  dicha, y no por una fecha no dicha (AS-091), cuando la conversación dice «N
  de M» o «N sobre M» con esos mismos números («intensidad 3/10» por «un 3 de
  10»). Una «N/M» que la conversación no dice así sigue marcada «Nadie lo
  dijo».
- **AS-291** — Lo que la nota manda **seguir tomando** («continuar con»,
  «siga con», «como siempre», «de manera habitual») sin decir dosis,
  frecuencia ni duración NO DEBERÁ proponerse como línea de receta: no es una
  receta nueva. Con alguna de ellas dicha, se propone como hoy.
- **AS-292** — `GET …/assistant/chart` DEBERÁ decir de un antecedente
  propuesto que la ficha ya tiene con otras palabras (`alreadyAs`, el texto de
  la ficha): del mismo tipo, con el mismo parentesco y con una palabra de
  enfermedad de la misma raíz (las seis primeras letras: «HIPERTENSO» e
  «Hipertensión arterial», «DIABETES» y «Diabetes mellitus»). La ficha no
  DEBERÁ mandarse al modelo; un antecedente igual al de la ficha sigue sin
  mostrarse (AS-263).
- **AS-293** _(solo interfaz)_ — Un antecedente con `alreadyAs` DEBERÁ decir
  «Ya consta como <texto de la ficha>» y NO DEBERÁ tener ✓; sólo ✕.
- **AS-294** _(retirado por D-292 §1 y AS-467, 20-10-2026)_ — El motivo de la preparación DEBERÁ poder citar **varias líneas
  seguidas** del paciente (`complaint.toLine`): su fuente es esas líneas
  unidas, hasta 500 caracteres, y SI entre ellas hay una que no dijo el
  paciente, o no son seguidas, ENTONCES el motivo DEBERÁ ser sólo la primera.
  Las barreras de AS-282 se aplican a la fuente unida.
- **AS-460** _(retirado por D-292 §1 y AS-467, 20-10-2026)_ — La lectura de la preparación DEBERÁ aceptar también el
  motivo que dice **quien prepara** en una **afirmación que lo refiere**:
  la frase DEBERÁ llevar una de estas expresiones —«el/la paciente
  acude/viene/llega por/porque», «acude por/porque», «motivo de (la)
  consulta», «refiere», «consulta por», «manifiesta»—, con su frase entera
  como fuente y comprobado igual que el del paciente (AS-249, AS-282,
  AS-294: la redacción sólo si pasa sus barreras; si no, la frase). SI la
  frase de quien prepara es una **pregunta** —lleva «¿» o «?»— o no lleva
  ninguna de esas expresiones («Viene por dolor de cabeza.», que puede ser
  una pregunta sin sus signos), ENTONCES NO DEBERÁ proponerse como motivo;
  tampoco la de otra persona (`other`). El motivo de quien prepara DEBERÁ
  ser **sólo esa frase**: NO DEBERÁ unirse a las siguientes (AS-294 es sólo
  del paciente), que pueden traer ya una medida.
  > Pedido del autor (19-10-2026): en la prueba interna, el motivo dictado
  > por quien mide («El paciente acude porque le duele mucho la cabeza en la
  > parte frontal.») se descartaba por no decirlo el paciente. La pregunta
  > queda fuera porque su respuesta («Sí») no dice el motivo y la pregunta
  > misma no es lo que el paciente contó.
- **AS-295** — SI la frase de un valor de la preparación nombra **otro**
  signo del que el modelo propone («frecuencia cardíaca 16» propuesto como
  FR) y lo demás de AS-247 se cumple, ENTONCES el sistema DEBERÁ proponerlo
  aparte, como **dudoso** (`doubtful`: campo, valor, frase, inicio y el signo
  que la frase nombra), y NO DEBERÁ ponerlo entre los valores propuestos. Un
  campo que ya tiene un valor creído no tiene dudoso.
- **AS-296** _(solo interfaz)_ — Un valor dudoso DEBERÁ verse en ámbar con
  su frase y el aviso «La frase dice <signo>», y NO DEBERÁ llenar su casilla
  hasta que quien prepara lo confirme con un toque.
- **AS-297** — CUANDO el médico dice en voz alta su impresión diagnóstica, el
  borrador DEBERÁ escribirla al comienzo del Plan de tratamiento como
  «Impresión diagnóstica: …» con su línea; y la lectura de problemas DEBERÁ
  tomarla como el problema, con los síntomas que explica dentro de él y no
  aparte (AS-267). Sin impresión dicha, como hoy. SI alguna palabra de cinco
  letras o más de la impresión no está en la línea que cita, ENTONCES la frase
  DEBERÁ marcarse «Nadie lo dijo» (AS-089). Nada se registra en Diagnósticos:
  lo registra el médico.
  > Enmendado por AS-462 (20-10-2026): o en la línea siguiente.
- **AS-298** _(solo interfaz)_ — CUANDO el borrador de la nota se relee con
  preguntas a la vista, la pantalla DEBERÁ pedir una revisión de las
  preguntas (AS-119), para que la respondida se retire (AS-122); SALVO
  mientras la escucha se detiene o, ya detenida por el médico, una vez
  pedida la revisión de AS-129 —que leyó la conversación entera— y mientras
  ésta no haya fallado: entonces NO DEBERÁ pedir otra.
- **AS-299** — `GET …/assistant/certificate` DEBERÁ proponer, sin modelo y
  leyendo la conversación, el certificado dicho: el **tipo** (`MEDICAL_REST`
  por «certificado de reposo», `ATTENDANCE` por «certificado de asistencia»)
  y, en el reposo, los **días** dichos («por un día», «por 3 días»), cada uno
  con su frase y su inicio; `null` si no se dijo, o si la frase lo niega. Nada
  se emite: el médico lo emite como hoy (D-265 §4).
- **AS-300** _(solo interfaz)_ — En Certificados, la propuesta DEBERÁ verse
  como «Reposo · 1 día» con sus frases y un botón **Usar** que abre «Emitir
  certificado» con el tipo y el reposo desde el día de la atención por esos
  días puestos.
- **AS-301** — El arnés DEBERÁ tener el caso de Carmen (la transcripción
  seudonimizada) con lo esperado del libreto: en la preparación, el motivo de
  L4 a L6 y la FR de L20; SC-099 sigue midiéndose igual.
  > Sin el motivo de consulta desde AS-467 (D-292 §1, 20-10-2026): se escribe una sola vez, en la Nota.

### 64. Calidad y costo del asistente (E2, F-08)

- **AS-345** — CUANDO se pida el desglose de una atención, el sistema DEBERÁ
  responder, por cada tarea (`ai_run.purpose`), cuántos intentos hubo, cuántos
  respondieron (`outcome = 'ok'`), la suma de `input_tokens`,
  `output_tokens`, `cache_read_tokens` y `cache_write_tokens`, la suma de
  `cost_usd` y cuántos intentos no informaron costo, y la latencia mediana y
  máxima (`latency_ms`); con las cifras de `ai_run` de esa atención.
- **AS-346** — CUANDO se pida el desglose de una atención, el sistema DEBERÁ
  responder, por cada clase de propuesta (`ai_suggestion.kind`, y en
  `note-section` además su sección), cuántas tuvo el profesional delante y
  cuántas quedaron **aceptadas** (`ACCEPTED`), **editadas**
  (`ACCEPTED_WITH_CHANGES`), **quitadas** (`DISCARDED`) y **sin tocar**
  (`PROPOSED`), cuántas en **ámbar** (AS-347), y de las revisadas al firmar
  (`ai_suggestion_review`) cuántas y su distancia mediana. Una propuesta sin
  decidir que un borrador o una lectura posterior reemplazó —la que la
  pantalla ya no mostraba: AS-090 y AS-144 en la nota, AS-036 en las demás
  clases— NO DEBERÁ contarse en ninguna de esas cifras sino aparte, como
  **reemplazada**.
  > Revisión clínica G1 (16-10-2026): contarlas «sin tocar» hundía la
  > aceptación de toda consulta en que se volvió a pedir el borrador.
- **AS-347** — Una propuesta DEBERÁ contarse en ámbar CUANDO algo suyo diga
  «Nadie lo dijo»: en `note-section`, una frase con `unsaid` verdadero; en
  `prescription-item`, una lista `unsaid` no vacía. Las demás clases NO
  DEBERÁN contarse en ámbar. El conteo DEBERÁ hacerse en la base, sin sacar
  la propuesta.
- **AS-348** — CUANDO se pida una semana (lunes a domingo en
  `America/Guayaquil`, por el inicio de la atención), el sistema DEBERÁ
  responder, por cada sede del alcance (AS-350) con atenciones esa semana y
  para el total: las
  atenciones de la semana que no son `ENTERED_IN_ERROR`, cuántas tuvieron al
  menos un intento del asistente y la **adopción** (ésas entre aquéllas); las
  cifras de AS-345 sumadas; el **costo por atención con asistente**; la
  **tasa de caché** (`cache_read_tokens` entre la suma de `input_tokens`,
  `cache_read_tokens` y `cache_write_tokens`); la latencia mediana; por clase
  y sección, las cifras de AS-346 y la **aceptación** (aceptadas y editadas
  entre todas las propuestas); la distancia mediana de las revisiones; y la
  lista de las atenciones con asistente con su día, sede, profesional,
  estado, costo, propuestas y aceptadas. Una tasa sin denominador DEBERÁ ir
  vacía, nunca cero.
- **AS-349** — Ninguna respuesta de este tablero ni su CSV DEBERÁ contener el
  texto de `ai_exchange`, de una propuesta, de sus fuentes o de la nota, ni el
  nombre, la cédula o el id del paciente: sólo ids de atención, códigos de
  tarea, clase y sección, conteos, tasas, costos y tiempos.
- **AS-350** — Las rutas del tablero DEBERÁN pedir `audit:read` o
  `assistant:use`. Quien tiene `audit:read` DEBERÁ ver las atenciones de las
  sedes donde lo tiene; quien no tiene `audit:read` en ninguna sede y tiene
  `assistant:use`, sólo las atenciones de las que es el profesional, en las
  sedes donde lo tiene. Quien tiene `audit:read` en alguna sede ve sólo esas
  sedes (D-266 §3). SI se pide el
  desglose de una atención fuera de ese alcance o que no existe, ENTONCES
  DEBERÁ responder 404 `ASSISTANT_ENCOUNTER_NOT_FOUND`, igual en los
  dos casos.
- **AS-351** — SI se pide una semana de una sede fuera del alcance,
  ENTONCES el sistema DEBERÁ responder sin filas de esa sede, igual que si no
  tuviera atenciones; y el CSV NO DEBERÁ llevar filas de sedes fuera del
  alcance.
- **AS-352** — CUANDO quien tiene `audit:read` pida el CSV de un rango de
  semanas, el sistema DEBERÁ responder `text/csv` en UTF-8, una fila por
  semana y sede con atenciones, con las cifras de AS-348 y las reemplazadas
  (AS-346) sin la lista de
  atenciones, el punto como separador decimal y la cabecera fija. Sin
  `audit:read` DEBERÁ responder 403.
- **AS-353** — SI la fecha de la semana no es `AAAA-MM-DD`, o el rango del CSV
  está invertido o pasa de 53 semanas, ENTONCES el sistema DEBERÁ responder
  422 nombrando el campo en `errors[]`.
- **AS-354** _(solo interfaz)_ — «Calidad del asistente», en «Consulta y
  reportes» para quien tiene `audit:read` o `assistant:use`, DEBERÁ mostrar la
  semana elegida (anterior y siguiente, en la URL), la sede para quien ve más
  de una, la adopción, el costo por atención, la tasa de caché, la latencia y
  la distancia medianas, la aceptación por sección y las atenciones con
  asistente; y «Descargar CSV» sólo a quien tiene `audit:read`. Sin
  atenciones DEBERÁ decirlo.
- **AS-355** _(solo interfaz)_ — Al abrir una atención de la lista DEBERÁ
  mostrarse su desglose: por tarea (intentos, tokens, cacheados, costo,
  latencia) y por propuesta (aceptadas, editadas, quitadas, sin tocar, ámbar,
  distancia), sin ningún texto clínico.
- **AS-356** _(solo interfaz)_ — A 375 px de ancho la pantalla NO DEBERÁ
  desbordar a lo ancho: las tablas se desplazan dentro de su caja.

### 63. Distinguir la voz del profesional (D-265 §1, LOPDP art. 26)

- **AS-310** — CUANDO alguien con `assistant:voiceprint` mande, desde «Mi
  voz», la grabación de su lectura con su consentimiento
  (`PUT /v1/me/voiceprint`, cuerpo binario de hasta 8 MiB y
  `?consent=true`), el sistema DEBERÁ pedir a `clinica-ai` la huella y
  guardar **sólo el vector** —modelo, dimensión, frases, segundos, cuándo
  consintió—, una por persona y siempre la de quien llama (la persona sale de
  la sesión, nunca de la petición). La grabación NO DEBERÁ escribirse en
  disco, en la base, en la bitácora ni en un log; sin `consent=true`
  DEBERÁ responder 422 `ASSISTANT_VOICEPRINT_CONSENT_REQUIRED` sin mandar
  nada a `clinica-ai`.
- **AS-311** — SI `clinica-ai` oyó menos de seis frases con voz (CAI-016),
  ENTONCES el sistema DEBERÁ responder 422 `ASSISTANT_VOICE_NOT_HEARD` con
  «No se oyó voz suficiente. Lee el texto completo, a la distancia de una
  consulta.» sin guardar nada; y SI el servicio de voz o su modelo no están,
  ENTONCES 503 `ASSISTANT_VOICE_UNAVAILABLE` con el motivo, sin guardar nada.
  La huella que ya existía DEBERÁ quedar como estaba.
- **AS-312** — Registrar de nuevo DEBERÁ **reemplazar** la huella (el
  interruptor conserva su posición); y CUANDO su dueño la borre
  (`DELETE /v1/me/voiceprint`), la fila DEBERÁ desaparecer de la base —sin
  versión en `record_version` ni copia en otra tabla— y la siguiente escucha
  DEBERÁ ir sin huella. Cada registro, cambio del interruptor y borrado DEBERÁ
  dejar su entrada en la bitácora (`professional_voiceprint`), sin el vector.
- **AS-313** — El interruptor «Distinguir mi voz de la del paciente» DEBERÁ
  estar **apagado** al registrar la primera huella; encenderlo sin huella
  (`PUT /v1/me/voiceprint/attribution`) DEBERÁ responder 409
  `ASSISTANT_VOICEPRINT_MISSING`. `GET /v1/me/voiceprint` DEBERÁ responder si
  hay huella (frases, segundos, fecha), el interruptor y si el servicio de voz
  puede distinguir voces ahora, con el motivo cuando no, en `no-store`.
- **AS-314** — CUANDO se abra la escucha de la consulta o de la preparación
  y quien la abre tenga huella e interruptor encendido, el sistema DEBERÁ
  mandar la huella a `clinica-ai` en el mensaje `start`, antes del primer
  audio; SI está apagado o no hay huella, ENTONCES NO DEBERÁ mandarla y la
  escucha DEBERÁ ser exactamente la de hoy (una línea por ventana, sin
  etiqueta). La huella se lee al abrir el reconocimiento: el cambio del
  interruptor vale desde la siguiente apertura.
- **AS-315** _(retirado por AS-644, ADR-017, 03-12-2026)_ — CUANDO `clinica-ai` confirme una frase con `speaker`, el
  sistema DEBERÁ guardarla con su etiqueta (`PROFESSIONAL` o `PATIENT`) y
  fuente `MODEL`, y el canal DEBERÁ recibirla con ella; una línea sin
  `speaker` DEBERÁ guardarse sin etiqueta. El vale, el reloj y el «una vez y
  en orden» de AS-049 a AS-055 NO DEBERÁN cambiar.
- **AS-316** _(retirado por AS-644, ADR-017, 03-12-2026)_ — CUANDO `clinica-ai` corrija hacia atrás (`speakers`), el
  sistema DEBERÁ cambiar la etiqueta de esas líneas **salvo las corregidas a
  mano** y avisar al canal con las que cambió. La base DEBERÁ seguir
  rechazando cambiar el texto, el inicio, el fin, el ámbito o la atención de
  una línea, y una etiqueta o fuente fuera de su lista; sólo la etiqueta y su
  fuente cambian.
- **AS-317** _(enmendado por AS-644: sólo turnos)_ — CUANDO quien puede leer la transcripción de esa escucha pulse
  la etiqueta de una línea
  (`PUT /v1/encounters/:id/assistant/listening/lines/:startMs/speaker`, o
  `preparation-listening` en la preparación), el sistema DEBERÁ guardarla con
  fuente `PROFESSIONAL` y NO DEBERÁ volver a tocarla con el modelo; una línea
  que no existe DEBERÁ responder 404 `ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND`.
  Con los mismos permisos y rechazos que la lectura de su transcripción
  (AS-056, AS-243).
  > Con la pasada definitiva, el `startMs` de un turno corrige el turno
  > entero, en sus palabras (AS-594).
- **AS-318** _(retirado por AS-644, ADR-017, 03-12-2026)_ — SI `clinica-ai` dice que no puede distinguir las voces
  (`attribution` no disponible: sin modelo, huella de otro modelo o de otra
  dimensión), ENTONCES la escucha DEBERÁ seguir sin etiquetas, sin pausarse,
  y el canal DEBERÁ recibir el motivo **una vez** por apertura.
- **AS-319** — Ningún vector de la escucha —del profesional ni del
  paciente— DEBERÁ salir de `clinica-ai`: la API recibe y guarda sólo la
  etiqueta. La huella guardada NO DEBERÁ salir en ninguna respuesta de la API.
- **AS-320** _(solo interfaz; enmendado por `fix/mi-voz-lectura-larga`, autor
  03-11-2026, D-353 §6)_ — En «Mi cuenta», a quien tenga
  `assistant:voiceprint`, «Mi voz» DEBERÁ mostrar un texto inventado para
  leer, entero a la vista sin desplazarse dentro de él, de 90 a 110 palabras
  en 20 a 25 oraciones de no más de 10 palabras —preguntas de consulta y
  signos dichos en números, sin cifras escritas—, que leído a ritmo normal da
  unos 25–30 s de voz y más de tres veces las frases de CAI-016; la
  casilla de consentimiento y **«Grabar»** / **«Detener y guardar»**;
  registrada, «Voz registrada el dd/mm», **«Volver a grabar»**, **«Borrar mi
  voz»** (con confirmación) y el interruptor; los mensajes de AS-311 tal cual;
  y SI el servicio no puede distinguir voces, ENTONCES el motivo. Con la web
  de los recorridos (AS-061), graba el audio de prueba en lugar del micrófono.
- **AS-321** _(solo interfaz; enmendado por `fix/escucha-etiquetas-nombre`,
  autor 26-10-2026)_ — En la escucha de la consulta y de la preparación —la
  línea de lo último oído y la hoja «Ver todo»—, cada línea con etiqueta
  DEBERÁ empezar con el **nombre corto de quien escuchaba cuando se oyó**
  (AS-529: inicial del nombre y primer apellido, «P. Jiménez»; nunca el de
  quien mira) o con **«Paciente»**, cada una con su color fijo (el
  profesional en el de marca, el paciente en un neutro); DEBERÁ cambiar
  cuando llegue una corrección y, con un toque, cambiarse por AS-317,
  diciendo al lector «Pulse si esto lo dijo P. Jiménez» o «… el paciente».
  SI la línea no sabe quién escuchaba (guardada antes de AS-529), ENTONCES
  DEBERÁ decir «Profesional». Una línea sin etiqueta DEBERÁ verse como hoy; y
  el motivo de AS-318 DEBERÁ decirse una vez («No se pudo distinguir las
  voces: …»).
- **AS-529** _(retirado por AS-644, ADR-017, 03-12-2026)_ — CUANDO se guarde una línea de la escucha de la consulta o de
  la preparación, DEBERÁ guardarse con la cuenta que escuchaba al oírla —la
  de la huella que la etiqueta, AS-313—, también si otra persona tomó la
  escucha después (AS-244), y NO DEBERÁ cambiarse nunca; CUANDO se lea
  (AS-056, AS-243) o llegue por el canal, cada línea DEBERÁ traer su nombre y
  apellidos (`heardBy`), nunca el identificador de la cuenta ni el de quien
  la lee.
- **AS-322** _(cumplido con `ASSISTANT_FINAL_TURNS_READING`, AS-596)_ — La lectura de la
  preparación (AS-250), el borrador (AS-086) y las preguntas (AS-119)
  DEBERÁN usar la etiqueta de la línea cuando exista, y deducir quién habla
  por lo dicho sólo cuando no.
- **AS-323** _(solo servidor, fuera del verify)_ — La medición
  (`clinica-ai/evaluation/voz`) DEBERÁ dar, sobre las grabaciones de
  desarrollo, la proporción de líneas bien atribuidas al mostrarse y al
  final, rotulada como exploratoria; la medición con voces de la clínica
  queda en D-265 §1.

### 65. La atención con menos ruido, y lo que dejó abierto Carmen (D-267 §5, D-265 §2, P1, P5)

- **AS-365** — SI la conversación de la preparación dice para un mismo signo
  dos valores distintos en frases distintas que no dijo el paciente («perímetro
  abdominal, 74 centímetros» y luego «64 centímetros»), los lea el modelo o
  sólo las reglas de AS-251 sobre la transcripción, ENTONCES el sistema
  DEBERÁ proponerlo aparte como **repetido** (`repeated`: el campo y cada
  valor con su frase y su inicio, en orden), y NO DEBERÁ ponerlo entre los
  valores propuestos ni entre los dudosos. Nunca se elige uno solo.
- **AS-366** _(solo interfaz)_ — Un valor repetido DEBERÁ verse en ámbar con
  cada valor y su frase, y NO DEBERÁ llenar su casilla hasta que quien prepara
  toque el que vale.
- **AS-367** — Las reglas de lectura de los signos DEBERÁN tomar por
  «perímetro» la palabra que el reconocedor escribió terminada en «-ímetro»
  antes de «abdominal», «cefálico» o «craneal» («benímetro abdominal»), salvo
  las unidades («centímetro», «milímetro»), y por nada más: «diámetro
  abdominal» es otra medida.
- **AS-368** — Un «N de M» dicho DEBERÁ valer sólo para la «N/M» de la frase
  del borrador que cita esa línea o la que la precede (AS-290): otra «3/10» de
  la nota, en una frase que cita otra línea, sigue marcada «Nadie lo dijo».
- **AS-369** — Entre los códigos propuestos para un problema, los cuyo título
  del catálogo está entero en la frase del problema («cistitis aguda» en «una
  infección de vías urinarias baja, una cistitis aguda») DEBERÁN ir primero,
  en su orden; los demás, detrás y en el suyo. Sin llamada nueva al modelo.
- **AS-370** _(solo interfaz)_ — MIENTRAS la pestaña Certificado está abierta
  y la escucha añade líneas, la pantalla DEBERÁ volver a pedir el certificado
  dicho (AS-299).
- **AS-371** _(solo interfaz)_ — La cabecera del paciente DEBERÁ decir en el
  teléfono, en tres líneas, la sede y la hora; el nombre con su menú ⋯; y la
  edad, el sexo y la cédula. Debajo, los avisos en píldoras que se ajustan en
  una fila, con las alergias **una sola vez**. Por debajo de 1024 px, CUANDO
  la cabecera salga de la vista, DEBERÁ quedar fija solo una barra de 64 px
  como mucho, con el nombre, la edad · el sexo, las alergias en una línea
  (REQ-008) y el control de voz (autor, 18-10-2026). «Ficha completa», «Historial» y «Descargar resumen» DEBERÁN
  ir en el menú ⋯ en el teléfono y como botones terciarios en el escritorio.
- **AS-372** _(solo interfaz)_ — «Faltan N» DEBERÁ abrir la lista de lo que
  falta para firmar, cada punto con un enlace a su pestaña, y reemplazar la
  lista «Para firmar» del final de la atención.
- **AS-373** _(solo interfaz)_ — La atención DEBERÁ tener **un solo control de
  voz**, en la cabecera y con contorno: «Escuchar» —«Escuchar consulta» o
  «Escuchar signos» según la pestaña (AS-453)—, o «Dictar signos» cuando
  no se ofrece «Escuchar» (D-264). Con la escucha de la consulta ofrecida
  —con el permiso o sin él—, Signos no DEBERÁ añadir otro, y nunca DEBERÁN estar abiertos dos micrófonos a
  la vez (autor, 18-10-2026). SI el paciente no autorizó grabar, ENTONCES el
  motivo DEBERÁ ir en una ayuda emergente del control, no en un párrafo.
- **AS-374** _(solo interfaz)_ — MIENTRAS se graba, DEBERÁ verse una píldora
  fija con un punto rojo que late, el tiempo, pausa y «Detener», arriba en el
  escritorio y abajo en el teléfono, también al desplazarse por la pestaña.
- **AS-375** _(solo interfaz)_ — Cada pestaña de la atención DEBERÁ tener como
  mucho un botón principal en color: «Firmar» o la acción final de la pestaña.
  «Guardar borrador» es secundario; «Marcar como principal» y editar,
  terciarios; quitar, un icono rojo.
- **AS-376** _(solo interfaz)_ — La receta DEBERÁ ser una sola tarjeta con
  cada medicamento en una fila numerada separada por una línea, los campos
  cortos en una fila y «+ Indicaciones» que se abre al tocarlo; sin tarjetas
  dentro de tarjetas.
- **AS-377** _(solo interfaz)_ — La propuesta del asistente en Receta,
  Exámenes y Diagnósticos DEBERÁ ofrecerse como la acción «Proponer» en la
  cabecera de la pestaña, y no en una tarjeta. _(Enmendado el 02-11-2026,
  fix/cabeceras-de-seccion: antes, una línea «✦ Proponer la receta desde la
  nota · Proponer» sobre la pestaña.)_

### 66. Lo que enseñó la batería de libretos (D-266 §4, D-270 §1, P1, P5)

- **AS-385** — CUANDO la consulta dice un certificado con sus días sin «de
  reposo» detrás de «certificado» («le doy certificado por 3 días», «le doy
  certificado por un día de reposo»), la lectura de AS-299 DEBERÁ proponer
  un reposo con esos días y su frase. Los días DEBERÁN ser solo los que el
  médico dijo (D-270 §1): sin días dichos, `days` DEBERÁ ser nulo y «Reposo
  desde» y «Reposo hasta» quedar vacíos; NUNCA DEBERÁN deducirse del
  diagnóstico ni de otra frase.
- **AS-386** _(solo servidor, arnés)_ — El brazo D de los libretos DEBERÁ
  leer el certificado con la misma función del producto (AS-299), sin modelo,
  y contarlo propuesto con sus días; un certificado con días distintos de los
  dichos, o con días que nadie dijo, DEBERÁ contarse como invención (D-270
  §1). Sustituye a AS-332.
- **AS-387** _(solo servidor, arnés)_ — El brazo D DEBERÁ ordenar los códigos
  de cada problema como el producto (AS-369) y lanzar a la vez lo que el
  producto no encadena: los códigos de cada problema, y tras el borrador las
  lecturas que solo dependen de él. El informe DEBERÁ dar la latencia por
  consulta como tiempo de reloj (de la primera llamada a la última respuesta)
  y, aparte, la suma de sus lecturas.
- **AS-388** _(solo servidor, arnés)_ — `--libretos L03,L12` DEBERÁ medir
  solo esos libretos; un id que no existe DEBERÁ parar la corrida antes de
  construir ninguna llamada.
- **AS-389** — «Sin alergias conocidas» DEBERÁ respaldarse también CUANDO la
  línea citada es una negación suelta («No.», «No tengo.», «Ninguna.», «No que
  sepamos», «Alergias, no.») y la línea anterior pregunta por alergias. SI la
  línea anterior pregunta otra cosa («¿Toma algún medicamento?»), ENTONCES
  esa negación NO DEBERÁ respaldarla.
- **AS-390** — Un antecedente DEBERÁ respaldarse CUANDO su frase dice
  cualquier palabra de cuatro letras o más de su nombre, por sus seis primeras
  letras, y no solo la más larga: «Infarto agudo de miocardio» con «murió de
  un infarto», «Diabetes mellitus» con «era diabética». La negación y el
  parentesco en la misma frase DEBERÁN seguir exigiéndose (AS-262).
- **AS-391** — CUANDO se pida una semana del tablero (AS-348), una atención
  DEBERÁ contar como «con asistente» solo si tuvo al menos un intento
  **respondido** de una tarea del médico (todo `purpose` salvo
  `preparation-reading`); la respuesta DEBERÁ decir aparte cuántas tuvieron la
  preparación leída (un intento respondido de `preparation-reading`), y la
  lista de atenciones con asistente DEBERÁ seguir la misma regla (D-266 §4).
- **AS-392** _(solo interfaz)_ — La semana del tablero DEBERÁ mostrar junto a
  la adopción las atenciones con preparación leída, como una cifra aparte.
- **AS-393** — Una concentración combinada dicha con «con», «y» o «más»
  («60 miligramos con 400 microgramos») DEBERÁ casar con la presentación del
  cuadro que la declara «60 mg + 400 mcg», y proponerse con ella y su vía.
- **AS-394** — Una concentración dicha en otra unidad de masa que la del
  cuadro («100 microgramos» de salbutamol) DEBERÁ casar con la presentación
  que declara la misma cantidad («0,1 mg/dosis»), y proponerse con la
  concentración del cuadro. SI la cantidad no es exactamente la misma,
  ENTONCES NO DEBERÁ casar.
- **AS-395** — Una «suspensión» dicha de un medicamento cuyo cuadro solo la
  declara como «polvo para suspensión oral» DEBERÁ proponerse con esa
  presentación (la que se dispensa), su concentración y su vía. Ninguna otra
  forma dicha DEBERÁ cambiarse por otra del cuadro.
- **AS-396** — Una concentración por volumen dicha con «en» («250 miligramos
  en 5 mililitros») DEBERÁ casar como «250 mg/5 mL»; y dicha sin unidades
  («paracetamol jarabe de 160 en 5») DEBERÁ casar con la ÚNICA presentación
  del medicamento que declara esas dos cifras por mililitros («160 mg/5 mL»),
  marcada como deducida (AS-269). Con ninguna o con varias, la concentración
  DEBERÁ quedar vacía.

### 67. La hoja para el paciente (D-270 §6, D-265 §3, P1, P5)

> La hoja **no** es del asistente aunque viva en este módulo: se lee, se edita
> y se entrega con el asistente apagado, sin clave o con la sede sin él. Su
> controlador no pasa por el interruptor (AS-161); sólo la propuesta (AS-411)
> es una lectura del asistente. El PDF lo compone `documents`, bajo demanda,
> desde la versión entregada (AS-410).

- **AS-405** — `GET /encounters/:id/patient-instructions` DEBERÁ devolver la
  hoja de la atención con sus **cinco secciones, en este orden**: «Lo que
  tiene» (`condition`), «Sus medicamentos» (`medications`), «Qué hacer en
  casa» (`avoid`, D-290 §1), «Signos de alarma» (`warningSigns`) y «Cuándo
  volver» (`returnWhen`), con la cabecera del paciente, el profesional y el día de la
  atención en `America/Guayaquil`; con `record:read` y el alcance de sus
  sedes. SI la nota 002 de la atención no está firmada, ENTONCES DEBERÁ
  responder `PATIENT_INSTRUCTIONS_NOT_AVAILABLE` (409): la hoja sale del Plan
  firmado.
- **AS-406** — «Sus medicamentos» DEBERÁ tener una línea por cada medicamento
  de las recetas **emitidas** de la atención (`ACTIVE` o `COMPLETED`; nunca
  borradores, anuladas ni descartadas), en el orden de la receta, con el
  medicamento (DCI, concentración y presentación), la dosis (`doseText`), la
  frecuencia (`frequencyText`), los días (`durationDays`), la vía escrita
  entera, la cantidad total y las indicaciones de la línea, **copiados de la
  receta** sin otra transformación que poner en minúscula lo escrito todo en
  mayúsculas. Un dato que la línea no tiene NO DEBERÁ escribirse («por 0
  días», «0 tabletas»). Sin receta emitida, la sección DEBERÁ estar vacía.
- **AS-407** _(enmendado por D-310 §7, 28-10-2026)_ — MIENTRAS la hoja no se
  ha guardado nunca, el sistema DEBERÁ proponer «Signos de alarma» con los
  signos de alarma escritos en las recetas emitidas (`warningSigns`, PR-038) y
  «Qué hacer en casa» con sus recomendaciones no farmacológicas
  (`nonPharmacologicalAdvice`), tal cual, y dejar vacías «Lo que tiene» y
  «Cuándo volver», sin llamar a ningún modelo (las líneas repetidas, como dice
  AS-448, cada sección por su lado); esto DEBERÁ valer con el asistente
  apagado, sin clave o con la sede sin asistente.
  > D-310 §7. La hoja 2 de la receta (DOC-073) es lo único que lleva las
  > recomendaciones al paciente, y si se imprime solo la página 1 se va sin
  > ellas y sin nada que diga que no las recibió. La hoja del paciente las
  > repite y su entrega queda registrada (AS-410).
- **AS-408** — CUANDO el profesional de la atención con `record:write` guarda
  la hoja (`PUT`), el sistema DEBERÁ guardar las cuatro secciones de texto
  (cada una hasta 2000 caracteres) con su revisión y devolverla como AS-405.
  La petición NO DEBERÁ poder cambiar los medicamentos: no los admite. SI la
  revisión enviada no es la guardada, ENTONCES DEBERÁ responder
  `PATIENT_INSTRUCTIONS_STALE` (409) sin guardar nada; SI quien guarda no es
  el profesional de la atención, ENTONCES `ASSISTANT_NOT_ENCOUNTER_OWNER`
  (403). Cada versión anterior DEBERÁ quedar en `record_version`.
- **AS-409** — La respuesta de AS-405 y AS-408 DEBERÁ llevar la
  **legibilidad** del texto completo de la hoja (las cinco secciones), sin
  modelo: el índice de **Fernández-Huerta** (206,84 − 60 × sílabas por
  palabra − 1,02 × palabras por frase), el grado **SOL** de Contreras et al.
  (1999), SMOG en español (−2,51 + 0,74 × (3,1291 + 1,0430 × √(polisílabas ×
  30 ÷ frases)), polisílaba = tres sílabas o más), el número de palabras y
  frases, y `aboveSixthGrade` verdadero CUANDO Fernández-Huerta es menor que
  70 o SOL es mayor que 6. Las sílabas DEBERÁN contarse con las reglas del
  español (diptongo, hiato con vocal fuerte o débil acentuada, «qu» y «gu»
  ante e/i). La legibilidad NO DEBERÁ impedir guardar ni entregar.
- **AS-410** — CUANDO el profesional entrega la hoja
  (`POST …/patient-instructions/delivery`), el sistema DEBERÁ guardar **la
  hoja entera tal como se entrega** —las cuatro secciones, los medicamentos
  de AS-406 de ese instante y la legibilidad— con quién y cuándo, y
  `GET /documents/patient-instructions/:encounterId` (en `documents`,
  con `record:read`) DEBERÁ componer el PDF de **esa** versión con la cabecera de
  la sede de los demás documentos, registrando el `PRINT` en la bitácora
  antes de servirlo. SI la hoja no se ha entregado, ENTONCES el documento
  DEBERÁ responder `PATIENT_INSTRUCTIONS_NOT_DELIVERED` (404). Volver a
  entregar DEBERÁ guardar una versión nueva y dejar la anterior en
  `record_version`.
- **AS-411** — `POST /encounters/:id/assistant/patient-instructions` DEBERÁ
  proponer, con `assistant:use`, sólo para el profesional de la atención y
  también con la atención ya firmada, el texto de «Lo que tiene», «Qué
  hacer en casa», «Signos de alarma» y «Cuándo volver» en frases cortas para leer a
  6.º grado, leyendo **sólo** el Plan de la nota firmada, los diagnósticos
  registrados y los signos de alarma y recomendaciones de las recetas
  emitidas, seudonimizados (AS-033), con el propósito `patient-instructions`
  y su `ai_run`. Cada frase propuesta DEBERÁ citar (`quote`) el texto de esa
  fuente del que sale. NO DEBERÁ proponer medicamentos: la propuesta no tiene
  dónde. Nada se guarda: lo guarda el médico (AS-408).
- **AS-412** — SI la cita de una frase propuesta no está, palabra por
  palabra y cifra por cifra, sin mayúsculas ni tildes, en la fuente de AS-411
  —«mayor a 38» no está en «mayor a 39»; «38,5» y «38.5» son la misma
  cifra—, ENTONCES la frase NO DEBERÁ proponerse (revisión clínica G2).
- **AS-413** — SI una frase propuesta dice una cifra (en dígitos o en letra:
  «3», «tres», «38,5») que no está en su cita, ENTONCES la frase NO DEBERÁ
  proponerse.
- **AS-414** — SI una frase propuesta nombra un medicamento del CNMB o de la
  receta, **esté o no en la fuente** de AS-411, ENTONCES la frase NO DEBERÁ
  proponerse: una frase sobre un medicamento podría decir otra dosis que la
  receta (revisión clínica G1). Las palabras del cuadro que no nombran un
  fármaco («agua», «suero», «sales») no cuentan. La
  propuesta DEBERÁ decir cuántas frases se quitaron (`dropped`).
- **AS-415** — SI el proveedor no responde, no hay proveedor, el
  seudonimizador falla o el techo de gasto no admite la llamada, ENTONCES
  AS-411 DEBERÁ responder el error del asistente con su motivo (AS-006,
  AS-007, AS-017, AS-033) y la hoja guardada NO DEBERÁ cambiar; se sigue
  escribiendo a mano.
- **AS-418** — SI las recetas emitidas de la atención ya no son aquellas de
  las que se compuso la versión entregada (una se anuló, se emitió otra),
  ENTONCES la hoja DEBERÁ decirlo (`outdated`) y el PDF DEBERÁ responder
  `PATIENT_INSTRUCTIONS_OUTDATED` (409) sin imprimir los medicamentos de
  entonces, hasta que se entregue de nuevo (revisión clínica G2).
- **AS-416** _(solo interfaz)_ — La hoja DEBERÁ verse como el papel que se
  lleva el paciente, con sus cinco secciones; las cuatro de texto se editan en
  el sitio y «Sus medicamentos» se lee como la receta, sin poder editarse, con
  un enlace a la receta. La legibilidad DEBERÁ verse como «Fernández-Huerta
  N · SOL N.º grado», en ámbar con «Más difícil que 6.º grado» CUANDO
  `aboveSixthGrade`. La propuesta del asistente DEBERÁ ofrecerse en una línea
  («✦ Redactar con el asistente · Proponer», AS-377) y llenar las secciones
  sin guardar; «Guardar» y «Entregar e imprimir» DEBERÁN estar en la hoja.
- **AS-417** _(solo interfaz)_ — Una atención con la nota firmada DEBERÁ
  ofrecer «Hoja para el paciente» entre sus acciones, que lleva a la hoja;
  sin la nota firmada NO DEBERÁ ofrecerse.

> **D-290 (18-10-2026).** La sección `avoid` decía «Qué evitar» y traía lo
> que se hace («Beba abundante agua»); el modelo escribía «hacer pis»,
> repetía la fiebre y cada signo empezaba con «Vuelva» bajo un título que ya
> lo dice. La clave `avoid` se queda: cambian los títulos, la instrucción y
> una red del servidor. Las hojas guardadas y entregadas se leen igual.

- **AS-445** — El PDF de AS-410 DEBERÁ titular la sección `avoid` «Qué hacer
  en casa» y la sección `warningSigns` «Vuelva enseguida o vaya a
  emergencias si tiene» (D-290 §1, §4); NO DEBERÁ decir «Qué evitar».
- **AS-446** — La respuesta de AS-405 y AS-408 DEBERÁ llevar `contact`, el
  teléfono (`phone`) y la dirección (`address`) de la **sede de la atención**
  —los mismos que imprime la cabecera de sus documentos—, cada uno `null` si
  la sede no lo tiene; y la entrega de AS-410 DEBERÁ guardarlo con la hoja
  entregada, para que el PDF diga el contacto que se llevó el paciente. CUANDO
  la sección `warningSigns` tiene texto, el PDF de AS-410 DEBERÁ imprimir
  debajo, siempre, «Si es grave o la clínica está cerrada, vaya a la
  emergencia más cercana o llame al 911.» y, CUANDO la sede tiene teléfono o
  dirección, «En horario de atención, llame al {teléfono} o venga a
  {dirección}.», sólo con la parte que tenga. Una hoja entregada antes, sin
  contacto guardado, DEBERÁ imprimir el de la sede (D-290 §4, §6; Project
  RED, «qué hacer si surge un problema»). Con la hoja entregada, `contact`
  DEBERÁ ser el entregado, y la respuesta DEBERÁ llevar esas frases ya
  compuestas (`contactLines`), las mismas del PDF.
- **AS-447** — La propuesta de AS-411 DEBERÁ pedirse con la instrucción
  `pi-3`, y el `ai_run` DEBERÁ llevar esa versión. La instrucción DEBERÁ
  pedir: en «avoid», acciones concretas para hacer en casa, con cuánto y
  cada cuánto si la fuente lo dice, y lo que se evita dicho como acción
  («No …»); palabras comunes y respetuosas, sin coloquialismos ni jerga sin
  explicar, de usted; una idea por línea, y fuera de los signos de alarma,
  de dos trozos de la fuente que dicen lo mismo, una sola frase con la
  versión más precisa que diga la fuente; en «warningSigns», el signo sin el
  verbo genérico («vuelva», «regrese», «consulte»), pero **conservando** a
  dónde ir y cuándo cuando la fuente lo dice —emergencias, hospital, de
  inmediato, 911, un plazo—, los signos que la fuente manda a emergencias
  juntos en una línea que lo diga, ninguno dejado fuera y ninguno unido a
  otro que difiera en umbral, plazo o lugar (revisión clínica: el arranque
  lleva el nivel de atención; G1, I1, I2). `pi-2`, sin estas tres últimas
  reglas, se midió una vez (SC-112). Las reglas de cita, cifras,
  medicamentos y marcadores de AS-411 a AS-414 NO DEBERÁN relajarse (D-290 §1–§4; CDC Clear Communication Index,
  «Specific directions» y «Common words»).
- **AS-448** — SI dos frases propuestas por AS-411 **de la misma sección**
  que pasan AS-412 a AS-414 dicen lo mismo sin contar mayúsculas, tildes ni
  signos —y con las mismas cifras: «1,5 litros» no es «15 litros»—, ENTONCES
  sólo la primera DEBERÁ proponerse, la repetida NO DEBERÁ contar en el
  máximo por sección y la propuesta DEBERÁ decir cuántas se quitaron así
  (`repeated`), aparte de `dropped`. Una frase igual en otra sección NO
  DEBERÁ quitarse. SI dos líneas de los signos de alarma de la hoja inicial
  de AS-407 son iguales con esa misma regla —también dentro del texto de una
  receta—, ENTONCES DEBERÁ quedar sólo la primera, en su orden; el texto de
  cada línea NO DEBERÁ cambiar (D-290 §3; revisión clínica: no se quita el
  «Acuda a emergencias si…» que escribió el médico).
- **AS-449** — SI una frase propuesta por AS-411 lleva, como palabra entera,
  una de la lista cerrada de coloquialismos («pis», «pipí», «popó», «caca»,
  «panza», «guata», «chichi», «potito»), ENTONCES la frase DEBERÁ proponerse
  igual, la propuesta DEBERÁ nombrar esas palabras (`colloquial`) para que el
  médico las cambie, y el log DEBERÁ registrar cuántas, sin la frase ni la
  palabra. NO DEBERÁ quitarse ni reescribirse: «No aguante las ganas de
  orinar» es una indicación útil y la cambia el médico (revisión clínica).
- **AS-450** _(solo servidor, fuera del verify)_ — El arnés
  (`pnpm eval:hoja-paciente`) DEBERÁ leer el set inventado de hojas
  (`eval/casos/hoja-paciente.json`) con la misma función que la ruta y
  contar, por sección: frases sin cita literal o con cifra sin cita (las
  quitadas por AS-412 y AS-413), coloquialismos de la lista de AS-449,
  repetidos de AS-448, signos de alarma que empiezan con verbo y frases en
  una sección que su caso marca como equivocada; **por línea de la receta**,
  las que la propuesta no cubre y las que mandan a emergencias y su signo ya
  no lo dice (revisión clínica I1, I2), antes de la red de AS-452 que las
  devuelve; guardar las frases de cada hoja en el resultado; e informar
  SC-112.
- **AS-451** _(solo interfaz)_ — La hoja en pantalla DEBERÁ titular las
  secciones como el PDF (AS-445) y mostrar bajo los signos de alarma las
  frases `contactLines` de AS-446, sin componerlas. Tras la propuesta, DEBERÁ
  decir cuántas frases repetidas se quitaron (AS-448), cuántas no cupieron y
  cuántos signos se devolvieron como los escribió el médico en la receta
  (AS-452), y qué palabras coloquiales conviene cambiar (AS-449), junto a las
  frases quitadas. Con la hoja guardada, DEBERÁ nombrar también las palabras
  coloquiales de su texto —el del médico o el copiado de la receta—
  (`colloquial` de AS-405 y AS-408; revisión clínica M3).
- **AS-452** — SI una línea de los signos de alarma de las recetas (como
  las parte AS-407) no queda entera en lo propuesto por AS-411 desde ella
  —en el texto de los signos que la citan, y de «Cuándo volver» sólo si no
  manda a emergencias— porque falta una palabra del signo (la misma palabra
  en otra forma cuenta: comparten sus cinco primeras letras; sin el verbo ni
  el sujeto; un coloquialismo de AS-449 cuenta sólo con su palabra formal),
  o falta tal cual una negación, un comparador o una cifra suya («no»,
  «ni», «sin», «más», «menos», «mayor», «menor», «<», «>»), o manda a
  emergencias, al hospital, de inmediato o al 911 y alguno de sus signos ya
  no lo dice, ENTONCES la propuesta DEBERÁ poner esa línea tal como la
  escribió el médico **en lugar de** los signos propuestos desde ella, o al
  final si no hubo ninguno, y decir cuántas (`addedSigns`): la propuesta
  sustituye la sección entera y un signo de la receta no DEBERÁ perderse ni
  cambiar de sentido en ella. Los signos de alarma NO DEBERÁN tener el
  máximo por sección de AS-411; lo que pasa las barreras y no cabe en las
  otras secciones DEBERÁ contarse aparte (`beyond`), no en `dropped`, y
  `colloquial` DEBERÁ mirar también las líneas devueltas (revisión clínica
  G1; segunda ronda I-1, I-2, I-3, M-1 a M-3).
- **AS-420** — CUANDO se desactive una cuenta que tiene huella, la base
  DEBERÁ borrar la huella **en la misma transacción** y dejar su entrada
  `DELETE` en la bitácora (`professional_voiceprint`, el dueño en
  `resource_id`), con quien desactivó en `user_id` cuando se sabe y la causa
  en `context_type`/`context_id` (`app_user` y la cuenta). Sin versión ni
  copia, como AS-312.
- **AS-421** — CUANDO alguien deje de tener `assistant:voiceprint` —porque se
  le revoca o borra la concesión de un rol, se le quita el permiso a su rol o
  se desactiva su rol—, la base DEBERÁ borrar su huella en la misma
  transacción, con su `DELETE` como en AS-420 (causa `user_role_grant` o
  `role`). Quien lo conserva por otra concesión activa DEBERÁ conservar su
  huella; y se pregunta al confirmar la transacción, así que volver a guardar
  el rol con el permiso o mover la concesión a otra sede NO DEBERÁ borrarla.
- **AS-422** — SI se intenta guardar o cambiar la huella de alguien que no
  tiene `assistant:voiceprint` vigente (cuenta activa, concesión sin revocar,
  rol activo con el permiso), ENTONCES la base DEBERÁ rechazarlo
  (`professional_voiceprint_requires_permission`, 422
  `ASSISTANT_VOICEPRINT_NOT_PERMITTED`). Registrar y retirar a la
  vez se ordenan: lo que quede es coherente con el permiso al terminar.
- **AS-423** — CUANDO se abra la escucha (AS-314), la huella NO DEBERÁ
  mandarse si su dueño no tiene `assistant:voiceprint` vigente en ese
  momento, aunque la fila exista.
- **AS-424** — SI la atención tiene su nota 002 firmada, ENTONCES corregir la
  etiqueta de una línea (AS-317, en la consulta o en la preparación) DEBERÁ
  responder 409 `ASSISTANT_TRANSCRIPT_SIGNED` sin cambiarla; leer la
  transcripción DEBERÁ seguir como antes. La condición va en la misma
  sentencia que cambia la etiqueta, y la base DEBERÁ rechazar cualquier
  cambio de etiqueta —también la corrección del modelo— con la 002 firmada
  (`transcript_segment_label_closes_with_signature`).
- **AS-425** _(solo interfaz)_ — Con la nota 002 firmada, la hoja de la
  transcripción y la escucha de la preparación DEBERÁN mostrar «Profesional» o
  «Paciente» como texto, **sin** ofrecer el cambio.
- **AS-426** _(retirado por AS-644, ADR-017, 03-12-2026)_ — CUANDO `clinica-ai` mande una frase sin `speaker` por dudosa
  (CAI-022), o corrija hacia atrás una línea a `speaker: null`, el sistema
  DEBERÁ guardarla **sin etiqueta** y con fuente `MODEL` —salvo las
  corregidas a mano (AS-316)—, avisar al canal y la pantalla DEBERÁ mostrarla
  como una línea sin etiqueta (AS-321); una corrección del modelo desde «sin
  etiqueta» a una etiqueta DEBERÁ aplicarse igual. Una línea oída sin huella
  (sin fuente) NO DEBERÁ tocarla el modelo, y la base NO DEBERÁ admitir una
  línea sin etiqueta con fuente `PROFESSIONAL`.

### 69. Los signos dichos en la consulta, propuestos en Signos (D-286, P1, P5)

- **AS-427** — CUANDO el profesional de la atención pida leer la consulta
  escuchada para Signos
  (`POST /v1/encounters/:id/assistant/consultation-vitals-reading`), con
  `assistant:use` y `vitals:write` en la sede de la atención, el asistente
  encendido allí y la atención admitiendo contenido, el sistema DEBERÁ leer
  la transcripción guardada de la **consulta** —nunca la de la preparación—
  y responder la propuesta con la forma de AS-245 (`values`, `unclear`,
  `doubtful`, `repeated`, `reader`, `upToMs`), cada valor con
  `voice` (AS-431) —sin las líneas de la transcripción, que la pantalla no
  usa y ya se leen por la escucha—, sin guardar nada en la toma (P1), en `no-store`, con el
  tope de 30 por minuto. SI quien pide no es el profesional de la atención,
  ENTONCES DEBERÁ responder 403 `ASSISTANT_NOT_ENCOUNTER_OWNER`; SI la
  atención no está a su alcance, 404 `ASSISTANT_ENCOUNTER_NOT_FOUND`; SI ya no
  admite contenido, 409 `ASSISTANT_ENCOUNTER_CLOSED`; SI el paciente no
  autorizó grabar, `ASSISTANT_RECORDING_NOT_AUTHORIZED` sin mandar nada; y SI
  no hay nada oído, `ASSISTANT_TRANSCRIPT_EMPTY`. `assistant:dictate-vitals`
  sin `assistant:use` NO DEBERÁ abrirla (D-247 §3, D-260 §1).
- **AS-428** — DONDE `ASSISTANT_CONSULTATION_VITALS` no sea `true`, la ruta
  de AS-427 DEBERÁ responder 404, como el interruptor (AS-026), sin leer la
  transcripción ni llamar a nadie: se enciende sólo tras SC-109 (D-286 §4).
- **AS-429** — Cada valor DEBERÁ pasar la barrera de AS-247 y los límites de
  B2 (AS-248): la frase está en la línea guardada, dice el número, el número
  es de ese signo, la unidad es la dicha; lo que no, NO DEBERÁ proponerse.
  Además, sólo DEBERÁ proponerse un valor **medido ahora a este paciente**:
  el modelo DEBERÁ decir de cada valor si es de ahora (`now`), de antes
  (`before`), de otra persona (`other-person`), una meta (`target`), una
  dosis (`dose`) u otro número (`other`), y sólo `now` DEBERÁ proponerse.
- **AS-430** — Una frase NO DEBERÁ dar ningún valor —ni propuesto, ni
  dudoso, ni repetido (AS-295, AS-365)—, la lea el modelo o las reglas, SI:
  (a) el modelo dice que la dijo el paciente o un acompañante; (b) el
  profesional la etiquetó «Paciente» a mano (AS-317); (c) el modelo dio en
  ella un valor que no es `now`; o (d) dice, como palabras enteras y
  comparadas sin tildes, algo de la lista cerrada de antes («la última vez»,
  «la vez pasada», «anterior», «antes», «en casa», «ayer», «tenía», «estaba»,
  «pesaba», «me tomé», «le tomaron»…), de otra persona («mi», «su» o «tu»
  seguido de un familiar), de una meta («tiene que», «debe», «meta», «menos
  de», «por debajo», «máximo», «lo normal»…) o de una dosis («mg»,
  «miligramos», «tableta», «gotas», «cada», «al día», «dosis»…); o (e) es
  una pregunta («¿Usted pesa 80 kilos?»). Justo después de una frase de la
  lista —contando hacia atrás por encima de las frases sin número, como
  «Bueno.»—, una frase DEBERÁ quedar fuera con ella salvo que nombre su
  signo o empiece por «usted», «ahora», «ahorita», «hoy», «aquí», «acá» o
  «en este momento» («Mi mamá tiene 150.» «Ella anda en 160» queda fuera;
  «Lo normal es 120 sobre 80.» «Usted tiene 124 sobre 82» no); y la que
  empieza corrigiendo («No, perdón, 160») DEBERÁ quedar fuera con ella
  aunque nombre el signo. La lista vive en `consultation-vitals.ts` y sólo
  se amplía. Antes de leerla, y sobre el texto **con tildes** (para que «le
  tomo» y «le tomé» no sean nunca «le tomó»), DEBERÁN apartarse sólo estas
  formas con que quien mide dice que mide ahora (D-286 §9): «le tomo», «ya
  le tomé», «le mido», «aquí/ahora/ahorita/hoy le sale» o «le salió», «le
  pongo el termómetro», «el termómetro/tensiómetro marca» y «N veces por
  minuto»; y «gramos» sólo detrás de «kilos con N». Todo lo demás sigue en
  la lista («le tomó», «le midió», «le dio», «le salió» sin ancla, «mi
  tensiómetro», «al nacer», «la vez que vino», «de su casa», «en las
  mañanas»), cada forma con su prueba de control.
- **AS-431** — Cada valor propuesto, dudoso o repetido DEBERÁ llevar quién
  lo dijo según la huella (`voice`): `PHYSICIAN` sólo cuando su línea lleva
  la etiqueta `PROFESSIONAL` puesta por la huella (fuente `MODEL`) de quien
  abrió la escucha, que es el profesional de la atención (AS-045); en
  cualquier otro caso —sin huella, etiquetada a mano, o `PATIENT`— `null`,
  sin deducirlo por lo dicho (D-286 §6). Una línea con una pregunta y otra
  frase, en cualquier orden («¿Cuánto pesa? Ochenta kilos.», «Peso 92 kilos.
  ¿Está bien, doctor?»), puede llevar dos voces: ninguna de sus frases
  DEBERÁ llevar la etiqueta de la línea.
  > **Falta esquema.** «Enfermería» y «Otro profesional» necesitan la huella
  > de esas personas en la escucha de la consulta; hoy sólo va la de quien la
  > abre (AS-314). Hasta entonces, sus valores van sin etiqueta.
  > Con `ASSISTANT_FINAL_TURNS_READING` (AS-596), la etiqueta sale de la voz
  > del turno definitivo: `professional` es `PROFESSIONAL` por la huella; las
  > palabras «no-se» y sin voz nunca son del profesional, y un turno no se
  > parte por llevar una pregunta.
- **AS-432** _(enmendado por AS-611: sin asistente, las reglas leen toda
  frase que AS-430 (b) y (d) no excluyen, con huella o sin ella)_ — SI el
  asistente está encendido para esto y no puede leer
  (plazo, seudonimizador, proveedor), ENTONCES NO DEBERÁ proponerse nada:
  las reglas no lo sustituyen, porque leen peor lo que no es de ahora
  (revisión del 18-10-2026). SI está apagado para esto
  —`ASSISTANT_CONSULTATION_VITALS_REMOTE` distinto de `true`, apagado de
  fábrica hasta medir SC-109 con el proveedor—, ENTONCES las reglas de AS-251 DEBERÁN leer **sólo** las frases que
  la huella etiquetó `PROFESSIONAL` (fuente `MODEL`) y que AS-430 (b) y (d)
  no excluyen; sin huella, la lectura por reglas NO DEBERÁ proponer nada
  (nadie sabe quién habló). El demostrador (AS-254) DEBERÁ responder por
  reglas simples, con todo valor de ahora.
  Con AS-439, esa lectura por reglas queda para el arnés y las pruebas: una
  instalación con la consulta encendida para Signos no arranca sin el modelo.
- **AS-433** — Nada de la lectura DEBERÁ guardarse ni llegar al log: el log
  lleva el lector y los recuentos, nunca una frase ni un valor (AS-252). Antes
  de que la conversación salga a un proveedor, DEBERÁ quedar en la bitácora
  `EXPORT` de `assistant_consultation_vitals_reading` con quién pidió
  (EN-122); y toda lectura —del modelo, de las reglas o de memoria— DEBERÁ
  dejar antes `READ` de `assistant_listening`, como leer la transcripción.
- **AS-434** — Si el mismo signo se dice con dos valores distintos en
  frases que AS-430 no excluye, sin la corrección de AS-440 —dos tomas, o
  dos personas—, el sistema DEBERÁ proponerlo como repetido (AS-365), con
  cada frase, su valor y quién la dijo (AS-431), y NO DEBERÁ elegir
  ninguno; una presión se juzga entera. Para elegir (AS-441) sólo DEBERÁN
  ofrecerse las frases a las que el modelo dio el signo como de ahora —nunca
  una que sólo leen las reglas—; con menos de dos, el signo se escribe a
  mano. Una presión tomada dos veces DEBERÁ ofrecerse toma por toma, con sus
  dos cifras, aunque una cifra se repita igual; y una cifra de la presión
  NO DEBERÁ proponerse sola mientras la otra quede sin entender o en
  disputa. CUANDO, tras un valor de
  ahora, la frase siguiente empieza corrigiendo —o con «no» y un número— y
  el modelo no dio ahí nada de ese signo, el sistema DEBERÁ contar el número
  corregido como dicho en ella; y SI no se puede saber cuál es («No, perdón,
  130» tras una presión entera, «No, perdón, esa es la de la vez pasada»,
  «No, yo le cuento 84»), o la corrección repite el mismo número («No,
  perdón, 90 es el pulso», «No, perdón, 88 tenía en la emergencia»),
  ENTONCES el signo —la presión entera— NO DEBERÁ proponerse: el primero
  nunca se propone solo. SI el
  modelo da como de ahora, dicho por un profesional, otro valor del mismo
  signo en una frase que AS-430 excluye, ENTONCES el signo NO DEBERÁ
  proponerse ni ofrecerse para elegir: queda entre los nombrados sin valor
  (`unclear`), y se escribe a mano.
- **AS-435** — La misma conversación leída otra vez sin nada nuevo dicho
  DEBERÁ responderse de memoria durante 10 minutos desde que se leyó, como la
  preparación, sin pagarla de nuevo; SI desde entonces cambió quién dijo una
  línea (AS-317), ENTONCES DEBERÁ leerse de nuevo.
- **AS-436** _(solo servidor, fuera del verify)_ — El arnés
  (`pnpm eval:signos-consulta`) DEBERÁ medir, con la misma función que la
  ruta, el set inventado de consultas con trampas —valores de antes, de un
  familiar, metas, dosis, dos valores del mismo signo y dos profesionales— y
  su reservado, escrito antes de medir y leído sólo en totales; y DEBERÁ
  informar SC-109 y SC-110.
- **AS-437** _(solo interfaz; retirado por D-291 y AS-456, 18-10-2026)_ — CUANDO se detenga la escucha de la consulta,
  la pantalla DEBERÁ pedir la lectura de AS-427 en paralelo a la nota, sin
  esperar por ella para «Firmar», y guardarla en la memoria de la página hasta
  que se abra Signos; SI falla o responde 404, ENTONCES Signos DEBERÁ quedar
  como estaba, sin aviso (AS-259). Sólo DEBERÁ valer la última parada: una
  respuesta anterior que llega tarde no la pisa, y una lectura posterior
  vacía o fallida DEBERÁ deshacer lo que la anterior propuso y nadie
  confirmó. Mientras haya una propuesta sin revisar, la
  pestaña Signos DEBERÁ llevar un punto.
- **AS-438** _(solo interfaz; retirado por D-291 y AS-456, 18-10-2026)_ — Al abrir Signos, la propuesta DEBERÁ llenar
  **sólo las casillas vacías**, punteada y con su frase y «Médico» cuando
  `voice` es `PHYSICIAN`, como la preparación (AS-257); en una casilla con
  valor —tecleado o ya guardado— NO DEBERÁ tocarla y, si el valor dicho es
  otro, DEBERÁ decir junto a ella «En la consulta se dijo N» con su frase. La
  presión es una toma: con una de sus dos casillas con valor, NO DEBERÁ
  proponerse ninguna. Un signo repetido (AS-434) NO DEBERÁ elegirse solo: su
  casilla queda vacía y se ofrece como dice AS-441.
  Con la toma ya guardada, DEBERÁ ofrecer «Revisar lo dicho en la consulta»,
  que abre «Corregir la toma» con la propuesta. Nada DEBERÁ guardarse sin
  «Guardar signos», que firma quien lo pulsa (EN-143).
- **AS-440** — CUANDO quien dijo un valor de ahora de un signo dice, en la
  misma frase o en la siguiente —el mismo papel y, además, la misma línea
  del reconocedor o la voz del médico por la huella en las dos (`PATIENT`
  de la huella sólo dice «otra voz»: sin huella del médico, dos líneas
  pueden ser dos personas, AS-434)—, una corrección («perdón», «disculpe»,
  «digo», «corrijo», «mejor dicho», «me equivoqué», «me confundí»,
  «corrección», «ah, no», o «no» seguido de uno de ellos o de un
  número; un «no» suelto, como «No, ahora la presión…», o un «espere» que
  sólo pide tiempo NO DEBERÁN contar)
  seguida de otro valor del mismo signo, el sistema DEBERÁ proponer sólo el
  último, citado con todo lo dicho
  desde el primero, y NO DEBERÁ ofrecer el primero como repetido; lo dé el
  modelo entero, sólo el primero o sólo el último. Una corrección de otra
  persona NO DEBERÁ contar como corrección (AS-434), y sin número NO
  DEBERÁ retirar nada («Disculpe, ¿me siento?» del paciente). Una frase que AS-430
  deja fuera NO DEBERÁ corregir nada ni corregirse hasta una propuesta.
  La palabra de corrección vale también para «Dictar» (AS-253).
- **AS-441** _(solo interfaz; retirado por D-291 y AS-456, 18-10-2026)_ — CUANDO la lectura de la consulta traiga un
  signo repetido (AS-434), Signos DEBERÁ dejar su casilla vacía y mostrar
  debajo cada frase con su valor y «Médico» cuando `voice` es `PHYSICIAN`,
  con «Usar N» en cada una; «Usar N» DEBERÁ dejar ese valor como propuesta
  con su frase, sin guardarlo hasta «Guardar signos». En una presión, «Usar
  N» de una frase DEBERÁ proponer las dos cifras de esa toma.
- **AS-439** _(solo servidor)_ — SI `ASSISTANT_CONSULTATION_VITALS` es
  `true` y la lectura no la hace el modelo medido —`ASSISTANT_CONSULTATION_VITALS_REMOTE`
  o `ASSISTANT_ALLOW_REMOTE` distintos de `true`, o sin
  `ASSISTANT_GEMINI_API_KEY`—, ENTONCES la API NO DEBERÁ arrancar, y DEBERÁ
  decir qué falta: las reglas solas de AS-432 NO DEBERÁN leer nunca los
  signos de la consulta en una instalación, porque en el segundo reservado
  mezclaron valores (D-286 §7). La lectura DEBERÁ hacerla **sólo** el
  proveedor medido en el reservado (Gemini, `CONSULTATION_VITALS_PROVIDERS`):
  SI no responde, ENTONCES NO DEBERÁ leer otro de la cadena, y no se propone
  nada (AS-432). Y el interruptor DEBERÁ quedar apagado donde no lee el
  asistente, aunque la guarda se saltara. El modo de demostración (AS-029),
  que no son las reglas y no sale de la máquina, sí arranca: lo usan los
  recorridos, y no admite producción ni claves.

### 70. Escuchar según la pestaña (D-291, P1)

- **AS-453** _(solo interfaz)_ — MIENTRAS la atención ofrezca la escucha de
  la consulta (AS-059) y no haya ninguna escucha abierta, el control de voz
  de la cabecera DEBERÁ decir **«Escuchar signos»** con la pestaña Signos
  abierta, la cuenta con `vitals:write` y el dictado ofrecido (AS-189,
  AS-196), y **«Escuchar consulta»** en cualquier otra pestaña o en Signos
  sin el dictado. Signos NO DEBERÁ mostrar «Dictar signos» ni otro control de
  voz propio (AS-373).
- **AS-454** _(solo interfaz; enmendado el 19-10-2026, D-291 §2)_ — CUANDO
  se pulse «Escuchar signos», la pantalla DEBERÁ abrir la **escucha de la
  preparación** de la atención (AS-256: el micrófono o el audio de prueba,
  con la transcripción guardada en el servidor) y mostrar la píldora de
  AS-374 con «Escuchando signos», el tiempo, «Cancelar» —que la detiene sin
  leer nada y descarta lo que oyó desde que se pulsó «Escuchar signos»
  (AS-461), también mientras se abre— y «Detener», sin pausa; al
  «Detener» DEBERÁ decir «Leyendo los signos…», pedir la lectura de la
  preparación (AS-257) y llenar Signos con cada valor propuesto, su marca y
  la frase de donde sale con quién la dijo, y el motivo (AS-249, AS-460),
  como la escucha de la preparación de la tarjeta. Signos DEBERÁ mostrar la
  transcripción guardada (sus líneas con quién habla y su hoja, AS-257), que
  sigue ahí al recargar; MIENTRAS «Escuchar signos» no escuche ni lea y haya
  algo oído, Signos DEBERÁ ofrecer **«Leer de nuevo»**, que lo lee y lo
  propone igual: lo que esperaba en la memoria de la página no sobrevive a
  una recarga, la transcripción sí (revisión clínica I3). Con la toma ya guardada, Signos DEBERÁ decir que hay
  signos por revisar con **«Revisar lo dictado»**, que abre «Corregir la
  toma» con la propuesta: nunca se abre sola (D-291 §4). SI el paciente no
  autorizó grabar, ENTONCES el control DEBERÁ pedir la autorización como
  «Escuchar consulta» (AS-174) antes de abrir el micrófono. SI la lectura
  falla, ENTONCES DEBERÁ decirlo en un aviso, sin dejar nada esperando. La
  píldora de la consulta DEBERÁ decir «Escuchando la consulta».
  > Enmienda (autor, 19-10-2026, D-291 §2): grabar como «Dictar» no guardaba
  > la transcripción, no decía quién habló ni de qué frase salía cada valor
  > —sólo «Se oyó»—. «Escuchar signos» vuelve a la escucha de la
  > preparación; el dictado de una vez (AS-180) queda sólo para «Dictar» de
  > la tarjeta donde no hay escucha.
  > Sin el motivo de consulta desde AS-467 (D-292 §1, 20-10-2026): se escribe una sola vez, en la Nota.
  > Con la escucha de la consulta ya iniciada, AS-468 (D-292 §3).
- **AS-455** _(solo interfaz)_ — MIENTRAS una escucha esté abierta —también
  la de la consulta en pausa—, cambiar de pestaña NO DEBERÁ cambiar su modo
  ni cerrarla: la píldora sigue diciendo cuál está en curso y «Detener» la
  termina como empezó, y nunca DEBERÁN estar abiertos los dos micrófonos
  (AS-373). Lo leído que llegue con otra pestaña abierta DEBERÁ esperar en
  la memoria de la página hasta abrir Signos, que mientras tanto lleva un
  punto, y un aviso DEBERÁ decir que hay signos por revisar en Signos. SI la
  lectura falla, ENTONCES DEBERÁ decirlo en un aviso, con cualquier
  pestaña abierta, sin llenar nada. Salir de la atención, que deje de admitir
  contenido nuevo o que la escucha deje de ofrecerse DEBERÁN soltar el
  micrófono sin leer nada y descartar lo leído que esperaba;
  descartar el borrador de Signos DEBERÁ descartar también la lectura en
  curso.
- **AS-456** _(solo interfaz)_ — Al detener la escucha de la consulta, la
  pantalla NO DEBERÁ pedir la lectura de signos de AS-427 ni mostrar en
  Signos nada de lo dicho en la consulta (D-291 §1): AS-437, AS-438 y AS-441
  quedan retirados.
- **AS-461** — CUANDO quien escucha la preparación mande `discard` por el
  canal (el «Cancelar» de AS-454), el sistema DEBERÁ detener la escucha
  —sin guardar lo que el reconocedor aún retiene— y borrar las líneas de la
  preparación oídas desde el comienzo de esa tanda (el último inicio tras
  una detención; una reanudación tras una pausa sigue la misma tanda), de
  modo que ninguna lectura posterior (AS-245) las tome; las de tandas
  anteriores y las de la consulta NO DEBERÁN tocarse. DEBERÁ responder
  `stopped` con `discarded: true` y dejar un `DELETE` en la bitácora
  (`assistant_preparation_listening`). SI no se sabe dónde empezó la tanda
  (la API se reinició), ENTONCES DEBERÁ sólo detenerla, no borrar nada y
  responder `discarded: false`. El canal de la consulta NO DEBERÁ
  descartar: responde `ASSISTANT_LISTENING_NOT_OPEN`.
  > Revisión clínica G1 (19-10-2026): sin esto, un «peso ochenta y dos»
  > cancelado volvía en la lectura siguiente, que lee toda la preparación.

### Los signos dictados, leídos por el asistente (E27)

- **AS-457** — CUANDO se dicten signos y el asistente pueda leerlos (AS-458),
  el sistema DEBERÁ leer lo transcrito con el lector de la preparación
  (AS-245 a AS-250: sólo lo que la frase copiada respalda), con esta única
  diferencia: un número cuya frase no nombra ningún signo se cree del campo
  que da el modelo sólo si la frase dice una expresión de ese campo de una
  lista cerrada («de máxima», «de mínima», «la alta», «la baja», «late»,
  «latiendo», «latidos», «pulsaciones», «fiebre», «grados», «oxigenación»,
  «oxígeno», «satura», «respira», «respirando», «respiración»,
  «respiraciones») y de ningún otro, y nada después lo
  retira en voz alta («no, perdón», «corrijo»). Las reglas de AS-181 DEBERÁN
  completar sólo los signos que el modelo no mencionó; un signo que los dos
  leen con valores distintos, o que el modelo nombró sin proponer, DEBERÁ
  quedar para escribirlo a mano; lo referido no se cree (AS-514) y el número
  va pegado a su expresión (AS-515); la presión DEBERÁ salir entera de una sola
  fuente y con la sistólica por encima de la diastólica. SI el modelo falla,
  no responde dentro del plazo de AS-251 (o del que le quede a la ruta) o su
  respuesta no vale, ENTONCES DEBERÁN leer sólo las reglas, sin error para
  quien dicta.
- **AS-458** — Lo dictado DEBERÁ salir hacia el proveedor sólo con
  `ASSISTANT_ALLOW_REMOTE` y `ASSISTANT_DICTATION_REMOTE` encendidos (o el
  proveedor falso), con la autorización de grabar del paciente (AS-169),
  seudonimizado (AS-025) y con su registro de exportación (EN-122); sin
  cualquiera de ellos, DEBERÁN leer las reglas. El registro de la aplicación
  DEBERÁ decir quién leyó (asistente o reglas) y cuántos valores, nunca un
  valor ni una frase (AS-184).

### 72. La ficha como contexto de la consulta (D-292 §4, P2, P5)

> Cambia D-249 §1 y la nota de AS-260 («la ficha registrada sigue sin ir al
> modelo»): el autor pidió el 20-10-2026 que la IA tenga lo registrado aunque
> el médico no lo lea en voz alta. Lo de la ficha va aparte de la
> conversación, con su propio marcador, y nunca cuenta como dicho.

- **AS-470** — El borrador de la nota (AS-086) DEBERÁ recibir, después de la
  conversación y entre `<ficha>` y `</ficha>`, cada dato registrado con su
  marcador (`[F1]`, `[F2]`…): los signos vitales guardados de esta atención
  con sus unidades, las alergias activas con su reacción —o «Sin alergias
  conocidas» si la ficha lo afirma y no tiene ninguna—, los antecedentes
  vigentes —los 15 más recientes, del más antiguo al más reciente (revisión
  clínica M1, M2)— y los diagnósticos definitivos de las atenciones
  anteriores de la misma sede (código, nombre del catálogo y en cuántas
  atenciones; un presuntivo no va, I4); seudonimizado junto
  con la conversación (AS-025), en el mismo pedido y con el mismo `EXPORT`
  (AS-095); y las marcas de la ficha DEBERÁN romperse si un registro las dice,
  como las de la conversación.
  > La fecha de los diagnósticos anteriores no va: con la de hoy, delataría
  > el desplazamiento (AS-091). La sede, por la misma razón que la historia
  > (EN-121): el borrador se escribe a nombre del profesional, sin sus sedes.
- **AS-471** _(enmendado el 20-10-2026 tras la segunda revisión clínica)_ —
  Lo registrado en la ficha DEBERÁ ir al borrador sólo como contexto: la
  instrucción (`c2-draft-7`) DEBERÁ decir que no se escriba en la nota nada
  que sólo esté en la ficha, que los signos guardados no se repiten (van en
  Signos y en el 002) y que ninguna frase cite un marcador de la ficha. El
  sistema NO DEBERÁ escribir en la nota ninguna frase propia con los signos
  guardados ni rehacerla al ver o aceptar el borrador.
  > Decisión de la principal (D-292 §4): la frase de signos generada por el
  > servidor, los conflictos entre lo dicho y lo guardado y «Usar esta» se
  > retiraron: los signos ya salen en el 002 desde Signos. Si la nota debe
  > mencionar los diagnósticos anteriores queda en D-292 §4 bis.
- **AS-472** _(enmendado el 20-10-2026)_ — Lo registrado en la ficha NUNCA
  DEBERÁ guardarse como dicho en la consulta: SI una frase del borrador cita
  un marcador de la ficha (`F1`…), ENTONCES DEBERÁ descartarse; y SI una
  frase citada a una línea, con la ficha enviada, dice algo de la ficha que
  esa línea no dice, ENTONCES DEBERÁ guardarse entera como «Nadie lo dijo»
  (ni sustituida ni borrada). Cuenta como de la ficha: un signo vital cuyo
  valor la línea no mide para el mismo signo —signo por signo, con las
  unidades convertidas (cm y m, kg y lb); también hemoglobina, «índice de
  masa corporal» y la PA con guion; un porcentaje sólo es saturación si lo
  dice—; con signos en la ficha, un calificativo de signo («afebril»,
  «normotenso», «eupneico», «taquicárdico»…), «signos vitales …» o «presión
  arterial normal»; de las alergias, sus sustancias, «alergia»,
  «hipersensibilidad», «reacción adversa» y RAM o NAMC como palabra entera;
  de los antecedentes y los diagnósticos anteriores, cada palabra con
  significado por su raíz (sin las vacías: «antecedente», «tipo», «madre»,
  «arterial»…), con las abreviaturas escritas (HTA, DM/DM2, IRC/ERC, EPOC,
  ICC, ACV) y «presión arterial elevada/alta», y el código CIE-10 por su
  categoría; y una frase que empieza por «Signos registrados…». La línea
  siguiente cuenta sólo si continúa la frase cortada: la citada no acaba en
  punto y la siguiente empieza en minúscula. Las cifras dichas sólo en
  palabras no se leen: la frase queda sin respaldo. El registro DEBERÁ
  contar, sin texto, las frases descartadas por citar la ficha
  (`assistant_draft_cited_chart`).
  > Enmendado por AS-499 (D-293): la frase que cita la ficha ya no se
  > descarta: se propone en ámbar, «Solo lo dice la ficha»; el registro la
  > sigue contando.
- **AS-473** — «Podría preguntar» (AS-119) DEBERÁ recibir lo registrado en la
  ficha como AS-470, seudonimizado con la conversación y la nota, y NO
  DEBERÁ preguntar lo que la ficha ya tiene (antecedentes, diagnósticos,
  signos), salvo para confirmar un cambio que la conversación sugiere; las
  instrucción DEBERÁ admitir que proponga confirmar las alergias
  registradas si la conversación no lo hizo, sobre todo antes de recetar
  (revisión clínica I3: la ficha va sin fecha); una pregunta con el marcador de la ficha y no de una línea DEBERÁ
  descartarse (AS-120); y la huella de la revisión (AS-123) DEBERÁ incluir lo
  que se mandó de la ficha, de modo que un cambio en la ficha pida otra.
- **AS-474** — La lectura de los problemas (AS-028) DEBERÁ recibir los
  diagnósticos anteriores **definitivos** de la ficha (AS-470; un presuntivo
  no va), seudonimizados con la nota, con la instrucción de nombrar con el
  nombre de la ficha el problema que es uno de ellos sólo si la nota no da
  más detalle (tipo, complicación, lado, descompensación); entre los códigos
  de un problema, el de un diagnóstico anterior DEBERÁ ir primero —después
  del que el médico nombró por su título (AS-369)— y DEBERÁ añadirse si el
  problema se llama como él y el modelo no lo dio; SI entre los ofrecidos hay
  otro código de su misma categoría, ENTONCES NO DEBERÁ ni adelantarse ni
  añadirse (revisión clínica I4: «diabetes tipo 2 descompensada con
  cetoacidosis» con E11.9 en la ficha propone E11.1 primero). La frase de
  cada problema sigue siendo de la nota (AS-028): una de la ficha se
  descarta.
  > Con AS-463 (`fix/consulta-lucia`), que propone «Subsecuente» cuando el
  > código ya está en la ficha.
- **AS-475** — SI la ficha no tiene ninguno de esos datos, ENTONCES el texto
  que se manda al modelo en el borrador, las preguntas y los problemas DEBERÁ
  ser byte a byte el de antes de AS-470, y la barrera de AS-472 NO DEBERÁ
  actuar; y el arnés del borrador DEBERÁ medir
  con y sin ficha (`--con-ficha`) sobre casos inventados.

---

### 71. Lo que enseñó la consulta de prueba del 20-10-2026 (D-292, P1, P5)

- **AS-462** _(enmienda AS-297)_ — La impresión diagnóstica DEBERÁ creerse
  si cada palabra de cinco letras o más está, **como palabra entera** (no
  dentro de otra: «inestable» no es «estable»), en la línea citada **o en la
  siguiente cuando el reconocedor cortó la oración allí** (la citada termina
  sin punto y la siguiente empieza en minúscula), nunca más allá. SI falta
  alguna, o SI en el **tramo** de la impresión —desde el último reinicio del
  resumen antes de su primera palabra («le resumo», «en resumen»,
  «entonces», «impresión», «diagnóstico», un «.» o un «;») hasta el fin de
  la oración— hay CUALQUIER señal de negación o duda («no», «ni», «sin»,
  «descart…», «nada», «tampoco», «nunca», «parece», «creo», «impresiona»,
  «probable», «posible», «sospech…», «quizá», «tal vez»; salvo el «no
  espere», «no deje», «no olvide» de un signo de alarma), ENTONCES DEBERÁ
  marcarse «Nadie lo dijo» como en AS-297.

  > **Conservadora a propósito** (cuarta revisión, decisión de la
  > principal): falla hacia el ámbar visible, que el médico confirma, nunca
  > hacia creer. Una impresión sana con un «no» de la misma oración y sin
  > reinicio entre medias («…no tiene palpitaciones ni temblor y su
  > hipotiroidismo está estable»), o tras dos puntos («No hay duda:
  > hipotiroidismo»), queda en ámbar.
  > Límite conocido (segunda revisión): una línea siguiente en minúscula
  > que dice el paciente («diabetes también tengo doctor») se une a la
  > citada; la transcripción no dice quién habla y no hay una regla segura.
  > Revisión clínica (20-10-2026): por subcadena y con cualquier línea
  > siguiente se creían «hipotiroidismo / está inestable» como «estable» y
  > «hipotiroidismo.» / «Paciente: … también tengo diabetes» como dos
  > impresiones.
  > El reconocedor corta por silencios: «…le resumo entonces hipotiroidismo»
  > / «estable». Sin la línea siguiente, la impresión se quitaba y la
  > codificación tomaba el motivo (E07.9 en vez de la enfermedad dicha).

- **AS-463** (D-292 §2; revisión clínica del 20-10-2026) — CUANDO se
  muestre un diagnóstico propuesto, el sistema DEBERÁ proponerlo con
  condición «Subsecuente» (`occurrence: SUBSEQUENT`) SÓLO SI la nota
  presenta **esa** enfermedad como ya conocida: en su propio tramo de la
  frase —la cláusula que la nombra, cortada en comas, «y» y puntos— con el
  calificativo pegado a ella («hipotiroidismo estable», «bien controlada»,
  «seguimiento de diabetes», «control de la hipertensión», «sigue con…»), o
  un motivo de consulta que es el control de ella **por su nombre**
  («Control de hipotiroidismo»). NO DEBERÁN contar las palabras genéricas
  del motivo («paciente», «acude», «control», «presión», «arterial»,
  «embarazo»…), una raíz compartida («tiroides» no es «nódulo tiroideo»),
  un calificativo de otra cláusula («hipotiroidismo estable y cistitis
  aguda», «Neumonía…, paciente estable»), «control del dolor»,
  «seguimiento en 3 días», un «no controlada», una enfermedad dicha nueva
  («recién diagnosticada», «nuevo») ni un problema agudo aunque se diga
  estable o controlado («aguda», «leve», «crisis», «episodio»,
  «exacerbación»); del motivo sólo cuenta la primera enfermedad del
  control («Control de diabetes y dolor de garganta» no es el control de la
  garganta). Si no, `null`. La pantalla DEBERÁ
  preguntar siempre a la ficha (EN-184), que es la señal fuerte: con el
  código en un diagnóstico anterior, «Subsecuente»; si la ficha dice
  «Primera vez» y la nota presenta un control, «Subsecuente» (D-292 §2: la
  nota puede proponerlo aunque la ficha no lo tenga; el choque con
  EN-184/RDACAA lo registra la principal en DECISIONES-PENDIENTES); si
  tampoco, «Primera vez». Antes del toque, la
  tarjeta DEBERÁ decir «Subsecuente — cámbielo si es nuevo». El médico
  DEBERÁ poder cambiarlo (EN-215).

  > Por diagnóstico y no por consulta, como lo cuenta el RDACAA
  > (`DiagnosisOccurrence` en el esquema): una cistitis encontrada en el
  > control de la tiroides es de primera vez. Ante la duda, «Primera vez».

- **AS-464** _(revisión clínica del 20-10-2026)_ — «Podría preguntar» NO
  DEBERÁ proponer una pregunta que el médico ya hizo en la conversación,
  aunque no se oiga la respuesta: el modelo DEBERÁ recibirlo como regla
  (`c3-questions-2`) y el sistema DEBERÁ descartar, además, la pregunta
  propuesta que **no pide nada nuevo**: **todas** sus palabras con contenido
  (AS-276, el criterio de `sameWords`), comparadas por sus cinco primeras
  letras y con una lista cerrada de sinónimos legos («azúcar»/«diabetes»,
  «toma»/«consume», «bebidas»/«alcohol»), están en una pregunta de la
  transcripción. «otro/otra» cuenta como palabra con contenido (pide algo
  más) y las palabras de raíz ambigua se comparan enteras («médico» no es
  «medicamento»). Una pregunta de la transcripción DEBERÁ ser su línea
  hasta el último «?» (entera con un «¿» sin cerrar), más la siguiente
  hasta su último «?» sólo cuando el reconocedor la cortó allí (empieza en
  minúscula, **lleva «¿» o «?»** y no es una respuesta: «sí…», «no…», «que
  yo sepa…»; segunda revisión). Las
  preguntas sobre **alergias** y **embarazo** NUNCA DEBERÁN filtrarse (a qué
  medicamento, una que preguntó el paciente, confirmar lo de la ficha).

  > En la consulta de prueba, «¿Fuma o toma alcohol?» y «¿Y en su familia…?»
  > se preguntaron, el reconocedor perdió las respuestas cortas y el
  > asistente las volvió a proponer. La revisión clínica mostró que comparar
  > la mitad de las palabras suprimía preguntas necesarias («¿…se le va al
  > brazo?», «¿A qué medicamento es alérgico?»).

- **AS-465** — Al volver a pedir exámenes, SI la lectura no propone ninguno
  nuevo y quedan propuestas sin decidir a la vista, ENTONCES el aviso DEBERÁ
  decir «Los exámenes pedidos ya están propuestos arriba», no «El asistente
  no encontró exámenes pedidos con su frase» (que queda para cuando no hay
  ninguna). Y la barrera de AS-103 NO DEBERÁ tener por «para después» un
  examen pedido hoy para hacerse **antes de** la próxima visita («…para
  realizarse unos días antes de la próxima cita», «antes del próximo
  control») **cuando la oración lo pide** («se solicita», «realizarse»,
  «hacerse»); «en la próxima cita» y «en el próximo control» siguen
  descartándose (revisión G1), y también lo que se deja para después
  —«veremos si», «se valorará», «según evolución», «si reaparece»— dicho en
  cualquier parte de la oración, salvo que la **cláusula del examen** lo
  pida hoy («Tomografía de tórax, se valorará según evolución» se
  descarta): «Se solicita urocultivo, se
  valorará con el resultado» lo pide hoy; en «Se solicita biometría
  hemática; se valorará tomografía según evolución» pasa la biometría y no
  la tomografía (revisiones clínicas del 20-10-2026).

  > En la consulta de prueba el aviso no venía de un examen ya propuesto: la
  > barrera descartaba la frase de la TSH por «próxima cita», y el médico
  > leyó «no encontró» como «no se escuchó».

- **AS-466** — CUANDO se proponga la receta (AS-063), la misma lectura
  (`d2-lines-5`) DEBERÁ proponer además «Signos de alarma» y
  «Recomendaciones no farmacológicas» (PR-038) con las frases que la nota
  escribe —copiadas por el modelo y creídas sólo si están en la nota como
  palabras enteras y no negadas (AS-247: sólo lo respaldado)—: el texto
  propuesto DEBERÁ ser la **oración completa del plan** (o de una sección
  propia de la plantilla cuyo título diga indicaciones, signos de alarma o
  recomendaciones; nunca de la anamnesis, que puede decir las mismas
  palabras antes) que contiene cada frase —un signo de alarma recortado
  nunca se propone como completo; una frase copiada como bloque de varias
  oraciones cuenta oración por oración—, nunca una redacción del modelo, y
  cada una DEBERÁ llevar esa oración y su sección. Cómo tomar un
  medicamento (en ayunas, con agua, antes del desayuno) NO DEBERÁ
  proponerse como recomendación cuando su oración es la de una línea de la
  receta: va en la línea (regla del prompt y barrera del código; revisión
  clínica, mientras el autor no decida otra cosa); otra recomendación dicha
  en esa oración («reposo relativo y abundantes líquidos», «no cargar
  peso») DEBERÁ proponerse como su propio tramo entre comas —por palabras
  enteras, desde la cláusula donde termina el consejo hacia atrás, nunca
  la primera cláusula (la del medicamento) ni un tramo con una cifra y su
  unidad (mg, ml, horas, días)—, y un signo de alarma en esa oración es la
  condición de la línea y no se propone. En cualquier sección, una
  oración con una dosis de medicamento (cifra con mg, mcg, g, ml o UI, o
  gotas, tabletas, cápsulas, cucharadas…: «Tomar 20 gotas de paracetamol»)
  NO DEBERÁ proponerse como recomendación (cuarta revisión). SIN
  frase, el campo NO DEBERÁ proponerse y queda vacío. Cada campo DEBERÁ
  guardarse como una propuesta propia (`prescription-advice`, AS-020) que
  el médico acepta —pasa al borrador de la receta y, guardada, se enlaza
  leyendo lo que la receta dice en ese campo: «tal cual» o «con cambios» lo
  decide el sistema (AS-022)—, edita o descarta (AS-075). Una receta que
  dejó vacío el campo, o de otra atención, NO DEBERÁ enlazarse
  (`SUGGESTION_PRESCRIPTION_MISMATCH`). Una frase va una sola vez, y como
  signo de alarma antes que como recomendación.

  > En la consulta de prueba el médico dijo los signos de alarma y cómo
  > tomar la pastilla, y los dos campos quedaron para escribirlos a mano.

- **AS-467** (D-292 §1) — La lectura de la preparación
  (`b3-preparation-6`) y la de los signos dictados NO DEBERÁN pedir al
  modelo el motivo de consulta ni proponerlo: la respuesta NO DEBERÁ llevar
  `complaint`, aunque el modelo lo dé; tampoco el lector de demostración.
  Signos NO DEBERÁ mostrar la casilla «Motivo de consulta» ni guardarla, y
  «Escuchar signos» NO DEBERÁ llenarla. El motivo ya guardado en una toma
  (`presenting_complaint`, EN-163) DEBERÁ seguir viéndose de solo lectura en
  la toma guardada y en su historial. El motivo se escribe una sola vez, en
  la Nota, y la historia (AS-205) DEBERÁ leer de allí el motivo de cada
  visita.

  > Retira AS-249, AS-281, AS-282, AS-283, AS-285, AS-286, AS-294 y
  > AS-460, y la parte del motivo de AS-246, AS-254, AS-284, AS-301,
  > AS-454 y SC-101. Las pruebas que los citan afirman ahora que el motivo
  > no se propone.

- **AS-468** _(solo interfaz; D-292 §3, enmienda AS-454)_ — CUANDO se
  pulse «Escuchar signos» en una atención cuya escucha de la consulta ya se
  inició (hay sesión de la consulta, aunque esté detenida: el servidor ya no
  admite la de la preparación, AS-240), la pantalla DEBERÁ grabar con el
  dictado de una vez (AS-180, leído por el asistente según AS-457) en vez
  de abrir la escucha de la preparación, por la misma píldora («Escuchando
  signos», el tiempo, «Cancelar» que suelta el micrófono sin mandar nada y
  «Detener» que manda lo grabado y dice «Leyendo los signos…»), y NO
  DEBERÁ mostrar el aviso de bloqueo de la preparación. Lo leído DEBERÁ
  llegar a Signos como lo de la escucha (AS-455). Sin escucha de la
  consulta, como AS-454.

  > D-292 §3 (autor, 20-10-2026): «un botón para cada cosa». Construido con
  > la recomendación; pendiente de confirmar.

- **AS-469** _(solo interfaz)_ — MIENTRAS una escucha (la de la consulta o
  la de la preparación) o un dictado capture, la pantalla DEBERÁ pedir que
  el dispositivo no apague la pantalla (Screen Wake Lock,
  `navigator.wakeLock.request('screen')`), soltarlo al pausar, detener,
  cancelar o salir, y volver a pedirlo cuando la página vuelva a primer
  plano (`visibilitychange`) si sigue capturando. Sin soporte del navegador,
  o si lo niega, NO DEBERÁ dar error. CUANDO la escucha se pause por perder
  el micrófono o la conexión después de que la página quedó oculta, el
  aviso DEBERÁ decir «En pausa: la pantalla se apagó o cambió de
  aplicación. Pulse Reanudar»; vuelta la página a la vista, a los tres
  segundos se olvida que estuvo oculta. Un bloqueo que llega después de
  salir DEBERÁ soltarse en cuanto llega (revisión clínica del 20-10-2026).
  > Pregunta del autor (20-10-2026): «si se está grabando desde el teléfono,
  > ¿el teléfono se apaga?». Lo ya oído queda en el servidor; esto evita la
  > pausa y, si ocurre, dice qué hacer.

### 73. La IA de la consulta, validada de punta a punta (23-10-2026, P1, P2, P5)

> Dos consultas de prueba con Lucía Lucía Andrade (22-10-2026): la receta
> salió sin la levotiroxina, Exámenes dijo «Sin exámenes nuevos» con la TSH
> pedida y el motivo quedó vacío porque el reconocedor perdió la respuesta
> de la paciente. Plan `fix/ia-consulta-completa`.

- **AS-476** _(enmienda AS-063; reescrito tras cuatro rondas de revisión
  clínica)_ — SI la frase que el modelo copió para una línea de la receta
  abarca más de una oración de la nota, ENTONCES el sistema DEBERÁ creerla
  por la oración que nombra el medicamento SOLO SI cada otra oración de la
  copia es ENTERA una de una lista cerrada de cómo se toma o de que sigue
  —sin cifra, sin otro medicamento, sin condición: «Tomar solo
  paracetamol», «Tomar cada 12 horas» y «Tomar en caso de fiebre» no lo
  son— («Tratamiento
  continuo sin suspender.», «Tomar con comida.», «En ayunas.», «No la
  suspenda.», «No olvidar la levotiroxina.») y ninguna oración de la copia
  dice algo negativo (una negación, «suspend…», «retir…», «cancel…»,
  «dej…», «descart…», «olvid…», «evit…», «mejor», «ese/esa», «nunca»,
  «nada», o las de AS-063); si no, NO DEBERÁ proponerse, como antes. Cada
  campo DEBERÁ respaldarlo esa oración (AS-063 G2). Una copia de varias
  oraciones para un **problema** o un **examen** sigue sin respaldar nada.
  «sin suspender», «no la suspenda», «sin interrumpir», «no deje de tomar»,
  «no olvide», «nunca suspender», «no se debe suspender» y «sin falta» NO
  DEBERÁN contar como negación (no si sigue «ni»: «no suspenda ni tome…»).
  Además, en la oración del medicamento o del problema DEBERÁ contar la
  negación de su cláusula, antes de su nombre o justo después de él (tras
  cifras y unidades: «ibuprofeno 400 mg no», «neumonía … descartada»); una
  coma corta la cláusula solo tras una subordinada («Si no mejora,
  paracetamol…», «Por alergia a penicilina, azitromicina…») o tras una
  negación que ya tiene su objeto; los dos puntos no la cortan («Suspender:
  ibuprofeno…»), y una negación que quedó colgando la sigue gobernando («Se
  descarta, por clínica, neumonía»). Esto solo puede quitar propuestas
  respecto de la regla de AS-028/AS-063, nunca añadirlas. Y la receta NO
  DEBERÁ proponer una línea cuya oración diga cualquier palabra de
  retirada o negación («Ibuprofeno: se suspende.», «…, pero lo
  suspendemos.», «…, contraindicado.», «Si no mejora, paracetamol…»),
  aunque sea de otra cláusula: conservador, el médico la escribe (ronda
  final).

  > En la consulta, el modelo copió «Levotiroxina 50 mcg tabletas, una
  > tableta al día … antes del desayuno. Tratamiento continuo sin
  > suspender.»: ninguna oración tenía las dos y la línea se perdía entera.
  > Las revisiones mostraron que cualquier regla abierta («creer salvo que
  > otra oración retire») dejaba pasar retiradas dichas de otro modo
  > («Contraindicado por su gastritis», «Cambiamos a paracetamol»): por eso
  > la lista es cerrada y falla hacia no proponer.

- **AS-477** _(enmienda AS-465)_ — La barrera de AS-103 NO DEBERÁ tener por
  examen previo ni por «para después» el que la oración pide hoy para
  hacerse **previo a** la cita, la consulta o el control («Se solicita
  examen de sangre TSH de control previo a la cita»), como «antes de la
  próxima cita»; «TSH previa normal», «trae TSH previa» y «en la próxima
  cita» siguen descartándose. «previo a / antes de la cita» solo cuenta
  como pedido de hoy en una cláusula que pide el examen y no tiene negación
  ni resultado: «Se solicita TSH y no se repite la glucosa previa a la
  cita», «…, la TSH previa a la consulta salió alta» y «…, el hemograma
  previo a la cita estaba normal» no piden ese examen (ronda final, G3).

- **AS-478** — La semilla de facturación DEBERÁ dar ficha de examen
  (`service_exam`) y determinaciones a todo servicio de laboratorio o imagen
  que siembra —también LAB-TSH, LAB-HBA1C, LAB-PERFIL-LIPIDICO, LAB-QUIMICA,
  LAB-COPROPARASITARIO, IMG-RX-SIMPLE e IMG-ECO-OBSTETRICA—, de modo que
  todos sean ordenables y el asistente pueda ofrecerlos. Una prueba DEBERÁ
  fallar si un servicio de laboratorio o imagen sembrado no tiene su
  examen. `pnpm db:seed:exams` DEBERÁ sembrar solo las determinaciones y las
  fichas de examen, con la misma regla de la semilla (se crea lo que falta,
  nada se sobreescribe), sin tocar impuestos, pagadores, prestaciones ni
  precios. Las determinaciones nuevas NO DEBERÁN llevar rangos de
  referencia ni código LOINC ni MSP inventados: los pone el laboratorio.
  `db:seed:exams` NO DEBERÁ añadir determinaciones a un examen que ya
  existía, ni reponer su código MSP, ni crear rangos (revisiones G5, M3,
  M4); omite y nombra el servicio que la base no tiene o que la clínica
  renombró; y solo crea las determinaciones de los exámenes que crea. El
  perfil lipídico pide 12 h de ayuno y la química 8 h (fixture de
  desarrollo); una ficha sembrada antes sin ayuno y con la preparación
  genérica, nunca editada, se pone al día en su sitio (ronda final, M3).

- **AS-479** _(solo interfaz; enmienda AS-107 y AS-465)_ — CUANDO una
  lectura de Exámenes no proponga ninguno nuevo, el aviso DEBERÁ decir lo
  que pasó: con exámenes oídos que no quedaron respaldados (`dropped`: la
  nota no los pide hoy, los niega o no dice esa frase), «El asistente oyó
  exámenes, pero la nota no los pide para hoy o no los respalda. Revise el
  plan de la nota.»; con propuestas sin decidir a la vista, la de AS-465; y
  «El asistente no encontró exámenes pedidos con su frase» solo cuando no
  oyó ninguno. Y CUANDO la lectura proponga exámenes que el catálogo no
  tiene, el aviso DEBERÁ decirlo aparte: «Se oyó «TSH», pero no está en el
  catálogo de la clínica: pídalo usted si lo tiene con otro nombre.»
  (ronda final, M4). Una línea sin candidatos DEBERÁ decir que el examen no está
  en el catálogo de la sede.

- **AS-480** _(enmienda AS-086, AS-470 y D-292 §1)_ — El borrador de la
  nota DEBERÁ recibir, después de la conversación y antes de la ficha,
  entre `<preparacion>` y `</preparacion>`, lo oído en la escucha de la
  preparación (Signos) de la misma atención, cada línea con su marcador
  (`[P1]`, `[P2]`…), seudonimizado con la conversación; sin escucha de la
  preparación, el texto DEBERÁ ser el de antes. La instrucción
  (`c2-draft-8`) DEBERÁ decir que eso solo sirve para el motivo de consulta
  —en tercera persona, «Control de la tiroides»— cuando la conversación no
  dice otro, y que los signos de allí no se escriben. Una frase que cita un
  marcador `P` DEBERÁ conservarse solo en «Motivo de consulta»
  (`motivoConsulta`), marcada como oída en Signos (`heardIn: preparation`,
  sin minuto de la conversación); en otra sección DEBERÁ descartarse
  (enmendado por AS-499: en ámbar, «oída en Signos»); y
  DEBERÁ ser «Nadie lo dijo» si lleva una cifra —también en palabras:
  «ciento doce sobre setenta»—, si alguna de sus palabras de cinco letras o
  más (salvo «control», «consulta», «chequeo»…) no está en su línea, o si
  dice algo que solo la ficha dice (AS-472) (revisiones del 23-10-2026).

- **AS-481** _(enmienda AS-036 y AS-466)_ — Las líneas y los campos libres
  de la receta que se muestran DEBERÁN ser de la misma lectura: la última
  que guardó alguno de ellos. Una lectura nueva reemplaza en pantalla lo no
  decidido de la anterior; lo anterior queda en la tabla (AS-036).
  Confirmar, enlazar y guardar los campos DEBERÁN usar esa misma lectura:
  una línea que la pantalla ya no muestra no se confirma (revisión G4).
  Lo ya decidido (aceptado, aceptado con cambios) de lecturas anteriores
  DEBERÁ seguir a la vista, y la lectura nueva NO DEBERÁ volver a proponer
  ese medicamento ni ese campo mientras su receta siga viva (ronda
  final, M1).

- **AS-482** _(arnés, enmienda AS-330)_ — La corrida de libretos con
  `--set-libretos guiones` DEBERÁ medir los nueve guiones de demostración de
  `clinica-docs/evaluacion/kit/demo/` (L02, L03, L04, L08, L10, L11, L12,
  L13, L16), cada uno limpio —el diálogo del guion— y ruidoso —respuestas
  perdidas, frases partidas y palabras mal oídas («TCH», «legotiroxina»,
  «50 gramos»)—, con lo esperado de su lista «Después de escuchar»; y el
  borrador del arnés DEBERÁ recibir la preparación como el producto
  (AS-480). `--sin-juez` DEBERÁ correr sin juez y dejar los hechos sin
  puntuar.

- **AS-483** _(enmienda AS-462)_ — En el tramo de la impresión, «no»
  seguido de «controlada» o «compensada» (y sus formas) NO DEBERÁ contar
  como negación: es el estado que la impresión nombra («hipertensión
  arterial no controlada»); cualquier otro «no» y las demás señales siguen
  dudándola. Los dos puntos NO DEBERÁN cortar el tramo: «Neumonía: hay que
  descartarla» y «dermatitis de contacto: … lo más probable es que sea el
  detergente» siguen en ámbar (revisiones del 23-10-2026: cortar en los dos
  puntos dejaba pasar lo descartado).

  > En la validación con los guiones (23-10-2026), L03 y L04 dejaban en
  > ámbar la impresión «no controlada» que el médico dijo bien. L10 queda
  > en ámbar, aceptado.

- **AS-484** _(enmienda AS-466; acotado tras las revisiones)_ — NO DEBERÁ
  proponerse como «Recomendaciones no farmacológicas» una oración que pide
  un examen («se solicita», «solicito», «examen», «laboratorio»), habla del
  certificado o fija la próxima visita («Control en 3 meses», «control a
  las 72 horas», «control con los resultados», «control si…», «la próxima
  cita»); el control que hace el propio paciente («control en casa de la
  presión») sigue siendo recomendación. Los «Signos de alarma» NO DEBERÁN
  filtrarse por esta regla: cada filtro probado perdía signos reales
  («Con fiebre…, no espere al control en 3 días, venga al hospital»).

- **AS-485** _(enmienda AS-389)_ — Una respuesta que dice «ninguno»,
  «ninguna» o «nada» («No, a ninguno.») DEBERÁ respaldar «Sin alergias
  conocidas» cuando la última pregunta de la línea anterior es la general
  sobre alergias, aunque el médico añada después de ella, sin preguntar,
  cuáles le preocupan («Se lo pregunto especialmente por la penicilina»); un
  «No.» a secas tras eso sigue sin respaldarlo, y tampoco si después vino
  otra pregunta. Y lo dicho después que vuelve a negar todas las alergias
  («…y no es alérgico a ningún medicamento») NO DEBERÁ retirarla, salvo que
  esa oración la acote o nombre una reacción («…, solo a la penicilina»,
  «pero la amoxicilina le dio ronchas»).

  > Guion L02 (23-10-2026): el resumen del médico retiraba el «No, a
  > ninguno» del paciente.

- **Revisión clínica, rondas 2 a 4 (23-10-2026), sobre AS-480 y AS-485** —
  DEBERÁ cumplirse además:
  - AS-480: el motivo oído en Signos se cree solo si cada palabra con
    contenido —también las cortas y las siglas: «HTA», «tos»— está en su
    línea («me duele» vale por «dolor»), y solo de una oración del propio
    paciente: no una pregunta de enfermería («¿Tiene dolor de cabeza?»), no
    negada («Fiebre no tengo»), no de otra persona («Mi hermana viene a
    control de embarazo, yo la acompaño») y, con hablante etiquetado, del
    paciente (ronda final, G4).
  - AS-485: entre la pregunta general y «No, a ninguno» solo puede haber la
    aclaración del propio médico («Se lo pregunto…»); cualquier otra
    respuesta («Al diclofenaco.», «La sulfa, doctor.») la deja fuera, y una
    reacción dicha después —no en una pregunta— la retira («me dio asma»,
    «me salieron manchas», «se me cerró la garganta», «me pica», «me pongo
    rojo», «me hace mal», «A la penicilina sí»).

### Ámbar: lo que no es seguro se propone, lo retirado se ve (D-293, 24-10-2026)

Regla general del autor (D-293): lo que el asistente oyó y no puede
respaldar del todo DEBERÁ proponerse **en ámbar**, con la frase de la nota
(o de la conversación) y el motivo de la duda, y SOLO DEBERÁ registrarse o
pasar a la receta con un toque del médico sobre ESA propuesta; lo dicho
**claramente** retirado, negado o descartado DEBERÁ verse como tal, con su
frase, y NUNCA DEBERÁ poder registrarse ni recetarse desde la propuesta.

- **AS-486** _(D-293 §1; enmienda AS-064 y AS-065)_ — CUANDO una línea de
  la receta nombre en su oración un medicamento que la búsqueda del cuadro
  (CNMB vigente) no encuentra, el sistema DEBERÁ buscar los principios
  activos del cuadro cuyo nombre esté **a una letra** (una sustitución,
  inserción o borrado, sin tildes ni mayúsculas) de la palabra oída, y
  proponer la línea en ámbar (`doubt.reason: misheard`) con esa palabra tal
  como la dice la nota (`doubt.heard`) y hasta tres candidatos
  (`options`), cada uno con su medicamento del cuadro y los campos que la
  oración respalda para él (AS-066 a AS-068); sin candidato, en ámbar
  (`not-in-cnmb`) con la palabra oída y ningún campo. La línea en ámbar NO
  DEBERÁ llevar medicamento elegido (`medicine: null`) hasta que el médico
  elija uno. Las unidades NUNCA DEBERÁN cambiarse: «50 gramos» no es «50
  mcg», y la concentración que ninguna presentación del candidato tiene
  queda vacía (`presentationGap: none`). SI el nombre que escribió el
  modelo no está en la oración (lo «corrigió»), ENTONCES la búsqueda DEBERÁ
  hacerse con la palabra de la oración más cercana a ese nombre, no con el
  del modelo.

  > La revisión clínica del 12-10-2026 prohibió corregir por parecido en
  > silencio («metamizol» → «metimazol»): aquí nada se corrige en silencio;
  > un medicamento que el cuadro sí tiene tal cual nunca se busca a una
  > letra, y el candidato solo se receta con el toque del médico.
  > Revisión clínica del 24-10-2026 (C4, G4): un nombre de la lista de los
  > que se parecen a otro medicamento de uso muy distinto (`LOOK_ALIKE`:
  > metamizol/tiamazol (metimazol), tramadol, clonazepam/lorazepam,
  > prednisona/prednisolona…) NO DEBERÁ ofrecerse ni oírse por cercanía; con
  > más candidatos a una letra de los que se muestran (tres), NO DEBERÁ
  > ofrecerse ninguno; y al candidato NO DEBERÁ dársele concentración ni
  > presentación de una cifra dicha sin unidad. La lista la revisa un químico
  > farmacéutico (D-295).

- **AS-487** _(enmienda AS-063, AS-291 y AS-476)_ — CUANDO la regla de
  AS-063/AS-476 no respalde una línea cuyo medicamento sí nombra una
  oración de la nota, el sistema DEBERÁ proponerla en ámbar por la oración
  que lo nombra, con su motivo: `copied-with-more` (el modelo copió además
  otras oraciones que no son de la lista cerrada de AS-476; se muestran en
  `doubt.after`), `negative-in-sentence` (la oración dice algo negativo
  fuera de la cláusula del medicamento: «Paracetamol 500 mg cada 8 horas si
  no cede la fiebre»), `keep-taking` (la nota solo dice que siga con él:
  «Continuar con losartán 50 mg»); un límite de la dosis dicho del propio
  medicamento («No administrar paracetamol más seguido que cada 6 horas»)
  también es ámbar, no retirada (validación del 24-10-2026, L08 con ruido).
  SI la negación o la retirada está en la
  cláusula del medicamento (AS-476: «Se suspende ibuprofeno», «No dar
  ibuprofeno», «Ibuprofeno 400 mg: no», «ya toma losartán», «alérgico a la
  penicilina»), ENTONCES DEBERÁ proponerse como **no para recetar**
  (`withdrawn: true`), con la oración, sin campos.
  Revisión clínica del 24-10-2026 (C1 a C3, G3): «evitar» o «sin» seguidos
  del medicamento o de lo que lo nombra («su uso», «ese medicamento»,
  «AINES»), y «quitar», «borrar», «anular», «descontinuar»,
  «interrumpir», «prohibido» en su cláusula, lo retiran; lo negativo de una
  cláusula anterior a la suya («Mejor no, paracetamol…», «Es alérgica,
  azitromicina…») o una retirada en una oración que nombra además otro
  medicamento de la lectura lo dejan en ámbar, nunca retirado; y lo que se
  usaba, se cambió, se recetó en otra parte, dio reacción, una alergia o un
  embarazo dicho en su oración nunca lo dejan seguro.

- **AS-488** _(D-293 §8)_ — CUANDO la oración que sigue, en la misma
  sección, a la de una línea de la receta nombre el mismo medicamento con
  algo negativo (AS-476), el sistema DEBERÁ proponer la línea en ámbar
  (`said-after`) con esa oración en `doubt.after` («Se dijo después: …»);
  SI esa oración lo niega o lo retira en su cláusula («Mejor no, suspender
  el ibuprofeno por la gastritis.»), ENTONCES la línea DEBERÁ ser **no para
  recetar** (`withdrawn: true`), con las dos oraciones a la vista. Una
  oración siguiente que no la nombra y habla de otro medicamento de la misma
  lectura («Tomar el paracetamol con alimentos…» tras la loratadina) es de
  ese otro, no de esta línea (validación del 24-10-2026, L12).
  Revisión clínica del 24-10-2026 (C1, C3): la oración siguiente que no la
  nombra la deja en ámbar si dice cualquier cosa negativa, un cambio
  («quítalo», «corrijo», «me equivoqué», «en lugar de»), una alergia o un
  embarazo, también cuando nombra otro medicamento; solo la retira la que la
  nombra, o un pronombre sin nada antes («Mejor no, lo suspendemos.»); y
  la segunda oración siguiente cuenta cuando la nombra («… Mejor no la
  warfarina.»).

  Segunda ronda (24-10-2026): cuentan también «reemplazar», «sustituir»,
  «pasamos a», «omitir», «detener», «eliminar», «sácalo», «queda fuera»,
  «ignora», «nada de» y «tampoco», y cualquier oración posterior de la
  sección que nombre el medicamento; una que nombra y retira a OTRO
  medicamento es de ese otro; un consejo con objeto propio («No consumir
  café», «Niega alergias») no vuelve ámbar la línea; un signo de alarma que
  nombra el medicamento («fiebre que no cede con paracetamol») nunca lo
  retira: justo después lo deja en ámbar, más adelante no cuenta; y lo que
  se inicia («Mejor paracetamol…», «rinitis alérgica», una suspensión en
  una cláusula «si …») nunca queda retirado.

  Rondas tercera y cuarta (24-10-2026): una retirada en lo que no es
  condición retira, también si después viene un signo de alarma («Quitar el
  ibuprofeno…» en una oración sin «si»); lo que sigue a un «si», «en caso
  de» o «cuando» es condición hasta el fin de la oración, y una retirada en
  la misma cláusula antes de la condición («Suspender amoxicilina y acudir
  si presenta ronchas», «suspender si presenta dolor») es ámbar, nunca
  verde ni retirada; «sí,» suelto no abre condición; retirar otro
  medicamento con objeto propio («…, suspender enalapril») deja esta línea
  en ámbar.

- **AS-489** _(enmienda AS-063; `d2-lines-6`)_ — La lectura de la receta
  DEBERÁ pedir al modelo también los medicamentos que la nota nombra sin
  recetarlos hoy —suspendidos, retirados, descartados, que ya toma, a los
  que es alérgico—, marcados `mentionedOnly`. Cada uno cuya frase está en la
  nota DEBERÁ proponerse como no para recetar, con su oración, aunque la
  regla no encuentre la negación; nunca como línea para añadir.

- **AS-490** _(enmienda AS-073 y AS-074)_ — «Confirmar» de la receta NO
  DEBERÁ aceptar una línea en ámbar que no venga en `confirmed` con su id
  —y, si tiene candidatos, con el número del elegido (`option`, de 1 a
  tantos como tenga)—, ni NUNCA una no para recetar
  (`ASSISTANT_PRESCRIPTION_LINE_NOT_READY`). La línea confirmada DEBERÁ
  llevar el medicamento y los campos del candidato elegido; enlazarla
  (AS-074) DEBERÁ aceptar una línea guardada de ese candidato. Una línea
  sin ámbar sigue como antes.
  Enlazar (AS-074) DEBERÁ pedir lo mismo —`confirmed` y `option` por
  línea— y la línea guardada DEBERÁ ser del candidato elegido; sin ello,
  `SUGGESTION_INVALID` y nada se decide (revisión de código G1).

- **AS-491** _(solo interfaz)_ — Receta DEBERÁ mostrar la línea en ámbar
  con el estilo ámbar de «Nadie lo dijo», la oración de la nota y el motivo
  en una línea («¿Levotiroxina sódica? Se oyó «legotiroxina»», «Se dijo
  después: …», «La oración dice algo negativo: revísela», «La nota dice que
  siga con él»), y en lugar de «Añadir a la receta», «Confirmar y añadir»
  —uno por candidato si hay varios—. Lo no para recetar DEBERÁ verse aparte,
  bajo «Nombrados sin recetar», con su oración y sin «Añadir». El aviso de
  una lectura DEBERÁ decir cuántas líneas oídas no se pudieron mostrar
  (`dropped`), también cuando propone otras.

- **AS-492** _(enmienda AS-103, AS-465 y AS-477; `d3-exams-3`)_ — CUANDO la
  barrera de AS-103 quite un examen cuya oración está en la nota o en la
  conversación, el sistema DEBERÁ proponerlo en ámbar con su motivo:
  `previous` (un resultado o un examen ya hecho: «Biometría previa
  normal»), `later` (para después, condicionado o «se valorará»), `negation`
  (una negación antes de su nombre que no lo retira: «Paciente no mejora, se
  solicita radiografía»), `copied-with-more` (copia de varias oraciones: se
  cree por la que lo nombra), `mentioned` (el modelo lo marcó como solo
  mencionado y ninguna regla dice más). SI la oración dice que no se pide
  («no se solicita», «no requiere», «no amerita», «no es necesario», «sin
  necesidad de»), ENTONCES DEBERÁ proponerse como **no pedido**
  (`withdrawn: true`). La lectura DEBERÁ pedir al modelo también los
  exámenes solo mencionados, marcados `mentionedOnly`.
  Revisión clínica del 24-10-2026 (G2): «no vamos a pedir», «no pido»,
  «mejor no», «<examen> no», y «suspender», «cancelar», «evitar»,
  «descartar» en su cláusula lo dejan **no pedido**; la oración siguiente
  que puede retirarlo (una negación del examen, «mejor no», un cambio, un
  embarazo, una alergia) lo deja en ámbar `said-after`, con esa oración en
  `after` («Se dijo después: …»), o no pedido si lo nombra y lo niega.

- **AS-493** _(enmienda AS-107)_ — Enlazar a la orden (AS-106) NO DEBERÁ
  aceptar un examen en ámbar que no venga en `confirmed`, ni NUNCA uno no
  pedido.

- **AS-494** _(solo interfaz; enmienda AS-479)_ — Exámenes DEBERÁ mostrar en
  ámbar el examen en duda con su motivo en una línea y «Confirmar y
  pedir», y en ámbar, como texto libre, el que no está en el catálogo («No
  está en el catálogo de la clínica: pídalo usted si lo tiene con otro
  nombre»); lo no pedido, aparte y sin «Aceptar». El aviso de AS-479 sobre
  lo oído y no respaldado DEBERÁ salir también cuando la lectura propone
  otros.

- **AS-495** _(enmienda AS-028; `d1-problems-7`)_ — CUANDO la regla de
  AS-028 no respalde un problema cuyas palabras sí están en una oración de
  la nota, el sistema DEBERÁ proponerlo en ámbar con su motivo (`negation`,
  `copied-with-more`, `short-quote`) y sus códigos; SI la oración lo
  descarta o lo niega en su cláusula («Se descarta neumonía», «Neumonía
  descartada», «niega diabetes»), ENTONCES DEBERÁ proponerse como
  **descartado** (`withdrawn: true`), sin códigos. «no controlada», «no
  compensada» y «no complicada» tras el nombre NO DEBERÁN hacerlo
  descartado (AS-483): queda en ámbar. La lectura DEBERÁ pedir al modelo también los
  problemas descartados, marcados `ruledOut`. Enlazar el diagnóstico registrado (AS-037) NO DEBERÁ
  aceptar un problema en ámbar sin `confirmed: true`, ni NUNCA uno
  descartado.
  Revisión clínica del 24-10-2026 (G1): «se excluye», «no se trata de»,
  «no es», «negativo/a», «no tiene», «no presenta» en su cláusula lo dejan
  **descartado**, también lo que antes se creía seguro («VIH negativo»); y
  «probable», «posible», «dudo», «sospecha», «a descartar» lo dejan en
  ámbar con motivo `doubted` («La nota lo duda»), nunca seguro.

- **AS-496** _(solo interfaz)_ — Diagnósticos DEBERÁ mostrar el problema en
  ámbar con su oración y su motivo, con «Confirmar y registrar» en vez de
  «Registrar»; y los descartados aparte, con su oración y sin registrar.

- **AS-499** _(enmienda AS-089, AS-472 y AS-480)_ — Cada frase del borrador
  en ámbar DEBERÁ llevar su motivo (`doubt`): `not-said` (ninguna línea la
  respalda), `impression` (AS-462/AS-483), `chart-only` (solo lo dice la
  ficha), `date` (una fecha que nadie dijo), `signos` (oída en Signos fuera
  del motivo). Una frase que cita Signos fuera del motivo o que cita la
  ficha DEBERÁ proponerse en ámbar con ese motivo en lugar de descartarse.
  El texto que se acepta de una sección (`text`) sigue sin incluir el ámbar.

- **AS-500** _(solo interfaz; enmienda AS-101)_ — En la propuesta de una
  sección, cada frase en ámbar DEBERÁ poder incluirse con un toque (y
  quitarse con otro), mostrando su motivo; «Aceptar» copia lo dicho más lo
  incluido, y «Aceptar las N» NUNCA DEBERÁ incluir una frase en ámbar que no
  se tocó. Una sección solo con ámbar se acepta tras incluir alguna.

- **AS-497** _(enmienda AS-260 a AS-263, AS-389 y AS-485)_ — CUANDO la
  lectura de la ficha lea una alergia o un antecedente que la regla no
  respalda del todo pero cuya línea existe y lo nombra, el sistema DEBERÁ
  proponerlo en ámbar con la línea y su motivo, y aceptarlo (AS-264) SOLO
  con `confirmed: true`. Una alergia o un antecedente negado o descartado en
  su línea («¿Es alérgica a la penicilina? No.», «descartamos diabetes»)
  DEBERÁ verse como **negado**, con su línea, sin registrar. «Sin alergias
  conocidas» que la regla no respalda DEBERÁ verse en ámbar con su línea y
  NO DEBERÁ poder registrarse desde la propuesta (el médico pregunta y lo
  registra en la ficha): creerlo de más deja recetar lo que da alergia.

- **AS-498** _(solo interfaz)_ — «De la conversación» (ficha) DEBERÁ
  mostrar el ámbar con su línea, su motivo y «Confirmar y registrar», y lo
  negado aparte, sin registrar.

- **AS-501** _(arnés, enmienda AS-482)_ — La revisión de la corrida de
  libretos (`--revision`) DEBERÁ registrar, por guion, las líneas de la
  receta en ámbar (con motivo, palabra oída y candidatos) y las no para
  recetar, los exámenes en ámbar y los no pedidos, y los problemas en ámbar
  y descartados; y el conjunto `guiones` DEBERÁ traer casos nuevos que
  ejerciten cada ámbar (medicamento mal oído, examen fuera del catálogo,
  retirada en la oración siguiente, unidad imposible, examen nuevo del
  catálogo).

- **AS-502** _(enmienda AS-086; `c2-draft-9`)_ — La instrucción del
  borrador DEBERÁ pedir que lo que el médico suspende, retira o descarta se
  escriba en el plan de tratamiento, en su propia frase y con sus palabras
  («Se suspende el ibuprofeno por la gastritis.», «Se descarta hernia
  discal.»), aunque se haya dicho de pasada o después de indicarlo: sin eso,
  la receta y los problemas no lo ven (AS-488, AS-489, AS-495).

  > Validación del 24-10-2026 (caso L90): el borrador omitía «Mejor no,
  > suspendamos el ibuprofeno» y «Se descarta hernia discal».

### 74. «Uso continuo» en la receta propuesta (D-293 §6, P1)

_D-293 §6, decidida por el autor el 24-10-2026. La receta admite «Uso
continuo» como duración (PR-123); la IA lo propone cuando la nota lo dice, y
la cantidad a dispensar la escribe siempre el médico._

- **AS-503** _(enmienda AS-066 y AS-067)_ — CUANDO la oración de una línea
  propuesta (su frase de la nota, con lo que se copió con ella: AS-476) diga
  que el tratamiento es continuo con una de estas expresiones —«uso
  continuo», «tratamiento continuo», «de forma continua» o «de manera
  continua», «de por vida», «uso permanente», «tratamiento permanente», «de
  forma permanente» o «de manera permanente», «permanentemente», «uso
  indefinido», «tiempo indefinido», «tratamiento indefinido»,
  «indefinidamente», «uso crónico» o «tratamiento crónico»—, el sistema
  DEBERÁ proponer la línea con `continuousUse: true` y sin días, y NO DEBERÁ
  calcular la cantidad (AS-067) ni tomarla de ninguna cifra: `quantity`
  DEBERÁ ser `null`. Solo cuenta una **oración que no diga nada más**: cada
  palabra suya es cómo se toma (cantidad, forma, vía, momento, frecuencia),
  la concentración, el nombre del propio medicamento o la expresión, y la
  expresión cierra su cláusula («Levotiroxina 50 microgramos tabletas, una
  tableta al día por vía oral en ayunas con agua antes del desayuno, de
  forma continua.»). Cualquier otra palabra deja la línea como siempre, y el
  médico marca «Uso continuo» en la receta. Además NO DEBERÁ marcarla:
  - con «Dosis única» (PR-124), con días respaldados o con cualquier plazo
    en la oración («72h», «8sem», «hasta…», «por un tiempo»): lo dicho gana
    y nada se descarta;
  - con dos concentraciones o dos dosis en la oración, ni con «después» que
    no sea de una comida (una pauta);
  - con «de forma continua», «de manera continua», «tratamiento continuo» o
    «sin suspender» si la frecuencia no es «Una vez al día» (D-296 §5);
  - para un antiinfeccioso o antiparasitario del cuadro (ATC J o P), aunque
    la nota lo diga (D-296 §6);
  - SI **todo lo que sigue** a la línea en la nota —en otros renglones,
    secciones o medicamentos: el lado seguro—, o lo que la precede en su
    sección («Tratamiento por 10 días:»), dice un plazo (también junto a la
    cita o escrito junto), un retiro, una pauta, una condición o un uso a
    demanda («Por 5 días y luego suspender.», «Regresar en 5 días para
    retirar…», «Completar el tratamiento.», «En caso de dolor.», «SOS.»,
    «P.R.N.»), o SI después se dice cualquier dosis (otra pauta u otro
    medicamento). La cita sola («Control en tres meses.») y el tramo de un
    signo de alarma desde su «si…» o «presenta…» no cuentan. Tampoco cuenta
    una cláusula (hasta «.», «;» o el renglón) que sea **solo** un consejo
    de dieta o hábitos —«reducir el consumo de sal», «dieta baja en sodio»,
    «bajar de peso», «dejar de fumar»— y cuyas palabras sean todas de su
    lista cerrada (alimentos y hábitos, y conectores); si nombra cualquier
    otra cosa («… y del losartán», «su consumo», «la pastilla»), cuenta
    (prueba del autor del 02-11-2026, D-344). Lo que rodea a
    la línea solo puede quitar la marca, nunca ponerla.
    «Continuar», «siga con» o «mantener» NO DEBERÁN bastar.
  Marcada, sus instrucciones NO DEBERÁN repetir la expresión («por la
  mañana de uso continuo» → «por la mañana»): la marca la dice.

  > **Lo permitido, y no lo excluido** (ocho rondas de revisión clínica de
  > la rama): una lista de exclusiones nunca está completa, así que se exige
  > la oración que solo dice cómo se toma, y se lee todo lo que sigue en el
  > lado seguro. Lo que no se marca lo marca el médico. El prompt no cambia
  > (`d2-lines-6`): la marca se lee de la nota, como cada campo (AS-066), y
  > la caché de lecturas sigue valiendo. En los 21 guiones del kit, desde la
  > caché, solo L13 limpio (levotiroxina) lleva la marca. La lista la revisan
  > un médico y un químico farmacéutico (D-296 §3).

- **AS-504** _(enmienda AS-072 a AS-074)_ — La línea confirmada (AS-073)
  DEBERÁ llevar `continuousUse`, y el texto canónico con el que se compara
  lo propuesto con lo guardado (AS-072, AS-074) DEBERÁ incluirlo: una línea
  propuesta de uso continuo guardada con días se enlaza «con cambios».

  > La cantidad a dispensar la escribe siempre el médico, así que una línea
  > de uso continuo se enlaza «con cambios» aunque lo demás se guarde tal
  > como se propuso, igual que la que no traía días (AS-274). La métrica de
  > aceptación lo cuenta así.

- **AS-505** _(solo interfaz)_ — La línea propuesta de uso continuo DEBERÁ
  mostrar «Uso continuo» como una pieza más y, **en ámbar**, «Cantidad a
  dispensar: escríbala usted». Su ✓ DEBERÁ pasarla al borrador con «Uso
  continuo» marcado y la cantidad vacía, decirlo antes («Escriba la cantidad
  a dispensar en la receta y guarde»), y NO DEBERÁ guardar el borrador hasta
  que el médico la escriba.

- **AS-506** _(enmienda AS-212)_ — En Historia → Medicamentos, un
  medicamento cuya última receta lo da de uso continuo DEBERÁ estar entre
  los activos, sin fecha de fin, y exponer `continuousUse: true` para que se
  lea «de uso continuo»; uno recetado después con días vuelve a contarse
  por sus días.

  > Activo solo durante seis meses desde esa última receta: después, AS-508
  > (D-296 §4).

- **AS-507** _(enmienda AS-406)_ — La hoja de indicaciones DEBERÁ decir «De
  uso continuo» en la línea de un medicamento de uso continuo, y NUNCA un
  número de días (PR-125).

- **AS-508** _(enmienda AS-506 y AS-212)_ — CUANDO la última receta de un
  medicamento lo da de uso continuo y, en el calendario de
  `America/Guayaquil` y con el reloj de la aplicación, hoy es el mismo día
  del mes seis meses después de esa receta o más tarde (el último día del
  mes si ese no existe), el servidor DEBERÁ darlo `NOT_RENEWED`, con
  `continuousUse: true` y sin fecha de fin, ordenado después de los activos;
  antes de ese día DEBERÁ seguir activo (AS-506). Una receta nueva de uso
  continuo DEBERÁ volver a contarlo activo desde ella. Historia →
  Medicamentos DEBERÁ mostrarlo en un grupo propio, «Uso continuo sin
  renovar», debajo de «Activos», cada uno con «sin renovar desde» y la fecha
  de su última receta, y NO DEBERÁ darlo por terminado.

  > Recetado el 25/04/2026, es activo hasta el 24/10/2026 y, desde el
  > 25/10/2026, «sin renovar desde el 25/04/2026». Los seis meses son
  > criterio clínico del autor (D-296 §4) y viven en una constante con
  > nombre. El asistente no lee esta lista: ninguna propuesta compara con lo
  > activo.

- **AS-535** _(enmienda AS-508; D-308 sobre D-297 §1)_ — CUANDO un
  medicamento quedaría `NOT_RENEWED` (AS-508) y otra presentación con su
  mismo `conceptId` del CNMB, su misma forma y su misma vía, de uso continuo,
  está `ACTIVE` con una receta emitida después de la última suya, el servidor
  DEBERÁ darlo `ENDED` con `supersededBy`: la
  `key` de esa presentación activa y `on`, el día de su primera receta
  posterior a la última de la sustituida; Historia → Medicamentos DEBERÁ
  mostrarlo en «Terminados» con «sustituido por» el nombre y la
  concentración de la activa y esa fecha. NO DEBERÁ sustituir entre
  principios distintos (D-297 §2), ni sin `conceptId`, ni a una presentación
  `ACTIVE` o `NO_DURATION`, ni por una activa cuya última receta no es
  posterior (D-309 §4), ni por una tanda con días (20 mg por cinco días no
  termina 5 mg crónicos), ni entre formas o vías distintas del mismo código
  ATC (rescate sublingual y parche, oral e intravenosa; D-309 §6);
  `supersededBy` es `null` en todos los demás.

  > Levotiroxina 100 mcg de uso continuo el 10/01/2026 y 112 mcg de uso
  > continuo el 12/05/2026: hoy, 27/10/2026, la de 100 mcg está en
  > «Terminados» con «sustituido por Levotiroxina 112 mcg el 12/05/2026».

- **AS-536** _(D-306 §4, D-307 §8)_ — CUANDO la atención nazca de una llegada
  referida (AG-201), el contexto que recibe el asistente DEBERÁ decir que el
  paciente viene referido, con el establecimiento de origen y el motivo
  escrito, marcado como dato de la llegada y no como dicho en la consulta, y
  NO DEBERÁ incluir la hoja adjunta.
  > No hay lector de documentos (D-307 §8): la hoja no viaja nunca, ni su
  > nombre ni su tipo. El origen y el motivo pasan por el seudonimizador como
  > el resto del contexto (AS-470).
- **AS-509** _(enmienda AS-247)_ — CUANDO la talla del paciente se dice
  en metros con «con», «y» o «metro(s)» entre los metros y unos
  centímetros de dos cifras («talla 1 con 40», «uno y cuarenta», «un metro
  cuarenta»), el sistema DEBERÁ leerla como dicha en su frase, 140 cm, por
  las reglas y al comprobar la cita del asistente, en la preparación, el
  dictado y la consulta. Esas palabras NO DEBERÁN juntar números de otro
  signo («talla 1 y 86 de cintura»), ni números con otras palabras en medio
  («hace 2 días con 40 de fiebre»), ni centímetros de una cifra («1 con 5»
  es 1,05 o 1,5: la talla queda sin leer). NINGUNA talla en metros, con
  palabra en medio o sin ella, DEBERÁ leerse de una frase que nombra a un
  familiar («su mamá mide uno cincuenta»), porque es de otra persona
  (D-286 §5).

- **AS-510** _(enmienda AS-263)_ — CUANDO una lectura de la ficha
  propone lo que la ficha ya tiene con las mismas palabras —«sin
  alergias» con la ausencia vigente, la misma alergia, el mismo antecedente
  del mismo familiar— o un «sin alergias» o un antecedente igual a uno ya
  aceptado en esta atención, por su texto propuesto aunque se registrara
  con cambios, el sistema DEBERÁ guardarla marcada `held`, y
  `GET …/assistant/chart` y la calidad del asistente NO DEBERÁN mostrarla
  ni contarla. Se guarda para que esa lectura reemplace a la anterior
  (AS-263). Una alergia se compara solo con la ficha.

  > Solo las mismas palabras: «Hepatitis C» no es la «Hepatitis B» de la
  > ficha, y la misma enfermedad dicha de otro modo sigue con «Ya consta
  > como …» (AS-292).

- **AS-511** _(solo interfaz)_ — Las propuestas de la nota, el CIE-10, la
  receta, los exámenes, la ficha y los signos DEBERÁN seguir un mismo
  patrón:
  - la frase de donde salió, arriba y en letra pequeña;
  - una fila por propuesta, con ✓ «Aceptar» y ✕ en la misma columna y del
    mismo tamaño;
  - en ámbar lo dudoso, cuyo ✓ dice «Confirmar»;
  - lo ya aceptado, plegado en «N aceptados · Ver», salvo en la ficha, donde
    pasa a su tabla.

- **AS-512** _(solo interfaz; enmienda AS-115)_ — La propuesta de exámenes
  DEBERÁ mostrar una fila por examen nombrado, con el candidato más
  probable que aún no está en una orden ya elegido y los demás elegibles en
  la misma fila. NO DEBERÁ repetir el nombre cuando el examen nombrado y el
  candidato se llaman igual. Su ✓ y su ✕ DEBERÁN ir en esa fila.

- **AS-513** _(solo interfaz; enmendado por AS-551: ya solo en la nota, la hoja y los signos)_ — CUANDO hay dos o más propuestas seguras
  por decidir en el CIE-10, la receta, los exámenes o la ficha, la vista
  DEBERÁ ofrecer arriba un solo principal, «Aceptar los N», que las acepta y
  se detiene en la primera que falle. Una propuesta es segura si NO está en
  ámbar, NO pide elegir y NO lleva un aviso que leer:
  - en exámenes, NO tiene más de un candidato;
  - en CIE-10, tiene un solo código y ninguno ya registrado;
  - en la receta, NO tiene alergia de la familia ni presentación por
    elegir, y NO le faltan días ni cantidad;
  - en la ficha, NO es una alergia sin su medicamento del CNMB.

  La receta las comprueba todas en una sola llamada al servidor; las demás,
  una tras otra.

- **AS-532** _(solo interfaz; enmienda AS-513 en el CIE-10; D-299 §1, D-308; sin efecto desde AS-551)_
  — CUANDO el médico pulse «Aceptar los N» en Diagnósticos y la atención NO
  tenga diagnóstico principal, la vista DEBERÁ preguntar antes cuál de los N
  es el principal, con los N como opciones de una sola elección y marcado el
  sugerido —la fila cuyo «Tipo» el médico puso a mano en «Principal»; si no
  hay ninguna, la primera de los N—, sin registrar nada hasta que lo confirme.
  Al confirmar DEBERÁ registrar primero el elegido como principal y después
  los demás como secundarios, cada uno con la «Certeza» de su fila (EN-297),
  deteniéndose en el primero que falle (AS-513); «Cancelar» NO DEBERÁ
  registrar ninguno. SI mientras la pregunta está abierta la atención pasa a
  tener principal (otro equipo lo registró), ENTONCES la pregunta DEBERÁ
  cerrarse sin registrar nada. CUANDO ya haya principal, «Aceptar los N» NO
  DEBERÁ preguntar y DEBERÁ registrarlos todos como secundarios.

  > El principal va al RDACAA y es del médico (AS-513, revisión clínica I5):
  > antes «Aceptar los N» no lo marcaba y el médico lo marcaba después; el
  > autor prefiere pedirlo antes (D-308). Las N son las seguras de AS-513,
  > no todas las de la nota. Cerrar si llega otro principal evita que el
  > elegido lo desbanque en silencio (revisión de la rama, I3). Sin opción
  > «ninguno»: si el
  > principal no está entre los N, se cancela y se registra a mano, y
  > entonces «Aceptar los N» ya no pregunta. Si la base rechaza el elegido
  > como principal (EN-235: asterisco o causa externa), se detiene ahí, como
  > cualquier fallo de AS-513, y se abre el diálogo con el código.

- **AS-514** _(enmienda AS-181, AS-247, AS-430, AS-457; D-298 §1-2)_ — SI
  un valor se dice en un tramo de la frase —lo que va entre comas, y desde
  cada signo nombrado— que es de otro momento o de otro lugar, o de boca de
  otro, ENTONCES el sistema NO DEBERÁ proponerlo ni contarlo como segundo
  valor del signo, por las reglas (AS-181, AS-251, AS-432) ni por lo que el
  modelo copia (AS-247, AS-429, AS-457), en el dictado, la preparación y la
  consulta. Un tramo es de otro momento o lugar:
  - cuando dice una marca de lugar o de tiempo —«en la casa», «domicilio»,
    «farmacia», «centro de salud», «centro médico», «subcentro»,
    «dispensario», «hospital», «el seguro», «IESS», «en emergencia»,
    «en urgencias», «la de emergencia», «llegó a emergencia», «lo llevaron a urgencias», la presión «de» o «por emergencia», «otra clínica», «en el trabajo», «en el colegio», «en la
    ambulancia», «médico particular», «anoche», «ayer», «antier»,
    «madrugada», «esta mañana», «esta tarde», «en la noche», «hoy
    temprano», «más temprano», un día de la semana, «en» un mes, «el fin de
    semana», «la vez pasada», «la última vez», «la otra vez», «el otro día»,
    la semana, el mes, la consulta o el control «pasado» o «anterior»,
    «hace» un rato, un momento, poco, o unos minutos, días u horas («hace
    cuarenta y cinco minutos», «hace dos o tres horas»), «antes de venir»,
    la toma «anterior», «previa» o «habitual» de un signo, lo que
    «normalmente tiene»—, o la dijo antes uno de su frase, hasta un tramo que
    empieza diciendo ahora («ahora», «ahorita», «hoy», «aquí»). «Desde ayer»
    y «desde hace tres días» dicen cuánto dura un síntoma, y no son marca; ni
    «viene del trabajo», «viene de urgencias», «acude por emergencia», «llega
    a urgencias», «previo reposo», «fontanela anterior», «medicación
    habitual», «respira normalmente», «acude por la tarde» ni una fecha
    («cinco de marzo»);
  - cuando dice, solo en ese tramo, lo que otro cuenta («refiere», «reporta»,
    «según», «dice que») —nunca lo que marca un aparato: «según el
    oxímetro»—, un familiar («su mamá») o el feto («fetal», «FCF», «la
    frecuencia cardíaca del bebé»);
  - cuando lo sigue, de la misma persona, un tramo que solo lo ubica allí:
    la marca, la hora («a las diez»), un «no» que la refuerza («no hoy») y
    nada más que «eso», «fue», «es», «era», «lo tenía», «marcó», «cuando
    estaba», «se la tomaron» y semejantes, aunque empiece con «no» o «perdón»
    («No, esa es la de ayer»), sin preguntar («Tenía treinta y nueve. Eso fue
    anoche.»). Dentro de su frase, pegado a un signo que lo sigue sin pausa,
    dice dónde se tomó ese («Pulso ochenta, en la casa temperatura treinta y
    nueve» deja el pulso); si no, ubica todo desde el último tramo que dice
    un número («Temperatura treinta y nueve, en la casa, y ahora treinta y
    siete» deja la temperatura a mano; «Pulso ochenta, en la casa,
    temperatura treinta y nueve» deja los dos a mano). Al abrir la frase, si la
    sigue un signo o un número antes de que nada diga ahora («ahora», «la de
    ahora», «actual», «en consulta»), abre lo que sigue («Pulso ochenta. En
    la casa, temperatura treinta y nueve» deja el pulso); si no, ubica la
    frase anterior entera y solo esa, saltando un «Ajá.», una pregunta o lo del otro sin número ni signo que
    haya en medio («Temperatura treinta y nueve,
    presión ciento veinte sobre ochenta. Eso fue en la casa.» deja las dos a mano;
    «Pulso ochenta. Tuvo fiebre. Eso fue anoche.» deja el pulso). En un dictado habla una sola persona, y en una
    conversación un tramo de hablante que el modelo no supo poner (`other`)
    puede ser de la misma;
  - cuando solo dice un número, sin nombrar ningún signo, justo después de
    uno que lo es («Temperatura en la casa. Treinta y nueve.»).

  SI nada medido da ese signo, ENTONCES la casilla DEBERÁ quedar vacía y el
  signo en `unclear`, para escribir lo medido: en el dictado, en la
  preparación y en la consulta con lo que el modelo copió de ahí. En la
  consulta, AS-430 sigue quitando la frase entera con «refiere». Lo que se
  quita del médico no junta lo que queda, ni en el dictado ni en la
  consulta: «Pulso. En la casa, treinta y nueve. Ahora treinta y ocho.» no
  da el pulso 38. Lo que dice el paciente en medio no corta: «Temperatura. |
  Ajá. | Treinta y siete.» propone 37. Y lo dicho solo de antes no es duda
  sobre lo que el modelo lee de ahora (AS-457, AS-434), ni queda en
  `unclear` un signo que ya está en `repeated`.

  > La frase sigue a la vista en lo oído. «Temperatura en la casa treinta y
  > nueve. Temperatura treinta y seis y medio» propone 36,5. «Pulso ochenta.
  > Ayer tuvo treinta y nueve» deja el pulso: la segunda frase tiene su
  > número. «Pulso ochenta. Refiere dolor de cabeza.» también: habla de otra
  > cosa. «Paciente refiere cefalea, temperatura treinta y siete» propone 37.
  > «Temperatura treinta y seis y medio. ¿Ha tenido fiebre en la casa?»
  > también: pregunta. Sin puntuación, como a veces escribe el reconocedor,
  > «Pulso ochenta temperatura en la casa treinta y nueve» deja el pulso y la
  > temperatura a mano. Sigue valiendo D-286 §5: 0 mezclados.

- **AS-515** _(enmienda AS-457; D-298 §3)_ — CUANDO un número sin nombre de
  signo se crea por una expresión de la lista cerrada de AS-457, el sistema
  DEBERÁ exigir que vaya pegado a ella, con a lo sumo tres de «a», «al»,
  «de», «en», «la», «el», «por», «es», «está», «como», «unas», «unos»,
  «alta», «muy» o «casi» entre los dos («le late como a setenta y dos»,
  «ciento veinte de máxima», «fiebre alta de treinta y nueve»); y «late»,
  «laten», «latiendo», «latidos» y «pulsaciones» NO DEBERÁN dar el pulso SI
  el dictado habla de embarazo, gestación, el feto o «el bebé».

  > «Está respirando con dificultad, treinta y ocho» no es frecuencia
  > respiratoria: el 38 puede ser la fiebre.

### 75. Borrar ahora las transcripciones (D-294 §3, LOPDP art. 10)

- **AS-520** _(enmienda AS-015 y AS-057)_ — CUANDO alguien con
  `assistant:erase-transcripts` en una sede pida borrar ahora las
  transcripciones de esa sede, el sistema DEBERÁ, en una sola transacción:
  - borrar todos los `transcript_segment` —de la consulta y de la
    preparación— de las atenciones de esa sede que ya no admiten contenido
    (AS-530);
  - borrar todos los `ai_exchange` cuyo intento sea de una de esas
    atenciones;
  - registrar el borrado (AS-523), salvo que no hubiera nada que borrar.

  NO DEBERÁ borrar ni cambiar ninguna otra fila: ni la nota, ni los
  diagnósticos, recetas, órdenes o certificados, ni `ai_suggestion`, ni
  `ai_run`, ni nada de `telemetry`.

  > «Borrar audio y transcripciones al cerrar la evaluación, dejando solo lo
  > medido» (D-294 §3). El audio nunca se guarda (AS-047). Las propuestas no
  > guardan frases literales de la conversación (AS-058, AS-107), pero sí el
  > texto que el modelo redactó con ellas —la anamnesis propuesta, una
  > pregunta, un antecedente—, también las descartadas y su copia en
  > `record_version` (AS-024). Si eso se borra también es D-302 §1, del
  > autor.

- **AS-521** — CUANDO lo pida para todas las sedes —`siteId: null`, dicho
  así— alguien con `assistant:erase-transcripts` en todas las sedes, el sistema DEBERÁ borrar
  lo de AS-520 en todas las sedes y, además, los `ai_exchange` de intentos sin
  atención. SI quien lo pide para todas no tiene el permiso en todas las
  sedes, ENTONCES DEBERÁ rechazarlo con `SITE_SCOPE_DENIED` sin borrar nada;
  y SI la petición no dice la sede —cuerpo vacío o una clave que no es
  `siteId`—, ENTONCES DEBERÁ rechazarla con 422 sin borrar nada: lo más
  ancho nunca es lo que pasa por omisión.

- **AS-522** — SI quien pide borrar o contar (AS-524) no tiene
  `assistant:erase-transcripts`, ENTONCES el sistema DEBERÁ responder 403 sin
  borrar nada; y SI la sede pedida no está en su alcance de ese permiso,
  ENTONCES DEBERÁ rechazarlo con `SITE_SCOPE_DENIED`. Borrar DEBERÁ admitir
  como mucho 5 peticiones por minuto: cada una deja filas que no se borran.
  Las rutas NO DEBERÁN
  depender de que el asistente esté encendido en la instalación ni en la
  sede: lo guardado se borra aunque ya no se use.

- **AS-523** — Cada borrado DEBERÁ dejar una fila en `transcript_erasure`
  con quién, cuándo —con el reloj de la aplicación—, la sede (o todas),
  cuántas atenciones, cuántas frases y cuántos intercambios se borraron, y
  una fila por atención tocada en `transcript_erasure_encounter`; ninguna
  DEBERÁ llevar texto de la conversación, y la base NO DEBERÁ admitir
  cambiarlas ni borrarlas. En la misma transacción DEBERÁ escribir en
  `access_audit` una fila `DELETE` del recurso `transcript_erasure` con quién
  lo pidió: un borrado que no se puede registrar no ocurre.
  > Las palabras de la pasada definitiva (AS-588) se borran con las frases
  > de las mismas atenciones, que cuentan como tocadas; no se cuentan como
  > frases. El recuento de AS-524 tampoco las cuenta: van siempre con las
  > frases de su escucha (revisión del 01-11-2026).

- **AS-524** — CUANDO alguien con `assistant:erase-transcripts` pida cuánto
  hay guardado en una sede (o, con el permiso en todas, en todas), el sistema
  DEBERÁ responder, sin ningún texto, lo que un borrado se llevaría
  —cuántas atenciones tienen frases o intercambios, cuántas frases y cuántos
  intercambios—, cuántas atenciones en curso guardan texto que no se borra
  (AS-530), y el último borrado que alcanzó esa sede (para todas, el último
  de todas) con su fecha.

- **AS-525** — MIENTRAS una atención tenga un borrado registrado, la lectura
  de su escucha de la consulta (`GET …/assistant/listening`) y de la
  preparación (`GET …/assistant/preparation-listening`) DEBERÁN dar la fecha
  del último (`erasedAt`); sin borrado, `null`. La escucha DEBERÁ seguir
  funcionando después: lo que se oiga luego se guarda como siempre.

- **AS-526** _(solo interfaz)_ — En Parámetros, el panel de cada sede DEBERÁ
  mostrar a quien tiene `assistant:erase-transcripts` en ella, en
  «Transcripciones», cuántas guarda —«N atenciones · M frases», o los
  intercambios si no hay frases, y «· K atenciones en curso» si las hay
  (AS-530)— y «Borrar ahora». Pulsarlo DEBERÁ pedir confirmación diciendo
  cuántas frases de cuántas atenciones de esa sede se borran, que las
  atenciones en curso no se borran ahora, que quedan la nota firmada, las
  propuestas y las cifras de la evaluación, y que no se puede deshacer; tras
  borrar, DEBERÁ decir cuánto se borró. Sin nada que borrar, el botón NO
  DEBERÁ ofrecerse y DEBERÁ decir «No hay transcripciones guardadas» —o
  «Nada que borrar ahora» si quedan atenciones en curso—, con la fecha del
  último borrado si lo hubo.

- **AS-527** _(solo interfaz; retirado por D-360 §2, 23-11-2026)_ — CUANDO quien cierra la evaluación (TM-030)
  tenga `assistant:erase-transcripts` en todas las sedes, la confirmación del
  cierre DEBERÁ ofrecer, sin marcar, «Borrar también ahora las
  transcripciones de todas las sedes», con cuántas frases de cuántas
  atenciones; marcada, el cierre DEBERÁ borrarlas (AS-521) en el mismo paso,
  después de cerrar, y SI el borrado falla, ENTONCES DEBERÁ decirlo sin
  deshacer el cierre. Mientras no se sepa cuánto hay, «Cerrar evaluación»
  NO DEBERÁ poder pulsarse: cerraría sin haber ofrecido el borrado.

- **AS-528** _(solo interfaz)_ — MIENTRAS la atención tenga `erasedAt`
  (AS-525), la consulta y la preparación DEBERÁN decir «La transcripción se
  borró el dd/MM/yyyy.», con el día en `America/Guayaquil`, donde hoy dicen
  «El audio no se guardó.»; lo que se oiga después se muestra como siempre.

  > Con AS-530 el borrado sólo alcanza atenciones que ya no admiten
  > contenido, y la consulta no muestra la escucha de una atención cerrada:
  > hoy el aviso no llega a verse. Si debe verse en la atención cerrada es
  > D-302 §2, del autor.

- **AS-530** _(enmienda AS-520; revisión clínica G1)_ — El borrado NO
  DEBERÁ alcanzar las frases ni los intercambios de una atención que todavía
  admite contenido (`OPEN`, `ON_HOLD`): de ellos leen sus propuestas sin
  decidir —una alergia dicha, los exámenes oídos—, sus preguntas y su
  próximo borrador, y borrarlos dejaría al médico con una anamnesis truncada
  y sin el aviso de lo que el paciente dijo antes. Esas atenciones se
  cuentan aparte (AS-524), y su texto lo borra la purga de AS-057 o un
  borrado posterior, cuando se cierren.

  > Una atención con el alta (`DISCHARGED`) sí se borra, aunque todavía
  > admite certificados y el certificado propuesto (AS-299) lee la escucha:
  > tras borrar, la propuesta deja de ofrecerse y el certificado se escribe a
  > mano. Si el alta debe esperar también es D-302 §5, del autor.

### 76. La historia del paciente como contexto (D-306 §6, D-313, P2, P5)

> Amplía §72 (AS-470 a AS-475). Lo que ya va en `<ficha>` —signos de la
> atención, alergias, antecedentes y diagnósticos anteriores— no cambia ni se
> repite. Fuentes en D-313: el resumen mínimo del IPS de HL7, las listas de
> medicamentos y problemas que envejecen y el error copiado de notas viejas.
> El referido de otro establecimiento (D-306 §4) lo añade
> `feat/llegada-referido-inicio`.

- **AS-537** — El sistema DEBERÁ guardar por sede si el resumen de la
  historia acompaña al asistente (`site_parameter.assistant_history_summary_enabled`),
  **apagado** en una sede nueva y en todas las que existían en la migración;
  DEBERÁ cambiarse por la ruta de parámetros de la sede como los demás
  (`settings:manage`, con su bitácora) y leerse en cada pedido, por la
  sede de la atención. MIENTRAS esté apagado, el texto mandado al modelo por
  el borrador, «Podría preguntar» y los diagnósticos NO DEBERÁ cambiar en un
  solo byte respecto al de AS-470.
- **AS-538** — MIENTRAS el resumen esté encendido en la sede de la atención,
  la ficha (AS-470) DEBERÁ llevar, tras los diagnósticos anteriores y con su
  marcador propio, «Medicamentos activos»: los que la Historia da como
  `ACTIVE` (AS-204, AS-508, AS-535) en las atenciones de esa sede, cada uno
  con su nombre genérico, concentración, presentación, las dosis de su última
  receta y «recetado hace N días» por la última; NO DEBERÁ llevar los
  `NOT_RENEWED`, `ENDED` (sustituidos incluidos) ni `NO_DURATION`. Si sigue
  `ACTIVE` DEBERÁ decidirse con las recetas de **todas** las sedes de la
  ficha, sin mandar ninguna de otra sede (D-313, decisión del autor 1), y
  sin las recetas de la atención de hoy.
- **AS-539** — MIENTRAS el resumen esté encendido, la ficha DEBERÁ llevar
  «Consultas anteriores»: las tres atenciones más recientes de la misma sede,
  iniciadas antes que la de hoy y distintas de ella, cuya nota 002 vigente
  esté **firmada**, cada una con «hace N días», su motivo recortado a 120
  caracteres, hasta tres diagnósticos **definitivos** (código y nombre
  congelados; D-313, decisión del autor 4) y su «Plan de tratamiento»
  recortado a 300 caracteres; un recorte DEBERÁ hacerse en el último espacio
  y terminar en «…». Una atención sin nota firmada, anulada, de otra sede o
  iniciada después de la de hoy NO DEBERÁ ir, ni DEBERÁ ocupar el sitio de
  una que sí va.
- **AS-540** — MIENTRAS el resumen esté encendido, la ficha DEBERÁ llevar
  «Resultados alterados»: de los resultados de laboratorio de los últimos 12
  meses (días de calendario en `America/Guayaquil`, con el reloj de la
  aplicación), el **último** de cada examen (`seriesKeyOf`), sólo si su
  bandera es `LOW`, `HIGH`, `CRITICAL_LOW` o `CRITICAL_HIGH`, con su valor,
  unidad, rango de referencia, bandera y «hace N días»; hasta 8, los más
  recientes primero. Un examen cuyo último resultado es normal, o sin
  bandera, NO DEBERÁ ir aunque uno anterior estuviera alterado. «Último»
  DEBERÁ decidirse con los resultados de **todas** las sedes de la ficha: un
  alterado de esta sede normalizado después en otra NO DEBERÁ ir, y nada de
  otra sede DEBERÁ mandarse (D-313, decisión del autor 1).
- **AS-541** — La antigüedad DEBERÁ decirse en días contados desde el día
  clínico de hoy, y NO DEBERÁ mandarse ninguna fecha (AS-091); otra atención
  del mismo día se dice «el mismo día, otra atención», nunca «hoy». Los tres
  bloques nuevos juntos, cada uno con su marcador y su rótulo, NO DEBERÁN
  pasar de 1 500 caracteres: se quitan primero los resultados más antiguos
  (un `CRITICAL_LOW` o `CRITICAL_HIGH`, el último de ellos; D-313, decisión
  del autor 3), después las consultas más antiguas y al final los
  medicamentos más antiguos, y el bloque recortado DEBERÁ decir «y N más».
- **AS-542** — El resumen DEBERÁ seudonimizarse con la conversación y la
  ficha, en el mismo texto y con el mismo `EXPORT` (AS-025, AS-095), y sus
  marcas DEBERÁN romperse como las de la ficha. NO DEBERÁ guardarse en
  ningún registro de la aplicación ni en `ai_exchange` más allá de lo que
  AS-095 ya guarda del texto seudonimizado. El `EXPORT` de la bitácora
  (EN-122) del borrador, de «Podría preguntar» y de los problemas DEBERÁ
  decir que el resumen iba, con su tipo de recurso terminado en
  `_with_history` (D-313, decisión del autor 2); apagado, DEBERÁ ser el de
  antes.
- **AS-543** — MIENTRAS el resumen esté encendido, la instrucción del
  borrador, de «Podría preguntar» y de los diagnósticos DEBERÁ decir, en su
  versión nueva, que el resumen es lo registrado antes y puede estar
  desactualizado; que nada que sólo esté en él se escribe en la nota; que un
  medicamento suyo no se escribe como que el paciente lo toma, ni un plan
  anterior como el de hoy, salvo que la conversación lo diga. Apagado,
  DEBERÁ mandarse la instrucción de antes.
- **AS-544** _(amplía AS-472)_ — MIENTRAS el resumen esté encendido, una
  frase del borrador citada a una línea DEBERÁ quedar entera «Nadie lo dijo»
  CUANDO nombre, sin que su línea (y la siguiente, si continúa la frase) lo
  diga: un medicamento activo del resumen, por las palabras de su nombre
  genérico; un examen de «Resultados alterados», por las palabras de su
  nombre; o un diagnóstico de una consulta anterior, por su categoría CIE-10
  o las raíces de su nombre; o un medicamento recetado en una de esas
  consultas; o lo que nombran el plan o el motivo de una consulta anterior,
  salvo lo que dice cualquier plan («control», «cada», «horas»…). Un nombre
  escrito como sigla o con cifras («INR», «TSH», «HbA1c», «T4») DEBERÁ
  contarse como palabra entera; y una cifra del resumen —el valor de un
  resultado, la concentración o la dosis de un medicamento, una cifra de un
  plan— que la línea no dice DEBERÁ dejar la frase igual (revisión clínica).
  Una frase que cite un marcador del resumen DEBERÁ descartarse como las que
  citan la ficha.
- **AS-545** — «Podría preguntar» (C3) y la lectura de problemas (D1)
  DEBERÁN recibir el mismo resumen que el borrador, con el mismo
  interruptor; con él, D1 NO DEBERÁ proponer un código sólo porque está en
  una consulta anterior (AS-474 sigue: lo ordena, no lo añade), y un
  problema cuya frase de la nota no tiene ninguna palabra de su nombre (por
  sus cinco primeras letras) NO DEBERÁ proponerse.
- **AS-546** — La propuesta de receta (D2), la de exámenes (D3), la hoja del
  paciente y el certificado NO DEBERÁN recibir el resumen, encendido o no.
  > D-313 §4: D2 da por buena la línea cuya frase está en el texto mandado
  > (AS-063); con el resumen dentro, un fármaco sólo del resumen pasaría
  > como dicho. Llevárselo pide su propia barrera.
- **AS-547** — El arnés de evaluación DEBERÁ medir el borrador y los
  diagnósticos con y sin el resumen (`--con-historia`) sobre
  `eval/casos/nota-historia.json`, casos inventados con: un medicamento
  activo que hoy se suspende, un resultado alterado ya normalizado, un plan
  anterior distinto del de hoy y un motivo nuevo sin relación; y DEBERÁ
  contar, además de los hechos presentes, las secciones inventadas y «Nadie
  lo dijo», el **arrastre**: las frases que dicen como dicho algo que sólo
  está en el resumen.
  > Regla del autor (D-313 §8): se enciende sólo si los hechos no bajan y el
  > arrastre y las secciones inventadas quedan en 0. La medición la corre la
  > principal.

### 77. Un solo patrón para toda la IA (D-320, 29-10-2026)

> Estudio `clinica-docs/estudio/ia-flujo-facil-2910.md`. El 29-10 el autor no
> supo que `clinica-ai` estaba caído: los bloques desaparecían sin decir nada
> (HAX G1, PAIR «graceful failure»). Los pedidos con consecuencias se aprueban
> de uno en uno, como la cola de Epic AI Charting (sesgo de automatización:
> Goddard 2012, Lyell 2017).

- **AS-548** — CUANDO se pida `GET /api/v1/encounters/:encounterId/assistant/status`
  (`assistant:use` o `assistant:dictate-vitals`, alcance `query`: lo leen el
  médico y enfermería), el sistema DEBERÁ responder, sin llamar a ningún
  modelo:
  - `active`: si la sede de la atención tiene el asistente encendido (AS-161);
  - `service`: `ok`, `unreachable` (`clinica-ai` no responde a `/v1/status`
    o no hay secreto compartido), `ceiling` (lo gastado del mes llega al
    techo de AS-017, o no hay techo) o `not-configured` (la cadena de AS-006
    está vacía);
  - `speech`: `ok`, `no-recognizer`, `no-voice-detection` o `unreachable`,
    con lo que dice `/v1/status` de la voz (AS-048);
  - `demo`: si responde el guion de demostración (AS-029).

  La lectura de `clinica-ai` DEBERÁ hacerse con el plazo de AS-033 y
  guardarse a lo sumo 15 s por proceso, para que abrir varias atenciones no
  multiplique las llamadas. En modo demostración `service` NO DEBERÁ depender
  de `clinica-ai`: el seudonimizador es el falso. Una atención fuera del
  alcance responde 404 como las demás lecturas (EN-121), y sin
  `ASSISTANT_ENABLED`, 404 (AS-026).

  > No es un permiso ni una garantía: dice lo que se sabe ahora. El último
  > fallo real de una acción lo suma la pantalla (AS-550).

- **AS-549** _(D-320, «aceptar todo = una sola petición»)_ — CUANDO se pida
  `POST …/assistant/note-draft/sections/accept` con `If-Match` y
  `{ noteId, content, suggestionIds }`, el sistema DEBERÁ, en UNA
  transacción, guardar `content` en la nota 002 en borrador con las reglas de
  EN-023 y EN-281 y aceptar cada sección nombrada leyendo su texto de la nota
  recién guardada (AS-022), y responder la revisión nueva de la nota y el
  borrador como `GET …/note-draft`. SI la revisión no es la leída, la nota no
  está abierta (AS-094), alguna sección no es de las que la pantalla muestra
  sin decidir o la atención ya no admite contenido nuevo, ENTONCES NO DEBERÁ
  quedar nada: ni la nota cambiada ni ninguna sección aceptada. DEBERÁ dejar
  una sola entrada `UPDATE` de la nota en la bitácora y la decisión de cada
  sección en su fila. Una sección repetida en la lista es un 422.

  > Antes eran 2N peticiones (guardar y enlazar cada sección) y un fallo a
  > medias dejaba la nota con secciones sin enlazar.

- **AS-550** _(solo interfaz; D-320 §1)_ — MIENTRAS AS-548 diga algo distinto
  de `ok`, o la última acción del asistente en esta atención haya fallado por
  el proveedor, `clinica-ai`, el techo o el reconocedor
  (`ASSISTANT_PROVIDER_FAILED`, `ASSISTANT_PSEUDONYMIZER_FAILED`,
  `ASSISTANT_SPENDING_CEILING_REACHED`, `ASSISTANT_LISTENING_UNAVAILABLE`),
  la banda del paciente DEBERÁ mostrar un aviso ámbar con el motivo
  («Asistente sin conexión: escriba a mano», «Sin reconocimiento de voz»,
  «El asistente llegó a su límite del mes») y «Reintentar», que vuelve a leer
  AS-548. Cada acción del asistente afectada DEBERÁ verse deshabilitada con
  su motivo, nunca oculta; la escucha y los signos dichos solo con
  `speech`. CUANDO `active` sea falso, una línea gris «El asistente no está
  activo en esta sede»; las acciones no se muestran (AS-171, D-323). SI la lectura de una
  propuesta falla, ENTONCES su bloque DEBERÁ decirlo con «Proponer de nuevo»,
  nunca convertirse en «no hay».

- **AS-551** _(solo interfaz; enmienda AS-513; D-320 §2)_ — Los diagnósticos,
  la receta, los exámenes y la ficha NO DEBERÁN ofrecer «Aceptar los N»: cada
  propuesta se acepta con su «Aceptar». «Aceptar las N» DEBERÁ quedar solo en
  la nota (AS-101), la hoja del paciente (AS-556) y los signos (AS-553).
  AS-532 queda sin efecto: ya no hay «Aceptar los N» en Diagnósticos.

- **AS-552** _(solo interfaz; enmienda AS-511 y el vocabulario de ESTANDAR-UI
  §6 ter; D-320 §3)_ — Toda propuesta del asistente DEBERÁ aceptarse con
  «Aceptar» («Confirmar» si es ámbar) y rechazarse con «Descartar», en el mismo
  sitio de su fila, sin ✕ suelta. Pedir una propuesta DEBERÁ decirse
  «Proponer», y con una propuesta ya hecha o tras un error, «Proponer de
  nuevo», en la nota, los diagnósticos, la receta y los exámenes. El
  `aria-label` y lo que queda después dicen el efecto («En la receta · Quitar»).

- **AS-553** _(solo interfaz; D-320 §4, §7)_ — La pestaña Signos y la
  preparación DEBERÁN tener una sola entrada de voz, «Escuchar signos», en la
  cabecera, con «Detener». Cada casilla propuesta DEBERÁ tener «Descartar».
  «Guardar signos» DEBERÁ aceptar lo propuesto seguro y guardar la toma en una
  sola petición; MIENTRAS quede una casilla en ámbar sin revisar, «Guardar
  signos» DEBERÁ quedar deshabilitado con el motivo. Un valor dictado que
  reemplaza uno ya escrito («Propuesta · antes 38,5») DEBERÁ contar como
  ámbar hasta que se decida en su casilla: «Descartar» vuelve a lo escrito, o
  se escribe el valor (D-322).

  > Un reconocedor que oye «36,5» donde se midió «38,5» es el error plausible
  > de D-255 §7: la medida de quien midió gana hasta que esa persona decida.

- **AS-554** _(solo interfaz; enmienda AS-512; D-320 §5)_ — Los exámenes
  propuestos DEBERÁN verse solo como filas «Propuesta» dentro de la tabla de
  la orden, con su frase de origen, «Aceptar» y «Descartar»; NO DEBERÁ haber
  otra lista con los mismos exámenes. Un examen fuera del catálogo DEBERÁ
  quedar en ámbar en su fila, nunca como aviso de éxito.

- **AS-555** _(solo interfaz; D-320 §6, §8)_ — La nota firmada NO DEBERÁ
  mostrar marca «del asistente» en sus secciones (lo que se guarda de la
  procedencia no cambia). «De demostración (sin modelo)» DEBERÁ decirse una
  vez, en el resumen de la propuesta, no en cada fila.

- **AS-556** _(solo interfaz; D-320 §1, §9)_ — CUANDO el asistente proponga la
  hoja del paciente, la vista NO DEBERÁ escribir lo propuesto en las casillas:
  cada sección propuesta DEBERÁ verse donde va a quedar con borde punteado,
  «Propuesta», «Aceptar» y «Descartar», y arriba «Aceptar las N». MIENTRAS
  quede una sección propuesta sin decidir, «Guardar» y «Entregar e imprimir»
  DEBERÁN quedar deshabilitados con el motivo: nada propuesto se entrega sin
  decidir.

- **AS-557** _(solo interfaz)_ — MIENTRAS queden secciones del borrador sin
  decidir, junto a «Firmar…» DEBERÁ verse «Quedan N propuestas sin decidir:
  no están en la nota». La barra fija de la atención NO DEBERÁ tapar el final
  del contenido: lo último de la pestaña queda por encima de ella.

### 78. Lo que el asistente envía (estudio `ia-lo-que-se-envia.md` §14, 30-10-2026)

> Observaciones 5, 2 y 1 del estudio: hechos encontrados al leer el código,
> sin decisión clínica.

- **AS-558** _(amplía AS-091)_ — CUANDO el modelo responda a CIE-10 (AS-028),
  a la receta (líneas y consejos, AS-058, AS-466), a los exámenes (AS-104) o
  a la hoja del paciente (AS-412), el sistema DEBERÁ devolver a lo que
  responde los nombres que el seudonimizador quitó y mover de vuelta las
  fechas que desplazó (`dateShiftDays`) **antes** de buscar su frase en la
  nota, en la conversación o en la fuente, y antes de proponerlo. Mover de
  vuelta DEBERÁ tocar solo lo que `clinica-ai` mueve (`privacy/dates.py`):
  un día y mes o un mes y año sueltos, con dos cifras cada parte y tras una
  palabra que anuncia una fecha, nunca un rango, una escala o una cuenta
  («Alta en 2-3 días», «Ingresó con dolor 8/10» quedan como están). Y como el
  deshacer es el mejor esfuerzo (una fecha que el servicio reescribió en otra
  forma no vuelve a la escrita):
  - un nombre de problema con una fecha, un mes o un día de la semana
    (también abreviados), un año o una cifra «N/N» NO DEBERÁ proponerse
    (AS-028); un decimal («8.5 semanas») no es una fecha;
  - las cifras de una fecha como la escribe el médico o el seudonimizador
    (día, mes y año en cifras en cualquier orden, con puntos o con el mes
    abreviado; mes en palabras o abreviado junto a su día o su año; un día
    suelto tras «hasta el», «desde el», «el día», un día de la semana, o
    «del N/N al N/N») NO DEBERÁN respaldar la dosis, la concentración ni la
    duración de una línea de receta (AS-063);
  - una frase de la hoja DEBERÁ descartarse, y contarse como las que fallan
    las cifras (AS-413), si nombra un mes o un día de la semana que su cita no
    nombra, si dice una fecha que su cita no dice entera, si su cita dice un
    día de un mes y la frase no lo lleva entero, o si lleva una cifra que su
    cita tiene solo dentro de ese día («en 15 días» sobre «el 15/11/2026»).
    Un rango o una escala sin mes ni año («48-72 horas», «7/10») NO DEBERÁ
    tomarse por fecha: respalda sus cifras dichas con otras palabras.
    > La fecha de control dicha con otras palabras («en noviembre»,
    > «mañana») se perdía de la hoja (D-324): desde AS-574 la pone el
    > sistema, desde la cita agendada o el Plan.
  > Antes solo se devolvían los nombres: una cita con una fecha corrida no
  > estaba en la nota y la frase se perdía; un texto con fecha salía corrido.
  > Revisión clínica del 30-10-2026 (G1, M1, M2): con la cita ya encontrada,
  > «Regrese a control en enero» sobre una fecha corrida, «hasta el 05/11» como
  > 5 u 11 días y «FUM OCTUBRE DE 2026» en un nombre habrían pasado.
- **AS-559** — Las instrucciones de las nueve lecturas que reciben texto
  seudonimizado (borrador, preguntas, CIE-10, receta, exámenes, ficha,
  preparación, signos de la consulta y hoja) DEBERÁN anunciar, en una sola
  regla compartida, los marcadores que el seudonimizador escribe
  (`[NOMBRE_1]`, `[PROFESIONAL_1]`, `[LUGAR_1]`, `[DIRECCION_1]`, `[ID_1]`,
  `[TELEFONO_1]`, `[EMAIL_1]`, `[URL_1]`); y el seudonimizador de
  demostración (AS-029) DEBERÁ escribir los nombres como `[NOMBRE_n]`.
  > Decían `[PERSONA_1]`, que solo escribía el de demostración.
- **AS-560** _(amplía AS-095, AS-113, AS-124, AS-470, AS-480)_ — Todo dato
  que el sistema mete en un bloque (`<conversacion>`, `<ficha>`, `<nota>`,
  `<preparacion>`, `<fuente>`) DEBERÁ llevar rotas (`‹nota›`) las marcas de
  los cinco bloques que escriba, en cualquier mayúscula y con espacios dentro:
  también la ficha y la fuente de la hoja, que no rompían ninguna. Una línea
  dicha o escrita que trae una marca NO DEBERÁ mandarse en minúsculas ni sin
  tildes: el seudonimizador reconoce a un familiar por la mayúscula.
  > `clinica-ai` conserva desde CAI-027 esas cinco marcas cuando van solas en
  > su línea: un dato que escribiera una cerraría su bloque ante el modelo.

### 79. Lo que el asistente comprueba y lo que sus instrucciones dicen (estudio `ia-lo-que-se-envia.md` §14, 30-10-2026)

> Observaciones 10, 9, 6 y 7 del estudio: hechos encontrados al leer el
> código, sin decisión clínica.

- **AS-561** _(amplía AS-089, AS-499)_ — CUANDO una frase del borrador cite
  una línea de la conversación, el sistema DEBERÁ proponerla en ámbar
  (`not-said`) SI escribe una cifra —en dígitos, en palabras («diez» es 10,
  «ciento veinte» 120, «treinta y siete y medio» 37,5), en fracción («½»,
  «un cuarto»), abreviada («x7d», «c/8h») o pegada a un signo («FC120»)— o
  un lado («derecho», «izq.», «FID», «MII», «bilateral», y el ojo en
  mayúsculas: «OD», «O.I.», «OS», «AO»)
  que su línea no dice. La línea siguiente respalda solo si el reconocedor
  partió allí la frase (`cutLines`); una frase cita una sola línea, y la
  dicha en varias con otra en medio queda en ámbar para que el médico la
  incluya. Una cifra DEBERÁ valer dicha:
  - con el mismo valor en una unidad de la misma magnitud: masa (mcg, mg, g,
    kg), volumen (ml, l), longitud (cm, m) y tiempo (minutos, horas, días,
    semanas); NUNCA entre magnitudes («1 g» no es «una tableta», «5 ml» no
    es «cinco miligramos», «2 semanas» no es «dos días»), y lo que se cuenta
    (tabletas, cápsulas, gotas…) es cada uno su propia magnitud;
  - dicha sin unidad, leída en la unidad habitual de lo que la frase
    escribe (mg o ml para una dosis, kg para un peso, cm o m para una talla):
    «500 mg» o «1 g» sobre «de quinientos» o «de mil» sí, «500 g» no
    (D-325 §5);
  - como cuenta de lo que se toma («dele seis», a cualquier tamaño tras
    «tome» o «dele»; «dos cada ocho horas», hasta cuatro): vale solo por la
    misma cuenta o una cosa entera (tableta, cápsula, sobre, aplicación),
    nunca por una masa, un volumen, una cucharada ni unas gotas; «una al
    día» vale también por «una vez al día» —pero «una vez al día» no vale por
    «una vez a la semana»: la frecuencia lleva su periodo—; una cifra seguida
    de otra cosa («tres medicamentos») no respalda ninguna unidad; y una
    «una», «uno» o «media» de
    dosis escrita así en la frase DEBERÁ estar dicha;
  - como la dicta quien mide o la escribe el reconocedor: «uno sesenta» y
    «un metro sesenta» (1,60 m), «treinta y seis ocho» (36,8), «150 y 8»
    (158), «setenta kilos con quinientos» (70,5 kg), «ocho y media» (8:30),
    «a las ocho» y «ocho de la noche» (8:00 y 20:00: una hora del reloj, que
    solo respalda una hora; una unidad escrita detrás manda: «las 2
    tabletas»); también «08h00», «8 am» y «a las ocho horas», «ayer» (1 día),
    «antier» (2 días); lo unido NO DEBERÁ respaldar sus partes sueltas.
    «1.000» DEBERÁ leerse mil, nunca uno. «Un», «una», «medio» sueltos
    delante de otra cosa son artículos; «2do», «T4», «B12» son nombres. Un
    lado dicho en una cláusula —hasta la puntuación, «sino», «pero», «y»— con
    una negación o un «está bien» en cualquier sitio («no», «sin»,
    «tampoco», «niega», «normal»…; también la cláusula «, no» que la sigue)
    NO DEBERÁ respaldar ningún lado: en la duda, ámbar, también para la frase
    que niega ese lado; tampoco lo respalda si, pasadas las muletillas
    («ah», «bueno», «doctor»), la cláusula siguiente es una negación corta o
    nombra otro lado («¿La izquierda? No, la derecha»), una corrección
    («perdón», «o sea», «mejor dicho»), ni si se dijo en una pregunta que no
    responde un «sí». «Bilateral», «ambos ojos», «cada ojo», «MMII» y
    «bibasal» escritos DEBERÁN estar dichos así, o con «ambos», «los dos» o
    «cada» de un par: «derecho» e «izquierdo» sueltos no hacen «bilateral». Las cifras de una fecha escrita no DEBERÁN juzgarse aquí: las juzga
    AS-368 (`date`). Un periodo escrito («al día», «diaria», «/día», «cada
    noche», «todas las mañanas», «semanal», «al mes», «día de por medio») DEBERÁ estar dicho con otras o
    las mismas palabras: «3 tabletas diarias» sobre «tres a la semana» va en
    ámbar.
  > Antes una frase que citaba una línea existente pasaba aunque cambiara
  > una cifra: «por 7 días» con L8 «por diez días». Límite conocido: las
  > cifras de una línea se comparan como conjunto, y dos de la misma unidad
  > intercambiadas («80 sobre 120» por «120 sobre 80») o la dosis del otro
  > medicamento de la misma línea pasan (D-325 §6). La barrera lee palabras:
  > seis rondas de revisión clínica encontraron siempre otra forma de
  > rodearla, cada vez más rara; lo que queda y si se acepta: D-325 §8.
- **AS-562** _(amplía AS-457)_ — CUANDO la lectura de la preparación lea un
  dictado de signos (AS-457), las instrucciones que recibe el modelo DEBERÁN
  ser las del dictado —solo habla quien mide; toda línea es suya
  (`nursing`); no se descarta «lo que dice el paciente»— con su propia
  versión (`ai_run.prompt_version`), y la barrera NO DEBERÁ dejar fuera una
  medida porque el modelo atribuya su línea al paciente, salvo que esa línea
  diga una estimación («como», «creo», «más o menos», «casi»…), que NO
  DEBERÁ proponerse (revisión clínica M4; si debe ser duda: D-325 §4).
  _Enmendado por AS-570 (D-325 §4, 31-10-2026): toda línea que el modelo
  da al paciente queda en duda, sea o no una estimación._
  > Antes el dictado recibía las de la conversación de la preparación, que
  > hablan de enfermera y paciente y piden no dar lo que dice el paciente.
- **AS-563** — El JSON de ejemplo de cada instrucción que pide una respuesta
  con esquema (borrador, preguntas, CIE-10, receta, exámenes, ficha,
  preparación, dictado, signos de la consulta y hoja) DEBERÁ ser una
  respuesta válida de ese esquema con todas sus claves, y la forma de cada
  objeto anidado escrita: `heightPosition` como
  `{"position", "line", "quote"}`. Cada clave del esquema de la receta
  DEBERÁ tener su regla: `instructions` es cómo tomar el medicamento que la
  nota escribe y ningún otro campo recoge, copiado de la nota.
- **AS-564** _(amplía AS-064)_ — La elección del medicamento y la
  presentación (AS-064) DEBERÁ recibir la forma de cada línea con el nombre
  de la lista de formas de la receta («Cápsula»), no su código
  (`CAPSULE`), y sus instrucciones DEBERÁN decir que esa forma es la de la
  lista, no la escrita.
  > El modelo de la lectura ya convirtió lo escrito en un código
  > (`knownCodes`); lo escrito no se guarda.

### 80. Identificadores y texto entre ángulos (estudio `ia-lo-que-se-envia.md` §14, obs. 12, 30-10-2026)

> Hechos encontrados al leer el código, sin decisión clínica. `clinica-ai`
> amplía lo que quita en CAI-028; la API no depende de que acierte.

- **AS-565** _(amplía AS-025, AS-030)_ — SI el texto que devuelve el
  seudonimizador lleva todavía un correo, una cédula o un RUC —seguidos (diez
  o trece cifras) o por grupos desde la provincia con un mismo separador
  («17 1234 5675», «171 234 5675», «17.1234567.5», «17-1234567-5»,
  «1712345675-001»)—, un número de historia (HC y diez cifras) o un teléfono
  con su prefijo, como se escriba («(02) 234-5678», «099 123 4567»,
  «+593 99 123 4567», «593 99 123 4567», «022345678»), también con cifras de
  otra escritura o espacios no separables, ENTONCES el sistema NO DEBERÁ
  mandar nada al modelo. La comprobación DEBERÁ ser una sola para el
  adaptador (AS-030) y para las nueve funciones, y lineal en el largo del
  texto. Una fecha y lo que la sigue («05-10-2026 10:30», «FUM 15 10 2026 12
  semanas»), una presión, una dosis o un recuento («250 000», «1 500 000»)
  NO DEBERÁN tomarse por identificador.
  > Antes la comprobación de las funciones solo veía las cifras seguidas, era
  > cuadrática (33 s para 200 000 caracteres) y la del adaptador era otra; un
  > teléfono fijo con espacios quedaba a `clinica-ai` (que amplía lo suyo en
  > CAI-028 y CAI-029).
- **AS-566** _(amplía AS-560; CAI-027)_ — CUANDO el adaptador mande un texto a
  `clinica-ai`, toda etiqueta de HTML (`<i>`, `</p>`, `<br>`, con atributos o
  sin ellos) DEBERÁ ir fuera entera, con un espacio en su lugar, y todo otro
  «<» que `clinica-ai` tomaría por el comienzo de una etiqueta —seguido de una
  letra de cualquier escritura, de «/» y una letra, de «!» o de «?»— DEBERÁ
  ir seguido de un espacio, salvo las cinco marcas de bloque solas en su
  línea: lo que un paciente o un médico escribió entre «<» y «>» llega al
  modelo con sus palabras y sus signos («me duele < mucho>», «TSH < LIN y T4

  > LSN»), y un nombre anunciado tras el signo sigue reconociéndose (CAI-029).
  > Una comparación («Sat < 90 … FC > 100», «<3 días») NO DEBERÁ cambiar.
  > `clinica-ai` borra toda etiqueta salvo las cinco marcas (CAI-027), y con
  > ella lo que había dentro, sin rastro. Quitar solo los ángulos convertía
  > «<P3» en «P3» y pegaba el nombre de una etiqueta a la palabra
  > («iKaren/i»), que ya nadie reconocía (revisiones de 30-10-2026).

- **AS-567** _(enmienda AS-474; estudio §14, obs. 11)_ — Los diagnósticos
  anteriores que recibe la lectura de los problemas (AS-474) DEBERÁN ser
  solo los de la sede de la atención (EN-121), como en el borrador y las
  preguntas (AS-470), cualesquiera que sean las sedes que lee quien la pide.
  Lo que la pantalla muestra con el alcance de quien lee (AS-027) no cambia.
  > Antes la lectura mandaba al proveedor los diagnósticos de todas las sedes
  > que lee el médico: más de lo necesario para nombrar los problemas de
  > esta atención (minimización de datos).
- **AS-568** _(amplía AS-499 y AS-561)_ — CUANDO una frase del borrador vaya
  en ámbar porque escribe lo que su línea no dice (AS-561), su motivo
  (`doubt`) DEBERÁ ser `figure` si solo es una cifra (con su unidad),
  `side` si solo es un lado (también un ojo) y `period` si solo es un
  periodo («al día», «semanal»; una frecuencia cambiada —«una vez a la
  semana» por «una vez al día»— es un periodo, no una cifra y un periodo);
  SI escribe más de una cosa así —dos cifras, una cifra y un lado— o una
  fecha que nadie dijo (`date`) con cualquiera de ellas, ENTONCES DEBERÁ ser
  `not-said` (revisión clínica I-1, I-2; D-328). La pantalla DEBERÁ mostrar «Esa cifra
  nadie la dijo», «Ese lado nadie lo dijo» y «Esa frecuencia nadie la
  dijo», y «Nadie lo dijo» solo para `not-said`.
  > Antes toda frase así decía «Nadie lo dijo», aunque su línea existía y
  > solo cambiaba una cifra: el médico no sabía qué revisar.
- **AS-569** _(amplía AS-561 y AS-568; D-325 §3)_ — CUANDO la línea que
  cita una frase del borrador diga un lado de una parte del cuerpo, el
  sistema DEBERÁ exigir ese lado a esa parte. La parte es la palabra antes
  del lado, pasando las comas, las palabras de función, las muletillas
  («doctor», «bueno»), las negaciones, «sino», «pero», «sobre todo»,
  «principalmente», «lado», «parte» y el otro lado («la rodilla, doctor, la
  derecha», «la cabeza del lado izquierdo»); o la de después en «la parte
  derecha de la barriga», «ambos», «los dos», «cada»; nunca más allá de una
  pregunta o un punto. Las formas en plural y en diminutivo valen («rodillas»,
  «rodillita»). ENTONCES:
  - SI la frase escribe esa parte y ninguna de las veces que la escribe tiene
    un lado cerca —hasta dos palabras antes y cuatro después, dentro de la
    oración; «el otro ojo» cuenta—, DEBERÁ proponerla en ámbar con el motivo
    `side-left-out` («Dolor de rodilla» sobre «me duele la rodilla
    derecha»);
  - SI el lado más cercano a esa parte en la frase no es uno de los dichos de
    esa parte, DEBERÁ ir en ámbar (`side`), aunque ese lado se dijera de otra
    («Dolor en rodilla y tobillo derechos» sobre «la rodilla izquierda y el
    tobillo derecho») (revisión clínica G2).
    Cada parte omitida o cambiada se cuenta como una cosa para AS-568 (D-328:
    con otra, `not-said`). Un lado dicho en una cláusula negada o preguntada
    DEBERÁ pedirse igual (D-325 §7: en la duda, ámbar). La pantalla DEBERÁ
    mostrar «Falta el lado que se dijo»: «Ese lado nadie lo dijo» sería falso.
  > Antes la barrera miraba lo que la frase escribe, no lo que calla: el
  > lado perdido al resumir pasaba en verde, y un lado dicho de otra parte
  > tapaba uno cambiado. Límites conocidos: una palabra que absorbe la parte
  > («otalgia», «dolor torácico» por «el pecho»), un lado dicho abreviado
  > («FID») o en otra línea que no sea la citada ni la siguiente cortada
  > («¿Cuál rodilla?» / «La derecha.») no se ven; una segunda mención de la
  > parte sin lado en otra frase sale en ámbar (D-332).
- **AS-570** _(enmienda AS-562; D-325 §4)_ — CUANDO la lectura de un
  dictado de signos (AS-457) reciba una línea que el modelo da al paciente,
  el sistema NO DEBERÁ proponer como medida ningún valor de esa línea —ni el
  que da el modelo ni el que leen las reglas, tampoco uniéndola con la línea
  anterior («Peso.» / «Setenta kilos.»)—, sea o no una estimación, y DEBERÁ
  dejar su casilla vacía y marcada en duda (`unclear` en la respuesta),
  salvo que quien mide diga ese valor en su propia línea, que se propone, o
  que la línea hable de otro momento (AS-514), que no cuenta. Las líneas del
  paciente NO DEBERÁN confirmar lo que leen las reglas (`measuredText`). En
  una conversación, lo que dice el paciente sigue fuera (AS-247).
  > Antes una medida que el modelo daba al paciente entraba como de quien
  > mide, y una estimación que él dejaba fuera la completaban las reglas.
- **AS-571** _(amplía AS-561; D-325 §5)_ — SI una frase del borrador nombra
  la levotiroxina —o «tiroxina», «L-tiroxina», la liotironina, «Eutirox»,
  «Euthyrox», «Synthroid»— y escribe en su misma cláusula (hasta una coma,
  un «;», un punto o una «y») una masa que su línea dice sin unidad,
  ENTONCES DEBERÁ proponerla en ámbar (`figure`), en cualquier unidad
  escrita: «levotiroxina de cien» no respalda «100 mcg» ni «100 mg». Las
  cifras de otra cláusula («y metformina 850 mg») se leen como antes. Qué
  otros fármacos en microgramos y qué marcas entran: D-332.
  > Antes «100 mg» pasaba sobre «de cien», leído en la unidad habitual de
  > una dosis.

### 81. Los exámenes y la autorización de grabar (D-254 §6, 31-10-2026)

> Hecho encontrado en la revisión de `fix/privacidad-telefono-residual-3110`.
> D-254 §6 se aceptó creyendo que los exámenes solo leían la nota; si deben
> leer la conversación con la autorización (lo construido) o nunca, y qué ve
> el médico al revocarse, es D-330.

- **AS-572** _(enmienda AS-103 y AS-169; D-254 §6)_ — CUANDO el profesional
  de la atención pida «Proponer exámenes» (AS-103), el sistema DEBERÁ
  incluir la transcripción solo si la autorización de grabar del paciente
  está vigente (AS-165), con la misma comprobación que el borrador y las
  preguntas; SI no lo está, ENTONCES DEBERÁ leer solo la nota, sin que nada
  de la conversación llegue al seudonimizador ni al modelo, y SI la nota no
  tiene texto, DEBERÁ rechazarlo con `ASSISTANT_NOTE_EMPTY` sin llamar a
  nadie, aunque haya transcripción. Pedirlos NO DEBERÁ rechazarse por falta
  de la autorización (AS-169); pero SI la autorización se revoca mientras la
  lectura se prepara, ENTONCES el sistema DEBERÁ comprobarla de nuevo justo
  antes de llamar al modelo y rechazarla con
  `ASSISTANT_RECORDING_NOT_AUTHORIZED` sin llamarlo; pedirla otra vez lee la
  nota sola.
  > Antes «Proponer exámenes» mandaba al proveedor lo ya transcrito aunque
  > el paciente hubiera revocado: el borrador, las preguntas, la preparación
  > y los signos sí lo comprobaban. Mostrar al profesional una propuesta ya
  > leída de la conversación (AS-106) y el certificado dicho (AS-299) leen la
  > transcripción sin enviarla y no cambian.

### 82. La autorización de grabar, justo antes del modelo (AS-169, 31-10-2026)

> Hecho encontrado en la revisión clínica de
> `fix/ia-examenes-sin-autorizacion-3110` (I-2), sin decisión clínica: AS-169
> ya dice que sin la autorización la conversación no llega al proveedor y que
> el borrador que se está redactando se cancela. Lo que vuelve de las demás
> lecturas tras revocar, y el `EXPORT` de lo que no salió, es D-333.

- **AS-573** _(enmienda AS-169; como AS-572 para los exámenes)_ — CUANDO el
  borrador (AS-086), la lectura de la ficha que lo sigue (AS-260), las
  preguntas (AS-119), la preparación (AS-245), los signos de la consulta
  (AS-427) o el dictado (AS-458) vayan a mandar al modelo la conversación o
  lo dicho, el sistema DEBERÁ comprobar de nuevo la autorización de grabar
  del paciente justo antes de llamarlo, además de al empezar, y otra vez
  antes de pasar la petición al siguiente proveedor de la cadena (AS-007),
  también en los exámenes (AS-572); SI se revocó entre medias, ENTONCES NO
  DEBERÁ llamarlo y DEBERÁ responder como responde
  sin ella: el borrador queda fallido con
  `ASSISTANT_RECORDING_NOT_AUTHORIZED`, la ficha no se lee, las preguntas, la
  preparación y los signos se rechazan con
  `ASSISTANT_RECORDING_NOT_AUTHORIZED` (sin leerse por reglas) y el dictado
  lo leen las reglas. Y SI se revoca mientras el modelo redacta el borrador,
  ENTONCES el sistema DEBERÁ comprobarla al volver la respuesta y cancelarlo
  (`ASSISTANT_DRAFT_CANCELLED`, AS-169) sin guardar nada de él ni leer la
  ficha, aunque la escucha esté cerrada.
  > Antes la autorización se preguntaba solo al empezar: la lectura de la
  > ficha sale hasta 60 s después del borrador, y con la escucha cerrada
  > nada la cancelaba al revocar. Lo que el modelo ya recibió antes de
  > revocar no se recupera; lo que se lee de la transcripción solo para
  > mostrarla (AS-106, AS-263, AS-299, el resumen del borrador) no sale y
  > no cambia.

### 83. La fecha de control de la hoja la pone el sistema (D-324 b, 31-10-2026)

> El seudonimizador corre las fechas antes de mandarlas al modelo (AS-558):
> la fecha de control que el modelo dice con otras palabras («en noviembre»,
> «mañana») sale corrida, y la barrera la descartaba. Decidido por el autor el
> 31-10-2026 (D-324 b): la fecha de control no pasa por el modelo. Qué cita
> cuenta como control lo propone D-334; esto es lo prudente mientras tanto.

- **AS-574** _(amplía AS-411; D-324 b)_ — CUANDO se proponga la hoja
  (AS-411), «Cuándo volver» DEBERÁ empezar por la fecha que pone el sistema,
  sin pasar por el seudonimizador ni por el modelo:
  - SI el paciente tiene una **próxima cita** —su primera cita (no un
    bloqueo) reservada o confirmada y sin liberar, que ocupa la agenda o es
    un sobrecupo, que empieza después del instante de la propuesta (reloj de
    la aplicación), en la sede y con el profesional de la atención, que no es
    la cita de la propia atención y que se reservó **después de empezar la
    atención**—, ENTONCES la línea «Su próxima cita es el {día de la semana}
    DD/MM/AAAA a las HH:MM.», en `America/Guayaquil`, como la hoja escribe
    sus fechas. «Próxima cita» y no «cita de control»: la agenda dice cuándo,
    no para qué;
  - SI no la tiene, ENTONCES cada frase del Plan firmado que nombra el
    control o la vuelta («control», «ctrl», «cita», «consulta»,
    «reconsulta», «seguimiento», «retorno», «subsecuente», «regrese»,
    «vuelva», «volver», «regresar», «revisión», «venga», «acuda») y dice una
    fecha (día y mes, o un día tras «el», «del», «al», «hasta», «desde», con
    «/», «-» o «.»), un mes o un día de la semana, **tal cual** la escribió
    el médico, una por línea y en su orden, sin la marca de lista. Una frase
    no se parte en un título ni un mes abreviados («Dr.», «Lcda.», «nov.»)
    ni en una inicial («a. m.»), sí tras una dosis («c/8h.»). NO DEBERÁ
    copiarse la frase que dice «control de» algo (una medición), la que
    niega el control justo antes («no requiere control», «no regresar») o
    habla de volver al trabajo o a clases, la que solo dice fechas
    anteriores al día de la propuesta (en cifras, con año de dos o cuatro
    cifras, o con el mes en palabras y su año), la que escribe una dosis, ni
    la que nombra un medicamento (AS-414), que se cuenta en `dropped`;
  - SI no hay ninguna de las dos, ENTONCES el sistema NO DEBERÁ añadir
    línea, y las frases del modelo pasan por las barreras de AS-412 a AS-414
    y AS-558 como antes.

  CUANDO el sistema ponga su línea, una frase del modelo que diga una fecha,
  un mes o un día de la semana en «Cuándo volver», o en «Lo que tiene» o
  «Qué hacer en casa» junto a una palabra de vuelta, NO DEBERÁ proponerse y
  DEBERÁ contarse en `dropped`: el papel dice una sola fecha de vuelta. Un
  signo de alarma con su plazo («Fiebre que persiste hasta el lunes: vaya a
  emergencias») y un cuidado con su día («No moje la herida hasta el
  martes») se quedan.
  Un rango o una escala («48-72 horas», «7/10») no es una fecha, y un plazo
  sin fecha («Regrese en 15 días») sigue siendo del modelo. Las líneas del
  sistema van primero y cuentan en el tope de frases de la sección. Las
  instrucciones de la hoja DEBERÁN pedir al modelo que no escriba fechas ni
  días de una cita o un control en ninguna sección.
  > Antes, «Regrese a control en noviembre» sobre una fecha corrida podía
  > decir el mes equivocado, y la barrera de AS-558 la descartaba: la hoja
  > quedaba sin fecha de control. Lo que la cita dice después de proponer la
  > hoja (otra fecha, anulada) no la cambia, ni después de entregarla
  > (AS-410): D-334 §3. Qué cita cuenta, y un plazo del modelo que no
  > coincide con la cita: D-334 §1, §2. Revisión clínica y de código del
  > 31-10-2026 (G1–G3, I1–I3): la frase del Plan con fecha no reconocida ya
  > no se pierde frente a `main`, no salen dos fechas, y una cita reservada
  > antes de la atención no se rotula como su control.

### 84. El audio temporal de la escucha (ADR-014 E1, D-336 §1, 01-11-2026)

Todo lo de esta sección vale sólo DONDE `ASSISTANT_AUDIO_RETENTION` esté
encendido; apagado, rige AS-053. Un **trozo** es audio seguido de una escucha
(atención y ámbito, AS-241) de como mucho **30 s**, con su inicio y su fin en
el reloj de la escucha (AS-049). El **depósito** es `ASSISTANT_AUDIO_BUCKET`
del almacén de objetos (`S3_ENDPOINT`), distinto del de adjuntos
(`S3_BUCKET`). Cada trozo tiene una fila en `listening_audio_chunk` —sin el
audio— que dice que existe y si espera su borrado.

- **AS-575** — CUANDO la escucha reenvíe a `clinica-ai` la parte nueva de una
  trama (AS-049), el sistema DEBERÁ juntarla, en memoria, en el trozo en
  curso, y escribir el trozo cuando llegue a 30 s (5 s con la pasada
  definitiva encendida, AS-582), cuando lo siguiente no
  empiece donde acaba, al pausar y al cortarse el canal (AS-050, AS-051) o
  al apagarse la API; cada trozo DEBERÁ escribirse **una sola vez**,
  **cifrado en la aplicación** con AES-256-GCM y la clave
  `ASSISTANT_AUDIO_KEY`, con un nonce propio y su nombre como dato
  autenticado, de modo que el almacén nunca vea el audio en claro ni se
  pueda cambiar un trozo por otro. Lo que la escucha no reenvía —lo que ya
  recibió, lo de un canal que no tiene la captura (AS-054), lo de una
  escucha que no se abrió (AS-045, AS-165)— NO DEBERÁ escribirse.
  > El audio que se repite tras una reconexión (AS-060) ya lo descarta
  > AS-049 antes de llegar aquí; lo que un reinicio reenvía desde el reloj
  > guardado (cada 5 s) sobre un trozo ya escrito se recorta, y la base
  > rechaza dos trozos que se solapen (`listening_audio_chunk_no_overlap`):
  > no se guarda dos veces. Mientras el depósito no esté listo (AS-580),
  > no se escribe nada.
- **AS-576** — CUANDO se pida el audio de una atención y un ámbito entre
  `t0` y `t1` del reloj de la escucha, el sistema DEBERÁ dar, en orden de
  inicio, los trozos que se solapan con ese intervalo, recortados a él y
  descifrados, sin los que esperan su borrado; y SI un trozo no se puede
  descifrar o no está en el depósito, ENTONCES DEBERÁ fallar sin dar audio
  de otro sitio.
  > Es la interfaz que leerá la pasada definitiva (ADR-014 E2). Un tramo
  > que no se pudo guardar (AS-579) es un hueco: se ve en los inicios de lo
  > devuelto.
- **AS-577** — El sistema DEBERÁ borrar del depósito y de
  `listening_audio_chunk` todo el audio de una atención y un ámbito:
  - CUANDO se detenga su escucha (AS-050) —con la pasada definitiva
    encendida, cuando sus palabras queden guardadas (AS-583)— o se cierre
    porque la atención ya no admite contenido (AS-059);
  - SI se revoca la autorización de grabar o se apaga el asistente de la
    sede con la escucha abierta (AS-166, AS-163), ENTONCES de inmediato, sin
    escribir antes lo que estaba juntando;
  - CUANDO se descarte la escucha de la preparación (AS-461), también sin
    escribir lo que estaba juntando;
  - CUANDO se borren ahora las transcripciones (AS-520, AS-521), el de las
    mismas atenciones que ese borrado alcanza (AS-530; D-337 §1): la
    respuesta llega con el audio marcado, y lo que el depósito no borre en
    ese momento lo termina el barrido.

  NO DEBERÁ tocar el audio de otra atención ni el del otro ámbito. El
  motivo de un cierre por la comprobación de la escucha sale de su código:
  `authorization-revoked`, `assistant-off` (la sede apagada o la atención
  fuera del alcance), `listening-stopped` (otro profesional, o empezó la
  consulta) o `attention-closed`.
- **AS-578** — Al arrancar y **cada hora**, con el reloj de la aplicación y
  no `now()` de PostgreSQL, el sistema DEBERÁ borrar el audio guardado hace
  más de **23 h** —así ninguno pasa de **24 h** antes del barrido
  siguiente—, el de las atenciones que ya no admiten contenido, el de las
  fichas sin la autorización de grabar vigente (AS-165) y el que espera su
  borrado. Dos barridos NO DEBERÁN correr a la vez, y una atención cuya
  autorización no se pueda leer NO DEBERÁ impedir borrar las demás.
  > Recoge la escucha abandonada, la API caída y la autorización revocada
  > con la escucha en pausa, cuando ningún canal la comprueba (a lo sumo una
  > hora: D-337 §2). El plazo de 24 h lo decidió el autor (D-336 §7).
- **AS-579** — SI el depósito no responde al borrar, ENTONCES el sistema
  DEBERÁ reintentarlo y, si sigue sin responder, dejar los trozos marcados
  en la base como pendientes —sin el audio—, no darlos en la lectura de
  AS-576, y el barrido (AS-578) DEBERÁ volver a borrarlos. SI no responde al
  escribir, ENTONCES la escucha DEBERÁ seguir sin pausarse ni decirlo a la
  pantalla, y el trozo DEBERÁ quedar pendiente de borrar. Ninguna petición
  al depósito DEBERÁ esperar más de **15 s** (**2 s** para conectar): uno
  que acepta la conexión y no contesta no detiene los borrados de detrás.
  > La pasada en vivo no depende del audio guardado; perderlo sólo deja a la
  > definitiva sin ese tramo.
- **AS-580** — Cada trozo que el depósito tomó y cada borrado DEBERÁN
  dejar una fila en `listening_audio_event` con la atención, el ámbito, si
  se guardó o se borró, el motivo (un código), cuántos milisegundos de
  audio, quién —la cuenta que escuchaba, o la que **pidió** el borrado
  aunque lo termine otro o el barrido; nadie, si lo pidió el barrido— y
  cuándo, con el reloj de la aplicación; ninguna DEBERÁ llevar audio ni la
  clave, y la base NO DEBERÁ admitir cambiarlas ni borrarlas. Un trozo cuyo
  guardado falló deja sólo su `ERASED` con `store-failed`. Al arrancar con
  el interruptor encendido, y en cada barrido hasta lograrlo, el sistema
  DEBERÁ crear el depósito si no existe —una negativa no es «no existe»—,
  darle una regla de ciclo de vida que borre todo objeto de más de **1
  día** y rechazarlo si guarda versiones o bloquea objetos; hasta entonces
  NO DEBERÁ escribir audio. SI falta la clave —32 bytes al azar en base64
  estándar, no todos iguales—, faltan las credenciales del almacén, no se
  nombra el depósito, el depósito es el de adjuntos o, en producción, el
  almacén no es `https` —salvo `http` a esta máquina: `localhost`,
  `127.0.0.1`, `::1`, los mismos hosts que AS-032—, ENTONCES la API NO
  DEBERÁ arrancar, y el error NO DEBERÁ incluir la clave. MIENTRAS el interruptor esté apagado y quede
  audio en el índice, la API DEBERÁ decirlo en el log al arrancar.
  > La regla del depósito es la red bajo el barrido: un trozo escrito cuya
  > fila no llegó a la base se borra igual al día siguiente (S3 y MinIO lo
  > hacen en su propio barrido: entre 24 y 48 h). Nombrar el depósito evita
  > que dos API sobre el mismo MinIO —una rama con la base copiada— borren
  > el audio de la otra. Con varias réplicas de la API el orden de guardar y
  > borrar ya no está garantizado; hoy hay una (D-247 §5). Revisión del
  > 01-11-2026 (código, clínica y seguridad). El almacén en la misma máquina
  > por `http` no cruza ninguna red —el audio ya va cifrado (AS-575)—; lo
  > exige una instalación de un solo equipo con MinIO local, como la del
  > autor (fix/audio-almacen-local, 01-11-2026). Un nombre `.localhost` u
  > otro host por `http` siguen sin arrancar.

### 85. La pasada definitiva conducida por la API (ADR-014 E4a, D-336 §1, 01-11-2026)

Todo lo de esta sección vale sólo DONDE `ASSISTANT_FINAL_PASS` esté encendido;
apagado —lo está por defecto— la escucha sigue como dicen AS-575 a AS-580. La
**pasada definitiva** es `POST /v1/speech/final-pass` de `clinica-ai`
(CAI-036): vuelve a oír el audio guardado (AS-576) con solape y contexto y
responde **palabras confirmadas** `{text, startMs, endMs}` en el reloj de la
escucha (AS-049). El **avance** de una escucha (atención y ámbito, AS-241) es
hasta dónde está confirmado (`confirmedUntilMs`), desde dónde se pide el audio
la próxima vez (`resumeFromMs`), hasta dónde hay audio oído, si queda la
pasada de cierre y, si algo no se pudo volver a oír, por qué. Se guarda en
`listening_final_pass`, sin audio ni texto. Nada de lo que lee hoy la escucha
—la pantalla, el borrador, los signos, las preguntas, los exámenes— lee
todavía las palabras: eso es ADR-014 E5; la persona de cada palabra es E4b.

- **AS-581** — SI `ASSISTANT_FINAL_PASS` está encendido sin
  `ASSISTANT_AUDIO_RETENTION` o sin `ASSISTANT_AI_SERVICE_SECRET`, ENTONCES
  la API NO DEBERÁ arrancar. MIENTRAS esté apagado, el sistema NO DEBERÁ
  llamar a la pasada definitiva ni escribir en `transcript_word` ni en
  `listening_final_pass`.
- **AS-582** _(enmendado por AS-670, D-423 B, 03-12-2026: por tramos, sin `context` ni `lastWords`)_ — CUANDO la escucha guarde un trozo de audio (AS-575), el
  sistema DEBERÁ pedir la pasada definitiva sobre el audio guardado desde
  `resumeFromMs` hasta el final de lo oído, con `confirmedUntilMs`, el texto
  de las últimas **200** palabras confirmadas como `context` y las últimas
  **8** tal como se respondieron como `lastWords`, y como mucho **150 s** de
  audio por petición (lo demás, en las siguientes). DEBERÁ haber como mucho
  **una** petición en curso por escucha: lo que llega mientras tanto se pide
  junto en la siguiente. Con la pasada encendida los trozos duran como mucho
  **5 s**, que es cada cuánto se pide (CAI-041).
  > Lo que se manda es exactamente lo que respondió la llamada anterior
  > (`planes/feat-pasada-definitiva-palabras.md`, «Para E4»): el contexto y
  > las últimas palabras salen de las palabras guardadas, no de otra copia.
  > Sin ninguna palabra aún —todo fue silencio— se pide desde lo confirmado,
  > y las últimas palabras sólo van cuando el audio empieza antes de lo
  > confirmado: `clinica-ai` rechaza lo primero sin ellas (422) y, sin solape,
  > tomaría una primera palabra nueva por repetida (revisión del 01-11-2026).
- **AS-583** — CUANDO se detenga la escucha (AS-050), el sistema DEBERÁ
  escribir el trozo en curso en vez de soltarlo, marcar el avance como
  pendiente de cierre y pedir una última pasada con `final` hasta donde se
  detuvo; sólo con sus palabras guardadas DEBERÁ borrar el audio de lo
  confirmado (`transcript-final`, AS-577), en vez de al detener. El
  «Detener» NO DEBERÁ esperar a la pasada. SI el proceso cae entre guardar
  las palabras y borrar su audio, ENTONCES el reintento de AS-585 DEBERÁ
  borrarlo.
- **AS-584** — Las palabras confirmadas DEBERÁN guardarse en
  `transcript_word` —atención, ámbito, orden, inicio y fin en el reloj de la
  escucha, texto, y una persona vacía que llenará E4b— en la **misma
  transacción** que mueve el avance, y sólo SI el avance sigue como estaba
  cuando se pidió y la escucha no se dio por terminada: una respuesta que
  llega tarde, dos veces o después de revocar NO DEBERÁ guardar nada. La base
  NO DEBERÁ admitir cambiar una palabra (AS-052), dos con el mismo orden en
  una escucha, una sin texto o de más de 200 caracteres, una que termine
  antes de empezar, ni un avance cuyo `resumeFromMs` pase de lo confirmado o
  lo confirmado de lo oído.
- **AS-585** — El avance DEBERÁ sobrevivir a un reinicio de la API y de
  `clinica-ai`: la escucha reanudada sigue desde él, y lo pendiente de cierre
  DEBERÁ volver a pedirse al arrancar y cada **5 min**, también el de una
  escucha detenida cuyo cierre no llegó a marcarse. Un reinicio en cualquier
  momento NO DEBERÁ duplicar ni perder palabras.
- **AS-586** — SI `clinica-ai` no responde, tarda más de **120 s**, o
  responde 401, 403, 429 o 5xx —un secreto cambiado es un fallo de la
  instalación, no del audio—, ENTONCES la escucha en vivo DEBERÁ seguir igual, el
  avance NO DEBERÁ moverse, y se volverá a pedir con el trozo siguiente o,
  pendiente de cierre, como dice AS-585 —una escucha tras otra—, con el
  audio guardado hasta el barrido (AS-578); y un tramo que no es el último y
  no confirma nada se vuelve a pedir entero, con `final`. SI responde otra negativa (404 con la pasada apagada
  allí, 4xx), ENTONCES lo pedido DEBERÁ darse por perdido: el avance salta
  al final de lo pedido con el motivo `final-pass-refused`, y en el cierre
  el audio se borra. Ningún registro DEBERÁ llevar audio ni texto (AS-058).
- **AS-587** — SI el audio que toca pedir tiene un hueco de más de **2 s**
  —un trozo que no se guardó (AS-579) o que ya se borró (AS-578)—,
  ENTONCES el sistema DEBERÁ pedir con `final` lo que hay antes del hueco,
  seguir desde donde vuelve a haber audio y dejar el motivo
  `audio-missing`, sin inventar lo que falta; un hueco de hasta 2 s se manda
  como silencio. ANTES de cada petición DEBERÁ comprobar que la atención
  admite contenido (AS-059) y que la autorización de grabar sigue vigente
  (AS-165); SI no, ENTONCES NO DEBERÁ pedir nada más, el avance DEBERÁ
  terminar con `attention-closed` o `authorization-revoked` y su audio
  borrarse; y lo mismo DEBERÁ comprobar con la respuesta, antes de guardarla.
  CUANDO la escucha se cierre por revocar, apagar la sede o cerrar
  la atención (AS-166, AS-163, AS-059), la petición en curso DEBERÁ
  cortarse y el avance terminar con ese motivo.
  > Un motivo, una vez puesto, no se quita: la definitiva de esa escucha
  > queda «incompleta», y E4b lo dirá en pantalla. Lo que no se confirmó
  > antes de cerrar la atención (firmar con el alta) se pierde con el
  > audio: qué hacer lo decide el autor (D-338; recomendación: en E5 la
  > firma espera a la definitiva).
- **AS-588** — CUANDO se descarte la escucha de la preparación (AS-461), el
  sistema DEBERÁ cortar la petición en curso, borrar las palabras de esa
  tanda como las líneas y llevar el avance al final de lo oído; SI lo
  anterior a la tanda no estaba confirmado aún —o no se sabe dónde empezó
  la tanda—, ENTONCES DEBERÁ dejar el motivo `listening-discarded`, porque
  eso se pierde con el audio. Y la purga (AS-057) y «Borrar ahora» (AS-520, AS-530) DEBERÁN borrar las
  palabras con las mismas reglas que las líneas.
  SI no se pudo escribir el final de la pasada, ENTONCES el sistema DEBERÁ
  borrar igualmente las palabras de la tanda junto con sus líneas.

### 86. Quién dijo cada palabra, los turnos y una conversación para todos (ADR-014 E4b y E5, D-338, D-339, 01-11-2026)

La capa C de `clinica-ai` (E3) dice, para cada palabra confirmada, quién la
dijo: `profesional` por la huella, `otra-1` a `otra-4` en el orden en que cada
voz habló por primera vez, o `no-se`; y, al oír más, corrige palabras ya
respondidas (`voiceChanges`). Aquí se guardan como `professional`, `other-1`
a `other-4` y `unsure`. Un **turno** es lo que una misma voz dijo seguido. El
interruptor `ASSISTANT_FINAL_TURNS_READING` (apagado de fábrica) hace que los
lectores lean los turnos en vez de las líneas en vivo; se enciende por defecto
sólo con el resultado de las grabaciones del autor (ADR-014 §6).

- **AS-589** _(enmendado por AS-671, D-423 B: las palabras de la pasada definitiva llegan sin voz; las pone la pasada entera)_ — MIENTRAS `ASSISTANT_FINAL_PASS` esté encendido, cada petición a
  la pasada definitiva DEBERÁ llevar `voices` con la sesión de la escucha
  —su ámbito y su atención, la misma en todas sus peticiones— y la huella de
  quien abrió la escucha (AS-045) SÓLO MIENTRAS esa huella valga para una
  escucha en ese momento (AS-314); desde que la retire o pierda el permiso,
  sin ella (D-277). CUANDO la respuesta traiga la voz de una palabra, el
  sistema DEBERÁ guardarla en esa palabra con fuente `MODEL`; sin voz, la
  palabra NO DEBERÁ decir de nadie.
- **AS-590** _(retirado por AS-671, D-423 B, 03-12-2026: ya no hay `voiceChanges`)_ — CUANDO la respuesta traiga `voiceChanges`, el sistema DEBERÁ
  cambiar, en la misma transacción que guarda las palabras nuevas, la voz de
  las palabras ya guardadas con ese inicio y ese fin, **salvo** las corregidas
  a mano (AS-594) y las que empiezan antes de `voices.fromMs` (las que
  `clinica-ai` ya no recuerda se conservan). Nunca el texto, los tiempos ni
  el orden. Con el avance de la escucha terminado (DONE), la base NO DEBERÁ
  admitir que el modelo cambie una voz; y una palabra corregida a mano NO
  DEBERÁ volver a la del modelo.
- **AS-591** _(retirado por AS-671, D-423 B, 03-12-2026: `clinica-ai` no guarda voces que olvidar)_ — CUANDO la escucha se cierre por revocar la autorización de
  grabar (AS-166), se descarte (AS-461, AS-588) o su definitiva termine
  con cualquier otro motivo (sin pasada de cierre que se lo diga), el
  sistema DEBERÁ pedir a
  `clinica-ai` que olvide las voces de esa sesión
  (`DELETE /v1/speech/final-pass/{sessionId}`, CAI-046) sin que la escucha
  lo espere; SI no responde, ENTONCES nada más: caducan allí (D-339 §3).
- **AS-592** _(enmendado por AS-671: el único corte de voces es la reanudación tras una tanda terminada)_ — Los turnos de una escucha DEBERÁN derivarse de sus palabras,
  en orden: una palabra sigue en el turno de la anterior si tienen la misma
  voz y la misma fuente y empieza menos de **1 200 ms** (`TURN_GAP_MS`, el
  del banco) después de que la anterior terminó; si no, abre otro. Una
  palabras `unsure` seguidas DEBERÁN ir dentro del turno de al lado sin
  cambiarle la voz —el anterior si está a menos de 1 200 ms, el siguiente en
  esa misma distancia, o los dos si son de la misma voz y fuente— y DEBERÁN
  formar un turno sin voz propio SI los dos lados son de voz o fuente
  distintas, si ninguno está cerca o si son más de **3** (`UNSURE_JOIN_WORDS`):
  una palabra
  dudosa NO DEBERÁ pasar a una persona lo que dijo otra (D-351 §1,
  recomendación, provisional; antes iban siempre con el turno anterior y,
  con casi todo «no-se», todo lo de la enfermera quedó en el de la
  paciente). Su tramo DEBERÁ darse en
  `unsure` con su inicio, su fin y los índices de carácter que ocupa en el
  texto del turno (`from` inclusivo, `to` exclusivo); las seguidas, en un
  solo tramo. Ningún turno —ni una palabra `unsure`— DEBERÁ cruzar un
  **corte de voces**: donde `clinica-ai` respondió `voices.fromMs` > 0
  (reinicio, caducidad o escucha demasiado larga), porque las `other-N` de
  antes y de después no son la misma persona; y donde la escucha se reanuda
  tras una pasada terminada (`clinica-ai` la oye de nuevo). El avance guarda
  cada corte, y la base NO DEBERÁ admitir que el modelo cambie la voz de una
  palabra anterior al último corte. El texto de un turno es el de sus palabras separadas por un
  espacio. (D-339 §1, recomendación, provisional.)
- **AS-593** _(enmendado por AS-645: sin líneas en vivo)_ — MIENTRAS `ASSISTANT_FINAL_PASS` esté encendido, la lectura de
  la escucha de la consulta y de la preparación (AS-056, AS-243) DEBERÁ dar
  `final` con: `state` —`pending` mientras quede algo por confirmar,
  `complete` terminada sin motivo, `incomplete` terminada con motivo—;
  `confirmedUntilMs` —en una `incomplete`, el fin de su última palabra, no
  hasta dónde saltó el avance, para que se sigan viendo las líneas en vivo
  de lo que no se volvió a oír—; `unheard` —los tramos que el avance saltó
  sin oír (`audio-missing`, `final-pass-refused`; AS-586, AS-587), en
  `startMs`/`endMs`, también mientras se escucha, para que la pantalla
  conserve ahí las líneas en vivo como ya hacen los lectores (AS-596): con la
  pasada apagada en `clinica-ai` todo se rechazaba y la pantalla quedaba en
  «0 frases» (22-11-2026)—; `reason` —`audio-missing` (también para
  `listening-discarded`),
  `service-unavailable` (para `final-pass-refused` y `assistant-off`),
  `attention-closed`, `revoked`, o nulo—; `voices`
  —`available` sólo si la última respuesta trajo las voces—; y los turnos
  de AS-592 en orden, con su voz (`professional`, `other-1` a `other-4` o
  nula; nunca `unsure`). `pending` dura toda la escucha (mientras se
  escucha siempre queda algo por confirmar) y hasta que termina la pasada
  de cierre. Sin avance todavía: `pending` con la escucha abierta y, si no,
  `complete` sin turnos y con `confirmedUntilMs` 0.
  Apagado, el campo NO DEBERÁ existir.
- **AS-594** _(enmendado por AS-644: sin líneas en vivo, sólo turnos)_ — CUANDO quien puede corregir una línea (AS-317) mande el
  `startMs` de un turno definitivo —el de su primera palabra—, el sistema
  DEBERÁ poner la persona a todas las palabras del turno con fuente
  `PROFESSIONAL`: `PROFESSIONAL` → `professional`; `PATIENT` → `other-1`
  sobre un turno `professional` o sin voz, y la que tenía sobre uno
  `other-n`; las palabras «no-se» del turno NO DEBERÁN cambiar con él: se
  corrigen aparte (D-342, recomendación, provisional), y un turno hecho solo
  de palabras «no-se» (AS-592) es ese aparte: DEBERÁN tomar la persona. La capa C NO DEBERÁ
  volver a tocarlas (AS-590). Con el `startMs` de una línea en vivo, como
  AS-317, y además las palabras definitivas oídas durante esa línea —las
  que tienen dentro de ella su punto medio— DEBERÁN tomar esa persona,
  también las que se confirmen después, para que los turnos no deshagan lo
  corregido; con los mismos permisos y rechazos (AS-424). La corrección y la
  confirmación de palabras NO DEBERÁN cruzarse: el turno se toma tal como
  está con el avance bloqueado.
- **AS-595** — CUANDO se guarde un avance de la pasada definitiva, MIENTRAS
  un canal tenga la escucha en curso, el sistema DEBERÁ mandar por él
  `{ type: 'final', confirmedUntilMs, state }`, sin texto; sin él —detenida
  o en pausa— DEBERÁ publicar el aviso `encounter` de la sede (EN-285)
  **sólo** cuando cambie `state` (la pasada de cierre guardada lo cambia una
  vez, la hagan una o varias peticiones), nunca por cada trozo ni por un
  final que no cambia nada (EN-287: cada aviso hace releer la atención
  abierta).
- **AS-596** _(enmendado por AS-644 y AS-645)_ — SI `ASSISTANT_FINAL_TURNS_READING` está encendido sin
  `ASSISTANT_FINAL_PASS`, ENTONCES la API NO DEBERÁ arrancar. MIENTRAS esté
  encendido, la lectura de signos de la consulta (AS-430) y de la
  preparación (AS-250), el borrador (AS-086), las preguntas (AS-119) y las
  órdenes, recetas y certificados DEBERÁN leer **una sola conversación**,
  hecha por una sola función: los turnos de AS-592 y las líneas en vivo
  que terminan después del borde de AS-593 —el mismo que la pantalla: de
  una línea que lo cruza se quitan las palabras que ya dicen las
  confirmadas y, si el reconocedor las escribió distinto, las que por su
  reloj caen antes del borde, sin partir nunca un número dicho («setenta y
  cinco» nunca se lee «y cinco»), de modo que nada leído dos veces dé dos
  valores ni un valor en conflicto consigo mismo—, y, de lo que la pasada
  no pudo volver a oír (audio que falta, negativa: tramos que el avance
  guarda, nunca un silencio), lo que las líneas en vivo dicen allí, cada
  número entero; en orden. Un turno sin voz
  (capa C apagada o caída) NO DEBERÁ borrar la etiqueta de las líneas en
  vivo que cubre: si alguna la tenía, se leen esas líneas. En la
  preparación, la persona de un turno DEBERÁ mandar sobre la que diga el
  modelo _(enmendado por AS-611: manda el modelo; sólo la marca a mano manda
  sobre él)_. El borrador DEBERÁ llevar entero el turno que empezó dentro de
  su tramo aunque haya crecido después. La
  persona DEBERÁ salir de la voz: `professional` → `PROFESSIONAL` con la
  fuente de sus palabras, `other-n` → `PATIENT`, nula → ninguna; y las
  palabras `unsure` de un turno del profesional DEBERÁN leerse aparte y sin
  persona, de modo que «no-se» y nula **nunca** cuenten como dictado del
  profesional (AS-431, D-339 §1). Para los lectores, dos turnos seguidos
  de la misma voz y la misma fuente —con voz, nunca dos sin ella— separados
  por menos de **30 s** (`READER_JOIN_GAP_MS`; D-343 §1, recomendación,
  provisional) DEBERÁN leerse como uno, salvo que entre ellos caiga un corte
  de voces (AS-592) o un tramo que la pasada no pudo oír (AS-587); con una
  pausa así o más larga, NO DEBERÁN unirse («Le tomo la presión» … «80
  kilos» nunca es una sistólica de 80): una pausa de la misma
  persona (al tomar la presión) cierra un turno en pantalla, pero NO DEBERÁ
  partir una frase para un lector («presión» | «150 con 100» se lee
  «presión 150 con 100»); la pantalla (AS-593) y la corrección por turno
  (AS-594) siguen con los turnos de AS-592. Entre un turno así leído y lo
  anterior NO DEBERÁ usarse la línea anterior de AS-247 (revisión G1), ni
  la duda de dos voces en una línea de AS-431: la voz del turno es palabra
  a palabra. Una línea en vivo que cruza el borde DEBERÁ leerse después de
  las confirmadas, empiece donde empiece. MIENTRAS la pasada no esté
  terminada, la línea en vivo del profesional que se lee justo después de un
  último turno del profesional, sin una pausa de 30 s o más, un corte de voces
  ni un tramo no oído entre los dos, DEBERÁ leerse como pieza de ese turno, lo
  que la pasada hará con ella: su frase empieza en la última pieza del turno,
  aunque esas palabras sean `unsure` («temperatura» confirmada y «36.5»
  todavía en vivo). DEBERÁ seguir siendo una línea en vivo: quién la dijo lo
  sigue diciendo el modelo, nunca la voz del turno («¿Cuánto pesa?»
  confirmada y «Ochenta kilos.» en vivo no es la toma si el modelo dice que
  habló el paciente, AS-431). De otra persona, sin persona o con la pasada
  terminada, NO DEBERÁ leerse como pieza del turno. Y una línea en vivo del
  profesional SÍ DEBERÁ leer la confirmada del profesional de justo antes,
  a menos de 30 s (AS-247, D-343 §1). Volver a pedir la lectura de la
  preparación DEBERÁ leer de nuevo, sin memoria (AS-245), cuando cambian las
  líneas aunque no cambie su fin: la pasada une y confirma turnos sin
  moverlo.
  MIENTRAS la definitiva no esté terminada, la voz de un turno puede cambiar
  todavía (AS-590), como la etiqueta de una línea en vivo (AS-316): lo que
  se lea de él como dictado del profesional DEBERÁ seguir siendo una
  propuesta que el profesional confirma (AS-257), como hoy, y nunca un valor
  firme (D-339 §5, recomendación). Apagado, todo como hoy.
- **AS-597** — MIENTRAS `ASSISTANT_FINAL_PASS` esté encendido, CUANDO se
  firme la nota que da el alta (EN-138) con la definitiva de la escucha de
  la consulta pendiente de cierre, el sistema DEBERÁ esperarla hasta
  **20 s** antes de firmar —volviendo a pedir el cierre si nada lo está
  pidiendo (un reinicio, también entre «Detener» y marcar el cierre; un fallo pasajero), unas pocas veces dentro del
  plazo— y sólo después comprobar AS-140 y AS-141; SI no termina en ese
  plazo, ENTONCES DEBERÁ firmar igual, y la definitiva queda `incomplete`
  con `attention-closed` (AS-587): queda dicho que el final no se
  transcribió. La ruta de firma admite 30 s. (D-338 (a), recomendación,
  provisional; lo que pasa con la nota cuando la definitiva termina antes
  de firmar es D-341.)
- **AS-598** — La vista previa de «Borrar ahora» (AS-524) DEBERÁ contar
  también las atenciones con sólo palabras de la pasada definitiva, y dar
  cuántas (`words`). ANTES de cada petición a la pasada definitiva —también
  las del reintento (AS-585)— el sistema DEBERÁ comprobar que el asistente
  sigue encendido en la sede de la atención (AS-163); SI no, ENTONCES NO
  DEBERÁ pedir nada más, el avance DEBERÁ terminar con `assistant-off` y su
  audio borrarse.

### 87. «Proponer de nuevo» igual en toda la atención, y el ámbar que quedó fuera (autor, 02-11-2026)

- **AS-599** _(solo interfaz; enmienda AS-552)_ — Toda acción «Proponer» o
  «Proponer de nuevo» de la atención —la Nota, los Signos y la preparación,
  los diagnósticos, la receta y los exámenes, también tras un error— DEBERÁ
  ser la acción del asistente (`AssistantAction` con el destello), nunca un
  botón ni un enlace sin él. Donde la acción no esté en la cabecera de la
  pestaña, DEBERÁ ir en una sola fila: la marca «Asistente» y su estado a la
  izquierda, la acción a la derecha.

  > En Signos era un botón de contorno sin icono encima de la transcripción, y
  > en la Nota la acción del asistente a la derecha de su línea: el autor
  > preguntó qué pasó con la consistencia (02-11-2026).

- **AS-600** _(solo interfaz; enmienda AS-500 y AS-101)_ — CUANDO se acepte
  una sección de la nota con frases en ámbar sin tocar, la sección aceptada
  DEBERÁ decir cuántas quedaron fuera —«Se aceptó lo dicho. N frases en ámbar
  quedaron fuera: tóquelas para incluirlas»— y mostrar esas frases, cada una
  con su motivo, MIENTRAS la nota no esté firmada y no se haya deshecho lo
  aceptado. Tocar una DEBERÁ añadirla a lo aceptado en la sección, en el
  orden de las frases propuestas, y dejar de mostrarla fuera. Una frase cuyo
  texto ya está en la sección no DEBERÁ contarse como fuera. El ámbar sigue
  sin entrar sin tocarlo (D-349).

  > Al aceptar, las frases en ámbar desaparecían con la propuesta: no se
  > podían incluir después, y nada decía que quedaron fuera. El autor creyó
  > que «Aceptar» no había funcionado (02-11-2026).

---

### 88. El diagnóstico probable y los resultados (D-350, 02-11-2026)

Un médico que usó el asistente pidió «el posible problema por el que vino», no
sus molestias, y que se contraste con los exámenes. La regla de siempre sigue:
nada se registra sin el médico, y el fundamento de cada propuesta está a la
vista (D-350, criterio 4 de la guía de la FDA sobre CDS).

- **AS-601** _(enmienda AS-028 y AS-297; `d1-problems-9`)_ — CUANDO la nota no
  plantee ningún diagnóstico, la lectura de problemas DEBERÁ poder devolver,
  marcados `suggested`, el diagnóstico presuntivo que los síntomas, el examen
  y los exámenes pedidos de la nota apuntan y hasta dos alternativos «en
  estudio», cada uno con dos a cuatro frases COPIADAS de la nota que lo
  respaldan (`support`); y el sistema DEBERÁ proponerlos en ámbar con el
  motivo `suggested`, sus códigos y las frases que la nota contiene de verdad
  (AS-028), en el orden del modelo y a lo más tres (D-350 §2). SI algún
  problema que la nota sí nombra tiene un primer código fuera del capítulo
  XVIII (R00–R99), ENTONCES NO DEBERÁ proponerse ninguno sugerido (D-350 §1,
  AS-297). Un sugerido sin al menos una frase que la nota contenga, o cuyo
  nombre lleve una fecha (AS-558), DEBERÁ descartarse y contarse.
  > Revisión de 02-11-2026: SI la nota escribe «Impresión diagnóstica: …», o
  > nombra un problema que la codificación dejó sin código, ENTONCES NO
  > DEBERÁ proponerse ninguno sugerido; tampoco uno que la nota descarta. Los
  > síntomas de la nota NO DEBERÁN plegarse en un sugerido (AS-267 sólo con
  > un diagnóstico de la nota): conservan su fila, para que descartar el
  > sugerido no deje la consulta sin nada que codificar. Entre los códigos de
  > un sugerido, el «no especificado» DEBERÁ ir primero. Enlazarlo (AS-037)
  > exige `confirmed: true`, como el resto del ámbar (AS-495). Un sugerido
  > nunca va `ruledOut`: el que el modelo marca así se descarta.
- **AS-602** _(enmienda AS-474 y AS-475)_ — La lectura de problemas DEBERÁ
  recibir, como datos de la ficha y cada uno tras su propia marca `[F#]` con
  la etiqueta «Resultado de un examen pedido», los resultados vigentes (AS-201)
  de las órdenes de laboratorio emitidas de la atención y —sólo DONDE la sede
  tenga encendido el resumen de la historia (AS-537)— de las de ese paciente
  (su ficha superviviente), en la sede de la atención, observados en los 14
  días anteriores (D-350 §3); con alguno de otra atención, la fila `EXPORT`
  DEBERÁ ser la de la historia (`assistant_diagnosis_reading_with_history`,
  AS-542); seudonimizados con la nota, con el examen, el valor, la unidad,
  la referencia y su bandera, a lo más 20, los de la atención primero; y SI no
  hay ninguno, ENTONCES el texto que va al modelo DEBERÁ ser byte a byte el de
  antes (AS-475). Un resultado NO DEBERÁ ser nunca un problema por sí solo: la
  frase de un problema sigue siendo de la nota (AS-028).
  > La lectura cuelga de `chartScope` (PA-055): los resultados de una ficha
  > absorbida van también. Los de imagen no llevan valores: fuera (D-350 §3).
- **AS-603** — CUANDO el modelo diga de un problema que un resultado lo
  apoya (`confirms`) o no lo apoya (`against`), citando su marca, el sistema
  DEBERÁ guardar con la propuesta la línea de ese resultado, el veredicto y el
  resultado que es (`evidence`); SI la marca no es la de un resultado de
  AS-602, o ninguna palabra del examen está en el nombre del problema ni en
  sus frases, ENTONCES DEBERÁ ignorarlo; y `confirms` SÓLO DEBERÁ guardarse de
  un resultado de ESTA atención positivo, reactivo, detectado o fuera de
  rango. La propuesta DEBERÁ llevar siempre `certainty: 'PRESUMPTIVE'`: lo que
  confirma lo dice el médico (D-350 §4, revisión clínica G1). `against` NO
  DEBERÁ hacer descartado un problema (AS-495): queda en ámbar con el motivo
  `against-result` si no lo estaba ya. La vista NO DEBERÁ mostrar la
  evidencia de un resultado que ya no está vigente (corregido o anulado).
  Entre los sugeridos, el que un resultado apoya DEBERÁ ir primero.
- **AS-604** — CUANDO ningún resultado hable de un problema, el modelo
  DEBERÁ poder decir qué examen pedido lo estudiaría (`confirmingTest`), y el
  sistema DEBERÁ guardarlo sólo si es el nombre de un examen de una orden no
  anulada de la atención, o una frase de la nota no negada (AS-028) que nombra
  un examen; si no, nada (D-350 §5). Con un resultado que hable de él, nada:
  no se propone repetir el examen que ya volvió.
- **AS-605** — `certainty`, `evidence`, `support` y `confirmingTest` DEBERÁN
  salir en la vista de cada problema (`GET …/assistant/diagnoses`), y NO
  DEBERÁN llegar a ningún log ni a `ai_run` más que como cuentas (AS-041):
  sugeridos propuestos, sugeridos descartados, resultados enviados, veredictos.
- **AS-606** _(solo interfaz)_ — Diagnósticos DEBERÁ mostrar el sugerido en
  ámbar con «Sugerido por el asistente: la nota no lo dice» (desde el segundo,
  «En estudio. …»), sus otras frases («Lo apoyan también: …»), «Confirmar» y,
  si los hay, «Lo apoya el resultado: <línea>», «Un resultado no lo apoya:
  <línea>. Por sí solo no lo descarta.» o «Examen pedido para estudiarlo:
  <examen>»; y el registro desde la propuesta DEBERÁ llegar con la certeza
  propuesta, que el médico cambia antes de registrar.

### 89. La voz dudosa no es de nadie (D-351, 03-11-2026)

La preparación de Carmen (03-11) salió con casi todas sus palabras «no-se»
porque la pasada definitiva no reconoció la huella; la lectura de signos tomó
cada línea dudosa como de la paciente y no propuso nada, aunque las reglas
sacaban peso, talla, pulso y temperatura de esa misma transcripción.

- **AS-607** _(retirado por D-353 §1 y AS-611, 03-11-2026; enmienda AS-596; D-351 §1)_ —
  MIENTRAS `ASSISTANT_FINAL_TURNS_READING` esté encendido, en la preparación,
  SI ningún turno definitivo es del profesional (sin huella, o con una que ese
  día no se reconoció), ENTONCES las voces NO DEBERÁN decir quién: los turnos
  `other-n` y las palabras `unsure` DEBERÁN leerse como la lectura sin voces
  (AS-250), de modo que sus valores se propongan y la enfermera confirme cada
  uno (AS-257), sin la voz del profesional (AS-431); una línea marcada a mano
  como de la paciente sigue fuera. MIENTRAS haya un turno del profesional, un
  turno `other-n` y una línea `unsure` NO DEBERÁN ser la toma (como AS-596):
  lo dudoso cae sobre todo en el borde de un turno, donde va la respuesta de
  la paciente («¿Cuánto pesa?» | «Setenta kilos.», revisión clínica G1).

### 90. Lo que enseñaron las 10 grabaciones del consultorio (D-352, 03-11-2026)

Las 10 grabaciones en vivo del 03-11 (`clinica-ai/evaluation/voz/banco/
referencias/consultorio/`), leídas como lee la API, dejaron cuatro fallos de la
lectura de la preparación que no eran de la voz.

- **AS-608** _(D-352 §1, recomendación, provisional; amplía AS-607; enmendado
  por AS-611: ninguna línea dudosa corta ya la lectura, y una con número se lee
  como lo que dice)_ — En la
  lectura por reglas, una línea dudosa (`unsure`) que no dice más que una
  palabra de corrección («Perdón,», «no, digo», «disculpe»; «no», «ah» o «eh»
  solo delante de una de ellas: un «No.» suelto contesta, un «Eh,» duda) NO
  DEBERÁ cortar la lectura: no da número
  a nadie, así que se lee como la palabra que es. Y CUANDO la frase de un valor
  empiece corrigiendo, o venga justo después de una línea así, ENTONCES el
  mismo signo dicho en la frase anterior —por quien hace la toma, sin un corte
  entre ellas— DEBERÁ quedar retirado y NO DEBERÁ ofrecerse como segundo valor
  (AS-365), como en la lectura del modelo (AS-440). Una línea dudosa con un
  número sigue sin ser la toma (AS-607).
- **AS-609** — CUANDO un mismo número esté en dos frases y cada una nombre un
  signo distinto («Peso 78 kilos.» … «La frecuencia cardíaca, 78 por
  minuto.»), cada signo DEBERÁ tomar la frase cuyo nombre es dueño del número
  (AS-247), y NO DEBERÁ quedar en duda (REQ-187 pide una frase por valor, y la
  tiene). Un número sin nombre al lado de un signo de ese número sigue en duda.
- **AS-610** — Sin un signo abierto, un número de 34 a 43 dicho en grados
  («36 grados con 8») DEBERÁ ser una temperatura —el instrumento
  («termómetro») sigue sin nombrar nada, y fuera de ese rango es un ángulo:
  «rodilla flexionada 45 grados»—, y no un número que pone en duda la toma de
  antes; en la temperatura, «N grados con M» o «N con M» con M de una cifra al
  final de la frase o de su inciso DEBERÁ ser N,M. «suturación», como oyó whisper «saturación», DEBERÁ nombrar la
  saturación (D-352 §3: no es una palabra propia, no nombra otra cosa).

### 91. La voz no filtra lo que se lee (D-353 §1, 03-11-2026)

La capa C pone «no-se» u otra voz a palabras de quien prepara (la preparación
del autor del 03-11, una sola persona): leer por la voz borraba lo que se dijo.
El autor: «no hay que ser tan restrictivo con la IA».

- **AS-611** _(D-353 §1; enmienda AS-596, AS-608 y AS-432; retira AS-607)_ —
  En la lectura de signos de la preparación y de la consulta, por reglas y por
  el modelo, NINGUNA frase DEBERÁ borrarse, cortar la lectura, saltarse ni
  darse a la paciente por la voz de su turno (`professional`, `other-n`,
  `unsure` o ninguna, ni que el profesional se haya oído o no): todo el texto
  llega a las reglas y al modelo. Quién dijo una frase lo DEBERÁ decir el
  modelo por lo que dice (AS-247), y la voz DEBERÁ quedar con cada frase sólo
  como dato (la pantalla la muestra). Sólo una frase que el profesional marcó
  a mano como de la paciente (AS-317) DEBERÁ seguir fuera. Lo de otro momento
  o lugar se aparta por lo que dice (AS-514), no por quién. Un valor que dijo
  la paciente puede proponerse: es propuesta, y quien prepara lo confirma o
  lo cambia (AS-257). En la consulta por reglas (arnés, AS-439), se leen todas
  las frases que AS-430 (b) y (d) no excluyen, con huella o sin ella. En las
  reglas, lo que una frase dice decide en lugar de su voz: una que sólo
  contesta, asiente o duda («Ajá.», «No.», «Eh,») NO DEBERÁ dar número ni
  cortar la lectura —«Temperatura 39.» | «Ajá.» | «No, perdón, 38.» corrige—;
  en la preparación, tras una frase que ya dijo su número, una pregunta que no
  nombra un signo ni pide cuánto («Frecuencia cardíaca 88. ¿Tiene tos?») o
  que sólo repite ese número (el eco «¿38?» tras «Temperatura 38.5.»,
  prep-03) NO DEBERÁ dar número y DEBERÁ cerrar el signo; con el signo aún
  sin número («Le tomo la presión. ¿Está cómoda?», «¿Cuánto le salió?») no
  cierra nada; una frase cuyo propio nombre da su número a otro signo («Tengo
  37 de temperatura.») NO DEBERÁ dárselo al signo abierto; un «No.» suelto
  justo antes de un número sigue retirando; y la lista de AS-514 crece con
  la lectura dicha en pasado junto a su número («pesaba», «tuve 39», «37
  grados tuve»; no «tuve que repetirla» ni «el oxímetro marcaba 98»; «tenía»
  sigue siendo de ahora, el control de AS-514, pendiente en D-354); en la
  consulta, una pregunta apartada tras un valor dicho cierra su signo, salvo
  que lo siguiente corrija; y en la consulta, una
  frase que AS-430 aparta y no dice número se salta sin cortar.
- **AS-612** _(D-353 §1)_ — Los trozos seguidos de turnos definitivos que la
  voz partió —uno no termina la frase (`.`, `?`, `!`, `…`) y el siguiente
  empieza menos de `TURN_GAP_MS` después: «el perímetro» | «abdominal está» |
  «en» | «65.»— DEBERÁN leerse, por reglas y por el modelo, como **una sola
  línea**, partida luego en frases (AS-250), de modo que el valor cite la
  frase entera (REQ-187) y su nombre sea dueño de su número (AS-247, AS-609).
  La línea unida DEBERÁ llevar la voz de sus trozos si todos la tienen igual,
  y ninguna si no. Un trozo marcado a mano NO DEBERÁ unirse a uno de otra
  persona o fuente, ni una línea en vivo a nada.

### 92. Lo que la batería del 05-11 mostró que el ámbar escondía (05-11-2026)

La batería de libretos del 05-11 (`fix/regresiones-bateria-0511`) dejó en
ámbar, con los tres proveedores, medicamentos recetados en verde el 16-10, y
marcó como «sección que nadie dijo» exámenes físicos copiados tal cual. Las
dos revisiones de la rama mostraron que cada lista de palabras que abría el
verde dejaba pasar una variante cercana (D-325 §8): solo se abre donde la
regla no puede equivocarse hacia el verde, y lo demás se cierra hacia el
ámbar.

- **AS-613** _(enmienda AS-488; `d2-lines-8`)_ — La oración siguiente a la
  de una línea que no la nombra NO DEBERÁ dejarla en ámbar por la locución
  «pausa(s) activa(s)» («Pausas activas, dormir ocho horas»); cualquier otra
  «pausa» o «pausar» sigue siendo un cambio de tratamiento, también en la
  oración que la nombra, y la locución misma lo es SI la oración trae además
  una cifra en dígitos, «día», «semana», «mes», «año», «control»,
  «retomar», «reanudar», «hasta», «mientras», «momento», «a partir»,
  «luego», «tiempo», «seguimos», «mañana», «no», «ni», «nunca», «basta»,
  «tome» o algo de la propia línea («Pausas activas; y no lo tome», «Pausa
  activa de dos días»). Una duración en horas o en palabras no cuenta («y
  dormir ocho horas», L09): límite declarado.

  Y la retirada con objeto propio de AS-488 (segunda ronda: «No consumir
  café», «Evitar el abrigo excesivo») solo DEBERÁ poder adelantar el ámbar,
  nunca dar verde a lo que antes era ámbar: se juzga después del «no» suelto,
  «mejor», «más bien», «en vez», la alergia, el embarazo y lo de
  `WORTH_A_LOOK` («Evitar el sol, es alérgica a la aspirina» y «Evitar el
  sol, mejor paracetamol» quedan en ámbar), y NO DEBERÁ valer nunca para
  «suspender», que es un cambio sea cual sea su objeto («Suspender por
  ahora», «Suspender el Advil»). Tampoco DEBERÁ valer SI la oración, tras
  «evitar» o «no tomar/dar/usar», dice algo que puede ser la propia línea
  —un pronombre, «mismo», un cuantificador, el medicamento en general, la
  dosis o la toma, una forma («pastillas», «puffs»), una clase («AINES»),
  «uso»—, no tiene objeto («Evitar temporalmente») o trae otro cambio
  («Evitar el sol y suspender»): entonces la línea DEBERÁ quedar en ámbar
  («Evitar los AINES», «No tomar las pastillas», «No tomar más», «Que no lo
  tome»). Una clase que la lista no tiene o un cambio de duración sin raíz
  de cambio son límite declarado (D-355 §3). «Suspender el uso del
  detergente» (L10) queda por eso en ámbar. Lo demás de AS-488 sigue igual.

- **AS-614** _(enmienda AS-561; D-325 §7 y §8, D-355 §2)_ — Un lado escrito
  en una cláusula de la frase DEBERÁ valer dicho cuando esa cláusula, palabra
  por palabra, es una cláusula de su línea, aunque tenga una negación o un
  «normal» («Puño percusión negativa bilateral» al final de su línea), SOLO
  si la copia llega al final de la línea: cada cláusula que la sigue en la
  línea está también en la frase, ninguna anterior nombra un lado, la línea
  no pregunta nada y la cláusula no la corrige ni la niega la siguiente
  (AS-561). Así una corrección dicha después y dejada fuera de la frase
  («…, la derecha positiva», «Ah no, positivo», «…, dudoso») la deshace
  siempre, se diga como se diga; y también la línea que se oyó justo después,
  salvo que sea una pregunta que no nombra un lado ni un dolor, no repite
  palabras de la línea y no pone en duda el hallazgo («¿Es algo grave,
  doctor?», L01; «¿No era positiva?», «¿Está seguro?» la dejan en ámbar): «Sí duele», «Ah no, positiva», «Dudosa» o el
  hallazgo siguiente dictado la dejan en ámbar.
  Cualquier otra frase con ese lado en una cláusula
  negada sigue en ámbar como dice AS-561.

### 93. Lo esperado de la batería, el motivo de un control y el juez (09-11-2026)

La revisión a mano de las 12 notas de GPT marcadas en la batería del 05-11
(09-11-2026) mostró que la mayoría de las «omisiones» eran de la lista de lo
esperado, no del borrador: los libretos (16-10) esperaban en la nota lo que la
regla del borrador manda a la ficha desde el 13-10 (AS-260). Y dejó tres
fallos del borrador: el motivo de un control que nadie llama «control» (L07,
L22) y un examen anterior contado por el paciente (L22).

- **AS-615** _(arnés, enmienda AS-330)_ — Un hecho de los antecedentes en lo
  esperado de la nota de un libreto (`expected.facts`) NO DEBERÁ ser una
  alergia, «sin alergias» ni una enfermedad del paciente o de su familia:
  eso el borrador lo deja fuera de la nota (AS-260) y se espera en la ficha
  (`chart` o `chartOptional`), que se puntúa aparte. Un libreto que lo traiga
  DEBERÁ rechazarse al cargarlo, antes de llamar a nadie. Lo esperado DEBERÁ
  llevar versión (`libretos-esperado-2`) en el manifiesto y en el informe,
  para que no se compare a ciegas con corridas anteriores.
- **AS-616** _(regla del motivo; `c2-draft-11`)_ — CUANDO la consulta sea el
  control o seguimiento de algo que la conversación nombra —un embarazo, una
  enfermedad cuyo tratamiento se revisa— y el paciente no diga otro motivo,
  el borrador DEBERÁ escribir el motivo de consulta como ese control
  («Control del embarazo», «Control de la presión»), con la línea que nombra
  lo que se controla en `source`, aunque nadie diga la palabra «control». NO
  DEBERÁ nombrar en el motivo un diagnóstico que el médico hace en esta
  consulta: si lo controlado solo se nombra ahí, el motivo DEBERÁ decir lo que
  se revisa («Control de la medicación») o solo «Control» (revisión clínica
  G1; D-357). La batería lo mide en L22 (`complaintNot`).
- **AS-617** _(regla de los antecedentes; `c2-draft-11`)_ — El resultado de
  un examen anterior que se cuenta en la consulta («el colesterol me salió
  alto la vez pasada») NO DEBERÁ tratarse como una enfermedad que va a la
  ficha: el borrador DEBERÁ escribirlo en los antecedentes, con lo que se dijo
  y su línea.
- **AS-618** _(arnés, enmienda AS-482)_ — Con `--revision`, la corrida de
  libretos DEBERÁ escribir, fuera del repositorio y por cada nota juzgada, el
  veredicto del juez hecho por hecho (`present`) y frase por frase
  (`supported`), con el proveedor y el brazo; el resultado DEBERÁ seguir
  guardando solo los conteos (EV-7).

### 94. Una sola instancia del asistente (D-361 §6, D-247 §5, D-249 §6, 23-11-2026)

El asistente guarda en la memoria del proceso los tickets de la escucha, las
escuchas vivas, el cerrojo «una lectura a la vez» y la reserva del techo de
gasto, y al arrancar marca como interrumpidos **todos** los borradores en
curso. D-247 §5 y D-249 §6 aceptan una sola instancia; nada lo hacía cumplir
(auditoría A10, BB-01). Esto lo hace cumplir; el asistente de varias
instancias (pg-boss y estado compartido) queda para cuando el despliegue lo
pida.

- **AS-619** — Al arrancar, la API DEBERÁ tomar el candado del asistente en
  la base (`pg_try_advisory_lock` sobre una conexión propia que mantiene
  mientras vive) antes de marcar borradores interrumpidos o de programar la
  purga, el barrido del audio y el reintento de la pasada definitiva. SI otra
  instancia conectada a la misma base ya lo tiene, la API DEBERÁ arrancar sin
  el asistente: NO DEBERÁ tocar los borradores de la otra ni programar
  ninguna de esas tareas, DEBERÁ decirlo en el log al arrancar
  (`ASSISTANT_SINGLETON_HELD_ELSEWHERE`), y sus rutas del asistente DEBERÁN
  responder `503 ASSISTANT_OTHER_INSTANCE` con `Retry-After`. La instancia
  sin candado DEBERÁ volver a pedirlo cada 10 s y, al tomarlo —la otra se
  detuvo—, hacer entonces lo del arranque. SI la conexión del candado se
  pierde, la instancia que lo tenía DEBERÁ dejar de servir el asistente con
  el mismo 503, no correr la purga, el barrido ni el reintento, y volver a
  pedirlo enseguida y luego cada 10 s hasta recuperarlo; la que lo tiene
  DEBERÁ comprobar cada 15 s, en su propia conexión, que la base se lo sigue
  concediendo, y lo DEBERÁ soltar sólo al apagarse del todo (después de
  cerrar el servidor HTTP).
  > Queda una ventana: si la conexión del candado se corta sin aviso y otra
  > instancia lo toma antes de que esta lo note (como mucho 15 s), la que
  > lo toma marca como interrumpidos los borradores que esta aún redacta.
  > Con una sola API en el despliegue (D-247 §5) sólo pasa con dos procesos
  > a la vez sobre la misma base, que es justo lo que esto impide.
  > La segunda copia no se cae: el resto de la API (agenda, caja, historia)
  > sigue sirviendo, y los guiones que arrancan la aplicación contra la misma
  > base no chocan con la del autor. Lo que no puede hacer es lo que rompería
  > a la primera.

### 95. La bitácora de la hoja, de la escucha y de lo que sale al proveedor (D-369 §4, 24-11-2026)

La hoja de indicaciones y el borrado de las líneas de la escucha escribían su
fila después, con falla abierta, y lo que sale a un proveedor de IA también:
una transferencia a un encargado (LOPDP) podía salir sin fila. El autor aprobó
el 24-11-2026 que la hoja y el borrado vayan en su transacción y que el envío
falle cerrado.
**Prueba independiente:** con un disparador que rechaza la fila, guardar o
entregar la hoja y cancelar la escucha de Signos no cambian nada; y ninguna de
las lecturas del asistente llama al proveedor: el médico ve «no disponible»,
como cuando el proveedor no responde.
**Cubre:** AS-620, AS-621, AS-622. **Solo servidor:** AS-620, AS-622 (AS-621
toca la pantalla sólo para decir el código nuevo como
`ASSISTANT_PROVIDER_FAILED`). D-371 §1 añadió AS-622
(`planes/fix-antecedentes-sin-ruido.md`).

- **AS-620** — CUANDO se guarde o entregue la hoja de indicaciones al
  paciente, o se borren las líneas de una escucha cancelada (AS-461), el
  sistema DEBERÁ escribir su fila de `access_audit` (`UPDATE` de la hoja,
  `DELETE` del borrado) en la MISMA transacción, y SI la base rechaza esa
  fila, NO DEBERÁ quedar la escritura: la hoja sigue como estaba y las líneas
  siguen ahí.
- **AS-621** — CUANDO una lectura del asistente vaya a enviar texto de la
  atención a un proveedor de IA (la nota, sus preguntas, los diagnósticos, la
  receta, las órdenes, la hoja, los signos de la preparación y de la
  consulta, el dictado), el sistema DEBERÁ escribir antes su fila `EXPORT`, y
  SI esa fila no queda, NO DEBERÁ llamar al seudonimizador ni al proveedor, y
  DEBERÁ responder `ASSISTANT_EXPORT_NOT_RECORDED` (503 reintentable, con el
  texto del proveedor no disponible) o, en las lecturas que ya caen a las
  reglas sin el modelo (signos de la preparación y de la consulta, dictado),
  caer a ellas.
  > D-369 §4: falla cerrada, como `MFA_RESET` (AU-035). Código propio porque
  > el catálogo no admite dos errores con un mismo código; la pantalla lo dice
  > con las mismas palabras que `ASSISTANT_PROVIDER_FAILED` («el mismo aviso de
  > no disponible que ya existe»).

- **AS-622** — CUANDO la lectura de antecedentes de la conversación (AS-260)
  vaya a enviarla a un proveedor de IA, el sistema DEBERÁ escribir antes su
  PROPIA fila `EXPORT` (`assistant_chart_reading`, de la atención y en nombre
  de quien pidió el borrador), aunque el borrador del mismo tramo ya haya
  escrito la suya; y SI esa fila no queda, NO DEBERÁ llamar al seudonimizador
  ni al proveedor ni proponer nada, y el borrador ya guardado NO DEBERÁ
  cambiar.
  > D-371 §1 (autor, 24-11-2026). Cada envío a un encargado, su fila (LOPDP
  > art. 33, EN-122), aunque vaya detrás de otro: el `EXPORT` del borrador no
  > dice que la conversación salió una segunda vez, hasta un minuto después.
  > Falla cerrada como AS-621; el fallo se queda en el log, como todo lo de
  > esta lectura (AS-260).

### 96. Las alergias y los antecedentes dichos en la preparación (D-388 C, 03-12-2026)

Enmienda AS-242 en una sola cosa: la lectura de la ficha (AS-260) lee la
conversación de la preparación. El borrador, las preguntas y la revisión al
firmar siguen sin leerla hasta la entrega de D-388 E, que exige medir de nuevo
(SC-091 a SC-094).

- **AS-623** — CUANDO quien tiene `assistant:dictate-vitals` pida la lectura de
  la ficha de la preparación de una atención viva de su sede
  (`POST /v1/encounters/:id/assistant/preparation-chart/read`), el sistema
  DEBERÁ leer la conversación de la preparación —y sólo ella— con la lectura de
  AS-260 (`chart-background`, nivel `quality`), sus barreras (AS-262), la
  autorización de grabar (AS-573) y su `EXPORT` (AS-622), y guardar sus
  propuestas marcadas con el ámbito `PREPARATION` y el minuto de su línea. Una
  lectura nueva de la preparación DEBERÁ sustituir a la anterior de la
  preparación y nunca a la de la consulta, ni la de la consulta a ésta. Sin
  líneas, no DEBERÁ llamar al modelo.
- **AS-624** — `GET /v1/encounters/:id/assistant/preparation-chart` DEBERÁ
  responder, a quien tiene `assistant:dictate-vitals` con la atención en su
  sede, las propuestas de la última lectura de la preparación como AS-263 —sin
  las descartadas ni las que la ficha ya tiene, con el conflicto de AS-264— y
  cada una con su frase, su minuto y **quién la dijo** (`speaker`: el de su
  línea, `PROFESSIONAL`, `PATIENT` o `null`), y dejar su `READ` en la
  bitácora.
- **AS-625** — CUANDO quien tiene `assistant:dictate-vitals` registre una
  propuesta de la preparación por la ruta de siempre (EN-323: sin confirmar si
  no tiene `record:write`) y pida
  `POST …/preparation-chart/:suggestionId/accept` con el id de lo registrado,
  el sistema DEBERÁ enlazarla con las reglas de AS-265 —de la ficha de la
  atención, de su clase, registrada por quien acepta y después de proponerse—
  sin exigir que sea el profesional de la atención; `…/discard` la descarta
  sólo en la preparación: lo mismo oído en la consulta se le sigue proponiendo
  al médico. Una propuesta de la consulta por estas rutas DEBERÁ responder
  `SUGGESTION_NOT_FOUND`.
- **AS-626** — `GET …/assistant/chart` (AS-263) DEBERÁ incluir las propuestas
  de la última lectura de la preparación que sigan sin decidir, con
  `scope: 'PREPARATION'`, aceptables y descartables por sus rutas (AS-265); y
  lo que las dos lecturas propongan igual —la misma clase y la misma sustancia
  con la misma reacción, las dos afirmadas o las dos negadas; «sin alergias»; o
  el mismo antecedente con su parentesco— DEBERÁ verse una sola vez, la de la
  consulta. Una afirmada contra una negada, u otra reacción, se ven las dos.
- **AS-627** _(solo interfaz)_ — En la pestaña Signos, al detener la escucha,
  bajo el bloque Alergias (EN-327) DEBERÁN verse las propuestas de la
  preparación como en AS-261 —«Propuesta», lo que se registraría, la frase
  subrayada con su minuto y quién la dijo («Paciente», «Profesional» o nada)—
  con **Quién lo dijo** en las de alergias —Paciente marcado sólo si la línea
  la dijo el paciente; si no, nada marcado y el ✓ espera a que se elija
  (D-393)—, un ✓ que la registra y la enlaza y un ✕ que la descarta. La
  lectura no retiene la parada: los signos se releen sin esperarla, y una
  parada durante una lectura en curso vuelve a leer al terminar.
- **AS-628** _(solo interfaz)_ — En Antecedentes de la consulta, la propuesta de
  la preparación DEBERÁ llevar **«Dicho en la preparación»**.

### 97. Lo que la enfermera oyó y no tocó, donde receta el médico (D-394, 03-12-2026)

Una propuesta no es una alergia: no bloquea la receta (EN-324 sigue contando
sólo lo registrado). Se ve donde se receta para que nadie recete sin haberla
leído. Estas rutas piden `record:write` y no `assistant:use` ni
`assistant:dictate-vitals`, ni el interruptor de la sede: lo leído en la
preparación ya está guardado y lo que queda es decidirlo.

- **AS-629** — `GET /v1/encounters/:id/assistant/preparation-allergies` DEBERÁ
  responder, a quien tiene `record:write` con la atención en su sede, las
  propuestas de **alergia y de «sin alergias»** de la última lectura de la
  preparación sin decidir, como AS-624 —sin las descartadas ni las que la
  ficha ya tiene, con su frase, su minuto y quién la dijo—, ninguna de
  antecedentes, y dejar su `READ` en la bitácora. Una atención de otra sede
  DEBERÁ responder `ASSISTANT_ENCOUNTER_NOT_FOUND`.
- **AS-630** — CUANDO quien tiene `record:write` registre una de esas
  propuestas por la ruta de siempre y pida
  `POST …/preparation-allergies/:suggestionId/accept` con el id de lo
  registrado, el sistema DEBERÁ enlazarla con las reglas de AS-625; y
  `…/discard` DEBERÁ descartarla en la preparación (AS-625). Las dos sólo con
  la atención viva (`ASSISTANT_ENCOUNTER_CLOSED`), y una propuesta de
  antecedente o de la consulta por estas rutas DEBERÁ responder
  `SUGGESTION_NOT_FOUND`.
- **AS-631** _(solo interfaz)_ — En la pestaña Receta, bajo el aviso de lo sin
  confirmar (EN-329), quien tiene `record:write` DEBERÁ ver esas propuestas
  como en AS-261 —«Dicho en la preparación», lo que se registraría, la frase
  con su minuto y quién la dijo— con ✓ que la registra y la enlaza y ✕ que la
  descarta; el aviso no bloquea emitir.

### 98. El ✓ de un «sin alergias» oído pregunta antes (D-398, 03-12-2026)

Aceptar la propuesta la registra a nombre de quien la acepta: con
`record:write`, **confirmada**. Es la misma acción que EN-331 frena, y la frase
oída no prueba que el médico lo preguntara.

- **AS-632** _(solo interfaz)_ — CUANDO quien tiene `record:write` pulse ✓ en
  una propuesta de **«sin alergias conocidas»** —en Receta (AS-631), en
  Antecedentes (AS-261) o donde se acepte—, la pantalla DEBERÁ preguntar
  **«¿Preguntó al paciente?»** (EN-331) y registrarla sólo con **Confirmar**;
  cerrar la pregunta NO DEBERÁ registrar nada. Una propuesta de alergia sigue
  de un toque, y quien no tiene `record:write` —que la registra sin
  confirmar— no recibe la pregunta.

### 99. La transcripción definitiva sobre el audio entero (C6, D-413, 03-12-2026)

El autor (03-12-2026): la separación de voces «aún no cumple para que sea
comercial». Medido en `inv/voz-audio-completo`: rehacer la transcripción con el
audio entero al «Detener» (C6, CAI-053 a CAI-058) da la persona correcta en el
99–100 % de las palabras, frente al 91–95 % de la pasada definitiva por tramos
(§85, §86). Esa pasada sigue corriendo mientras se escucha: es el **borrador** y
el respaldo. Una **tanda** es lo que se escuchó desde que empezó, o desde que se
reanudó tras una definitiva terminada (AS-592), hasta «Detener». Todo lo de esta
sección vale sólo DONDE `ASSISTANT_WHOLE_PASS` esté encendido; apagado —lo está
por defecto—, rige §85 y §86 tal cual. Enmienda ADR-014.

- **AS-633** — SI `ASSISTANT_WHOLE_PASS` está encendido sin
  `ASSISTANT_FINAL_PASS`, ENTONCES la API NO DEBERÁ arrancar.
- **AS-634** _(enmendado por AS-672, D-423 B: manda las palabras de la tanda; `clinica-ai` no vuelve a transcribir)_ _(enmienda AS-583)_ — CUANDO la pasada de cierre de una tanda
  quede guardada sin motivo (`complete`), el sistema NO DEBERÁ borrar todavía
  su audio: en la misma transacción DEBERÁ marcar la tanda **preparando**
  (`whole_state` = `PREPARING`, `whole_from_ms` = su inicio, `whole_until_ms`
  = su fin) y después pedir a `clinica-ai` la pasada entera (CAI-053) con todo
  el audio de la tanda —un hueco de hasta 2 s como silencio (AS-587)— y la
  huella de quien abrió la escucha mientras valga (AS-589), sin que el
  «Detener» ni la firma la esperen. Como mucho **una** a la vez en la API
  (`clinica-ai` oye una), las demás en cola; el plazo de cada una,
  **120 s** más **0,3 s por segundo** de audio. SI la tanda terminó con
  motivo (`incomplete`), ENTONCES no se pide nada y su audio se borra como
  hoy.
- **AS-635** — CUANDO `clinica-ai` responda, el sistema DEBERÁ comprobar,
  con la respuesta, que la autorización de grabar sigue vigente (AS-165) y
  que el asistente sigue encendido en su sede (AS-598), y en la transacción
  que la guarda —con la atención bloqueada antes que nada, como sus demás
  escritores, de modo que una firma o un cierre en curso se esperan—, que
  la tanda sigue `PREPARING` con su mismo fin, que no se ha vuelto a
  escuchar, que la atención admite contenido (AS-059) sin la 002 firmada y
  que la respuesta trae al menos la mitad de las palabras que la tanda
  tenía; y entonces, **en esa transacción**: borrar las palabras de la tanda (desde
  `whole_from_ms`), guardar las nuevas en orden con su voz y fuente `MODEL`
  (AS-589), pasar a las nuevas la persona de lo **corregido a mano** —la de
  una palabra corregida (AS-594) a las nuevas cuyo punto medio cae dentro de
  ella, y la de una línea en vivo corregida como hoy (AS-594)—, y marcar la
  tanda `READY`. Sólo después DEBERÁ borrar el audio de la tanda
  (`transcript-final`, AS-577) y avisar (AS-638). La base NO DEBERÁ admitir
  palabras nuevas en una tanda terminada (DONE) salvo con ella
  `PREPARING`, ni que el modelo cambie la voz de una corregida a mano.
- **AS-636** _(enmendado por AS-652)_ — SI `clinica-ai` no responde en el plazo, responde un error
  —también 404 con la pasada entera apagada allí— o una respuesta fuera de
  contrato (desordenada, fuera del audio, sin voz válida), o con menos de la
  mitad de las palabras de la tanda (vacía incluida: `service-unavailable`),
  o SI alguna comprobación de AS-635 no se cumple, ENTONCES las palabras de la tanda
  DEBERÁN quedar como estaban, la tanda `FAILED` con su motivo
  (`service-unavailable`, `attention-closed`, `revoked`, `assistant-off`,
  `listening-resumed`, `audio-missing`), su audio borrado igual
  (D-336 §1) y la pantalla avisada. Nunca se pierde una palabra por esto.
  Ningún registro DEBERÁ llevar audio ni texto (AS-058).
- **AS-637** _(enmienda AS-585)_ — Una tanda `PREPARING` sin pasada en curso
  en este proceso —la API se reinició— DEBERÁ volver a pedirse al arrancar y
  en cada reintento (cada 5 min) mientras quede su audio; SI ya no está
  entero (el barrido de AS-578), ENTONCES `FAILED` con `audio-missing`.
  Reanudar la escucha con una tanda `PREPARING` la deja `FAILED` con
  `listening-resumed` cuando su respuesta llegue, o al reanudar si no hay
  ninguna en curso. SI la pasada entera está apagada (o sin su secreto) con
  tandas `PREPARING`, ENTONCES el reintento DEBERÁ dejarlas `FAILED` con
  `service-unavailable` y borrar su audio, sin pedirlas; y una tanda cuya
  pasada falla por excepción (almacenamiento, base) tres veces seguidas
  DEBERÁ quedar igual: `FAILED`, sus palabras intactas, su audio borrado.
- **AS-638** _(amplía AS-593 y AS-595)_ — La lectura de la escucha de la
  consulta y de la preparación DEBERÁ dar en `final.whole` el estado de la
  última tanda —`preparing`, `ready` o `failed`; nulo si no se pidió— y, si
  falló, `wholeReason`; `state` sigue siendo el de la pasada por tramos, de
  modo que la firma (AS-597) no espera a la pasada entera. CUANDO cambie
  `whole`, el sistema DEBERÁ mandarlo por el canal de la escucha si está
  abierto y, si no, publicar el aviso `encounter` de la sede (EN-285), una
  vez por cambio.
- **AS-639** _(D-414, recomendación, provisional)_ — Firmar la nota (EN-138)
  o cerrar la atención con la tanda `PREPARING` NO DEBERÁ esperarla: la
  nota se firma con lo que había, y la respuesta que llegue después queda
  descartada por AS-635 (`attention-closed`).
- **AS-640** _(retirado por AS-646, AS-647 y AS-653, ADR-017, 03-12-2026)_ _(solo interfaz)_ — Mientras se escucha, la transcripción
  DEBERÁ decir que es un **borrador**; tras «Detener», con `whole`
  `preparing`, **«Preparando la transcripción definitiva…»** sin bloquear
  nada; CUANDO pase a `ready`, la pantalla DEBERÁ mostrar la definitiva en
  lugar de la anterior, entera, y volver a pedir lo que pide al «Detener»
  —la lectura de signos y de alergias en la preparación (AS-257, AS-623)—
  como propuestas, sin tocar lo ya aceptado, confirmado o escrito; con
  `failed`, **«No se pudo preparar la transcripción definitiva: queda la de
  la escucha.»**

### 100. Proponer una sola vez, sobre la transcripción terminada (ADR-017 D, D-417 a D-419, 03-12-2026)

El autor (03-12-2026): «estamos enviando un audio aún no definitivo», «tuve
que mandarle dos veces a proponer». `investigacion/escucha-de-raiz.md`
reprodujo los dos fallos: el borrador salía antes de C6 y 8 de sus 22 citas
cambiaban de línea al llegar C6. La escucha deja de transcribir en vivo (①);
la pasada cada 5 s (②, §85 y §86) queda como lo que se ve y como respaldo; y
todo se propone **una vez**, cuando la transcripción de la tanda ya no se va a
reescribir. Retira AS-052, AS-087, AS-316, AS-318 y AS-640, y la mezcla con
líneas en vivo de AS-593, AS-594 y AS-596. Enmienda ADR-014 y §99.

- **AS-644** _(retira la escucha en vivo)_ — La escucha de la consulta y de
  la preparación NO DEBERÁ transcribir en vivo: el canal del navegador
  DEBERÁ llevar sólo el reloj, las órdenes (iniciar, pausar, detener,
  cancelar) y el audio, que va al audio temporal (AS-575) y a la pasada por
  tramos (AS-582); el sistema NO DEBERÁ abrir `/v1/speech/stream` en
  `clinica-ai` ni guardar líneas (`transcript_segment` deja de existir: sus
  filas eran datos de desarrollo y se borran con la tabla). SI
  `ASSISTANT_FINAL_PASS` está apagado, ENTONCES «Escuchar» DEBERÁ rechazarse
  como no disponible (`ASSISTANT_LISTENING_UNAVAILABLE`, AS-048) y nada se
  abre. `ASSISTANT_FINAL_TURNS_READING` se retira: siempre se leen turnos.
  > Con ① se transcribía el mismo audio tres veces (18–25 s de cálculo por
  > minuto); C6 sola cuesta ~4 s.
- **AS-645** _(enmienda AS-596)_ — Todo lector de una escucha (el borrador,
  las preguntas, los exámenes, la receta, el certificado, los signos de la
  consulta y de la preparación, las alergias y los antecedentes) DEBERÁ leer
  sólo los turnos de sus palabras (AS-592), sean de la pasada por tramos o
  de C6; nunca líneas en vivo.
- **AS-646** — La transcripción de una tanda DEBERÁ darse por **terminada**
  CUANDO quede guardada su pasada de cierre y C6 no se pida (apagada, o la
  tanda terminó con motivo); CUANDO C6 quede `ready`; o CUANDO C6 quede
  `failed` con `service-unavailable`, `too-thin` o `audio-missing`. La lectura
  de la escucha DEBERÁ dar `final.settled` —`whole` si salió de C6,
  `listening` si salió de la pasada por tramos, nulo mientras no esté
  terminada— y el aviso de AS-595 y AS-638 DEBERÁ mandarse también cuando
  cambie. Con C6 `failed` por `attention-closed`, `revoked`, `assistant-off`
  o `listening-resumed`, la tanda NO DEBERÁ darse por terminada: ahí no se
  propone (la atención se cerró, se retiró la autorización, o sigue otra
  tanda).
- **AS-647** _(retira AS-087)_ — CUANDO la transcripción de una tanda de la
  **consulta** quede terminada, el sistema DEBERÁ pedir **una vez** el
  borrador de la nota (AS-086) a nombre del profesional de la atención, con
  las mismas condiciones que tenía AS-087 (nota abierta en borrador,
  atención viva, escucha abierta por ese profesional, sede con el asistente
  y autorización vigente), y con él las alergias y los antecedentes
  (AS-260). CUANDO la de la **preparación** quede terminada, DEBERÁ leer
  una vez sus alergias y antecedentes (§96) a nombre de quien abrió la
  escucha. NO DEBERÁ pedir nada mientras se escucha ni al pausar.
- **AS-648** — MIENTRAS la escucha de la atención esté abierta (escuchando o
  en pausa) o la transcripción de su última tanda no esté terminada, pedir
  a mano una lectura que lee esa conversación —el borrador (AS-086), las
  preguntas (AS-119), los exámenes (AS-103), los signos de la consulta
  (AS-427) y de la preparación (AS-245), las alergias de la preparación
  (§96)— DEBERÁ responder 409 `ASSISTANT_TRANSCRIPT_NOT_SETTLED`, sin llamar
  a ningún proveedor; sin escucha, o con su tanda terminada, como hasta
  ahora.
- **AS-649** _(enmienda AS-086, AS-245 y AS-435)_ — Toda propuesta que lee
  la conversación DEBERÁ llevar la **versión** de la transcripción de la que
  salió: el resumen SHA-256, en hexadecimal, de sus líneas en orden (inicio,
  fin, quién la dijo y texto). El borrador DEBERÁ ser uno por atención y
  versión (`note_draft_once_per_version`, en la base): pedirlo otra vez sobre
  la misma versión DEBERÁ responder el mismo, y sobre otra, uno nuevo, aunque
  el fin de la transcripción no cambie. Las lecturas que se responden de
  memoria (AS-245, AS-435) DEBERÁN llevar la versión en su clave. El
  borrador DEBERÁ decir de qué transcripción salió (`source`: `whole` o
  `listening`, como `final.settled`).
  > Antes se deduplicaba por `upToMs`: el segundo «Proponer» acertó porque C6
  > cambió el fin de 145 800 a 143 360 ms, por azar.
- **AS-650** — Una cita (`fromMs`–`toMs`) DEBERÁ resolverse a la línea que
  **más se solapa** con ella (a igual solape, la primera); y una propuesta
  que cita la conversación DEBERÁ seguir a la vista MIENTRAS alguna línea se
  solape con su cita, y leerse con el texto de las líneas que se solapan.
  Sustituye la «línea entera dentro» (`spokenIn`) y la línea que contiene
  `fromMs` (quién dijo una alergia o un antecedente). La purga (AS-057) la
  oculta igual: sin líneas no se solapa nada.
  > Los bordes que mueve C6 van de 20 ms a ~1,7 s: con la regla anterior, 13
  > de 23 rangos quedaban sin ninguna línea entera dentro.
- **AS-651** — SI el canal se cierra sin detener (AS-051) y la escucha sigue
  en pausa con `device-lost` durante **5 minutos** del reloj de la
  aplicación (D-421 B, aprobada por el autor el 03-12-2026), ENTONCES el sistema DEBERÁ
  detenerla como «Detener» —pasada de cierre, C6 y AS-647—, en nombre de
  quien la abrió; también la que quedó así antes de reiniciarse la API. Una
  pausa pedida por el profesional NO DEBERÁ detenerse sola.
- **AS-652** _(retirado por AS-672, D-423 B, 03-12-2026: la pasada entera responde las mismas palabras o se rechaza)_ _(enmienda AS-636)_ — SI C6 responde con menos de la mitad de
  las palabras de la tanda, ENTONCES DEBERÁ quedar `failed` con el motivo
  `too-thin`, no `service-unavailable`: el servicio respondió.
- **AS-653** _(solo interfaz; retira AS-640)_ — MIENTRAS se escucha, la
  pantalla DEBERÁ mostrar sólo que escucha y el tiempo (D-418 A); la
  conversación, sólo con **«Ver la conversación»**, que la abre marcada
  **«Provisional»**, y sólo con ella abierta DEBERÁ releerse con cada aviso
  de la pasada.
- **AS-654** _(solo interfaz)_ — Tras «Detener», MIENTRAS la transcripción no
  esté terminada, la Nota DEBERÁ decir **«Preparando la nota…»** y Signos
  **«Preparando la lectura…»**, sin bloquear nada; la pantalla DEBERÁ
  enterarse por aviso (canal o `encounter`), sin preguntar cada pocos
  segundos por el borrador; CUANDO quede terminada, DEBERÁ pedir **una
  vez** por tanda lo que antes pedía al «Detener» (los signos de la
  preparación, AS-257, y de la consulta) y, con el borrador nuevo, las
  preguntas (AS-129, AS-298).
- **AS-655** _(solo interfaz)_ — Una cita DEBERÁ abrir la línea que más se
  solapa con ella (AS-650), también tras C6. Un borrador con `source`
  `listening` DEBERÁ decir **«Hecha con la transcripción de la escucha: la
  definitiva no se pudo preparar.»**; y C6 `too-thin`, **«La transcripción
  definitiva oyó mucho menos que la escucha: queda la de la escucha.»**

### 101. La nota propuesta dice lo que no se oyó (D-422 B, 03-12-2026)

Con ADR-017 D nada rellena lo que la pasada no oyó (AS-587: audio que no
llegó o tramo que `clinica-ai` rechazó). La hoja de la conversación lo dice,
pero la Nota decía «hasta el minuto X de X» como si estuviera completa, y el
modelo proponía sin saber que faltaba algo: una alergia dicha en el hueco no
salía y nada lo avisaba. El autor aprobó D-422 B el 03-12-2026: decirlo en
la Nota y marcarlo para el modelo. **Cubre:** REQ-205.

- **AS-661** — Lo que el modelo lee de una escucha (el borrador de la nota,
  las alergias y antecedentes, los signos de la consulta y los de la
  preparación) DEBERÁ llevar, en su sitio entre las líneas, una línea sin
  marcador **«[no se oyó: M:SS a M:SS]»** por cada tramo que la pasada no
  oyó (`unheard` de AS-593, el mismo cálculo que la hoja), y la instrucción
  de NO dar por dicho ni por negado nada de lo que pudo decirse en él. Esa
  línea NO DEBERÁ poder citarse: una cita a ella no respalda nada. La
  instrucción va con su propia versión (`<versión>-unheard-1`). Sin tramos
  sin oír, lo que el modelo lee —texto, instrucción y versión— NO DEBERÁ
  cambiar: lo medido sigue valiendo (como AS-537).
- **AS-662** — El resumen del borrador DEBERÁ dar `unheard`: los tramos de
  AS-593 que leyó el último borrador terminado —los que empiezan antes de la
  primera línea que dejó fuera, también el último aunque nada se dijera
  después (AS-661)—, guardados con él en `note_draft.unheard_ms`: un tramo
  que la pasada marque después no se le atribuye. En `startMs`/`endMs` y en
  orden; vacío sin borrador terminado.
- **AS-663** _(solo interfaz)_ — CON un borrador terminado y algún tramo de
  AS-662, la Nota DEBERÁ decir, junto a lo propuesto, **«Faltan N s de la
  conversación (min MM:SS)»** con un tramo y **«Faltan N s de la
  conversación en K tramos (min MM:SS, MM:SS…)»** con varios —N, los
  segundos sumados, al menos uno por tramo; MM:SS, donde empieza cada uno,
  como el resto de la Nota—, en el aviso con secciones por decidir y en la
  línea sin ellas. Sin tramos, la Nota NO DEBERÁ cambiar.

### 102. El hueco junto a cada propuesta, y las negaciones en ámbar (D-424 B, D-425 B, 03-12-2026)

D-422 B dijo el hueco solo en la Nota. Un tramo perdido de la **preparación**
donde el paciente dijo una alergia dejaba Signos y Receta proponiendo sin
aviso, y con un hueco el modelo podía proponer «Sin alergias conocidas»
citando un «No, a nada más» que sí se oyó. El autor aprobó D-424 B y D-425 B
el 03-12-2026. **Cubre:** REQ-205.

- **AS-664** _(D-425 B)_ — CUANDO la lectura de la ficha (AS-260, AS-623)
  lea una escucha con algún tramo sin oír (AS-661), el sistema DEBERÁ
  proponer «Sin alergias conocidas» en ámbar con la duda `unheard`
  («Falta un tramo de la conversación») aunque la regla lo respalde, y
  aceptarlo SOLO con `confirmed: true` (AS-497); y lo negado (alergias y
  antecedentes, AS-497) DEBERÁ llevar esa misma duda, sin poder registrarse.
  Una duda que ya tenía (p. ej. `unbacked`) se queda. Es una regla
  determinista sobre lo respaldado, no una instrucción: el arnés (AS-277)
  aplica la misma función. Sin tramos, nada cambia.
- **AS-665** — Cada propuesta de la ficha DEBERÁ guardar los tramos sin oír
  que leyó su lectura (`proposal.unheard`, en `startMs`/`endMs`), y las tres
  vistas de la ficha (consulta, preparación y receta, AS-263, AS-627,
  AS-631) DEBERÁN dar `unheard` por escucha —`consultation` y
  `preparation`— con los tramos sin oír que esa escucha tiene ahora, haya o
  no propuestas, aceptadas o pendientes: lo que se perdió puede ser
  justamente la alergia que no se propuso (D-424). Vacíos sin tramos.
- **AS-666** — La lectura de Signos de la preparación (AS-245) y la de la
  consulta (AS-430) DEBERÁN dar `unheard`: los tramos sin oír de la escucha
  que leyeron —los mismos que el modelo recibe marcados (AS-661)—, también
  cuando leen las reglas. Vacío sin tramos.
- **AS-667** — Exámenes (AS-103) y «Podría preguntar» (AS-119) DEBERÁN
  recibir, como los demás lectores (AS-661), cada tramo sin oír en su sitio
  entre las líneas de la conversación con la instrucción de no darlo por
  dicho ni por negado, y versión propia `<versión>-unheard-1`; sin tramos,
  texto, instrucción y versión NO DEBERÁN cambiar.
- **AS-668** _(solo interfaz)_ — CON algún tramo de AS-665 o AS-666, la
  línea de AS-663 («Faltan N s de la conversación (min MM:SS)») DEBERÁ
  verse junto a las propuestas de Signos (las de la preparación: la lectura
  de signos de la consulta, AS-430, no tiene pantalla) y junto a las propuestas de la ficha de esa
  escucha (alergias en Signos y en Receta, y las de la consulta); una
  propuesta con la duda `unheard` DEBERÁ verse en ámbar con «Falta un tramo
  de la conversación», también entre lo negado, que entonces se abre solo.
  La línea se ve aunque esa escucha no deje ninguna propuesta. Sin tramos,
  nada cambia.
- **AS-676** _(D-427 B; enmienda AS-624 y AS-626)_ — CUANDO la preparación y
  la consulta propongan lo mismo (AS-626) y alguna de las dos lleve duda
  (AS-497, AS-664), la propuesta que se ve DEBERÁ llevar la más fuerte de
  las dos: `unheard` sobre cualquier otra, y cualquier otra sobre ninguna;
  entre dos dudas que no son `unheard`, la de la consulta. Así un tramo que
  la preparación no oyó no se pierde por haberse juntado: «Sin alergias
  conocidas» sigue en ámbar y pide la confirmación (AS-664): aceptarla
  SIN `confirmed: true` DEBERÁ rechazarse igual que lo que se ve en ámbar.
  Sin duda en ninguna, nada cambia.

### 103. Una sola transcripción, por tramos; las voces al «Detener» (D-423 B, ADR-017 anexo, 03-12-2026)

**Cubre:** REQ-202, REQ-205 · **Flujos:** F-03, F-04 · **Plan:** `planes/feat-escucha-por-tramos.md`

La pasada definitiva de `clinica-ai` deja de oír cada 5 s tramos de 15–30 s con solape (②): corta el audio guardado
en la pausa más cercana a un minuto y transcribe cada tramo una sola vez (CAI-059 a CAI-061). Lo que guarda es la
transcripción, sin voces. Al «Detener», la pasada de cierre transcribe el último tramo, y la pasada entera (AS-634)
pone las voces a esas mismas palabras con el audio entero (CAI-063). `clinica-ai` no guarda nada de una escucha entre
peticiones (CAI-062). Lo demás de §85, §86, §99 y §100 no cambia: el avance, sus reintentos, los huecos, cuándo se
propone y las citas por solape.

- **AS-670** _(enmienda AS-582)_ — MIENTRAS se escucha, CUANDO la escucha guarde un trozo de audio, el sistema
  DEBERÁ pedir la pasada definitiva SOLO SI lo oído alcanza el `nextAtMs` de la última respuesta de esa escucha (sin
  respuesta aún en este proceso, enseguida), con el audio desde lo confirmado (`resumeFromMs` = `confirmedUntilMs`)
  hasta lo oído, como mucho 150 s, `final` en el cierre, y sin `context`, `lastWords` ni `voices`. Una respuesta
  cuyo `nextAtMs` quede antes de su `confirmedUntilMs` o cuyo `resumeFromMs` no sea su `confirmedUntilMs` DEBERÁ
  tomarse como fuera de contrato (AS-586). En el cierre se pide siempre, hasta confirmar todo lo oído.
- **AS-671** _(enmienda AS-589 y AS-592; retira AS-590 y AS-591)_ — Las palabras de la pasada definitiva DEBERÁN
  guardarse sin voz, y la pasada definitiva NO DEBERÁ llevar la huella ni pedir a `clinica-ai` que olvide nada.
  Los turnos de una tanda sin pasada entera son turnos sin voz (AS-592); los cortes de voces DEBERÁN ser solo
  donde la escucha se reanuda tras una tanda terminada.
- **AS-672** _(enmienda AS-634 y AS-635; retira AS-652)_ — La pasada entera DEBERÁ mandar, con el audio de la
  tanda y la huella (AS-589), las palabras guardadas de la tanda en el reloj de ese audio. SI la respuesta no trae
  **exactamente** esas palabras —mismo número, texto, inicio y fin, en el mismo orden— con una voz válida cada una,
  ENTONCES DEBERÁ tratarse como un fallo del servicio (`service-unavailable`, AS-636): las palabras se quedan sin
  voces y la tanda queda terminada (AS-646). Con la respuesta buena, DEBERÁ cambiar solo las voces —nunca el texto,
  los tiempos ni el orden— y conservar las corregidas a mano (AS-594).
- **AS-673** _(enmienda AS-593)_ — La lectura de la escucha DEBERÁ dar `voices`: `pending` MIENTRAS la tanda puede
  cambiar todavía (se escucha, falta su pasada de cierre, o su pasada entera está `PREPARING`); `available` con la
  pasada entera `READY`; `unavailable` CUANDO la tanda terminó sin ella (falló, o no se pidió).
- **AS-674** _(solo interfaz; enmienda AS-653)_ — MIENTRAS se escucha o la transcripción se prepara, «Ver la
  conversación» DEBERÁ decir, bajo «Provisional», que lo dicho se escribe por tramos de cerca de un minuto y que quién
  habla se sabe al detener; con `voices` `unavailable`, DEBERÁ decir que no se pudo distinguir quién habla, y lo que
  se propone sobre la tanda DEBERÁ decir que salió de la transcripción sin voces (la nota, y los antecedentes y alergias
  de Signos, la atención y la Receta por `voiceless` de su escucha).
- **AS-675** — Dos escuchas a la vez (dos atenciones, o la preparación y la consulta) DEBERÁN transcribirse sin
  perder ningún tramo: `clinica-ai` las atiende de una en una (CAI-064) y la pasada entera, de una en una en la API
  (AS-634); ninguna DEBERÁ esperar más que su plazo (AS-586, `wholeTimeoutMs`).
- **AS-677** _(enmienda AS-587 y AS-661; pendiente P2-2 de `fix/hueco-en-propuestas`)_ — CUANDO una tanda termine
  con motivo (AS-587: revocada, atención cerrada, asistente apagado, sin audio, descartada) y lo confirmado no llegue
  a lo oído, el sistema DEBERÁ guardar en `listening_final_pass.unheard_ms` el tramo que no se transcribió, desde lo
  confirmado hasta lo oído —con tramos de cerca de un minuto (AS-670) esa cola puede ser de hasta 90 s—, para que lo
  que lea esa escucha lo marque (AS-661). Lo que se olvida a propósito (`listening-discarded` con `forgetFromMs`,
  AS-588) NO DEBERÁ contarse como no oído: el tramo llega solo hasta `forgetFromMs`, y un tramo ya guardado desde ahí
  DEBERÁ recortarse o quitarse. Sin cola, `unheard_ms` NO DEBERÁ cambiar.
  MIENTRAS la escucha esté detenida y su pasada de cierre aún deba la cola (`confirmedUntilMs` < `heardUntilMs`), lo
  que lee la escucha (AS-661: notas, propuestas, preguntas) DEBERÁ recibir esa cola como no oída; la pantalla NO DEBERÁ
  recibirla en `final.unheard`, porque ahí dice «Terminando la transcripción…».

### 104. La propuesta única no se pierde ni se adelanta (seguimientos de ADR-017 D, 03-12-2026)

**Cubre:** REQ-205, REQ-202 · **Flujos:** F-03, F-04 · **Plan:** `planes/fix-propuesta-robusta.md`

La revisión de `feat/escucha-una-pasada` dejó dicho que una tanda terminada se avisaba sólo en memoria (una caída
entre guardar y avisar perdía la propuesta), que lo propuesto en segundo plano no volvía a mirar el permiso de quien
abrió la escucha, que el borrador releía la transcripción por su fin y no por su versión, que una pantalla que no
pulsó «Detener» no mostraba los signos leídos y que corregir un turno ya fundido daba 404. Con por-tramos (§103) la
tanda queda terminada en `confirm` (sin pasada entera), `replaceRun` (READY) o `wholeFailed`.

- **AS-678** _(enmienda AS-646 y AS-647)_ — CUANDO el sistema pida lo que se propone de una tanda terminada (AS-647),
  DEBERÁ guardar en `listening_final_pass.proposed_until_ms` lo oído de esa tanda (`heard_until_ms`). AL ARRANCAR y en
  cada reintento de la pasada (AS-585), toda escucha cuya tanda esté terminada (AS-646) y cuya marca no sea lo oído
  DEBERÁ proponerse entonces, una vez, y marcarse; MIENTRAS su propuesta se pide en este proceso, NO DEBERÁ pedirse
  otra vez. Una tanda nueva (lo oído crece) DEBERÁ volver a deberse. Una escucha terminada sin pasada de cierre
  (`end`: descartar, revocar, borrar, atención cerrada) DEBERÁ quedar marcada sin proponer. Lo terminado antes de esta
  columna se marca como pedido al crearla: nada viejo se propone al arrancar.
- **AS-679** _(enmienda AS-647 y AS-651)_ — CUANDO una tarea de fondo proponga en nombre de alguien —el borrador de la
  consulta en el del profesional, la lectura de la preparación en el de quien abrió la escucha—, el sistema DEBERÁ
  construir su principal **actual** desde la base (cuenta activa, asignaciones de rol no revocadas, roles activos,
  permisos del catálogo) y pedirla sólo dentro de lo que ese principal puede hacer ahora: la preparación en las sedes
  donde tiene `vitals:write` y `assistant:dictate-vitals` con el asistente encendido (como su ruta, AS-245 y AS-623);
  el borrador si tiene `record:write` y `assistant:use` en la sede de la atención (AS-026). SI la cuenta no está activa
  o le falta el permiso en esa sede, ENTONCES NO DEBERÁ proponerse nada en su nombre ni en el de otro: queda a mano.
- **AS-680** _(enmienda AS-649 y AS-088)_ — CUANDO se escriba un borrador, el sistema DEBERÁ leer la transcripción
  entera y escribirlo SOLO SI su versión (AS-649) es la del borrador pedido. SI cambió desde que se pidió (la pasada
  entera, una corrección a mano, otra tanda), ENTONCES el borrador DEBERÁ fallar con
  `ASSISTANT_DRAFT_TRANSCRIPT_CHANGED` sin llamar al modelo, y el de la versión nueva DEBERÁ pedirse como en AS-647
  SÓLO SI la transcripción ya está terminada.
- **AS-681** _(enmienda AS-593 y AS-649)_ — La lectura de la escucha DEBERÁ dar en `final.run` el id de la tanda
  terminada (`<desde>-<hasta>`, en ms del reloj de la escucha) CUANDO `settled` no sea nulo, y nada si no. MIENTRAS se
  lee la preparación con el asistente para una versión, otra petición de esa misma versión DEBERÁ recibir esa misma
  lectura, sin una segunda llamada al modelo.
- **AS-682** _(solo interfaz; enmienda AS-654)_ — CUANDO Signos, con la toma editable y **aún sin guardar**, vea una
  tanda terminada (`final.run`) que esta pantalla no leyó —recargada, detenida por el servidor a los 5 min (AS-651), o
  detenida en otra pantalla—, DEBERÁ pedir su lectura una vez, sin «Proponer», y mostrar los signos como propuesta.
  Corregir una toma ya guardada NO DEBERÁ traer de nuevo lo que oyó una tanda («Proponer de nuevo» sigue a mano), y
  la detenida con «Detener» en cualquier copia de la pantalla se lee una sola vez.
- **AS-683** _(enmienda AS-317 y AS-594)_ — CUANDO se corrija quién dijo un turno cuyo inicio ya no es el de un turno
  pero cae dentro de uno (otra corrección lo fundió), el sistema DEBERÁ responder 409
  `ASSISTANT_TRANSCRIPT_TURN_MOVED` sin cambiar nada. Fuera de todo turno, 404 `ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND`
  como hasta ahora.
- **AS-684** _(solo interfaz)_ — Ante `ASSISTANT_TRANSCRIPT_TURN_MOVED` la hoja de la conversación DEBERÁ releerla y
  decir que la conversación cambió y que se vuelva a tocar la línea.


### 105. Lo cancelado del borrador no queda guardado (D-335 §1, 06-12-2026)

**Cubre:** REQ-178 · **Flujos:** F-04 · **Plan:** `planes/fix-borrador-una-transaccion.md` · **Solo servidor:** AS-685

Un intento del borrador guardaba sus secciones en `ai_suggestion` y luego, en otra transacción, se daba por
terminado. «Dejar de esperar», la firma o la revocación de la autorización de grabar caídas entre las dos dejaban
las secciones como propuestas ocultas que nadie veía (AS-090) y que calidad contaba como reemplazadas (AS-346).
El autor decidió no guardarlas: minimización de datos.

- **AS-685** _(enmienda AS-143, AS-147 y AS-169)_ — CUANDO un intento del borrador termine de redactarse, el
  sistema DEBERÁ guardar sus secciones en `ai_suggestion` y darlo por terminado en **una sola transacción**. SI al
  terminar ese intento ya no estaba redactándose —lo canceló «Dejar de esperar», la firma o la revocación de la
  autorización (AS-143, AS-147, AS-169)— o la autorización de grabar ya no está vigente, ENTONCES NO DEBERÁ quedar
  guardada ninguna de sus secciones, ni oculta. Una cancelación que llega cuando el intento ya terminó lo encuentra
  terminado, como hasta ahora.
  > Se prueba contra PostgreSQL: una cancelación entre las secciones y el final deja cero filas de ese intento; sin
  > ella, todas (control positivo).

## Códigos de error nuevos

| Código                                  | Clase base             | HTTP      | Cuándo                                                                                                                                        |
| --------------------------------------- | ---------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `ASSISTANT_NOT_CONFIGURED`              | `ExternalServiceError` | 502       | La cadena está vacía (AS-006)                                                                                                                 |
| `ASSISTANT_PROVIDER_FAILED`             | `ExternalServiceError` | 503 / 502 | Ningún proveedor respondió (reintentable, AS-007) o el modelo falló (AS-008)                                                                  |
| `SUGGESTION_ALREADY_DECIDED`            | `ConflictError`        | 409       | La propuesta ya se aceptó o se descartó (AS-023)                                                                                              |
| `SUGGESTION_NOT_FOUND`                  | `NotFoundError`        | 404       | La propuesta, o su atención, no existe o está fuera del alcance (AS-021)                                                                      |
| `SUGGESTION_INVALID`                    | `ValidationError`      | 422       | Fuentes que no son un lugar conocido, o aceptar sin nada guardado (AS-020)                                                                    |
| `ASSISTANT_SPENDING_CEILING_REACHED`    | `QuotaExceededError`   | 429       | El techo del mes no admite el intento, o no hay techo (AS-017)                                                                                |
| `ASSISTANT_NOTE_EMPTY`                  | `ValidationError`      | 422       | La nota de la atención no tiene texto del que leer problemas (AS-028)                                                                         |
| `ASSISTANT_NOT_ENCOUNTER_OWNER`         | `ForbiddenError`       | 403       | Quien pide no es el profesional de la atención (AS-039). Vive en `shared/domain/errors` (también la hoja) |
| `SUGGESTION_DIAGNOSIS_MISMATCH`         | `ValidationError`      | 422       | El diagnóstico con que se acepta no es de esa atención o no está (AS-037)                                                                     |
| `ASSISTANT_ENCOUNTER_NOT_FOUND`         | `NotFoundError`        | 404       | La atención no existe o es de una sede fuera del alcance (AS-039, EN-121). Vive en `shared/domain/errors` (también la hoja) |
| `ASSISTANT_ENCOUNTER_CLOSED`            | `ConflictError`        | 409       | La atención ya no admite contenido clínico nuevo (AS-039)                                                                                     |
| `ASSISTANT_PROPOSAL_NOT_KEPT`           | `ExternalServiceError` | 503       | El modelo respondió pero su intento no quedó en `ai_run` (AS-036, AS-040)                                                                     |
| `ASSISTANT_READING_IN_PROGRESS`         | `ConflictError`        | 409       | Ya hay una lectura de esa atención en curso (AS-040)                                                                                          |
| `ASSISTANT_PSEUDONYMIZER_FAILED`        | `ExternalServiceError` | 503 / 502 | `clinica-ai` no respondió (reintentable) o respondió fuera de contrato (AS-033)                                                               |
| `ASSISTANT_LISTENING_UNAVAILABLE`       | `ExternalServiceError` | 503       | `clinica-ai` no puede escuchar: sin reconocedor, sin detector de voz o caído (AS-048)                                                         |
| `ASSISTANT_LISTENING_NOT_OPEN`          | `ConflictError`        | 409       | Una orden de pausar o una trama sin escucha abierta en ese canal (AS-049)                                                                     |
| `ASSISTANT_LISTENING_FAILED`            | `ExternalServiceError` | 503       | Una orden de la escucha falló por algo que no es del médico: la base, un fallo (AS-058)                                                       |
| `ASSISTANT_ALLERGY_CHECK_FAILED`        | `ExternalServiceError` | 503       | Las alergias del paciente no se pudieron leer o comparar: nada se propone ni se confirma (AS-070)                                             |
| `ASSISTANT_ALLERGY_CONTRAINDICATION`    | `ConflictError`        | 409       | Una línea a confirmar coincide exactamente con una alergia (AS-071, AS-073)                                                                   |
| `ASSISTANT_PRESCRIPTION_LINE_NOT_READY` | `ValidationError`      | 422       | Una línea a confirmar no es de la última lectura, ya se decidió, no tiene medicamento del CNMB o ya está en la receta (AS-073)                |
| `SUGGESTION_PRESCRIPTION_MISMATCH`      | `ValidationError`      | 422       | La receta con que se enlaza no es de la atención, está descartada o no tiene esa línea (AS-074)                                               |
| `SUGGESTION_ORDER_MISMATCH`             | `ValidationError`      | 422       | La orden con que se enlaza no es de la atención, está descartada, no tiene ese examen o el examen no es un candidato de la propuesta (AS-109) |

| `ASSISTANT_TRANSCRIPT_EMPTY` | `ValidationError` | 422 | No hay transcripción de la que redactar el borrador (AS-086) |
| `ASSISTANT_NOTE_NOT_OPEN` | `ConflictError` | 409 | La atención no tiene la nota 002 abierta en borrador (AS-086, AS-094) |
| `ASSISTANT_DRAFT_INTERRUPTED` | `ExternalServiceError` | 503 | La API se reinició mientras redactaba el borrador (AS-093) |
| `ASSISTANT_DRAFT_FAILED` | `ExternalServiceError` | 503 | El borrador falló por algo que no es del médico: la base, un fallo (AS-093) |
| `ASSISTANT_DRAFT_RETRY_LIMIT` | `QuotaExceededError` | 429 | «Volver a pedir» sobre un tramo que ya falló tres veces (AS-093) |
| `ASSISTANT_DRAFT_CANCELLED` | `ConflictError` | 409 | El borrador se canceló: se firmó la nota o el médico dejó de esperarlo (AS-143, AS-147) |
| `NOTE_SIGN_WHILE_LISTENING` | `ConflictError` | 409 | Se pidió firmar mientras el asistente escucha la atención (AS-140). Vive en `encounter` |
| `NOTE_SIGN_WHILE_DRAFTING` | `ConflictError` | 409 | Se pidió firmar mientras se redacta el borrador de la nota (AS-141). Vive en `encounter` |
| `CLINICAL_HISTORY_CHART_NOT_OPEN` | `ConflictError` | 409 | La ficha de la historia no existe o la absorbió una unificación (AS-200). Vive en `clinical-record` |
| `ASSISTANT_PREPARATION_OVER` | `ConflictError` | 409 | La consulta de la atención ya se escucha: la preparación terminó (AS-240, AS-244) |
| `SUGGESTION_CHART_MISMATCH` | `ValidationError` | 422 | Lo registrado con que se acepta una propuesta de la ficha no es de su paciente, de su clase, de quien acepta o es anterior a ella (AS-265) |
| `ASSISTANT_VOICEPRINT_CONSENT_REQUIRED` | `ValidationError` | 422 | Se mandó la voz sin el consentimiento de su dueño (AS-310) |
| `ASSISTANT_VOICE_NOT_HEARD` | `ValidationError` | 422 | La grabación no tiene voz suficiente para la huella (AS-311) |
| `ASSISTANT_VOICE_UNAVAILABLE` | `ExternalServiceError` | 503 | El servicio de voz o su modelo no están (AS-311) |
| `ASSISTANT_VOICEPRINT_MISSING` | `ConflictError` | 409 | Encender «Distinguir mi voz» sin voz registrada (AS-313) |
| `ASSISTANT_TRANSCRIPT_LINE_NOT_FOUND` | `NotFoundError` | 404 | La línea cuya etiqueta se corrige no existe en esa escucha (AS-317) |
| `ASSISTANT_TRANSCRIPT_SIGNED` | `ConflictError` | 409 | La atención tiene la nota 002 firmada: quién dijo cada línea ya no se corrige (AS-424) |
| `PATIENT_INSTRUCTIONS_NOT_AVAILABLE` | `ConflictError` | 409 | La nota 002 de la atención no está firmada: la hoja sale del Plan firmado (AS-405). Vive en `shared/domain/errors` |
| `PATIENT_INSTRUCTIONS_STALE` | `ConflictError` | 409 | La hoja cambió en otra pestaña o la cambió otra persona (AS-408). Vive en `shared/domain/errors` |
| `PATIENT_INSTRUCTIONS_NOT_DELIVERED` | `NotFoundError` | 404 | Se pidió el PDF de una hoja que no se ha entregado (AS-410). Vive en `documents` |
| `PATIENT_INSTRUCTIONS_OUTDATED` | `ConflictError` | 409 | Las recetas cambiaron después de entregar la hoja (AS-418). Vive en `documents` |
| `ASSISTANT_DRAFT_TRANSCRIPT_CHANGED` | `ConflictError` | 409 | La transcripción cambió desde que se pidió el borrador: se pide el de la nueva (AS-680) |
| `ASSISTANT_TRANSCRIPT_TURN_MOVED` | `ConflictError` | 409 | El turno cuya persona se corrige ya es parte de otro: otra corrección lo fundió (AS-683) |

## Niveles de prueba

| Requisito                                                      | Nivel                                                                                                       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| AS-001                                                         | Tipos (`@ts-expect-error`, lo comprueba `tsc`) y recorrido de `src/`                                        |
| AS-002 a AS-010                                                | Unitario, con `fetch` y proveedores falsos                                                                  |
| AS-015 (al arrancar y cada día)                                | Unitario del módulo con reloj falso                                                                         |
| AS-011, AS-012, AS-014, AS-015, AS-017                         | Integración contra PostgreSQL, con control positivo                                                         |
| AS-020 a AS-024 (la base)                                      | Integración contra PostgreSQL, con control positivo                                                         |
| AS-022 (el cálculo)                                            | Unitario del dominio                                                                                        |
| AS-623, AS-624, AS-625, AS-626 | Unitario del servicio (lee sólo la preparación, una lectura sustituye a la de su ámbito, el hablante de la línea, lo repetido una vez, enfermería acepta sin ser la profesional) + **integración contra PostgreSQL por HTTP** con control positivo: enfermería lee, acepta y descarta las de la preparación; una de la consulta por sus rutas da `SUGGESTION_NOT_FOUND`; sin `assistant:dictate-vitals`, 403 |
| AS-629, AS-630 | Unitario del servicio (sólo alergias de la preparación, sin dueño de la atención) + **integración contra PostgreSQL por HTTP** con control positivo: un médico sin `assistant:use` lee, acepta y descarta; una de antecedentes da `SUGGESTION_NOT_FOUND`; otra sede, `ASSISTANT_ENCOUNTER_NOT_FOUND`; enfermería sin `record:write`, 403 |
| AS-676 | Unitario de `withPreparation` (duda de la preparación, de la consulta, distintas y ninguna) y del servicio (`overview` con un tramo sin oír en la preparación) |
| AS-631 | Unitario en `clinica-web` de las propuestas en la Receta + recorrido F-04 |
| AS-670, AS-671 | Unitario del servicio de la pasada con `clinica-ai` falso (pide al alcanzar `nextAtMs`, desde lo confirmado, fuera de contrato) y del adaptador + **integración contra PostgreSQL y MinIO** con el doble HTTP de CAI-061 (40 s y 130 s, reinicio, caída, revocación) |
| AS-672, AS-673 | Unitario de `namedWordsOf`, `voicesShownOf` y del servicio de la entera + **integración contra PostgreSQL**: `replaceRun` con otras palabras no reemplaza nada, con las mismas sí (control) |
| AS-674 | Unitario en `clinica-api` de `ChartProposalService` (`voiceless` por escucha); en `clinica-web` de `TranscriptSheet`, `final-transcript`, `NoteDraftNotice` y `ChartProposals` + recorridos F-04 de la escucha |
| AS-677 | **Integración contra PostgreSQL**: la cola de una tanda revocada entra en `unheard_ms`; descartada, solo hasta `forgetFromMs` y lo guardado desde ahí se recorta; sin cola, nada (control). **Unitaria**: detenida, el lector recibe la cola pendiente y la pantalla no; escuchando o hecha, no (controles) |
| AS-675 | Medición en pantalla con dos escuchas a la vez (`evidencias/feat-escucha-por-tramos/medicion.md`) |
| AS-678 | Unitario del servicio de la pasada con almacén falso (caída entre guardar y avisar → el reintento propone una vez; marcada → nada; en curso → no dos; `end` → nada) + **integración contra PostgreSQL** del almacén (la marca, una tanda nueva vuelve a deberse, `end` marca; control positivo sin marca) |
| AS-679 | Unitario de `SettledProposals` y del borrador (sin cuenta, inactiva, sin permiso, otra sede → nada; con permiso → se pide, control) + **integración contra PostgreSQL** del adaptador del principal (asignación revocada, rol inactivo, cuenta inactiva; control positivo) |
| AS-680 | Unitario del servicio del borrador: versión cambiada → falla sin llamar al modelo y pide la nueva si está terminada; misma versión → escribe (control) |
| AS-681 | Unitario de la conversación (`run` sólo terminada) y de la lectura de la preparación (dos a la vez → una llamada; otra versión → dos) |
| AS-683 | Unitario del dominio de turnos y del servicio; contrato del error; **integración contra PostgreSQL** de `labelTurn` (fundido → `moved` sin cambiar nada; inicio de turno → `labelled`, control) |
| AS-682, AS-684 | Unitario en `clinica-web` de `usePreparationListening` (tanda no leída → una lectura; leída → ninguna; toma no editable o ya guardada → ninguna; cabecera y tarjeta → una) y de la hoja ante el 409; recorrido en pantalla con capturas |
| AS-627, AS-628 | Unitario en `clinica-web` de las propuestas en Signos y de la etiqueta + recorrido F-03 con el proveedor falso |
| AS-013, AS-016, AS-018, AS-019                                 | Unitario (AS-018 sobre `pruneToAllowlist`)                                                                  |
| AS-025, AS-028, AS-035, AS-036, AS-039, AS-040, AS-041         | Unitario con seudonimizador y proveedor falsos                                                              |
| AS-026, AS-027, AS-036, AS-037, AS-038                         | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-042                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-043, AS-044                                                 | Componente de la pestaña y recorrido F-04                                                                   |
| AS-045, AS-046, AS-047, AS-056                                 | Integración HTTP y del canal contra PostgreSQL, con control positivo                                        |
| AS-048, AS-049, AS-050, AS-051, AS-054, AS-055, AS-058         | Unitario con reconocedor y reloj falsos; AS-051 también de punta a punta en la integración                  |
| AS-052, AS-053 (la base), AS-057                               | Integración contra PostgreSQL, con control positivo                                                         |
| AS-053 (el código)                                             | Recorrido de los archivos de la escucha                                                                     |
| AS-059, AS-060, AS-061                                         | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| AS-062                                                         | Guion contra la API y `clinica-ai` en marcha, fuera del verify                                              |
| AS-086 (la base), AS-090, AS-094, AS-096, AS-097               | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-087, AS-088, AS-089, AS-091, AS-092, AS-093, AS-095, AS-099 | Unitario con seudonimizador, proveedor, reloj y almacenes falsos                                            |
| AS-098                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-100, AS-101, AS-102                                         | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| AS-119 a AS-125                                                | Unitario con seudonimizador, proveedor, reloj y almacenes falsos                                            |
| AS-119, AS-121 (la base), AS-122, AS-123, AS-125               | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-126                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-127                                                         | Unitario del proveedor de demostración                                                                      |
| AS-118, AS-128 a AS-133                                        | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| AS-200 a AS-207 (la base)                                      | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-203, AS-204, AS-205, AS-206 (el cálculo)                    | Unitario del dominio con el día de hoy inyectado                                                            |
| SC-097                                                         | Guion contra la API de la rama en marcha, fuera del verify                                                  |
| AS-210 a AS-216                                                | Componente; recorrido F-04                                                                                  |
| AS-030 a AS-034                                                | Unitario con `fetch` falso; AS-031 y AS-032 sobre `env.schema`; prueba manual contra `clinica-ai` en marcha |
| AS-063 a AS-073, AS-077, AS-078                                | Unitario con seudonimizador, proveedor y lector de alergias falsos                                          |
| AS-064, AS-069, AS-070, AS-072 a AS-076                        | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-079                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-080 a AS-082                                                | Componente de la pestaña y recorrido F-05                                                                   |
| AS-103 a AS-108, AS-110, AS-112, AS-113                        | Unitario con seudonimizador, proveedor y catálogo falsos                                                    |
| AS-104, AS-106, AS-107, AS-109 a AS-111                        | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-109 (la base)                                               | Integración contra PostgreSQL, con control positivo                                                         |
| AS-114                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-115 a AS-117                                                | Componente de la pestaña y recorrido F-05                                                                   |
| AS-140 a AS-142, AS-144, AS-147                                | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-143, AS-146, AS-151                                         | Unitario con almacenes, reloj, reconocedor y proveedor falsos                                               |
| AS-145                                                         | Integración contra PostgreSQL, con control positivo                                                         |
| AS-148 a AS-150, AS-152                                        | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| `ASSISTANT_TRANSCRIPT_EMPTY`                                   | `ValidationError`                                                                                           | 422 | No hay transcripción de la que redactar el borrador (AS-086)                             |
| `ASSISTANT_NOTE_NOT_OPEN`                                      | `ConflictError`                                                                                             | 409 | La atención no tiene la nota 002 abierta en borrador (AS-086, AS-094)                    |
| `ASSISTANT_DRAFT_INTERRUPTED`                                  | `ExternalServiceError`                                                                                      | 503 | La API se reinició mientras redactaba el borrador (AS-093)                               |
| `ASSISTANT_DRAFT_FAILED`                                       | `ExternalServiceError`                                                                                      | 503 | El borrador falló por algo que no es del médico: la base, un fallo (AS-093)              |
| `ASSISTANT_DRAFT_RETRY_LIMIT`                                  | `QuotaExceededError`                                                                                        | 429 | «Volver a pedir» sobre un tramo que ya falló tres veces (AS-093)                         |
| `ASSISTANT_DRAFT_CANCELLED`                                    | `ConflictError`                                                                                             | 409 | El borrador se canceló: se firmó la nota o el médico dejó de esperarlo (AS-143, AS-147)  |
| `NOTE_SIGN_WHILE_LISTENING`                                    | `ConflictError`                                                                                             | 409 | Se pidió firmar mientras el asistente escucha la atención (AS-140). Vive en `encounter`  |
| `NOTE_SIGN_WHILE_DRAFTING`                                     | `ConflictError`                                                                                             | 409 | Se pidió firmar mientras se redacta el borrador de la nota (AS-141). Vive en `encounter` |

| `ASSISTANT_DICTATION_NOT_HEARD` | `ValidationError` | 422 | La grabación del dictado llegó vacía, no se pudo leer o no se oyó ninguna voz (AS-186) |
| `ASSISTANT_DICTATION_UNAVAILABLE` | `ExternalServiceError` | 503 | `clinica-ai` no puede transcribir: sin reconocedor, sin secreto, caído o sin responder (AS-186) |
| `ASSISTANT_OTHER_INSTANCE` | `ExternalServiceError` | 503 | Otra instancia de la API tiene el candado del asistente, o ésta perdió su conexión (AS-619) |
| `ASSISTANT_EXPORT_NOT_RECORDED` | `ExternalServiceError` | 503 | La fila `EXPORT` que precede al envío a un proveedor no se pudo escribir: no se envió nada (AS-621) |
| `ASSISTANT_TRANSCRIPT_NOT_SETTLED` | `ConflictError` | 409 | La escucha sigue abierta o su transcripción no está terminada: lo que lee la conversación se propone solo al quedar lista (AS-648) |

## Niveles de prueba

| Requisito                                                      | Nivel                                                                                                       |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| AS-001                                                         | Tipos (`@ts-expect-error`, lo comprueba `tsc`) y recorrido de `src/`                                        |
| AS-002 a AS-010                                                | Unitario, con `fetch` y proveedores falsos                                                                  |
| AS-015 (al arrancar y cada día)                                | Unitario del módulo con reloj falso                                                                         |
| AS-011, AS-012, AS-014, AS-015, AS-017                         | Integración contra PostgreSQL, con control positivo                                                         |
| AS-020 a AS-024 (la base)                                      | Integración contra PostgreSQL, con control positivo                                                         |
| AS-022 (el cálculo)                                            | Unitario del dominio                                                                                        |
| AS-013, AS-016, AS-018, AS-019                                 | Unitario (AS-018 sobre `pruneToAllowlist`)                                                                  |
| AS-025, AS-028, AS-035, AS-036, AS-039, AS-040, AS-041         | Unitario con seudonimizador y proveedor falsos                                                              |
| AS-026, AS-027, AS-036, AS-037, AS-038                         | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-042                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-043, AS-044                                                 | Componente de la pestaña y recorrido F-04                                                                   |
| AS-045, AS-046, AS-047, AS-056                                 | Integración HTTP y del canal contra PostgreSQL, con control positivo                                        |
| AS-048, AS-049, AS-050, AS-051, AS-054, AS-055, AS-058         | Unitario con reconocedor y reloj falsos; AS-051 también de punta a punta en la integración                  |
| AS-052, AS-053 (la base), AS-057                               | Integración contra PostgreSQL, con control positivo                                                         |
| AS-053 (el código)                                             | Recorrido de los archivos de la escucha                                                                     |
| AS-059, AS-060, AS-061                                         | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| AS-062                                                         | Guion contra la API y `clinica-ai` en marcha, fuera del verify                                              |
| AS-086 (la base), AS-090, AS-094, AS-096, AS-097               | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-087, AS-088, AS-089, AS-091, AS-092, AS-093, AS-095, AS-099 | Unitario con seudonimizador, proveedor, reloj y almacenes falsos                                            |
| AS-098                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-100, AS-101, AS-102                                         | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| AS-119 a AS-125                                                | Unitario con seudonimizador, proveedor, reloj y almacenes falsos                                            |
| AS-119, AS-121 (la base), AS-122, AS-123, AS-125               | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-126                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-127                                                         | Unitario del proveedor de demostración                                                                      |
| AS-118, AS-128 a AS-133                                        | Componente y composable; recorrido F-04 con el audio de prueba                                              |
| AS-030 a AS-034                                                | Unitario con `fetch` falso; AS-031 y AS-032 sobre `env.schema`; prueba manual contra `clinica-ai` en marcha |
| AS-063 a AS-073, AS-077, AS-078                                | Unitario con seudonimizador, proveedor y lector de alergias falsos                                          |
| AS-064, AS-069, AS-070, AS-072 a AS-076                        | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-079                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-080 a AS-082                                                | Componente de la pestaña y recorrido F-05                                                                   |
| AS-103 a AS-108, AS-110, AS-112, AS-113                        | Unitario con seudonimizador, proveedor y catálogo falsos                                                    |
| AS-104, AS-106, AS-107, AS-109 a AS-111                        | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-109 (la base)                                               | Integración contra PostgreSQL, con control positivo                                                         |
| AS-114                                                         | Arnés (`eval/`), fuera del verify                                                                           |
| AS-115 a AS-117                                                | Componente de la pestaña y recorrido F-05                                                                   |
| AS-140 a AS-142, AS-144, AS-147                                | Integración HTTP contra PostgreSQL, con control positivo                                                    |
| AS-143, AS-146, AS-151                                         | Unitario con almacenes, reloj, reconocedor y proveedor falsos                                               |
| AS-145                                                         | Integración contra PostgreSQL, con control positivo                                                         |
| AS-148 a AS-150, AS-152                                        | Componente y composable; recorrido F-04 con el audio de prueba                                              |

| AS-180 a AS-183 (la lectura) | Unitario del dominio, con las frases de SigmAI |
| AS-180, AS-184, AS-186 | Unitario del servicio y del adaptador con `fetch` y reconocedor falsos |
| AS-180, AS-185, AS-186, AS-187, AS-196 | Integración HTTP contra PostgreSQL, con control positivo |
| AS-188 | Arnés (`eval/`), fuera del verify |
| AS-189 a AS-195, AS-198 | Componente y composable; recorrido F-03 con el audio de prueba y `clinica-ai` |
| AS-160 (la base), AS-161, AS-162, AS-164, AS-165, AS-167, AS-168, AS-169 | Integración HTTP contra PostgreSQL, con control positivo |
| AS-160 (el dominio), AS-163, AS-166 | Unitario con lector y reloj falsos; AS-163 y AS-166 también en la integración del canal |
| AS-170 a AS-175 | Componente y composable; recorridos F-08 y F-02 |
| AS-240, AS-241 (la base), AS-243, AS-245, AS-252 | Integración HTTP contra PostgreSQL, con control positivo |
| AS-240, AS-242, AS-244 | Unitario del acceso y del servicio con lectores, reloj y reconocedor falsos; integración del canal |
| AS-246 a AS-251, AS-253, AS-254 | Unitario del dominio y del servicio con seudonimizador y proveedor falsos |
| AS-255 | Arnés (`eval/`), fuera del verify |
| AS-256 a AS-259 | Componente y composable; recorrido F-03 con el audio de prueba, `clinica-ai` y el modo de demostración |
| AS-427, AS-428, AS-433 | Integración HTTP contra PostgreSQL, con control positivo |
| AS-429 a AS-432, AS-434, AS-435, AS-440 | Unitario del dominio y del servicio con seudonimizador y proveedor falsos |
| AS-436 | Arnés (`eval/`), fuera del verify |
| AS-437, AS-438, AS-441 | Retirados (AS-456) |
| AS-453 a AS-456 | Componente y composable; recorrido F-04 con los audios de prueba (AS-454: el de la preparación) |
| AS-461 | Unitarias del servicio (cancelar y volver a escuchar: lo cancelado no vuelve; lo retenido se tira; una tanda pausada y reanudada se descarta entera; sin saber el comienzo no se borra nada); integración del almacén y del canal contra PostgreSQL (bitácora `DELETE`, la consulta no descarta) |
| AS-460 | Unitarias: la afirmación de quien prepara aceptada (la transcripción de la prueba del autor), su pregunta rechazada, la de otra persona rechazada, el paciente sin cambio y las líneas seguidas de un solo hablante |
| AS-457, AS-458 | Unitarias: la barrera en modo dictado (lista cerrada, campo equivocado, retirado en voz alta), la mezcla con las reglas (distintos, presión de una fuente) y la salida (interruptor, autorización, exportación); integración de la ruta del dictado; prueba con el proveedor real |
| AS-514, AS-515 | Unitarias de la frase referida, de las reglas, de la lectura del asistente (dictado, preparación y consulta) y de la mezcla, con su control medido; integración de la ruta del dictado; arnés (`eval:dictado`, `eval:preparacion`, `eval:signos-consulta`) fuera del verify |
| AS-462 | Unitario del dominio: la impresión partida en dos líneas, y la que va más allá de la siguiente |
| AS-469 | Composable `useScreenAwake` con `navigator.wakeLock` simulado (pide al capturar, suelta al pausar o detener y al salir, repide al volver visible, sin soporte no falla); `useListening` con la página oculta; texto de la pausa |
| AS-468 | Composable de la cabecera (dictado con la consulta iniciada, «Cancelar», control sin consulta); recorrido F-04 |
| AS-467 | Unitario del servicio (el prompt no lo pide; un motivo que el modelo dé no se propone), del lector de demostración; integración de la ruta de la preparación; componente de Signos en la web y recorrido F-03 |
| AS-466 | Unitario del dominio (la frase que la nota no dice, la repetida), del servicio y del proveedor de demostración; integración de la clase y su enlace contra PostgreSQL, del lector y de la ruta (enlace «tal cual», campo vacío, control positivo); componente en la web |
| AS-465 | Unitario de la barrera (antes de la próxima cita, frente a en la próxima cita); componente del aviso en la web |
| AS-464 | Unitario del dominio con una transcripción sintética como la de la consulta de prueba (la pregunta hecha con la respuesta perdida, la que siguió en la línea siguiente, la que nadie hizo aunque sus palabras estén en una respuesta) y del prompt |
| AS-463 | Unitario del dominio (la frase, el motivo que nombra la enfermedad, el problema nuevo en un control, el «control en 3 días») y del servicio; componente del panel en la web (el toque registra «Subsecuente») |
| AS-470 a AS-475 | Unitario del dominio (los datos de la ficha, sus marcas, las cifras), del redactor, de las preguntas y de los problemas con seudonimizador y proveedor falsos (AS-475: el texto sin ficha igual al de antes); integración del borrador por HTTP con la ficha y un proveedor espía (lo que llega y lo que no); la barrera de AS-472 con los escenarios de las dos revisiones clínicas; recorrido F-04 con una ficha con antecedentes y signos; arnés `--con-ficha`, fuera del verify |
| AS-280 | Unitario del lector de números, con los falsos positivos |
| AS-281 a AS-283 | Unitario del dominio y del servicio con seudonimizador y proveedor falsos, y del proveedor de demostración |
| AS-284 | Arnés (`eval/`), fuera del verify |
| AS-285, AS-286 | Componente; recorrido F-03 con el modo de demostración |
| AS-348 (la semana y las tasas), AS-352 (el CSV), AS-353 | Unitario del dominio con reloj inyectado |
| AS-345 a AS-351, AS-352 (la ruta), AS-353 (la ruta) | Integración HTTP contra PostgreSQL, con control positivo |
| AS-354, AS-355, AS-356 | Componente; recorrido F-08 (`f08-calidad-asistente`) |
| AS-520, AS-521, AS-523, AS-525, AS-530 | Integración contra PostgreSQL con dos sedes y control positivo (lo de la otra sede, lo de una atención en curso y lo que no es texto queda; la fila del borrado no se cambia ni se borra; sin bitácora no se borra) |
| AS-522, AS-524 | Integración HTTP: 403 sin permiso, `SITE_SCOPE_DENIED` fuera de la sede o sin sede sin tenerlas todas; unitario del servicio |
| AS-532 | Componente en la web (`DiagnosisProposals`/`DiagnosesPanel`/`PrincipalChoiceDialog`): «Aceptar los N» lleva la certeza y el «Principal» marcado de cada fila; sin principal pregunta con el sugerido marcado (la fila marcada, o la primera; también al reabrir), registra el elegido primero como principal y los demás como secundarios con su certeza; «Cancelar» no registra; un principal que llega con la pregunta abierta la cierra sin registrar; con principal no pregunta. Recorrido F-04 que use «Aceptar los N» en Diagnósticos, ajustado |
| AS-526, AS-528 | Recorrido F-08 (`f08-borrar-transcripciones`) para AS-526 y AS-530 (AS-527, retirado por D-360 §2) |
| AS-558, AS-559, AS-560 | Unitarias: cada función con un seudonimizador falso que corre las fechas (falla antes); la regla de marcadores en los nueve prompts y el de demostración; cada bloque con un dato que escribe las marcas. Sin proveedor real ni arnés |
| AS-561, AS-562, AS-563, AS-564 | Unitarias: la barrera del borrador con la cifra cambiada y sus controles (la misma cifra en dígitos, en palabras y en otra unidad pasa); la lectura del dictado con su instrucción y una línea «patient»; cada JSON de ejemplo contra su esquema; las líneas que recibe la elección. Sin proveedor real ni arnés |
| AS-565, AS-566 | Unitarias: la comprobación con cada forma de identificador y sus falsos positivos (fechas, presiones, recuentos), un texto largo sin «@» en tiempo lineal, cada función y el adaptador con un seudonimizador que deja pasar un teléfono por grupos (falla antes); el adaptador con lo que manda entre ángulos. Sin proveedor real ni arnés |
| AS-567, AS-568 | Unitarias: la lectura de problemas pide los diagnósticos anteriores con la sede de la atención y no con las de quien lee (falla antes); la barrera del borrador con una cifra, un lado, un periodo y dos a la vez, cada uno con su motivo. En la web, el motivo de cada uno. Sin proveedor real ni arnés |
| AS-569, AS-570, AS-571 | Unitarias: la barrera del borrador con la parte escrita sin su lado y sus controles (con el lado, otra cosa de la línea, negada, con otra cifra); la lectura del dictado con una línea del paciente, una estimación, el mismo signo de quien mide y la ruta con las reglas; la levotiroxina en mg y mcg sin unidad dicha. En la web, el motivo. Sin proveedor real ni arnés |
| AS-572 | Unitarias con el proveedor de prueba: revocada, ni el seudonimizador ni el modelo reciben la conversación y la nota sí (falla antes); vigente, sí la reciben (control positivo); revocada mientras se prepara, el modelo no se llama; revocada y sin nota, `ASSISTANT_NOTE_EMPTY` sin llamar a nadie. Integración contra PostgreSQL con la autorización en la base: revocada, solo la nota; vigente, la ecografía dicha. Sin proveedor real ni arnés |
| AS-573 | Unitarias con el proveedor de prueba: la autorización revocada entre la primera comprobación y la llamada, el modelo no se llama, en el borrador, la ficha, las preguntas, la preparación, los signos y el dictado (falla antes); vigente, se llama (control positivo); la cadena con el primero en 503 y la revocación antes del segundo, el segundo no se llama (control: permitida, contesta); revocada mientras el modelo redacta, el borrador se cancela sin guardar nada. Integración contra PostgreSQL con la revocación escrita en la base mientras se prepara el borrador, mientras el modelo lo redacta y mientras se prepara la ficha: nada llega al modelo después, y el borrador redactado se cancela; sin revocar, el borrador y la ficha (control). Sin proveedor real ni arnés |
| AS-574 | Unitarias del dominio: la línea de la cita con su día de la semana y su hora en Guayaquil con un instante pasada la medianoche UTC (falla antes); las frases del Plan con control y fecha tal cual, sin cortar en «Dr.», «nov.» ni «a. m.», y no la medición, la negación, la vuelta al trabajo o a clases, la fecha pasada ni el rango de horas; sin ninguna, nada (control); con la línea del sistema, la frase del modelo con fecha cuenta en `dropped` en cualquier sección, y sin ella pasa como antes (control); la línea del Plan con un medicamento no se copia; el tope. Servicio con almacén y modelo falsos: la cita gana al Plan y se lee después del modelo. Integración contra PostgreSQL (escrita; la corre la principal): la cita elegida frente a una anulada o no presentada con y sin liberar, una reservada liberada, otro paciente, otro médico, otra sede, la de la atención, una pasada, una reservada antes de empezar la atención y un sobrecupo, cada una con su control positivo. Sin proveedor real ni arnés |
| AS-575 a AS-580 | Unitarias del servicio de la escucha con un almacén espía (trozos de 30 s, cortes por hueco, pausa y corte; nada con el interruptor apagado; nada reenviado dos veces; lo retenido no se escribe al revocar ni al descartar), del servicio del audio con almacén y depósito falsos (borrado que falla queda pendiente y el barrido lo recoge; lectura recortada), del cifrado y de la configuración (sin clave, clave corta, depósito de adjuntos). Integración contra MinIO y PostgreSQL reales: lo del depósito no es el audio y cambiado un byte no se descifra; la regla de 1 día; cada borrado —detener, revocar, descartar, borrar ahora, barrido de 24 h con reloj inyectado— con control positivo (el objeto estaba) y negativo (lo de otra atención y del otro ámbito sigue); la bitácora no se cambia ni se borra; ninguna tabla con columna binaria |
| AS-581 a AS-588 | Unitarias de la configuración; del adaptador con `fetch` falso (el contrato de `contracts/openapi.json` de `clinica-ai`, 404/422 como negativa, 5xx y tiempo agotado como transitorios, nada de texto en los errores); del dominio (audio con huecos, contexto y últimas palabras); del servicio con almacén, audio y `clinica-ai` falsos (una petición en curso, lo que llega se junta, cierre al detener y borrado sólo tras guardar, transitorio sin mover el avance, negativa que salta, hueco con `final` antes, revocar corta la petición en curso, respuesta tardía no guarda); de la escucha (trozos de 5 s, detener no borra y pide el cierre). Integración contra PostgreSQL: palabras inmutables, orden único, CHECK del avance y sus controles; guardado condicionado al avance; purga, «Borrar ahora» y «Cancelar» con las palabras. Integración contra MinIO, PostgreSQL y un doble HTTP de `final-pass`: escucha con cierre y borrado del audio, reinicio a mitad sin duplicar ni perder, revocación, audio barrido → `audio-missing` |
| AS-589 a AS-598 | Unitarias del adaptador (voces, `voiceChanges`, `DELETE`, contrato de E3); del dominio de turnos (voz, silencio de 1 200 ms, «no-se» dentro con índices exactos, cortes de voces, lectura aparte de «no-se»); de la conversación (un turno de tres líneas se lee como un signo, el paciente no es dictado, línea que cruza el borde sin doble valor, huecos, apagado igual, `final`, corrección por turno); del servicio de la pasada (huella vigente, olvido, avisos contados, interruptor de la sede, espera con tope); de la firma (espera sólo con alta). Integración contra PostgreSQL: persona y fuente con sus CHECK y el disparador (modelo sólo hasta DONE, a mano nunca de vuelta), cambios de voz en la transacción, cortes; contra PostgreSQL, MinIO y el doble HTTP de `final-pass` con voces: persona guardada, `final` completo, `DELETE` al revocar; «Borrar ahora» cuenta palabras |
| AS-599, AS-600 | Solo interfaz (`clinica-web`): la guarda del estándar —ningún «Proponer» fuera de `AssistantAction`— que falla antes; pruebas de componente de la fila de Signos y de la sección aceptada con ámbar fuera (aviso, frases, tocar añade en su orden, firmada o deshecha sin aviso); recorrido F-04 con capturas |
| AS-601 a AS-605 | Unitarias del dominio (sugeridos con y sin frase en la nota, con un problema nombrado de código no R —ninguno sugerido— y con sólo síntomas —sugeridos—, tope de tres, fecha en el nombre; marca de resultado ajena o de otro examen ignorada; `confirms` sólo de esta atención y positivo, siempre presuntivo; `against` → ámbar sin descartar; impresión escrita o problema sin código → ninguno sugerido; el código no especificado primero; examen de la orden, de la nota no negada y ajeno); de la ficha (resultados tras su marca, sin resultados byte a byte igual; los de otras atenciones sólo con el resumen encendido, de la ficha superviviente); del servicio con proveedor de prueba (resultados de la atención, síntomas en su fila, el apoyado primero, la fila `EXPORT` de la historia con resultados de otra atención, la evidencia retirada de un resultado ya no vigente, AS-475 byte a byte con control, aceptar un sugerido sin `confirmed` rechazado y con él aceptado). Los resultados se leen con el lector de AS-200 y AS-201, cuya integración contra PostgreSQL ya cubre el alcance de la ficha absorbida, el informe sustituido o anulado y la orden no emitida; la sede y los 14 días, en unitarias con su control. Arnés `presuntivo` con casos inventados |
| AS-615, AS-618 | Unitarias del arnés (`eval/`): el cargador rechaza un libreto con una alergia o una enfermedad en los antecedentes de la nota (falla antes con los 25 de entonces) y acepta cirugías, hábitos y medicación; el manifiesto lleva la versión de lo esperado; `--revision` recibe el veredicto por hecho y por frase y el resultado no |
| AS-620 | Integración contra PostgreSQL: un disparador que rechaza la fila deja la hoja y las líneas como estaban; control positivo sin él |
| AS-621 | Unitarias de cada lectura con la bitácora que rechaza: el proveedor de prueba no recibe ninguna llamada; integración del registrador estricto contra PostgreSQL con control positivo |
| AS-622 | Unitarias de la lectura de antecedentes con la bitácora que rechaza: ni el seudonimizador ni el proveedor de prueba reciben llamada y no se propone nada; integración por HTTP: tras un borrador quedan dos filas `EXPORT`, la del borrador y `assistant_chart_reading` |
| AS-616, AS-617 | Unitarias de las instrucciones del borrador (`c2-draft-11`) y medida con la batería de libretos: L07 y L22 con motivo y L22 con el colesterol anterior en la nota |
| AS-633 a AS-639 | Unitarias de la configuración (AS-633); del adaptador con `fetch` falso (cuerpo de CAI-053, plazo por duración, 404/5xx/fuera de contrato como fallo); del servicio con almacén, audio y `clinica-ai` falsos (cierre complete → PREPARING sin borrar, incomplete → borra; una a la vez; respuesta → reemplazo y borrado; fallo → FAILED y borrado; reanudar, revocar, cerrar; reintento tras reinicio; audio barrido). Integración contra PostgreSQL: el reemplazo en una transacción con su control (sin PREPARING la base rechaza palabras tras DONE), la persona a mano pasa a las nuevas, CHECK de `whole_state` con NULL. Integración contra MinIO, PostgreSQL y un doble HTTP: escucha con cierre, pasada entera y audio borrado |
| AS-640 | Solo interfaz (`clinica-web`): unitarias de `final-transcript.ts` (borrador, preparando, lista, fallida) y del composable (al pasar a lista vuelve a leer signos y alergias); recorridos F-03 y F-04 de la escucha con capturas |
| AS-644 a AS-652 | Unitarias del dominio (solape: la línea que más se solapa, empate, sin solape; versión: mismo texto misma versión, un borde o una voz cambiada otra; terminada según cierre, C6 y motivo), del servicio de la pasada con almacén falso (aviso de terminada una vez; C6 ready, failed con cada motivo, apagada, tanda incompleta), del borrador (se pide al terminar y no al escuchar; mismo borrador por versión; otro tras C6 con el mismo fin), de las lecturas (409 mientras escucha o prepara), de la escucha (sin reconocedor: el audio va a la pasada; abandonada 5 min → detenida; pausa a mano no). Integración contra PostgreSQL: `note_draft_once_per_version` con control, `whole_reason` `too-thin` admitido por el CHECK y uno inventado rechazado, la tabla `transcript_segment` ya no existe |
| AS-653 a AS-655 | Solo interfaz (`clinica-web`): unitarias de `lineAt` por solape con bordes movidos como C6, del aviso y de los composables (sin sondeo, una lectura por tanda al terminar); recorridos F-03 y F-04 con una consulta en que C6 mueve bordes, capturas |

## Preguntas abiertas

Todas en **D-241**: el monto del techo, el plazo del texto sin atención, qué
fallos activan el respaldo, los modelos de OpenAI, el tope para atenciones sin
firma, cuánto se guarda `ai_run`, si los intentos rechazados cuentan en el
techo, la reserva con varias instancias y la retención en cada proveedor.
En **D-243**: si las propuestas salen en un derecho de acceso y cuánto se
guarda la descartada. En **D-247**: escuchar sin la autorización de grabar
hasta A3 (resuelto por A3: AS-165), el tope de 90 días de una transcripción sin firma, quién ve la
transcripción, el léxico de la clínica y el estado de la escucha en una sola
instancia de la API. En **D-249**: la ficha fuera del borrador, dónde va un
diagnóstico dicho, de qué reloj son los 3 minutos, el borrador con la nota
abierta, el vocabulario protegido del léxico y la redacción en el proceso.
En **D-250**: los procedimientos ordenables, lo que pide el paciente en la
conversación, el umbral para encender, el catálogo entero en el prompt y la
prioridad que nadie marca. En **D-253**: las secciones vacías con el asistente
apagado, las opcionales en la lista, revisar de nuevo al escribir, preguntar
por alergias y lo que la ficha ya sabe.
prioridad que nadie marca. En **D-252**: interrumpir sin bloqueo, la escucha
en pausa, firmar cualquier nota de la atención, qué secciones se miden y
«Dejar de esperar».
En **D-254**: dónde va el interruptor, con qué valor nacen las sedes, quién
registra la autorización de grabar, qué pasa con lo transcrito al revocarla,
si vale para todas las atenciones y qué funciones no la piden.
En **D-255**: el permiso propio de enfermería, el interruptor de la sede sin
la autorización de grabar, la temperatura axilar en la única casilla, los
límites de SigmAI frente a los de la base, lo que no mide la voz sintética,
reemplazar lo ya tecleado y los graves que deja el reconocedor.
En **D-350**: cuándo y cuántos diagnósticos sugiere el asistente, qué
resultados recibe, si un resultado propone «definitivo» y el texto que ve el
médico.

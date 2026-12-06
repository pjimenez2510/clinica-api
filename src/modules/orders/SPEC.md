# SPEC — Módulo `orders`

**Estado:** borrador · **Fecha:** 20 de agosto de 2026
**Formato:** EARS, según ADR-010 · **Prefijo:** `ORD-###`

Pedir un examen y recibir su resultado. Es el módulo que convierte una frase del
médico —«biometría hemática»— en una petición con número, y el papel que vuelve
del laboratorio en un dato que se puede graficar, comparar y alertar.

> **Se escribe ANTES del código.** No existe `src/modules/orders/` con nada
> dentro. Lo que sí existe, y va por delante, son **siete tablas**:
> `service_order`, `service_order_item`, `diagnostic_report`,
> `observation_result` de la Fase 0, y `exam_definition`,
> `exam_definition_analyte`, `analyte_definition` y `analyte_reference_range` de
> `20260820052524_clinical_flow_states`. Este documento **no reinventa esas
> garantías: las cita por su nombre**, y marca con la nota que exige
> `.claude/rules/especificaciones.md` lo que la norma pide y la base todavía no
> puede guardar. Son **once** marcas, y dos de ellas —el número de orden y la
> constancia del aviso de un valor crítico— son **obligaciones legales**.

---

## La distinción que decide todo el diseño

```
SE PIDE (1 línea)                    SE RECIBE (6-20 valores)
«Biometría hemática»          →      Hemoglobina · Hematocrito · Leucocitos
1 línea en la orden                  Plaquetas · Neutrófilos % · Linfocitos %
1 línea en la factura                cada uno con su unidad, su rango por sexo
1 concepto del tarifario             y edad, y su bandera de anormalidad
```

En la industria se llaman **ordenable** (`exam_definition`) y **resultable**
(`analyte_definition`), y todos los estándares los separan: HL7 v2 los pone en
segmentos distintos —OBR y OBX—, y LOINC tiene un campo dedicado a clasificarlos.

**Y el MSP ya lo hizo así.** El formulario **010A** organiza el pedido en
secciones fijas —hematología, química sanguínea, orina, heces, hormonas,
microbiología— con casilleros predefinidos que se marcan con una X. Y el **010B**
—el informe— trae sus columnas dadas por la norma:

> `DETERMINACIÓN · RESULTADO · UNIDAD DE MEDIDA · VALOR DE REFERENCIA`

Eso es un modelo de datos entregado por el ministerio, y es exactamente lo que
`observation_result` guarda: `analyte_display`, el valor, `unit` y
`reference_low` / `reference_high` / `reference_text`.

---

## La advertencia que gobierna el despliegue

> ⚠️ **Un sistema a medias es peor que el papel, y está medido.** Las consultas
> con sistemas **híbridos papel-electrónico** fallaron en avisar resultados
> anormales **más** que las de solo papel: en ese estudio **el 7,1 % de los
> resultados anormales nunca se comunicó al paciente**, con consultas que iban
> del 0 % al 26,2 %. Una revisión de 19 estudios sitúa el fallo de seguimiento
> **entre el 6,8 % y el 62 %**, con cánceres perdidos entre las consecuencias.

**Consecuencia concreta, y es un requisito y no un aviso:** si algún día se
integra un laboratorio y quedan otros en papel, **la cola de órdenes sin
resultado tiene que cubrir los tres** (ORD-023). Una cola que solo enseña el
canal integrado mejora la ergonomía y **empeora la seguridad del paciente**: el
médico deja de repasar la carpeta de papeles porque «ya está en el sistema», y lo
que no está en el sistema deja de mirarlo nadie.

Por eso este módulo no tiene un modo «integrado» y otro «manual». Tiene **una
sola cola**, alimentada por la orden —que siempre existe— y no por el canal por
el que vuelva el resultado.

---

## La norma que este módulo hace cumplir

**Acuerdo Ministerial 00002393** (*Reglamento para el funcionamiento de los
laboratorios clínicos*), en dos artículos que deciden dos requisitos:

- **Art. 43** — las órdenes deben estar *«codificadas de manera consecutiva»*.
  Es la obligación legal detrás de ORD-006, el número de orden propio.
- **Art. 39** — *«Los laboratorios clínicos que detectaren valores de alerta,
  deberán informar de manera urgente al médico tratante y/o al usuario, con la
  finalidad de que éste busque atención emergente.»* «Urgente» **sin minutos**,
  así que el plazo lo pone la clínica (ORD-063) y lo que el sistema garantiza es
  que el valor crítico se **detecte** (ORD-035, ORD-036) y **se vea** (ORD-060).

- **Art. 42** — el formulario **010** vincula también al sector privado, que es
  por lo que `exam_definition.form_010_section` existe y se imprime.

**Acuerdo Ministerial 00115-2021**, art. 6 — la orden y el informe son parte del
contenido de la HCU, y por tanto siguen su régimen: se corrigen añadiendo, nunca
sobrescribiendo (ORD-050).

**Ninguna norma ecuatoriana exige LOINC.** Se verificó: el formulario 010 no
tiene columna de código, y la única mención oficial está en la Norma Técnica de
Telesalud (A.M. 00044-2025), obligatoria solo para quien preste telesalud. Por
eso `analyte_definition.loinc_code` es **opcional y secundario**, nunca clave:
el mapeo automático alcanzó precisión 0,59, y un código puesto «a ojo» viaja a
una interoperación y afirma algo falso.

---

## Alcance

**Dentro:**

1. Emitir una orden de examen desde una atención, con sus líneas, tras
   componerla y corregirla en borrador (ORD-095 a ORD-099).
2. La cola de **órdenes sin resultado**, que envejece, con dueño y plazo.
3. Registrar el informe que vuelve: valores estructurados por analito, con su
   unidad, su rango de referencia y su bandera **calculada**.
4. La **corrección** de un informe, que nunca sobrescribe el anterior.
5. Las dos colas de seguridad: **resultados sin orden** y **valores críticos**.
6. La conciliación por **`Cedula`** de un informe en papel contra las órdenes
   abiertas de esa ficha.
7. El catálogo de lo ordenable: qué exámenes hay, qué analitos producen, qué
   muestra y qué preparación necesitan; y, con `catalog:manage`, su alta y su
   corrección desde la pantalla (§10).

**Fuera:**

- **El precio y la factura.** Una línea de orden es una línea de factura, pero
  lo que cuesta es `charge_item`, de `billing`, resuelto de la lista de precios
  del pagador en la fecha de servicio (ORD-002). Este módulo **no lee ni escribe
  ningún importe**.
- ~~Editar el catálogo de exámenes y analitos.~~ Entra con §10 (ORD-103 a
  ORD-111): la clínica lo administra en pantalla con `catalog:manage`.
- **La receta.** Un medicamento no es un examen: `prescription` tiene su propia
  cadena de firma y su propia norma.
- **La imagen y su informe radiológico.** `ServiceOrderCategory` admite
  `IMAGING`, y la orden se emite igual; lo que este módulo **no** modela es el
  DICOM ni el visor.
- **La interfaz de transcripción.** Cómo se ve una pantalla de captura de veinte
  analitos es de `clinica-web`.
- **La integración con un laboratorio concreto.** D-A-012: ningún laboratorio
  ecuatoriano publica API. Lo que se construye es el canal manual, y está
  diseñado para que añadir un canal automático **no cambie la cola**.

---

## Vocabulario

| Término | Qué significa exactamente aquí |
| --- | --- |
| **Ordenable** | `exam_definition`. Lo que el médico pide y la factura cobra: una línea. «Biometría hemática completa» (`EX-BH`). |
| **Resultable** / **analito** | `analyte_definition`. Lo que devuelve **un** valor, con su unidad y su tipo: «Hemoglobina» (`HB`), 13,4 g/dL. |
| **Determinación** | Cómo el formulario 010B llama a un analito. Se usa el término del ministerio en los textos que lee el usuario, y `analyte` en el código. |
| **Orden** | `service_order`. La petición entera: una atención, un profesional, una sede, una fecha, y N líneas. |
| **Línea** | `service_order_item`. Un ordenable pedido. Es la unidad que **envejece**: `completed_at IS NULL` significa «no ha vuelto». |
| **Informe** | `diagnostic_report`. Lo que el laboratorio devuelve contra una orden. Tiene estado y puede sustituir a otro. |
| **Resultado** | `observation_result`. Un valor de un analito dentro de un informe. |
| **Rango de referencia** | `analyte_reference_range` con `range_kind = 'REFERENCE'`. El intervalo normal, cualificado por sexo y por **edad en días**. |
| **Rango crítico** | `analyte_reference_range` con `range_kind = 'CRITICAL'`. **No es un rango de referencia más estrecho**: es la banda que tiene que llegar hoy a una persona. |
| **Bandera** | `observation_result.abnormal_flag`. `NORMAL`, `LOW`, `HIGH`, `CRITICAL_LOW`, `CRITICAL_HIGH` — o **vacía**, que significa «no había con qué compararlo» y no «normal». |
| **Cola de pendientes** | Las órdenes con `pending_items > 0`. La pieza que casi nadie construye. |
| **Resultado sin orden** | Un `observation_result` con `order_item_id` nulo: volvió un valor que nadie pidió, o que nadie supo emparejar. **Nunca se descarta ni se empareja solo.** |

---

## Entregas priorizadas

**El criterio:** una entrega es P1 si sin ella un resultado puede perderse sin
que nadie se entere, o si es obligación legal; P2 si el flujo funciona pero el
trabajo manual queda sin apoyo; P3 si mejora la explotación del dato.

### E1 — La orden existe, se emite y se lee _(P1)_

Emitir una orden desde una atención con N líneas, cada una un `exam_definition`
activo; congelar el código y el nombre en la línea; leerla dentro del alcance de
sede. Anular una línea que se pidió por error.

**Por qué es P1:** sin la orden no hay nada que conciliar, y el número
consecutivo del art. 43 no se captura retroactivamente.
**Prueba independiente:** pedir `EX-BH` y `EX-GLUCOSA-AYUNAS` en una sola orden y
comprobar que son **dos** líneas y que `pending_items` vale 2; anular una y
comprobar que baja a 1 **sin que la fila desaparezca**.
**Cubre:** ORD-001 a ORD-009.

### E2 — La cola de órdenes sin resultado, que envejece _(P1)_

La lista de lo que se pidió y no ha vuelto, ordenada por antigüedad, con los días
que lleva esperando contados en `America/Guayaquil` y la marca de vencida contra
el `turnaround_hours` del examen.

**Por qué es P1:** es la razón de ser del módulo. Una orden de hace diez días sin
respuesta es tan peligrosa como un resultado huérfano y **mucho más invisible**,
porque nadie la está buscando.
**Prueba independiente:** una orden de hace diez días y una de hoy; la de hace
diez días sale primera, dice `10` días y sale **vencida**; la de hoy no.
Y con la sesión en `Asia/Tokyo` los días son los mismos.
**Cubre:** ORD-020 a ORD-026.

**Solo servidor:** ORD-023. Que la cola no distinga canales es una propiedad de
la consulta —se alimenta de la orden y no del canal—, y en pantalla no hay un
canal que enseñar.

### E3 — El resultado estructurado y su bandera _(P1)_

Registrar el informe: un valor por analito, con el tipo que el analito declara,
la unidad congelada, el rango de referencia resuelto **por sexo y por edad** y la
bandera **calculada por el sistema**.

**Por qué es P1:** la bandera es lo que convierte veinte números en una alerta.
Y calcularla es la red de seguridad de la que habla el art. 39: muchos
laboratorios mandan solo «alto/bajo», o nada.
**Prueba independiente:** la misma hemoglobina de 12,5 g/dL es `NORMAL` en una
paciente y `LOW` en un paciente, con los rangos reales de la siembra
(`HB`: 13,0–17,0 `MALE`, 12,0–15,5 `FEMALE`).
**Cubre:** ORD-030 a ORD-042.

**Solo servidor:** ORD-031, ORD-036. El nombre congelado en la fila y la
resolución del rango por sexo y edad en días son escritura y cálculo del
servidor; la pantalla enseña su resultado, que citan ORD-034, ORD-037 y ORD-038.

### E4 — La corrección que nunca sobrescribe _(P1)_

Corregir un informe emitiendo uno **nuevo** que sustituye al anterior. El
anterior sigue legible y dice desde cuándo está corregido.

**Por qué es P1:** un valor que cambia en silencio es un incidente de seguridad,
no una edición. El médico que actuó sobre el valor viejo tiene que poder ver el
valor viejo.
**Prueba independiente:** corregir una glucosa de 95 a 195 y comprobar que las
**dos** filas existen, que la vieja no cambió y que la vieja dice quién y cuándo
la sustituyó.
**Cubre:** ORD-050 a ORD-055.

### E5 — Las dos colas de seguridad _(P1)_

Los resultados sin orden, que nunca se descartan ni se emparejan solos, y los
valores críticos, que tienen que llegar hoy a una persona.

**Por qué es P1:** son las dos formas que tiene un resultado de perderse. La
primera es la que produce el resultado huérfano; la segunda es el art. 39.
**Prueba independiente:** una glucosa de 25 mg/dL sale en la cola de críticos
**aunque el laboratorio la haya enviado sin bandera**; un analito que nadie pidió
queda con `order_item_id` nulo y sale en la cola de sin orden. Y el aviso de la
glucosa queda registrado con a quién, quién, cuándo y por qué medio: desde ese
momento sale de la cola, y la constancia se edita en el sitio sin perder la
versión anterior (ORD-120).
**Cubre:** ORD-040 a ORD-043, ORD-046, ORD-060 a ORD-068, **ORD-120**, y
**ORD-122**: el valor crítico dice con qué umbral se marcó.

**Solo servidor:** ORD-061, ORD-064. Que la cola se construya sobre los umbrales
propios y que la constancia no se pueda borrar ni cambiar de origen son
garantías del cálculo y de la base; en pantalla no hay nada que las enseñe.

### E6 — La conciliación por `Cedula` _(P1)_

Buscar, con la cédula del informe en la mano, las órdenes abiertas de esa ficha.

**Por qué es P1:** es lo que hace usable el canal de papel, que es el único que
existe hoy. Y es donde se decide **no** crear fichas: la creación automática de
paciente desde un resultado es la causa principal de fichas duplicadas.
**Prueba independiente:** una cédula que ninguna ficha lleva se rechaza y
**no crea nada**; una cédula de una ficha absorbida por una fusión encuentra las
órdenes de la ficha superviviente.
**Cubre:** ORD-080, ORD-081.

### E7 — El catálogo de lo ordenable, en lectura _(P2)_

Qué exámenes se pueden pedir, qué analitos produce cada uno y en qué orden, qué
muestra y qué preparación exige, cuánto tarda.

**Por qué es P2:** sin él la orden se emite igual —el cliente conoce el id— pero
la preparación del paciente no se imprime, y un ayuno que nadie dijo es una
extracción repetida.
**Cubre:** ORD-010 a ORD-012.

### E8 — El PDF del laboratorio _(P2, bloqueada)_

**No se construye todavía y no es una decisión de prioridad: falta el esquema.**
No hay tabla de adjuntos en ninguna parte del modelo. Ver ORD-070 y ORD-071.

### E9 — La orden en borrador y el examen con tipo _(P1)_

Componer la orden en la pestaña de la atención, guardarla en borrador,
corregirla, descartarla o emitirla; elegir los exámenes de una lista filtrada
por el tipo de la orden.

**Por qué es P1:** una orden que se emite al primer clic y solo se corrige
anulando líneas llena la cola de pendientes de pedidos que nadie quería, y un
hemograma pedido como «Imagen» llega al laboratorio equivocado.
**Prueba independiente:** guardar un borrador con `EX-BH`, cambiarlo por
`EX-GLUCOSA-AYUNAS`, emitirlo y comprobar que lleva el siguiente número de la
sede y que un borrador descartado antes no consumió ninguno; pedir `EX-BH` en
una orden de imagen y ver el rechazo.
**Cubre:** ORD-095 a ORD-102, y **ORD-116**: el borrador que se descarta sin
confirmación y vuelve con «Deshacer».

**Solo servidor:** ORD-100, ORD-102. Que el borrador no salga en la cola, ni en
caja, ni en la verificación, ni cuente para anular la atención son filtros de
las consultas del servidor; en pantalla no hay nada que enseñar salvo su
ausencia.

### E10 — El catálogo de exámenes, administrado por la clínica _(P2)_

Dar de alta y corregir un examen —datos, tipo, sección, muestra, preparación,
entrega, laboratorio—, su estructura de resultados —analitos en orden, con su
tipo de valor, unidad, decimales y valores admitidos—, los rangos de referencia
y críticos de cada analito por sexo y edad, y la prestación con que se cobra.

**Por qué es P2:** sin él el catálogo sólo lo cambia una siembra, y un examen
que la clínica hace y el sistema no tiene se pide a mano o no se pide.
**Prueba independiente:** crear un examen de laboratorio con dos analitos y sus
rangos, cobrarlo con una prestación de laboratorio, pedirlo desde una atención;
y ver rechazada la prestación de imagen.
**Cubre:** ORD-103 a ORD-111. ORD-103, ORD-108, ORD-109 y ORD-169 se retiraron
con ADR-013 (el examen es un servicio: BI-278, BI-280, BI-284).

**Solo servidor:** ORD-110, ORD-111. Que un cambio del catálogo no altere un resultado ya
registrado es una propiedad de lo que el resultado congela; en pantalla no hay
nada que lo enseñe. La fila de `access_audit` de cada alta o corrección
(ORD-111) se prueba contándola, como las de PR-090 a PR-093.

### E11 — La orden que se compone y se imprime sin dudas _(P1)_

Cambiar de tipo mientras se compone sin perder lo marcado, y una orden impresa
que se lee como el 010A: lo pedido por sección, con la cabecera del formulario,
y cada indicación con el nombre de su examen y el ayuno a la vista.

**Por qué es P1:** revisión del autor del 06-10-2026, con capturas. Volver a
marcar lo que se desmarcó solo es un examen que se olvida, y dos «Preparación»
sin examen hacen que el paciente llegue desayunado a la glucosa.
**Prueba independiente:** marcar `EX-BH` y `EX-GLUCOSA-AYUNAS`, pasar a Imagen
y volver: siguen marcados. Emitir y abrir el PDF: «HEMATOLOGÍA» y «BIOQUÍMICA»
encabezan sus exámenes, la cabecera trae el sexo y, arriba de las indicaciones,
la línea del ayuno nombra la glucosa; la biometría, que no pide preparación, no
ocupa línea.
**Cubre:** ORD-123, ORD-125, ORD-126, ORD-127, ORD-128, **ORD-150** —la
orden en pantalla agrupada y con el sexo como el PDF (`feat/f05-certificados-ordenes`)—.

ORD-127 y ORD-128 (D-138.1 y D-138.5) entran en esta rama por encargo de la
principal: son de la bandera y de la lista de borradores, no del papel.

**Solo servidor:** ORD-125, ORD-126, ORD-127. Los dos primeros son el
contenido del PDF, que compone el servidor y la pantalla entrega sin tocar
(DOC-002, DOC-006): se prueban sobre el layout en la API y, sobre los bytes
que entrega el clic, en el recorrido `f05-documentos`; lo que la pantalla
enseña de ellos es ORD-130 y ORD-150. ORD-127: la edad con que se elige el
rango no se ve en pantalla.

**Solo interfaz:** ORD-123, ORD-150. Lo marcado de otro tipo vive en la
pantalla mientras se compone y nunca viaja: el servidor sólo recibe la orden de
un tipo, y lo que rechaza la mezcla es ORD-097, ya probado contra la base.
ORD-150 es la orden emitida tal como la pinta la pantalla.

### E12 — Un examen anulado no recibe informe _(P1)_

Una orden cuyos exámenes están todos anulados no ofrece transcribir su informe,
y la API lo rechaza; ningún valor queda colgado de un examen anulado.

**Por qué es P1:** un informe sobre lo que se retiró pone una lectura bajo una
petición que ya no existe, y cierra una línea que nadie espera.
**Prueba independiente:** anular el único examen de una orden emitida: la
pantalla de la orden no enseña «Transcribir informe», y `POST
/v1/orders/<id>/reports` responde `ORDER_ITEM_NOT_PENDING` sin escribir nada.
**Cubre:** ORD-124.

**Solo servidor:** ORD-124 (la parte del analito que solo respondía a una línea
anulada, que queda sin línea): es la forma de lo que se guarda.

### E13 — Lo que el autor decidió sobre la orden y los críticos _(P1)_

El ayuno es un dato del examen, la orden en pantalla nombra el examen de cada
indicación, un examen con resultados no se anula, y una edad estimada no deja
a un recién nacido sin alerta.

**Por qué es P1:** decisiones del autor del 06-10-2026 (D-137, D-139.1,
D-139.2) sobre lo que llega al paciente y al laboratorio.
**Prueba independiente:** marcar «Pide ayuno» con 8 horas en un examen cuya
preparación no empieza por «Ayuno», pedirlo y emitir: la orden en pantalla y
el PDF dicen «Venga con 8 horas de ayuno como mínimo (…)». Registrar un
informe parcial y ver que la línea ya no ofrece «Anular».
**Cubre:** ORD-129 a ORD-132.

**Solo servidor:** ORD-132 (el umbral elegido no se ve en pantalla).
**Solo interfaz:** ORD-130. Es cómo la pantalla pinta las indicaciones que el
PDF ya dice (ORD-125, ORD-129).

### E14 — Corregir el catálogo de exámenes en el sitio _(P1, 06-10-2026)_

AD-6, AD-10 y AD-11 del inventario de D-126 y D-127 (§14).

**Prueba independiente:** corregir el código de un examen que nadie pidió, y
ver el rechazo en uno ya pedido; cambiar la unidad de un analito con rangos
escribiendo los rangos nuevos en el mismo guardado.
**Cubre:** ORD-140, ORD-141, ORD-142. **Solo servidor:** ORD-142.

### E15 — El Tarifario de prestaciones 2014 _(P2)_

**Prueba independiente:** importar el tarifario sobre una base con el de
desarrollo: el buscador de códigos de tarifario encuentra las prestaciones
oficiales, y un examen que aún apunta a un código de desarrollo se sigue
pidiendo.

**Cubre:** ORD-133.

**Solo servidor:** ORD-133.

### E16 — La corrección de un valor avisado se comunica _(P1, 07-10-2026)_

D-115 (B) y D-116 a, b, d, e, f (§16).

**Prueba independiente:** avisar al paciente de una glucosa de 25 y
corregirla a 95: la determinación sale en «Correcciones de valores avisados»
con el 25, el 95 y a quién se avisó, y sale de la cola al registrar el aviso
de la corrección. Corregirla a 22: vuelve a la cola de críticos esperando
desde la corrección. Un autoaviso del médico deja el destino en «al
paciente», y el aviso de la enfermera al médico no lo cierra.

**Cubre:** ORD-143 a ORD-149. **Solo servidor:** ORD-145, ORD-147.

### E17 — Los informes se leen sin falsas alarmas y la corrección llega a quien debe _(P1, 07-10-2026)_

D-154.1, D-154.3 y D-156.1 a D-156.5 (§17).

**Prueba independiente:** completar un parcial sin cambiar nada: el anterior
se rotula «Versión parcial del …, completada el …» y sus valores no se tachan.
Transcribir un segundo informe con uno vigente: la tarjeta enseña los dos,
cada uno con «Editar». Avisar al paciente de una glucosa de 25 y corregirla a
95: la cola de correcciones dice que toca al paciente, cuánto espera y si
venció con el plazo de críticos de la sede; un aviso al médico de guardia no
la cierra y uno al paciente sí.

**Cubre:** ORD-151 a ORD-157. **Solo interfaz:** ORD-151. ORD-152 lo comprueba también la API desde ORD-170 (D-168 §1).
**Solo servidor:** ORD-155, ORD-156, ORD-157.

### E18 — La orden guarda el sexo del día en que se emitió _(P1, 07-10-2026)_

D-163.1, resuelta por el autor (§18).

**Prueba independiente:** emitir una orden de una paciente registrada como
mujer, corregir después el sexo de la ficha a hombre: la cabecera de la orden
en pantalla y la del PDF que se vuelve a generar siguen diciendo «Mujer»; una
hemoglobina transcrita a esa orden se clasifica con el rango del hombre, el de
la ficha (D-171.1).
**Cubre:** ORD-158, ORD-159, **ORD-161** —en la atención de una ficha
unificada, el sexo de la vigente (D-171.3)—. **Solo servidor:** ORD-158 —la
copia la escribe la base— y ORD-161. ORD-160 se retiró (D-171.1).

### E19 — Un examen, una prestación _(P1, 07-10-2026)_

D-179.1, aceptada por el autor (§19). El examen se escribe una vez, en
Exámenes, con su cobro; su prestación nace detrás y aparece ya hecha en
Prestaciones y precios.

**Prueba independiente:** dar de alta «Perfil renal» con categoría
Laboratorio, IVA 0 % y 12,00 en la lista particular: Prestaciones y precios lo
lista con ese código, ese nombre y ese precio sin haberlo escrito allí;
corregir su nombre desde el examen lo corrige en la prestación; y contra
PostgreSQL, que la base no admite un examen sin prestación ni dos exámenes
sobre la misma.
**Cubre:** ORD-162, ORD-163. **Solo servidor:** ORD-163.

### E20 — El crítico que llega solo _(P1, 08-10-2026)_

D-187 §3 a, aceptada por el autor: el valor crítico es lo primero que se avisa
en vivo. Con el canal de AU-054, la cola de críticos y su cuenta en el menú se
actualizan sin recargar, y sale un aviso en pantalla; el sondeo de cada minuto
queda de respaldo, sólo si el canal se cae.

**Prueba independiente:** con la cola de críticos abierta como médico, otra
sesión registra un potasio crítico en la misma sede: sin tocar nada, sale el
aviso «Hay un valor crítico nuevo», la fila aparece en la cola y el menú
cuenta uno más; y no se pide la cola otra vez cada minuto mientras el canal
está vivo.
**Cubre:** ORD-164 a ORD-166. **Solo servidor:** ORD-164.
**Solo interfaz:** ORD-165, ORD-166. Son el canal único del navegador, el toast,
la cuenta del menú y cuándo se relee la cola; lo que publica el servidor es
ORD-164, y el canal y sus latidos son AU-054 a AU-058 en `auth`.

### E21 — El aviso de un crítico, a quien le toca _(P1, 10-10-2026)_

D-205 §2, resuelta por el autor: el aviso emergente salta sólo a quien le toca
avisar —el destino que ya calcula la cola (ORD-065, ORD-068)—, y dice de qué
paciente es a quien tiene permiso de verlo. Lo decide el servidor; la
pantalla no lo deduce.

**Prueba independiente:** con una glucosa crítica de una orden del médico A en
horario, la sesión de A recibe el aviso «Valor crítico de <paciente>» con la
determinación y el botón lleva a esa orden; la de enfermería, con la misma
cola abierta, ve la fila y no recibe aviso. Vencido el plazo con guardia
atendida, el aviso salta a quien tiene el rol de guardia en esa sede, y deja
de tocar a A; sin guardia que lo atienda, salta a todos.
**Cubre:** ORD-167, ORD-168. **Solo servidor:** ORD-167. **Solo interfaz:** ORD-168.

### E22 — Lo que el autor decidió sobre informes, correcciones avisadas y críticos _(P1, 11-10-2026)_

D-168 §1 a §5, D-171 §3, D-207 §2 y D-208 §4, decididas por el autor el
10-10-2026 en D-223 (§22).

**Prueba independiente:** con un informe vigente, transcribir por la API otro
con la misma glucosa responde `RESULT_ALREADY_REPORTED`, y la base lo rechaza
también sin pasar por el servicio. Una glucosa de 25 avisada a la paciente y a
la guardia, corregida a 95: avisar sólo a la hija no la cierra, la cola
propone a la guardia que recibió el 25 y, vencida, dice que se localice a la
paciente por la guardia. «Carmen Salazar Pilco» es autoaviso de la cuenta
«Carmen Salazar». Con el read-back apagado en la sede, el aviso se guarda sin
él; encendido, se rechaza sin él, también en la base. Una sede con guardia
nominal manda el aviso vencido a esa persona.
**Cubre:** ORD-170 a ORD-180. **Solo servidor:** ORD-171, ORD-173, ORD-174,
ORD-176. **Solo interfaz:** ORD-180.
**Confirmar con clínico:** ORD-176 (D-171 §3) y ORD-177 a ORD-179 (D-207 §2).

### E23 — Las colas se enteran solas _(P1, 18-10-2026)_

D-187 extendido a las tres colas que aún iban por sondeo de un minuto: lo que
se pide, se transcribe, se empareja o se corrige aparece en la cola sin
recargar, por los avisos que esas escrituras ya publican (`encounter`,
EN-285; `critical-results`, ORD-164). Sin aviso nuevo.
**Prueba independiente:** con «Órdenes y resultados» abierta, transcribir el
informe de una orden pendiente desde otra sesión: la orden sale de la cola
sin recargar y sin esperar al minuto.
**Cubre:** ORD-183. **Solo interfaz:** ORD-183.

### E24 — Pedir sin recorrer el catálogo _(P1, 26-10-2026)_

Revisión del autor: «tengo que hacer demasiado scroll para ver los exámenes».
«Nueva orden de exámenes» desplegaba el catálogo entero —unos cien exámenes,
cada uno con muestra, entrega y preparación—. Se busca primero, los comunes
están a un toque, las secciones van plegadas, cada examen ocupa una línea, lo
pedido queda fijo a la vista y su preparación entera se lee junto a «Emitir».
**Prueba independiente:** abrir una orden nueva: el foco está en el buscador,
ninguna fila del catálogo se ve sin desplegar su sección, «BIOQUÍMICA · N»
dice cuántos tiene; marcar «Glucosa en ayunas» desde los comunes, ver «Lo
pedido (1)» fijo al bajar y, junto a «Emitir», su muestra y «Ayuno…» entero;
escribir «gluc» y ver sólo los que coinciden, cada uno en una línea.
**Cubre:** ORD-184, ORD-185. **Solo interfaz:** ORD-184, ORD-185.

### E25 — Una sola lista de exámenes _(P1, 26-10-2026)_

Especificación de la vista de atención (autor, 26-10-2026), §10: la misma
selección salía en las píldoras de comunes, en «Lo pedido (N)», en las casillas
del catálogo y en «Lo pedido y su preparación», y lo sugerido seguro iba en otra
caja con su propio «Aceptar los N». Ahora se busca en un desplegable con grupos,
el catálogo entero se abre aparte y lo sugerido y lo pedido viven en una tabla.
**Prueba independiente:** con una transcripción que pide creatinina, abrir
Exámenes: la tabla trae «Creatinina sérica» como «Sugerido»; aceptarla la deja
como pedida, una vez; buscar «gluc» en el desplegable, marcar «Glucosa en
ayunas» y leer su ayuno en «Preparación para la paciente»; «Emitir orden».
**Cubre:** ORD-186, ORD-187, y ORD-188: «Descartar borrador» se confirma
(D-304 §2, D-308). **Solo interfaz:** ORD-186 a ORD-188.

### E26 — La cola busca al paciente como el resto del sistema _(P1, 02-11-2026)_

El autor, 02-11-2026: en «Órdenes y resultados» solo se buscaba por la cédula
completa; en Facturación ya busca por apellido, nombres, documento o historia.
La cola usa ahora el mismo buscador de pacientes y pide sus órdenes por la
ficha elegida.
**Prueba independiente:** dos pacientes con órdenes pendientes; elegir a uno
por su apellido: la cola trae solo las suyas, con su nombre, y deja una fila en
`access_audit`; quitarlo devuelve la cola entera, sin nombre y sin bitácora.
**Cubre:** ORD-189.

### E27 — Quién transcribió cada informe _(P1, 02-11-2026)_

D-348 §2: el PDF de los resultados (documents/H15) dice quién transcribió cada
informe, y el informe no lo guardaba: sólo quedaba en la bitácora.
**Prueba independiente:** transcribir un informe y corregirlo con dos cuentas
distintas: cada informe guarda la suya; un informe de antes de la regla la
toma de su fila de la bitácora.
**Cubre:** ORD-190. **Solo servidor:** ORD-190 (la pantalla lo lee en el PDF,
DOC-124).

### E28 — Los actos de la orden, con su fila de bitácora _(P1, 24-11-2026)_

D-369 §3 (autor, 24-11-2026). Componer, reescribir, emitir, descartar y
recuperar una orden no dejaban fila en `access_audit`; abrirla tampoco.
**Prueba independiente:** con un disparador que rechaza la fila
`service_order`, componer, reescribir, emitir, descartar y recuperar no dejan
nada; sin él, cada acto deja su orden y su fila. Abrir una orden deja `READ`
también con la bitácora caída.
**Cubre:** ORD-191. **Solo servidor:** ORD-191 (una garantía de la
transacción: se demuestra con un disparador que rechaza la fila).

### E29 — Sólo emite órdenes quien tiene el registro ACESS vigente _(P1, 05-12-2026)_

REQ-041, ST-002, D-437 §1 (autor, 05-12-2026). Plan: `planes/fix-orden-acess.md`.

**Por qué es P1:** la orden lleva el nombre del profesional y el laboratorio
la atiende; un registro vencido no debe seguir generando documentos.
**Prueba independiente:** borrar la caducidad del registro de `medico@` y
emitir un borrador de orden: se rechaza con un mensaje que dice qué falta y qué
hacer, y no toma número; con la caducidad vigente se emite.
**Cubre:** ORD-192. **Solo servidor:** ORD-192. La pantalla muestra el rechazo
como cualquier otro, sin lógica propia.

### E30 — Sólo corrige órdenes quien tiene el registro ACESS vigente _(P1, 05-12-2026)_

D-440 (autor, 05-12-2026). Plan: `planes/fix-corregir-orden-acess.md`.

**Por qué es P1:** corregir con el registro vencido anula los exámenes
pendientes del laboratorio y abre un borrador que nadie puede emitir.
**Prueba independiente:** con el registro de `medico@` vencido, «Corregir» una
orden emitida se rechaza con el mismo mensaje que la emisión, y sus exámenes
siguen pendientes; con el registro vigente se corrige. Anular un examen suelto
sigue funcionando con el registro vencido.
**Cubre:** ORD-193. **Solo servidor:** ORD-193. La pantalla muestra el rechazo
como cualquier otro, sin lógica propia.

### E31 — La cédula ecuatoriana completa elige sola su ficha en la cola _(P1, 06-12-2026)_

D-346 (autor, 06-12-2026), que devuelve a la pantalla la garantía de D-066.
Plan: `planes/fix-cedula-elige-ficha.md`.

**Por qué es P1:** con el buscador de ORD-189, una cédula ecuatoriana y una
colombiana con el mismo número salían las dos, y quien transcribe el informe
en papel podía elegir a la otra persona y transcribir en su orden un resultado
que después no se puede anular.
**Prueba independiente:** una ficha con cédula `ECU` y otra con cédula `COL`
del mismo número; teclear el número entero en la cola ofrece una sola opción y
trae sólo las órdenes de la ecuatoriana; un número válido que sólo lleva una
ficha `COL` da `RESULT_CHART_UNMATCHED`; por apellido el buscador lista como
antes.
Y D-113 e (autor, 02-10-2026: «en la siguiente entrega que toque la cola»):
la cédula deja la URL y va en el cuerpo de una consulta (ORD-195).
**Cubre:** ORD-194, ORD-195. **Solo interfaz:** ORD-194. **Solo servidor:**
ORD-195. El servidor resuelve la cédula por ORD-081 y deja su fila de
bitácora por ORD-026.

### Fuera de las ocho

**Transcripción masiva y gráficas de evolución.** Se transcribe **solo lo que se
vaya a graficar, alertar o usar en una regla clínica** (D-A-012). Un valor que no
alimenta ninguna de las tres es trabajo sin retorno, y el índice
`observation_result (analyte_concept_id, observed_at DESC)` ya está puesto para
cuando la gráfica exista.

---

## Criterios de éxito

- **SC-029** — Ninguna orden emitida se queda sin aparecer en la cola de
  pendientes, sea cual sea el canal por el que vuelva el resultado. Se verifica
  contando, sobre un mes de datos, órdenes con `pending_items > 0` contra líneas
  con `completed_at IS NULL`: las dos cuentas coinciden siempre.
- **SC-030** — Ningún valor con rango crítico definido llega a un informe sin
  bandera calculada. Se verifica con una consulta que busca
  `abnormal_flag IS NULL` en resultados numéricos cuyo analito tiene un rango
  aplicable: el resultado esperado es cero filas, siempre.
- **SC-031** — Ningún valor de un informe cambia sin dejar el anterior legible.
  Se verifica con una auditoría periódica sobre `observation_result`: ninguna
  fila cambia de valor después de su `observed_at`.
- **SC-032** — Ninguna ficha de paciente nace de un resultado. Se verifica
  contando pacientes creados por rutas de este módulo: **cero**, y es cero
  porque no existe la ruta.

---

## Supuestos

1. **El resultado llega como PDF y lo teclea una persona** (D-A-012). Ningún
   laboratorio ecuatoriano publica API; el catálogo público de un laboratorio
   local grande trae código propio, muestra, método, unidad y tiempo de entrega,
   y ningún código estándar.
2. **La clínica no ejecuta los exámenes.** `exam_definition.performed_externally`
   es `true` por defecto, y ése es el caso realista de una clínica ambulatoria.
3. **El acuerdo con el laboratorio exige la `Cedula` en el informe.** Sin ella el
   informe va a la cola manual; con ella se concilia en un paso.
4. **La atención existe antes que la orden.** `service_order.encounter_id` es
   `NOT NULL`: no hay orden sin acto clínico que la justifique.
5. **El catálogo de analitos y exámenes ya está sembrado.** Tres exámenes
   completos, 18 analitos y 21 rangos, incluidos rangos por sexo (`HB`, `HCT`) y
   un rango crítico (`GLU`).

---

## 1. La orden: emitir, congelar y anular (REQ-001, ORD-001 a ORD-012)

- **ORD-001** — CUANDO un profesional emite una orden desde una atención, el
  sistema DEBERÁ registrarla con la atención, la sede de esa atención, el
  profesional que la ordena, la categoría —`LABORATORY`, `IMAGING` o
  `PROCEDURE`—, la prioridad y el instante de la petición.

  La sede **no se envía**: se toma de la atención. Una orden emitida en una sede
  y guardada en otra rompe el alcance por sede de todo lo que cuelgue de ella.

- **ORD-002** — Cada examen pedido DEBERÁ ser **una línea** de la orden, y la
  línea DEBERÁ congelar el código y el nombre del ordenable
  (`service_order_item.test_code`, `test_display`).

  Congelados por lo mismo que el diagnóstico congela el CIE-10: dentro de quince
  años el catálogo puede haberse migrado, podado o recargado, y la orden tiene
  que seguir diciendo qué se pidió. Es también la línea que la factura cobra
  —una, no veinte—, y **este módulo no escribe ningún importe**: el cargo es
  `charge_item`, de `billing`.

- **ORD-003** — SI el ordenable no existe o tiene `active = false`, ENTONCES el
  sistema DEBERÁ rechazar la orden entera con `EXAM_NOT_ORDERABLE`.

  La orden **entera**, y no la línea: un pedido de cinco exámenes del que se
  guardan cuatro es un pedido en el que nadie se fija en cuál falta.

- **ORD-004** — La línea DEBERÁ referirse además a un concepto del catálogo
  `TARIFF` vigente en la fecha clínica de la atención, y SI no lo es ENTONCES el
  sistema DEBERÁ rechazarla con `CATALOG_CONCEPT_NOT_FOUND` o
  `CATALOG_CONCEPT_NOT_IN_FORCE`.

  > **Construido** (`exam_definition_tariff_code`), con un **código** y no con
  > `concept_id`: el tarifario se versiona —cada publicación crea filas nuevas y
  > retira las anteriores—, así que un `concept_id` en el examen quedaría
  > apuntando a una versión retirada en la siguiente publicación.
  > `exam_definition.tariff_code` es estable, y la prestación **vigente en la
  > fecha clínica de la atención** se resuelve al emitir, dentro de la
  > transacción. El cliente envía sólo el examen: `conceptId` salió del contrato
  > y la línea ya no puede emparejarse mal. Un examen sin `tariff_code`, o con un
  > código que no está en el TARIFARIO, se rechaza con
  > `CATALOG_CONCEPT_NOT_FOUND`.
  >
  > **Enmendado el 07-10-2026 (D-179.1, ORD-163).** El código se lee de la
  > **prestación** del examen (`billable_service.tariff_code`), que es el único
  > sitio donde se escribe; `exam_definition.tariff_code` se retiró.

  La vigencia se resuelve **en `America/Guayaquil`**, como
  `trg_diagnosis_concept_in_force`: un `::date` sobre un `timestamptz` a las
  21:00 cae al día siguiente, y el último día de vigencia de un código dejaría de
  poder usarse cinco horas antes de tiempo.
  > **Enmendado el 11-10-2026 (D-218 §1, BI-285).** El código MSP **ya no es requisito** para pedir: la línea congela el código del **servicio** (`test_code = service.code`) y, sólo si el servicio tiene código MSP vigente en el TARIFF en la fecha clínica, su concepto (`service_order_item.concept_id`, ahora opcional). Ni `CATALOG_CONCEPT_NOT_FOUND` ni `CATALOG_CONCEPT_NOT_IN_FORCE` rechazan ya una línea.

- **ORD-005** — SI la atención ya no admite contenido clínico nuevo, ENTONCES el
  sistema DEBERÁ rechazar la orden con `ORDER_ENCOUNTER_NOT_OPEN`.

  > **Y la atención se bloquea antes de escribir** (`SELECT … FOR UPDATE` sobre
  > su fila, dentro de la transacción). Agenda bloquea la misma fila al marcar
  > «se fue sin ser atendido» o al anular la atención; sin el bloqueo, lo que
  > se escribe en el mismo instante quedaba vivo en una atención anulada.
  > Hallado en la revisión clínica de `fix/agenda-estados-y-sobrecupo`; lo
  > prueba una carrera contra la base.

  Los estados que la admiten son `OPEN`, `ON_HOLD` y `DISCHARGED`; los tres
  terminales —`COMPLETED`, `DISCONTINUED`, `ENTERED_IN_ERROR`— no. La regla se
  declara aquí y no se importa de `encounter`: **ningún módulo importa de otro**.

- **ORD-006** — Toda orden DEBERÁ llevar un **número propio, único, consecutivo e
  inmutable**, distinto de su identificador técnico, y ese número DEBERÁ
  imprimirse en la petición que se entrega al paciente.

  > **Construido** (`20261001070100_document_counter_and_order_number`).
  > `service_order.number` lo asigna el disparador
  > `service_order_number_assigned` desde `document_counter`, **por sede**
  > (D-074), dentro de la transacción que emite —**al emitir**, no al guardar
  > el borrador (ORD-098)—: una emisión revertida devuelve
  > su número y la serie no tiene huecos, que es lo que una `SEQUENCE` como
  > `patient_mrn_seq` no garantiza. `service_order_site_number_unique` y
  > `service_order_number_immutable` lo dicen una segunda vez. El disparador
  > **pisa** el valor que traiga la fila: nadie elige el número. El A.M.
  > 00002393 **art. 43** exige que las órdenes estén *«codificadas de manera
  > consecutiva»*, y el número es lo que se dicta por teléfono cuando el
  > informe vuelve en papel.

- **ORD-007** — CUANDO se anula una línea pedida por error, el sistema DEBERÁ
  dejarla en `CANCELLED` con su `completed_at` y **quién la anuló**
  (`cancelled_by_id`, la cuenta de la sesión), DEBERÁ dejar fila `UPDATE` en
  `access_audit` (`service_order_item`), y la línea DEBERÁ desaparecer de la
  cola de pendientes **sin desaparecer de la orden**.

  Con `completed_at` puesto sale del índice parcial `service_order_item_pending`
  y `trg_service_order_item_pending` baja `pending_items`. Borrar la fila sería
  perder que alguien pidió algo y se arrepintió, que es justo lo que hay que
  poder auditar.

  > **Quién anuló (revisión de `fix/menos-preguntas-receta-ordenes`):**
  > `20261005060600_service_order_item_cancelled_by` añade `cancelled_by_id`
  > (FK a `app_user`, `RESTRICT`). `service_order_item_cancel_states_who`
  > exige quién en toda línea que pase a `CANCELLED` desde esa migración;
  > `service_order_item_cancelled_by_only_when_cancelled`, que ningún otro
  > estado lo lleve; y `service_order_item_guard_frozen`, que una línea nazca
  > sin él, que se escriba sólo junto al estado en una orden emitida y que no
  > se reescriba.
  >
  > **`service_order_item_cancel_states_who` es `NOT VALID` y no se validará
  > nunca.** Las líneas anuladas antes no tienen quién y no se inventa nadie:
  > `VALIDATE CONSTRAINT` fallaría mientras exista una sola, y siempre
  > existirán. PostgreSQL la comprueba en toda fila que se escriba desde
  > entonces, y una línea anulada es terminal (ORD-008), así que no estorba a
  > nada que se pueda hacer con las antiguas.
  >
  > **Falta esquema.** No hay columna de motivo de anulación en
  > `service_order_item`. Una anulación sin motivo es la que nadie puede explicar
  > seis meses después; el resto del sistema ya exige motivo para anular una cita
  > (`CANCELLATION_REASON_REQUIRED`) y para enmendar una nota.

- **ORD-008** — SI la línea ya está `COMPLETED` o `CANCELLED`, ENTONCES el
  sistema DEBERÁ rechazar la anulación con `ORDER_ITEM_NOT_PENDING`.

- **ORD-009** — La orden DEBERÁ ser legible por su identificador y por la
  atención de la que nació, y SI no existe o es de una sede fuera del alcance de
  quien pregunta ENTONCES el sistema DEBERÁ responder `ORDER_NOT_FOUND`.

  **Un solo código para las dos**, como `ENCOUNTER_NOT_FOUND` y
  `AGENDA_ENTRY_NOT_FOUND`: distinguirlas confirmaría órdenes de sedes ajenas a
  quien prueba identificadores de uno en uno.

- **ORD-010** — El sistema DEBERÁ publicar el catálogo de ordenables activos con
  su sección del formulario 010A, su tipo de muestra, la preparación del paciente
  y su tiempo de entrega.
  > **Enmendado el 11-10-2026 (BI-284).** Los ordenables son los servicios activos con extensión de orden; su identificador es el del servicio.

- **ORD-011** — El catálogo DEBERÁ publicar, por cada ordenable, **los analitos
  que produce en su orden de impresión**, con su unidad, su tipo de valor y —para
  los codificados— la lista de valores admitidos.

  El orden se guarda (`exam_definition_analyte.position`) y no se deriva del
  nombre: un informe de laboratorio leído en orden alfabético es un informe que
  nadie puede recorrer.

- **ORD-012** — Los analitos marcados `is_reflex` DEBERÁN publicarse como tales.

  Un analito reflejo solo se produce cuando otro vuelve positivo, así que **su
  ausencia no es un informe incompleto** (ORD-039).

---

## 2. La cola de órdenes sin resultado (ORD-020 a ORD-025)

- **ORD-020** — El sistema DEBERÁ publicar, para las sedes del alcance de quien
  pregunta, las órdenes con al menos una línea sin resultado, **de la más antigua
  a la más reciente**.

  Se apoya en `pending_items > 0`, que mantiene
  `trg_service_order_item_pending`, y en el índice parcial
  `service_order_pending_by_site`: las filas **salen** del índice al completarse,
  así que la cola se mantiene pequeña y en memoria por construcción.

- **ORD-021** — Cada entrada de la cola DEBERÁ decir cuántos días lleva
  esperando, contados como diferencia de **fechas clínicas en
  `America/Guayaquil`** y nunca en el huso de la sesión.

  Una orden emitida a las 20:00 de un martes y consultada el miércoles a las
  09:00 lleva **un** día, no cero ni dos, y esa cuenta no puede depender de dónde
  esté el servidor.

- **ORD-022** — DONDE el ordenable declara `turnaround_hours`, la entrada DEBERÁ
  decir si la línea está **vencida**, y SI no lo declara ENTONCES la entrada
  DEBERÁ decir que no hay plazo comprometido, y **no** DEBERÁ inventar uno.

  Un plazo por defecto convierte «no sabemos cuánto tarda» en «lleva retraso» o
  en «va bien», y las dos mentiras son peores que la ausencia.

- **ORD-023** — La cola DEBERÁ contener **todas** las órdenes pendientes,
  independientemente de por qué canal vuelva el resultado.

  Es la advertencia del despliegue convertida en requisito. Este módulo no tiene
  un modo integrado y otro manual: tiene una cola, alimentada por la orden.

- **ORD-024** — La cola NO DEBERÁ llevar diagnóstico, motivo de consulta ni
  ningún dato clínico del paciente más allá del nombre del examen pedido.

  La lista la abre todo el que tenga `record:read` sobre la sede, y no deja fila
  de bitácora por entrada (ORD-092). Lo que viaja tiene que ser lo mínimo para
  trabajarla: qué se pidió, para quién, cuándo y cuánto lleva.

- **ORD-025** — La cola DEBERÁ poder filtrarse por sede, por categoría y por
  ordenable, para que sea trabajable por quien la trabaja.

- **ORD-026** — CUANDO la cola se consulta por la `Cedula` del informe
  (ORD-081), cada entrada DEBERÁ llevar el nombre del paciente de la orden, y SI
  se consulta sin cédula ENTONCES NO DEBERÁ llevarlo; y cada búsqueda por
  cédula DEBERÁ dejar una fila en `access_audit` sobre esa ficha.

  Es la opción C de **D-068**. El laboratorio rotula el informe de un recién
  nacido sin cédula propia como «RN de …» con la cédula de la madre: el camino
  en papel abre la ficha de la madre, y si ella tiene pendiente el mismo examen
  —un hemograma en el puerperio— el resultado del bebé se transcribe en la orden
  de la madre. Con el nombre en la fila, quien tiene el papel en la mano ve a
  quién corresponde cada orden. Relaja ORD-024 **solo en ese caso**: quien
  busca ya tiene el documento de la persona, así que el nombre no le revela
  nada nuevo. El aviso por vínculo madre-hijo (D-068 B) espera a que el vínculo
  exista en el modelo. Y como enseña nombre y lo pendiente de una persona, es
  un acceso a datos de salud identificados (LOPDP): deja rastro por búsqueda,
  no por refresco de la cola sin filtro, que ORD-092 deja fuera. El nombre es
  el completo, con los dos apellidos: es lo que distingue a dos homónimos.

- **ORD-189** — CUANDO la cola se consulta por una ficha elegida en el buscador
  de pacientes (`patientId`), el sistema DEBERÁ devolver las órdenes pendientes
  de esa ficha **y de las que absorbió una fusión**, dentro de las sedes de
  quien consulta, con el nombre del paciente en cada entrada y **una** fila en
  `access_audit` sobre esa ficha por búsqueda, como en ORD-026; SI la ficha
  elegida fue absorbida por una fusión ENTONCES DEBERÁ resolverse a la
  superviviente, y SI no existe ENTONCES DEBERÁ responder
  `ORDER_PATIENT_NOT_FOUND`, sin crear ninguna (ORD-080).

  Es el mismo buscador de Agenda, Atención y Facturación (PA-016, PA-018,
  PA-073): apellido, nombres, documento o número de historia. Elegir a la
  persona es lo mismo que teclear su cédula —quien busca ya la tiene
  identificada—, así que el nombre no le revela nada nuevo y la búsqueda es un
  acceso a datos de salud identificados, con su rastro. Cédula y `patientId`
  no se combinan: son dos formas de nombrar a la misma ficha.

  La cola se lee desde la ficha elegida con el alcance de la PERSONA
  (`chartScopeOfSurvivor`) en una sola consulta: una fusión que cayera entre
  resolver la superviviente y listar no esconde sus órdenes. Pendientes del
  autor: si la cédula completa debe elegir sola la ficha ecuatoriana (D-346) y
  si el nombre vale también al elegir por nombre (D-347).

---

## 3. El resultado estructurado y su bandera (ORD-030 a ORD-042)

- **ORD-030** — CUANDO se registra un informe contra una orden, el sistema DEBERÁ
  crearlo con su estado —`PARTIAL` mientras falten determinaciones, `FINAL`
  cuando estén todas—, quién lo emitió y **cuándo lo emitió el laboratorio**, que
  DEBERÁ declararse siempre; SI falta ENTONCES DEBERÁ rechazarlo como petición
  mal formada, y SI es futura, con `REPORT_ISSUED_IN_FUTURE`. NO DEBERÁ
  rechazarse por ser anterior a la orden: la orden también se registra a
  veces después del hecho, y su hora no acota la del laboratorio.

  La fecha de emisión no es la de transcripción: el papel de anoche se teclea
  esta mañana, y de la emisión corre el plazo de un crítico (ORD-065, D-113 a)
  y a ella se acota la hora de su aviso (ORD-062). Por eso no tiene valor por
  defecto en ningún lado: un «ahora» que nadie toca es la transcripción otra vez.

- **ORD-031** — Cada valor DEBERÁ registrarse contra un `analyte_definition`, y
  el sistema DEBERÁ congelar el nombre del analito en la fila
  (`observation_result.analyte_display`).

  Es la columna `DETERMINACIÓN` del 010B, y se congela por lo mismo que el
  código del examen: el informe tiene que seguir diciendo qué se midió.

  > **Falta esquema, y es el hueco que más duele después del número de orden.**
  > `observation_result` **no tiene `analyte_definition_id`**. Su único puntero
  > es `analyte_concept_id`, que apunta a `catalog_concept` —y no existe ningún
  > sistema de catálogo de analitos—, así que la fila guardada **no referencia
  > la definición resultable**: el único enlace de vuelta es el texto
  > `analyte_display`. Es exactamente la fragilidad que la separación en dos
  > catálogos existe para quitar, y es lo que hoy obliga a decidir la
  > completitud de una línea (ORD-039) comparando nombres. Con la columna, la
  > gráfica de evolución y la regla clínica se apoyan en una clave; sin ella,
  > en una cadena.

- **ORD-032** — SI el valor enviado no corresponde al `value_type` del analito,
  ENTONCES el sistema DEBERÁ rechazarlo con `RESULT_VALUE_TYPE_MISMATCH`.

  `NUMERIC` va a `value_numeric`, `CODED` y `ORDINAL` a `value_code`, `TEXT` a
  `value_text`. La base ya obliga a que **exactamente una** columna esté poblada
  (`observation_result_one_value`); lo que este requisito añade es que la que se
  puebla sea **la que el analito declara**, que la base no puede saber.

- **ORD-033** — SI el analito es codificado y declara `allowed_values`, ENTONCES
  el sistema DEBERÁ rechazar cualquier valor fuera de esa lista con
  `RESULT_VALUE_NOT_ALLOWED`.

  «Nitritos: positivo» admite `Negativo` y `Positivo`. Sin la lista, cada
  transcriptor escribe `POS`, `+`, `Positivo` y `positivo`, y la regla clínica
  que los compare no encuentra ninguno.

- **ORD-034** — Para un analito numérico, el sistema DEBERÁ congelar en la fila
  la **unidad declarada por el analito**, y NO DEBERÁ aceptarla de quien
  transcribe.

  Es la columna `UNIDAD DE MEDIDA` del 010B, y la garantiza además
  `observation_result_unit_required`. Aceptarla del transcriptor es cómo la misma
  hemoglobina acaba en `g/dL` y en `g/L` en dos filas consecutivas.

- **ORD-035** — El sistema DEBERÁ **calcular** la bandera de anormalidad a partir
  de los rangos del analito, y NO DEBERÁ aceptarla de quien transcribe; SI se
  envía, ENTONCES DEBERÁ rechazarse con `RESULT_FLAG_IS_DERIVED`.

  **No se depende de que la bandera venga en el informe**: muchos laboratorios
  envían solo «alto/bajo», y otros nada. Los umbrales propios son la red de
  seguridad del art. 39. Y se **rechaza** en vez de ignorarse, por lo mismo que
  `BMI_IS_DERIVED`: descartarla en silencio dejaría a quien la tecleó creyendo
  que su marca es la que está en el expediente.

- **ORD-036** — El rango aplicable DEBERÁ resolverse por **sexo y edad en días**
  del paciente de la atención, prefiriendo el rango más específico, y el rango
  **`CRITICAL` DEBERÁ evaluarse antes que el `REFERENCE`**.

  La edad en **días** y no en años porque los rangos que más difieren son los de
  un neonato. Y el crítico primero porque no es un rango de referencia más
  estrecho: es la banda que tiene que llegar hoy a una persona, y un valor que es
  a la vez alto y crítico es **crítico**.

  **El crítico se resuelve lado a lado (D-123.2, resuelta por el autor: B).**
  El límite crítico bajo es el del crítico aplicable **más específico que tenga
  límite bajo**, y el alto, el del más específico que tenga límite alto: un
  crítico «varón» escrito sólo con el alto toma el bajo del crítico general. El
  rango de **referencia** se sigue aplicando entero. Así, SI un crítico menos
  específico que alcanza al paciente tiene un lado, ENTONCES el paciente
  DEBERÁ tener alerta de ese lado: ningún crítico más específico la apaga.

  El sexo es el **actual de la ficha**, no el que la orden congeló para su
  cabecera (ORD-158): D-171.1, resuelta por el autor el 07-10-2026.
  > **Enmendado por ORD-176 (D-171 §3, 11-10-2026):** en la atención de una ficha unificada, el sexo de la vigente.

- **ORD-037** — El sistema DEBERÁ congelar en la fila el rango aplicado
  (`reference_low`, `reference_high`, `reference_text`).

  Es la columna `VALOR DE REFERENCIA` del 010B, y congelarla es lo que hace que
  un informe de hace tres años se lea con los rangos de hace tres años. Los
  límites **críticos** aplicados se congelan aparte (ORD-122).

- **ORD-038** — SI ningún rango es aplicable al paciente, ENTONCES la bandera
  DEBERÁ quedar **vacía**, y el sistema NO DEBERÁ marcarla como `NORMAL`.

  «No había con qué compararlo» y «está dentro de lo normal» son dos cosas
  distintas, y confundirlas es exactamente cómo un resultado anormal deja de
  avisarse.

  > **Falta esquema.** El enum `abnormal_flag` tiene `NORMAL`, `LOW`, `HIGH` y
  > el par crítico, y **no tiene un `ABNORMAL` a secas**. Un resultado
  > cualitativo —«Nitritos: Positivo» contra un esperado «Negativo»— es anormal
  > y no es ni alto ni bajo, así que hoy **se queda sin bandera**: inventar
  > `HIGH` pondría una tira reactiva de orina en la misma lista que un potasio
  > de 7,2. El valor esperado sí se congela (ORD-037), de modo que el informe
  > impreso permite la comparación; lo que falta es el valor del enum que
  > permitiría hacerla a una CONSULTA.

- **ORD-039** — CUANDO todas las determinaciones **no reflejas** que el ordenable
  declara tienen valor, el sistema DEBERÁ marcar la línea `COMPLETED` con su
  `completed_at`, y la línea DEBERÁ salir de la cola de pendientes.

  Los analitos reflejos se esperan ausentes por definición, así que contarlos
  dejaría toda biometría con diferencial reflejo eternamente pendiente.

- **ORD-040** — SI un valor no corresponde a ninguna línea pedida de la orden,
  ENTONCES el sistema DEBERÁ guardarlo con `order_item_id` nulo y DEBERÁ hacerlo
  aparecer en la cola de **resultados sin orden**.

  Ni se descarta ni se empareja solo. Un valor que llega de más suele ser un
  panel que el laboratorio amplió, y a veces es el informe de otro paciente. La
  cola enseña sólo los de informes **vigentes**: el valor de un informe que el
  laboratorio corrigió ya no es de nadie que emparejar.

- **ORD-041** — Los resultados sin orden NO DEBERÁN emparejarse automáticamente,
  y su cola DEBERÁ mostrarlos hasta que una persona los resuelva.

  > **Y «hasta que una persona los resuelva» presuponía una salida que no
  > existía.** La cola se listaba y no se podía vaciar. Una cola que sólo crece
  > deja de mirarse, y una red de seguridad que nadie mira no es una red: es una
  > lista. ORD-043 es esa salida, hecha a mano por una persona —el
  > emparejamiento automático sigue prohibido, palabra por palabra—.

- **ORD-043** — CUANDO una persona empareje un resultado sin orden, el sistema
  DEBERÁ apuntarlo a una línea **de la misma orden en la que llegó el informe**,
  DEBERÁ reevaluar la completitud de esa línea con la regla de ORD-039, y SI la
  línea es de otra orden o está anulada, ENTONCES DEBERÁ rechazarlo con
  `ORDER_ITEM_NOT_MATCHABLE`. SI el resultado ya responde a una línea, ENTONCES
  DEBERÁ rechazarlo con `RESULT_ALREADY_MATCHED`; SI su informe ya fue corregido,
  con `RESULT_SUPERSEDED`; SI no existe o es de una sede fuera del alcance, con
  `RESULT_NOT_FOUND`.

  > ═════════════════════════════════════════════════════════════════════════
  > **DE LA MISMA ORDEN, Y NO HAY `CHECK` QUE LO GARANTICE**
  > ═════════════════════════════════════════════════════════════════════════
  >
  > Una observación cuyo informe es de la orden A, apuntada a una línea de la
  > orden B, haría que `pending_items` y la regla de completitud cuenten un
  > valor que esa orden nunca recibió: una línea cerrándose **con la sangre de
  > otra persona**.
  >
  > ⚠️ **Falta esquema.** No hay `CHECK` que ate `observation_result.order_item_id`
  > a la orden de su informe —es el mismo hueco que ya está anotado para
  > `diagnostic_report.supersedes_id`—, así que la negativa **dentro de la
  > transacción que escribe** es toda la garantía, y por eso se prueba contra la
  > base y no contra un doble.
  >
  > **El emparejamiento es condicional a que el resultado siga huérfano.** Dos
  > personas trabajando la misma cola es lo corriente; la que pierde recibe
  > `RESULT_ALREADY_MATCHED` en vez de volver a apuntar una fila ya resuelta.
  >
  > ⚠️ **Y sigue sin crearse ninguna ficha de paciente (ORD-080).** Un resultado
  > cuya identidad no se puede resolver va a la cola manual: crear un paciente
  > desde un resultado es la causa principal de fichas duplicadas en los
  > sistemas que lo hacen al revés.

- **ORD-044** — El sistema DEBERÁ permitir marcar como **resuelto sin
  emparejar** un resultado que no corresponde a ninguna línea de esta clínica,
  registrando **quién** lo resolvió, **cuándo** y **por qué**.

  > ⚠️ **Falta esquema, y por eso NO está construido.** El resultado que no es
  > de nadie de aquí —el informe de otro paciente, una muestra reetiquetada en
  > el laboratorio— **no se puede sacar de la cola hoy**: `observation_result`
  > no tiene ninguna columna que diga «una persona miró esto y no es de aquí»,
  > ni quién lo decidió, ni por qué. Hacen falta **`resolved_at`,
  > `resolved_by_id` y `resolution_reason`**.
  >
  > **Y no se simula con una bandera sin autor ni motivo**, que es la tentación
  > obvia: vaciaría la cola destruyendo la única constancia de que se trabajó, y
  > es exactamente el defecto que el descarte de una receta existe para evitar
  > —«un motivo obligatorio que se tira al suelo hace creer que hay registro»—.
  > Tampoco se borra la fila: aquí no se borra nada.
  >
  > Mientras tanto ese resultado **se queda en la cola**, que es el estado
  > honesto y no un botón que esconde la fila.

- **ORD-045** — El sistema DEBERÁ permitir **deshacer** un emparejamiento
  equivocado, registrando quién lo deshizo y por qué.

  > ⚠️ **Falta esquema, y por eso NO está construido.** Mismas columnas que
  > ORD-044 y el mismo argumento: deshacer es un acto que necesita autor y
  > motivo, y no hay dónde guardarlos. Hoy el segundo emparejamiento se
  > **rechaza** con `RESULT_ALREADY_MATCHED` en vez de reapuntar la fila sin
  > dejar rastro, que es la única de las dos que no miente.

- **ORD-042** — SI el analito no existe en el catálogo, ENTONCES el sistema
  DEBERÁ rechazar el informe entero con `RESULT_ANALYTE_UNKNOWN`.

  Un analito escrito a mano es un valor que ninguna gráfica encontrará y ninguna
  alerta comparará. La válvula de escape del formulario 010 es **estrecha y
  visible** a propósito: si alguien escribe siempre lo mismo en la celda vacía,
  eso es la señal de que falta una fila en el catálogo.

- **ORD-046** — Cada entrada de la cola de resultados sin orden DEBERÁ decir
  quién es su responsable y cuándo vence: el responsable DEBERÁ ser el
  profesional que emitió la orden SALVO que la sede designe un rol, y el plazo
  DEBERÁ contarse en las horas que fije la sede desde que llegó el resultado,
  24 si no fija otro. SI el plazo pasó ENTONCES la entrada DEBERÁ decir que está
  vencida.

  Es **D-050 §4**: «un resultado en esa cola es un resultado que ningún médico
  ha visto», y una cola que es de todos no es de nadie. Por defecto, el médico
  que pidió el examen con 24 h; la sede lo cambia en
  `site_parameter.unmatched_result_owner_role_id` y
  `unmatched_result_deadline_hours`. El plazo se cuenta desde
  `observation_result.observed_at`, que es cuando el informe dice haberse
  emitido.


- **ORD-190** — CUANDO se registra un informe contra una orden, también al
  corregirlo o completarlo (ORD-050, ORD-151), el sistema DEBERÁ guardar en
  él **la cuenta de la sesión que lo registró**, nunca un campo de la
  petición; y la base **NO DEBERÁ** admitir que cambie después, ni un informe
  nuevo sin ella. Los informes
  registrados antes de esta regla DEBERÁN tomarla de su fila `CREATE` de la
  bitácora (`access_audit`, `diagnostic_report`), y SI no la tienen, quedar sin
  ella.
  > **D-348 §2.** Es quién transcribió, que el PDF de los resultados imprime
  > (DOC-124); no es `performed_by_id`, que es quien lo emitió en el
  > laboratorio y la transcripción no conoce.
  >
  > **Falta esquema:** `diagnostic_report.recorded_by_id` (`User`, nulable por
  > los anteriores), con su relleno desde la bitácora en la misma migración,
  > un disparador que lo congela (`diagnostic_report_recorded_by_frozen`) y
  > otro que lo exige al insertar (`diagnostic_report_recorded_by_required`;
  > no un `CHECK`: hasta `NOT VALID` rechazaría anular un informe viejo).

- **ORD-191** — CUANDO se componga, reescriba, emita, descarte o recupere una
  orden de servicio, el sistema DEBERÁ escribir su fila de `access_audit`
  (`service_order`; `CREATE` al componer, `UPDATE` en los demás, a nombre de
  la cuenta de la sesión) en la MISMA transacción, y SI la base rechaza esa
  fila, NO DEBERÁ quedar el acto. CUANDO se abra una orden (`byId`) o las
  órdenes de una atención (`ofEncounter`), el sistema DEBERÁ escribir una
  fila `READ` por orden devuelta, en una sola inserción, y SI esa fila falla,
  la lectura DEBERÁ seguir (falla abierta, aviso en el log). La lectura con
  que un acto comprueba quién firma la orden NO DEBERÁ escribir `READ`: el
  acto ya deja la suya.
  > D-369 §3 (autor, 24-11-2026): el patrón de EN-319 para los actos que
  > EN-319 no cubría. La corrección (ORD-118) y la anulación de una línea
  > (ORD-007) ya lo seguían.

---

## 4. La corrección, que nunca sobrescribe (ORD-050 a ORD-054)

- **ORD-050** — CUANDO se corrige un informe, el sistema DEBERÁ crear un informe
  **nuevo** en estado `CORRECTED` que sustituye al anterior
  (`diagnostic_report.supersedes_id`), y NO DEBERÁ modificar ningún valor del
  informe anterior.

  Un valor que cambia en silencio es un incidente de seguridad. El médico que
  actuó sobre el valor viejo tiene que poder ver el valor viejo, y el sistema
  tiene que poder decir desde cuándo dejó de ser cierto.

- **ORD-051** — El informe sustituido DEBERÁ seguir siendo legible, y su lectura
  DEBERÁ decir **cuándo** fue corregido y **por cuál** informe.

- **ORD-052** — SI el informe ya tiene una corrección, ENTONCES el sistema DEBERÁ
  rechazar una segunda con `REPORT_ALREADY_CORRECTED`.

  Lo arbitra el `UNIQUE` sobre `supersedes_id`; el código es lo que convierte esa
  colisión en una frase. Una cadena que se bifurca no tiene «la versión vigente».

- **ORD-053** — SI el informe está `PARTIAL` o `CANCELLED`, ENTONCES el sistema
  DEBERÁ rechazar la corrección con `REPORT_NOT_CORRECTABLE`.

  Un informe parcial no se corrige: se completa. Y uno anulado no se corrige
  porque ya no afirma nada.

  > **Enmendado por ORD-119 (D-127, 04-10-2026):** el parcial se completa
  > **editándolo**, con la misma ruta de la corrección y su versión. Sólo el
  > anulado sigue rechazándose con `REPORT_NOT_CORRECTABLE`.

- **ORD-054** — La corrección DEBERÁ registrar sus valores como filas nuevas,
  y las banderas DEBERÁN recalcularse con la misma regla que en el original
  (ORD-035, ORD-036).

- **ORD-055** — SI una corrección no trae **todos** los analitos del informe que
  sustituye, ENTONCES el sistema DEBERÁ rechazarla con
  `REPORT_CORRECTION_INCOMPLETE`.

  Sustituir un informe retira todos sus valores: uno que la corrección no
  trajera desaparecería de la orden y de la cola de críticos sin que el
  laboratorio lo retractara (tercera revisión clínica). Lo que no cambia se
  vuelve a escribir igual; retirar de verdad un analito es la anulación de
  D-113 d, no una corrección (D-116 c).

---

## 5. Los valores críticos (ORD-060 a ORD-068)

- **ORD-060** — El sistema DEBERÁ publicar, para las sedes del alcance de quien
  pregunta, los resultados con bandera `CRITICAL_LOW` o `CRITICAL_HIGH` de
  informes vigentes que esperan aviso, **todos**, del que más lleva esperando al
  que menos.

  Sin corte: un valor que espera aviso fuera de la pantalla es un valor que no
  se avisa, y con los más antiguos primero el que quedaría fuera sería el de
  hoy (revisión clínica). Los anteriores al despliegue los revisa una persona
  al ponerlo en marcha (D-113 c).

- **ORD-061** — La cola de críticos NO DEBERÁ depender de ninguna bandera enviada
  por el laboratorio: se construye sobre los rangos `CRITICAL` del catálogo
  propio.

  Dos datos que lo hacen urgente de verdad: en ambulatorio la notificación tarda
  de media **~14 minutos**, **más del 5 % de las llamadas queda sin respuesta**, y
  el **65 %** de las que sí llegan cambia el tratamiento. El paciente ambulatorio
  ya se fue a casa: es el peor de los tres escenarios.

- **ORD-062** — CUANDO se registra el aviso de un valor crítico, el sistema
  DEBERÁ guardar **a quién se avisó** (tipo y nombre), **quién avisó**, **cuándo**
  y **por qué medio**, DEBERÁ exigir `result:write` y DEBERÁ dejar fila en
  `access_audit`; el valor DEBERÁ seguir en la cola de ORD-060 hasta que exista
  un aviso hecho que la cierre, y salir de ella en cuanto exista. **NO DEBERÁ
  cerrarla** el aviso «al médico que pidió el examen» que registra ese mismo
  médico: queda como constancia, y el valor sigue esperando el aviso al paciente
  o a otra persona (D-113 b). SI el resultado no lleva bandera crítica ENTONCES
  DEBERÁ rechazarse con `RESULT_NOT_CRITICAL`; SI la corrección de su informe
  se **registró** antes del instante del aviso, con `RESULT_SUPERSEDED`; SI el
  instante declarado es futuro o anterior al resultado, con
  `CRITICAL_NOTICE_TIME_INVALID`; SI el resultado no existe o es de una sede
  fuera del alcance, con `RESULT_NOT_FOUND`.

  El **A.M. 00002393 art. 39** obliga a informar *«de manera urgente al médico
  tratante y/o al usuario»*, y **el aviso telefónico es un acto clínico, no una
  gestión** (D-050 §2): sin constancia no se puede demostrar que ocurrió, que
  es justo lo que se pregunta cuando algo sale mal. La guarda
  `critical_result_notice`.

  **Quién avisó** es la cuenta de la sesión y **nunca** un campo del cuerpo: es
  la misma regla que `orderedById` en ORD-001. **Cuándo** sí lo declara quien
  registra, porque la llamada de las 03:00 se anota a las 08:00 y la constancia
  tiene que decir las 03:00; por eso se acota entre el resultado y el ahora.
  **Quién puede registrarlo** es quien tiene `result:write` (D-111 §6): la
  enfermera que llama es lo corriente. Y un valor que el laboratorio ya
  retractó no se avisa: se avisa el que lo sustituye, si es crítico. Pero la
  llamada de las 03:00 sobre el valor que entonces era el vigente sí se anota
  aunque la corrección llegara a las 07:30: el acto ocurrió, y su constancia
  es la que exige el art. 39.

  > **Enmendado el 07-10-2026:** el autoaviso es también el que nombra a
  > quien registra con cualquier tipo (ORD-147); tras él, el aviso al médico
  > que pidió no cierra la cola (ORD-146); y un resultado sin bandera crítica
  > admite aviso cuando corrige un valor avisado (ORD-144).

- **ORD-063** — La política de valores críticos —qué analitos, qué umbrales, a
  quién se avisa y qué pasa fuera de horario— DEBERÁ ser configuración de la
  clínica y no una constante del código; toda sede DEBERÁ tener un plazo de
  aviso, de 5 a 1440 minutos, y una sede nueva DEBERÁ nacer con **60**.

  Los umbrales son datos (`analyte_reference_range` con
  `range_kind = 'CRITICAL'`); el plazo y el rol de guardia, parámetros de la
  sede (`site_parameter.critical_notice_within_minutes`,
  `critical_escalation_role_id`). Los 60 minutos son **D-111 §1**: la
  notificación ambulatoria tarda de media ~14 minutos, y 60 deja margen sin
  normalizar el retraso. La sede lo cambia en Parámetros, pero **no lo quita**:
  D-111 §1 lo hizo cambiable, no eliminable, y sin plazo no se escalaría nunca
  en horario (revisión clínica).
  > **Enmendado por ORD-179 (D-207 §2, 11-10-2026):** la guardia puede ser una persona.

- **ORD-064** — La constancia del aviso, y la del intento sin respuesta, NO
  DEBERÁN poder borrarse, ni cambiar **de qué valor es, quién avisó ni cuándo
  se anotó**; y toda edición DEBERÁ conservar la versión anterior (ORD-120).

  > **Enmendado por ORD-120 (D-127, 04-10-2026).** Antes decía «NO DEBERÁN
  > poder modificarse; un registro equivocado se corrige registrando otro», y
  > la constancia equivocada se quedaba al lado de la buena. Lo que hacía de
  > prueba —que nada se pierda— lo hace ahora `record_version`: la versión
  > anterior entera, con quién la cambió y cuándo. Lo garantiza la base:
  > `critical_result_notice_keeps_its_origin` rechaza el `DELETE` y el
  > `UPDATE` que cambia el valor, el autor o el alta, y
  > `record_version_archive` el `UPDATE` sin sello nuevo (`edited_by_id`,
  > `edited_at`); `TRUNCATE` sigue cerrado
  > (`trg_critical_result_notice_no_truncate`).

- **ORD-065** — Cada entrada de la cola de críticos DEBERÁ decir cuántos
  minutos lleva esperando aviso, contados desde la emisión de la primera
  versión **crítica** de su cadena de correcciones, si está vencida, si ya se
  avisó de una versión anterior, y a quién toca avisar:
  al médico que pidió el examen —con su nombre— MIENTRAS no haya vencido ni
  haya llamadas sin respuesta a él; y CUANDO venza o ese médico no conteste,
  al rol de guardia de la sede, y SI la sede no designó ninguno ENTONCES DEBERÁ
  decirlo y NO DEBERÁ escalar a nadie por su cuenta.

  **D-111 §2**: «si el médico que pidió no responde → guardia», y sin rol de
  guardia la cola lo dice. Desde el primer informe de la cadena porque una
  corrección que sigue siendo crítica no es un valor nuevo que espere desde
  cero: es el mismo aviso pendiente (revisión clínica). Un informe en papel de
  hace tres días entra ya vencido, y es verdad.

  > **Enmendado por ORD-145 (D-116 b, 07-10-2026):** si una versión anterior
  > ya se avisó, el plazo corre desde la primera versión crítica posterior;
  > y por ORD-146 (D-116 a): tras un autoaviso, el aviso toca al paciente.
  > **Enmendado por ORD-179 (D-207 §2, 11-10-2026):** con guardia nominal, escala a esa persona.

- **ORD-066** — CUANDO se registra un aviso hecho, el sistema DEBERÁ exigir la
  confirmación de que quien lo recibió **repitió el valor** («read-back»), y SI
  no se confirma ENTONCES DEBERÁ rechazarlo con `CRITICAL_READ_BACK_REQUIRED`.

  **D-111 §4.** Es la práctica de seguridad estándar para resultados críticos
  comunicados de palabra (Joint Commission NPSG.02.03.01): el número que se
  dicta por teléfono es el que más se oye mal. La base lo garantiza también:
  `critical_result_notice_read_back` no deja guardar un aviso hecho sin ella.
  > **Enmendado por ORD-177 (D-207 §2, 11-10-2026):** sólo donde la sede lo exige; apagado de fábrica.

- **ORD-067** — CUANDO se registra un intento sin respuesta, el sistema DEBERÁ
  guardarlo con a quién se llamó, quién llamó, cuándo y por qué medio, y el
  valor DEBERÁ seguir en la cola de críticos; cada entrada de la cola DEBERÁ
  decir cuántos intentos sin respuesta lleva su cadena de correcciones. SI un
  intento declara «read-back» ENTONCES DEBERÁ rechazarse como petición mal
  formada: nadie contestó para repetir nada.

  **D-111 §5.** Más del 5 % de las llamadas queda sin respuesta, y sin registro
  no se puede demostrar que se intentó. Un intento no es un aviso: no saca el
  valor de la cola, ni lleva «read-back».

- **ORD-068** — MIENTRAS la sede está **fuera de horario**, cada entrada de la
  cola de críticos DEBERÁ indicar que el aviso toca al rol de guardia que la
  sede designe, y SI no designó ninguno, al **paciente**; y CUANDO se registra un
  aviso o un intento, el sistema DEBERÁ guardar si fue fuera de horario.

  **D-111 §3**, y el art. 39 lo permite: *«al médico tratante y/o al usuario»*.
  **Qué es «fuera de horario»**, sin dato propio en el modelo: la sede está en
  horario en un instante si alguna regla de horario activa de esa sede
  (`practitioner_schedule_rule`, vigente ese día) cubre ese día de la semana y
  esa hora en `America/Guayaquil`, y ese día no es feriado para ella. Si la
  clínica quiere un horario de sede propio, es una columna más.

---

## 6. El PDF del laboratorio (ORD-070, ORD-071)

- **ORD-070** — El sistema DEBERÁ adjuntar a la orden el informe original en PDF,
  indexado por paciente, fecha y laboratorio, **también** cuando además haya
  datos estructurados.

  > **Falta esquema.** No hay tabla de adjuntos ni almacenamiento de documentos
  > en todo el modelo. El PDF es el documento **legalmente emitido**: los datos
  > estructurados son una transcripción, y una transcripción no sustituye al
  > original firmado.

- **ORD-071** — El PDF DEBERÁ tratarse como **una vista, no como una fuente**:
  ninguna conclusión que no esté también en los datos estructurados DEBERÁ
  considerarse parte del resultado.

  IHE define formalmente el PDF como parte del flujo conforme, y considera **no
  conforme** un informe en PDF que traiga una interpretación ausente de los datos
  estructurados. Se adopta como regla propia.

---

## 7. La `Cedula` como identificador fuerte (ORD-080, ORD-081)

- **ORD-080** — El módulo NO DEBERÁ crear ninguna ficha de paciente, en ninguna
  circunstancia, y un informe cuya identidad no se pueda resolver DEBERÁ ir a la
  cola manual.

  Se cumple **por ausencia**: no existe la ruta. La creación automática de
  pacientes desde un resultado es la causa principal de fichas duplicadas en los
  sistemas que lo hacen al revés, y `patients` tiene un módulo entero
  —`patient_merge`, PA-043 a PA-060— dedicado a reparar ese daño.

- **ORD-081** — CUANDO se concilia un informe en papel por la `Cedula` que trae,
  el sistema DEBERÁ devolver las órdenes pendientes de esa ficha **y de las
  fichas que absorbió una fusión**, y SI ninguna ficha vigente lleva esa cédula
  ENTONCES DEBERÁ responder `RESULT_CHART_UNMATCHED`.

  La `Cedula` de este camino es el documento **ecuatoriano**: el sistema DEBERÁ
  buscarla como `CEDULA` emitida en `ECU`, de uso `OFFICIAL` y en una ficha no
  fusionada, que es exactamente la terna y el predicado de
  `patient_identifier_active_unique` (PA-010, PA-013, PA-014), y NO DEBERÁ
  resolver por el número suelto.

  > **Por qué no el número suelto.** El índice deja coexistir una cédula `COL`
  > y una `ECU` con el mismo número en dos fichas, y una `ECU` de uso `OLD` en
  > una ficha con la `OFFICIAL` en otra. Buscando solo el número, la base elige
  > una ficha cualquiera y la cola enseña **las órdenes de otra persona** a
  > quien tiene el informe en la mano. Con la terna y el predicado del índice,
  > la base garantiza a lo sumo una fila.
  >
  > **Lo que cuesta, y lo decide el autor (D-066):** la ficha que lleva el
  > número solo como documento extranjero no se encuentra por aquí. No hay
  > cola manual de informes en papel: quien tiene el papel busca a la persona
  > en Pacientes, y el mensaje de `RESULT_CHART_UNMATCHED` se lo dice en vez de
  > mandar a registrarla, que sería la ficha duplicada que ORD-080 prohíbe.
  >
  > **Sigue al índice, no a `valid_to`.** Nada escribe `valid_to` todavía; si
  > una cédula cerrada sigue resolviendo a su ficha se decide con PA-014 en la
  > entrega que escriba `valid_to` por primera vez.
  >
  > **Latente, con la fusión:** si la superviviente llevara el número con uso
  > `OLD` o `TEMP` y la absorbida como `OFFICIAL`, la fusión no mueve la fila
  > (su `NOT EXISTS` compara tipo, país y valor, no el uso) y esta búsqueda no
  > encontraría ninguna ficha. Hoy ninguna ruta escribe un uso distinto de
  > `OFFICIAL`; la entrega que lo haga tiene que resolverlo en la fusión.

  El alcance de ficha se resuelve con `chartScope` (PA-055, D-038): si la
  paciente tuvo dos fichas y se fusionaron, la orden que se emitió sobre la
  absorbida **sigue siendo suya** y tiene que aparecer. Leer por `patient_id`
  desnudo devuelve media historia **sin fallar**, que es la peor forma de fallar.

---

## 8. Autorización, alcance y bitácora (ORD-090 a ORD-093)

- **ORD-090** — Toda ruta DEBERÁ declarar su permiso, y el alcance por **sede**
  DEBERÁ comprobarse además del rol; una orden de una sede fuera del alcance
  DEBERÁ responder lo mismo que una que no existe (ORD-009).

- **ORD-091** — CUANDO se lee el contenido de un informe, el sistema DEBERÁ dejar
  fila en `access_audit` con quién, cuándo y sobre qué.

  Un resultado de laboratorio es lo que un empleador, una aseguradora o un
  vecino querrían leer. Se audita con tipo de recurso propio
  —`diagnostic_report`— y no como `encounter`: «quién abrió la atención» y «quién
  leyó el resultado» son dos preguntas.

- **ORD-092** — Las dos colas NO DEBERÁN dejar una fila de bitácora por entrada.

  Una lista que se refresca cada minuto en una pantalla de trabajo produciría
  miles de filas al día y convertiría la bitácora en ruido, que es como se
  pierden las filas que importan. Es la misma decisión que EN-123.

- **ORD-093** — Toda lectura por paciente DEBERÁ resolverse por el **alcance de
  ficha** y nunca por un `patient_id` desnudo.

- **ORD-094** — Transcribir y corregir un resultado DEBERÁ exigir `result:write`,
  que NO DEBERÁ ser `record:write`.

  Quien teclea un informe de laboratorio puede ser un técnico o el personal de
  admisiones, y `record:write` es lo que permite **diagnosticar** (art. 198 de la
  Ley Orgánica de Salud: «limitar sus acciones al área que el título les
  asigne»). Es el mismo argumento que produjo `nursing:write` y
  `encounter:open`.

## 9. El borrador y el tipo del examen (ORD-095 a ORD-102)

Revisión de usabilidad del autor (04-10-2026): la orden se compone en la
pestaña de la atención, como la receta, y hasta emitirla **se corrige**: hoy se
emitía al primer clic y lo pedido por error solo se podía anular línea a línea.
Y el «Tipo de orden» no filtraba nada, porque el examen no tenía tipo: se podía
marcar Imagen y pedir un hemograma.

- **ORD-095** — CUANDO un profesional guarda una orden sin emitirla, el sistema
  DEBERÁ registrarla en `DRAFT`, **sin número** y con las líneas validadas como
  al emitir (ORD-002 a ORD-005, ORD-097).

  > `service_order.status` (`service_order_status`: `DRAFT`, `ISSUED`,
  > `DISCARDED`). Las órdenes que ya existían pasan a `ISSUED`: se emitieron
  > así.

- **ORD-096** — MIENTRAS una orden esté en `DRAFT`, el sistema DEBERÁ admitir
  reescribirla entera —tipo, prioridad, indicación clínica y líneas—
  conservando su identificador; SI no está en `DRAFT`, ENTONCES DEBERÁ
  rechazarlo con `ORDER_NOT_DRAFT`, y la base DEBERÁ impedir cambiar el tipo,
  la prioridad, la indicación o las líneas de una orden que no está en
  borrador.

  Las líneas del borrador **se sustituyen**: nunca salieron de la consulta, así
  que no hay nada que auditar en quitarlas. Lo que se audita empieza al
  emitir, y desde ahí rige ORD-007 —una línea se anula, nunca se borra—.

- **ORD-097** — SI algún examen de la orden no es del tipo de la orden, ENTONCES
  el sistema DEBERÁ rechazar la orden entera con `EXAM_CATEGORY_MISMATCH`.

  > `exam_definition.category` (`service_order_category`), `LABORATORY` de
  > fábrica para lo que ya había. La coherencia con la **clase** de la
  > categoría de su prestación de cobro (`billable_service_category.kind`, de
  > `fix/caja-usabilidad`) entra con el catálogo de exámenes.

- **ORD-098** — CUANDO se emite una orden en `DRAFT`, el sistema DEBERÁ pasarla a
  `ISSUED`, asignarle **en ese momento** el número de ORD-006 y fijar
  `requested_at` en el instante de la emisión, volviendo a comprobar ORD-003 y
  ORD-005; una orden que no llega a emitirse NO DEBERÁ consumir número.

  El número se asigna al emitir para que la serie del art. 43 no tenga huecos:
  un borrador descartado que se hubiera llevado el 42 dejaría la orden 41 y la
  43 y una pregunta por la 42. Y `requested_at` es el de la emisión porque de
  él cuelgan la antigüedad de la cola (ORD-021) y la fecha del cargo en caja.

- **ORD-099** — CUANDO se descarta una orden en `DRAFT`, el sistema DEBERÁ dejarla
  en `DISCARDED` con quién y cuándo, **sin borrar ninguna fila**; SI no está en
  `DRAFT`, ENTONCES DEBERÁ rechazarlo con `ORDER_NOT_DRAFT`.

  > **D-122 (resuelta, A):** sin motivo; queda quién y cuándo. Se descarta
  > también con la atención ya cerrada —descartar no añade nada a la
  > historia—, para que un borrador olvidado no quede colgado para siempre.
  >
  > **D-123.1 (construida con la recomendación):** el borrador lo corrige,
  > emite o descarta sólo el profesional que firma la orden, como la receta
  > (PR-100), con `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER`. Y al emitir se
  > vuelve a comprobar también el tipo de cada examen (ORD-097).
  >
  > **Enmendado por D-126 (resuelta el 04-10-2026):** descartar ya no se
  > confirma; el error se arregla con «Deshacer», que devuelve el borrador
  > (ORD-116). `DISCARDED` deja de ser un estado final.

- **ORD-116** — CUANDO el profesional que firma la orden descarte un borrador,
  el sistema NO DEBERÁ pedir confirmación ni motivo; y MIENTRAS la orden esté
  en `DISCARDED`, CUANDO ese profesional la **recupere**, el sistema DEBERÁ
  devolverla a `DRAFT` **tal como estaba** —mismo identificador, mismas líneas,
  sin número— limpiando quién y cuándo se descartó. SI la orden no está en
  `DISCARDED`, ENTONCES DEBERÁ rechazarlo con `ORDER_NOT_DISCARDED`; SI quien
  la recupera no es quien la firma, ENTONCES DEBERÁ rechazarlo con
  `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER` (D-123.1); y SI la atención ya no
  admite órdenes (ORD-005), ENTONCES DEBERÁ rechazarlo con
  `ORDER_ENCOUNTER_NOT_OPEN`, sin tocarla.

  > **Garantía de la base:** `service_order_guard_status` admite
  > `DISCARDED → DRAFT` y ninguna otra vuelta atrás —lo emitido no regresa—,
  > y en esa vuelta sólo deja cambiar el estado y quién/cuándo: el tipo, la
  > prioridad, la indicación y lo demás siguen congelados
  > (`20261005060100_service_order_restore_discarded_draft`).
  > `service_order_discard_states_who_and_when` obliga a limpiar quién y
  > cuándo. Se prueba contra la base con control positivo.
  >
  > **La confirmación, en la pantalla desde ORD-188 (D-308):** el servidor
  > sigue sin pedirla; «Descartar borrador» la pide antes de llamar.
  >
  > **La atención cerrada sí lo impide** (revisión del 06-10-2026, M2; antes
  > no se miraba): anular la atención descarta sus borradores (EN-218), y
  > deshacer ese descarte devolvía un borrador a una atención que dice que no
  > debió existir. Se juzga bajo el bloqueo de la atención, como emitir.
  > Descartar sigue admitiéndose con la atención cerrada (ORD-099): no añade
  > nada.

- **ORD-100** — Una orden que no esté en `ISSUED` NO DEBERÁ aparecer en la cola de
  pendientes, ni proponer cargo en caja, ni contar como acto clínico de la
  atención, ni imprimirse ni verificarse por su código; y SI se intenta
  registrar un informe, emparejar un resultado o anular una línea de una orden
  que no está en `ISSUED`, ENTONCES el sistema DEBERÁ rechazarlo con
  `ORDER_NOT_ISSUED`.

- **ORD-101** — El catálogo de ORD-010 DEBERÁ publicar el **tipo** de cada
  ordenable.

  Es lo que deja filtrar la lista al pedir. Filtrar por la sección del 010A no
  sirve para esto: una radiografía no tiene sección del 010A.

- **ORD-102** — Una orden en `DRAFT` DEBERÁ contar como acto vivo de la atención
  (D-099 §1), como la receta en borrador: la atención no se anula con un
  borrador dentro, que se descarta antes. Las órdenes `DISCARDED` NO DEBERÁN
  contar.

## 10. El catálogo de exámenes, administrado (ORD-103 a ORD-115)

Revisión de usabilidad del autor (04-10-2026): «catálogos configurables por la
clínica». El modelo ya existía (`exam_definition`, `exam_definition_analyte`,
`analyte_definition`, `analyte_reference_range`); faltaba poder escribirlo
desde la pantalla.

- ~~ORD-103~~ — Con `catalog:manage`, el sistema DEBERÁ permitir dar de alta y
  corregir un examen —código, nombre, tipo, sección, muestra, preparación,
  tiempo de entrega, si lo hace un laboratorio externo y cuál, código del
  tarifario (que se guarda en su prestación, ORD-163)— y desactivarlo y reactivarlo; el código NO DEBERÁ cambiar una vez
  creado, y un examen NO DEBERÁ borrarse. SI el código ya lo lleva otro examen,
  ENTONCES DEBERÁ rechazarlo con `EXAM_CODE_DUPLICATE`.

  El código se congela en cada línea que lo pidió (ORD-002) y es lo que el
  informe de papel cita: cambiarlo dejaría órdenes apuntando a un código que ya
  no existe. Desactivado, deja de ofrecerse (ORD-003) y lo pedido antes se
  sigue leyendo.
  > **Sustituido el 11-10-2026 por BI-280 y BI-284 (ADR-013).** El examen se da de alta, corrige y desactiva como servicio, en «Servicios»; su código es el del servicio (BI-281).

- **ORD-104** — Con `catalog:manage`, el sistema DEBERÁ permitir dar de alta y
  corregir un analito —código, nombre, tipo de valor (`NUMERIC`, `CODED`,
  `TEXT`, `ORDINAL`), unidad, decimales, valores admitidos, LOINC opcional—; el
  código NO DEBERÁ cambiar una vez creado. SI un analito numérico no trae
  unidad, o uno codificado u ordinal no trae al menos dos valores admitidos, o
  uno numérico o de texto los trae, ENTONCES DEBERÁ rechazarlo con
  `ANALYTE_DEFINITION_INVALID` nombrando el campo; SI el código ya existe, con
  `ANALYTE_CODE_DUPLICATE`; y SI otra determinación activa ya lleva ese nombre,
  con `ANALYTE_NAME_DUPLICATE` (`analyte_definition_active_name_unique`).

  > El nombre es único porque hoy es lo que ata un resultado a su
  > determinación (ORD-031, falta la columna de identificador): dos activas
  > con el mismo nombre se confundirían al completar una línea (ORD-039) y al
  > corregir un informe (ORD-055).

- **ORD-105** — Con `catalog:manage`, el sistema DEBERÁ permitir fijar la
  **estructura de resultados** de un examen: qué analitos produce, en qué orden
  y cuáles son reflejos, sustituyéndola entera; SI nombra un analito que no
  existe, o está desactivado y no estaba ya en la estructura, ENTONCES DEBERÁ
  rechazarla con `ANALYTE_NOT_FOUND`.

  > Desactivar una determinación es dejar de ofrecerla para estructuras
  > nuevas, no dejar de recibirla: lo ya pedido la sigue esperando, y un
  > informe que la trae —o la corrección de uno que la trajo— se recibe
  > (revisión clínica: rechazarla tumbaba el informe entero por ORD-042).

  Un analito es de todos los exámenes que lo usan —la glucosa del perfil y la
  de la glucosa en ayunas son la misma determinación—, así que corregirlo
  corrige los dos, y la pantalla lo dice.
  > **Enmendado el 11-10-2026 (ADR-013).** La estructura se fija sobre el servicio (`service_exam_analyte`, `PUT /exam-catalogue/exams/:serviceId/analytes`); SI el servicio no tiene extensión de orden, ENTONCES DEBERÁ rechazarla con `EXAM_DEFINITION_NOT_FOUND`.

- **ORD-106** — Con `catalog:manage`, el sistema DEBERÁ permitir fijar los
  **rangos** de un analito —de referencia y críticos, cada uno por sexo y por
  edad en días, con límite inferior, superior o texto—, sustituyéndolos
  enteros; SI un rango tiene el inferior por encima del superior o la edad
  mínima por encima de la máxima, o es crítico o numérico sobre un analito que
  no es numérico, ENTONCES DEBERÁ rechazarlo con `REFERENCE_RANGE_INVALID`
  nombrando la fila. Un rango de una determinación numérica DEBERÁ llevar al
  menos un límite. Un crítico más específico con un solo lado se admite: el
  lado que le falta lo hereda del menos específico (ORD-036, D-123.2).

  > Hasta D-123 se rechazaba, porque el crítico más específico se aplicaba
  > entero y esos pacientes se quedaban sin alerta de ese lado.

  > Las edades se escriben «desde» (incluido) y «menos de» (excluido) y se
  > guardan en días reales (D-123.5): los tramos «0 a 1 año» y «1 a 18 años»
  > se tocan sin pisarse ni dejar hueco.

- **ORD-107** — SI dos rangos del mismo tipo y la misma especificidad (ORD-036:
  mismo sexo, ambos con o sin ventana de edad) cubren a un mismo paciente,
  ENTONCES el sistema DEBERÁ rechazarlos con `REFERENCE_RANGE_OVERLAP`.

  ORD-036 elige el rango **más específico**; entre dos igual de específicos que
  se pisan no hay respuesta, y la bandera dependería del orden de las filas.

- ~~ORD-108~~ — Con `catalog:manage`, el sistema DEBERÁ fijar la
  **prestación de cobro** de un examen al darlo de alta (ORD-162), y SI la clase de la categoría de esa
  prestación (`billable_service_category.kind`) no es el tipo del examen,
  ENTONCES DEBERÁ rechazarlo con `EXAM_SERVICE_KIND_MISMATCH`; SI la
  prestación no existe o está desactivada, con `EXAM_SERVICE_NOT_FOUND`.

  Las clases `LABORATORY`, `IMAGING` y `PROCEDURE` de caja son, a propósito,
  las de una orden (BI-186): una orden de imagen se cobra con una prestación de
  imagen. Es la otra mitad de BI-187, que impide mover a otra clase la
  prestación con que se cobra un examen; desde aquí, BI-187 compara con el tipo
  de sus exámenes y deja de admitir sólo laboratorio e imagen, para que un
  electrocardiograma se cobre como procedimiento.

  > **Enmendado el 07-10-2026 (D-179.1).** La prestación ya no se cambia
  > después del alta: el examen y su prestación son la misma cosa (ORD-163),
  > y cambiarla le cambiaría el nombre al examen. El `PATCH` dejó de aceptar
  > `billableServiceId`.
  > **Sustituido el 11-10-2026 por BI-284 (ADR-013).** No hay prestación de cobro aparte: el examen es el servicio.

- ~~ORD-109~~ — SI se cambia el tipo de un examen que tiene prestación de cobro
  a uno que no es la clase de esa prestación, ENTONCES el sistema DEBERÁ
  rechazarlo con `EXAM_SERVICE_KIND_MISMATCH`.
  > **Sustituido el 11-10-2026 (ADR-013), sin sucesor.** El tipo del servicio no cambia tras el alta (BI-278).

- ~~ORD-169~~ — (Solo interfaz, corrección del defecto de ronda 3) La corrección
  de la ficha de un examen NO DEBERÁ ofrecer cambiar su tipo ni enviar ningún
  cambio de su prestación de cobro: el tipo quedó fijado con la prestación al
  darlo de alta (ORD-163, D-179.1) y el `PATCH` ya no acepta `billableServiceId`
  (ORD-108). De modo que una corrección de la ficha NUNCA DEBERÁ disparar
  `EXAM_SERVICE_KIND_MISMATCH`.

  > El panel anterior, al cambiar el tipo, mandaba `billableServiceId: null`
  > —que `updateExamSchema` (`.strict()`) rechaza con un 400— y avisaba «Elija
  > una del tipo nuevo en Cobro», una pantalla que no existe. Cómo se presenta
  > —el tipo de sólo lectura con su porqué— lo fija ESTANDAR-UI §12.4 («no
  > mostrar lo que no se puede»); aquí sólo se fija qué viaja y qué no.
  > **Sustituido el 11-10-2026 (ADR-013), sin sucesor.** La ficha del servicio no ofrece cambiar su tipo.

- **ORD-110** — Un cambio del catálogo NO DEBERÁ alterar ningún resultado ya
  registrado ni ninguna orden ya emitida: SI se renombra, cambia de tipo o de
  unidad una determinación con resultados, ENTONCES DEBERÁ rechazarlo con
  `ANALYTE_HAS_RESULTS`; SI se cambia la unidad de una con rangos escritos,
  con `ANALYTE_UNIT_WITH_RANGES`; y SI se cambian las determinaciones de un
  examen con líneas emitidas esperando resultado, con `EXAM_HAS_OPEN_ORDERS`
  (cambiar sólo su orden de impresión se admite).

  > Revisión clínica de `fix/atencion-examenes`: la completitud de una línea
  > se juzga contra la estructura ACTUAL (ORD-039) y la corrección compara por
  > el nombre congelado (ORD-055). Renombrar dejaba incorregible un valor
  > erróneo; cambiar la unidad con rangos en la vieja apagaba un crítico;
  > quitar o añadir determinaciones cerraba líneas sin valor o las dejaba
  > abiertas para siempre. Lo de fondo —guardar el identificador en el
  > resultado y congelar en la línea lo que espera— es la nota de ORD-031.

  Ya lo garantiza lo que congelan: la línea, su código y su nombre (ORD-002);
  el resultado, el nombre del analito, su unidad y el rango aplicado
  (ORD-031, ORD-037). Ninguna fila de resultado apunta a un rango; los rangos
  se versionan por ORD-113.

- **ORD-111** — Toda alta o corrección del catálogo DEBERÁ dejar fila en
  `access_audit` con quién, cuándo y qué examen o analito.

  Un rango crítico cambiado decide si alguien llama esta noche a un paciente
  (ORD-060): tiene que poder saberse quién lo cambió.

- **ORD-112** — SI, para algún sexo y edad, el límite crítico bajo que se
  aplicaría (ORD-036) es **mayor** que el límite bajo de referencia que se
  aplicaría, o el crítico alto es **menor** que el alto de referencia,
  ENTONCES el sistema DEBERÁ rechazar los rangos con `REFERENCE_RANGE_INVALID`
  nombrando la fila del crítico, los dos valores y a quién aplica (D-123.3).

  Lo mismo SI el crítico bajo supera el límite superior de referencia, el
  crítico alto queda por debajo del inferior, o la banda crítica que resulta
  para alguien queda invertida (el bajo por encima del alto), haya referencia
  o no.

  Un crítico bajo de 700 en lugar de 70 marcaría todas las glucosas como
  críticas, y la cola de seguridad llena de ruido es una cola que se deja de
  mirar. Se comprueba con **la misma resolución que la bandera** (ORD-036),
  sobre cada tramo de sexo y edad que los rangos escritos distinguen: la
  validación y la bandera no pueden discrepar sobre qué rango aplica a quién.
  Igual a la referencia se admite: el crítico es el borde de la banda.

- **ORD-113** — Cada rango de un analito DEBERÁ llevar su **vigencia** —desde,
  y hasta mientras no esté vigente—, y NO DEBERÁ borrarse nunca. CUANDO se
  sustituyen los rangos de un analito (ORD-106), el sistema DEBERÁ cerrar en
  ese instante las filas vigentes que cambian o desaparecen y abrir las
  nuevas, y DEBERÁ dejar abiertas las que no cambian; y la **base** DEBERÁ
  impedir borrar una fila de rango y cambiar en ella nada que no sea cerrar su
  vigencia (D-123.4, resuelta por el autor: A).

  > `analyte_reference_range.valid_from`, `valid_to`. Las filas que ya había
  > nacen vigentes desde su `created_at`. Los instantes salen del reloj de la
  > aplicación, no de `now()` de PostgreSQL.

  Cada resultado congela el rango de **referencia** que aplicó (ORD-037),
  pero no el crítico. Ante un crítico que no se avisó, la pregunta «¿qué
  umbral regía ese día?» sólo tiene respuesta si la fila de entonces sigue
  ahí.

- **ORD-114** — CUANDO se registra o corrige un informe, la bandera DEBERÁ
  calcularse sólo con los rangos **vigentes** en ese momento, y NO DEBERÁ
  considerar ninguna fila cerrada. El catálogo DEBERÁ ofrecer, con
  `catalog:manage`, el **historial** de los rangos de un analito —cada fila
  con su vigencia y quién la cambió está en `access_audit` (ORD-111)— para
  reconstruir qué umbral regía en una fecha.

  Y CUANDO se corrige un informe, cada determinación que ya estaba en la
  versión que se corrige DEBERÁ clasificarse, de cada lado, con el límite
  crítico **más protector** entre el **congelado en esa versión** (ORD-122) y
  el vigente —el bajo más alto y el alto más bajo; si uno falta, el otro—, y
  la fila nueva DEBERÁ congelar el límite que la decidió; la referencia sí es
  la vigente. Una determinación que la corrección trae por primera vez usa los
  vigentes (D-130.1, resuelta por el autor: C; D-135, resuelta por el autor).
  Así un umbral subido después no saca de la cola un crítico que nadie avisó,
  y uno bajado después sí alcanza al valor corregido.

  Una fila cerrada que siguiera contando pisaría a la nueva (ORD-107) y la
  bandera dependería del orden de las filas. Y lo vigente se lee por «sin
  fecha de cierre», no comparando instantes: un reloj desfasado no puede
  dejar a un paciente sin rango.

- **ORD-115** — El sistema DEBERÁ ofrecer a cada profesional la lista de **sus
  borradores de orden colgados** —los que firma él, en `DRAFT`, de atenciones
  que ya no están abiertas ni en espera, **y los guardados hace más de 24
  horas en una atención abierta o en espera** (D-130.3)—, con el paciente, la
  fecha de la atención y los exámenes, y desde ella emitirlos (ORD-098) o
  descartarlos (ORD-099) (D-123.6, resuelta por el autor).

  Las 24 horas se cuentan desde que se guardó el borrador y con el reloj de la
  aplicación (**enmendado por ORD-128**: desde la última edición). Sin ellas, una atención que se queda `OPEN` u `ON_HOLD` días
  esconde su borrador en una pestaña que nadie vuelve a abrir. En una atención
  abierta o en espera el borrador se emite (ORD-005).

  Emitir sigue sujeto a ORD-005: con el alta dada (`DISCHARGED`) se emite; en
  una atención terminada (`COMPLETED`, `DISCONTINUED`, `ENTERED_IN_ERROR`)
  sólo se descarta, y la pantalla lo dice en vez de ofrecer un botón que sólo
  puede fallar. La lista no deja fila de bitácora por entrada (ORD-092): lleva
  el nombre del paciente y qué se pidió, nada del diagnóstico.

  > **Con D-189** una atención `COMPLETED` ya no tiene borrador vivo: caja
  > liquida y la atención espera de alta hasta que el último borrador se
  > emite o se descarta. El borrador de una atención terminada es el de una
  > interrumpida o anulada.

- **ORD-127** — La edad con que se elige un rango (ORD-036) DEBERÁ ser la
  **edad entera en días congelada en la atención** (EN-221), y no la que da
  hoy la fecha de nacimiento de la ficha (D-138.1, resuelta por el autor).
  MIENTRAS la fecha de nacimiento de la atención fuera **estimada**, la edad
  DEBERÁ contar como desconocida para los rangos acotados en **días o meses**,
  y DEBERÁ aplicarse a los acotados en **años enteros**: la ventana cuyos
  límites son años exactos (365,25 días por año, como los guarda la pantalla,
  ORD-106; «desde» tal cual y «menos de» el día siguiente al guardado). Un
  rango sin límites de edad aplica igual.
  > Antes se contaba desde la fecha de la ficha al corregir un informe, así
  > que rectificar la fecha de nacimiento después cambiaba la edad de una
  > corrección; y una fecha estimada —el migrante sin documentos— se trataba
  > como exacta, y elegía un rango neonatal o de lactante con un error de
  > meses. **Garantía de la base:** la edad la congela el disparador de la
  > atención (EN-221); la prueba de integración corrige la fecha de la ficha
  > y comprueba que la bandera sigue con la edad congelada, con control
  > positivo.
  >
  > **Enmendado por ORD-132 (D-139.2, 06-10-2026):** para los críticos, con
  > fecha estimada, el más protector de los que cubran la edad ± 6 meses.

- **ORD-128** — Las 24 horas de ORD-115 DEBERÁN contarse desde la **última
  edición** del borrador (`service_order.updated_at`, con el reloj de la
  aplicación), y la lista DEBERÁ decir esa fecha como «guardado» (D-138.5,
  resuelta por el autor).
  > Antes contaban desde que se creó: un borrador de ayer editado hace cinco
  > minutos salía como «guardado hace más de un día». Emitir desde la lista
  > sigue emitiendo el contenido actual del borrador: es del mismo firmante y
  > la orden emitida se lee entera.

- **ORD-122** — Cada resultado numérico DEBERÁ congelar en su fila los
  **límites críticos que se le aplicaron** (`critical_low`, `critical_high`;
  vacíos si ese lado no tenía crítico), resueltos lado a lado como su bandera
  (ORD-036), igual que congela la referencia (ORD-037) (D-130.1, resuelta por
  el autor: C). Y la **base** DEBERÁ rechazar una fila cuya bandera contradiga
  sus límites congelados: `CRITICAL_LOW` sin un `critical_low` por encima del
  valor, `CRITICAL_HIGH` sin un `critical_high` por debajo, una bandera no
  crítica con el valor fuera de sus límites, o límites en un resultado que no
  es numérico. Y la base DEBERÁ impedir reescribir o borrar un resultado: lo
  único que cambia en la fila es su línea, una vez, al emparejar el que llegó
  sin orden (ORD-043). El valor se clasifica redondeado a la escala en que se
  guarda.

  > «¿Qué umbral regía para este paciente?» se lee en la fila, sin reconstruir
  > la vigencia de ORD-113. Los resultados ya registrados se rellenan con el
  > umbral que regía al registrarse el informe (`diagnostic_report.created_at`)
  > según esa vigencia, con la misma edad y sexo que usó su clasificación. Una
  > corrección rellenada congela, en este orden, el que explique su bandera: el
  > más protector entre el de la versión que corrige y el de su día (lo que
  > hoy haría ORD-114), el de la versión que corrige, o el de su día. Ninguna
  > bandera guardada cambia; las correcciones que la regla de hoy habría
  > marcado distinto se anuncian por su id al migrar (D-138).

---

## 11. Anular y corregir lo emitido (D-126, D-127)

_Revisión de usabilidad del autor del 04-10-2026: anular un examen de una orden
emitida era un clic sin aviso, y corregir una orden emitida obligaba a anular
línea por línea y volver a pedir desde cero. Lo que ya está en manos de un
tercero —la petición en la mano del paciente o en el laboratorio— no se edita:
se anula y se pide de nuevo, y la pantalla lo hace en un paso (D-127.4)._

- **ORD-117** — CUANDO se pida anular una línea de una orden emitida, la
  pantalla DEBERÁ pedir **una** confirmación que diga la consecuencia —«Sale
  de la cola del laboratorio. El papel entregado todavía la incluye.»—, sin
  pedir motivo, y sólo al confirmar DEBERÁ anularla (ORD-007).
  > **Solo interfaz:** el servidor ya anula con ORD-007 y no pide motivo
  > (D-126.2: el rastro —quién, cuándo— lo guarda el sistema solo). Antes era
  > un clic sin aviso sobre algo que ya tiene efecto fuera de la consulta.

- **ORD-118** — MIENTRAS la orden esté emitida (`ISSUED`), CUANDO **quien la
  firma** la **corrija**, el sistema DEBERÁ, **en una sola transacción**, anular
  cada línea **viva** (`REQUESTED` o `IN_PROGRESS`) como ORD-007 y abrir en la
  **misma atención** una orden nueva en `DRAFT`, sin número, con el mismo
  tipo, prioridad e indicación clínica y una línea por cada examen anulado,
  copiada como estaba congelada (código, nombre y concepto del tarifario); y
  DEBERÁ responder `{ cancelled, draft }`. SI algo de la transacción falla,
  ENTONCES **NO DEBERÁ** anular ninguna línea. SI la orden no está `ISSUED`,
  ENTONCES DEBERÁ rechazarlo con `ORDER_NOT_ISSUED`; SI no le queda ninguna
  línea viva, ENTONCES con `ORDER_ITEM_NOT_PENDING` (ORD-008); SI quien corrige
  no la firma, ENTONCES con `ORDER_OF_ANOTHER_PRACTITIONER`; y SI la atención
  ya no admite órdenes, ENTONCES con `ORDER_ENCOUNTER_NOT_OPEN` (ORD-005), sin
  anular nada.
  > **Ampliado por ORD-193 (D-440, 05-12-2026):** tampoco corrige quien no
  > tiene el registro ACESS vigente (`ORDER_ISSUER_NOT_LICENSED`).
  >
  > **Una línea con su resultado no se anula ni se vuelve a pedir:** ORD-008
  > ya rechaza anular una línea `COMPLETED`, y pedirla otra vez repetiría un
  > examen que ya volvió. Queda como estaba en la orden original. La pantalla
  > lo dice en la confirmación.
  >
  > **Enmendado por ORD-131 (D-139.1, 06-10-2026):** tampoco la que tiene
  > algún resultado aunque siga pendiente.
  >
  > **Por qué se copian las líneas y no se resuelven otra vez contra el
  > catálogo:** se corrige lo que decía el papel. Lo que tenga que ser cierto
  > para emitir otra vez —el examen sigue activo y es del tipo de la orden
  > (ORD-003, ORD-097), la atención sigue abierta (ORD-005)— lo juzga la
  > emisión del borrador nuevo, como el de cualquier borrador (el argumento de
  > PR-109).
  >
  > **Por qué sólo quien la firma (D-123.1):** el borrador nuevo sale a su
  > nombre. Un colega puede anular los exámenes (ORD-007, abierto a quien puede
  > pedir) y pedirlos en una orden suya; por eso el código es distinto de
  > `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER`, cuya salida es otra.
  >
  > **Garantía de la base:** la atomicidad es de la transacción, y la prueba de
  > integración fuerza un fallo al escribir el borrador para demostrar que
  > ninguna línea queda anulada. `service_order_item_guard_frozen` admite el
  > cambio de estado de una línea de una orden emitida y la inserción de
  > líneas `REQUESTED` en un borrador, que es justo lo que se hace. Cada línea
  > anulada lleva quién la anuló, como en ORD-007, y la corrección deja dos
  > filas en `access_audit`: `UPDATE` de la orden corregida y `CREATE` del
  > borrador nuevo (como «Corregir» la receta, PR-109). Las líneas anuladas
  > conservan su fila (ORD-007): el papel entregado sigue diciendo lo que se
  > pidió.
  >
  > **Una atención ya cerrada no admite el borrador** (ORD-005), así que la
  > orden de una consulta terminada no se corrige: se anulan sus exámenes y se
  > piden en una atención nueva.

- **ORD-119** — CUANDO se edite el informe vigente de una orden, el sistema
  DEBERÁ hacerlo como en ORD-050 —un informe **nuevo** que sustituye al
  anterior (`supersedes_id`), sin tocar ningún valor del anterior, que sigue
  legible (ORD-051)—, y MIENTRAS el informe editado esté `PARTIAL`, DEBERÁ
  admitir que la versión nueva **añada** los analitos que faltaban, con todos
  los que ya traía (ORD-055). MIENTRAS a la versión nueva le falte alguna
  determinación, DEBERÁ quedar `PARTIAL` aunque cambie algo (ORD-030); ya
  completa, DEBERÁ quedar `CORRECTED` si cambia **cualquier cosa** que el
  parcial ya decía —un valor, su unidad, su bandera tal como se guarda
  (ORD-054) o la conclusión del informe— y `FINAL` si sólo lo completa; y la
  línea DEBERÁ cerrarse cuando estén todas (ORD-039). Sólo DEBERÁ admitir
  editar un informe `PARTIAL`, `FINAL` o `CORRECTED` —lista cerrada—; SI el
  informe está `CANCELLED`, ENTONCES DEBERÁ rechazarlo con
  `REPORT_NOT_CORRECTABLE`.
  > **`CORRECTED` implica completo (revisión):** igual que `FINAL`, dice
  > «están todas»; lo que añade es que sustituyó a otro. Un parcial que se
  > edita y sigue a medias es `PARTIAL`, y el cambio no es silencioso porque
  > el anterior queda a la vista como sustituido, «Corregido el…» (ORD-051).
  > Y «lo que el parcial decía» es todo lo que alguien pudo leer: la unidad,
  > la marca de anormal y la conclusión cuentan como el valor.
  > **Por qué sin romper ORD-050:** la regla que lo funda es de seguridad —«un
  > valor que cambia en silencio es un incidente»— y se cumple igual: el
  > parcial no se sobrescribe, queda como versión, y un valor que cambia sale
  > `CORRECTED`, que es lo que hace a la pantalla decir «corregido». Completar
  > sin cambiar nada no altera nada que alguien haya leído, y llamarlo
  > «corregido» sería una alarma falsa. ORD-052 (una sola sustitución por
  > informe) y ORD-055 (la versión nueva trae todo lo que decía la anterior)
  > siguen igual.
  >
  > **Registrar otro informe** sigue siendo posible: es como llega un segundo
  > envío del laboratorio, y ORD-039 cuenta lo recibido en total. Lo nuevo es
  > que quien transcribe no está obligado a ese camino para terminar un
  > parcial que él mismo dejó a medias.
  >
  > **Solo interfaz:** el botón del informe vigente se llama «Editar», también
  > en un parcial, y abre los valores ya cargados.

- **ORD-120** — CUANDO se edite el aviso de un valor crítico, o el intento sin
  respuesta, el sistema DEBERÁ cambiarlo **en el sitio** —a quién, tipo, medio,
  cuándo, nota, si contestó y el read-back—, guardar la versión anterior
  entera en `record_version` con **quién la editó y cuándo**, exigir
  `result:write` y dejar fila en `access_audit`, y DEBERÁ aplicar las mismas
  reglas que al registrarlo: el aviso hecho exige el read-back
  (`CRITICAL_READ_BACK_REQUIRED`, ORD-066); el instante sigue acotado entre el
  resultado y el ahora (`CRITICAL_NOTICE_TIME_INVALID`) y no puede caer después
  de la corrección del informe (`RESULT_SUPERSEDED`); fuera de horario se
  juzga otra vez con el instante de la llamada (ORD-068); y el aviso a sí
  mismo se juzga con **quién avisó** (D-113 b). Quién avisó NO DEBERÁ cambiar.
  SI quien edita no es quien dio el aviso (`notified_by`), ENTONCES DEBERÁ
  rechazarlo con `CRITICAL_NOTICE_OF_ANOTHER_USER`; SI el aviso es un «no
  contestó» (`NO_ANSWER`) y la edición lo hace «avisado» (`NOTIFIED`),
  ENTONCES con `CRITICAL_NOTICE_NO_ANSWER_STAYS` —el resto de sus campos sí se
  edita—; SI la edición no trae la versión vigente (`expectedEditedAt`: el
  `editedAt` leído, o nulo si nunca se editó), ENTONCES con
  `CRITICAL_NOTICE_EDITED_CONCURRENTLY`, sin escribir nada. SI el aviso no es
  de ese resultado ENTONCES DEBERÁ rechazarlo con `CRITICAL_NOTICE_NOT_FOUND`;
  SI el resultado no existe o es de una sede fuera del alcance, con
  `RESULT_NOT_FOUND`. Y DEBERÁ ofrecer las versiones anteriores, de la más
  reciente a la más antigua, con `record:read`.
  > **D-133.1 (construido con la recomendación mientras el autor decide):**
  > con la edición abierta a cualquiera con `result:write`, otra persona podía
  > convertir el «no contestó» de una compañera en «avisado», con otra hora y
  > el read-back marcado: la constancia vigente decía que avisó quien no
  > avisó, y el intento dejaba de contar para la escalada (ORD-065, ORD-067).
  > Por eso el aviso lo edita sólo quien lo dio, y la llamada posterior que sí
  > contestan es un aviso nuevo, con su hora. La alternativa pendiente es
  > dejar editar a cualquiera con `result:write`, con la versión como único
  > rastro.
  >
  > **Concurrencia optimista:** la versión se compara bajo el bloqueo de la
  > fila. De dos ediciones hechas sobre la misma versión gana la que toma la
  > fila primero; la otra recibe el 409 en lugar de pisarla en silencio.
  > **D-127:** lo registrado se edita en el sitio y la historia la guarda el
  > sistema. El aviso no ha salido a un tercero —es la constancia interna de
  > una llamada—, así que no hay «Corregir» que anule y rehaga: se edita.
  >
  > **El cuerpo es el aviso entero**, la forma de registrarlo (`PUT`): un campo
  > que no viaja queda vacío, salvo la hora, que sin `notifiedAt` se conserva.
  > Quién edita es la sesión, nunca un campo del cuerpo.
  >
  > **El sello lo pone el reloj de la aplicación** y, bajo el bloqueo de la
  > fila, pasa del anterior: dos ediciones seguidas en el mismo milisegundo no
  > chocan, la segunda lleva el suyo (el patrón de `saveVitals`, EN-210).
  >
  > **Un aviso que se corrige a «no contestó» devuelve el valor a la cola.**
  > Es la dirección segura, y la única que admite la edición.
  >
  > **Solo interfaz:** «Editar» en cada constancia del informe —sólo en las
  > que dio quien mira— abre el diálogo de registrar con los valores cargados
  > y el read-back **desmarcado**, y «Versiones anteriores» enseña lo que decía
  > antes. La constancia se lee donde se registra —el informe de la
  > orden—, porque la cola de críticos sólo lista lo que aún espera aviso.

- **ORD-121** — CUANDO se emita una orden (`DRAFT` → `ISSUED`), el sistema
  DEBERÁ copiar en ella los diagnósticos de su atención en ese instante
  —código y descripción, el principal primero— y la orden emitida NO DEBERÁ
  cambiarlos después; y el documento de la orden DEBERÁ imprimir esa copia y
  no los diagnósticos vivos de la atención. Una orden en borrador o descartada
  NO DEBERÁ tener copia.
  > **D-117.5, recomendación del autor del 04-10-2026.** Hasta aquí la orden
  > leía los diagnósticos de la atención al mostrarse, y por eso EN-182
  > prohibía corregir la atención mientras hubiera exámenes vivos: la salida
  > era anular exámenes que el laboratorio ya tenía. Ahora la orden hace lo de
  > la receta (PR-026) y el certificado (CER-027), y EN-182 deja de frenar.
  > Un diagnóstico registrado después de emitir no entra en esa orden; sí en
  > la siguiente.
  >
  > **La orden pasa a ser un papel en manos de un tercero** —el laboratorio—:
  > quitar o cambiar el código que imprimió pide el motivo de lista, como la
  > receta y el certificado (EN-212, EN-214 en `encounter`). La atención sirve
  > con cada diagnóstico si una orden emitida lo imprimió (`printedOnOrder`).
  >
  > **Garantía de la base:** la copia la escribe
  > `a_service_order_freeze_diagnoses` en el instante de la emisión, sea quien
  > sea quien emite; `service_order_diagnoses_frozen_when_issued` exige que la
  > emitida la tenga y la que no lo es no; y `service_order_guard_status` no
  > deja reescribirla. Las emitidas antes de esta regla se rellenaron con los
  > diagnósticos que tenía la atención al migrar
  > (`20261005070200_service_order_frozen_diagnoses`): mientras regía EN-182,
  > nada pudo cambiarlos **con exámenes vivos**.
  >
  > ⚠️ **Matiz del relleno (revisión del 06-10-2026, m3).** EN-182 sólo
  > frenaba con algún examen sin anular. En una orden emitida con **todos** sus
  > exámenes anulados antes de migrar, los diagnósticos de la atención sí
  > pudieron cambiar después de emitirla, y la copia rellenada dice los del
  > momento de migrar, no necesariamente los que imprimió el papel. No se
  > corrige: lo que imprimió no está en ninguna otra parte, y esas órdenes ya
  > no piden nada al laboratorio. No se tocan datos.

## 12. Lo que se entiende al pedir y al imprimir (revisión del 06-10-2026)

_Revisión del autor del 06-10-2026, con capturas: al cambiar de tipo se
desmarcaba lo elegido, una orden con su examen anulado seguía ofreciendo su
informe, y el PDF traía dos «Preparación» sin decir de qué examen. D-136
(recomendación A, construida mientras el autor decide): la orden impresa se lee
como el 010A._

- **ORD-123** — MIENTRAS se compone una orden en borrador, CUANDO se cambie su
  tipo, la pantalla DEBERÁ **conservar** los exámenes marcados de cada tipo y
  volver a enseñarlos marcados al regresar a ese tipo; DEBERÁ guardar y emitir
  **sólo** los del tipo activo (ORD-097); y MIENTRAS otro tipo tenga exámenes
  marcados, DEBERÁ decirlo junto a los tipos —«Laboratorio: 2 marcados, no van
  en esta orden»—.
  > **Solo interfaz:** el servidor ya rechaza la orden que mezcla tipos
  > (ORD-097) y no recibe nunca lo marcado de otro tipo. Antes, cambiar de tipo
  > quitaba lo marcado del otro y había que volver a buscarlo. Lo marcado de
  > otro tipo vive mientras se compone, como lo no guardado de
  > `useOrderEditorMemory`; no se guarda en el borrador, que es de un solo tipo.

- **ORD-124** — CUANDO se registre o se edite el informe de una orden, SI la
  orden no tiene **ningún** examen sin anular, ENTONCES el sistema DEBERÁ
  rechazarlo con `ORDER_ITEM_NOT_PENDING` y **NO DEBERÁ** escribir nada; y
  ningún resultado DEBERÁ quedar apuntando a una línea `CANCELLED`: el analito
  que sólo responde a líneas anuladas DEBERÁ quedar sin línea (ORD-040), y una
  línea anulada **NO DEBERÁ** contar entre lo que el informe espera (ORD-039).
  La comprobación DEBERÁ hacerse **dentro** de la transacción que escribe, con
  las líneas de la orden bloqueadas (`FOR SHARE`), de modo que una anulación a
  la vez espere o haga esperar. MIENTRAS la orden no tenga ningún examen sin
  anular, la pantalla **NO DEBERÁ** ofrecer «Transcribir informe» ni «Editar».
  > Antes sólo el emparejamiento (ORD-043) rechazaba una línea anulada: el
  > registro buscaba la línea de cada analito entre **todas**, y un valor podía
  > quedar bajo un examen retirado.
  >
  > **Revisión de la rama:** las líneas se bloquean `FOR UPDATE` (no
  > `FOR SHARE`: dos informes a la vez de la misma orden se interbloqueaban),
  > y SI algún resultado o alguna línea esperada del informe está anulada
  > bajo el bloqueo, ENTONCES el informe entero se rechaza con
  > `ORDER_ITEM_NOT_PENDING`. La anulación (ORD-007) bloquea la línea antes
  > de leer su estado, así que una anulación que espera a un informe que
  > completa la línea la lee completada y se rechaza (ORD-008).
  >
  > ⚠️ Una línea con **resultado parcial** sigue `REQUESTED` y se puede
  > anular (ORD-008 sólo protege la completada): sus valores quedan bajo una
  > línea anulada. Es D-139. **Resuelto por ORD-131:** ya no se anula.
  >
  > **Garantía de la base:** `trg_observation_result_not_on_cancelled_line`
  > (ningún resultado nuevo bajo una línea anulada) y
  > `trg_service_order_item_completed_is_not_cancelled` (una completada no se
  > anula), cada una probada contra la base con control positivo, y las dos
  > carreras reproducidas reteniendo el bloqueo en otra sesión.

- **ORD-125** — El PDF de la orden DEBERÁ imprimir cada indicación al paciente
  con **el nombre de su examen**, y **NO DEBERÁ** imprimir la de un examen sin
  preparación —vacía, o una sola frase que empiece por «No requiere»: «No
  requiere ayuno. Recoja la primera orina de la mañana.» se imprime entera—. SI algún examen vivo
  pide ayuno —su preparación empieza por «Ayuno»—, ENTONCES DEBERÁ imprimir
  **arriba** del recuadro una línea destacada que lo diga para toda la toma y
  nombre los exámenes que lo piden: «Venga en ayunas: ayuno de 8 a 12 horas
  (Glucosa en ayunas).». SI ningún examen pide preparación, ENTONCES DEBERÁ
  decir «No requiere preparación previa.».
  > **Por el texto, a falta de un campo.** El catálogo guarda la preparación
  > como texto libre (`exam_definition.patient_preparation`), y el ayuno no es
  > un dato aparte. La regla del comienzo es la que siguen las preparaciones
  > del catálogo sembrado; un ayuno escrito de otro modo sale como una
  > indicación más, con su examen, sin la línea destacada. Un campo propio es
  > D-137.
  >
  > **Enmendado por ORD-129 (D-137, 06-10-2026):** la línea destacada sale de
  > «Pide ayuno» y sus horas, no del comienzo del texto.

- **ORD-126** — El PDF de la orden DEBERÁ imprimir los exámenes vivos
  **agrupados por su sección del 010A** (`exam_definition.form_010_section`),
  cada sección con su nombre como encabezado, en el orden en que aparece por
  primera vez en la orden, y los que no tienen sección al final bajo «OTROS
  EXÁMENES»; y la cabecera DEBERÁ llevar, además de lo que ya imprime (fecha,
  tipo, prioridad, historia clínica, paciente, documento, edad, diagnóstico,
  datos clínicos, médico y firma), el **sexo** del paciente.
  > **D-136, recomendación A**, construida mientras el autor decide y el asesor
  > confirma si el art. 42 exige la maqueta del 010A o su contenido. La sección
  > se lee del catálogo **al imprimir**, como la muestra y la preparación
  > (DOC-072): la línea congela código y nombre, no la sección. Lo que la
  > orden ya imprimía se conserva.
  >
  > **Enmendado por ORD-159 (D-163.1, 07-10-2026):** el sexo es el congelado
  > en la orden al emitirla, no el de la ficha hoy.

- **ORD-150** — La orden emitida en pantalla DEBERÁ agrupar sus exámenes vivos
  como el PDF (ORD-126) —bajo su sección del 010A, en el orden en que aparece
  por primera vez, y los que no tienen sección al final bajo «OTROS
  EXÁMENES»— y llevar en la cabecera el sexo de la ficha con la misma palabra
  que el PDF («—» si no se registró); y MIENTRAS el catálogo cargado no tenga
  el examen de una línea —cargando, fallido, o retirado después de emitir—, la
  pantalla **NO DEBERÁ** ponerlo bajo una sección ni decir la línea del ayuno,
  y DEBERÁ remitir al PDF, que lee el examen por su código aunque esté
  retirado.
  > **Solo interfaz** (revisión de `feat/f05-certificados-ordenes`). Sin la
  > última parte, con un perfil lipídico retirado la pantalla decía «8 horas
  > de ayuno» por la glucosa y el PDF «12 horas»: quien lo lee en pantalla
  > se lo dice mal al paciente.
  >
  > **Enmendado por ORD-159 (D-163.1, 07-10-2026):** el sexo de la cabecera
  > es el congelado en la orden, no el de la ficha.

## 13. Lo que el autor decidió el 06-10-2026 (D-137, D-139.1, D-139.2)

- **ORD-129** — El examen del catálogo DEBERÁ llevar **«Pide ayuno»**
  (`exam_definition.requires_fasting`, sí o no) y, si lo pide, **sus horas**
  como mínimo (`fasting_hours`, de 1 a 24, opcional), editables en
  Administración → Exámenes junto a la preparación, en su sitio; y la línea
  destacada de la orden (ORD-125) DEBERÁ salir de ese dato, no del texto de la
  preparación: «Venga con 8 horas de ayuno como mínimo (Glucosa en ayunas,
  Ecografía abdominal).», con las horas **mayores** de los exámenes vivos que
  lo piden, o «Venga en ayunas (…).» si ninguno dice cuántas. SI unas horas
  vienen sin «Pide ayuno», ENTONCES DEBERÁ rechazarlo con un mensaje en el
  campo. La migración DEBERÁ marcar «Pide ayuno» en cada examen cuya
  preparación **empieza por «Ayuno»** y tomar como horas el primer número de
  esa frase (8 en «Ayuno de 8 a 12 horas»), sin tocar el texto.
  > **D-137 A, resuelta por el autor.** Con el texto, «Venir sin desayunar»
  > no daba línea destacada. Las horas son un mínimo porque es lo que el
  > paciente tiene que cumplir: con dos exámenes de 6 y 8 horas, las 8 bastan
  > para los dos. La preparación sigue impresa entera bajo el nombre de su
  > examen.
  >
  > **Garantía de la base:** `exam_definition_fasting_hours_needs_fasting`
  > (horas sólo con «Pide ayuno») y `exam_definition_fasting_hours_range`
  > (1 a 24), probadas con control positivo. El relleno se probó sobre una
  > copia de la base del autor.

- **ORD-130** — La orden emitida en pantalla DEBERÁ decir sus indicaciones
  como el PDF (ORD-125, ORD-129): la línea del ayuno arriba, cada indicación
  con **el nombre de su examen** y sin la de un examen que no pide nada; y SI
  ninguno pide preparación, ENTONCES DEBERÁ decir «No requiere preparación
  previa.».
  > **Solo interfaz.** Antes decía «No requiere ayuno.» sin decir de cuál, y
  > juntaba dos preparaciones iguales de exámenes distintos en una.

- **ORD-131** — CUANDO se pida anular una línea emitida (ORD-007) que ya tenga
  **algún resultado** —aunque falten otros y siga pendiente—, el sistema
  **NO DEBERÁ** anularla y DEBERÁ rechazarlo con `ORDER_ITEM_HAS_RESULTS`; y
  CUANDO se corrija la orden (ORD-118), **NO DEBERÁ** anular ni volver a pedir
  esas líneas, que DEBERÁN quedar como estaban, como la completada; SI todas
  las vivas tienen algún resultado, ENTONCES DEBERÁ rechazar la corrección con
  `ORDER_ITEM_HAS_RESULTS` sin cambiar nada. La pantalla **NO DEBERÁ**
  ofrecer «Anular» en una línea con resultados, y DEBERÁ decir que se edita el
  informe o se pide de nuevo.
  > **D-139.1, resuelta por el autor.** Antes se podía: los valores quedaban
  > bajo una línea anulada y el resumen de la atención ya no listaba el
  > examen. Lo que sigue: editar el informe (ORD-119) o pedirlo otra vez.
  >
  > **Garantía de la base:** `trg_service_order_item_completed_is_not_cancelled`
  > rechaza también pasar a `CANCELLED` una línea de la que cuelgue algún
  > resultado (`service_order_item_with_result_is_not_cancelled`). El
  > disparador de los resultados bloquea la línea `FOR SHARE` (ORD-124), así
  > que un informe y una anulación a la vez se esperan y el segundo ve lo del
  > primero. Se prueba contra la base, con control positivo (la línea sin
  > resultados sí se anula).

- **ORD-132** — MIENTRAS la fecha de nacimiento de la atención sea
  **estimada** (EN-221), el umbral crítico de cada lado (ORD-036) DEBERÁ ser
  el **más protector** —el bajo más alto y el alto más bajo— de todos los
  rangos críticos de su sexo o sin sexo cuya ventana de edad se cruce con la
  edad congelada **± 6 meses** (183 días), o que no tengan ventana. El rango de
  referencia DEBERÁ seguir ORD-127.
  > **D-139.2, resuelta por el autor.** Con ORD-127 a secas, un recién nacido
  > con fecha estimada y un potasio crítico definido sólo para 0–30 días se
  > quedaba sin alerta. El error de la edad estimada lleva a avisar de más,
  > nunca de menos.

## 14. Corregir el catálogo de exámenes en el sitio (D-126, D-127)

Las filas AD-6, AD-10 y AD-11 del inventario. AD-7 ya la cumplen ORD-113 y
ORD-114. AD-9 —renombrar o cambiar la unidad de un analito con resultados—
espera a ORD-031: hasta que el resultado guarde el identificador del analito,
renombrarlo rompe la completitud (ORD-039) y la corrección (ORD-055).

- **ORD-140** — El sistema DEBERÁ permitir corregir el **código** de un examen
  MIENTRAS ninguna orden lo haya pedido (ninguna `service_order_item` con ese
  `test_code`); SI ya se pidió, ENTONCES DEBERÁ rechazarlo con
  `EXAM_CODE_IN_USE`. La unicidad sigue siendo `EXAM_CODE_DUPLICATE`.
  > AD-11. Enmienda ORD-103 («el código no cambia una vez creado»): lo que
  > protege es la línea que lo congeló (ORD-002), y sin líneas no hay nada que
  > proteger.
  > **Enmendado el 11-10-2026 (BI-281).** El código es el del servicio y lo protege `trg_service_code_fixed_once_ordered`.
- **ORD-141** — El sistema DEBERÁ admitir en un solo `PATCH` del analito la
  unidad **y** sus rangos nuevos, y aplicarlos en una transacción: o cambian
  los dos o ninguno. Sin rangos en la petición, cambiar la unidad de un analito
  con rangos con límites sigue rechazándose con `ANALYTE_UNIT_WITH_RANGES`; y
  SI algún rango con límites enviado con la unidad nueva conserva los mismos
  límites de uno escrito en la anterior, ENTONCES DEBERÁ rechazarlo igual.
  > Revisión del 06-10-2026: la pantalla precargaba los rangos, y un clic en
  > «Guardar» dejaba «crítico 40–400» leído en mmol/L.
  > AD-6. Antes había que borrar los rangos, cambiar la unidad y volver a
  > escribirlos: entre el segundo y el tercer paso, un crítico apagado. Los
  > rangos sustituidos se cierran con su vigencia (ORD-113). Enmienda ORD-110.
- **ORD-142** — Toda edición de un examen o de un analito DEBERÁ dejar en
  `access_audit` el antes y el después de los campos editados.
  > AD-10 y la mitad que ORD-111 no guardaba (D-150).

## 15. El Tarifario de prestaciones del SNS (D-149)

- **ORD-133** — CUANDO se importe el Tarifario de Prestaciones para el SNS
  2014, el sistema DEBERÁ guardarlo como edición nueva de `TARIFF`, con
  código, descripción, sección del tarifario y las UVR por nivel de atención
  que trae la fila; y DEBERÁ retirar los conceptos de la edición anterior
  **salvo** los que un examen activo todavía nombra por el `tariff_code` de su
  prestación (ORD-163), que
  siguen vigentes y se informan al terminar.
  > Retirar el código que un examen usa haría que ese examen dejara de
  > pedirse (ORD-004) el día de la carga. Se informa para que la clínica le
  > ponga el código oficial desde el catálogo de exámenes. El tarifario es
  > nomenclatura: lo que la clínica cobra no cambia, y ningún importe se
  > calcula con la UVR mientras el factor de conversión no esté decidido
  > (D-149).

## 16. Quien actuó sobre un crítico se entera de su corrección (D-115, D-116)

_Resueltas por el autor el 07-10-2026: D-115 (B) y D-116 a, b, d, e, f. Al
paciente se le avisó de una glucosa de 25 —quizá fue a urgencias— y el
laboratorio la corrige a 95: hasta aquí nada pedía comunicar la corrección,
porque el 95 no es crítico y no entraba en ninguna cola._

- **ORD-143** — CUANDO el informe vigente de una orden sustituya a otro y, en
  su cadena de correcciones, una versión anterior de una determinación tenga
  un **aviso hecho** (`NOTIFIED`, también el autoaviso), el sistema DEBERÁ
  poner esa determinación en la cola de **correcciones de valores avisados**
  de las sedes del alcance de quien pregunta SI su valor vigente **no es
  crítico** y difiere —valor o unidad— del de la última versión de la que se
  avisó; y DEBERÁ dejarla en la cola hasta que exista sobre el valor vigente
  un aviso hecho que la cierre: uno que no sea autoaviso, o un autoaviso
  cuando todos los avisos hechos de las versiones anteriores fueron
  autoavisos **de la misma cuenta**. SI la última versión avisada es a su vez
  una corrección que seguía esperando su aviso, ENTONCES la versión vigente
  DEBERÁ heredarla —con el valor del que se avisó entonces— aunque escriba el
  mismo valor. Cada entrada DEBERÁ decir la determinación, el valor del que se
  avisó —con su unidad, su bandera y cuándo se emitió—, el valor vigente,
  cuándo se registró la corrección, los avisos hechos de las versiones
  anteriores —a quién, de qué tipo y cuándo— y quién pidió el examen. La cola
  DEBERÁ listarlas **todas**, de la que más lleva esperando a la que menos, y
  la lectura del informe DEBERÁ marcar en cada resultado vigente si corrige un
  valor avisado y si la corrección espera aviso.
  > **D-115 (B).** Quien actuó sobre el 25 tiene que saber que era falso: es
  > el art. 39 en sentido contrario. **La corrección que sigue siendo
  > crítica no entra aquí**: espera en la cola de críticos, que exige un
  > aviso nuevo (ORD-145), y ese aviso es la misma constancia.
  >
  > **Un valor que la corrección escribe igual no se comunica:** el
  > laboratorio corrige el potasio y vuelve a escribir la glucosa de 95 de la
  > que ya se avisó; nada que la persona sabía cambió.
  >
  > **Por qué el autoaviso cuenta en las dos puntas:** el médico que se anotó
  > el 25 pudo actuar sobre él, así que la corrección le concierne; y si sólo
  > él lo supo, su propia constancia de la corrección basta. Si se avisó a
  > alguien más —el paciente, otro médico—, hace falta un aviso a alguien
  > distinto de quien lo registra (D-113 b). La cola enseña a quién se avisó
  > antes para que se llame a esa persona; exigir un aviso **a cada una** es
  > D-156.
  >
  > **La corrección pendiente se hereda (revisión, grave):** el paciente supo
  > del 25, el médico se anotó el 95 y el laboratorio reescribe el 95 al
  > corregir otra cosa: el 95 «ya avisado» sólo lo sabía él, y la corrección
  > del 25 sigue sin llegar al paciente.
  >
  > **Sin plazo:** D-115 no fija uno, y la cola dice desde cuándo espera sin
  > marcar vencida ninguna entrada (D-156).
  >
  > **Garantía:** la regla vive en una función pura del dominio que leen la
  > cola, la lectura del informe y el registro del aviso (ORD-144); la cola
  > busca en la base las órdenes con un aviso hecho sobre un informe
  > sustituido y aplica esa función a sus informes, leídos de una vez. La
  > cola **no lleva el nombre** de un paciente o familiar avisado (ORD-024):
  > no se audita por entrada, y el nombre se lee en la orden.
  > **Enmendado por ORD-171 y ORD-172 (D-168 §2 y §5, 11-10-2026):** se cierra con un aviso a cada tipo de destinatario que recibió el valor falso, y la cola propone a quién.

- **ORD-144** — CUANDO se registre un aviso sobre un resultado **sin bandera
  crítica**, el sistema DEBERÁ admitirlo SÓLO SI el resultado es la versión
  vigente que corrige un valor avisado (ORD-143), con las mismas reglas que
  el aviso de un crítico —read-back (ORD-066), intento sin respuesta
  (ORD-067), fuera de horario (ORD-068), instante acotado y valor sustituido
  (ORD-062), edición (ORD-120)—; SI no lo corrige, ENTONCES DEBERÁ
  rechazarlo con `RESULT_NOT_CRITICAL`.
  > «Con el mismo registro que el aviso» (D-115): la constancia es una fila
  > de `critical_result_notice` sobre el valor vigente, y la pantalla la
  > ofrece en el informe de la orden como «Avisar de la corrección».

- **ORD-145** — CUANDO una versión anterior de la cadena de un valor crítico
  ya tuvo un aviso que cerraba la cola, el sistema DEBERÁ contar los minutos
  de espera de ORD-065 desde la emisión de la **primera versión crítica
  posterior a la última avisada**, y DEBERÁ contar los intentos sin respuesta
  de ORD-067 —y los que no contestó el médico que pidió, para la escalada—
  sólo desde esa versión.
  > **D-116 b.** El número cambió: es un aviso nuevo, y su plazo corre desde
  > la corrección y no desde la primera emisión. Una corrección crítica de un
  > valor del que **nadie** avisó sigue siendo el mismo aviso pendiente, y
  > cuenta desde la primera versión crítica (ORD-065). Las llamadas sin
  > respuesta sobre el valor ya avisado eran de otro aviso, ya hecho.
  >
  > **Enmienda ORD-065** («desde la emisión de la primera versión crítica de
  > su cadena»).

- **ORD-146** — MIENTRAS el resultado crítico tenga un **autoaviso del
  médico que pidió el examen** (registrado por su cuenta), cada entrada de la
  cola de críticos DEBERÁ decir que el aviso toca **al paciente**, y un aviso
  hecho **a ese médico** —por el tipo, o porque su destinatario lleva su
  nombre (ORD-147)— **posterior** a su autoaviso NO DEBERÁ cerrar la cola;
  uno anterior sí la cerró. La misma regla DEBERÁ decidir qué versión de
  una cadena «ya se avisó» para ORD-145.
  > **D-116 a.** El médico ya lo sabe; la enfermera que lo llama («sí, ya lo
  > sé») no le cuenta nada nuevo, y el paciente en su casa sigue sin saber.
  > D-113 b decía «al paciente o a otra persona», y «otra persona» se había
  > leído como «otra que quien registra».
  >
  > **Del médico que pidió, y «tras» (revisión):** el autoaviso de un colega
  > no le cuenta nada al médico que pidió; y si la enfermera ya le había
  > avisado, su constancia posterior no reabre la cola. La regla es una
  > función del dominio (`closesCriticalWorklist`) que la consulta de la cola
  > aplica, y su gemela en SQL decide el corte de ORD-145.
  >
  > **Garantía de la base:** `critical_result_notice.names_ordering_practitioner`
  > guarda, al registrar o editar, si el destinatario lleva el nombre del
  > médico que pidió; las constancias anteriores nacen en `false` y cuentan
  > por su tipo.

- **ORD-147** — El sistema DEBERÁ juzgar **autoaviso** todo aviso cuyo
  destinatario lleve el nombre de la cuenta que lo registra, cualquiera que
  sea su tipo, además del aviso «al médico que pidió» que registra ese mismo
  médico (ORD-062) y del aviso cuyo destinatario lleva el nombre de quien
  hizo la llamada (ORD-148); y al editarlo (ORD-120), con el nombre de quien
  lo dio.
  Dos nombres DEBERÁN ser el mismo cuando coincidan palabra por palabra sin
  distinguir mayúsculas, tildes ni espacios, y sin un tratamiento inicial
  («Dr.», «Dra.», «Lcda.»…).
  > **D-116 d.** «Otro médico» con el propio nombre era la forma de cerrar la
  > cola sin que nadie más supiera. Un nombre escrito a medias («Dr. Pérez»
  > por «Juan Pérez») no se reconoce: comparar por partes atribuiría a una
  > persona el nombre de otra.
  > **Enmendado por ORD-174 (D-168 §4, 11-10-2026):** basta que el nombre escrito contenga las palabras de la persona.

- **ORD-148** — CUANDO se registre o edite un aviso o un intento, la pantalla
  DEBERÁ preguntar **quién hizo la llamada** —quien registra u otra persona,
  sin ninguna opción marcada de antemano— y, si fue otra, su nombre; el
  sistema DEBERÁ guardarlo (`caller_name`, vacío cuando llamó quien
  registra) y la constancia DEBERÁ decir quién llamó además de quién
  registró. CUANDO llamó otra persona, la confirmación del read-back DEBERÁ
  nombrarla: es quien la confirma.
  > **D-116 e.** «La llamada de las 03:00 se anota a las 08:00», y lo típico
  > es que la anote otra persona. Quién registra sigue siendo la cuenta de la
  > sesión (ORD-062) y no cambia al editar; quién llamó es un dato de la
  > constancia y se edita con ella.
  >
  > **Garantía de la base:** `critical_result_notice_caller_named` no deja
  > guardar un nombre vacío.
  >
  > **Al editar, tampoco viene elegido** (revisión): `caller_name` vacío no
  > distingue «llamó quien registró» de una constancia anterior a la columna.
  > El `PUT` es el aviso entero: sin `callerName`, queda vacío.
  > **Enmendado por ORD-175 y ORD-178 (D-168 §4, D-207 §2, 11-10-2026):** quien llamó se elige de las cuentas de la sede o lleva dos palabras; el aviso en un clic lo da quien registra.

- **ORD-149** — CUANDO se corrija o edite un informe (ORD-050, ORD-119), el
  sistema DEBERÁ ofrecer y admitir **todas** las determinaciones del informe
  que sustituye, también las que ya no están activas o ya no forman parte
  del examen, y DEBERÁ dejar cada valor corregido bajo la misma línea que su
  versión anterior cuando el examen ya no lo nombra; y DEBERÁ servir, con
  `record:read`, las determinaciones que admite la corrección de un informe:
  las de los exámenes vivos de su orden, por su código congelado, y las del
  informe que se corrige, por su nombre y con la unidad en que se
  escribieron.
  > **D-116 f**, como la lectura por código de ORD-039. Con ORD-055 la
  > corrección tiene que traer todos los analitos; si el catálogo ya no
  > ofrece uno, el informe no se podía corregir. Y un valor que perdiera su
  > línea al corregirse saldría en la cola sin orden (ORD-040) aunque nadie
  > lo hubiera pedido aparte.


## 17. Los informes sin falsas alarmas y la corrección que llega a quien debe (D-154, D-156)

_Resueltas por el autor el 07-10-2026: D-154.1 y D-154.3 (interfaz) y D-156.1
a D-156.5, recomendación aceptada en todos los puntos._

- **ORD-151** — CUANDO la tarjeta de la orden enseñe un informe sustituido, la
  pantalla DEBERÁ rotularlo según el estado de la versión que lo sustituye: si
  él era `PARTIAL`, ella es `FINAL` o `PARTIAL` y escribe igual todos sus
  valores, «Versión parcial del {emisión}, completada el
  {registro de la sustitución}» SIN tachar sus valores y diciendo de cada uno
  que sigue igual en la versión vigente; en otro caso (`CORRECTED`, un parcial
  que sigue parcial y cambia un valor, o un `FINAL` sustituido por un envío
  incompleto), «Corregido el …
  Este era el valor anterior.» con todos sus valores tachados.
  > **D-154.1.** ORD-119: completar sin cambiar nada no altera lo que alguien
  > leyó, y llamarlo «corregido» es una alarma falsa que enseña a pasar por
  > alto «Corregido». Un parcial que se edita y sigue a medias sí puede
  > cambiar un valor: ése, y sólo ése, se tacha.

- **ORD-152** — La tarjeta de la orden DEBERÁ listar **todos** los informes
  vigentes —ni sustituidos ni anulados—, del emitido más reciente al más
  antiguo, cada uno con sus valores, sus avisos y su «Editar»; y DEBERÁ
  ofrecer «Transcribir informe» MIENTRAS la orden tenga algún examen vivo,
  también cuando ya tenga uno vigente, y en ese caso SÓLO con las
  determinaciones que aún no tienen valor en un informe vigente: cambiar una
  que ya lo tiene es «Editar el informe».
  > **D-154.3.** La API admite un segundo informe con uno vigente (ORD-119:
  > «registrar otro informe sigue siendo posible», el segundo envío del
  > laboratorio), y la tarjeta enseñaba sólo el primero: los críticos del
  > segundo no se veían. **Revisión clínica (grave):** un segundo valor de la
  > misma glucosa transcrito como informe nuevo dejaba dos verdades vigentes
  > sin cadena de corrección, y la del 25 avisado nunca llegaba a la cola de
  > correcciones (ORD-143). La API todavía lo admite: D-168.
  > **Enmendado por ORD-170 (D-168 §1, 11-10-2026):** la API también rechaza el analito repetido.

- **ORD-153** — CUANDO alguna versión anterior de una determinación de la cola
  de correcciones (ORD-143) tenga un aviso hecho **al paciente o a su
  representante** que no sea autoaviso, el sistema DEBERÁ dejarla en la cola
  hasta que exista sobre el valor vigente un aviso hecho al paciente o a su
  representante que no sea autoaviso; un aviso a otra persona NO DEBERÁ
  cerrarla. Cada entrada DEBERÁ decir que el aviso toca al paciente, y la
  lectura del informe DEBERÁ marcarlo en la corrección. Sin aviso anterior al
  paciente o a su representante, la cierra cualquier aviso de ORD-143.
  > **D-156.1.** El paciente que supo del 25 quizá fue a urgencias; que la
  > enfermera avise al médico de guardia de que era 95 no se lo cuenta.
  > **Enmendado por ORD-171 (D-168 §2, 11-10-2026):** el paciente es uno de los tipos que hay que avisar, no el único.

- **ORD-154** — Cada entrada de la cola de correcciones DEBERÁ decir cuántos
  minutos lleva esperando desde que se registró la corrección, cuándo vence y
  si venció, con el plazo de aviso de críticos de su sede (ORD-063, ORD-065);
  y a quién toca avisar ahora con la misma escalada que el crítico (ORD-065,
  ORD-068): al paciente cuando lo pide ORD-153 o cuando el médico que pidió
  ya anotó la corrección como autoaviso (ORD-146); si no, fuera de horario al rol
  de guardia de la sede, vencida o sin respuesta del médico que pidió al rol de
  guardia, y si no al médico que pidió; y DEBERÁ decir si la escalada toca y la
  sede no designó guardia, y las llamadas sin respuesta sobre el valor
  vigente.
  > **D-156.2.** Quien actuó sobre el valor falso puede estar recibiendo un
  > tratamiento que no necesita: el mismo plazo de la sede (60 minutos de
  > fábrica) y la misma escalada que el crítico. **Enmienda ORD-143** («sin
  > plazo»).
  > **Enmendado por ORD-173 (D-168 §3, 11-10-2026):** vencida o sin respuesta del paciente, escalar a la guardia para localizarlo.

- **ORD-155** — CUANDO un aviso diga que llamó otra persona (ORD-148) cuyo
  nombre no es el de la cuenta que lo registra, el sistema DEBERÁ juzgar el
  autoaviso (ORD-147) **con quien llamó**: es autoaviso sólo si el
  destinatario lleva el nombre de quien llamó. Sin ella —o si sólo trae un
  tratamiento («Dr.»), que no nombra a nadie—, DEBERÁ juzgarlo con la
  cuenta que lo registra, como en ORD-062 y ORD-147.
  > **D-156.3.** El médico que anota «la enfermera me llamó a mí» no se avisó
  > a sí mismo: la enfermera sí le contó algo. **Enmienda ORD-147.** Las
  > constancias ya guardadas conservan el juicio con que se registraron
  > (`self_notice`); la edición las vuelve a juzgar.
  > **Enmendado por ORD-174 (D-168 §4, 11-10-2026):** por contención.

- **ORD-156** — CUANDO el valor de la última versión avisada de una
  determinación **no sea crítico** y ninguna corrección pendiente se herede
  (ORD-143), el sistema DEBERÁ poner la determinación en la cola de
  correcciones SÓLO SI la bandera del valor vigente difiere de la del valor
  avisado; SI alguna de las dos no tiene bandera, ENTONCES DEBERÁ ponerla
  cuando difieran valor o unidad, como en ORD-143.
  > **D-156.4.** 25 avisado, 95 avisado de la corrección y el laboratorio
  > corrige a 97: sigue normal, y basta la constancia del informe. Del lado
  > seguro, un valor sin bandera (sin rango que aplique, un texto) no tiene
  > «lado»: se juzga por lo escrito. **Enmienda ORD-143.**

- **ORD-157** — Dos nombres DEBERÁN ser el mismo (ORD-147) cuando tengan las
  **mismas palabras en cualquier orden**, sin distinguir mayúsculas, tildes,
  espacios ni puntuación («Pérez, Juan») y sin un tratamiento inicial; NO DEBERÁN serlo cuando a uno le falte
  o le sobre una palabra.
  > **D-156.5.** «Pérez Juan» es «Juan Pérez», como en la cédula. Un nombre a
  > medias («Dr. Pérez») sigue sin reconocerse: atribuiría a una persona el
  > nombre de otra. **Enmienda ORD-147.**

  > **Enmendado por ORD-174 (D-168 §4, 11-10-2026):** para el autoaviso basta la contención.

## 18. La orden guarda el sexo del día en que se emitió (D-163.1)

- **ORD-158** — CUANDO se emita una orden (`DRAFT` → `ISSUED`), el sistema
  DEBERÁ copiar en ella el **sexo de la ficha** en ese instante
  (`service_order.patient_sex`), y la orden emitida NO DEBERÁ cambiarlo
  después, aunque la ficha se corrija; una orden en borrador o descartada NO
  DEBERÁ tenerlo.
  > **D-163.1, resuelta por el autor el 07-10-2026.** La edad ya quedaba
  > congelada en la atención (EN-221) y los diagnósticos en la orden
  > (ORD-121); el sexo se leía vivo de la ficha, así que corregirla después
  > cambiaba la cabecera de un papel que el laboratorio ya tiene. La copia es
  > **sólo para la cabecera**: el rango sigue el sexo de la ficha (ORD-036;
  > D-171.1, ORD-160 retirado).
  >
  > **Garantía de la base:** la copia la escribe
  > `a_service_order_freeze_patient_sex` en el instante de la emisión, sea
  > quien sea quien emite; `service_order_patient_sex_frozen_when_issued`
  > exige que la emitida la tenga y la que no lo es no; y
  > `service_order_guard_status` no deja reescribirla. Las emitidas antes de
  > esta regla se rellenaron al migrar
  > (`20261007223900_service_order_frozen_patient_sex`) con lo que decía la
  > ficha antes de la primera corrección de sexo posterior a la emisión
  > (`patient_change_history`, PA-026), y sin corrección, con el de hoy.

- **ORD-159** — La cabecera de la orden emitida, en el PDF (ORD-126) y en
  pantalla (ORD-150), DEBERÁ decir el **sexo congelado en la orden**
  (ORD-158), con la misma palabra que hasta ahora («—» si no se registró), y
  no el que tiene hoy la ficha. **Enmienda ORD-126 y ORD-150.**
  > Volver a generar el PDF después de corregir la ficha da la misma cabecera
  > que el papel que se entregó (D-163.2 lo decía en palabras mientras tanto).

- ~~ORD-160~~ — **Retirado por D-171.1 (resuelta por el autor el 07-10-2026:
  «solo cabecera»).** Decía que el rango (ORD-036) se eligiera con el sexo
  congelado en la orden. Se retiró porque una corrección de sexo casi siempre
  arregla un error de registro: el sexo verdadero siempre fue el corregido, y
  clasificar con el congelado aplicaría el rango del sexo equivocado (una
  hemoglobina de 12,5 g/dL saldría NORMAL con el de la mujer en un hombre,
  cuyo límite es 13). A diferencia de la edad (EN-221), que era verdad el día
  de la atención. **El rango y el crítico siguen eligiéndose con el sexo
  actual de la ficha**; la prueba de integración lo fija con una orden que
  congeló otro, con control positivo.

- **ORD-161** — CUANDO se emita una orden, el sistema DEBERÁ fijar en ella la
  **ficha que nombra** —la **vigente** de la ficha de su atención en ese
  instante (`service_order.chart_of_record_id`; la superviviente si estaba
  unificada)— y congelar el sexo **de esa ficha** (ORD-158); la cabecera del
  PDF (ORD-126) y la cola de pendientes con nombre (ORD-026) DEBERÁN nombrar
  esa ficha, y unificar o deshacer después NO DEBERÁ cambiarla. Un borrador
  olvidado (ORD-115) DEBERÁ nombrar la vigente de su atención. El rango de
  referencia y el crítico siguen eligiéndose con el sexo de la ficha de la
  atención (ORD-036, D-171.1).

  > **D-171.3** (recomendación de la revisión clínica de
  > `feat/f07-orden-sexo-congelado`, construida en
  > `fix/identidad-impresa-ficha-fusionada` y pendiente de que el autor la
  > confirme): una ficha absorbida ya no se corrige (PA-045), y su sexo bajo
  > el nombre de la vigente mezclaría dos fichas en un papel. **Se fija la
  > ficha y no se resuelve en vivo** por lo mismo que el 117 (CER-057): un
  > papel nunca junta el nombre de una ficha con el sexo de otra, tampoco si
  > se deshace la unificación. Con qué sexo se clasifica un resultado en esa
  > atención —el de la duplicada, que nadie corrige, o el de la vigente, que
  > sería el error si la unificación fue equivocada— es del autor (D-171.3).
  > **Garantía de la base** (`20261008000000_paper_chart_of_record`):
  > `a_service_order_freeze_patient_sex` escribe ficha y sexo al emitir;
  > `service_order_chart_of_record_when_issued` y `service_order_guard_status`.
  > **Enmendado por ORD-176 (D-171 §3, 11-10-2026):** el resultado se clasifica también con el sexo de la vigente.

## 19. Un examen, una prestación (D-179.1)

_Aceptada por el autor el 07-10-2026. Hasta aquí el nombre y el código del
tarifario se escribían en Exámenes, otra vez en Prestaciones y precios y otra
en la pestaña de cobro, y nada obligaba a que coincidieran._

- ~~ORD-162~~ — CUANDO se dé de alta un examen con `catalog:manage`, el
  sistema DEBERÁ crear en la misma transacción su prestación de cobro —con el
  código y el nombre del examen, su código del tarifario, la categoría y el
  IVA indicados y, si se indica, su precio en la lista particular vigente
  desde el día de hoy en Ecuador— y DEBERÁ dejar en la bitácora de facturación
  (`billable_service`) quién la creó, con qué categoría, IVA y precio; o, si se
  indica una prestación existente, atarlo a ella **sin reescribirla**: el
  examen toma su nombre y su código del tarifario. SI la categoría no existe o está desactivada, ENTONCES DEBERÁ
  rechazarlo con `EXAM_SERVICE_CATEGORY_NOT_FOUND`; SI el IVA no existe, con
  `EXAM_TAX_RATE_NOT_FOUND`; SI la clase de la categoría, o la de la
  prestación existente, no es el tipo del examen, con
  `EXAM_SERVICE_KIND_MISMATCH`; SI la prestación existente no existe o está
  desactivada, con `EXAM_SERVICE_NOT_FOUND`; SI ya cobra otro examen, con
  `EXAM_SERVICE_TAKEN`; SI ya hay una prestación con ese código, con
  `BILLABLE_SERVICE_CODE_DUPLICATE`; y SI la prestación es nueva y quien lo
  da de alta no tiene `billing:price-manage` en toda la clínica, con
  `SITE_SCOPE_DENIED` sin crear nada.
  > Clasificar una prestación —su categoría, su IVA (BI-005) y su precio— es
  > de facturación (D-049), como en Prestaciones y precios: con
  > `catalog:manage` solo, el examen se ata a una prestación que ya exista.
  > El IVA elegido queda **sin revisar** (D-A-006, BI-024), como el de la
  > semilla. *(Revisión clínica de la rama: la primera versión dejaba elegir
  > el IVA sin el permiso y reescribía el nombre de la prestación existente.)*
  > **Sustituido el 11-10-2026 por BI-280 (ADR-013).**
- ~~ORD-163~~ — El nombre y el código del tarifario de un examen DEBERÁN
  guardarse sólo en su prestación: el sistema DEBERÁ servirlos desde ella, y
  CUANDO se corrijan desde el examen DEBERÁ escribirlos en ella en la misma
  transacción. La **base** DEBERÁ exigir que todo examen tenga prestación
  (`billable_service_id NOT NULL`) y que ninguna prestación cobre dos
  exámenes (`exam_definition_one_per_service`).
  > Dos exámenes sobre una prestación tendrían el mismo nombre, que es el de
  > ella. Un perfil que la clínica factura junto es **un** examen con varias
  > determinaciones (ORD-105), no varios exámenes sobre una línea. Si la
  > clínica necesita otra cosa, D-181.
  > **Sustituido el 11-10-2026 por BI-284 (ADR-013).** El nombre y el código son los del servicio porque el examen **es** el servicio; `exam_definition` se eliminó y su extensión es `service_exam` (una por servicio).

## 20. El crítico que llega solo (D-187)

_Aceptada por el autor el 08-10-2026, paso 1 de dos. El canal es AU-054 a
AU-058; aquí, qué publica `orders` y qué hace la pantalla con ello._

- **ORD-164** — CUANDO se registre o corrija un informe, se empareje un
  resultado, se registre o edite el aviso de un valor crítico, o se cambie el
  plazo de aviso o el rol de guardia de la sede, el sistema
  DEBERÁ publicar, **después** de confirmada la escritura, el aviso
  `critical-results` con la sede de la orden, que exige `record:read` en esa
  sede para recibirse (AU-056).
  > Puede avisar de más —un informe sin críticos también lo publica— y nunca
  > de menos: el aviso sólo hace releer la cola, que es la que sabe si hay
  > algo. Publicado tras la escritura, porque un aviso de algo que se deshizo
  > haría releer una cola que no cambió, y uno anterior al `COMMIT`, releerla
  > antes de que cambie.
- **ORD-165** — MIENTRAS haya una sesión con `record:read`, la interfaz DEBERÁ
  mantener **un único** canal abierto —que se cierra al salir o al caducar la
  sesión—, y CUANDO llegue `critical-results` DEBERÁ volver a pedir la cola de
  críticos; SI la cola releída trae un valor que antes no estaba ENTONCES
  DEBERÁ avisar con un toast «Hay un valor crítico nuevo pendiente de
  avisar» que lleve a la cola, sin nombrar al paciente ni el valor; y la
  entrada «Órdenes y resultados» del menú DEBERÁ mostrar cuántos valores
  esperan aviso.
  > D-187 §4: sólo el crítico enseña algo; el resto refresca en silencio. El
  > toast no dice qué ni de quién porque una pantalla de mostrador la ve
  > cualquiera que pase; la cola, a un clic, sí.
  > **Enmendado por ORD-168 (D-205 §2, 10-10-2026):** el toast sale sólo a
  > la sesión a la que toca avisar (ORD-167) y nombra al paciente.
- **ORD-166** — MIENTRAS el canal esté abierto y su bus no esté sordo
  (AU-058), la interfaz NO DEBERÁ pedir la cola de críticos cada minuto:
  DEBERÁ releerla al llegar el plazo de aviso más próximo de sus filas
  (`noticeDueAt`), **medido con la hora del servidor** que traen los latidos,
  —y SI una fila sigue sin vencer pasado su plazo ENTONCES DEBERÁ releerla
  otra vez a los 15 segundos—, al recibir `resync` y, de respaldo, cada 5
  minutos; y MIENTRAS el canal esté caído o sordo, cada minuto, como antes de
  D-187. La interfaz DEBERÁ mantener **un único** canal por navegador, que
  comparte con sus otras pestañas.
  > Lo que el minuto refrescaba además del contenido es el tiempo: «lleva
  > 12 min» y, sobre todo, el paso a «Vencido», que cambia a quién se llama
  > (ORD-065). Releer en el instante del plazo conserva lo segundo al minuto;
  > lo primero, a los 5 minutos. Con el reloj del servidor porque el del PC
  > puede ir adelantado o atrasado, y el paso a «Vencido» no puede depender
  > de él; y un canal por navegador porque con HTTP/1.1 seis pestañas con su
  > propio flujo agotaban las seis conexiones al servidor y la séptima
  > petición —la de la cola, la de guardar una nota— no salía *(revisión
  > clínica de la rama, G2 y G3)*. Lo que cambia sólo con la hora —la sede
  > que cierra y pasa el aviso a la guardia (ORD-068)— se ve a los 5 minutos
  > como mucho: D-190.

---

## 21. El aviso de un crítico, a quien le toca (D-205 §2)

_Resuelta por el autor el 10-10-2026. Enmienda ORD-165 en el aviso emergente;
la cola y su cuenta en el menú siguen como están._

- **ORD-167** — Cada entrada de la cola de críticos DEBERÁ decir si el aviso
  toca **a la sesión que la lee** (`dueToRequester`): CUANDO el aviso toca al
  médico que pidió (`ORDERING_PRACTITIONER`) o al paciente (`PATIENT`), si
  quien lee es quien pidió la orden; CUANDO toca al rol de guardia
  (`ON_CALL_ROLE`), si quien lee tiene ese rol con una asignación vigente —sin
  revocar, de un rol activo y una cuenta activa— en la sede de la entrada o en
  todas; MIENTRAS falte la guardia que la escalada pide (`escalationMissing`),
  a **toda** sesión que lee la entrada; y en cualquier otro caso NO DEBERÁ
  marcarla. Para ORD-065 y ORD-068, la sede **tiene guardia** sólo SI alguien
  puede atenderla: una cuenta activa con el rol, activo y con `record:read`,
  asignado vigente en esa sede o en todas; SI no, la escalada DEBERÁ decir que
  falta, como si la sede no hubiera designado ninguna.
  > El destino es el de ORD-065 y ORD-068, calculado con el mismo instante que
  > el resto de la cola: cambia con el plazo vencido o la sede que cierra, y
  > la pantalla se entera al releer (ORD-166). **«Al paciente» no tiene
  > sesión**: lo llama quien pidió la orden —tras su autoaviso (ORD-146) es
  > quien sabe y debe avisar—. **Sin guardia, a todos** es provisional y
  > conservador: antes de D-205 el aviso salía a toda sesión con
  > `record:read`, y un crítico vencido que no le salta a nadie es el daño que
  > el art. 39 quiere evitar; lo confirma o cambia el autor en **D-208**. Un
  > rol de guardia que nadie tiene, o que no lee la cola, escalaba a nadie y
  > la cola decía «a la guardia» (revisión de la rama). Las revocaciones y
  > las cuentas inactivas se filtran en la consulta, como
  > `authoriserPermissions` de agenda.
- **ORD-168** — CUANDO la cola releída traiga un valor que **toca a esta
  sesión** (ORD-167) y antes no le tocaba, la interfaz DEBERÁ avisar con un
  toast, y SI la sesión tiene `patient:read` ENTONCES DEBERÁ nombrar al
  paciente —nombre completo— y la determinación, y llevar a la orden de ese
  valor; SI no tiene el permiso, o la ficha no se puede leer en 3 segundos,
  ENTONCES DEBERÁ avisar igual, sin nombre, y llevar a la cola. CUANDO lleguen varios a la
  vez, DEBERÁ ser un único aviso con cuántos son, que lleva a la cola. Una
  sesión a la que no le toca ningún valor NO DEBERÁ ver aviso alguno.
  > **Enmienda ORD-165** («sin nombrar al paciente ni el valor»): el aviso ya
  > no lo ve cualquiera que pase por un mostrador, sólo quien tiene que
  > avisar. Nombrarlo exige leer la ficha, y esa lectura deja su fila en la
  > bitácora (PA-022): es un acceso real. El valor no viaja en el aviso: está
  > en la orden, a un clic, junto al nombre.
  > **Enmendado por ORD-179 (D-207 §2, 11-10-2026):** la guardia nominal es la persona.
  > **Enmendado por ORD-180 (D-208 §4, 11-10-2026):** también en la primera lectura, sin repetir lo que la pestaña ya avisó.

---

## 22. Lo que el autor decidió el 10-10-2026 sobre informes, correcciones y críticos (D-223)

_D-168 §1 a §5, D-171 §3, D-207 §2 y D-208 §4: la recomendación aceptada en
todos los puntos (D-223). D-171 §3 y D-207 §2 están **por confirmar con un
clínico**; lo construido se cambia sin tocar datos._

- **ORD-170** — CUANDO se registre un informe que no corrige a otro (ORD-030)
  y alguno de sus valores sea de una determinación que ya tiene valor en un
  informe **vigente** de la misma orden —ni sustituido ni anulado—, el sistema
  DEBERÁ rechazar el informe entero con `RESULT_ALREADY_REPORTED`; cambiar un
  valor que ya está es la corrección de ese informe (ORD-050, ORD-119). Y
  CUANDO se registre la corrección de un informe, el sistema DEBERÁ rechazar
  igual la determinación que el informe sustituido no tenía y que tiene valor
  en otro informe vigente de la orden.
  > **D-168 §1.** El 95 transcrito como informe nuevo junto al 25 avisado
  > dejaba dos valores vigentes sin cadena de corrección, y el 95 no entraba
  > en la cola de correcciones (ORD-143). Una determinación que aún no tiene
  > valor sí entra en un segundo informe: es el segundo envío del laboratorio
  > (ORD-152). **Garantía de la base:**
  > `observation_result_one_standing_per_analyte` (disparador) rechaza el valor
  > de una determinación —por `analyte_display`, el nombre con que la cadena
  > de correcciones las empareja— que otro informe vigente de la orden ya
  > tiene, bajo el bloqueo de la orden para que dos envíos a la vez no pasen
  > los dos. **Enmienda ORD-152**, que deja de ser sólo de interfaz.
  > **Revisión clínica G2:** corregir el informe de la Hb añadiendo «glucosa
  > 95» esquivaba la regla; lo que el informe sustituido ya decía se reescribe
  > sin juzgarse (`20261024000005`).

- **ORD-171** — Una corrección de un valor avisado (ORD-143) DEBERÁ salir de
  la cola SÓLO CUANDO, sobre el valor vigente, exista un aviso hecho a **cada
  tipo de destinatario** que recibió de una versión anterior un aviso hecho
  que no fue autoaviso: al paciente o a su representante, si se avisó a uno
  de los dos; y a un profesional —el médico que pidió u otro—, con un aviso
  que no sea autoaviso, si se avisó a alguno. SI todos esos avisos anteriores
  fueron al médico que pidió el examen (por el tipo, o porque el destinatario
  lleva su nombre), ENTONCES su propio autoaviso de la corrección DEBERÁ
  cerrarla; y SI todos los avisos anteriores fueron autoavisos de una misma
  cuenta, ENTONCES la cierra un autoaviso de esa cuenta o cualquier aviso que
  no sea autoaviso, como en ORD-143. La cola de correcciones DEBERÁ decir que
  el aviso toca **al paciente** SÓLO MIENTRAS le falte el aviso al paciente o a
  su representante; si no, el destino es el de ORD-154 para el profesional.
  > **D-168 §2 y §5.** Con la paciente y la guardia avisadas del 25, la
  > guardia pudo pautar dextrosa: avisar a la hija no se lo cuenta. Y si sólo
  > el médico que pidió supo del 25 (la enfermera se lo dijo a él), su
  > constancia de la corrección basta: llamar al paciente sería una falsa
  > alarma sobre un valor que nunca oyó. **Enmienda ORD-143 y ORD-153**
  > («basta el paciente o su representante»), **y ORD-154** («al paciente …
  > cuando el médico que pidió ya anotó la corrección como autoaviso»): el
  > paciente que no oyó el 25 no recibe una llamada sobre el 95.

- **ORD-172** — Cada entrada de la cola de correcciones, y la marca de la
  corrección en la lectura del informe, DEBERÁN decir a qué tipos de
  destinatario les falta el aviso (paciente o representante, profesional) y
  **proponer** a quién avisar: el destinatario —tipo y nombre— del último
  aviso hecho de una versión anterior a uno de los tipos que faltan, el
  paciente o su representante primero.
  > **D-168 §2.** «La cola propone primero a quien recibió el aviso»: es a
  > quien hay que decirle que aquel valor no era cierto. La entrada no lleva
  > el nombre (ORD-024); la lectura del informe sí, y el diálogo del aviso lo
  > trae escrito.

- **ORD-173** — MIENTRAS a una corrección le falte el aviso al paciente o a
  su representante y esté **vencida** (ORD-154) o tenga sobre el valor
  vigente un intento sin respuesta al paciente o a su representante, cada
  entrada de la cola de correcciones
  DEBERÁ indicar que se escale a la guardia de la sede para **localizar al
  paciente**, con quién es la guardia —o que la sede no la designó—; y la
  indicación NO DEBERÁ cerrar la entrada.
  > **D-168 §3.** La corrección del 25 que no llega al paciente no puede
  > quedarse «Vencida» sin que nadie haga nada; la guardia lo busca, pero la
  > constancia que la cierra sigue siendo el aviso al paciente (ORD-171).
  > **Enmienda ORD-154**, que la dejaba en «al paciente» sin escalar.

- **ORD-174** — Para juzgar el **autoaviso** (ORD-147, ORD-155), un nombre
  DEBERÁ contarse como el de una persona CUANDO **todas las palabras** de esa
  persona —sin tratamiento inicial, mayúsculas, tildes ni puntuación, ORD-157—
  estén en el nombre escrito, aunque éste lleve más: es autoaviso el aviso
  cuyo destinatario contiene el nombre de la cuenta que lo registra, o el de
  quien llamó; y quien llamó es la propia cuenta cuando su nombre contiene el
  de la cuenta. El destinatario lleva el nombre del médico que pidió (ORD-146)
  SÓLO SI es un profesional con **las mismas palabras** (ORD-157), nunca por
  contención ni siendo un paciente o un familiar; y un aviso al paciente o a
  su representante DEBERÁ contar, para la corrección (ORD-171), como que el
  paciente oyó el valor aunque se juzgue autoaviso.
  > **D-168 §4.** «Carmen Salazar Pilco» para la cuenta «Carmen Salazar»
  > esquivaba el autoaviso por una palabra de más. Ante la duda el valor se
  > queda en la cola, que es el error seguro. Un nombre a medias («Dr.
  > Salazar») sigue sin contener el de la cuenta y no la nombra.
  > **Revisión clínica G1:** la contención aplicada al médico que pidió
  > cerraba correcciones —«Juan Carlos Pérez Andrade», paciente, contiene a la
  > cuenta «Juan Pérez»—: esa dirección cierra colas, y por eso sigue exacta y
  > sólo para profesionales.
  > **Enmienda ORD-147, ORD-155 y ORD-157** (que exigían las mismas palabras).

- **ORD-175** — CUANDO un aviso o un intento diga que llamó otra persona
  (ORD-148), el sistema DEBERÁ admitir quién llamó **elegido de las cuentas de
  la sede** —activas, con un rol vigente en la sede o en todas—, y entonces
  guardar la cuenta y su nombre —y SI es la cuenta del médico que pidió y el
  destinatario es «el médico que pidió», ENTONCES el aviso DEBERÁ juzgarse
  autoaviso—; o escrito, y entonces SI el nombre tiene
  menos de **dos palabras** sin el tratamiento inicial ENTONCES DEBERÁ
  rechazarlo con `CRITICAL_NOTICE_CALLER_INCOMPLETE`; SI la cuenta elegida no
  es de la sede, con `CRITICAL_NOTICE_CALLER_NOT_FOUND`. El sistema DEBERÁ
  servir, con `result:write`, las cuentas de la sede que se pueden elegir.
  > **D-168 §4.** «lab» o un solo apellido no nombran a nadie y servían para
  > juzgar el autoaviso con otra persona. **Enmienda ORD-148.** **Garantía de
  > la base:** `critical_result_notice.caller_id` apunta a `"user"`, y
  > `critical_result_notice_caller_named` sigue sin dejar un nombre vacío.

- **ORD-176** — MIENTRAS la ficha de la atención esté **unificada** en otra
  (`merged_into_id`), el sistema DEBERÁ clasificar los valores que se
  registren o corrijan en esa atención —rango de referencia y crítico,
  ORD-036— con el sexo de la ficha **vigente**; la edad sigue siendo la que
  congeló la atención (EN-221).
  > **D-171 §3**, por confirmar con un clínico. La duplicada ya no se corrige
  > (PA-045): si se registró con el sexo mal, sólo la vigente lo tiene bien.
  > Yerra si la unificación fue equivocada, y por eso deshacerla avisa de los
  > valores clasificados mientras tanto (PA de `patients`). **Enmienda
  > ORD-036 y ORD-161** («el sexo de la ficha de la atención»).

- **ORD-177** — DONDE la sede **exija el read-back**
  (`site_parameter.critical_read_back_required`, apagado de fábrica), el
  sistema DEBERÁ rechazar con `CRITICAL_READ_BACK_REQUIRED` el aviso hecho sin
  la confirmación, como en ORD-066; y MIENTRAS la sede no lo exija, DEBERÁ
  guardar el aviso hecho con o sin ella, diciendo si se confirmó.
  > **D-207 §2**, por confirmar con un clínico. La Joint Commission
  > (NPSG.02.03.01) deja a cada organización definir el procedimiento; un
  > paso obligatorio en cada llamada que la clínica no pidió es lo que hace
  > que se deje de registrar. **Enmienda ORD-066.** **Garantía de la base:**
  > `critical_result_notice_read_back` admite el aviso hecho sin confirmar, y
  > `trg_critical_result_notice_read_back_by_site` lo rechaza cuando la sede
  > del valor lo exige.

- **ORD-178** — El aviso de un valor crítico o de una corrección DEBERÁ poder
  registrarse **en un clic**, eligiendo a quién —el paciente o el médico que
  pidió, con su nombre ya escrito— y por qué medio —llamada, WhatsApp o en
  persona—, con quien registra como quien avisó y el instante de ahora; y el
  registro completo (otra persona, otro destinatario, otra hora, no contestó)
  DEBERÁ seguir a un clic de distancia. El sistema DEBERÁ admitir el medio
  `WHATSAPP`.
  > **D-207 §2.** El diálogo largo (`RecordNoticeDialog.vue`, 617 líneas)
  > preguntaba siete cosas por una llamada que ya ocurrió. **Enmienda
  > ORD-148** en el camino corto: «quién hizo la llamada» es quien registra,
  > porque es quien pulsa «Avisé a»; si fue otra persona, el registro
  > completo lo pregunta como antes.

- **ORD-179** — La sede DEBERÁ poder designar como guardia de críticos un
  **rol** o **una persona** (`critical_escalation_user_id`), nunca los dos; y
  CUANDO la escalada de ORD-065, ORD-068, ORD-154 u ORD-173 toque a la
  guardia, con una persona designada la entrada DEBERÁ nombrarla, y en la
  cola de críticos el aviso DEBERÁ tocarle a ella (`dueToRequester`, ORD-167); la sede **tiene
  guardia** sólo SI esa cuenta está activa y tiene `record:read` vigente en
  la sede o en todas.
  > **D-207 §2.** Joint Commission pide una escalada **nominal**; un rol que
  > tienen seis personas es un aviso que cada una cree que atiende otra.
  > **Enmienda ORD-063, ORD-065 y ORD-167.** **Garantía de la base:**
  > `site_parameter_one_escalation` no deja guardar rol y persona a la vez.

- **ORD-180** — CUANDO la **primera** lectura de la cola en una pestaña
  traiga valores que tocan a esta sesión (ORD-167), la interfaz DEBERÁ avisar
  de ellos como en ORD-168 —al abrir sesión o recargar—, salvo los que esta
  pestaña ya avisó, que DEBERÁ recordar mientras viva (`sessionStorage`); SI
  ese almacenamiento no está disponible, ENTONCES DEBERÁ avisar igual.
  > **D-208 §4.** El médico que entra después de llegar su crítico sólo veía
  > la cuenta del menú. Recordar lo avisado por pestaña evita repetirlo en
  > cada recarga; perder el recuerdo repite un aviso, que es el error seguro.
  > **Enmienda ORD-168** («nunca en la primera lectura»).

---

## 23. Corregir y emitir sobre lo que se vio (A1, REQ-175)

- **ORD-181** — CUANDO se corrija (ORD-096) o se emita (ORD-098) una orden en
  borrador, la petición DEBERÁ traer en `If-Match` la revisión de la orden
  que leyó quien la hace. SI es otra, el sistema DEBERÁ rechazarla con
  `RECORD_CHANGED` (412) sin escribir ni tomar número; SI falta, con
  `REVISION_REQUIRED` (428). Toda orden servida DEBERÁ traer su `revision`.
  > Lo mismo que PR-121: el laboratorio recibe lo que se emitió.
- **ORD-182** — CADA VEZ que se actualice una orden en borrador, la base
  DEBERÁ poner su `revision` en la anterior más uno, mande lo que mande quien
  escribe; la de una orden que ya no es borrador NO DEBERÁ cambiar.
- **ORD-183** — MIENTRAS el canal esté abierto y su bus no esté sordo
  (AU-058), la interfaz NO DEBERÁ pedir cada minuto la cola de órdenes
  pendientes, la de resultados sin orden ni la de correcciones avisadas:
  DEBERÁ releer la de pendientes al llegar `encounter` o `critical-results` de
  cualquiera de sus sedes, las otras dos al llegar `critical-results`, sin
  ningún aviso visible, al volver el canal y, de respaldo, cada 5 minutos
  —la de correcciones, cada minuto—;
  MIENTRAS el canal esté caído o sordo, cada minuto, como antes; MIENTRAS la
  pestaña esté oculta NO DEBERÁ pedir nada; y la búsqueda por una cédula
  completa NO DEBERÁ releerse sola (ORD-026).
  > Pedir, emitir, descartar o anular una orden publica `encounter` (EN-285);
  > transcribir o corregir un informe, emparejar un resultado y registrar un
  > aviso publican `critical-results` (ORD-164). Entre los dos cubren cada
  > escritura que mueve estas colas. El respaldo de 5 min es el de ORD-166:
  > lo que cambia sólo con la hora —la edad de una orden— se ve a esa cadencia.
  > Las correcciones no: una fila pasa a «Vencido» y su aviso escala sólo con
  > la hora (ORD-154), sin escritura que lo anuncie, así que conservan el
  > minuto (revisión clínica M1).

---

## 24. Pedir sin recorrer el catálogo (revisión del 26-10-2026)

- **ORD-184** — CUANDO se abra una orden nueva o un borrador, la pantalla
  DEBERÁ dejar el buscador de exámenes vacío y, con ratón, con el foco —salvo
  que quien la usa ya esté escribiendo en otro campo—; MIENTRAS el buscador
  esté vacío, DEBERÁ enseñar los exámenes comunes del tipo activo como accesos
  de un toque que marcan y desmarcan, y las secciones del tipo **plegadas**,
  cada una con su nombre, su cuenta y lo marcado en ella («BIOQUÍMICA · 25 ·
  2 marcados»), que se despliegan de una en una; MIENTRAS haya algo escrito,
  DEBERÁ enseñar sólo los exámenes que coinciden, sin plegar; y CUANDO se
  pulse Intro en el buscador, DEBERÁ marcar la coincidencia si es una sola,
  y NO DEBERÁ guardar la orden.
  > **Solo interfaz.** En el teléfono el foco no se pone: abriría el teclado
  > encima de la lista. Los comunes son, **provisionalmente (D-301)**, una
  > lista fija por código (`COMMON_EXAM_CODES`, en
  > `clinica-web/app/modules/encounter/orders.ts`): la API no publica lo más
  > pedido. Un código que el catálogo no tiene no se enseña. Desplegar una
  > sección pliega la que estaba abierta: dos abiertas vuelven a ser el
  > catálogo entero.
- **ORD-185** — Cada examen de la lista DEBERÁ ocupar **una línea**, con su
  casilla y su nombre; «Lo pedido (N)», con el nombre de cada examen marcado y
  su «Quitar», DEBERÁ quedar a la vista al recorrer las secciones; y junto a
  «Emitir», sin alto máximo ni desplazamiento propio, la pantalla DEBERÁ
  enseñar de cada examen pedido su muestra, su entrega, lo que devuelve
  (ORD-011, ORD-012) y su preparación **entera**, sin recortar.
  > **Solo interfaz.** Antes cada fila del catálogo traía muestra, entrega y
  > preparación en dos líneas más, y cien filas eran siete mil píxeles. La
  > preparación se sigue viendo antes de emitir **desde el editor** —es lo
  > que evita una segunda extracción (E7)—, pero sólo la de lo pedido.
  > «Emitir» en la fila de un borrador guardado (`OrdersPanel`,
  > `StaleDraftsPanel`) emite sin volver a enseñarla, como antes de esta
  > entrega: queda fuera de ORD-185. **Sustituye** la preparación
  > bajo cada examen de la lista (`fix/movil-clinica`). La preparación no va
  > en lo fijo: con un alto máximo se escondía la del cuarto examen pedido
  > (revisión clínica de la rama, G1).


- **ORD-186** _(solo interfaz)_ — El editor de la orden DEBERÁ buscar los
  exámenes en un desplegable a todo el ancho que, MIENTRAS no haya nada escrito,
  agrupe primero los sugeridos por la nota todavía sin decidir, luego los
  frecuentes del tipo y luego cada sección del catálogo; cada examen DEBERÁ
  mostrar su nombre, su código y una ✓ si ya está en la orden, y elegirlo
  —clic o Intro— DEBERÁ ponerlo o quitarlo. El catálogo completo DEBERÁ abrirse
  sólo desde «Ver catálogo», en un panel lateral con su buscador, sus secciones
  plegables y una casilla por examen. El tipo de la orden DEBERÁ elegirse con un
  grupo de botones de selección única. La página NO DEBERÁ enseñar los
  frecuentes como píldoras ni las secciones del catálogo.
  > **Solo interfaz.** **Sustituye** a ORD-184 en lo de los comunes y las
  > secciones plegadas en la página; el foco inicial en el buscador se conserva.

- **ORD-187** _(solo interfaz)_ — El editor DEBERÁ enseñar lo de la orden en
  **una sola tabla** «Exámenes de la orden (N)» con examen y código, muestra,
  entrega, preparación y acciones; las propuestas seguras del asistente del tipo
  activo —sin duda, con un solo examen del catálogo que no esté ya en una
  orden— DEBERÁN ser filas de esa tabla con «Sugerido», su frase al pasar, y
  «Descartar» y «Aceptar», y CUANDO haya alguna, encima, «N sugeridos por la
  nota» con «Aceptar los N»; esas mismas NO DEBERÁN repetirse en el bloque de
  propuesta. Bajo la tabla, un aviso «Preparación para la paciente» DEBERÁ
  juntar la preparación entera de cada examen pedido. «Emitir orden» DEBERÁ
  estar deshabilitado, diciendo por qué, MIENTRAS la tabla no tenga ningún
  examen pedido; «Descartar borrador» DEBERÁ rotularse igual que en la receta.
  > **Solo interfaz.** **Sustituye** a ORD-185 en «Lo pedido (N)» fijo y «Lo
  > pedido y su preparación»: la preparación entera sigue a la vista antes de
  > emitir (E7), ahora en el aviso. Aceptar sigue la ruta de AS-115.

- **ORD-188** _(solo interfaz; enmienda ORD-116 en la pantalla; D-304 §2,
  D-308)_ — CUANDO quien firma la orden pulse «Descartar borrador» —en el pie
  de su editor o en el menú de su fila— de un borrador guardado, o de una
  orden nueva con exámenes elegidos, la pantalla DEBERÁ pedir confirmación en
  un diálogo de alerta que diga la consecuencia, con el foco en «Cancelar» al
  abrirse, y descartarla sólo al confirmar; un borrador guardado, descartado,
  DEBERÁ seguir ofreciendo «Deshacer» (ORD-116). Una orden nueva sin ningún
  examen elegido se cierra sin preguntar: no hay nada que perder.
  > Deja sin efecto D-126 en este punto (D-308). El servidor no cambia:
  > ORD-116 sigue sin pedir motivo, y la confirmación es de la pantalla.

## 25. Sólo emite quien tiene el registro ACESS vigente (D-437 §1)

- **ORD-192** — CUANDO se emita una orden en borrador (ORD-098), SI el
  profesional que firma la orden (ORD-096, D-123) no tiene número de
  registro ACESS, no tiene su fecha de caducidad, o esa fecha es anterior al
  día de la emisión en Ecuador,
  ENTONCES el sistema DEBERÁ rechazarla con `ORDER_ISSUER_NOT_LICENSED` sin
  emitirla, sin darle número y sin escribir nada (REQ-041, ST-002, D-437 §1).

  > La regla de EN-029, PR-034 y CER-059, con código propio porque ningún
  > módulo importa a otro y el catálogo admite un código en una sola clase.
  > Componer, reescribir y descartar el borrador no la miran: no sale nada a
  > nombre del profesional hasta emitir. Corregir una orden emitida (ORD-118)
  > sí la mira, antes de anular nada (ORD-193, D-440).

## 26. Sólo corrige quien podrá volver a emitir (D-440)

- **ORD-193** — CUANDO quien firma una orden emitida la corrija (ORD-118), SI
  no tiene número de registro ACESS, no tiene su fecha de caducidad, o esa
  fecha es anterior al día de la corrección en Ecuador,
  ENTONCES el sistema DEBERÁ rechazarla con `ORDER_ISSUER_NOT_LICENSED` sin
  anular ningún examen, sin abrir borrador y sin escribir nada (D-440,
  ORD-192, REQ-041).

  > La misma regla de ORD-192, juzgada en la transacción de la corrección
  > sobre la orden ya bloqueada y con el reloj de la aplicación. Corregir sólo
  > sirve para volver a emitir: con el registro vencido, anular los exámenes y
  > abrir un borrador que nadie puede emitir deja al paciente peor que antes.
  > Anular un examen suelto (ORD-007) **no** la mira: queda para quien se
  > equivocó, con o sin registro.

- **ORD-194** _(solo interfaz)_ — CUANDO lo tecleado en el buscador de
  pacientes de la cola de órdenes sin resultado sea una `Cedula` ecuatoriana
  completa y válida —diez dígitos, provincia y dígito verificador—, la
  pantalla DEBERÁ ofrecer una sola opción, esa cédula, SIN listar fichas del
  registro, y elegirla DEBERÁ pedir la cola por la cédula (ORD-081, ORD-026),
  no por ninguna ficha; SI ninguna ficha vigente la lleva como cédula
  ecuatoriana ENTONCES DEBERÁ mostrar la frase de `RESULT_CHART_UNMATCHED`
  sin ofrecer registrar a nadie (ORD-080). Por nombre, por número de historia
  o por un documento incompleto, el buscador DEBERÁ seguir como en ORD-189.

  > D-346. El número completo del informe en papel ya identifica a una sola
  > ficha (D-066): dejar elegir entre la ecuatoriana y una colombiana con el
  > mismo número es dejar elegir a la persona equivocada. Diez dígitos que no
  > pasan el verificador no son una cédula ecuatoriana y se buscan como un
  > documento cualquiera. Cada elección es una búsqueda, con su fila en
  > `access_audit`, como elegir una ficha (ORD-189). La pantalla dice su
  > propia frase y no la del servidor: la de `RESULT_CHART_UNMATCHED` manda a
  > Pacientes «por otro documento antes de registrarla», y en este buscador
  > ese otro documento —una cédula extranjera con los mismos dígitos— vuelve
  > a ser la opción de la cédula. Aquí se busca por nombre o por historia.
  > Una cédula que encuentra ficha pero nada pendiente lo dice de esa cédula,
  > y recuerda que el «RN de…» o el documento extranjero se buscan por el
  > nombre: «ninguna orden está esperando» se leía como «ya llegó todo».

- **ORD-195** — La cola por la `Cedula` del informe en papel (ORD-081) DEBERÁ
  pedirse con `POST /orders/pending/by-cedula` y la cédula en el **cuerpo**,
  con los mismos filtros que la cola, el mismo permiso y la misma fila de
  bitácora (ORD-026); SI `GET /orders/pending` recibe `cedula` ENTONCES
  DEBERÁ rechazarla con `VALIDATION_FAILED`, sin leer ninguna ficha ni dejar
  rastro, y SI el cuerpo trae además `patientId` ENTONCES DEBERÁ rechazarse
  igual (ORD-189).

  > D-113 e. Una dirección la guardan proxies, el historial del navegador y
  > los HAR, y una cédula junto a «órdenes pendientes» es un dato de salud de
  > una persona con nombre (LOPDP). El registro de la API ya quitaba la parte
  > de la consulta; lo de fuera no se controla. Rechazarla por su nombre, y no
  > ignorarla, evita que un cliente viejo reciba la cola entera creyendo que
  > es la de esa persona.

---

## Códigos de error nuevos

Todos entran en `shared/domain/errors/error-catalogue.ts` con su prueba de
contrato —`code`, estado y mensaje—.

| Código | HTTP | Cuándo | Requisito |
| --- | --- | --- | --- |
| `ORDER_NOT_FOUND` | 404 | La orden no existe o es de una sede fuera del alcance. **El mismo para ambas** | ORD-009 |
| `ORDER_ENCOUNTER_NOT_FOUND` | 404 | La atención sobre la que se pide no existe o está fuera del alcance. **No es `ENCOUNTER_NOT_FOUND`**, que pertenece a `encounter`: ningún módulo importa de otro y dos clases con el mismo `code` rompen el catálogo. La frase sí es la misma | ORD-001, ORD-090 |
| `EXAM_NOT_ORDERABLE` | 422 | El ordenable no existe o está deshabilitado. Rechaza la orden **entera** | ORD-003 |
| `ORDER_ENCOUNTER_NOT_OPEN` | 409 | La atención ya no admite contenido clínico nuevo | ORD-005 |
| `ORDER_ITEM_NOT_PENDING` | 409 | Se intentó anular una línea ya completada o ya anulada, o corregir una orden sin ninguna línea viva, o registrar o editar el informe de una orden con todos sus exámenes anulados | ORD-008, ORD-118, ORD-124 |
| `REPORT_NOT_FOUND` | 404 | El informe no existe o es de una sede fuera del alcance | ORD-051 |
| `REPORT_ALREADY_CORRECTED` | 409 | Ese informe ya tiene una corrección. Lo arbitra el `UNIQUE` sobre `supersedes_id` | ORD-052 |
| `REPORT_NOT_CORRECTABLE` | 409 | Se intentó editar un informe anulado. Un parcial sí se edita desde ORD-119 | ORD-053, ORD-119 |
| `RESULT_ANALYTE_UNKNOWN` | 422 | El analito no está en el catálogo | ORD-042 |
| `RESULT_VALUE_TYPE_MISMATCH` | 422 | El valor no corresponde al tipo que el analito declara | ORD-032 |
| `RESULT_VALUE_NOT_ALLOWED` | 422 | El valor codificado no está en `allowed_values` | ORD-033 |
| `RESULT_FLAG_IS_DERIVED` | 422 | Se envió la bandera de anormalidad. **Se rechaza, no se ignora** | ORD-035 |
| `RESULT_CHART_UNMATCHED` | 404 | Ninguna ficha vigente lleva esa cédula **ecuatoriana**. **Y no se crea ninguna**: el mensaje manda buscar a la persona antes de registrarla, porque puede estar registrada con un documento extranjero | ORD-081 |
| `RESULT_NOT_FOUND` | 404 | El resultado no existe o es de una sede fuera del alcance. **El mismo para ambas**, y también para un identificador que no es un número: `observation_result.id` es un `bigint` autoincremental, el más fácil de recorrer del sistema | ORD-043 |
| `RESULT_ALREADY_MATCHED` | 409 | Ese resultado ya responde a una línea. Dos personas trabajando la misma cola es lo normal, y la que pierde no puede reapuntar una fila ya resuelta | ORD-043 |
| `ORDER_ITEM_NOT_MATCHABLE` | 422 | La línea no es de la orden en la que llegó el resultado, o está anulada. **Uno solo para las dos**: lo que hay que hacer es idéntico, elegir otra línea de esta orden | ORD-043 |
| `RESULT_NOT_CRITICAL` | 422 | Se intentó registrar el aviso de un resultado sin bandera crítica. La constancia de ORD-062 es la de un valor de alerta, y una sobre un valor normal llenaría la cola de seguridad de ruido. Sí se admite sobre el valor vigente que corrige uno avisado (ORD-144) | ORD-062, ORD-144 |
| `CRITICAL_NOTICE_TIME_INVALID` | 422 | El instante del aviso es futuro o anterior al resultado. Ninguno de los dos pudo ocurrir | ORD-062 |
| `REPORT_ISSUED_IN_FUTURE` | 422 | La fecha de emisión del laboratorio es futura | ORD-030 |
| `REPORT_CORRECTION_INCOMPLETE` | 422 | La corrección no trae todos los analitos del informe que sustituye | ORD-055 |
| `RESULT_SUPERSEDED` | 422 | Se intentó avisar de un valor cuyo informe ya fue corregido: se avisa el que lo sustituye | ORD-062 |
| `CRITICAL_READ_BACK_REQUIRED` | 422 | Un aviso hecho sin confirmar que quien lo recibió repitió el valor | ORD-066, ORD-120 |
| `CRITICAL_NOTICE_NOT_FOUND` | 404 | Se pidió editar o leer las versiones de un aviso que no es de ese resultado. Sólo después de encontrar el resultado en el alcance, así que no confirma nada de otra sede | ORD-120 |
| `CRITICAL_NOTICE_OF_ANOTHER_USER` | 403 | Se intentó editar un aviso que dio otra persona (D-133.1) | ORD-120 |
| `CRITICAL_NOTICE_NO_ANSWER_STAYS` | 409 | Se intentó pasar a «avisado» un «no contestó» editándolo: la llamada que contestan es un aviso nuevo (D-133.1) | ORD-120 |
| `CRITICAL_NOTICE_EDITED_CONCURRENTLY` | 409 | La edición se hizo sobre una versión del aviso que ya no es la vigente (`expectedEditedAt`) | ORD-120 |
| `ORDER_NOT_DRAFT` | 409 | Se intentó reescribir, emitir o descartar una orden que ya no está en borrador | ORD-096, ORD-098, ORD-099 |
| `ORDER_NOT_DISCARDED` | 409 | Se intentó recuperar una orden que no está descartada: ya se recuperó, o nunca se descartó | ORD-116 |
| `ORDER_NOT_ISSUED` | 409 | Se intentó registrar un informe, emparejar un resultado, anular una línea o corregir una orden que no se ha emitido | ORD-100, ORD-118 |
| `ORDER_OF_ANOTHER_PRACTITIONER` | 403 | Corregir una orden emitida que firma otro profesional: el borrador nuevo saldría a nombre de quien corrige. **Distinto de `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER`** porque la salida difiere: aquí se pueden anular sus exámenes (ORD-007) y pedirlos en una orden propia | ORD-118 |
| `EXAM_FASTING_HOURS_INVALID` | 422 | Horas de ayuno sin «Pide ayuno», o fuera de 1 a 24. Lo arbitran `exam_definition_fasting_hours_needs_fasting` y `exam_definition_fasting_hours_range`; el campo es `fastingHours` | ORD-129 |
| `ORDER_ITEM_HAS_RESULTS` | 409 | Se intentó anular un examen que ya tiene algún resultado, o corregir una orden cuyos exámenes pendientes tienen todos alguno: se edita el informe o se pide de nuevo | ORD-131 |
| `EXAM_DEFINITION_NOT_FOUND` | 404 | El examen no existe | ORD-103 |
| `EXAM_CODE_DUPLICATE` | 409 | Otro examen ya lleva ese código. Lo arbitra `exam_definition_code_unique` | ORD-103 |
| `ANALYTE_NOT_FOUND` | 404 | El analito no existe o está desactivado | ORD-105, ORD-106 |
| `ANALYTE_CODE_DUPLICATE` | 409 | Otro analito ya lleva ese código. Lo arbitra `analyte_definition_code_unique` | ORD-104 |
| `ANALYTE_DEFINITION_INVALID` | 422 | Unidad, decimales o valores admitidos que no casan con el tipo de valor | ORD-104 |
| `REFERENCE_RANGE_INVALID` | 422 | Límites o edades al revés, un rango numérico o crítico sobre un analito que no es numérico, o una banda crítica que entra en la de referencia | ORD-106, ORD-112 |
| `REFERENCE_RANGE_OVERLAP` | 422 | Dos rangos igual de específicos que cubren al mismo paciente | ORD-107 |
| `EXAM_SERVICE_KIND_MISMATCH` | 422 | La prestación de cobro es de otra clase que el tipo del examen | ORD-108, ORD-109 |
| `EXAM_SERVICE_NOT_FOUND` | 404 | La prestación de cobro no existe o está desactivada | ORD-108, ORD-162 |
| `EXAM_SERVICE_TAKEN` | 409 | La prestación elegida ya cobra otro examen. Lo arbitra `exam_definition_one_per_service` | ORD-162, ORD-163 |
| `EXAM_SERVICE_CATEGORY_NOT_FOUND` | 422 | La categoría del cobro no existe o está desactivada | ORD-162 |
| `EXAM_TAX_RATE_NOT_FOUND` | 422 | El IVA del cobro no existe | ORD-162 |
| `ANALYTE_NAME_DUPLICATE` | 409 | Otra determinación activa ya lleva ese nombre. Lo arbitra `analyte_definition_active_name_unique` | ORD-104 |
| `ANALYTE_HAS_RESULTS` | 409 | Renombrar, cambiar el tipo o la unidad de una determinación con resultados | ORD-110 |
| `ANALYTE_UNIT_WITH_RANGES` | 409 | Cambiar la unidad mientras tiene rangos escritos en la vieja | ORD-106 |
| `EXAM_HAS_OPEN_ORDERS` | 409 | Cambiar las determinaciones de un examen con órdenes esperando resultado | ORD-110 |
| `ORDER_DRAFT_OF_ANOTHER_PRACTITIONER` | 403 | Corregir, emitir o descartar el borrador que firma otro profesional | ORD-096, D-123 |
| `ORDER_ISSUER_NOT_LICENSED` | 403 | Quien emite **o corrige** la orden no tiene registro ACESS vigente ese día: sin número, sin caducidad o vencido. **Distinto de `PRACTITIONER_NOT_LICENSED`, `PRESCRIBER_NOT_LICENSED` y `CERTIFIER_NOT_LICENSED`**, de otros módulos | ORD-192, ORD-193 |
| `EXAM_CATEGORY_MISMATCH` | 422 | Un examen de la orden no es del tipo de la orden. Rechaza la orden **entera**, como ORD-003 | ORD-097 |
| `RESULT_ALREADY_REPORTED` | 409 | Un informe que no corrige a otro trae una determinación que ya tiene valor en un informe vigente de la orden: se usa la corrección del informe vigente. Lo arbitra también `observation_result_one_standing_per_analyte` | ORD-170 |
| `CRITICAL_NOTICE_CALLER_INCOMPLETE` | 422 | Quien llamó, escrito, tiene menos de dos palabras sin el tratamiento: no nombra a nadie | ORD-175 |
| `CRITICAL_NOTICE_CALLER_NOT_FOUND` | 422 | La cuenta elegida como quien llamó no existe, está inactiva o no tiene rol en la sede del valor | ORD-175 |

Se **reutilizan**, no se crean: `CATALOG_CONCEPT_NOT_FOUND` y
`CATALOG_CONCEPT_NOT_IN_FORCE` de `shared/domain/errors`, que existen
precisamente para que más de un módulo pueda responderlos con el mismo `code`.

---

## Notas de esquema

**Trece** filas. Ninguna es una migración correctiva: la base está en fase
`development`, así que el bucle es editar el SQL y `pnpm db:reset`.

| Qué falta | Dónde | Requisito |
| --- | --- | --- |
| ~~Número de orden consecutivo~~ — construido: `document_counter` + disparador. **A.M. 00002393 art. 43** | `service_order` | ORD-006 |
| ~~**Constancia del aviso de un valor crítico**~~ — construido: `critical_result_notice`, sin borrado ni cambio de origen por disparador; se edita con sello (`edited_by_id`, `edited_at`) y su versión anterior va a `record_version` (`20261005060400_critical_notice_edit_in_place`). **A.M. 00002393 art. 39** | tabla nueva | ORD-062, ORD-064, ORD-120 |
| Adjunto del PDF del laboratorio, indexado por paciente, fecha y laboratorio | tabla nueva | ORD-070 |
| **`analyte_definition_id`**, para que el resultado apunte a su definición y no a un texto | `observation_result` | ORD-031 |
| Valor `ABNORMAL` en el enum, para la anormalidad cualitativa que no es alta ni baja | `abnormal_flag` | ORD-038 |
| `concept_id` del tarifario, para no pedir dos identificadores por línea | `exam_definition` | ORD-004 |
| ~~Quién anuló una línea~~ — construido: `cancelled_by_id` con `service_order_item_cancel_states_who` (`NOT VALID` para las anuladas antes, nunca se valida) y `service_order_item_cancelled_by_only_when_cancelled` (`20261005060600_service_order_item_cancelled_by`) | `service_order_item` | ORD-007, ORD-118 |
| Motivo de anulación de una línea | `service_order_item` | ORD-007 |
| ~~Plazo y escalado de la política de críticos~~ — construido: `critical_notice_within_minutes` (60 de fábrica), `critical_escalation_role_id`. **Fuera de horario se deduce del horario de los profesionales de la sede** (ORD-068): no hay horario de sede propio | `site_parameter` | ORD-063, ORD-065, ORD-068 |
| ~~Responsable y plazo de la cola sin orden~~ — construido: `unmatched_result_owner_role_id`, `unmatched_result_deadline_hours` (D-050 §4) | `site_parameter` | ORD-046 |
| **Resolución sin emparejar** de un resultado sin orden: **`resolved_at`, `resolved_by_id`, `resolution_reason`**. Sin ellas, el resultado que no es de nadie de aquí no puede salir de la cola —y una bandera sin autor ni motivo la vaciaría destruyendo la constancia de que se trabajó—. Las mismas columnas permitirían **deshacer** un emparejamiento equivocado | `observation_result` | ORD-041, ORD-044, ORD-045 |
| `CHECK` de que `order_item_id` pertenece a la **misma orden** que el informe de la fila. Sin él, emparejar contra la línea de otra orden cerraría una línea con la sangre de otra persona, y la única garantía es la negativa dentro de la transacción | `observation_result` | ORD-043 |
| Laboratorio que ejecutó **este** informe, que puede no ser el del catálogo | `diagnostic_report` | ORD-070 |
| `CHECK` de que `supersedes_id` apunta a un informe de la **misma** orden | `diagnostic_report` | ORD-050 |

---

## Rutas

Todas bajo `/api/v1`. Alcance por **sede**, declarado `'query'` porque la sede no
está en la URL: se toma de la atención y el manejador estrecha con el alcance
resuelto de quien llama.

| Método | Ruta | Permiso | Requisitos |
| --- | --- | --- | --- |
| `POST` | `/encounters/:encounterId/orders` | `record:write` | ORD-001 a ORD-005, ORD-095, ORD-097 |
| `PUT` | `/orders/:orderId` | `record:write` | ORD-096, ORD-097 |
| `POST` | `/orders/:orderId/issue` | `record:write` | ORD-006, ORD-098 |
| `POST` | `/orders/:orderId/discard` | `record:write` | ORD-099, ORD-116 |
| `POST` | `/orders/:orderId/restore` | `record:write` | ORD-116 *(sólo una descartada, y sólo quien la firma)* |
| `GET` | `/encounters/:encounterId/orders` | `record:read` | ORD-002, ORD-009 |
| `GET` | `/orders/:orderId` | `record:read` | ORD-009 |
| `POST` | `/orders/:orderId/items/:itemId/cancel` | `record:write` | ORD-007, ORD-008, ORD-117 |
| `POST` | `/orders/:orderId/correct` | `record:write` | ORD-118 *(sólo una emitida, y sólo quien la firma; devuelve `{ cancelled, draft }`)* |
| `GET` | `/orders/pending` | `record:read` | ORD-020 a ORD-026, ORD-092, ORD-189, ORD-195 |
| `POST` | `/orders/pending/by-cedula` | `record:read` | ORD-026, ORD-081, ORD-195 |
| `POST` | `/orders/:orderId/reports` | `result:write` | ORD-030 a ORD-042, ORD-094 |
| `GET` | `/orders/:orderId/reports` | `record:read` | ORD-051, ORD-091 |
| `POST` | `/orders/reports/:reportId/correct` | `result:write` | ORD-050 a ORD-055, ORD-119 |
| `GET` | `/orders/reports/:reportId/analytes` | `record:read` | ORD-149 |
| `GET` | `/orders/results/unmatched` | `record:read` | ORD-040, ORD-041, ORD-046, ORD-092 |
| `POST` | `/orders/results/:resultId/match` | `result:write` | ORD-041, ORD-043, ORD-091 |
| `GET` | `/orders/results/critical` | `record:read` | ORD-060, ORD-061, ORD-065, ORD-092 |
| `GET` | `/orders/results/corrections` | `record:read` | ORD-143, ORD-092 |
| `POST` | `/orders/results/:resultId/notices` | `result:write` | ORD-062, ORD-091 |
| `PUT` | `/orders/results/:resultId/notices/:noticeId` | `result:write` | ORD-120 *(el aviso entero y `expectedEditedAt`; sin `notifiedAt` conserva la hora; sólo quien lo dio)* |
| `GET` | `/orders/results/:resultId/notices/:noticeId/versions` | `record:read` | ORD-120 |
| `GET` | `/exams` | `catalog:read` | ORD-010 a ORD-012, ORD-101 |
| `GET` | `/exam-catalogue/exams` | `catalog:manage` | ORD-103 (activos e inactivos, con estructura, rangos y prestación) |
| `GET` | `/exam-catalogue/exams/:examId` | `catalog:manage` | ORD-103 |
| `POST` | `/exam-catalogue/exams` | `catalog:manage` | ORD-103, ORD-108, ORD-111 |
| `PATCH` | `/exam-catalogue/exams/:examId` | `catalog:manage` | ORD-103, ORD-108, ORD-109, ORD-111 |
| `PUT` | `/exam-catalogue/exams/:examId/analytes` | `catalog:manage` | ORD-105, ORD-111 |
| `GET` | `/exam-catalogue/analytes` | `catalog:manage` | ORD-104 |
| `POST` | `/exam-catalogue/analytes` | `catalog:manage` | ORD-104, ORD-111 |
| `PATCH` | `/exam-catalogue/analytes/:analyteId` | `catalog:manage` | ORD-104, ORD-111 |
| `PUT` | `/exam-catalogue/analytes/:analyteId/ranges` | `catalog:manage` | ORD-106, ORD-107, ORD-111, ORD-112, ORD-113 |
| `GET` | `/exam-catalogue/analytes/:analyteId/ranges/history` | `catalog:manage` | ORD-114 |
| `GET` | `/orders/drafts/stale` | `record:read` | ORD-115 |
| `GET` | `/orders/results/:resultId/notice-callers` | `result:write` | ORD-175 *(cuentas activas con rol vigente en la sede del valor o en todas: id y nombre)* |

**`POST /orders/results/:resultId/match` lleva `result:write` y no
`record:read`**: leer la cola es una lectura, pero emparejar ESCRIBE el
expediente y puede cerrar una línea de la cola de pendientes. Y no lleva
`record:write` por el mismo argumento de ORD-094: emparejar no es diagnosticar.
Su `:resultId` **no es un UUID** —`observation_result.id` es un `bigint`— y
viaja como cadena de punta a punta para que ningún analizador de JSON tenga que
conservar diecinueve dígitos.

**Lo que NO hay, y la ausencia es el requisito:** ninguna ruta crea, busca ni
modifica un paciente (ORD-080); ninguna ruta edita un valor ya registrado
(ORD-050); ninguna ruta acepta un importe (ORD-002); y **ninguna ruta descarta
un resultado ni deshace un emparejamiento** (ORD-044, ORD-045), porque no hay
columnas donde registrar quién lo decidió y por qué.

---

## Niveles de prueba

| Requisitos | Nivel | Por qué |
| --- | --- | --- |
| ORD-036, ORD-112 | Unitario e integración | La resolución lado a lado y la banda crítica son puras; que la bandera que **aterriza en la fila** sale de ellas, con los rangos vigentes y nunca de una fila cerrada (ORD-114), se prueba registrando informes contra PostgreSQL, con control positivo. |
| ORD-114, ORD-122 | Unitario e integración | Que la corrección clasifique con los límites congelados es una regla pura; que la fila los guarde y que la base rechace una bandera que los contradiga se prueba contra PostgreSQL, con control positivo. El relleno se prueba sobre una copia de la base del autor y sobre resultados registrados con el código anterior. |
| ORD-113 | Integración | Que una fila de rango no se borra ni se reescribe lo garantiza un disparador: se prueba contra la base, con control positivo (cerrar la vigencia entra; borrar y reescribir no). |
| ORD-036, ORD-038, ORD-039 | Unitario | Son políticas puras: rango aplicable, bandera y completitud. Se prueban sin base, con los rangos reales de la siembra. |
| ORD-021, ORD-022 | Unitario | El envejecimiento es aritmética de fechas clínicas; el huso se prueba fijando la zona de la sesión. |
| ORD-032, ORD-033 | Unitario | La coherencia entre el tipo del analito y el valor enviado es una regla de dominio. |
| ORD-002, ORD-007, ORD-039 | Integración | `trg_service_order_item_pending` y el índice parcial son garantías de la base: se prueban contra PostgreSQL. Quién anuló, también: la línea anulada sin quién, el quién en una línea no anulada, el que se reescribe y el de una línea que nace se rechazan, con control positivo; y por el servicio, que lo escribe la sesión con su fila en la bitácora. |
| ORD-050, ORD-052 | Integración | El `UNIQUE` sobre `supersedes_id` lo arbitra la base. |
| ORD-043 | Integración | No hay `CHECK` que ate `order_item_id` a la orden del informe, así que la negativa vive en la transacción que escribe: un doble que confirme que se llamó bien al adaptador no demuestra nada sobre la fila que aterriza. Y la reevaluación de ORD-039 sólo se ve en `pending_items`. |
| ORD-004 | Integración | La vigencia se evalúa con `daterange @>` sobre una columna generada, que Prisma no puede expresar. |
| ORD-081, ORD-093 | Integración | El alcance de ficha sigue el enlace de fusión, que solo existe en la base. |
| ORD-062, ORD-064 | Integración | La constancia sale de la cola por una consulta y no se borra ni cambia de origen por un disparador: las dos cosas son de la base, con control positivo (el `INSERT` y la edición con sello entran; el `UPDATE` sin sello, el que cambia el origen y el `DELETE`, no). |
| ORD-121 | Integración | Contra la base: el borrador no tiene copia y la emitida sí, con el principal primero, y no se reescribe; con exámenes vivos el diagnóstico se reordena, se edita y se quita —con el motivo, porque el laboratorio tiene el papel— y la orden y su documento siguen diciendo lo que imprimieron, con control positivo; un diagnóstico registrado después no entra en la emitida y sí en la siguiente. |
| ORD-120 | Integración | Contra la base: la edición con sello archiva la versión anterior y la sin sello, la de origen y la que quita el read-back se rechazan, con control positivo; por el servicio, la edición cambia lo dicho y no quién avisó, la versión se lee con el mismo mapeo, la cola vuelve a abrirse con el aviso que pasa a «no contestó»; otra cuenta no edita, el «no contestó» no pasa a avisado, y la versión que no es la vigente se rechaza, cada una con control positivo; de dos ediciones simultáneas sobre la misma versión gana una y la otra recibe el 409, y dos seguidas en el mismo instante llevan sellos distintos. Por HTTP, la ruta, el 409 de la versión, el 422 sin versión y su 404. |
| ORD-143 a ORD-149 | Unitario e integración | La regla de la corrección avisada, el autoaviso por nombre y el destino son puros; que la cola, el plazo desde la corrección y el cierre salgan de las filas que aterrizan —con el autoaviso y el aviso al médico que pidió—, que el nombre vacío de quien llamó se rechace y que la corrección admita una determinación retirada, contra PostgreSQL con control positivo. |
| ORD-046, ORD-065 | Integración y unitario | El plazo es aritmética pura con el reloj inyectado; de dónde sale —el parámetro de la sede o su ausencia— se prueba contra la base. |
| ORD-026 | Integración | El nombre viaja o no según el filtro, y se prueba con dos fichas reales. |
| ORD-090, ORD-094 | Integración | `route-authorisation.spec` recorre las rutas que NestJS registró de verdad. |
| ORD-116 | Integración y unitario | Que la vuelta `DISCARDED → DRAFT` limpie quién y cuándo y no mueva nada más lo garantiza un disparador: se prueba contra la base, con control positivo; recuperar devuelve las mismas líneas, y lo no descartado responde `ORDER_NOT_DISCARDED`. Que sólo quien firma recupera, con el servicio. |
| ORD-117 | Interfaz | Anular una línea abre una confirmación con la consecuencia; cancelar no llama al servidor, confirmar sí. |
| ORD-118 | Integración y unitario | Contra la base: corregir anula las líneas vivas con quién las anuló y deja las dos filas de bitácora, deja la resultada como estaba y abre el borrador con los mismos exámenes, tipo, prioridad e indicación; **un fallo forzado al escribir el borrador deja todas las líneas vivas**, con control positivo; atención cerrada, borrador y orden sin líneas vivas no corrigen. Que sólo quien firma corrige, con el servicio. |
| ORD-119 | Integración y unitario | Contra la base: editar un parcial añadiendo lo que faltaba deja la versión nueva `FINAL`, el parcial legible y sustituido, y la línea `COMPLETED`, con control positivo (antes de editar, `PARTIAL` y la línea pendiente); cambiar un valor que ya decía la deja `CORRECTED`; un parcial editado que sigue incompleto queda `PARTIAL` con el anterior sustituido, y completarlo cambiando la conclusión lo deja `CORRECTED`, con control positivo. Unitario del estado de la versión (valor, unidad, bandera, conclusión, incompleto) y de la lista cerrada de `isCorrectable`. |
| ORD-129 | Integración y unitario | Las dos restricciones de las horas, contra la base con control positivo; la línea destacada, unitaria sobre el compositor del PDF. |
| ORD-131 | Integración | Que una línea con resultados no pase a anulada lo garantiza un disparador: se prueba contra la base con control positivo, y por el servicio la anulación y la corrección. |
| ORD-132 | Unitario | La elección del umbral es pura: se prueba con los rangos de un recién nacido y una edad estimada. |
| ORD-170, ORD-177, ORD-179 | Integración | Las tres tienen garantía de la base —el disparador del analito repetido bajo el bloqueo de la orden, el read-back que exige la sede y la guardia de uno solo—: contra PostgreSQL, por `INSERT`/`UPDATE` directo y por el servicio, con control positivo. |
| ORD-171 a ORD-174 | Unitario e integración | El cierre por tipo, la propuesta, la escalada y la contención son funciones puras; que la cola los aplique a filas reales, con el reloj inyectado, contra la base. |
| ORD-175, ORD-176 | Integración | La cuenta de la sede y el sexo de la vigente salen de la base (`user_role`, `merged_into_id`). |
| ORD-188 | Interfaz | Componente en la web: «Descartar borrador» del pie con un borrador guardado y el del menú de la fila abren la confirmación con el foco en «Cancelar»; cancelar no llama a la API; confirmar descarta y ofrece «Deshacer»; la orden nueva vacía se cierra sin diálogo. Recorridos F-05 que descartan, ajustados. |
| ORD-186, ORD-187 | Interfaz | Desplegable con grupos, catálogo en panel lateral, una sola tabla con sugeridos y pedidos, aviso de preparación y «Emitir orden» con su porqué: pruebas del componente y el recorrido `f05-ordenes-y-receta`. |
| ORD-184, ORD-185 | Interfaz | Foco, comunes, secciones plegadas, Intro, filas de una línea, lo pedido fijo y la preparación junto a «Emitir» son de la pantalla: pruebas del componente y el recorrido `f05-ordenes-y-receta`, que mide lo fijo bajo la banda y la preparación entera a la vista al emitir. |
| ORD-178, ORD-180 | Interfaz | El aviso en un clic y el toast de la primera lectura son de la pantalla; el medio `WHATSAPP` se prueba además contra la base. |
| ORD-192 | Unitario e integración | La regla es pura y se prueba con el reloj derivado (sin número, en blanco, sin caducidad, vencido ayer; vigente hasta su último día a las 23:30 de Guayaquil); por HTTP, sin caducidad responde 403 y la orden sigue en borrador sin número, con control positivo. |
| ORD-193 | Integración | Contra la base, con el servicio: vencido ayer, número en blanco y sin caducidad rechazan la corrección y no cambian ni las líneas anuladas ni las órdenes de la atención (contadas antes y después); caduca hoy en Guayaquil, corrige (control positivo). Anular un examen suelto (ORD-007) con el registro vencido sigue anulando. |
| ORD-195 | Integración | Por HTTP: `GET /orders/pending?cedula=` da 422 en `cedula` sin fila en `access_audit`; `POST /orders/pending/by-cedula` trae a la paciente con su nombre y deja una fila (control positivo); con `patientId` en el cuerpo, 422; una cédula que ninguna ficha ecuatoriana lleva, 404 sin crear ninguna. La tabla de permisos la incluye. |
| ORD-194 | Interfaz | Componente: con la cédula ecuatoriana válida el buscador no pide el registro y ofrece una sola opción; diez dígitos con verificador malo, prefijo o apellido buscan como antes; la cola pide `cedula`, no `patientId`, y enseña `RESULT_CHART_UNMATCHED` sin registrar. Recorrido `f07-informe-papel` con una ficha `ECU` y otra `COL` del mismo número. |
| Todos los códigos de error | Unitario | Contrato: `code`, categoría y mensaje. |

---

## Preguntas abiertas

> **Resuelto — D-111 (01-10-2026):** 60 minutos de fábrica, escalado al rol de
> guardia de la sede, fuera de horario a la guardia o al paciente, «read-back»
> obligatorio, intentos sin respuesta registrados. Ver ORD-063 y ORD-065 a ORD-068.

> **[NECESITA ACLARACIÓN — ORD-094]** ¿Qué rol trae `result:write` de fábrica?
> El permiso se declara en el catálogo y **ningún rol lo lleva** hasta que la
> clínica lo conceda, que es lo correcto mientras no se sepa quién teclea los
> informes. **Recomendación:** `ENFERMERIA` y `ADMIN` en una clínica sin
> laboratorio propio; un rol `LABORATORIO` propio si algún día lo hay.

> **[NECESITA ACLARACIÓN — ORD-020]** ¿Quién es el **dueño** de la cola de
> pendientes? (La de resultados **sin orden** ya lo tiene: ORD-046, D-050 §4.) El requisito dice «con dueño y plazo» y hoy solo hay plazo. Una
> cola que es de todos no es de nadie. **Recomendación:** el profesional que
> emitió la orden, con vista de sede para quien coordine. Necesita decisión antes
> de que la cola se pueda «asignar».

---

## Documentos relacionados

- `../../../../clinica-docs/FLUJO-DE-LA-ATENCION.md` §7 ter y §7 quater.
- `../../../../clinica-docs/DECISIONES-TOMADAS-POR-EL-AGENTE.md` D-A-012.
- `../encounter/SPEC.md` — la atención de la que cuelga toda orden.
- `../billing/SPEC.md` — el cargo de la línea, que este módulo no escribe.

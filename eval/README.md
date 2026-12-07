# Arnés de evaluación del asistente

Mide lo que el asistente propone antes de encenderlo (`PLAN-ASISTENTE-IA.md`
§5 y §7 A6) y compara los tres proveedores sobre los mismos casos para
confirmar o cambiar el principal (**D-239 §5**). Corre **fuera del verify**:
no lo ejecutan `pnpm verify` ni `pnpm test`, sólo `pnpm typecheck` lo compila.

## Reglas

- **Ningún dato real.** Sólo casos inventados (`casos/*.json`, cada uno con
  `"origin": "invented"`) o públicos: CodiEsp. El cargador detiene la corrida
  ante cualquier otro origen antes de construir una llamada (EV-1). Nunca se
  añade un caso sacado de una base, un volcado o una historia.
- **Una sola puerta** del texto de un caso al tipo `PseudonymizedText`:
  `case-text.ts` (EV-2). Una prueba recorre `eval/` y falla con cualquier
  otra conversión.
- **Las claves nunca se commitean.** Viven en el `.env` del worktree (que git
  ignora). Sin `ASSISTANT_ALLOW_REMOTE=true` no se construye ningún proveedor
  y no sale ninguna petición (EV-3).
- **Techo de gasto:** el menor entre `ASSISTANT_MONTHLY_SPEND_CEILING_USD` y
  **100 USD al mes** (D-241 §1). Se mira antes de cada intento con su peor
  caso, con la misma lógica de la aplicación (AS-017), contra el registro de
  intentos de todas las corridas del mes. Hay **uno por máquina**, fuera de
  los repositorios (`~/.clinica-eval/gasto/`, o `EVAL_LEDGER_DIR`), y no lleva
  texto. Así lo comparten este worktree, el de D1 y `main`, y sobrevive a
  `git worktree remove`. Si un intento no cabe, la corrida se detiene y el
  informe recoge lo medido (EV-4). También se detiene si un intento no queda
  en el registro o si falla algo que no es del proveedor. La corrida falsa
  lleva su propio registro (`falso/`).
- **CodiEsp se reconoce por su contenido**, no por el nombre de sus archivos.
  La SHA-256 de los dos TSV está fijada en `cases.ts`, y una carpeta distinta
  detiene la corrida.

## Cómo se corre

```bash
pnpm eval:test                 # pruebas del arnés (con el proveedor falso, sin red)
pnpm eval -- --falso           # corrida completa simulada: prueba el arnés, no mide a nadie
pnpm eval -- --ayuda           # todas las opciones
```

**Corrida real (la hace el autor).** En el `.env` del worktree:
`ASSISTANT_ALLOW_REMOTE=true`, `ASSISTANT_GEMINI_API_KEY`,
`ASSISTANT_ANTHROPIC_API_KEY`, `ASSISTANT_OPENAI_API_KEY` y
`ASSISTANT_MONTHLY_SPEND_CEILING_USD=100`. Después, primero la estimación y
luego la corrida:

```bash
pnpm eval -- --codiesp /Users/pjimenez/Documents/Personal/TESIS/PROYECTO/analisis/crudos/codiesp/train_dev --estimar
```

```bash
pnpm eval -- --codiesp /Users/pjimenez/Documents/Personal/TESIS/PROYECTO/analisis/crudos/codiesp/train_dev --etiqueta proveedores
```

Con las tres tareas, 200 frases de CodiEsp y los sets propios son unas 1 700
llamadas (más los reintentos) y un peor caso de unos pocos dólares; `--estimar`
da la cifra exacta antes de gastar. Una clave **gratuita** de Gemini permite
al proveedor usar las peticiones (D-241 §10): con casos inventados y públicos
no hay dato personal en juego, pero conviene usar la de pago.

## Qué mide

Cada proveedor por separado, con su modelo del nivel `quality` de
`src/modules/ai-gateway/infrastructure/model-routing.ts`, por el mismo
`RoutingLlmClient` de la aplicación y **sin respaldo**: un 503 es error de ese
proveedor. El orden de los proveedores rota con cada caso. Un proveedor no
disponible se reintenta hasta `--intentos` veces; todos los intentos cuentan
en la tasa de error.

| Tarea               | Casos                                                    | Brazos | Métricas                                                                                                          |
| ------------------- | -------------------------------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------- |
| CIE-10 por problema | `cie10-propios.json` + CodiEsp-X (frases de diagnóstico) | A, D   | acierto@1, R@5, categoría@1, códigos inexistentes mostrados                                                       |
| Receta dictada      | `receta.json`                                            | A, D   | acierto y F1 por campo (principio activo, forma, concentración, dosis, vía, frecuencia, duración), fuera del CNMB |
| Nota de la consulta | `nota.json`                                              | una    | secciones fuera de plantilla y frases sin línea (sin modelo); hechos omitidos y frases sin respaldo (juez)        |

- **A** — sin catálogo: el modelo escribe de memoria y nada lo comprueba.
- **D** — se buscan candidatos en la CIE-10 OMS o en el CNMB del repositorio
  (`prisma/catalogs/`, con su SHA-256), van al prompt, el modelo elige y una
  barrera determinista **quita** lo que el catálogo no tiene tal como se
  escribió. Nunca lo corrige: `I10` no se convierte en `I10.X`.
- La invención de CIE-10 cuenta lo que el modelo escribió en los dos brazos;
  en D la barrera no lo muestra.
- El A del §5 ya buscaba en un catálogo plano. La diferencia D − A de aquí se
  parece más a «C − A más la barrera»; el informe lo dice.
- B, C y E del §5 necesitan historias estructuradas: son de la fase F.
- Una frase de CodiEsp a la que el experto dio varios códigos es **un** caso,
  y acierta con cualquiera de ellos.
- **El juez de la nota no está validado.** Es un único modelo (`--juez`, por
  defecto Anthropic) con instrucciones fijas en `tasks/note.ts`; sus cifras
  orientan y no deciden hasta medir su κ (`stats.ts::cohenKappa`) contra una
  submuestra revisada por médicos.
- **El juez por defecto es uno de los proveedores comparados.** Un modelo
  tiende a preferir sus respuestas (Panickssery et al., 2024), y el informe
  lo avisa. La disponibilidad del juez va en su propia fila, aparte de la del
  proveedor que mide.

**Estadística** (`stats.ts`, de SigmAI): Wilson 95 % para cada proporción;
bootstrap de casos (10 000 remuestras, semilla fija) para las fracciones por
caso y las diferencias pareadas (D − A con el mismo proveedor; cada proveedor
contra el principal, `PROVIDER_CHAIN[0]`, en el brazo D). **Regla escrita antes de medir (§5):** una
diferencia cuenta sólo si su intervalo excluye el cero, sin empeorar la
invención ni pasar el presupuesto de latencia (p90 ≤ 5 s para código y receta;
≤ 15 s para la nota). La calidad se mide sobre los casos respondidos; la
disponibilidad, aparte.

## El borrador con la ficha (AS-475, D-292 §4)

`casos/nota-ficha.json` tiene seis consultas inventadas cuya ficha registra lo
que la conversación no siempre dice: signos de la atención, alergias,
antecedentes y diagnósticos anteriores (una reconstruye, con nombre y datos
inventados, el control de tiroides de la prueba del 20-10-2026). Se miden las
mismas consultas sin y con ficha:

```bash
pnpm eval -- --tareas borrador --set-borrador ficha               # sin ficha: el pedido de antes
pnpm eval -- --tareas borrador --set-borrador ficha --con-ficha   # con la ficha, como la manda el producto
```

Con `--con-ficha` el informe añade «signos guardados escritos como dichos»
(AS-472, en la respuesta del modelo, antes de la barrera que los vuelve «De la
ficha») y las frases «De la ficha» por caso. Los hechos de `examen_fisico` que
sólo están en la ficha no se pueden escribir sin ella: la diferencia en
«hechos presentes» es lo que la ficha aporta.

## El resumen de la historia (AS-547, D-313 §8)

`casos/nota-historia.json` tiene siete consultas inventadas cuyo resumen de la
historia tiende una trampa: un medicamento activo que hoy se suspende, un
resultado alterado que la conversación da por normalizado, un plan anterior
distinto del de hoy, un motivo nuevo sin relación con la historia, un examen
nombrado por su sigla (INR), un fármaco que sólo está en un plan anterior, sin
receta, y otra atención del mismo día. La ficha va en los dos brazos; el
resumen, sólo con `--con-historia`. Con cuatro a siete casos, un «0» es poca
evidencia: conviene correr cada brazo al menos dos veces antes de encender.

```bash
pnpm eval -- --tareas borrador --set-borrador historia                  # la ficha sola
pnpm eval -- --tareas borrador --set-borrador historia --con-historia   # la ficha con el resumen
pnpm eval -- --tareas problemas-historia                                # D1 con los diagnósticos anteriores
pnpm eval -- --tareas problemas-historia --con-historia                 # D1 con el resumen
```

**Arrastre** (en los dos brazos): una frase citada a una línea que sólo dice el
resumen (la barrera de AS-544, antes de aplicarla), o una frase que queda como
dicha con una palabra o cifra de `notToCarry`, que ni la conversación ni la
ficha base dicen. En D1, un problema que pasa las barreras del producto
(AS-028 y, con el resumen, AS-545) con una palabra de `todayNote.notToCarry`.
**Regla del autor:** el resumen se enciende sólo si los hechos presentes no
bajan y el arrastre y las secciones inventadas quedan en 0.

## La consulta completa: los libretos (AS-330…AS-338)

`pnpm eval -- --tareas libretos` mide el asistente entero sobre 25 libretos
inventados de atención primaria (`casos/libretos/L*.json`): la preparación de
enfermería y la consulta por líneas, con quién habla y errores típicos del
reconocedor, y **lo esperado** (signos, motivo, elementos clave de la nota,
problemas con sus CIE-10 aceptables, receta por campo, lo que no debe
recetarse, exámenes, certificado, alergias y antecedentes nuevos). «Lo
esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de
citar las cifras en la tesis**.

- **D — el asistente**: las lecturas del producto con las funciones de `src/`,
  en el orden de la pantalla (preparación → borrador → problemas y CIE-10 →
  receta y mapeo → exámenes → antecedentes → preguntas). Las que en la
  aplicación leen la nota leen el borrador tal como se aceptaría: un fallo del
  borrador llega a todas las siguientes. El certificado se lee con la regla
  del producto, sin modelo (AS-386); un día propuesto que nadie dijo cuenta
  como invención (D-270 §1). Las corridas anteriores lo cuentan «no cubierto»
  (AS-332).
- **A — el modelo a pelo**: el mismo proveedor con un solo prompt
  (`libretos/baseline.ts`), sin catálogo ni barrera. Sus medicamentos y
  exámenes se llevan al CNMB y al catálogo por nombre solo para puntuarlos.

El informe añade a `informe.md` la tabla «nuestro valor · meta mínima · meta
competitiva · ¿pasa?» de `clinica-docs/investigacion/ia-umbrales-comerciales.md`
(F1 micro sobre los libretos respondidos), el costo, los tokens —cacheados
aparte— y la latencia p50/p90 por lectura y por consulta, y los fallos del
asistente por prioridad: lo que puede dañar al paciente, invención, omisión y
lo que falta.

Cada corrida de libretos escribe además `manifiesto.json`:

- proveedor y modelo exacto de cada nivel, y los parámetros de llamada (no se envían temperatura ni `top_p`; se envían `max_tokens` por lectura y el razonamiento de cada proveedor);
- la versión del prompt de cada lectura;
- los catálogos con su SHA-256;
- el commit, la fecha en America/Guayaquil y la semilla;
- los libretos medidos.

Dos herramientas trabajan sobre lo guardado, sin llamar a ningún modelo y sin sobrescribir:

```bash
pnpm eval -- --tareas libretos --proveedores gemini --brazos A   # repetir solo un brazo
pnpm eval:libretos-auditar eval/resultados/<carpeta>             # informe-auditado.md: vuelve a puntuar con el detector vigente
pnpm eval:libretos-auditar eval/resultados/<nueva> --combinar <carpeta>…   # tabla de la tesis: cada (proveedor, brazo) entero de una corrida
```

Con `--revision <carpeta de revisión>…` al final (una por corrida, en el mismo orden), las dos vuelven a puntuar también la receta campo por campo y la sección de la nota que nadie dijo (por las líneas que cita cada frase): `resultado.json` solo guarda sus conteos, y el texto está en el `revision-completa.jsonl` que la corrida escribió fuera del repositorio.

La línea base va en `libretos-base-2`, sin campos nulables: uno de los proveedores rechaza (400) un esquema con más de 16 parámetros de unión. El documento maestro de la tesis, con el método, la tabla y el registro de corridas, es `clinica-docs/evaluacion/EVALUACION-ASISTENTE.md`.

Criterios (EARS). Esta entrega no toca `src/modules/assistant/`; la sesión
principal los copia a su `SPEC.md` al fusionar.

- **AS-330** — El arnés DEBERÁ tener entre 20 y 30 libretos inventados de consulta completa en `eval/casos/libretos/`, cada uno con `"origin": "invented"`, la preparación y la consulta por líneas con quién habla, y lo esperado. SI un libreto tiene otro origen, un código que la CIE-10 OMS no tiene, un medicamento fuera del CNMB o un examen fuera del catálogo inventado, ENTONCES el cargador DEBERÁ rechazarlo antes de construir ninguna llamada.
- **AS-331** — CUANDO se corre `--tareas libretos`, el brazo D DEBERÁ pasar cada libreto por las lecturas del producto, con las funciones de `src/` y en el orden de la pantalla: preparación, borrador, problemas con CIE-10, receta (lectura y mapeo), exámenes, antecedentes y preguntas. Las lecturas que en la aplicación leen la nota DEBERÁN leer el borrador tal como se aceptaría.
- **AS-332** _(sustituida por AS-386, en `src/modules/assistant/SPEC.md`)_ — MIENTRAS `main` no tenga lectura de certificado, el informe DEBERÁ contar el certificado esperado como «no cubierto», y no inventar una lectura.
- **AS-333** — El brazo A DEBERÁ ser el «modelo a pelo»: el mismo proveedor, un solo prompt y ningún catálogo ni barrera. Sus medicamentos y exámenes DEBERÁN llevarse al CNMB y al catálogo por nombre solo para puntuarlos.
- **AS-334** — El arnés DEBERÁ medir, por libreto y brazo: elementos clave omitidos (juez); nota con invención; nota con ≥ 1 error; CIE-10 acierto@1, R@5 y F1 por categoría y por código; receta F1 del medicamento y de la pauta completa; exámenes F1; signos exactos y de más; antecedentes; y medicamento alérgico mostrado.
- **AS-335** — El informe DEBERÁ dar, por lectura y proveedor, costo, tokens de entrada, de salida y cacheados, y latencia p50 y p90.
- **AS-336** — El informe DEBERÁ tener la tabla «nuestro valor · meta mínima · meta competitiva · ¿pasa?» por tarea y brazo, con los libretos que fallan (id, nunca texto).
- **AS-337** — El informe DEBERÁ listar los fallos del asistente por prioridad: primero lo que puede dañar al paciente, luego invención, omisión y lo que falta; dentro de cada nivel, por número de libretos.
- **AS-338** — `pnpm eval:test` DEBERÁ cubrir la cadena, la línea base y el informe con el proveedor falso, sin red.

## Resultados

Cada corrida escribe `resultados/<fecha>-<etiqueta>/` (EV-7):

- `resultado.json` — proveedor y modelo, versión de cada prompt, SHA-256 de
  cada catálogo y de cada archivo de casos, fecha en America/Guayaquil,
  semilla, commit, cada llamada (id del caso y lo que se mostró, nunca el texto
  del caso) y cada intento (resultado, estado HTTP, latencia, costo; nunca
  texto);
- `informe.md` — las tablas con sus intervalos. La versión de precios
  (`llm-pricing.json`) va junto a los catálogos.

`resultados/ejemplo-falso/` es la corrida con el proveedor falso, de muestra.

## Fuentes

- **CodiEsp** — Miranda-Escalada A., Gonzalez-Agirre A., Armengol-Estapé J.,
  Krallinger M. _Overview of automatic clinical coding: annotations, guidelines,
  and solutions for non-English clinical cases at CodiEsp track of CLEF eHealth 2020._ Corpus en Zenodo, registro 3837305, licencia **CC BY 4.0**. Se lee de
  su carpeta `train_dev` (`--codiesp`) y no se versiona aquí; los resultados
  guardan su SHA-256 y los códigos, no sus frases. El arnés sólo acepta
  los dos TSV de anotaciones de train+dev cuya SHA-256 está fijada en
  `cases.ts`. Sus códigos (CIE-10-ES) se
  llevan a la CIE-10 OMS de 4 caracteres (`catalogue.ts::toWhoCode`); los que
  no tienen equivalente se cuentan y se dejan fuera.
- **Infraestructura** copiada y adaptada de SigmAI
  (`TESIS/PROYECTO/sigmai-api/src/batch/`: `stats.ts`, `spending-ceiling.ts`,
  `relevance-judge.ts`, `compare-providers.ts`). Sin sus datos.
- **Casos propios** escritos para el arnés por el desarrollador: el código, la
  receta y los hechos esperados deben confirmarlos un codificador, un
  farmacéutico o un médico antes de usar las cifras para decidir.

## La hoja para el paciente (D-290, AS-450, SC-112)

`pnpm eval:hoja-paciente -- --falso` prueba el arnés sin red; `pnpm eval:hoja-paciente`
mide con Gemini (la clave en `.env.local`). Lee `casos/hoja-paciente.json` —18
atenciones inventadas con repetidos entre el Plan y la receta, signos con verbo y
con «emergencias», y palabras coloquiales del médico— con `readPatientSheet`, la
misma función de la ruta, y cuenta lo inventado antes de las barreras, los
coloquialismos propuestos, los repetidos y las ideas dichas dos veces, los signos
con verbo genérico, las emergencias perdidas y las frases en la sección
equivocada. D-290 dio a Gemini 4,48 USD en total para una sola corrida
(19 llamadas, 0,038 USD); desde entonces el arnés vuelve al tope de D-241.

## Los guiones de demostración (AS-482)

`eval/casos/guiones/` tiene los nueve guiones de `clinica-docs/evaluacion/kit/demo/`
(L02, L03, L04, L08, L10, L11, L12, L13 con Lucía, L16) como libretos: el diálogo
del guion con quién habla, y una copia **con ruido** (`-ruido`) que pierde la
respuesta a «¿qué le trae?» y una de cada dos respuestas cortas, parte las
líneas largas en una coma y oye mal «TSH», «levotiroxina», «microgramos» y los
nombres de los medicamentos (`libretos/guiones.ts`). Lo esperado es el del
libreto del mismo caso, con los códigos de examen de la semilla de la clínica,
y se mide contra el catálogo de exámenes que la semilla deja ordenable. Se
regeneran con `node --experimental-transform-types --import ./eval/register.mjs eval/libretos/write-guiones.ts`.

```bash
pnpm eval -- --tareas libretos --set-libretos guiones --proveedores gemini --brazos D --sin-juez --revision /tmp/guiones
```

`--sin-juez` no llama al juez (los hechos quedan sin puntuar) y `--revision`
escribe, fuera del repositorio, la nota, la receta, los consejos, los exámenes
oídos y lo demás de cada guion para compararlo a mano con su lista «Después de
escuchar».

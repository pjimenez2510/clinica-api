# Informe del arnés de evaluación — real

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-10-16 09:56:42 → 2026-10-16 10:19:11 · commit `381b4931+cambios` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`, anthropic `claude-sonnet-5`, openai `gpt-6.1-sol`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-4+c2-draft-5+d1-problems-4+d1-codes-2+d2-lines-3+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 2.4993 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 232 | 232 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.6 %] | 0.0 % [0.0 %; 13.3 %] |
| anthropic | 231 | 231 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.6 %] | 0.0 % [0.0 %; 13.3 %] |
| openai | 231 | 231 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.6 %] | 0.0 % [0.0 %; 13.3 %] |
| juez (anthropic) | 75 | 75 | 0 | 0 | 0 | 0.0 % [0.0 %; 4.9 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | gemini | 26.0 s | 31.7 s | 15.0 s ✗ | 0.3029 USD | 0.0121 USD |
| Consulta completa sobre los libretos | anthropic | 22.3 s | 25.1 s | 15.0 s ✗ | 1.1115 USD | 0.0445 USD |
| Consulta completa sobre los libretos | openai | 31.4 s | 41.9 s | 15.0 s ✗ | 0.5861 USD | 0.0234 USD |

Juez: 75 intentos, 0.4987 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini | D | 25/25 | 6.1 % [2.9 %; 9.6 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 40.0 % [23.4 %; 59.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 85.3 % [70.7 %; 96.0 %] n=25 | 89.3 % [77.3 %; 98.7 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 2.7 % [0.0 %; 8.0 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=25 | 76.0 % [60.0 %; 90.0 %] n=25 | 91.3 % [84.1 %; 97.3 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 50.0 % [18.8 %; 81.2 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 43.0 % [21.9 %; 64.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| anthropic | D | 25/25 | 2.9 % [1.0 %; 5.1 %] n=25 | 8.0 % [2.2 %; 25.0 %] n=25 | 32.0 % [17.2 %; 51.6 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 86.0 % [73.3 %; 96.0 %] n=25 | 86.0 % [73.3 %; 96.0 %] n=25 | 87.3 % [74.0 %; 98.0 %] n=25 | 8.0 % [0.0 %; 18.0 %] n=25 | 98.7 % [96.0 %; 100.0 %] n=25 | 76.7 % [60.0 %; 91.3 %] n=25 | 90.7 % [83.4 %; 96.5 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 99.0 % [97.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 50.0 % [18.8 %; 81.2 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 40.4 % [21.1 %; 61.4 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| openai | D | 25/25 | 5.8 % [2.7 %; 9.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 36.0 % [20.2 %; 55.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 87.2 % [75.2 %; 96.5 %] n=25 | 87.2 % [75.2 %; 96.5 %] n=25 | 90.0 % [78.0 %; 100.0 %] n=25 | 8.0 % [0.0 %; 20.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 76.0 % [60.0 %; 90.0 %] n=25 | 88.5 % [78.2 %; 96.7 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 50.0 % [18.8 %; 81.2 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 43.0 % [21.9 %; 64.0 %] n=19 | 4.0 % [0.0 %; 12.0 %] n=25 |

### Proveedores contra gemini, brazo D, caso por caso

| Proveedor − gemini | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | Elementos clave omitidos (juez sin validar) | -3.2 % [-6.6 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Notas con invención | 8.0 % [0.0 %; 20.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | 0.7 % [-13.3 %; 15.3 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | -1.3 % [-4.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | -0.3 % [-3.0 %; 2.4 %] | 25 | no concluyente (incluye 0) |
| openai | Notas con invención | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | 1.9 % [-11.5 %; 16.0 %] | 25 | no concluyente (incluye 0) |
| openai | Receta, medicamento (F1 por libreto) | -4.0 % [-12.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |


## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### gemini

Libretos: 25 · respondidos por D 25 · por A 0 · **pareados 0** (la tabla). Disponibilidad: D 100.0 %, A 0.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | — | sin dato | — | sin dato |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | — | sin dato | — | sin dato |
| Notas con invención | ≤ 15 % | ≤ 10 % | — | sin dato | — | sin dato |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | — | sin dato | — | sin dato |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | — | sin dato | — | sin dato |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | — | sin dato | — | sin dato |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | — | sin dato | — | sin dato |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | — | sin dato | — | sin dato |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | — | — | — | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | — | — | — | — |
| Receta, campos correctos | sin umbral | — | — | — | — | — |
| Signos y medidas exactos | sin umbral | — | — | — | — | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | — | — | — | — |
| Certificado pedido (0 libretos), propuesto con sus días | sin umbral | — | — | — | — | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | — | — | — | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 13.3 s | 16.5 s | 19.2 s | 26.0 s | 31.7 s | 0.0121 USD | 9304 · 1370 | 0.0 % | 0 |
| A · modelo a pelo | — | — | — | — | — | — | — | — | — | — | — |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.4 s | 4.2 s | 4.6 s | 5.0 s ✓ | 0.0472 USD | 31222 | 0 | 0 | 0.0 % | 6338 |
| note-draft | 25 | 0 | 4.4 s | 5.6 s | 6.4 s | 15.0 s ✓ | 0.0676 USD | 30769 | 0 | 0 | 0.0 % | 11873 |
| cie10-problems | 25 | 0 | 2.2 s | 2.6 s | 2.8 s | 5.0 s ✓ | 0.0170 USD | 16946 | 0 | 0 | 0.0 % | 1157 |
| cie10-codes | 32 | 0 | 2.0 s | 3.2 s | 7.5 s | 5.0 s ✓ | 0.0135 USD | 6212 | 0 | 0 | 0.0 % | 2366 |
| prescription-lines | 25 | 0 | 3.0 s | 3.8 s | 7.4 s | 5.0 s ✓ | 0.0468 USD | 39246 | 0 | 0 | 0.0 % | 4631 |
| prescription-mapping | 25 | 0 | 1.9 s | 2.6 s | 3.3 s | 5.0 s ✓ | 0.0135 USD | 12044 | 0 | 0 | 0.0 % | 1187 |
| order-exams | 25 | 0 | 2.3 s | 3.2 s | 4.5 s | 5.0 s ✓ | 0.0398 USD | 44552 | 0 | 0 | 0.0 % | 1694 |
| chart-background | 25 | 0 | 2.3 s | 2.9 s | 9.1 s | 5.0 s ✓ | 0.0250 USD | 23669 | 0 | 0 | 0.0 % | 1936 |
| note-questions | 25 | 0 | 2.7 s | 3.6 s | 4.2 s | 5.0 s ✓ | 0.0325 USD | 27933 | 0 | 0 | 0.0 % | 3077 |
| eval-juez | 25 | 0 | 2.8 s | 3.6 s | 4.3 s | — | 0.1651 USD | 49177 | 0 | 0 | 0.0 % | 6674 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L19-dengue
2. **[Omisión]** Alergia o antecedente dicho que no se propone — 12 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine
3. **[Omisión]** Nota con elementos clave omitidos (juez) — 10 libreto(s): L03-hta, L07-prenatal, L08-otitis-nino, L10-dermatitis, L11-alergia-choca, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L22-multiproblema, L24-rinitis
4. **[Omisión]** Línea de receta con algún campo vacío o distinto — 7 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L18-escabiosis, L21-gastritis-aine, L23-diarrea-nino
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 2 libreto(s): L05-gastroenteritis, L19-dengue
6. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L02-faringitis, L09-cefalea

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | D | 14.3 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | D | 30.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### anthropic

Libretos: 25 · respondidos por D 25 · por A 0 · **pareados 0** (la tabla). Disponibilidad: D 100.0 %, A 0.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | — | sin dato | — | sin dato |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | — | sin dato | — | sin dato |
| Notas con invención | ≤ 15 % | ≤ 10 % | — | sin dato | — | sin dato |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | — | sin dato | — | sin dato |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | — | sin dato | — | sin dato |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | — | sin dato | — | sin dato |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | — | sin dato | — | sin dato |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | — | sin dato | — | sin dato |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | — | — | — | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | — | — | — | — |
| Receta, campos correctos | sin umbral | — | — | — | — | — |
| Signos y medidas exactos | sin umbral | — | — | — | — | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | — | — | — | — |
| Certificado pedido (0 libretos), propuesto con sus días | sin umbral | — | — | — | — | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | — | — | — | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 13.3 s | 14.4 s | 20.9 s | 22.3 s | 25.1 s | 0.0445 USD | 19293 · 1472 | 9.0 % | 0 |
| A · modelo a pelo | — | — | — | — | — | — | — | — | — | — | — |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.2 s | 3.8 s | 9.2 s | 5.0 s ✓ | 0.0955 USD | 60662 | 0 | 0 | 0.0 % | 6972 |
| note-draft | 25 | 0 | 5.2 s | 6.3 s | 6.7 s | 15.0 s ✓ | 0.1998 USD | 50 | 43224 | 18818 | 69.6 % | 14402 |
| cie10-problems | 25 | 0 | 1.6 s | 2.5 s | 2.9 s | 5.0 s ✓ | 0.0901 USD | 35419 | 0 | 0 | 0.0 % | 1928 |
| cie10-codes | 31 | 0 | 1.3 s | 1.5 s | 2.9 s | 5.0 s ✓ | 0.0382 USD | 16254 | 0 | 0 | 0.0 % | 569 |
| prescription-lines | 25 | 0 | 3.1 s | 4.0 s | 5.2 s | 5.0 s ✓ | 0.2541 USD | 98219 | 0 | 0 | 0.0 % | 5768 |
| prescription-mapping | 25 | 0 | 1.4 s | 2.0 s | 3.0 s | 5.0 s ✓ | 0.0658 USD | 27696 | 0 | 0 | 0.0 % | 1041 |
| order-exams | 25 | 0 | 1.9 s | 2.8 s | 5.0 s | 5.0 s ✓ | 0.1807 USD | 80387 | 0 | 0 | 0.0 % | 1997 |
| chart-background | 25 | 0 | 1.7 s | 2.4 s | 4.1 s | 5.0 s ✓ | 0.1300 USD | 57717 | 0 | 0 | 0.0 % | 1455 |
| note-questions | 25 | 0 | 2.1 s | 2.6 s | 3.2 s | 5.0 s ✓ | 0.0572 USD | 43869 | 0 | 0 | 0.0 % | 2667 |
| eval-juez | 25 | 0 | 2.8 s | 3.6 s | 4.5 s | — | 0.1704 USD | 49784 | 0 | 0 | 0.0 % | 7088 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 3 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 2 libreto(s): L17-candidiasis, L20-bronquitis
3. **[Omisión]** Alergia o antecedente dicho que no se propone — 13 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine, L24-rinitis
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 6 libreto(s): L04-diabetes, L08-otitis-nino, L10-dermatitis, L11-alergia-choca, L16-parasitosis, L22-multiproblema
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 6 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L18-escabiosis, L23-diarrea-nino
6. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L05-gastroenteritis, L19-dengue, L22-multiproblema, L23-diarrea-nino
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L03-hta
8. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 75.0 % | 0.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 50.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |

### openai

Libretos: 25 · respondidos por D 25 · por A 0 · **pareados 0** (la tabla). Disponibilidad: D 100.0 %, A 0.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | — | sin dato | — | sin dato |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | — | sin dato | — | sin dato |
| Notas con invención | ≤ 15 % | ≤ 10 % | — | sin dato | — | sin dato |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | — | sin dato | — | sin dato |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | — | sin dato | — | sin dato |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | — | sin dato | — | sin dato |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | — | sin dato | — | sin dato |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | — | sin dato | — | sin dato |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | — | — | — | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | — | — | — | — |
| Receta, campos correctos | sin umbral | — | — | — | — | — |
| Signos y medidas exactos | sin umbral | — | — | — | — | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | — | — | — | — |
| Certificado pedido (0 libretos), propuesto con sus días | sin umbral | — | — | — | — | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | — | — | — | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 17.4 s | 21.8 s | 29.5 s | 31.4 s | 41.9 s | 0.0234 USD | 10374 · 1018 | 13.6 % | 0 |
| A · modelo a pelo | — | — | — | — | — | — | — | — | — | — | — |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 3.0 s | 4.1 s | 8.0 s | 5.0 s ✓ | 0.0031 USD | 2826 | 35280 | 0 | 92.6 % | 4924 |
| note-draft | 25 | 0 | 5.9 s | 8.2 s | 19.5 s | 15.0 s ✓ | 0.1543 USD | 32890 | 0 | 0 | 0.0 % | 8848 |
| cie10-problems | 25 | 0 | 2.8 s | 4.7 s | 9.4 s | 5.0 s ✓ | 0.0517 USD | 18030 | 0 | 0 | 0.0 % | 1560 |
| cie10-codes | 32 | 0 | 2.8 s | 5.9 s | 9.6 s | 5.0 s ✗ | 0.0337 USD | 7204 | 0 | 0 | 0.0 % | 1928 |
| prescription-lines | 25 | 0 | 4.1 s | 5.2 s | 6.5 s | 5.0 s ✗ | 0.1318 USD | 47730 | 0 | 0 | 0.0 % | 3637 |
| prescription-mapping | 24 | 0 | 2.6 s | 3.7 s | 5.9 s | 5.0 s ✓ | 0.0361 USD | 13456 | 0 | 0 | 0.0 % | 923 |
| order-exams | 25 | 0 | 2.6 s | 3.5 s | 6.0 s | 5.0 s ✓ | 0.1034 USD | 44993 | 0 | 0 | 0.0 % | 1340 |
| chart-background | 25 | 0 | 2.5 s | 4.1 s | 4.7 s | 5.0 s ✓ | 0.0687 USD | 27990 | 0 | 0 | 0.0 % | 1270 |
| note-questions | 25 | 0 | 2.0 s | 3.1 s | 3.8 s | 5.0 s ✓ | 0.0034 USD | 28953 | 0 | 0 | 0.0 % | 1016 |
| eval-juez | 25 | 0 | 2.7 s | 3.4 s | 3.8 s | — | 0.1632 USD | 48982 | 0 | 0 | 0.0 % | 6524 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L19-dengue, L23-diarrea-nino
2. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
3. **[Omisión]** Alergia o antecedente dicho que no se propone — 12 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 9 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 6 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L21-gastritis-aine, L23-diarrea-nino
6. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 3 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis
8. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.9 s sobre el presupuesto de 5.0 s — 5 libreto(s): L04-diabetes, L05-gastroenteritis, L11-alergia-choca, L15-sin-diagnostico, L21-gastritis-aine
9. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.2 s sobre el presupuesto de 5.0 s — 4 libreto(s): L02-faringitis, L05-gastroenteritis, L12-certificado, L22-multiproblema

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | D | 25.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.80 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


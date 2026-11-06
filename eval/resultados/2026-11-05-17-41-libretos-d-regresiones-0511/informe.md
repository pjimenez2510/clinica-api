# Informe del arnés de evaluación — libretos-d-regresiones-0511

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-05 17:41:17 → 2026-11-05 17:57:18 · commit `8066ba89` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`, anthropic `claude-sonnet-5`, openai `gpt-6.1-sol`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-8+c2-draft-10+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 2.1337 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 170 | 170 | 0 | 0 | 0 | 0.0 % [0.0 %; 2.2 %] | 0.0 % [0.0 %; 13.3 %] |
| anthropic | 173 | 173 | 0 | 0 | 0 | 0.0 % [0.0 %; 2.2 %] | 0.0 % [0.0 %; 13.3 %] |
| openai | 171 | 171 | 0 | 0 | 0 | 0.0 % [0.0 %; 2.2 %] | 0.0 % [0.0 %; 13.3 %] |
| juez (anthropic) | 75 | 75 | 0 | 0 | 0 | 0.0 % [0.0 %; 4.9 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | gemini | 27.9 s | 31.5 s | 15.0 s ✗ | 0.2685 USD | 0.0107 USD |
| Consulta completa sobre los libretos | anthropic | 19.8 s | 23.6 s | 15.0 s ✗ | 0.9721 USD | 0.0389 USD |
| Consulta completa sobre los libretos | openai | 23.2 s | 29.4 s | 15.0 s ✗ | 0.3931 USD | 0.0157 USD |

Juez: 75 intentos, 0.5000 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini | D | 25/25 | 5.7 % [2.9 %; 8.7 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 44.0 % [26.7 %; 62.9 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 78.7 % [64.0 %; 92.0 %] n=25 | 82.7 % [69.3 %; 94.7 %] n=25 | 88.0 % [76.0 %; 98.0 %] n=25 | 0.9 % [0.0 %; 2.6 %] n=23 | 94.7 % [85.3 %; 100.0 %] n=25 | 86.0 % [74.0 %; 96.0 %] n=25 | 91.2 % [80.6 %; 98.9 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 92.0 % [75.0 %; 97.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| anthropic | D | 25/25 | 3.0 % [1.0 %; 5.1 %] n=25 | 8.0 % [2.2 %; 25.0 %] n=25 | 32.0 % [17.2 %; 51.6 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 85.3 % [73.3 %; 94.7 %] n=25 | 85.3 % [73.3 %; 94.7 %] n=25 | 88.0 % [76.0 %; 98.0 %] n=25 | 7.3 % [0.0 %; 17.7 %] n=24 | 97.3 % [93.3 %; 100.0 %] n=25 | 86.7 % [74.7 %; 96.7 %] n=25 | 92.2 % [84.2 %; 98.9 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 99.0 % [97.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 96.0 % [80.5 %; 99.3 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |
| openai | D | 25/25 | 6.5 % [3.4 %; 9.8 %] n=25 | 8.0 % [2.2 %; 25.0 %] n=25 | 48.0 % [30.0 %; 66.5 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 82.7 % [69.3 %; 94.7 %] n=25 | 82.7 % [69.3 %; 94.7 %] n=25 | 84.0 % [70.0 %; 96.0 %] n=25 | 4.3 % [0.0 %; 13.0 %] n=23 | 94.7 % [85.3 %; 100.0 %] n=25 | 88.0 % [76.0 %; 98.0 %] n=25 | 92.3 % [81.6 %; 99.6 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 0.0 % [0.0 %; 0.0 %] n=25 |

### Proveedores contra gemini, brazo D, caso por caso

| Proveedor − gemini | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | Elementos clave omitidos (juez sin validar) | -2.7 % [-5.1 %; -0.8 %] | 25 | mejor (excluye 0) |
| anthropic | Notas con invención | -4.0 % [-20.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| anthropic | CIE-10, código completo (F1 por libreto) | 6.7 % [-8.0 %; 21.3 %] | 25 | no concluyente (incluye 0) |
| anthropic | Receta, medicamento (F1 por libreto) | 2.7 % [-4.0 %; 12.0 %] | 25 | no concluyente (incluye 0) |
| openai | Elementos clave omitidos (juez sin validar) | 0.7 % [-1.8 %; 3.3 %] | 25 | no concluyente (incluye 0) |
| openai | Notas con invención | -4.0 % [-16.0 %; 8.0 %] | 25 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | 4.0 % [-12.0 %; 20.0 %] | 25 | no concluyente (incluye 0) |
| openai | Receta, medicamento (F1 por libreto) | 0.0 % [0.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |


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
| D · el asistente | 19 | 14.6 s | 15.8 s | 17.6 s | 27.9 s | 31.5 s | 0.0141 USD | 10996 · 1569 | 0.0 % | 0 |
| A · modelo a pelo | — | — | — | — | — | — | — | — | — | — | — |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 19 | 0 | 3.2 s | 4.0 s | 4.2 s | 5.0 s ✓ | 0.0347 USD | 20835 | 0 | 0 | 0.0 % | 5087 |
| note-draft | 19 | 0 | 4.8 s | 5.6 s | 6.0 s | 15.0 s ✓ | 0.0639 USD | 33023 | 0 | 0 | 0.0 % | 10431 |
| cie10-problems | 19 | 0 | 2.6 s | 3.2 s | 3.8 s | 5.0 s ✓ | 0.0260 USD | 26319 | 0 | 0 | 0.0 % | 1679 |
| cie10-codes | 21 | 0 | 2.6 s | 3.9 s | 4.7 s | 5.0 s ✓ | 0.0117 USD | 4075 | 0 | 0 | 0.0 % | 2317 |
| prescription-lines | 19 | 0 | 3.8 s | 4.6 s | 5.2 s | 5.0 s ✓ | 0.0467 USD | 36256 | 0 | 0 | 0.0 % | 5199 |
| prescription-mapping | 16 | 0 | 2.2 s | 3.3 s | 3.9 s | 5.0 s ✓ | 0.0099 USD | 7975 | 0 | 0 | 0.0 % | 1037 |
| order-exams | 19 | 0 | 2.5 s | 3.5 s | 4.9 s | 5.0 s ✓ | 0.0319 USD | 35522 | 0 | 0 | 0.0 % | 1402 |
| chart-background | 19 | 0 | 2.4 s | 3.3 s | 3.4 s | 5.0 s ✓ | 0.0173 USD | 18995 | 0 | 0 | 0.0 % | 823 |
| note-questions | 19 | 0 | 3.0 s | 3.4 s | 5.4 s | 5.0 s ✓ | 0.0263 USD | 25921 | 0 | 0 | 0.0 % | 1838 |
| eval-juez | 25 | 0 | 2.6 s | 3.1 s | 3.3 s | — | 0.1653 USD | 49240 | 0 | 0 | 0.0 % | 6680 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 3 libreto(s): L01-itu, L08-otitis-nino, L11-alergia-choca
2. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L23-diarrea-nino
3. **[Omisión]** Nota con elementos clave omitidos (juez) — 10 libreto(s): L04-diabetes, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L14-asma-en-ficha, L15-sin-diagnostico, L16-parasitosis, L22-multiproblema, L24-rinitis
4. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L04-diabetes, L05-gastroenteritis, L19-dengue, L21-gastritis-aine
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L02-faringitis, L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
6. **[Omisión]** Problema con su código, pero no el primero — 2 libreto(s): L02-faringitis, L09-cefalea
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L18-escabiosis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 11.1 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | D | 12.5 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | D | 12.5 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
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
| D · el asistente | 19 | 12.5 s | 14.0 s | 15.3 s | 19.8 s | 23.6 s | 0.0512 USD | 22458 · 1580 | 10.7 % | 0 |
| A · modelo a pelo | — | — | — | — | — | — | — | — | — | — | — |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 19 | 0 | 3.0 s | 3.4 s | 3.6 s | 5.0 s ✓ | 0.0629 USD | 38170 | 0 | 0 | 0.0 % | 4938 |
| note-draft | 19 | 0 | 4.9 s | 5.4 s | 6.0 s | 15.0 s ✓ | 0.1599 USD | 38 | 45504 | 16562 | 73.3 % | 10933 |
| cie10-problems | 19 | 0 | 1.8 s | 2.5 s | 4.1 s | 5.0 s ✓ | 0.1417 USD | 57174 | 0 | 0 | 0.0 % | 2738 |
| cie10-codes | 22 | 0 | 1.0 s | 1.3 s | 1.6 s | 5.0 s ✓ | 0.0268 USD | 11467 | 0 | 0 | 0.0 % | 382 |
| prescription-lines | 19 | 0 | 3.2 s | 4.3 s | 5.2 s | 5.0 s ✓ | 0.2403 USD | 88144 | 0 | 0 | 0.0 % | 6400 |
| prescription-mapping | 18 | 0 | 1.2 s | 1.3 s | 1.8 s | 5.0 s ✓ | 0.0483 USD | 20249 | 0 | 0 | 0.0 % | 779 |
| order-exams | 19 | 0 | 1.3 s | 2.3 s | 5.2 s | 5.0 s ✓ | 0.1464 USD | 64977 | 0 | 0 | 0.0 % | 1640 |
| chart-background | 19 | 0 | 1.3 s | 2.0 s | 3.5 s | 5.0 s ✓ | 0.1009 USD | 45363 | 0 | 0 | 0.0 % | 1017 |
| note-questions | 19 | 0 | 1.8 s | 2.3 s | 2.8 s | 5.0 s ✓ | 0.0451 USD | 39056 | 0 | 0 | 0.0 % | 1200 |
| eval-juez | 25 | 0 | 2.6 s | 3.1 s | 3.4 s | — | 0.1714 USD | 49846 | 0 | 0 | 0.0 % | 7172 |

**Fallos del asistente por prioridad** (brazo D, anthropic; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 3 libreto(s): L05-gastroenteritis, L21-gastritis-aine, L23-diarrea-nino
2. **[Invención]** Sección de la nota que nadie dijo — 1 libreto(s): L22-multiproblema
3. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L20-bronquitis
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 6 libreto(s): L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L14-asma-en-ficha, L24-rinitis
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine, L23-diarrea-nino
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L08-otitis-nino, L10-dermatitis, L18-escabiosis, L21-gastritis-aine
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L03-hta, L10-dermatitis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
9. **[Omisión]** Signo o medida tomado que no se propone exacto — 1 libreto(s): L08-otitis-nino

**Por libreto** (anthropic):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 75.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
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
| D · el asistente | 19 | 12.4 s | 14.9 s | 19.9 s | 23.2 s | 29.4 s | 0.0207 USD | 12207 · 1090 | 41.5 % | 0 |
| A · modelo a pelo | — | — | — | — | — | — | — | — | — | — | — |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 19 | 0 | 2.6 s | 3.0 s | 4.3 s | 5.0 s ✓ | 0.0022 USD | 2226 | 22608 | 0 | 91.0 % | 3504 |
| note-draft | 19 | 0 | 4.1 s | 5.0 s | 5.5 s | 15.0 s ✓ | 0.0866 USD | 9735 | 24804 | 0 | 71.8 % | 6465 |
| cie10-problems | 19 | 0 | 2.5 s | 4.6 s | 7.9 s | 5.0 s ✓ | 0.0349 USD | 5265 | 24426 | 0 | 82.3 % | 2192 |
| cie10-codes | 22 | 0 | 2.6 s | 4.2 s | 4.8 s | 5.0 s ✓ | 0.0229 USD | 4931 | 0 | 0 | 0.0 % | 1300 |
| prescription-lines | 19 | 0 | 3.2 s | 5.1 s | 6.3 s | 5.0 s ✗ | 0.0848 USD | 19133 | 24390 | 0 | 56.0 % | 4406 |
| prescription-mapping | 16 | 0 | 1.9 s | 2.2 s | 2.2 s | 5.0 s ✓ | 0.0233 USD | 9121 | 0 | 0 | 0.0 % | 504 |
| order-exams | 19 | 0 | 2.1 s | 3.9 s | 5.0 s | 5.0 s ✓ | 0.0831 USD | 36170 | 0 | 0 | 0.0 % | 1072 |
| chart-background | 19 | 0 | 2.4 s | 3.0 s | 3.4 s | 5.0 s ✓ | 0.0525 USD | 22324 | 0 | 0 | 0.0 % | 784 |
| note-questions | 19 | 0 | 1.4 s | 2.1 s | 2.2 s | 5.0 s ✓ | 0.0029 USD | 26804 | 0 | 0 | 0.0 % | 487 |
| eval-juez | 25 | 0 | 2.6 s | 3.2 s | 3.7 s | — | 0.1633 USD | 48919 | 0 | 0 | 0.0 % | 6550 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Sección de la nota que nadie dijo — 1 libreto(s): L01-itu
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L05-gastroenteritis
3. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 1 libreto(s): L23-diarrea-nino
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 11 libreto(s): L04-diabetes, L05-gastroenteritis, L07-prenatal, L08-otitis-nino, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis, L25-esguince
5. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L05-gastroenteritis, L19-dengue, L21-gastritis-aine, L23-diarrea-nino, L25-esguince
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 3 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 2 libreto(s): L10-dermatitis, L18-escabiosis
8. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
9. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.1 s sobre el presupuesto de 5.0 s — 2 libreto(s): L12-certificado, L22-multiproblema

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 9.1 % | 1.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


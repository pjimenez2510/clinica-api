# Informe del arnés de evaluación — libretos-gemini

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-10-16 01:53:26 → 2026-10-16 02:08:31 · commit `d449fcf0` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-1, D=b3-preparation-3+c2-draft-4+d1-problems-3+d1-codes-2+d2-lines-2+d2-mapping-1+d3-exams-2+chart-2+c3-questions-1
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `971cbbeb8bb0` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 0.7176 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 267 | 266 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.4 %] | 2.0 % [0.4 %; 10.5 %] |
| juez (anthropic) | 49 | 49 | 0 | 0 | 0 | 0.0 % [0.0 %; 7.3 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | gemini | 8.1 s | 27.2 s | 15.0 s ✗ | 0.3942 USD | 0.0080 USD |

Juez: 49 intentos, 0.3233 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gemini | A | 25/25 | 2.9 % [0.7 %; 5.4 %] n=25 | 52.0 % [33.5 %; 70.0 %] n=25 | 52.0 % [33.5 %; 70.0 %] n=25 | 24.0 % [11.5 %; 43.4 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 8.0 % [2.2 %; 25.0 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 94.0 % [84.0 %; 100.0 %] n=25 | 98.0 % [94.0 %; 100.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 98.0 % [94.0 %; 100.0 %] n=25 | 82.0 % [66.0 %; 96.0 %] n=25 | 95.0 % [89.9 %; 98.6 %] n=25 | 92.3 % [76.9 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 96.0 % [80.5 %; 99.3 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 98.2 % [94.7 %; 100.0 %] n=19 | 16.0 % [4.0 %; 32.0 %] n=25 |
| gemini | D | 24/25 | 6.0 % [3.0 %; 9.2 %] n=24 | 4.2 % [0.7 %; 20.2 %] n=24 | 45.8 % [27.9 %; 64.9 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 13.8 %] n=24 | 0.0 % [0.0 %; 49.0 %] n=4 | 47.9 % [29.9 %; 66.0 %] n=24 | 47.9 % [29.9 %; 66.0 %] n=24 | 82.6 % [67.4 %; 95.8 %] n=24 | 3.7 % [0.2 %; 7.9 %] n=24 | 100.0 % [100.0 %; 100.0 %] n=24 | 83.3 % [68.8 %; 95.8 %] n=24 | 94.6 % [88.7 %; 99.2 %] n=24 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=24 | 0.0 % [0.0 %; 0.0 %] n=24 | 4.2 % [0.7 %; 20.2 %] n=24 | — [—; —] n=0 | 0.0 % [0.0 %; 17.6 %] n=18 | 45.4 % [24.1 %; 67.6 %] n=18 | 0.0 % [0.0 %; 0.0 %] n=24 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| gemini | Elementos clave omitidos (juez sin validar) | 2.9 % [-1.1 %; 7.1 %] | 24 | no concluyente (incluye 0) |
| gemini | Notas con invención | -50.0 % [-70.8 %; -29.2 %] | 24 | mejor (excluye 0) |
| gemini | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -25.0 % [-41.7 %; -8.3 %] | 24 | mejor (excluye 0) |
| gemini | CIE-10, código completo (F1 por libreto) | -45.8 % [-66.7 %; -23.6 %] | 24 | peor (excluye 0) |
| gemini | Receta, medicamento (F1 por libreto) | 2.1 % [0.0 %; 6.3 %] | 24 | no concluyente (incluye 0) |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### gemini

Libretos: 25 · respondidos por D 24 · por A 25 · **pareados 24** (la tabla). Disponibilidad: D 96.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 45.8 % | ✗ no pasa | 54.2 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.6 % | ✓ competitiva | 3.3 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.2 % | ✓ competitiva | 54.2 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 25.0 % | ✗ no pasa |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.46 | ✗ no pasa | 0.97 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.46 | ✗ no pasa | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 1.00 | ✓ competitiva | 0.97 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.83 | ✓ competitiva | 0.86 | ✓ competitiva |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.96 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 78.6 % | — | 96.4 % | — |
| Receta, campos correctos | sin umbral | — | 94.3 % | — | 95.3 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 47.8 % | — | 95.7 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | no cubierto (AS-332) | — | 100.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 24 | 0.029 | [-0.011, 0.071] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 24 | -0.083 | [-0.375, 0.208] | no (el intervalo toca el cero) |
| Nota con invención | 24 | -0.500 | [-0.708, -0.292] | sí, a favor de D |
| Error grave | 24 | -0.250 | [-0.417, -0.083] | sí, a favor de D |
| CIE-10 código (F1 por libreto) | 24 | -0.458 | [-0.667, -0.236] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 24 | -0.500 | [-0.681, -0.319] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 24 | 0.021 | [0.000, 0.063] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 24 | -0.021 | [-0.167, 0.125] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.077 | [0.000, 0.231] | no (el intervalo toca el cero) |
| Signos exactos | 24 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 18 | -0.528 | [-0.750, -0.306] | sí, a favor de A |

**Por consulta** (suma de sus lecturas por libreto; sin el juez):

| Brazo | Libretos | Latencia p50 | p90 | máx | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 23.6 s | 29.0 s | 35.7 s | 0.0126 USD | 8933 · 1564 | 0.0 % | 1 |
| A · modelo a pelo | 25 | 5.2 s | 6.4 s | 9.1 s | 0.0032 USD | 1015 · 652 | 0.0 % | 0 |

**Por lectura** (AS-335):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Tokens entrada | Cacheados | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.8 s | 3.6 s | 4.5 s | 5.0 s ✓ | 0.0500 USD | 30047 | 0 | 0.0 % | 7331 |
| note-draft | 25 | 0 | 4.2 s | 4.7 s | 5.2 s | 15.0 s ✓ | 0.0664 USD | 29044 | 0 | 0.0 % | 11910 |
| cie10-problems | 25 | 1 (cut-off) | 1.8 s | 2.3 s | 2.8 s | 5.0 s ✓ | 0.0198 USD | 15064 | 0 | 0.0 % | 2254 |
| cie10-codes | 47 | 0 | 2.1 s | 3.8 s | 4.4 s | 5.0 s ✓ | 0.0283 USD | 9098 | 0 | 0.0 % | 5720 |
| prescription-lines | 24 | 0 | 2.2 s | 2.8 s | 3.2 s | 5.0 s ✓ | 0.0428 USD | 36529 | 0 | 0.0 % | 4102 |
| prescription-mapping | 24 | 0 | 1.6 s | 2.4 s | 2.6 s | 5.0 s ✓ | 0.0139 USD | 11662 | 0 | 0.0 % | 1382 |
| order-exams | 24 | 0 | 1.8 s | 2.7 s | 3.4 s | 5.0 s ✓ | 0.0384 USD | 42536 | 0 | 0.0 % | 1737 |
| chart-background | 24 | 0 | 1.7 s | 2.7 s | 10.2 s | 5.0 s ✓ | 0.0243 USD | 22746 | 0 | 0.0 % | 1942 |
| note-questions | 24 | 0 | 2.2 s | 2.7 s | 11.4 s | 5.0 s ✓ | 0.0301 USD | 26609 | 0 | 0.0 % | 2718 |
| eval-libretos-base | 25 | 0 | 5.2 s | 6.4 s | 9.1 s | 15.0 s ✓ | 0.0801 USD | 25368 | 0 | 0.0 % | 16291 |
| eval-juez | 49 | 0 | 3.1 s | 4.2 s | 9.4 s | — | 0.3233 USD | 96582 | 0 | 0.0 % | 13016 |

**Fallos del asistente por prioridad** (brazo D, gemini; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 4 libreto(s): L05-gastroenteritis, L19-dengue, L20-bronquitis, L23-diarrea-nino
2. **[Invención]** Frases de la nota sin respaldo en la conversación (juez) — 1 libreto(s): L01-itu
3. **[Omisión]** Alergia o antecedente dicho que no se propone — 11 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L19-dengue, L20-bronquitis, L21-gastritis-aine
4. **[Omisión]** Nota con elementos clave omitidos (juez) — 10 libreto(s): L07-prenatal, L08-otitis-nino, L09-cefalea, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L22-multiproblema, L24-rinitis, L25-esguince
5. **[Omisión]** Problema con su código, pero no el primero — 8 libreto(s): L01-itu, L04-diabetes, L10-dermatitis, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L16-parasitosis, L21-gastritis-aine
6. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 5 libreto(s): L09-cefalea, L19-dengue, L20-bronquitis, L21-gastritis-aine, L22-multiproblema
7. **[Omisión]** Línea de receta con algún campo vacío o distinto — 5 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L21-gastritis-aine
8. **[Lo que el asistente no hace o hace lento]** Certificado pedido que el asistente no propone (no hay lectura de certificado, AS-332) — 6 libreto(s): L02-faringitis, L05-gastroenteritis, L06-lumbalgia, L12-certificado, L19-dengue, L25-esguince
9. **[Lo que el asistente no hace o hace lento]** Libreto sin respuesta completa (alguna lectura no respondió) — 1 libreto(s): L18-escabiosis

**Por libreto** (gemini):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 18.2 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | 0.0 % | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 0.67 | 0.00 | — | 100.0 % | 0.0 % |
| L09-cefalea | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 20.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 1.00 | 1.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 25.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta | sin respuesta |
| L19-dengue | A | 9.1 % | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | A | 0.0 % | 1.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 1.00 | 1.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 1.00 | 1.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


# Informe del arnés de evaluación — bateria-final-1611-openai

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-16 01:55:21 → 2026-11-16 02:10:01 · commit `2593cfeb` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): openai `gpt-6.1-sol`
- Juez de la nota: anthropic `claude-sonnet-5` (juez-nota-v2), sin validar
- Prompts: libretos A=libretos-base-2, D=b3-preparation-8+c2-draft-11+d1-problems-9+d1-codes-2+d2-lines-8+d2-mapping-2+d3-exams-4+chart-3+c3-questions-6
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: libretos 25 de libretos/ `d6a6ff06e529` · libretos 62 de catalogo-examenes.json `e19979daac7a`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 1.8391 USD (juez 2: 0.8229 USD)

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| openai | 256 | 256 | 0 | 0 | 0 | 0.0 % [0.0 %; 1.5 %] | 0.0 % [0.0 %; 7.1 %] |
| juez (anthropic) | 50 | 50 | 0 | 0 | 0 | 0.0 % [0.0 %; 7.1 %] | — |
| juez 2 (claude-opus-5) | 50 | 50 | 0 | 0 | 0 | 0.0 % [0.0 %; 7.1 %] | — |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Consulta completa sobre los libretos | openai | 16.2 s | 31.9 s | 15.0 s ✗ | 0.6870 USD | 0.0137 USD |

Juez: 50 intentos, 0.3292 USD.

Juez 2 (contraste): 50 intentos, 0.8229 USD.

## Consulta completa sobre los libretos

| Proveedor | Brazo | Respondidos | Elementos clave omitidos (juez sin validar) | Notas con invención | Notas con ≥ 1 error (omisión o invención) | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | Nota con una cifra que nadie dijo | Medicamento que nadie dijo (nota o receta) | Alérgico o suspendido mostrado en la receta | CIE-10, código completo (F1 por libreto) | CIE-10, categoría (F1 por libreto) | CIE-10, problema con su código entre los 5 | Códigos escritos que la CIE-10 OMS no tiene | Receta, medicamento (F1 por libreto) | Receta, pauta completa (F1 por libreto) | Receta, campos correctos | Exámenes (F1 por libreto) | Signos y medidas exactos | Signos propuestos que no se tomaron (por libreto) | Motivo de consulta propuesto | Certificado pedido, propuesto con sus días | Certificado propuesto sin pedirlo | Certificado con días que nadie dijo (D-270 §1) | Alergias y antecedentes dichos, propuestos | Alergias y antecedentes propuestos sin decirse (por libreto) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| openai | A | 25/25 | 0.0 % [0.0 %; 0.0 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 12.0 % [4.2 %; 30.0 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 94.0 % [84.0 %; 100.0 %] n=25 | 94.0 % [84.0 %; 100.0 %] n=25 | 96.0 % [88.0 %; 100.0 %] n=25 | 4.0 % [0.0 %; 12.0 %] n=25 | 95.9 % [90.5 %; 100.0 %] n=25 | 67.2 % [50.7 %; 83.2 %] n=25 | 89.6 % [83.0 %; 95.5 %] n=25 | 89.7 % [73.2 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 88.0 % [70.0 %; 95.8 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 97.4 % [92.1 %; 100.0 %] n=19 | 28.0 % [12.0 %; 44.0 %] n=25 |
| openai | D | 25/25 | 1.5 % [0.0 %; 3.3 %] n=25 | 4.0 % [0.7 %; 19.5 %] n=25 | 16.0 % [6.4 %; 34.7 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 13.3 %] n=25 | 0.0 % [0.0 %; 49.0 %] n=4 | 84.0 % [70.7 %; 96.0 %] n=25 | 84.0 % [70.7 %; 96.0 %] n=25 | 86.0 % [72.0 %; 98.0 %] n=25 | 6.5 % [0.0 %; 17.4 %] n=23 | 96.0 % [88.0 %; 100.0 %] n=25 | 88.7 % [78.0 %; 96.7 %] n=25 | 93.8 % [85.0 %; 99.3 %] n=25 | 100.0 % [100.0 %; 100.0 %] n=13 | 100.0 % [100.0 %; 100.0 %] n=25 | 0.0 % [0.0 %; 0.0 %] n=25 | 96.0 % [80.5 %; 99.3 %] n=25 | 100.0 % [61.0 %; 100.0 %] n=6 | 0.0 % [0.0 %; 16.8 %] n=19 | 0.0 % [0.0 %; 13.3 %] n=25 | 95.6 % [88.6 %; 100.0 %] n=19 | 4.0 % [0.0 %; 12.0 %] n=25 |

### D − A, caso por caso (mismo proveedor)

| Proveedor | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| openai | Elementos clave omitidos (juez sin validar) | 1.5 % [0.0 %; 3.3 %] | 25 | no concluyente (incluye 0) |
| openai | Notas con invención | -12.0 % [-28.0 %; 4.0 %] | 25 | no concluyente (incluye 0) |
| openai | Con error grave (alérgico o suspendido mostrado, cifra o medicamento que nadie dijo, dosis distinta) | -12.0 % [-24.0 %; 0.0 %] | 25 | no concluyente (incluye 0) |
| openai | CIE-10, código completo (F1 por libreto) | -10.0 % [-22.7 %; -0.7 %] | 25 | peor (excluye 0) |
| openai | Receta, medicamento (F1 por libreto) | 0.1 % [-10.0 %; 8.3 %] | 25 | no concluyente (incluye 0) |

> **Qué es A y qué es D aquí.** A no tiene catálogo (el modelo escribe de memoria); D recibe candidatos del catálogo y una barrera quita lo que no existe, sin corregir nada. El A del §5 ya buscaba en un catálogo plano: esta diferencia se parece más a «C − A más la barrera» que al D − A del §5. La invención cuenta lo que el modelo escribió, en los dos brazos; en D la barrera no lo muestra.


## La consulta completa contra la vara comercial (AS-331…AS-337)

Lo esperado: `libretos-esperado-2` (AS-615: sin las alergias ni las enfermedades que el borrador manda a la ficha).

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 16.0 % | ✓ mínima | 16.0 % | ✓ mínima |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 1.4 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.0 % | ✓ competitiva | 16.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 12.0 % | ✗ no pasa |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.89 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.89 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.99 | ✓ competitiva | 0.95 | ✓ mínima |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.87 | ✓ competitiva | 0.68 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.91 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 86.2 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 93.9 % | — | 90.4 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.015 | [0.000, 0.033] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | 0.000 | [-0.200, 0.200] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.120 | [-0.280, 0.040] | no (el intervalo toca el cero) |
| Error grave | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.100 | [-0.227, -0.007] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.100 | [-0.227, -0.007] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | 0.001 | [-0.100, 0.083] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.215 | [0.068, 0.372] | sí, a favor de D |
| Exámenes (F1 por libreto) | 13 | 0.103 | [0.000, 0.268] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.018 | [-0.053, 0.000] | no (el intervalo toca el cero) |

**Por consulta** (sin el juez; reloj = de la primera llamada a la última respuesta, con lo que no depende entre sí a la vez; suma = sus lecturas una tras otra):

| Brazo | Libretos | Reloj p50 | p90 | máx | Suma p50 | p90 | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 14.1 s | 18.2 s | 24.7 s | 26.8 s | 33.7 s | 0.0209 USD | 12519 · 1084 | 42.1 % | 0 |
| A · modelo a pelo | 25 | 7.2 s | 8.2 s | 8.8 s | 7.2 s | 8.2 s | 0.0066 USD | 1352 · 592 | 78.4 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.9 s | 3.2 s | 3.5 s | 5.0 s ✓ | 0.0029 USD | 2612 | 30144 | 0 | 92.0 % | 4767 |
| note-draft | 25 | 0 | 4.5 s | 5.4 s | 5.8 s | 15.0 s ✓ | 0.1093 USD | 12780 | 36648 | 0 | 74.1 % | 8010 |
| cie10-problems | 25 | 0 | 2.9 s | 5.2 s | 9.4 s | 5.0 s ✗ | 0.0435 USD | 6614 | 32568 | 0 | 83.1 % | 2702 |
| cie10-codes | 31 | 0 | 3.0 s | 5.0 s | 8.2 s | 5.0 s ✗ | 0.0306 USD | 6970 | 0 | 0 | 0.0 % | 1670 |
| prescription-lines | 25 | 0 | 3.9 s | 5.2 s | 8.0 s | 5.0 s ✗ | 0.1122 USD | 24862 | 32520 | 0 | 56.7 % | 5927 |
| prescription-mapping | 25 | 0 | 2.1 s | 2.4 s | 2.7 s | 5.0 s ✓ | 0.0361 USD | 14223 | 0 | 0 | 0.0 % | 768 |
| order-exams | 25 | 0 | 2.6 s | 3.5 s | 4.8 s | 5.0 s ✓ | 0.1114 USD | 47895 | 0 | 0 | 0.0 % | 1566 |
| chart-background | 25 | 0 | 2.6 s | 4.2 s | 4.9 s | 5.0 s ✓ | 0.0717 USD | 29565 | 0 | 0 | 0.0 % | 1258 |
| note-questions | 25 | 0 | 1.3 s | 2.4 s | 4.2 s | 5.0 s ✓ | 0.0038 USD | 35585 | 0 | 0 | 0.0 % | 428 |
| eval-libretos-base | 25 | 0 | 7.2 s | 8.2 s | 8.8 s | 15.0 s ✓ | 0.1653 USD | 7308 | 26496 | 0 | 78.4 % | 14805 |
| eval-juez | 50 | 0 | 2.7 s | 3.1 s | 3.4 s | — | 0.3292 USD | 98486 | 0 | 0 | 0.0 % | 13220 |
| eval-juez-2 | 50 | 0 | 3.6 s | 4.2 s | 5.3 s | — | 0.8229 USD | 98486 | 0 | 0 | 0.0 % | 13220 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L05-gastroenteritis, L23-diarrea-nino
2. **[Invención]** Sección de la nota que nadie dijo — 1 libreto(s): L01-itu
3. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
4. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino, L25-esguince
5. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine, L22-multiproblema
6. **[Omisión]** Nota con elementos clave omitidos (juez) — 3 libreto(s): L08-otitis-nino, L16-parasitosis, L20-bronquitis
7. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
8. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis
9. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.2 s sobre el presupuesto de 5.0 s — 5 libreto(s): L11-alergia-choca, L12-certificado, L17-candidiasis, L20-bronquitis, L22-multiproblema
10. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.0 s sobre el presupuesto de 5.0 s — 4 libreto(s): L05-gastroenteritis, L11-alergia-choca, L15-sin-diagnostico, L21-gastritis-aine
11. **[Lo que el asistente no hace o hace lento]** Lectura cie10-problems: p90 5.2 s sobre el presupuesto de 5.0 s — 3 libreto(s): L15-sin-diagnostico, L21-gastritis-aine, L25-esguince

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 14.3 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.80 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 1.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 1.00 | 1.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 14.3 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 0.80 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 10.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | 1.00 | 100.0 % | 100.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.33 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


## Tiempo por propuesta (brazo D)

Las propuestas que piden dos llamadas: diagnósticos (`cie10-problems` + `cie10-codes`) y receta (`prescription-lines` + `prescription-mapping`). Por consulta, del inicio de su primera llamada al final de la última (intentos respondidos); el cálculo de `E-092-tiempo-por-propuesta/calculo.py`.

| Proveedor | Propuesta | Consultas | p50 | p90 | máx | Consultas con más de 5 s |
|---|---|---|---|---|---|---|
| openai | Diagnósticos | 25 | 6.3 s | 9.1 s | 17.6 s | 23 |
| openai | Receta | 25 | 5.9 s | 7.5 s | 10.5 s | 24 |

## Acuerdo entre jueces

Juez 1 (principal: las cifras de arriba): anthropic claude-sonnet-5. Juez 2 (contraste, mismo prompt `juez-nota-v2`): anthropic claude-opus-5. El juez 2 no cambia ninguna cifra. Hechos: solo los que cuentan como omisión. «Nota con error» según cada juez: la misma regla de arriba con sus veredictos. κ de Cohen, aparte para hechos y para frases. «Con un solo veredicto»: notas en que uno de los dos jueces no respondió, fuera de la comparación.

| Proveedor | Brazo | Notas con los dos | Con un solo veredicto | Hechos de acuerdo | κ hechos | Frases de acuerdo | κ frases | Nota con error: J1 | J2 | Notas de acuerdo |
|---|---|---|---|---|---|---|---|---|---|---|
| openai | D | 25 | 0 | 207/207 (100.0 %) | 1.00 | 280/280 (100.0 %) | — | 4/25 (16.0 %) | 4/25 (16.0 %) | 25/25 (100.0 %) |
| openai | A | 25 | 0 | 207/207 (100.0 %) | — | 328/332 (98.8 %) | 0.00 | 4/25 (16.0 %) | 0/25 (0.0 %) | 21/25 (84.0 %) |

**Desacuerdos** (4; el número es el del hecho en lo esperado o el de la frase en la nota):

| Libreto | Proveedor | Brazo | Qué | Juez 1 | Juez 2 |
|---|---|---|---|---|---|
| L09-cefalea | openai | A | frase 9 | sin respaldo | con respaldo |
| L14-asma-en-ficha | openai | A | frase 12 | sin respaldo | con respaldo |
| L17-candidiasis | openai | A | frase 12 | sin respaldo | con respaldo |
| L23-diarrea-nino | openai | A | frase 8 | sin respaldo | con respaldo |

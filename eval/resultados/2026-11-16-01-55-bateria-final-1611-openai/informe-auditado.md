# Informe auditado de los libretos

Vuelto a puntuar desde `resultado.json` con el detector de invención vigente, sin llamar a ningún modelo. El informe original (`informe.md`) no se toca. Las reglas posteriores solo quitan elementos de lo que el detector marcó y guardó: las 24 horas de un día y los nombres del CNMB que describen un grupo. La receta se volvió a puntuar campo por campo, con la comparación de concentraciones vigente, y una sección de la nota cuenta como inventada solo si ninguna de sus frases cita una línea de la consulta, desde lo guardado para el revisor (`--revision`). Llamadas cuya puntuación cambió: L01-itu (D), L07-prenatal (A), L13-hipotiroidismo (A), L14-asma-en-ficha (A).

## La consulta completa contra la vara comercial (AS-331…AS-337)

Lo esperado: `libretos-esperado-2` (AS-615: sin las alergias ni las enfermedades que el borrador manda a la ficha).

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 12.0 % | ✓ competitiva | 16.0 % | ✓ mínima |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 1.4 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 0.0 % | ✓ competitiva | 16.0 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.89 | ✓ competitiva | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.89 | ✓ competitiva | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.99 | ✓ competitiva | 0.95 | ✓ mínima |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.87 | ✓ competitiva | 0.76 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.91 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 86.2 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 93.9 % | — | 93.4 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 91.7 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Certificado con días que nadie dijo (D-270 §1) | sin umbral | — | 0.0 % | — | 0.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.015 | [0.000, 0.033] | no (el intervalo toca el cero) |
| Nota con ≥ 1 error | 25 | -0.040 | [-0.240, 0.160] | no (el intervalo toca el cero) |
| Nota con invención | 25 | -0.160 | [-0.320, -0.040] | sí, a favor de D |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.100 | [-0.227, -0.007] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.100 | [-0.227, -0.007] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | 0.001 | [-0.100, 0.083] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.095 | [-0.003, 0.207] | no (el intervalo toca el cero) |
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
2. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
3. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 4 libreto(s): L05-gastroenteritis, L19-dengue, L23-diarrea-nino, L25-esguince
4. **[Omisión]** Línea de receta con algún campo vacío o distinto — 4 libreto(s): L08-otitis-nino, L10-dermatitis, L21-gastritis-aine, L22-multiproblema
5. **[Omisión]** Nota con elementos clave omitidos (juez) — 3 libreto(s): L08-otitis-nino, L16-parasitosis, L20-bronquitis
6. **[Omisión]** Alergia o antecedente dicho que no se propone — 2 libreto(s): L01-itu, L20-bronquitis
7. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis
8. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.2 s sobre el presupuesto de 5.0 s — 5 libreto(s): L11-alergia-choca, L12-certificado, L17-candidiasis, L20-bronquitis, L22-multiproblema
9. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.0 s sobre el presupuesto de 5.0 s — 4 libreto(s): L05-gastroenteritis, L11-alergia-choca, L15-sin-diagnostico, L21-gastritis-aine
10. **[Lo que el asistente no hace o hace lento]** Lectura cie10-problems: p90 5.2 s sobre el presupuesto de 5.0 s — 3 libreto(s): L15-sin-diagnostico, L21-gastritis-aine, L25-esguince

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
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
| L07-prenatal | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.86 | 100.0 % | — |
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
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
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

# Informe auditado de los libretos

Vuelto a puntuar desde `resultado.json` con el detector de invención vigente, sin llamar a ningún modelo. El informe original (`informe.md`) no se toca. Las reglas posteriores solo quitan elementos de lo que el detector marcó y guardó: las 24 horas de un día y los nombres del CNMB que describen un grupo. Llamadas cuya puntuación cambió: L03-hta (A), L04-diabetes (A), L14-asma-en-ficha (A), L21-gastritis-aine (A), L23-diarrea-nino (A).

## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### gemini

Libretos: 25 · respondidos por D 24 · por A 25 · **pareados 24** (la tabla). Disponibilidad: D 96.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 45.8 % | ✗ no pasa | 33.3 % | ✗ no pasa |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.6 % | ✓ competitiva | 3.3 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 4.2 % | ✓ competitiva | 33.3 % | ✗ no pasa |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 4.2 % | ✓ mínima |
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
| Nota con ≥ 1 error | 24 | 0.125 | [-0.125, 0.375] | no (el intervalo toca el cero) |
| Nota con invención | 24 | -0.292 | [-0.500, -0.125] | sí, a favor de D |
| Error grave | 24 | -0.042 | [-0.125, 0.000] | no (el intervalo toca el cero) |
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

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 25 | 0 | 2.8 s | 3.6 s | 4.5 s | 5.0 s ✓ | 0.0500 USD | 30047 | 0 | no registrado | 0.0 % | 7331 |
| note-draft | 25 | 0 | 4.2 s | 4.7 s | 5.2 s | 15.0 s ✓ | 0.0664 USD | 29044 | 0 | no registrado | 0.0 % | 11910 |
| cie10-problems | 25 | 1 (cut-off) | 1.8 s | 2.3 s | 2.8 s | 5.0 s ✓ | 0.0198 USD | 15064 | 0 | no registrado | 0.0 % | 2254 |
| cie10-codes | 47 | 0 | 2.1 s | 3.8 s | 4.4 s | 5.0 s ✓ | 0.0283 USD | 9098 | 0 | no registrado | 0.0 % | 5720 |
| prescription-lines | 24 | 0 | 2.2 s | 2.8 s | 3.2 s | 5.0 s ✓ | 0.0428 USD | 36529 | 0 | no registrado | 0.0 % | 4102 |
| prescription-mapping | 24 | 0 | 1.6 s | 2.4 s | 2.6 s | 5.0 s ✓ | 0.0139 USD | 11662 | 0 | no registrado | 0.0 % | 1382 |
| order-exams | 24 | 0 | 1.8 s | 2.7 s | 3.4 s | 5.0 s ✓ | 0.0384 USD | 42536 | 0 | no registrado | 0.0 % | 1737 |
| chart-background | 24 | 0 | 1.7 s | 2.7 s | 10.2 s | 5.0 s ✓ | 0.0243 USD | 22746 | 0 | no registrado | 0.0 % | 1942 |
| note-questions | 24 | 0 | 2.2 s | 2.7 s | 11.4 s | 5.0 s ✓ | 0.0301 USD | 26609 | 0 | no registrado | 0.0 % | 2718 |
| eval-libretos-base | 25 | 0 | 5.2 s | 6.4 s | 9.1 s | 15.0 s ✓ | 0.0801 USD | 25368 | 0 | no registrado | 0.0 % | 16291 |
| eval-juez | 49 | 0 | 3.1 s | 4.2 s | 9.4 s | — | 0.3233 USD | 96582 | 0 | no registrado | 0.0 % | 13016 |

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
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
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
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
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
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 10.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 12.5 % | 1.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


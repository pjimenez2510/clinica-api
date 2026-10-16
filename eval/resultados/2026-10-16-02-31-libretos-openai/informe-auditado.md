# Informe auditado de los libretos

Vuelto a puntuar desde `resultado.json` con el detector de invención vigente, sin llamar a ningún modelo. El informe original (`informe.md`) no se toca. Las reglas posteriores solo quitan elementos de lo que el detector marcó y guardó: las 24 horas de un día y los nombres del CNMB que describen un grupo. Llamadas cuya puntuación cambió: ninguna.

## La consulta completa contra la vara comercial (AS-331…AS-337)

> Los libretos son inventados y «lo esperado» lo escribió el desarrollador: **un médico debe revisarlo antes de citar estas cifras en la tesis**. El juez de las omisiones y las frases sin respaldo es un modelo (ver `manifiesto.json`) y no está validado (κ pendiente). La meta es la tabla «Umbral propuesto» de `investigacion/ia-umbrales-comerciales.md`: una propuesta derivada de cifras publicadas, no un estándar. La tabla se calcula sobre los libretos que respondieron **los dos brazos** con el mismo proveedor; las F1 son micro (sumadas sobre esos libretos).

Definiciones: **invención** = una cifra o un medicamento (principio activo del CNMB) que nadie dijo, una sección que nadie dijo o una frase que el juez no encuentra en la conversación; **error** = invención u omisión de un elemento clave, según un juez sin validar; **grave** = alérgico o suspendido en la receta, dosis distinta de la dicha, cifra o medicamento que nadie dijo (incluye la receta, no solo la nota). Una cifra derivada de otras dichas (producto, semanas en días, IMC, cambio de unidad) no es invención. El diagnóstico no cuenta como omisión de la nota: el borrador no lo escribe (D-249 §2) y se mide en CIE-10. La línea base lleva sus medicamentos al CNMB y sus exámenes al catálogo por nombre solo para puntuarlos; lo que no se encuentra cuenta como mostrado y erróneo. En A cada problema tiene un solo código: su «entre los 5» es su acierto@1.

### openai

Libretos: 25 · respondidos por D 25 · por A 25 · **pareados 25** (la tabla). Disponibilidad: D 100.0 %, A 100.0 %.

| Tarea | Meta mínima | Meta competitiva | D · el asistente | ¿pasa? | A · modelo a pelo | ¿pasa? |
|---|---|---|---|---|---|---|
| Notas con ≥ 1 error (juez sin validar) | ≤ 30 % | ≤ 15 % | 44.0 % | ✗ no pasa | 12.0 % | ✓ competitiva |
| Elementos clave omitidos | ≤ 25 % | ≤ 15 % | 5.9 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| Notas con invención | ≤ 15 % | ≤ 10 % | 0.0 % | ✓ competitiva | 12.0 % | ✓ mínima |
| Consultas con error grave (nota o receta) | ≤ 5 % | ≤ 2 % | 0.0 % | ✓ competitiva | 0.0 % | ✓ competitiva |
| CIE-10, categoría (F1) | ≥ 0.70 | ≥ 0.85 | 0.18 | ✗ no pasa | 0.93 | ✓ competitiva |
| CIE-10, código completo (F1) | ≥ 0.60 | ≥ 0.75 | 0.18 | ✗ no pasa | 0.93 | ✓ competitiva |
| Medicamento, nombre (F1) | ≥ 0.85 | ≥ 0.95 | 0.99 | ✓ competitiva | 0.96 | ✓ competitiva |
| Pauta completa (F1) | ≥ 0.60 | ≥ 0.80 | 0.79 | ✓ mínima | 0.66 | ✓ mínima |
| Exámenes (F1) | sin umbral (MEDIQA-OE ≈ 0,38) | — | 1.00 | — | 0.93 | — |
| CIE-10, problema con su código entre los 5 | sin umbral | — | 27.6 % | — | 96.6 % | — |
| Receta, campos correctos | sin umbral | — | 89.4 % | — | 90.4 % | — |
| Signos y medidas exactos | sin umbral | — | 100.0 % | — | 100.0 % | — |
| Alergias y antecedentes dichos, propuestos | sin umbral | — | 45.8 % | — | 95.8 % | — |
| Certificado pedido (6 libretos), propuesto con sus días | sin umbral | — | no cubierto (AS-332) | — | 100.0 % | — |

No se mide aquí: PDQI-9 y edición: piden médicos que lean y editen las notas; WER y atribución de hablante: los libretos son texto, no audio (los mide `eval:dictado`); Ahorro de tiempo y adopción: se miden con uso real.

**D − A sobre los mismos libretos** (PLAN-ASISTENTE-IA §5: cuenta solo si el intervalo excluye el cero; 10 000 remuestras, semilla 42):

| Métrica | n | D − A | IC 95 % (bootstrap pareado) | ¿Cuenta? |
|---|---|---|---|---|
| Elementos clave omitidos (fracción por libreto) | 25 | 0.061 | [0.033, 0.091] | sí, a favor de A |
| Nota con ≥ 1 error | 25 | 0.320 | [0.080, 0.560] | sí, a favor de A |
| Nota con invención | 25 | -0.120 | [-0.240, 0.000] | no (el intervalo toca el cero) |
| Error grave | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| CIE-10 código (F1 por libreto) | 25 | -0.740 | [-0.880, -0.587] | sí, a favor de A |
| CIE-10 categoría (F1 por libreto) | 25 | -0.740 | [-0.880, -0.587] | sí, a favor de A |
| Receta, medicamento (F1 por libreto) | 25 | -0.007 | [-0.107, 0.073] | no (el intervalo toca el cero) |
| Receta, pauta completa (F1 por libreto) | 25 | 0.093 | [-0.020, 0.227] | no (el intervalo toca el cero) |
| Exámenes (F1 por libreto) | 13 | 0.088 | [0.000, 0.242] | no (el intervalo toca el cero) |
| Signos exactos | 25 | 0.000 | [0.000, 0.000] | no (el intervalo toca el cero) |
| Antecedentes propuestos | 19 | -0.544 | [-0.754, -0.316] | sí, a favor de A |

**Por consulta** (suma de sus lecturas por libreto; sin el juez):

| Brazo | Libretos | Latencia p50 | p90 | máx | Costo medio | Tokens entrada · salida (media) | Tasa de caché | Errores |
|---|---|---|---|---|---|---|---|---|
| D · el asistente | 25 | 37.1 s | 48.8 s | 112.9 s | 0.0255 USD | 10473 · 1175 | 13.5 % | 1 |
| A · modelo a pelo | 25 | 9.5 s | 10.7 s | 13.8 s | 0.0067 USD | 1352 · 598 | 78.4 % | 0 |

**Por lectura** (AS-335; los adaptadores dan la entrada sin lo leído ni lo escrito en caché; la tasa es leídos / (sin caché + leídos + escritos), y donde los escritos no se registraron no es comparable entre proveedores):

| Lectura | Intentos | Errores | p50 | p90 | máx | Presupuesto p90 | Costo | Entrada sin caché | Leídos de caché | Escritos en caché | Tasa de caché | Salida |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| preparation-reading | 26 | 1 (timeout) | 2.7 s | 3.3 s | 4.0 s | 5.0 s ✓ | 0.0043 USD | 1265 | 35241 | no registrado | 96.5 % | 4847 |
| note-draft | 25 | 0 | 5.7 s | 7.7 s | 9.3 s | 15.0 s ✓ | 0.1418 USD | 31140 | 0 | no registrado | 0.0 % | 7952 |
| cie10-problems | 25 | 0 | 4.2 s | 7.6 s | 8.9 s | 5.0 s ✗ | 0.0696 USD | 16068 | 0 | no registrado | 0.0 % | 3749 |
| cie10-codes | 76 | 0 | 3.2 s | 5.1 s | 11.2 s | 5.0 s ✗ | 0.0818 USD | 17036 | 0 | no registrado | 0.0 % | 4777 |
| prescription-lines | 25 | 0 | 4.1 s | 5.1 s | 5.6 s | 5.0 s ✗ | 0.1287 USD | 46418 | 0 | no registrado | 0.0 % | 3590 |
| prescription-mapping | 24 | 0 | 2.2 s | 2.6 s | 4.7 s | 5.0 s ✓ | 0.0360 USD | 13456 | 0 | no registrado | 0.0 % | 910 |
| order-exams | 25 | 0 | 2.0 s | 4.6 s | 6.4 s | 5.0 s ✓ | 0.1025 USD | 44606 | 0 | no registrado | 0.0 % | 1329 |
| chart-background | 25 | 0 | 2.1 s | 3.7 s | 4.8 s | 5.0 s ✓ | 0.0686 USD | 27990 | 0 | no registrado | 0.0 % | 1262 |
| note-questions | 25 | 0 | 1.8 s | 2.2 s | 2.9 s | 5.0 s ✓ | 0.0033 USD | 28602 | 0 | no registrado | 0.0 % | 956 |
| eval-libretos-base | 25 | 0 | 9.5 s | 10.7 s | 13.8 s | 15.0 s ✓ | 0.1668 USD | 7308 | 26496 | no registrado | 78.4 % | 14953 |
| eval-juez | 50 | 0 | 2.9 s | 3.5 s | 4.5 s | — | 0.3302 USD | 98433 | 0 | no registrado | 0.0 % | 13336 |

**Fallos del asistente por prioridad** (brazo D, openai; AS-337):

1. **[Invención]** Código CIE-10 que la lista de la OMS no tiene, escrito por el modelo — 2 libreto(s): L05-gastroenteritis, L23-diarrea-nino
2. **[Invención]** Alergia o antecedente propuesto que no se dijo — 1 libreto(s): L08-otitis-nino
3. **[Omisión]** Problema sin su código CIE-10 entre los cinco — 19 libreto(s): L01-itu, L03-hta, L04-diabetes, L05-gastroenteritis, L08-otitis-nino, L09-cefalea, L10-dermatitis, L12-certificado, L13-hipotiroidismo, L14-asma-en-ficha, L16-parasitosis, L17-candidiasis, L19-dengue, L20-bronquitis, L21-gastritis-aine, L22-multiproblema, L23-diarrea-nino, L24-rinitis, L25-esguince
4. **[Omisión]** Alergia o antecedente dicho que no se propone — 12 libreto(s): L01-itu, L03-hta, L04-diabetes, L08-otitis-nino, L09-cefalea, L12-certificado, L16-parasitosis, L17-candidiasis, L18-escabiosis, L19-dengue, L20-bronquitis, L21-gastritis-aine
5. **[Omisión]** Nota con elementos clave omitidos (juez) — 11 libreto(s): L03-hta, L07-prenatal, L08-otitis-nino, L10-dermatitis, L11-alergia-choca, L12-certificado, L14-asma-en-ficha, L16-parasitosis, L22-multiproblema, L24-rinitis, L25-esguince
6. **[Omisión]** Línea de receta con algún campo vacío o distinto — 6 libreto(s): L07-prenatal, L08-otitis-nino, L10-dermatitis, L14-asma-en-ficha, L21-gastritis-aine, L23-diarrea-nino
7. **[Omisión]** Problema con su código, pero no el primero — 1 libreto(s): L02-faringitis
8. **[Omisión]** Medicamento recetado que no aparece en la receta — 1 libreto(s): L18-escabiosis
9. **[Lo que el asistente no hace o hace lento]** Lectura cie10-problems: p90 7.6 s sobre el presupuesto de 5.0 s — 10 libreto(s): L01-itu, L02-faringitis, L05-gastroenteritis, L10-dermatitis, L13-hipotiroidismo, L15-sin-diagnostico, L19-dengue, L20-bronquitis, L24-rinitis, L25-esguince
10. **[Lo que el asistente no hace o hace lento]** Lectura cie10-codes: p90 5.1 s sobre el presupuesto de 5.0 s — 8 libreto(s): L01-itu, L05-gastroenteritis, L08-otitis-nino, L09-cefalea, L15-sin-diagnostico, L16-parasitosis, L17-candidiasis, L25-esguince
11. **[Lo que el asistente no hace o hace lento]** Certificado pedido que el asistente no propone (no hay lectura de certificado, AS-332) — 6 libreto(s): L02-faringitis, L05-gastroenteritis, L06-lumbalgia, L12-certificado, L19-dengue, L25-esguince
12. **[Lo que el asistente no hace o hace lento]** Lectura prescription-lines: p90 5.1 s sobre el presupuesto de 5.0 s — 3 libreto(s): L01-itu, L02-faringitis, L12-certificado

**Por libreto** (openai):

| Libreto | Brazo | Omitidos | Invención | Grave | CIE-10 F1 | Receta pauta F1 | Exámenes F1 | Signos | Antecedentes |
|---|---|---|---|---|---|---|---|---|---|
| L01-itu | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L01-itu | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 50.0 % |
| L02-faringitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L02-faringitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L03-hta | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L03-hta | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L04-diabetes | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L04-diabetes | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L05-gastroenteritis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L05-gastroenteritis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L06-lumbalgia | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | — |
| L06-lumbalgia | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | — | 100.0 % | — |
| L07-prenatal | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.00 | 0.86 | 100.0 % | — |
| L07-prenatal | D | 11.1 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L08-otitis-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L08-otitis-nino | D | 12.5 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 0.0 % |
| L09-cefalea | A | 0.0 % | 1.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L09-cefalea | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L10-dermatitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L10-dermatitis | D | 14.3 % | 0.00 | 0.00 | 0.00 | 0.50 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L11-alergia-choca | D | 12.5 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | — | 100.0 % | 100.0 % |
| L12-certificado | D | 10.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L13-hipotiroidismo | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 0.00 | 100.0 % | — |
| L13-hipotiroidismo | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | — |
| L14-asma-en-ficha | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L14-asma-en-ficha | D | 12.5 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | 100.0 % |
| L15-sin-diagnostico | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | — |
| L15-sin-diagnostico | D | 0.0 % | 0.00 | 0.00 | 0.67 | 1.00 | 1.00 | 100.0 % | — |
| L16-parasitosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L16-parasitosis | D | 12.5 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L17-candidiasis | A | 0.0 % | 1.00 | 0.00 | 1.00 | 0.50 | — | 100.0 % | 100.0 % |
| L17-candidiasis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 0.0 % |
| L18-escabiosis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | 100.0 % |
| L18-escabiosis | D | 0.0 % | 0.00 | 0.00 | 0.67 | 0.00 | — | 100.0 % | 0.0 % |
| L19-dengue | A | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L19-dengue | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 0.0 % |
| L20-bronquitis | A | 0.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L20-bronquitis | D | 0.0 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 66.7 % |
| L21-gastritis-aine | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L21-gastritis-aine | D | 0.0 % | 0.00 | 0.00 | 0.50 | 0.50 | 1.00 | 100.0 % | 0.0 % |
| L22-multiproblema | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | 1.00 | 100.0 % | — |
| L22-multiproblema | D | 20.0 % | 0.00 | 0.00 | 0.50 | 1.00 | 1.00 | 100.0 % | — |
| L23-diarrea-nino | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.00 | — | 100.0 % | — |
| L23-diarrea-nino | D | 0.0 % | 0.00 | 0.00 | 0.00 | 0.00 | — | 100.0 % | — |
| L24-rinitis | A | 0.0 % | 0.00 | 0.00 | 1.00 | 0.67 | — | 100.0 % | 100.0 % |
| L24-rinitis | D | 25.0 % | 0.00 | 0.00 | 0.00 | 1.00 | — | 100.0 % | 100.0 % |
| L25-esguince | A | 0.0 % | 0.00 | 0.00 | 1.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |
| L25-esguince | D | 12.5 % | 0.00 | 0.00 | 0.00 | 1.00 | 1.00 | 100.0 % | 100.0 % |


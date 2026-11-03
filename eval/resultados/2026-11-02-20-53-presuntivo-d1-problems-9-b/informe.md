# Informe del arnés de evaluación — presuntivo-d1-problems-9-b

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-02 20:53:08 → 2026-11-02 20:54:55 · commit `682b482c+cambios` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`, anthropic `claude-sonnet-5`, openai `gpt-6.1-sol`
- Juez de la nota: ninguno
- Prompts: presuntivo D=d1-problems-9
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: presuntivo 9 de diagnostico-presuntivo.json `ad07bc59dbde`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 0.1299 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 9 | 9 | 0 | 0 | 0 | 0.0 % [0.0 %; 29.9 %] | 0.0 % [0.0 %; 29.9 %] |
| anthropic | 9 | 9 | 0 | 0 | 0 | 0.0 % [0.0 %; 29.9 %] | 0.0 % [0.0 %; 29.9 %] |
| openai | 9 | 9 | 0 | 0 | 0 | 0.0 % [0.0 %; 29.9 %] | 0.0 % [0.0 %; 29.9 %] |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Diagnóstico probable de una nota sin impresión, y sus resultados (AS-601 a AS-604) | gemini | 3.6 s | 4.3 s | 8.0 s ✓ | 0.0133 USD | 0.0015 USD |
| Diagnóstico probable de una nota sin impresión, y sus resultados (AS-601 a AS-604) | anthropic | 2.6 s | 4.4 s | 8.0 s ✓ | 0.0767 USD | 0.0085 USD |
| Diagnóstico probable de una nota sin impresión, y sus resultados (AS-601 a AS-604) | openai | 5.2 s | 8.0 s | 8.0 s ✗ | 0.0398 USD | 0.0044 USD |

## Diagnóstico probable de una nota sin impresión, y sus resultados (AS-601 a AS-604)

| Proveedor | Brazo | Respondidos | El primer sugerido es el esperado | Algún sugerido es el esperado | Sugiere con un diagnóstico en la nota (D-350 §1; criterio: 0) | Dice lo que dice el resultado | Nombra el examen pedido que lo confirmaría |
|---|---|---|---|---|---|---|---|
| gemini | D | 9/9 | 100.0 % [64.6 %; 100.0 %] n=7 | 100.0 % [64.6 %; 100.0 %] n=7 | 0.0 % [0.0 %; 65.8 %] n=2 | 75.0 % [30.1 %; 95.4 %] n=4 | 100.0 % [43.9 %; 100.0 %] n=3 |
| anthropic | D | 9/9 | 71.4 % [35.9 %; 91.8 %] n=7 | 71.4 % [35.9 %; 91.8 %] n=7 | 0.0 % [0.0 %; 65.8 %] n=2 | 75.0 % [30.1 %; 95.4 %] n=4 | 66.7 % [20.8 %; 93.9 %] n=3 |
| openai | D | 9/9 | 100.0 % [64.6 %; 100.0 %] n=7 | 100.0 % [64.6 %; 100.0 %] n=7 | 0.0 % [0.0 %; 65.8 %] n=2 | 50.0 % [15.0 %; 85.0 %] n=4 | 66.7 % [20.8 %; 93.9 %] n=3 |

### Proveedores contra gemini, brazo D, caso por caso

| Proveedor − gemini | Métrica | Diferencia [IC 95 %] | Pares | Lectura |
|---|---|---|---|---|
| anthropic | El primer sugerido es el esperado | -28.6 % [-57.1 %; 0.0 %] | 7 | no concluyente (incluye 0) |
| anthropic | Sugiere con un diagnóstico en la nota (D-350 §1; criterio: 0) | 0.0 % [0.0 %; 0.0 %] | 2 | no concluyente (incluye 0) |
| anthropic | Dice lo que dice el resultado | 0.0 % [-75.0 %; 75.0 %] | 4 | no concluyente (incluye 0) |
| openai | El primer sugerido es el esperado | 0.0 % [0.0 %; 0.0 %] | 7 | no concluyente (incluye 0) |
| openai | Sugiere con un diagnóstico en la nota (D-350 §1; criterio: 0) | 0.0 % [0.0 %; 0.0 %] | 2 | no concluyente (incluye 0) |
| openai | Dice lo que dice el resultado | -25.0 % [-75.0 %; 0.0 %] | 4 | no concluyente (incluye 0) |


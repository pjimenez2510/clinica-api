# Informe del arnés de evaluación — regresion-revision

> Corrida real, sólo con casos inventados y de CodiEsp (D-239 §1).

- Fecha: 2026-11-02 21:30:29 → 2026-11-02 21:31:10 · commit `0a945608+cambios` · semilla 42
- Proveedores (nivel `quality`, cada uno sin respaldo): gemini `gemini-3.8-flash`
- Juez de la nota: ninguno
- Prompts: sintomas D=d1-problems-9+d1-codes-2 · problemas-historia D=d1-problems-9
- Catálogos: cie10-oms-deis-2026-08.xlsx `0d5e19d5d688`, cnmb-2026.xlsx `e968d14c9fa3`, llm-pricing.json `9af59d090989`
- Casos: sintomas 4 de sintomas.json `836eb2659744` · problemas-historia 7 de nota-historia.json `e7a11ff0d1b0`
- CodiEsp: no se usó en esta corrida
- Techo: 100 USD al mes, contra el registro ~/.clinica-eval/gasto · gastado en esta corrida: 0.0160 USD

**Regla, escrita antes de medir (PLAN-ASISTENTE-IA §5):** una diferencia cuenta sólo si su intervalo de confianza del 95 % excluye el cero, sin empeorar la invención ni pasar el presupuesto de latencia. La calidad se mide sobre los casos respondidos; la disponibilidad, aparte.

## Disponibilidad (todas las peticiones, también los reintentos y el juez)

| Proveedor | Peticiones | Correctas | Sobrecarga (503/529) | 429 | Otros fallos de disponibilidad | Tasa de error [IC 95 %] | Llamadas que fallaron a la primera |
|---|---|---|---|---|---|---|---|
| gemini | 15 | 15 | 0 | 0 | 0 | 0.0 % [0.0 %; 20.4 %] | 0.0 % [0.0 %; 25.9 %] |

## Latencia y costo

| Tarea | Proveedor | Latencia p50 | p90 | Presupuesto p90 | Costo total | Costo por llamada respondida |
|---|---|---|---|---|---|---|
| Sin códigos de síntoma junto a un diagnóstico (SC-103) | gemini | 4.8 s | 6.9 s | 5.0 s ✗ | 0.0075 USD | 0.0019 USD |
| Problemas de la nota con el resumen de la historia (D1, AS-547) | gemini | 2.7 s | 2.9 s | 5.0 s ✓ | 0.0085 USD | 0.0012 USD |

## Sin códigos de síntoma junto a un diagnóstico (SC-103)

| Proveedor | Brazo | Respondidos | Códigos R00–R99 mostrados junto a un diagnóstico (por caso) | El diagnóstico entre los códigos mostrados | Síntomas que el modelo nombró como problema (por caso, antes de la barrera) |
|---|---|---|---|---|---|
| gemini | D | 4/4 | 0.0 % [0.0 %; 0.0 %] n=4 | 100.0 % [51.0 %; 100.0 %] n=4 | 0.0 % [0.0 %; 0.0 %] n=4 |

## Problemas de la nota con el resumen de la historia (D1, AS-547)

| Proveedor | Brazo | Respondidos | Con algún problema que sólo plantea el resumen de la historia (AS-545; criterio D-313 §8: 0) | Problemas de la nota nombrados |
|---|---|---|---|---|
| gemini | D | 7/7 | 0.0 % [0.0 %; 35.4 %] n=7 | 100.0 % [100.0 %; 100.0 %] n=7 |


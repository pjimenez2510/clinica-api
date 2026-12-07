import {
  ANTHROPIC_MODELS,
  ANTHROPIC_THINKING_DISABLED,
  GEMINI_MODELS,
  GEMINI_THINKING_LEVEL,
  OPENAI_MODELS,
  OPENAI_REASONING_EFFORT,
} from '../../src/modules/ai-gateway/infrastructure/model-routing.ts';
import type { RunMetadata } from '../report.ts';
import type { AnyTask } from '../runner.ts';
import type { EvalCase } from '../task.ts';

import { LIBRETOS_EXPECTED_VERSION } from './cases.ts';

/** How each provider is called, as `*.provider.ts` sends it (no temperature, no top_p). */
function callParameters(name: string, model: string) {
  const reasoning =
    name === 'gemini'
      ? `thinkingLevel ${GEMINI_THINKING_LEVEL}`
      : name === 'anthropic'
        ? model === ANTHROPIC_MODELS.quality
          ? ANTHROPIC_THINKING_DISABLED.quality ? 'thinking disabled' : 'thinking por defecto' // prettier-ignore
          : 'sin ajuste de razonamiento'
        : name === 'openai'
          ? `reasoning.effort ${model === OPENAI_MODELS.quality ? OPENAI_REASONING_EFFORT.quality : OPENAI_REASONING_EFFORT.fast}` // prettier-ignore
          : 'proveedor falso';
  return {
    temperature: 'no se envía: la del proveedor por defecto',
    top_p: 'no se envía: el del proveedor por defecto',
    razonamiento: reasoning,
    salida: 'JSON con el esquema de la lectura (structured output)',
  };
}

const FAST: Readonly<Record<string, string>> = { gemini: GEMINI_MODELS.fast, anthropic: ANTHROPIC_MODELS.fast, openai: OPENAI_MODELS.fast }; // prettier-ignore

/**
 * The manifest of a run of the libretos: every parameter needed to repeat
 * it or cite it — who was asked with which model and settings, the prompt
 * of each reading, the catalogues, the code, the date and the libretos.
 */
export function libretosManifest(input: {
  meta: RunMetadata;
  task: AnyTask;
  cases: readonly EvalCase[];
  providerCap: number | undefined;
}) {
  const { meta, task, cases } = input;
  const [first] = cases;
  const maxTokens = (arm: 'A' | 'D') =>
    first === undefined ? {} : Object.fromEntries((task.estimateRequests?.(first, arm) ?? []).map((request) => [request.purpose, { tier: request.tier, max_tokens: request.maxTokens ?? null }])); // prettier-ignore
  const versions = String(task.promptVersions.D ?? '').split('+');
  const stages = Object.keys(maxTokens('D'));
  return {
    entrega: 'feat/ia-bateria-libretos (AS-330…AS-338)',
    etiqueta: meta.label,
    falso: meta.fake,
    inicio: `${meta.startedAt} America/Guayaquil`,
    fin: `${meta.finishedAt} America/Guayaquil`,
    commit: meta.commit,
    semilla: meta.seed,
    techoMensualUsd: meta.ceilingUsd ?? null,
    topePorProveedorUsd: input.providerCap ?? null,
    proveedores: meta.providers.map(({ name, model }) => ({
      nombre: name,
      modelo: model,
      modeloNivelRapido: FAST[name] ?? model,
      usoDelNivelRapido: 'solo la lectura de la preparación (tier fast)',
      parametros: { calidad: callParameters(name, model), rapido: callParameters(name, FAST[name] ?? model) }, // prettier-ignore
    })),
    sinClave: meta.withoutKey,
    juez: meta.judge === null ? null : { ...meta.judge, max_tokens: 2_000, parametros: callParameters(meta.judge.name, meta.judge.model) }, // prettier-ignore
    brazosMedidos: [...task.arms],
    brazos: {
      D: { descripcion: 'las lecturas del producto en el orden de la pantalla', lecturas: stages.map((purpose, at) => ({ lectura: purpose, version: versions[at] ?? null, ...maxTokens('D')[purpose] })) }, // prettier-ignore
      A: { descripcion: 'el modelo a pelo: un solo prompt, sin catálogo ni barrera', version: task.promptVersions.A ?? null, lecturas: maxTokens('A') }, // prettier-ignore
    },
    catalogos: meta.catalogues,
    casos: {
      conjuntos: meta.cases,
      /** AS-615. What a note is expected to keep changed in 2: the chart left to the chart. */
      esperado: LIBRETOS_EXPECTED_VERSION,
      n: cases.length,
      ids: cases.map((each) => each.id),
    },
  };
}

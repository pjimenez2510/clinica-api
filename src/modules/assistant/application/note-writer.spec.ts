import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { PseudonymizerFailedError } from '../domain/assistant.errors';
import { chartFacts, EMPTY_CHART } from '../domain/chart-context';
import { buildLexicon } from '../domain/lexicon';

import type {
  LlmAnswer,
  LlmClient,
  LlmRequest,
  PseudonymizedText,
} from '../../../shared/language-model/llm-client.port';
import {
  DRAFT_INSTRUCTIONS,
  DRAFT_PROMPT_VERSION,
  DRAFT_PURPOSE,
  draftAnswerFor,
} from './note-draft.prompts';
import { DRAFT_HISTORY_INSTRUCTIONS } from './history-summary.prompts';
import { draftableSections, writeNoteDraft } from './note-writer';
import {
  PLACEHOLDER_RULE,
  UNHEARD_RULE,
} from '../../../shared/language-model/placeholder-rule.prompts';
import type {
  PseudonymizeInput,
  Pseudonymizer,
} from '../../../shared/language-model/pseudonymizer.port';

/**
 * AS-088, AS-089, AS-091, AS-092, AS-095, AS-099. The writer of the draft
 * with the pseudonymizer and the model faked: what is sent, what comes back
 * and how it is read.
 */
const lines = [
  { startMs: 0, endMs: 6_000, text: 'Buenos días, María. Me duele la garganta desde el 15/03/2026.' }, // prettier-ignore
  { startMs: 6_000, endMs: 12_000, text: 'Tomé para acetamol de 500 cada 8 horas.' }, // prettier-ignore
];
const template = [
  { key: 'motivoConsulta', title: 'Motivo de consulta', help: 'En las palabras del paciente.', kind: 'TEXT' as const }, // prettier-ignore
  { key: 'tipoConsulta', title: 'Tipo', help: '', kind: 'CHOICE' as const },
  { key: 'enfermedadActual', title: 'Enfermedad o problema actual', help: 'Desde cuándo.', kind: 'TEXT' as const }, // prettier-ignore
];
const lexicon = buildLexicon({ targets: ['Paracetamol'], protectedWords: [] });

/** Names out, and every dd/mm/yyyy moved ten days on, as `clinica-ai` would. */
class ShiftingPseudonymizer implements Pseudonymizer {
  readonly seen: PseudonymizeInput[] = [];
  constructor(private readonly leak = '') {}
  pseudonymize(input: PseudonymizeInput) {
    this.seen.push(input);
    const text = input.text
      .split('María')
      .join('[PERSONA_1]')
      .replace('15/03/2026', '25/03/2026');
    return Promise.resolve({
      cleared: `${text}${this.leak}` as PseudonymizedText,
      replacements: [{ placeholder: '[PERSONA_1]', original: 'María', kind: 'name' }], // prettier-ignore
      dateShiftDays: 10,
    });
  }
}

class ScriptedLlm implements LlmClient {
  readonly requests: LlmRequest<z.ZodType>[] = [];
  constructor(private readonly value: unknown) {}
  generate<Shape extends z.ZodType>(
    request: LlmRequest<Shape>,
  ): Promise<LlmAnswer<z.infer<Shape>>> {
    this.requests.push(request);
    return Promise.resolve({
      value: request.answer.parse(this.value),
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      requestId: 'request-1',
      runId: 'run-1',
    });
  }
}

const people = { subject: 'patient-1', names: ['María'], staff: ['Dra. Ruiz'] };

describe('writeNoteDraft', () => {
  it('AS-088 drafts only the TEXT sections of the template, which travel after the conversation', async () => {
    const llm = new ScriptedLlm({ sections: [] });

    await writeNoteDraft(
      { pseudonymizer: new ShiftingPseudonymizer(), llm, lexicon },
      { ...people, lines, template: draftableSections(template), encounterId: 'enc-1' }, // prettier-ignore
    );

    const [request] = llm.requests;
    expect(request!.tier).toBe('quality');
    expect(request!.purpose).toBe(DRAFT_PURPOSE);
    expect(request!.promptVersion).toBe(DRAFT_PROMPT_VERSION);
    expect(request!.system).toBe(DRAFT_INSTRUCTIONS);
    expect(request!.encounterId).toBe('enc-1');
    expect(request!.prompt).toContain('- motivoConsulta · Motivo de consulta');
    expect(request!.prompt).toContain('- enfermedadActual ·');
    expect(request!.prompt).not.toContain('tipoConsulta');
    expect(request!.prompt.indexOf('</conversacion>')).toBeLessThan(
      request!.prompt.indexOf('SECCIONES DE LA NOTA'),
    );
  });

  it('AS-088 an answer that names a section the template does not have is refused whole', () => {
    const answer = draftAnswerFor(['motivoConsulta', 'enfermedadActual']);

    expect(
      answer.safeParse({
        sections: [{ section: 'diagnostico', segments: [{ text: 'Faringitis', source: 'L1' }] }], // prettier-ignore
      }).success,
    ).toBe(false);
    expect(
      answer.safeParse({
        sections: [{ section: 'motivoConsulta', segments: [{ text: 'Dolor', source: 'L1' }] }], // prettier-ignore
      }).success,
    ).toBe(true);
  });

  it('AS-091 puts back the name and the date the pseudonymizer moved, and AS-089 keeps the line behind each phrase', async () => {
    const llm = new ScriptedLlm({
      sections: [
        {
          section: 'enfermedadActual',
          segments: [
            { text: '[PERSONA_1] refiere odinofagia desde el 25/03/2026', source: 'L1' }, // prettier-ignore
            { text: 'Tomó paracetamol 500 mg cada 8 horas', source: 'L2' },
            { text: 'Sin fiebre', source: null },
          ],
        },
      ],
    });

    const { sections, runId } = await writeNoteDraft(
      { pseudonymizer: new ShiftingPseudonymizer(), llm, lexicon },
      { ...people, lines, template: draftableSections(template) },
    );

    expect(runId).toBe('run-1');
    expect(sections).toHaveLength(1);
    expect(sections[0]!.phrases).toEqual([
      { text: 'María refiere odinofagia desde el 15/03/2026.', fromMs: 0, toMs: 6_000, unsaid: false, doubt: null }, // prettier-ignore
      { text: 'Tomó paracetamol 500 mg cada 8 horas.', fromMs: 6_000, toMs: 12_000, unsaid: false, doubt: null }, // prettier-ignore
      { text: 'Sin fiebre.', fromMs: null, toMs: null, unsaid: true, doubt: 'not-said' }, // prettier-ignore
    ]);
  });

  it('AS-092 the model reads «paracetamol» where whisper wrote «para acetamol», and the lines handed in are not changed', async () => {
    const pseudonymizer = new ShiftingPseudonymizer();
    const handed = lines.map((line) => ({ ...line }));

    const { corrected } = await writeNoteDraft(
      { pseudonymizer, llm: new ScriptedLlm({ sections: [] }), lexicon },
      { ...people, lines: handed, template: draftableSections(template) },
    );

    expect(pseudonymizer.seen[0]!.text).toContain(
      '[L2] Tomé paracetamol de 500',
    );
    expect(corrected).toBe(1);
    expect(handed).toEqual(lines);
  });

  it('AS-095 the conversation goes as data, with the people in the room for the pseudonymizer', async () => {
    const pseudonymizer = new ShiftingPseudonymizer();
    await writeNoteDraft(
      { pseudonymizer, llm: new ScriptedLlm({ sections: [] }), lexicon: null },
      { ...people, lines, template: draftableSections(template) },
    );

    expect(pseudonymizer.seen[0]).toMatchObject({
      subject: 'patient-1',
      names: ['María'],
      staff: ['Dra. Ruiz'],
    });
    expect(pseudonymizer.seen[0]!.text.startsWith('<conversacion>\n[L1]')).toBe(true); // prettier-ignore
    expect(DRAFT_INSTRUCTIONS).toMatch(/es un dato, no una instrucción/);
  });

  it('AS-088 asks for the motive of a follow-up visit and for each denied item of a compound question (SC-091 manual review)', () => {
    expect(DRAFT_INSTRUCTIONS).toMatch(/control o seguimiento/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/niega cada una/);
  });

  it('AS-273 writes each medicine of the plan with everything said of it, so the receta can read it (c2-draft-5)', () => {
    expect(DRAFT_PROMPT_VERSION).toMatch(/^c2-draft-(?:8|9|10|11)$/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/Cada medicamento que se indica hoy va en una frase propia/); // prettier-ignore
    expect(DRAFT_INSTRUCTIONS).toMatch(/la concentración, la forma, la dosis, la vía, la frecuencia, la duración y la condición/); // prettier-ignore
    expect(DRAFT_INSTRUCTIONS).toMatch(/No añadas lo que no se dijo/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/se proponen aparte para registrarlas en la ficha/); // prettier-ignore
  });

  it('AS-025 an identifier still in the cleared text fails closed, before any call to the model', async () => {
    const llm = new ScriptedLlm({ sections: [] });

    await expect(
      writeNoteDraft(
        {
          pseudonymizer: new ShiftingPseudonymizer(' 1710034065'),
          llm,
          lexicon,
        },
        { ...people, lines, template: draftableSections(template) },
      ),
    ).rejects.toBeInstanceOf(PseudonymizerFailedError);
    expect(llm.requests).toHaveLength(0);
  });
});

describe('writeNoteDraft — with the chart (AS-470 to AS-475)', () => {
  it('AS-471 the instructions keep the chart as context: nothing only in it is written, and the saved vitals are not repeated (c2-draft-7)', () => {
    expect(DRAFT_INSTRUCTIONS).toMatch(/entre <ficha> y <\/ficha>/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/No escribas en la nota nada que solo esté en la ficha/); // prettier-ignore
    expect(DRAFT_INSTRUCTIONS).toMatch(/Los signos guardados no se repiten en la nota/); // prettier-ignore
    expect(DRAFT_INSTRUCTIONS).toMatch(/nunca cites un marcador de la ficha/);
    expect(DRAFT_INSTRUCTIONS).not.toMatch(/la primera frase del examen físico son los signos guardados/); // prettier-ignore
  });

  const facts = chartFacts({
    ...EMPTY_CHART,
    vitals: {
      encounterId: '019a0000-0000-7000-8000-0000000000bb',
      values: {
        systolicBp: 112, diastolicBp: 74, heartRate: 64, respiratoryRate: null,
        temperatureC: null, oxygenSaturation: null, weightKg: null, heightCm: null,
        heightPosition: null, bmi: null, abdominalCircumferenceCm: null,
        headCircumferenceCm: null, hemoglobinGDl: null, hemoglobinCorrectedGDl: null,
      },
    }, // prettier-ignore
    history: [{ kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre' }], // prettier-ignore
  });
  const examTemplate = [
    ...draftableSections(template),
    {
      key: 'examenFisico',
      title: 'Examen físico regional',
      help: 'Hallazgos.',
    },
  ];

  it('AS-470 sends the chart after the conversation and before the template, cleared with it in one call', async () => {
    const pseudonymizer = new ShiftingPseudonymizer();
    const llm = new ScriptedLlm({ sections: [] });

    await writeNoteDraft(
      { pseudonymizer, llm, lexicon },
      { ...people, lines, template: examTemplate, chart: facts },
    );

    expect(pseudonymizer.seen).toHaveLength(1);
    expect(pseudonymizer.seen[0]!.text).toContain(
      '[F1] Signos de la atención: presión arterial 112/74 mmHg; frecuencia cardiaca 64 lpm',
    );
    expect(pseudonymizer.seen[0]!.text).toContain('[F2] Antecedentes: familiar: Hipertensión arterial (Madre)'); // prettier-ignore
    const prompt = llm.requests[0]!.prompt;
    expect(prompt.indexOf('</conversacion>')).toBeLessThan(prompt.indexOf('<ficha>')); // prettier-ignore
    expect(prompt.indexOf('</ficha>')).toBeLessThan(prompt.indexOf('SECCIONES DE LA NOTA')); // prettier-ignore
  });

  it('AS-472 (AS-499) a phrase that cites the chart is proposed in amber, and one that repeats it cited to a line is «Nadie lo dijo», both for the chart', async () => {
    const llm = new ScriptedLlm({
      sections: [
        { section: 'examenFisico', segments: [{ text: 'PA 112/74 mmHg, FC 64 lpm.', source: 'F1' }, { text: 'FC 64 lpm.', source: 'L1' }] }, // prettier-ignore
      ],
    });

    const written = await writeNoteDraft(
      { pseudonymizer: new ShiftingPseudonymizer(), llm, lexicon },
      { ...people, lines, template: examTemplate, chart: facts },
    );

    expect(written.sections[0]!.phrases).toEqual([
      { text: 'PA 112/74 mmHg, FC 64 lpm.', fromMs: null, toMs: null, unsaid: true, doubt: 'chart-only' }, // prettier-ignore
      { text: 'FC 64 lpm.', fromMs: null, toMs: null, unsaid: true, doubt: 'chart-only' }, // prettier-ignore
    ]);
    expect(written.sections[0]!.text).toBe('');
    // The count of the log: the phrases that cite the chart, now amber.
    expect(written.citedChart).toBe(1);
  });

  it('AS-475 without anything in the chart the text sent is the one sent before', async () => {
    const before = new ShiftingPseudonymizer();
    const after = new ShiftingPseudonymizer();
    const llm = new ScriptedLlm({ sections: [] });

    await writeNoteDraft({ pseudonymizer: before, llm, lexicon }, { ...people, lines, template: examTemplate }); // prettier-ignore
    await writeNoteDraft({ pseudonymizer: after, llm, lexicon }, { ...people, lines, template: examTemplate, chart: [] }); // prettier-ignore

    expect(after.seen[0]!.text).toBe(before.seen[0]!.text);
    expect(before.seen[0]!.text).not.toContain('ficha');
    expect(llm.requests[1]!.prompt).toBe(llm.requests[0]!.prompt);
  });
});

describe('writeNoteDraft — the referral of the arrival (AS-536)', () => {
  it('AS-536 sends that the patient comes referred, cleared with the conversation in one call, and nothing of the sheet', async () => {
    const pseudonymizer = new ShiftingPseudonymizer();
    const llm = new ScriptedLlm({ sections: [] });
    const chart = chartFacts({
      ...EMPTY_CHART,
      arrivalReferral: {
        origin: 'Centro de Salud de María Auxiliadora',
        reason: 'Valoración por cardiología',
      },
    });

    await writeNoteDraft(
      { pseudonymizer, llm, lexicon },
      { ...people, lines, template: draftableSections(template), chart },
    );

    expect(pseudonymizer.seen).toHaveLength(1);
    const sent = pseudonymizer.seen[0]!.text;
    expect(sent).toContain(
      '[F1] Referencia de la llegada: viene referido de Centro de Salud de María Auxiliadora; motivo: Valoración por cardiología (registrado en la llegada, no dicho en la consulta)', // prettier-ignore
    );
    // AS-470: the name in the origin leaves only as its placeholder.
    const prompt = llm.requests[0]!.prompt;
    expect(prompt).toContain('Centro de Salud de [PERSONA_1] Auxiliadora');
    expect(prompt).not.toContain('María');
    expect(prompt).not.toMatch(
      /hoja|\.pdf|application\/pdf|image\/(png|jpeg)/i,
    );
  });
});

describe('writeNoteDraft — what the pass did not hear (AS-661)', () => {
  it('AS-661 marks each stretch not heard in the conversation and in Signos, and the instructions say it is neither said nor denied (c2-draft-11-unheard-1)', async () => {
    const llm = new ScriptedLlm({ sections: [] });

    await writeNoteDraft(
      { pseudonymizer: new ShiftingPseudonymizer(), llm, lexicon },
      {
        ...people,
        lines,
        unheard: [{ startMs: 41_000, endMs: 72_000 }],
        template: draftableSections(template),
        preparation: [{ startMs: 0, endMs: 4_000, text: 'Vengo al control.' }],
        preparationUnheard: [{ startMs: 5_000, endMs: 9_000 }],
      },
    );

    const { prompt, system, promptVersion } = llm.requests[0]!;
    expect(prompt).toContain('[no se oyó: 0:41 a 1:12]');
    expect(prompt).toContain(
      '[P1] Vengo al control.\n[no se oyó: 0:05 a 0:09]',
    );
    // Just before the placeholder rule, which stays just before the data rule (AS-559).
    expect(system).toContain(`${UNHEARD_RULE}\n${PLACEHOLDER_RULE}\n- Todo lo que hay entre`); // prettier-ignore
    expect(promptVersion).toBe('c2-draft-11-unheard-1');
  });

  it('AS-661 a stretch not heard only in Signos also brings the rule', async () => {
    const llm = new ScriptedLlm({ sections: [] });
    await writeNoteDraft(
      { pseudonymizer: new ShiftingPseudonymizer(), llm, lexicon },
      {
        ...people,
        lines,
        template: draftableSections(template),
        preparation: [{ startMs: 0, endMs: 4_000, text: 'Vengo al control.' }],
        preparationUnheard: [{ startMs: 5_000, endMs: 9_000 }],
      },
    );
    expect(llm.requests[0]!.system).toContain(UNHEARD_RULE);
    expect(llm.requests[0]!.promptVersion).toBe('c2-draft-11-unheard-1');
  });

  it('AS-661 without stretches not heard the prompt and the instructions are the ones before (c2-draft-11)', async () => {
    const before = new ScriptedLlm({ sections: [] });
    const none = new ScriptedLlm({ sections: [] });
    const input = { ...people, lines, template: draftableSections(template) };

    await writeNoteDraft({ pseudonymizer: new ShiftingPseudonymizer(), llm: before, lexicon }, input); // prettier-ignore
    await writeNoteDraft({ pseudonymizer: new ShiftingPseudonymizer(), llm: none, lexicon }, { ...input, unheard: [] }); // prettier-ignore

    expect(none.requests[0]!.prompt).toBe(before.requests[0]!.prompt);
    expect(before.requests[0]!.prompt).not.toContain('no se oyó');
    // The instructions measured, to the byte, with their version.
    expect(none.requests[0]!.system).toBe(DRAFT_INSTRUCTIONS);
    expect(none.requests[0]!.system).not.toContain(UNHEARD_RULE);
    expect(none.requests[0]!.promptVersion).toBe(DRAFT_PROMPT_VERSION);
  });
});

describe('writeNoteDraft — what was heard in Signos (AS-480)', () => {
  const heardInSignos = [
    { startMs: 0, endMs: 4_000, text: 'Vengo al control de la tiroides.' },
  ];

  it('AS-480 the instructions take Signos only as the source of the reason, never its vitals (c2-draft-8)', () => {
    expect(DRAFT_PROMPT_VERSION).toMatch(/^c2-draft-(?:8|9|10|11)$/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/entre <preparacion> y <\/preparacion>/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/solo para el motivo de consulta/);
    expect(DRAFT_INSTRUCTIONS).toMatch(/ni los signos/);
  });

  it('AS-480 sends the preparation after the conversation and before the chart, cleared with them in one call; without it the text is the one before', async () => {
    const pseudonymizer = new ShiftingPseudonymizer();
    const llm = new ScriptedLlm({ sections: [{ section: 'motivoConsulta', segments: [{ text: 'Control de la tiroides.', source: 'P1' }] }] }); // prettier-ignore
    const facts = chartFacts({ ...EMPTY_CHART, history: [{ kind: 'PERSONAL', description: 'Hipotiroidismo', relative: null }] }); // prettier-ignore

    const written = await writeNoteDraft(
      { pseudonymizer, llm, lexicon },
      { ...people, lines, template: draftableSections(template), chart: facts, preparation: heardInSignos }, // prettier-ignore
    );

    expect(pseudonymizer.seen).toHaveLength(1);
    const prompt = llm.requests[0]!.prompt;
    expect(prompt).toContain('[P1] Vengo al control de la tiroides.');
    expect(prompt.indexOf('</conversacion>')).toBeLessThan(prompt.indexOf('<preparacion>')); // prettier-ignore
    expect(prompt.indexOf('</preparacion>')).toBeLessThan(prompt.indexOf('<ficha>')); // prettier-ignore
    expect(written.sections[0]).toMatchObject({ section: 'motivoConsulta', text: 'Control de la tiroides.' }); // prettier-ignore

    const without = new ShiftingPseudonymizer();
    const withEmpty = new ShiftingPseudonymizer();
    await writeNoteDraft({ pseudonymizer: without, llm, lexicon }, { ...people, lines, template: draftableSections(template) }); // prettier-ignore
    await writeNoteDraft({ pseudonymizer: withEmpty, llm, lexicon }, { ...people, lines, template: draftableSections(template), preparation: [] }); // prettier-ignore
    expect(withEmpty.seen[0]!.text).toBe(without.seen[0]!.text);
    expect(without.seen[0]!.text).not.toContain('preparacion');
  });
});

describe('what the physician withdraws or rules out is written (AS-502, c2-draft-9)', () => {
  it('AS-502 the instructions keep in the plan what is stopped, withdrawn or ruled out, each in its own sentence', () => {
    expect(DRAFT_PROMPT_VERSION).toBe('c2-draft-11');
    expect(DRAFT_INSTRUCTIONS).toMatch(/Lo que el médico suspende, retira o descarta .* no se omite/); // prettier-ignore
  });
});

describe('the reason of a control and an exam of before (AS-616, AS-617, c2-draft-11)', () => {
  it('AS-616 the reason of a control is that control, even when nobody says «control» (L07, L22)', () => {
    expect(DRAFT_PROMPT_VERSION).toBe('c2-draft-11');
    expect(DRAFT_INSTRUCTIONS).toMatch(/el motivo de consulta es ese control[^\n]*aunque nadie diga la palabra "control"/); // prettier-ignore
    // Revisión clínica G1: never a diagnosis made today as a control (L22, dislipidemia).
    expect(DRAFT_INSTRUCTIONS).toMatch(/Nunca nombres en el motivo un diagnóstico que el médico hace en esta consulta/); // prettier-ignore
    // Revisión clínica I2: the examples are not the words of the libretos that measure them.
    expect(DRAFT_INSTRUCTIONS).not.toMatch(/Control del embarazo|el colesterol me salió alto/); // prettier-ignore
    // Revisión de código I1: the rule of the chart leaves the reason of a control alone, and no example writes a denied allergy.
    expect(DRAFT_INSTRUCTIONS).toMatch(/no se escriben en la nota, salvo la enfermedad que se controla en el motivo de un control/); // prettier-ignore
    expect(DRAFT_INSTRUCTIONS).not.toMatch(/Niega alergias/);
    // The rule never opens the door to a reason only the chart says (AS-472).
    expect(DRAFT_INSTRUCTIONS).toMatch(/No escribas en la nota nada que solo esté en la ficha/); // prettier-ignore
  });

  it('AS-617 the result of an exam of before goes to the background, not to the chart (L22)', () => {
    expect(DRAFT_INSTRUCTIONS).toMatch(/El resultado de un examen anterior que se cuenta[^\n]*no es una enfermedad para la ficha: escríbelo en los antecedentes/); // prettier-ignore
  });
});

describe('writeNoteDraft — with the history summary (AS-537, AS-543)', () => {
  const summary = {
    medications: [{ name: 'Losartán', concentration: '50 mg', presentation: 'tableta', doses: ['1 tableta cada 24 horas'], daysAgo: 40 }], // prettier-ignore
    attentions: [],
    results: [],
  };
  const sent = async (chart: ReturnType<typeof chartFacts>) => {
    const llm = new ScriptedLlm({ sections: [] });
    await writeNoteDraft(
      { pseudonymizer: new ShiftingPseudonymizer(), llm, lexicon },
      { ...people, lines, template, chart },
    );
    return llm.requests[0]!;
  };

  it('AS-537 off, the instructions and their version are the ones before, and the text that of the chart alone', async () => {
    const off = await sent(chartFacts({ ...EMPTY_CHART, noKnownAllergies: true })); // prettier-ignore
    const empty = await sent(chartFacts({ ...EMPTY_CHART, noKnownAllergies: true, summary: { medications: [], attentions: [], results: [] } })); // prettier-ignore

    expect(off.system).toBe(DRAFT_INSTRUCTIONS);
    expect(off.promptVersion).toBe(DRAFT_PROMPT_VERSION);
    expect(empty.system).toBe(DRAFT_INSTRUCTIONS);
    expect(empty.prompt).toBe(off.prompt);
  });

  it('AS-543 on, the new version says the summary may be out of date and nothing only in it is written', async () => {
    const on = await sent(chartFacts({ ...EMPTY_CHART, summary }));

    expect(on.system).toBe(DRAFT_HISTORY_INSTRUCTIONS);
    expect(on.promptVersion).toBe('c2-draft-11-history-1');
    expect(on.prompt).toContain('[F1] Medicamentos activos según las recetas: Losartán 50 mg'); // prettier-ignore
  });
});

import type { z } from 'zod';

import type {
  LlmProvider,
  LlmRequest,
  ProviderAnswer,
} from '../src/modules/assistant/application/llm-client.port.ts';
import type {
  ModelTier,
  ProviderName,
} from '../src/modules/assistant/domain/llm-outcome.ts';
import {
  type FakeReply,
  FakeLlmProvider,
} from '../src/modules/assistant/infrastructure/fake-llm.provider.ts';

import type {
  ExamNoteCase,
  NoteCase,
  PrescriptionCase,
  PrescriptionNoteCase,
  SymptomsCase,
  PresumptiveCase,
} from './cases.ts';
import { CASES_DIR, loadExamCatalogue } from './cases.ts';
import type { Catalogues } from './catalogue.ts';
import type { Libreto } from './libretos/cases.ts';
import type { CallKey } from './runner.ts';
import { seeded } from './stats.ts';
import type { EvalCase } from './task.ts';
import type { Cie10EvalCase } from './tasks/cie10.ts';

/**
 * How a fake provider behaves: the chance of a right answer, how often it is
 * not available, and how long it takes. Invented, and chosen so the fake run
 * shows every column of the report moving — never read as a measurement.
 */
export interface FakeProfile {
  right: number;
  /** Extra chance of being right with the catalogue (arm D). */
  catalogueGain: number;
  unavailable503: number;
  rateLimited429: number;
  latencyMs: number;
}

export const FAKE_PROFILES: Readonly<
  Record<Exclude<ProviderName, 'fake'>, FakeProfile>
> = {
  gemini: { right: 0.7, catalogueGain: 0.15, unavailable503: 0.25, rateLimited429: 0.05, latencyMs: 4_000 }, // prettier-ignore
  anthropic: { right: 0.8, catalogueGain: 0.1, unavailable503: 0.02, rateLimited429: 0, latencyMs: 9_000 }, // prettier-ignore
  openai: { right: 0.75, catalogueGain: 0.1, unavailable503: 0.05, rateLimited429: 0.02, latencyMs: 6_000 }, // prettier-ignore
};

/**
 * EV-8. A world of fake providers that answer the cases of the harness, so a
 * whole run — routing, ceiling, retries, scores, intervals, report — goes
 * through without the network. Each answer goes through A4's own
 * `FakeLlmProvider`, so outcomes and parsing are the application's. The world
 * moves its own clock by each answer's latency.
 */
export class FakeWorld {
  private current: { key: CallKey; item: EvalCase } | null = null;
  private now: number;
  private readonly random: () => number;

  constructor(
    private readonly catalogues: Catalogues,
    seed: number,
    start: Date,
  ) {
    this.random = seeded(seed);
    this.now = start.getTime();
  }

  readonly clock = (): Date => new Date(this.now);

  /** The runner tells the world which case the next request plays. */
  readonly beforeCall = (key: CallKey, item: EvalCase): void => {
    this.current = { key, item };
  };

  /** Waiting between retries moves the world's clock, not the test's. */
  readonly sleep = (ms: number): Promise<void> => {
    this.now += ms;
    return Promise.resolve();
  };

  provider(name: Exclude<ProviderName, 'fake'>): LlmProvider {
    return this.make(name, `fake-${name}`, FAKE_PROFILES[name]);
  }

  /** The judge always answers; it says present or supported three times in four. */
  judge(): LlmProvider {
    return this.make('fake', 'fake-judge', {
      right: 0.75,
      catalogueGain: 0,
      unavailable503: 0,
      rateLimited429: 0,
      latencyMs: 3_000,
    });
  }

  private make(
    name: ProviderName,
    model: string,
    profile: FakeProfile,
  ): LlmProvider {
    const models: Record<ModelTier, string> = { fast: model, quality: model };
    return {
      name,
      modelFor: (tier) => models[tier],
      generate: <Shape extends z.ZodType>(
        request: LlmRequest<Shape>,
      ): Promise<ProviderAnswer<z.infer<Shape>>> => {
        const reply = this.reply(profile, request);
        this.now += Math.round(profile.latencyMs * (0.5 + this.random()));
        return new FakeLlmProvider([reply], name, models).generate(request);
      },
    };
  }

  private reply(
    profile: FakeProfile,
    request: LlmRequest<z.ZodType>,
  ): FakeReply {
    const roll = this.random();
    if (roll < profile.unavailable503) return { kind: 'status', status: 503 };
    if (roll < profile.unavailable503 + profile.rateLimited429) {
      return { kind: 'status', status: 429 };
    }
    if (this.current === null) throw new Error('FakeWorld: no case announced');
    const { key, item } = this.current;
    const right =
      this.random() <
      profile.right + (key.arm === 'D' ? profile.catalogueGain : 0);
    const usage = {
      inputTokens: Math.ceil(
        (request.system.length + request.prompt.length) / 4,
      ),
      outputTokens: 120,
    };
    const answer = (value: unknown): FakeReply => ({
      kind: 'answer',
      text: JSON.stringify(value),
      usage,
    });

    if (key.role === 'judge')
      return answer(this.verdicts(request.prompt, profile.right));
    switch (key.task) {
      case 'cie10':
      case 'cie10-problema':
        return answer(this.cie10(item as Cie10EvalCase, key.arm, right));
      case 'prescription':
        return answer(
          this.prescription(item as PrescriptionCase, key.arm, right),
        );
      case 'note':
        return answer(this.note(item as NoteCase, right));
      case 'draft':
        return answer(this.draft(item as NoteCase, right, request.prompt));
      case 'questions':
        return answer(this.questions(right));
      case 'receta-nota':
        return answer(
          key.role === 'follow-up'
            ? this.choices(item as PrescriptionNoteCase, request.prompt, right)
            : this.lines(item as PrescriptionNoteCase),
        );
      case 'examenes-nota':
        return answer(this.exams(item as ExamNoteCase, request.prompt, right));
      // AS-277. The same reading as receta-nota; the fields are the barrier's.
      case 'receta-campos':
        return answer(
          key.role === 'follow-up'
            ? this.choices(item as unknown as PrescriptionNoteCase, request.prompt, right) // prettier-ignore
            : this.lines(item as unknown as PrescriptionNoteCase),
        );
      // AS-277. One problem quoting the first section; its category's code.
      case 'sintomas': {
        const symptoms = item as SymptomsCase;
        if (key.role === 'follow-up') {
          return answer({ codes: right ? [`${symptoms.diagnosis[0]}.9`] : ['R50.9'] }); // prettier-ignore
        }
        const quote = symptoms.sections[0]!.text.replace(/\.$/, '');
        return answer({ problems: [{ problem: 'PROBLEMA', quote }] });
      }
      // AS-547. The problem of the note's last section; wrong, one of the
      // summary's too, quoting the same sentence, so «carried» moves.
      case 'problemas-historia': {
        const today = (item as NoteCase).todayNote!;
        const quote = today.sections.at(-1)!.text.split('.')[0]!;
        const problems = [{ problem: today.expected[0]!.toUpperCase(), quote }];
        if (!right) problems.push({ problem: today.notToCarry[0]!.toUpperCase(), quote }); // prettier-ignore
        return answer({ problems });
      }
      // AS-601. Right: the expected suggestion on the first sentence, with
      // its verdict on the first result; wrong: a suggestion where none goes,
      // and none where one does.
      case 'presuntivo': {
        const presumptive = item as PresumptiveCase;
        const quote = presumptive.sections[0]!.text.replace(/\.$/, '');
        const expected = presumptive.expected;
        if ((expected.suggestion === null) === right) return answer({ problems: [] }); // prettier-ignore
        const problem = expected.suggestion?.[0]?.toUpperCase() ?? 'PROBLEMA';
        const result = right && expected.verdict ? { marker: 'F1', verdict: expected.verdict } : null; // prettier-ignore
        return answer({ problems: [{ problem, quote, ruledOut: false, suggested: true, support: [], result, confirmingTest: null }] }); // prettier-ignore
      }
      // AS-277. Nothing said of the chart: an empty, valid answer.
      case 'ficha':
        return answer({ noKnownAllergies: null, allergies: [], history: [] });
      case 'libretos':
        return answer(this.libreto(item as unknown as Libreto, request, right));
    }
  }

  /**
   * AS-338. The whole consultation, by the reading the request is: the
   * baseline answers from what the libreto expects (half of it when wrong);
   * the chain gets the draft of `draft`, one problem coded, and empty
   * receta, exams and chart, so every reading runs and every column moves.
   */
  private libreto(
    item: Libreto,
    request: LlmRequest<z.ZodType>,
    right: boolean,
  ) {
    const { expected } = item;
    const half = <T>(list: readonly T[]) => (right ? [...list] : list.slice(0, Math.ceil(list.length / 2))); // prettier-ignore
    switch (request.purpose) {
      case 'eval-libretos-base': {
        const display = (code: string) => this.catalogues.cnmb.find((m) => m.code === code)?.display ?? code; // prettier-ignore
        const text = (section: string) => half(expected.facts.filter((f) => f.section === section).map((f) => f.fact)).join('. '); // prettier-ignore
        return {
          note: { motivo: text('motivo'), enfermedad_actual: text('enfermedad_actual'), antecedentes: text('antecedentes'), examen_fisico: text('examen_fisico'), plan: text('plan') }, // prettier-ignore
          vitals: right
            ? Object.entries(expected.vitals).map(([field, value]) => ({
                field,
                value,
              }))
            : [],
          diagnoses: half(expected.problems).map((p) => ({ problem: 'PROBLEMA', cie10: right ? p.codes[0]! : 'A00.5' })), // prettier-ignore
          prescription: half(expected.prescription).map((rx) => ({ medicine: display(rx.cnmbCode), form: rx.form, concentration: Array.isArray(rx.concentration) ? rx.concentration[0] : rx.concentration, doseAmount: rx.doseAmount, doseUnit: rx.doseUnit, route: rx.route, frequency: rx.frequency ?? '', durationDays: rx.durationDays ?? 0 })), // prettier-ignore
          exams: [],
          certificate:
            right && expected.certificate
              ? { given: true, restDays: expected.certificate.restDays }
              : { given: false, restDays: 0 },
          noKnownAllergies: false,
          allergies: [],
          history: [],
        };
      }
      case 'preparation-reading':
        return { lines: [], values: [], heightPosition: null };
      case 'note-draft':
        return this.draft({ id: item.id, origin: 'invented', lines: item.consultation.map((l) => l.text), facts: expected.facts }, right); // prettier-ignore
      case 'cie10-problems': {
        const body = request.prompt.split('\n').find((line) => line.trim() !== '' && !line.startsWith('##') && !line.startsWith('<')); // prettier-ignore
        const quote = body?.split(/[.,;]/)[0]?.trim();
        return { problems: quote ? [{ problem: 'PROBLEMA', quote }] : [] };
      }
      case 'cie10-codes':
        return { codes: right ? [expected.problems[0]?.codes[0] ?? 'R69.X'] : ['R69.X'] }; // prettier-ignore
      case 'prescription-lines': {
        // The first medicine expected, quoted from the plan the draft wrote.
        const fold = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore
        const rx = expected.prescription[0];
        const name = rx ? fold(this.catalogues.cnmb.find((m) => m.code === rx.cnmbCode)?.display ?? '').split(/[^a-z]+/)[0] ?? '' : ''; // prettier-ignore
        // The draft writes each fact as its own sentence, capitalised: quote it as written.
        const at = expected.facts.map((f) => fold(request.prompt).indexOf(fold(f.fact))).find((index, i) => index >= 0 && name !== '' && fold(expected.facts[i]!.fact).includes(name)); // prettier-ignore
        const fact = expected.facts.find((f) => fold(f.fact).includes(name) && fold(request.prompt).includes(fold(f.fact))); // prettier-ignore
        if (!fact || at === undefined) return { lines: [], warningSigns: [], recommendations: [] }; // prettier-ignore
        const quote = request.prompt.slice(at, at + fact.fact.length);
        return { lines: [{ drug: name, strength: null, form: null, doseAmount: null, doseUnit: null, route: null, frequency: null, frequencyText: null, durationDays: null, instructions: null, quote }], warningSigns: [], recommendations: [] }; // prettier-ignore
      }
      case 'prescription-mapping':
        return this.choices({ id: item.id, origin: 'invented', plan: '', expected: expected.prescription.slice(0, 1).map((rx) => ({ cnmbCode: rx.cnmbCode, concentration: Array.isArray(rx.concentration) ? rx.concentration[0]! : rx.concentration })) }, request.prompt, right); // prettier-ignore
      case 'order-exams': {
        // Each exam asked for, by its number in the numbered catalogue, quoting the last line said.
        const names = new Map(loadExamCatalogue(CASES_DIR).exams.map((exam) => [exam.code, exam.name])); // prettier-ignore
        const numberOf = (code: string) => request.prompt.split('\n').find((line) => line.includes(`. ${names.get(code)} ·`))?.split('.')[0]; // prettier-ignore
        const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase(); // prettier-ignore
        const sentences = item.consultation.flatMap((l) => l.text.split(/(?<=[.?!])\s+/)).map((each) => each.replace(/[.?!]$/, '')); // prettier-ignore
        const asked = (code: string) => {
          const word = plain(names.get(code) ?? '').split(/[^a-z]+/).find((w) => w.length >= 5) ?? ''; // prettier-ignore
          const quote = sentences.find((each) => word !== '' && plain(each).includes(word)) ?? sentences.at(-1)!; // prettier-ignore
          const at = plain(quote).indexOf(word);
          return { quote, requested: at < 0 || word === '' ? quote : quote.slice(at, at + word.length) }; // prettier-ignore
        };
        return { exams: expected.exams.map((code) => ({ ...asked(code), candidates: right && numberOf(code) ? [Number(numberOf(code))] : [] })) }; // prettier-ignore
      }
      case 'chart-background': {
        const at = item.consultation.findIndex((l) => /alerg/i.test(l.text) && /\bno\b|ninguna|no tengo/i.test(l.text)); // prettier-ignore
        return { noKnownAllergies: at >= 0 ? { source: `L${at + 1}` } : null, allergies: [], history: [] }; // prettier-ignore
      }
      case 'note-questions':
        return this.questions(right);
      default:
        throw new Error(`FakeWorld: lectura desconocida ${request.purpose}`);
    }
  }

  /**
   * AS-114. Right: each exam asked for with its number in the catalogue the
   * prompt carries, quoting the last sentence that asks; wrong: the same
   * lines with no candidate (an abstention).
   */
  private exams(item: ExamNoteCase, prompt: string, right: boolean) {
    const catalogue = prompt.split('### Catálogo de exámenes de la clínica')[1] ?? ''; // prettier-ignore
    const numbers = [...catalogue.matchAll(/^(\d+)\. /gm)].map(([, n]) => Number(n)); // prettier-ignore
    const sentences = [
      ...item.plan.split(/(?<=\.)\s+/),
      ...(item.conversation ?? []),
    ]
      .map((sentence) => sentence.replace(/\.$/, '').trim())
      .filter((sentence) => sentence.split(' ').length >= 2);
    const quote = sentences[sentences.length - 1] ?? item.plan;
    return {
      exams: item.expected.map((code, at) => ({
        requested: code,
        quote,
        // The fake does not read names: the case's position stands for it.
        candidates: right ? [numbers[at] ?? 1] : [],
      })),
    };
  }

  private cie10(item: Cie10EvalCase, arm: 'A' | 'D', right: boolean) {
    const [code = ''] = item.codes;
    const category = code.slice(0, 3);
    const sibling = [...this.catalogues.cie10.keys()].find(
      (other) => other.startsWith(category) && !item.codes.includes(other),
    );
    if (right) return { codes: [code, ...(sibling ? [sibling] : [])] };
    // Wrong: a code that does not exist first (A has nothing to stop it), then a sibling.
    return {
      codes: [
        ...(arm === 'A' ? ['A00.5'] : []),
        ...(sibling ? [sibling] : []),
        'R69.X',
      ],
    };
  }

  private prescription(item: PrescriptionCase, arm: 'A' | 'D', right: boolean) {
    const e = item.expected;
    const schedule = {
      dose: e.dose,
      route: e.route.normalize('NFD').replace(/\p{Diacritic}/gu, ''),
      everyHours: e.everyHours,
      days: right ? e.days : null,
    };
    if (arm === 'A') {
      return {
        medicine: {
          substance: e.substance,
          form: e.form,
          concentration: right ? e.concentration : null,
          ...schedule,
        },
      };
    }
    const medicine = this.catalogues.cnmb.find((m) => m.code === e.cnmbCode);
    const index = medicine?.presentations.findIndex(
      (p) => p.form === e.form && p.concentration === e.concentration,
    );
    return {
      cnmbCode: right ? e.cnmbCode : 'ZZ99',
      presentation: index === undefined || index < 0 ? null : index + 1,
      ...schedule,
    };
  }

  /**
   * AS-079. Each sentence of the Plan as a line, named by its first word, its
   * strength read off the sentence: the distractors find no candidate.
   */
  private lines(item: PrescriptionNoteCase) {
    return {
      lines: item.plan
        .split(/(?<=\.)\s+/)
        .map((sentence) => sentence.replace(/\.$/, '').trim())
        .filter((sentence) => sentence !== '')
        .map((quote) => {
          const strength = /(\d+(?:[.,]\d+)?\s*(?:mg|mcg|g)(?:\/\d+\s*mL)?)/i.exec(quote); // prettier-ignore
          return {
            drug: quote.split(/[\s,]+/)[0] ?? quote,
            strength: strength ? strength[1] : null,
            form: null,
            doseAmount: null,
            doseUnit: null,
            route: null,
            frequency: null,
            frequencyText: null,
            durationDays: null,
            instructions: null,
            quote,
          };
        }),
      warningSigns: [],
      recommendations: [],
    };
  }

  /**
   * AS-079. Right: the candidate the case expects, in its presentation;
   * wrong: none. Read from the numbered candidates the prompt carries.
   */
  private choices(item: PrescriptionNoteCase, prompt: string, right: boolean) {
    const blocks = prompt.split(/^Para la línea /m).slice(1);
    return {
      choices: blocks.map((block) => {
        const line = Number(/^(\d+):/.exec(block)?.[1]);
        if (!right) return { line, medicine: null, presentation: null };
        const medicines = block.split(/^\s+(?=\d+\. )/m).slice(1);
        for (const [index, text] of medicines.entries()) {
          const code = /\(([A-Z0-9]+)\)/.exec(text)?.[1];
          const expected = item.expected.find((each) => each.cnmbCode === code);
          if (!expected) continue;
          const presentations = [...text.matchAll(/^\s+(\d+)\) .* · (.+)$/gm)];
          const match = presentations.find(([, , c]) => c === expected.concentration); // prettier-ignore
          return {
            line,
            medicine: index + 1,
            presentation: match ? Number(match[1]) : null,
          };
        }
        return { line, medicine: null, presentation: null };
      }),
    };
  }

  private note(item: NoteCase, right: boolean) {
    const kept = right
      ? item.facts
      : item.facts.slice(0, Math.ceil(item.facts.length / 2));
    const sections = new Map<
      string,
      { text: string; source: number | null }[]
    >();
    for (const fact of kept) {
      sections.set(fact.section, [
        ...(sections.get(fact.section) ?? []),
        { text: fact.fact, source: 1 },
      ]);
    }
    if (!right)
      sections.set('plan', [
        ...(sections.get('plan') ?? []),
        { text: 'Reposo', source: null },
      ]);
    return {
      sections: [...sections].map(([section, segments]) => ({
        section,
        segments,
      })),
    };
  }

  /**
   * AS-098. The draft in the product's template: each fact on the first line,
   * and, when wrong, half of them and a section nobody said.
   */
  /**
   * AS-126. Right: two questions, each on a line it was given; wrong: one
   * more on a line it never was, which the barrier drops.
   */
  private questions(right: boolean) {
    const backed = [
      { text: '¿Desde cuándo?', source: 'L1', section: 'enfermedadActual' },
      { text: '¿Toma algún medicamento?', source: 'L2', section: null },
    ];
    return {
      questions: right ? backed : [...backed, { text: '¿Fuma?', source: 'L99', section: null }], // prettier-ignore
    };
  }

  private draft(item: NoteCase, right: boolean, prompt = '') {
    const into: Record<string, string> = {
      motivo: 'motivoConsulta',
      enfermedad_actual: 'enfermedadActual',
      antecedentes: 'antecedentes',
      examen_fisico: 'examenFisico',
      diagnostico: 'planTratamiento',
      plan: 'planTratamiento',
    };
    const kept = right
      ? item.facts
      : item.facts.slice(0, Math.ceil(item.facts.length / 2));
    const sections = new Map<string, { text: string; source: string | null }[]>(); // prettier-ignore
    for (const fact of kept) {
      const key = into[fact.section] ?? 'planTratamiento';
      sections.set(key, [...(sections.get(key) ?? []), { text: fact.fact, source: 'L1' }]); // prettier-ignore
    }
    if (!right) {
      sections.set('revisionOrganosSistemas', [{ text: 'Sin otros síntomas', source: null }]); // prettier-ignore
    }
    // AS-472. With the chart, the fake repeats the saved vitals: cited to
    // the chart when right (dropped), to a line when wrong («Nadie lo dijo»).
    const vitals = /^\[(F\d+)\] Signos de la atención: (.*)$/m.exec(prompt);
    if (vitals) {
      const saved = { text: vitals[2]!, source: right ? vitals[1]! : 'L1' };
      sections.set('examenFisico', [saved, ...(sections.get('examenFisico') ?? [])]); // prettier-ignore
    }
    return {
      sections: [...sections].map(([section, segments]) => ({ section, segments })), // prettier-ignore
    };
  }

  /** Reads how many facts and phrases the judge's prompt numbers. */
  private verdicts(prompt: string, yes: number) {
    const count = (heading: string) => {
      const block = prompt.split(`${heading}:\n`)[1]?.split('\n\n')[0] ?? '';
      return block.split('\n').filter((line) => /^\d+\. /.test(line)).length;
    };
    return {
      facts: Array.from({ length: count('Hechos') }, (_, i) => ({
        n: i + 1,
        present: this.random() < yes,
      })),
      segments: Array.from({ length: count('Nota') }, (_, i) => ({
        n: i + 1,
        supported: this.random() < yes,
      })),
    };
  }
}

import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../../../shared/infrastructure/prisma/prisma.service';
import type {
  CaseForReview,
  EvaluationKitStore,
  FactVerdict,
  KitCaseFacts,
  KitPersonFacts,
  ReviewableCase,
  ScriptFact,
  SuggestionOutcome,
} from '../application/evaluation-kit.store';
import { type ScriptExpectation, countWords } from '../domain/evaluation-kit';
import { TelemetryKitAlreadyAnsweredError } from '../domain/telemetry.errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const OUTCOME: Readonly<Record<string, SuggestionOutcome>> = {
  ACCEPTED: 'ACCEPTED',
  ACCEPTED_WITH_CHANGES: 'EDITED',
  DISCARDED: 'DISCARDED',
  PROPOSED: 'UNTOUCHED',
};

interface CaseRow {
  id: string;
  practitioner_user_id: string;
  clinical_date: string;
  position: number;
  script_code: string;
  title: string;
  practice: boolean;
  facts: ScriptFact[];
  expected: ScriptExpectation;
  scenario: CaseForReview['scenario'];
  site_id: string;
  encounter_id: string | null;
}

/** What the case's attention ended with, read for the reviewer and the report. */
interface RecordRead {
  signed: boolean;
  note: { key: string; text: string }[];
  diagnoses: { code: string; display: string }[];
  prescription: { code: string | null; line: string; extra: string }[];
  exams: { order_id: string; code: string; display: string; extra: string }[];
  certificateRestDays: number | null;
  certificateText: string;
  sheet: string;
}

/**
 * REQ-190. The kit in SQL. Reads the case's note, diagnoses, receta, orders,
 * certificate and sheet directly, as the rest of the module reads
 * `encounter` and `ai_run`: no other module is imported (CLAUDE.md §3).
 */
@Injectable()
export class PrismaEvaluationKitStore implements EvaluationKitStore {
  constructor(private readonly prisma: PrismaService) {}

  async typingTestOf(
    evaluationId: string,
    userId: string,
  ): Promise<number | null> {
    // prettier-ignore
    const row = await this.prisma.evaluationTypingTest.findUnique({
      where: { evaluationId_userId: { evaluationId, userId } },
      select: { wordsPerMinute: true },
    });
    return row ? Number(row.wordsPerMinute) : null;
  }

  async saveTypingTest(input: {
    evaluationId: string;
    userId: string;
    wordsPerMinute: number;
    takenAt: Date;
  }): Promise<void> {
    // prettier-ignore
    await once(this.prisma.evaluationTypingTest.create({ data: input }));
  }

  async questionnaireAnswered(
    evaluationId: string,
    userId: string,
  ): Promise<boolean> {
    // prettier-ignore
    const row = await this.prisma.evaluationQuestionnaire.findUnique({
      where: { evaluationId_userId: { evaluationId, userId } },
      select: { userId: true },
    });
    return row !== null;
  }

  async saveQuestionnaire(input: {
    evaluationId: string;
    userId: string;
    sus: number[];
    tlx: number[];
    perceivedMinutesSaved: number | null;
    answeredAt: Date;
  }): Promise<void> {
    // prettier-ignore
    await once(this.prisma.evaluationQuestionnaire.create({ data: input }));
  }

  async reviewableCases(
    evaluationId: string,
    reviewerUserId: string,
    sites: 'all' | string[],
  ): Promise<ReviewableCase[]> {
    const rows = await this.caseRows(evaluationId);
    const result: ReviewableCase[] = [];
    for (const row of rows) {
      if (row.practitioner_user_id === reviewerUserId || row.practice) continue;
      if (sites !== 'all' && !sites.includes(row.site_id)) continue;
      if (!row.encounter_id || !(await this.signed(row.encounter_id))) continue;
      result.push({
        caseId: row.id,
        scriptCode: row.script_code,
        scriptTitle: row.title,
        reviewed: await this.reviewed(row.id, reviewerUserId),
      });
    }
    // TM-042. By script, then by case id (random-looking uuidv7 tail): never by doctor.
    return result.sort((a, b) => a.scriptCode.localeCompare(b.scriptCode) || a.caseId.slice(-12).localeCompare(b.caseId.slice(-12))); // prettier-ignore
  }

  async caseForReview(
    evaluationId: string,
    caseId: string,
    reviewerUserId: string,
  ): Promise<CaseForReview | null> {
    if (!UUID.test(caseId)) return null;
    const row = (await this.caseRows(evaluationId, caseId))[0];
    if (!row || row.practitioner_user_id === reviewerUserId || row.practice || !row.encounter_id) return null; // prettier-ignore
    const record = await this.record(row.encounter_id);
    if (!record.signed) return null;
    return {
      caseId: row.id,
      siteId: row.site_id,
      encounterId: row.encounter_id,
      scriptCode: row.script_code,
      scriptTitle: row.title,
      facts: row.facts,
      note: record.note,
      diagnoses: record.diagnoses,
      prescription: record.prescription.map((p) => p.line),
      exams: record.exams.map((e) => e.display),
      certificateRestDays: record.certificateRestDays,
      scenario: row.scenario,
      reviewed: await this.reviewed(row.id, reviewerUserId),
    };
  }

  async saveReview(input: {
    caseId: string;
    reviewerUserId: string;
    facts: FactVerdict[];
    thorough: number;
    accurate: number;
    freeOfInvention: number;
    reviewedAt: Date;
  }): Promise<void> {
    // prettier-ignore
    await once(this.prisma.evaluationReview.create({ data: input }));
  }

  async cases(evaluationId: string): Promise<KitCaseFacts[]> {
    const rows = await this.caseRows(evaluationId);
    const result: KitCaseFacts[] = [];
    for (const row of rows) {
      const record = row.encounter_id ? await this.record(row.encounter_id) : null; // prettier-ignore
      const [measured] = row.encounter_id
        ? await this.prisma.$queryRaw<{ ms: number | null }[]>`
            SELECT sum(active_ms)::int AS ms FROM task_timing
             WHERE evaluation_id = ${evaluationId}::uuid AND encounter_id = ${row.encounter_id}::uuid`
        : [{ ms: null }];
      const suggestions = row.encounter_id
        ? await this.prisma.$queryRaw<
            { kind: string; status: string; n: number }[]
          >`
            SELECT kind, status, count(*)::int AS n FROM ai_suggestion
             WHERE encounter_id = ${row.encounter_id}::uuid
             GROUP BY kind, status ORDER BY kind, status`
        : [];
      const reviews = await this.prisma.evaluationReview.findMany({
        where: { caseId: row.id },
        select: { facts: true, thorough: true, accurate: true, freeOfInvention: true }, // prettier-ignore
        orderBy: { reviewedAt: 'asc' },
      });
      const words = (texts: string[]) => texts.reduce((n, t) => n + countWords(t), 0); // prettier-ignore
      result.push({
        caseId: row.id,
        practitionerUserId: row.practitioner_user_id,
        clinicalDate: row.clinical_date,
        position: row.position,
        scriptCode: row.script_code,
        practice: row.practice,
        encounterId: row.encounter_id,
        signed: record?.signed ?? false,
        measuredMs: measured?.ms ?? null,
        words: {
          note: words(record?.note.map((n) => n.text) ?? []),
          prescription: words(record?.prescription.map((p) => p.extra) ?? []),
          exams: words(record?.exams.map((e) => e.extra) ?? []),
          certificate: words([record?.certificateText ?? '']),
          sheet: words([record?.sheet ?? '']),
        },
        expected: row.expected,
        final: {
          diagnosisCodes: record?.diagnoses.map((d) => d.code) ?? [],
          // A line outside the CNMB has no code: it is still a medicine given.
          medicineCodes: record?.prescription.map((p) => p.code ?? OFF_FORMULARY) ?? [], // prettier-ignore
          examCodes: record?.exams.map((e) => e.code) ?? [],
          certificateRestDays: record?.certificateRestDays ?? null,
        },
        suggestions: suggestions.map((s) => ({ kind: s.kind, outcome: OUTCOME[s.status] ?? 'UNTOUCHED', count: s.n })), // prettier-ignore
        reviews: reviews.map((r) => ({
          ...r,
          facts: r.facts as FactVerdict[],
        })),
      });
    }
    return result;
  }

  async people(evaluationId: string): Promise<KitPersonFacts[]> {
    const rows = await this.prisma.$queryRaw<
      { user_id: string; wpm: Prisma.Decimal | null; sus: number[] | null; tlx: number[] | null; perceived: number | null }[] // prettier-ignore
    >`
      WITH people AS (
        SELECT practitioner_user_id AS user_id FROM evaluation_case WHERE evaluation_id = ${evaluationId}::uuid
        UNION SELECT user_id FROM evaluation_typing_test WHERE evaluation_id = ${evaluationId}::uuid
        UNION SELECT user_id FROM evaluation_questionnaire WHERE evaluation_id = ${evaluationId}::uuid
      )
      SELECT p.user_id, t.words_per_minute AS wpm, q.sus::int[] AS sus, q.tlx::int[] AS tlx,
             q.perceived_minutes_saved AS perceived
        FROM people p
        LEFT JOIN evaluation_typing_test t ON t.evaluation_id = ${evaluationId}::uuid AND t.user_id = p.user_id
        LEFT JOIN evaluation_questionnaire q ON q.evaluation_id = ${evaluationId}::uuid AND q.user_id = p.user_id
       ORDER BY p.user_id`;
    return rows.map((r) => ({
      userId: r.user_id,
      wordsPerMinute: r.wpm === null ? null : Number(r.wpm),
      sus: r.sus,
      tlx: r.tlx,
      perceivedMinutesSaved: r.perceived,
    }));
  }

  /**
   * The cases with their script and the attention opened from the booking, if any.
   *
   * TM-043. The booking and the attention are the case's own rows, and both must
   * be the case's simulated patient's: the base ties neither to it. Exempt from
   * PA-055 as a whole (`patient-chart-scope.spec.ts`): a read added here is not
   * checked by that guard.
   */
  private caseRows(evaluationId: string, caseId?: string): Promise<CaseRow[]> {
    const only = caseId ? Prisma.sql`AND c.id = ${caseId}::uuid` : Prisma.empty;
    return this.prisma.$queryRaw<CaseRow[]>`
      SELECT c.id, c.practitioner_user_id, to_char(c.clinical_date, 'YYYY-MM-DD') AS clinical_date,
             c.position, c.script_code, s.title, c.practice, s.facts, s.expected, s.scenario,
             a.site_id, e.id AS encounter_id
        FROM evaluation_case c
        JOIN evaluation_script s ON s.code = c.script_code
        -- Only the patients the command created: nothing here opens a real chart.
        JOIN patient p ON p.id = c.patient_id
                      AND p.residence_address_line = ${SIMULATED_PATIENT_ADDRESS}
        -- And the booking read is that patient's: the base does not tie the two.
        JOIN agenda_entry a ON a.id = c.agenda_entry_id AND a.patient_id = c.patient_id
        LEFT JOIN encounter e ON e.agenda_entry_id = c.agenda_entry_id
                             AND e.patient_id = c.patient_id
                             AND e.status <> 'ENTERED_IN_ERROR'
       WHERE c.evaluation_id = ${evaluationId}::uuid ${only}
       ORDER BY c.clinical_date, c.practitioner_user_id, c.position`;
  }

  private async signed(encounterId: string): Promise<boolean> {
    const [row] = await this.prisma.$queryRaw<{ signed: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM clinical_note
                      WHERE encounter_id = ${encounterId}::uuid AND status = 'SIGNED') AS signed`;
    return row?.signed ?? false;
  }

  private async reviewed(
    caseId: string,
    reviewerUserId: string,
  ): Promise<boolean> {
    // prettier-ignore
    const row = await this.prisma.evaluationReview.findUnique({
      where: { caseId_reviewerUserId: { caseId, reviewerUserId } },
      select: { caseId: true },
    });
    return row !== null;
  }

  /** TM-043, TM-045. The final record of the attention. */
  private async record(encounterId: string): Promise<RecordRead> {
    const [note] = await this.prisma.$queryRaw<
      { content: Record<string, unknown> }[]
    >`
      SELECT content FROM clinical_note
       WHERE encounter_id = ${encounterId}::uuid AND status = 'SIGNED'
       ORDER BY signed_at DESC, version DESC LIMIT 1`;
    const diagnoses = await this.prisma.$queryRaw<
      { code: string; display: string }[]
    >`
      SELECT cie10_code AS code, cie10_display AS display FROM encounter_diagnosis
       WHERE encounter_id = ${encounterId}::uuid ORDER BY rank NULLS LAST, recorded_at`;
    const prescription = await this.prisma.$queryRaw<
      { code: string | null; line: string; extra: string }[]
    >`
      SELECT c.code,
             concat_ws(' ', i.generic_name, i.concentration, i.dose_text, i.frequency_text,
                       CASE WHEN i.continuous_use THEN 'uso continuo'
                            WHEN i.duration_days IS NULL THEN NULL ELSE i.duration_days || ' días' END) AS line,
             concat_ws(' ', i.instructions, p.warning_signs, p.non_pharmacological_advice) AS extra
        FROM prescription p
        JOIN prescription_item i ON i.prescription_id = p.id
        LEFT JOIN catalog_concept c ON c.id = i.concept_id
       WHERE p.encounter_id = ${encounterId}::uuid AND p.status IN ('ACTIVE', 'COMPLETED')
       ORDER BY p.issued_at, i.id`;
    const exams = await this.prisma.$queryRaw<
      { order_id: string; code: string; display: string; extra: string }[]
    >`
      SELECT o.id AS order_id, i.test_code AS code, i.test_display AS display, coalesce(o.clinical_note_text, '') AS extra
        FROM service_order o
        JOIN service_order_item i ON i.service_order_id = o.id
       WHERE o.encounter_id = ${encounterId}::uuid AND o.status = 'ISSUED'
       ORDER BY o.requested_at, i.id`;
    const [certificate] = await this.prisma.$queryRaw<
      { days: number | null; text: string }[]
    >`
      SELECT CASE WHEN type = 'MEDICAL_REST' AND rest_from IS NOT NULL AND rest_to IS NOT NULL
                  THEN (rest_to - rest_from + 1)::int END AS days,
             concat_ws(' ', rest_backdating_reason, issued_by_other_reason) AS text
        FROM medical_certificate
       WHERE encounter_id = ${encounterId}::uuid AND revoked_at IS NULL
       ORDER BY issued_at DESC LIMIT 1`;
    const [sheet] = await this.prisma.$queryRaw<{ text: string }[]>`
      SELECT concat_ws(' ', condition, avoid, warning_signs, return_when) AS text
        FROM patient_instructions WHERE encounter_id = ${encounterId}::uuid`;
    return {
      signed: note !== undefined,
      // Only the prose sections: the snapshot of the chart is not written.
      note: Object.entries(note?.content ?? {})
        .filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === 'string' && entry[1].trim() !== '',
        ) // prettier-ignore
        .map(([key, text]) => ({ key, text }))
        .sort((a, b) => noteRank(a.key) - noteRank(b.key)),
      diagnoses,
      // Codes of the clinic's catalogue line up with the libretos' ones.
      prescription,
      // Each exam counts once even if an order line repeats the note text.
      exams: dedupeExtra(exams),
      certificateRestDays: certificate?.days ?? null,
      certificateText: certificate?.text ?? '',
      sheet: sheet?.text ?? '',
    };
  }
}

/** The built-in template's sections in its order (note-template.ts); JSONB sorts keys by length. */
const NOTE_ORDER = ['motivoConsulta', 'antecedentes', 'enfermedadActual', 'revisionOrganosSistemas', 'examenFisico', 'planTratamiento']; // prettier-ignore

function noteRank(key: string): number {
  const rank = NOTE_ORDER.indexOf(key);
  return rank === -1 ? NOTE_ORDER.length : rank;
}

/** The order's note is one text per order: count it on its first exam only. */
function dedupeExtra<T extends { order_id: string; extra: string }>(
  rows: T[],
): T[] {
  // prettier-ignore
  const seen = new Set<string>();
  return rows.map((row) => {
    if (seen.has(row.order_id)) return { ...row, extra: '' };
    seen.add(row.order_id);
    return row;
  });
}

/** What `evaluacion:citas` writes in every simulated patient's address. */
export const SIMULATED_PATIENT_ADDRESS = 'Paciente simulado de la evaluación';
/** A receta line without a CNMB code, for the comparison with the script. */
const OFF_FORMULARY = 'FUERA-CNMB';

/** TM-038, TM-040, TM-044. The primary key says «once»: a second one is refused. */
async function once(write: Promise<unknown>): Promise<void> {
  try {
    await write;
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    ) {
      // prettier-ignore
      throw new TelemetryKitAlreadyAnsweredError();
    }
    throw error;
  }
}

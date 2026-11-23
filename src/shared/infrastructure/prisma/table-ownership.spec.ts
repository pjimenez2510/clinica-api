/**
 * ADR-011 and the ADR-008 amendment of 23-11-2026, rule 6: EVERY TABLE HAS ONE
 * OWNER, and only the owner writes it (audit finding A1).
 *
 * The module boundaries are checked on the imports (dependency-cruiser), but a
 * repository can write another module's table without importing anything from
 * it: `tx.agendaEntry.update(…)` from `encounter` compiles, passes every import
 * rule, and skips agenda's own rules for that transition. This walks the REAL
 * SOURCE — the same procedure as `patient-chart-scope.spec.ts` — and fails when
 * a write to a model lands outside the module that owns it.
 *
 * What counts as a write:
 *  - an ORM call `<anything>.<delegate>.<create|update|upsert|delete…>(…)`;
 *  - raw SQL in a string or template literal: `INSERT INTO`, `UPDATE`,
 *    `DELETE FROM` followed by the model's table.
 * Nested writes (`items: { create: […] }`) are not seen: they hang off a write
 * to the parent, which is.
 *
 * THE RATCHET. The foreign writes that exist today are listed in `EXCEPTIONS`,
 * file by file, with the date and the finding that will remove them. A new
 * foreign write fails; an exception that no longer happens fails too, so the
 * list only shrinks. A new model in `schema.prisma` fails until it has an
 * owner in `OWNERS`.
 *
 * The owner of a model is a module under `src/modules/<m>` or `shared` (the
 * kernel tables: the access log, the record versions). Specs are not walked:
 * a test seeds whatever it needs.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// From the project root: this file compiles to CommonJS, where `import.meta`
// is unavailable (same as `patient-chart-scope.spec.ts`).
const REPO_ROOT = process.cwd();
const SRC_DIR = join(REPO_ROOT, 'src');
const SCHEMA = join(REPO_ROOT, 'prisma', 'schema.prisma');

/**
 * Who owns each model. Taken on 23-11-2026 from who writes it today; where two
 * modules did, the owner is the one ADR-011 names, and the other write is an
 * exception below.
 */
const OWNERS: Readonly<Record<string, readonly string[]>> = {
  agenda: [
    'AgendaEmergencyAlert',
    'AgendaEntry',
    'AgendaStatusHistory',
    'AgendaTriageAssignment',
    'ArrivalReferral',
    'ArrivalReferralAttachment',
    'WaitlistEntry',
    'WaitlistContactAttempt',
    'AgendaSubjectStatusHistory',
    'BoardViewField',
  ],
  assistant: [
    'AiRun',
    'AiExchange',
    'AiSuggestion',
    'AiSuggestionReview',
    'ListeningSession',
    'TranscriptSegment',
    'TranscriptErasure',
    'TranscriptErasureEncounter',
    'ListeningAudioChunk',
    'ListeningFinalPass',
    'TranscriptWord',
    'ListeningAudioEvent',
    'PatientInstructions',
    'ProfessionalVoiceprint',
    'NoteDraft',
    'NoteQuestionCheck',
  ],
  auth: [
    'User',
    'Permission',
    'Role',
    'RolePermission',
    'AuthorisationOneOff',
    'UserRoleGrant',
    'RefreshToken',
    'BackupCode',
    'CredentialInvitation',
  ],
  billing: [
    'Payer',
    'TaxRate',
    'Service',
    'ServiceExam',
    'PriceList',
    'TariffPublication',
    'TariffPublicationItem',
    'Price',
    'PatientAccount',
    'ChargeItem',
    'Invoice',
    'CreditNote',
    'CreditNoteLine',
    'PaymentMethod',
    'Payment',
    'CashSession',
    'CashSessionReview',
    'CashSessionLine',
    'RoleDiscountLimit',
    'EmissionPointNumbering',
  ],
  catalogs: ['CatalogSystem', 'CatalogRelease', 'CatalogConcept'],
  certificates: ['MedicalCertificate'],
  configuration: ['Holiday', 'HolidaySiteException', 'SiteParameter'],
  documents: [
    'DocumentImage',
    'DocumentTemplate',
    'DocumentRender',
    'DocumentCounter',
  ],
  encounter: [
    'PatientAllergy',
    'PatientHistory',
    'PatientAllergyAbsence',
    'Encounter',
    'EncounterStatusHistory',
    'EncounterVitals',
    'EncounterDentalIndex',
    'EncounterObstetric',
    'EncounterNutrition',
    'EncounterVaccination',
    'EncounterSupplement',
    'EncounterHivTest',
    'EncounterHivTestVersion',
    'EncounterPriorityGroup',
    'ViolenceScreening',
    'ViolenceScreeningVersion',
    'EncounterDiagnosis',
    'EncounterDiagnosisRetraction',
    'EncounterProcedure',
    'EncounterProcedureRetraction',
    'ProcedureConsent',
    'ProcedureConsentRevocation',
    'ClinicalNote',
    'ClinicalNoteTemplate',
    'Referral',
    'Interconsultation',
  ],
  'identity-lookup': [
    'IdentityLookupSetting',
    'SriRucRegistryImport',
    'SriRucRegistryEntry',
    'IdentityLookupCache',
  ],
  notices: ['NoticeRead'],
  orders: [
    'ServiceOrder',
    'ServiceOrderItem',
    'DiagnosticReport',
    'ObservationResult',
    'CriticalResultNotice',
    'ServiceExamAnalyte',
    'AnalyteDefinition',
    'AnalyteReferenceRange',
  ],
  organization: ['Establishment', 'Site', 'SiteRoom', 'EmissionPoint'],
  patients: [
    'Patient',
    'PatientIdentifier',
    'PatientPriorityGroup',
    'PatientChangeHistory',
    'PatientContact',
    'PatientMerge',
  ],
  prescription: ['Prescription', 'PrescriptionItem'],
  privacy: [
    'PrivacyNoticeVersion',
    'PatientAuthorization',
    'PatientAuthorizationRevocation',
    'DataSubjectRequest',
    'DataSubjectAnswerCorrection',
    'ClinicalRecordCopyReview',
    'ClinicalRecordCopySnapshot',
  ],
  shared: [
    'AccessAudit',
    'RecordVersion',
    'RecordVersionTestMark',
    'RecordVersionTestMarkAnnulment',
    'EvaluationDatabase',
  ],
  specialties: ['Specialty'],
  sri: [
    'ElectronicVoucher',
    'VoucherRenumbering',
    'ElectronicVoucherMailing',
    'ElectronicVoucherAttempt',
    'SigningCertificate',
    'SigningCertificateOpening',
  ],
  staff: [
    'Practitioner',
    'PractitionerSpecialty',
    'DurationException',
    'PractitionerSite',
    'PractitionerScheduleRule',
  ],
  telemetry: [
    'TaskTimingEvaluation',
    'TaskTimingArm',
    'TaskTiming',
    'TaskTimingTotal',
  ],
};

interface ForeignWrite {
  readonly file: string;
  readonly model: string;
  readonly since: string;
  readonly finding: string;
}

const A1 = 'auditoría A1: escritura a la tabla de otro módulo';
const M6 =
  'auditoría A1/M6: el registro de acceso se escribe a mano dentro de la transacción del módulo, no por AccessAuditRecorder';

/** The foreign writes of 23-11-2026. Remove a line when its write is gone. */
const EXCEPTIONS: readonly ForeignWrite[] = [
  {
    file: 'src/modules/staff/infrastructure/prisma-staff.repository.ts',
    model: 'User',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-agenda.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-arrival-referral.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-board.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/assistant/infrastructure/prisma-transcript-erasure.store.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/assistant/infrastructure/prisma-voiceprint.store.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/auth/infrastructure/prisma-account-admin.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/billing/infrastructure/billing-trail.write.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/documents/infrastructure/prisma-document.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-hiv-test.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-violence-screening.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/orders/infrastructure/prisma-diagnostic-report.repository.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/privacy/infrastructure/privacy-reads.ts',
    model: 'AccessAudit',
    since: '2026-11-23',
    finding: M6,
  },
  {
    file: 'src/modules/documents/infrastructure/prisma-document.repository.ts',
    model: 'Establishment',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/documents/infrastructure/prisma-document.repository.ts',
    model: 'Practitioner',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-clinical-note.repository.ts',
    model: 'AgendaEntry',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'AgendaEntry',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter.repository.ts',
    model: 'AgendaEntry',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-clinical-note.repository.ts',
    model: 'AgendaStatusHistory',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'AgendaStatusHistory',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/shared/infrastructure/prisma/waitlist-follows-merge.ts',
    model: 'WaitlistEntry',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-agenda.repository.ts',
    model: 'Encounter',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'Prescription',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'ServiceOrder',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/sri/infrastructure/prisma-electronic-voucher.repository.ts',
    model: 'Invoice',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/modules/sri/infrastructure/prisma-electronic-voucher.repository.ts',
    model: 'CreditNote',
    since: '2026-11-23',
    finding: A1,
  },
  {
    file: 'src/shared/infrastructure/clinical/prisma-recording-authorization.ts',
    model: 'PatientAuthorization',
    since: '2026-11-23',
    finding: A1,
  },
];

const WRITE_OPERATIONS = new Set([
  'create',
  'createMany',
  'createManyAndReturn',
  'update',
  'updateMany',
  'updateManyAndReturn',
  'upsert',
  'delete',
  'deleteMany',
]);

interface Model {
  readonly name: string;
  readonly table: string;
}

function readModels(): Model[] {
  const schema = readFileSync(SCHEMA, 'utf8');
  return [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(
    ([, name, body]) => ({
      name: name!,
      table: /@@map\("([^"]+)"\)/.exec(body!)?.[1] ?? name!,
    }),
  );
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });
}

/** `src/modules/<m>/…` → `<m>`; anything under `src/shared` → `shared`. */
function unitOf(file: string): string {
  const parts = file.split('/');
  return parts[1] === 'modules' ? parts[2]! : 'shared';
}

interface Write {
  readonly file: string;
  readonly model: string;
  readonly line: number;
}

/** Every write a source text makes, by model. */
function writesIn(
  file: string,
  text: string,
  models: readonly Model[],
): Write[] {
  const byDelegate = new Map(
    models.map((m) => [m.name[0]!.toLowerCase() + m.name.slice(1), m.name]),
  );
  const tables = models.map((m) => ({
    model: m.name,
    pattern: new RegExp(
      `\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+(?:"?public"?\\.)?"?${m.table}"?(?![\\w])`,
      'i',
    ),
  }));
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Write[] = [];
  const at = (node: ts.Node) =>
    tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      WRITE_OPERATIONS.has(node.expression.name.text) &&
      ts.isPropertyAccessExpression(node.expression.expression)
    ) {
      const model = byDelegate.get(node.expression.expression.name.text);
      if (model) found.push({ file, model, line: at(node) });
    }
    const sql =
      ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)
        ? node.text
        : ts.isTemplateExpression(node)
          ? [
              node.head.text,
              ...node.templateSpans.map((s) => s.literal.text),
            ].join(' ? ')
          : undefined;
    if (sql !== undefined) {
      for (const { model, pattern } of tables) {
        if (pattern.test(sql)) found.push({ file, model, line: at(node) });
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

const MODELS = readModels();
const OWNER = new Map(
  Object.entries(OWNERS).flatMap(([unit, names]) =>
    names.map((name) => [name, unit] as const),
  ),
);
const WRITES = sourceFiles(SRC_DIR).flatMap((path) =>
  writesIn(
    relative(REPO_ROOT, path).split(sep).join('/'),
    readFileSync(path, 'utf8'),
    MODELS,
  ),
);
const excepted = (w: { file: string; model: string }) =>
  EXCEPTIONS.some((e) => e.file === w.file && e.model === w.model);

describe('ADR-011, enmienda de ADR-008 (23-11) §6 — cada tabla tiene un dueño y sólo él la escribe', () => {
  it('cada modelo de schema.prisma tiene un dueño, y cada dueño declarado es un modelo que existe', () => {
    const names = new Set(MODELS.map((m) => m.name));
    expect(MODELS.filter((m) => !OWNER.has(m.name)).map((m) => m.name)).toEqual(
      [],
    );
    expect([...OWNER.keys()].filter((n) => !names.has(n))).toEqual([]);
  });

  it('cada dueño es un módulo que existe, o shared', () => {
    const modules = new Set(readdirSync(join(SRC_DIR, 'modules')));
    expect(
      Object.keys(OWNERS).filter((u) => u !== 'shared' && !modules.has(u)),
    ).toEqual([]);
  });

  it('el recorrido encuentra escrituras (control: si no viera ninguna, todo pasaría)', () => {
    expect(WRITES.length).toBeGreaterThan(200);
    expect(
      writesIn(
        'x.ts',
        'tx.agendaEntry.update({}); sql`UPDATE "invoice" SET x = 1`',
        MODELS,
      ),
    ).toEqual([
      { file: 'x.ts', model: 'AgendaEntry', line: 1 },
      { file: 'x.ts', model: 'Invoice', line: 1 },
    ]);
    expect(
      writesIn(
        'x.ts',
        '// tx.agendaEntry.update(\ntx.agendaEntry.findMany({})',
        MODELS,
      ),
    ).toEqual([]);
  });

  it('ninguna escritura nueva fuera del módulo dueño', () => {
    const foreign = WRITES.filter(
      (w) => OWNER.get(w.model) !== unitOf(w.file) && !excepted(w),
    ).map(
      (w) =>
        `${w.file}:${w.line} escribe ${w.model}, que es de «${OWNER.get(w.model)}»`,
    );
    expect(foreign).toEqual([]);
  });

  it('cada excepción sigue ocurriendo (la lista sólo encoge)', () => {
    const stale = EXCEPTIONS.filter(
      (e) => !WRITES.some((w) => w.file === e.file && w.model === e.model),
    ).map((e) => `${e.file} ya no escribe ${e.model}: borra la excepción`);
    expect(stale).toEqual([]);
  });

  it('cada excepción es de verdad ajena y lleva fecha y hallazgo', () => {
    for (const e of EXCEPTIONS) {
      expect(OWNER.get(e.model), e.file).not.toBe(unitOf(e.file));
      expect(e.since, e.file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.finding.length, e.file).toBeGreaterThan(0);
    }
  });
});

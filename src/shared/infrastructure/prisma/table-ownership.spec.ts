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
 *  - a NESTED write inside it, through a relation the schema declares:
 *    `data: { agendaEntry: { update: … } }` writes `AgendaEntry`, and on a
 *    list relation `connect`/`disconnect`/`set` write the other table too;
 *  - raw SQL in a string or template literal (and inside its `${…}`):
 *    `INSERT INTO`, `UPDATE`, `DELETE FROM`, `TRUNCATE` in upper case,
 *    followed by the model's table.
 * Not seen: a delegate kept in a variable (`const d = tx.agendaEntry`) and SQL
 * built by concatenation. Neither exists today; a review is the net for them.
 *
 * THE RATCHET. The foreign writes that exist today are listed in `EXCEPTIONS`,
 * file by file and model by model, with how many there are, the date and the
 * finding that will remove them. One more foreign write fails, in a new file
 * or in a listed one; one fewer fails too until its number comes down, so the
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
  /** How many writes that file makes to that model today: exact, so it can neither grow nor go stale. */
  readonly writes: number;
  readonly since: string;
  readonly finding: string;
}

// fecha-fija: the day the ratchet froze the debt (chore/guardas-arquitectura), not a clinical date.
const FROZEN = '2026-11-23'; // fecha-fija: see above

const A1 = 'auditoría A1: escritura a la tabla de otro módulo';
const M6 =
  'auditoría A1/M6: el registro de acceso se escribe a mano dentro de la transacción del módulo, no por AccessAuditRecorder';

/** The foreign writes of 23-11-2026. Remove a line when its write is gone. */
const EXCEPTIONS: readonly ForeignWrite[] = [
  {
    file: 'src/modules/staff/infrastructure/prisma-staff.repository.ts',
    model: 'User',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-agenda.repository.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-arrival-referral.repository.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-board.repository.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/assistant/infrastructure/prisma-transcript-erasure.store.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/assistant/infrastructure/prisma-voiceprint.store.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/auth/infrastructure/prisma-account-admin.repository.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/billing/infrastructure/billing-trail.write.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/documents/infrastructure/prisma-document.repository.ts',
    model: 'AccessAudit',
    writes: 4,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-hiv-test.repository.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-violence-screening.repository.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/orders/infrastructure/prisma-diagnostic-report.repository.ts',
    model: 'AccessAudit',
    writes: 2,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/privacy/infrastructure/privacy-reads.ts',
    model: 'AccessAudit',
    writes: 1,
    since: FROZEN,
    finding: M6,
  },
  {
    file: 'src/modules/documents/infrastructure/prisma-document.repository.ts',
    model: 'Establishment',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/documents/infrastructure/prisma-document.repository.ts',
    model: 'Practitioner',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-clinical-note.repository.ts',
    model: 'AgendaEntry',
    writes: 3,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'AgendaEntry',
    writes: 3,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter.repository.ts',
    model: 'AgendaEntry',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-clinical-note.repository.ts',
    model: 'AgendaStatusHistory',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'AgendaStatusHistory',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/shared/infrastructure/prisma/waitlist-follows-merge.ts',
    model: 'WaitlistEntry',
    writes: 3,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/agenda/infrastructure/prisma-agenda.repository.ts',
    model: 'Encounter',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'Prescription',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/encounter/infrastructure/prisma-encounter-exit.repository.ts',
    model: 'ServiceOrder',
    writes: 1,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/sri/infrastructure/prisma-electronic-voucher.repository.ts',
    model: 'Invoice',
    writes: 4,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/modules/sri/infrastructure/prisma-electronic-voucher.repository.ts',
    model: 'CreditNote',
    writes: 4,
    since: FROZEN,
    finding: A1,
  },
  {
    file: 'src/shared/infrastructure/clinical/prisma-recording-authorization.ts',
    model: 'PatientAuthorization',
    writes: 1,
    since: FROZEN,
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

/** Nested writes inside `data`: on any relation, and these too on a list one. */
const NESTED_WRITES = new Set([
  'create',
  'createMany',
  'connectOrCreate',
  'update',
  'updateMany',
  'upsert',
  'delete',
  'deleteMany',
]);
/** On a LIST relation the foreign key lives in the other table: these write it. */
const NESTED_LINKS = new Set(['connect', 'disconnect', 'set']);

interface Model {
  readonly name: string;
  readonly table: string;
  /** Relation field → [related model, is it a list]. */
  readonly relations: ReadonlyMap<string, readonly [string, boolean]>;
}

function readModels(): Model[] {
  const schema = readFileSync(SCHEMA, 'utf8');
  const blocks = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)];
  const names = new Set(blocks.map(([, name]) => name!));
  return blocks.map(([, name, body]) => ({
    name: name!,
    table: /@@map\("([^"]+)"\)/.exec(body!)?.[1] ?? name!,
    relations: new Map(
      [...body!.matchAll(/^\s+(\w+)\s+(\w+)(\[\])?\??(?=\s|$)/gm)]
        .filter(([, , type]) => names.has(type!))
        .map(([, field, type, list]) => [
          field!,
          [type!, list === '[]'] as const,
        ]),
    ),
  }));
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

const propertyName = (p: ts.ObjectLiteralElementLike): string | undefined =>
  ts.isPropertyAssignment(p) &&
  (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
    ? p.name.text
    : undefined;

/** `tx.agendaEntry!` → `tx.agendaEntry`. */
const unwrap = (node: ts.Expression): ts.Expression =>
  ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)
    ? unwrap(node.expression)
    : node;

/** Every write a source text makes, by model. */
function writesIn(
  file: string,
  text: string,
  models: readonly Model[],
): Write[] {
  const byName = new Map(models.map((m) => [m.name, m]));
  const byDelegate = new Map(
    models.map((m) => [m.name[0]!.toLowerCase() + m.name.slice(1), m]),
  );
  // Upper-case keywords and a quoted or bare table name followed by a break:
  // the SQL of this code base is written that way, and an error message
  // («could not update patient») is not.
  const tables = models.map((m) => ({
    model: m.name,
    pattern: new RegExp(
      `\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM|TRUNCATE(?:\\s+TABLE)?)\\s+(?:"?public"?\\.)?("${m.table}"|${m.table}(?=[\\s(;,]|$))`,
    ),
  }));
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found: Write[] = [];
  const at = (node: ts.Node) =>
    tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;

  /** Walks the arguments of a write to `model` for nested writes to its relations. */
  const nested = (node: ts.Node, model: Model): void => {
    if (ts.isArrayLiteralExpression(node)) {
      node.elements.forEach((e) => nested(e, model));
      return;
    }
    if (!ts.isObjectLiteralExpression(node)) return;
    for (const property of node.properties) {
      if (!ts.isPropertyAssignment(property)) continue;
      const relation = model.relations.get(propertyName(property) ?? '');
      const value = property.initializer;
      const related = relation && byName.get(relation[0]);
      if (related && ts.isObjectLiteralExpression(value)) {
        const operations = value.properties.filter((op) => {
          const name = propertyName(op) ?? '';
          return (
            NESTED_WRITES.has(name) || (relation[1] && NESTED_LINKS.has(name))
          );
        });
        if (operations.length > 0) {
          found.push({ file, model: related.name, line: at(property) });
        }
        operations.forEach((op) =>
          nested((op as ts.PropertyAssignment).initializer, related),
        );
      } else {
        nested(value, model);
      }
    }
  };

  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      WRITE_OPERATIONS.has(node.expression.name.text)
    ) {
      const target = unwrap(node.expression.expression);
      const model = ts.isPropertyAccessExpression(target)
        ? byDelegate.get(target.name.text)
        : undefined;
      if (model) {
        found.push({ file, model: model.name, line: at(node) });
        node.arguments.forEach((argument) => nested(argument, model));
      }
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
    }
    // Into the `${…}` of a template too: a fragment can hold its own SQL.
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
/** Foreign writes by `<file> <model>`, with their lines. */
const FOREIGN = WRITES.filter(
  (w) => OWNER.get(w.model) !== unitOf(w.file),
).reduce(
  (all, w) =>
    all.set(`${w.file} ${w.model}`, [
      ...(all.get(`${w.file} ${w.model}`) ?? []),
      w.line,
    ]),
  new Map<string, number[]>(),
);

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
        "// tx.agendaEntry.update(\ntx.agendaEntry.findMany({}); throw new Error('could not update patient');",
        MODELS,
      ),
    ).toEqual([]);
    // Nested, through a relation of the schema, and with a non-null delegate.
    expect(
      writesIn(
        'x.ts',
        'tx.encounter!.update({ where: { id }, data: { agendaEntry: { update: { status: \'X\' } }, prescriptions: { connect: [{ id }] } } });\nTRUNCATE_ME;\nsql`TRUNCATE TABLE "site"`',
        MODELS,
      ),
    ).toEqual([
      { file: 'x.ts', model: 'Encounter', line: 1 },
      { file: 'x.ts', model: 'AgendaEntry', line: 1 },
      { file: 'x.ts', model: 'Prescription', line: 1 },
      { file: 'x.ts', model: 'Site', line: 3 },
    ]);
  });

  it('ninguna escritura nueva fuera del módulo dueño, ni una más en las excepciones', () => {
    const offenders = [...FOREIGN].flatMap(([key, lines]) => {
      const exception = EXCEPTIONS.find((e) => `${e.file} ${e.model}` === key);
      if (exception && lines.length <= exception.writes) return [];
      const [file, model] = key.split(' ');
      return [
        `${file} escribe ${model} (de «${OWNER.get(model!)}») ${lines.length} vez/veces` +
          (exception ? ` y la excepción dice ${exception.writes}` : '') +
          `: líneas ${lines.join(', ')}`,
      ];
    });
    expect(offenders).toEqual([]);
  });

  it('cada excepción sigue ocurriendo tantas veces como dice (la lista sólo encoge)', () => {
    const stale = EXCEPTIONS.filter(
      (e) => (FOREIGN.get(`${e.file} ${e.model}`)?.length ?? 0) < e.writes,
    ).map(
      (e) =>
        `${e.file} escribe ${e.model} ${FOREIGN.get(`${e.file} ${e.model}`)?.length ?? 0} vez/veces y la excepción dice ${e.writes}: bájala o bórrala`,
    );
    expect(stale).toEqual([]);
  });

  it('cada excepción es de verdad ajena y lleva fecha y hallazgo', () => {
    for (const e of EXCEPTIONS) {
      expect(OWNER.get(e.model), e.file).not.toBe(unitOf(e.file));
      expect(e.writes, e.file).toBeGreaterThan(0);
      expect(e.since, e.file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(e.finding.length, e.file).toBeGreaterThan(0);
    }
  });
});

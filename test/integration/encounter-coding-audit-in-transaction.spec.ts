import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import '../../src/modules/encounter/infrastructure/encounter.constraints';
import { contentHashOf } from '../../src/modules/encounter/domain/clinical-note';
import type { DentalIndexAudit } from '../../src/modules/encounter/domain/dental-index.repository';
import type { ProgramBlockAudit } from '../../src/modules/encounter/domain/program-blocks.repository';
import {
  referralFormContent,
  type ReferralDraft,
} from '../../src/modules/encounter/domain/referral';
import type { IssueAuthor } from '../../src/modules/encounter/domain/referral.repository';
import { PrismaClinicalCodingRepository } from '../../src/modules/encounter/infrastructure/prisma-clinical-coding.repository';
import { PrismaDentalIndexRepository } from '../../src/modules/encounter/infrastructure/prisma-dental-index.repository';
import { PrismaProcedureConsentRepository } from '../../src/modules/encounter/infrastructure/prisma-procedure-consent.repository';
import { PrismaProgramBlocksRepository } from '../../src/modules/encounter/infrastructure/prisma-program-blocks.repository';
import { PrismaReferralRepository } from '../../src/modules/encounter/infrastructure/prisma-referral.repository';
import { clinicalDateOf } from '../../src/shared/domain/clinic-time';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { aTariffConcept } from './orders-fixtures';
import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { auditBy, auditRows, refuseAuditRowsOf } from './setup/write-audit';

/**
 * EN-319 (D-361 §5) against a real PostgreSQL, for block K, the 024, the
 * dental index, the referrals and the program blocks: the trail row of a
 * clinical write lands in the write's own transaction. A TEST trigger
 * refuses the rows of one resource type; with it, the write throws and the
 * clinical row did not change. Without it — the positive control on the
 * SAME call — both the clinical row and its trail row are there.
 *
 * Every instant derives from `Date.now()`.
 */
const db = useDatabase();

const asService = (prisma: PrismaClient) => prisma as unknown as PrismaService;
const REFUSED = /access_audit row refused/;
const DAY = 24 * 60 * 60 * 1000;

/** An attention an hour ago, of a patient `age` old then; still open. */
async function anAttention(
  prisma: PrismaClient,
  age: { years: number; months?: number } = { years: 30 },
) {
  const startedAt = new Date(Date.now() - 3_600_000);
  const [y, m, d] = clinicalDateOf(startedAt).split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const site = await createSite(prisma);
  const practitioner = await createPractitioner(prisma);
  const patient = await createPatient(prisma, {
    // Never past the 28th, so the month does not overflow and the frozen age
    // is exactly the one named.
    birthDate: new Date(
      Date.UTC(y - age.years, m - 1 - (age.months ?? 0), Math.min(d, 28)),
    ),
  });
  const encounter = await createEncounter(prisma, {
    siteId: site.id,
    practitionerId: practitioner.id,
    patientId: patient.id,
    startedAt,
  });
  return {
    encounter,
    sites: [site.id],
    practitionerId: practitioner.id,
    userId: practitioner.userId,
  };
}

type Attention = Awaited<ReturnType<typeof anAttention>>;

/** A CIE-10 concept in force a year before the attention and after it. */
async function aCie10Concept(
  prisma: PrismaClient,
  at: Attention,
  code: string,
) {
  const system = await prisma.catalogSystem.upsert({
    where: { code: 'CIE10' },
    create: { code: 'CIE10', name: 'CIE-10' },
    update: {},
  });
  return prisma.catalogConcept.create({
    data: {
      systemId: system.id,
      code,
      display: `Diagnóstico ${code}`,
      validFrom: new Date(at.encounter.startedAt.getTime() - 365 * DAY),
    },
  });
}

/**
 * Runs `write` with the trail of `resourceType` refused, and expects the
 * refusal; the trigger is removed whatever happens.
 */
async function refusedWithTrailClosed(
  prisma: PrismaClient,
  resourceType: string,
  write: () => Promise<unknown>,
): Promise<void> {
  const allow = await refuseAuditRowsOf(prisma, resourceType);
  try {
    await expect(write()).rejects.toThrow(REFUSED);
  } finally {
    await allow();
  }
}

describe('EN-319 el bloque K escribe su fila de bitácora en su transacción', () => {
  const TYPE = 'encounter_diagnosis';

  it('EN-319 registrar un diagnóstico: si la base rechaza la fila, el diagnóstico no queda; sin el rechazo, quedan los dos', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const concept = await aCie10Concept(prisma, at, 'J02.9');
    const coding = new PrismaClinicalCodingRepository(asService(prisma));
    const record = () =>
      coding.addDiagnosis({
        encounterId: at.encounter.id,
        conceptId: concept.id,
        certainty: 'DEFINITIVE',
        occurrence: 'FIRST_TIME',
        sites: at.sites,
        audit: auditBy(at.userId, TYPE, 'CREATE'),
      });

    await refusedWithTrailClosed(prisma, TYPE, record);
    expect(await prisma.encounterDiagnosis.count()).toBe(0);

    // Positive control: the same call, the trail open.
    const diagnosis = await record();
    expect(await prisma.encounterDiagnosis.count()).toBe(1);
    await expect(
      prisma.accessAudit.findMany({
        where: { resourceType: TYPE },
        select: { userId: true, resourceId: true, action: true },
      }),
    ).resolves.toEqual([
      { userId: at.userId, resourceId: diagnosis.id, action: 'CREATE' },
    ]);
  });

  it('EN-319 editar, hacer principal, quitar y deshacer: con la fila rechazada nada cambia; sin el rechazo, cada uno queda con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const coding = new PrismaClinicalCodingRepository(asService(prisma));
    const stamp = (action: 'CREATE' | 'UPDATE') => auditBy(at.userId, TYPE, action); // prettier-ignore
    const authority = {
      editedById: at.userId,
      mayCorrectAfterDischarge: true,
      sites: at.sites,
    };
    const [first, second] = [
      await aCie10Concept(prisma, at, 'J02.9'),
      await aCie10Concept(prisma, at, 'I10.X'),
    ];
    const principal = await coding.addDiagnosis({ encounterId: at.encounter.id, conceptId: first.id, certainty: 'DEFINITIVE', occurrence: 'FIRST_TIME', sites: at.sites, audit: stamp('CREATE') }); // prettier-ignore
    const other = await coding.addDiagnosis({ encounterId: at.encounter.id, conceptId: second.id, certainty: 'DEFINITIVE', occurrence: 'FIRST_TIME', sites: at.sites, audit: stamp('CREATE') }); // prettier-ignore
    const ranks = async () =>
      (
        await prisma.encounterDiagnosis.findMany({
          orderBy: { cie10Code: 'asc' },
          select: { cie10Code: true, rank: true, certainty: true },
        })
      ).map((row) => [row.cie10Code, row.rank, row.certainty]);
    const before = await ranks();

    const edit = () =>
      coding.editDiagnosis({ ...authority, encounterId: at.encounter.id, diagnosisId: other.id, certainty: 'PRESUMPTIVE', reason: null, audit: stamp('UPDATE') }); // prettier-ignore
    const makePrimary = () =>
      coding.makePrimary({ ...authority, encounterId: at.encounter.id, diagnosisId: other.id, audit: stamp('UPDATE') }); // prettier-ignore
    const retract = () =>
      coding.retractDiagnosis({ encounterId: at.encounter.id, diagnosisId: principal.id, reason: null, retractedById: at.userId, mayCorrectAfterDischarge: true, sites: at.sites, audit: stamp('UPDATE') }); // prettier-ignore
    const restore = () =>
      coding.restoreDiagnosis({ encounterId: at.encounter.id, retractionId: principal.id, restoredById: at.userId, sites: at.sites, audit: stamp('CREATE') }); // prettier-ignore

    await refusedWithTrailClosed(prisma, TYPE, edit);
    await refusedWithTrailClosed(prisma, TYPE, makePrimary);
    await refusedWithTrailClosed(prisma, TYPE, retract);
    expect(await ranks()).toEqual(before);
    expect(await prisma.encounterDiagnosisRetraction.count()).toBe(0);
    expect(await prisma.recordVersion.count({ where: { resourceType: TYPE } })).toBe(0); // prettier-ignore

    // Positive control: the same calls, the trail open.
    await edit();
    await makePrimary();
    expect(await ranks()).toEqual([
      ['I10.X', 1, 'PRESUMPTIVE'],
      ['J02.9', 3, 'DEFINITIVE'],
    ]);
    await retract();
    expect(await prisma.encounterDiagnosisRetraction.count()).toBe(1);

    await refusedWithTrailClosed(prisma, TYPE, restore);
    expect(await prisma.encounterDiagnosis.count()).toBe(1);
    expect(
      (await prisma.encounterDiagnosisRetraction.findFirstOrThrow()).restoredAt,
    ).toBeNull();
    const restored = await restore();
    expect(await prisma.encounterDiagnosis.count()).toBe(2);

    await expect(auditRows(prisma, TYPE, 'CREATE')).resolves.toBe(3);
    await expect(auditRows(prisma, TYPE, 'UPDATE')).resolves.toBe(3);
    // The restoration's row names the NEW diagnosis, the one written.
    await expect(
      prisma.accessAudit.count({ where: { resourceType: TYPE, resourceId: restored.id } }), // prettier-ignore
    ).resolves.toBe(1);
  });

  it('EN-319 corregir la codificación de la atención: con la fila rechazada la atención no cambia; sin el rechazo, cambia con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const coding = new PrismaClinicalCodingRepository(asService(prisma));
    const correct = () =>
      coding.correctEncounterCoding({
        encounterId: at.encounter.id,
        visitSequence: 'SUBSEQUENT',
        editedById: at.userId,
        mayCorrectAfterDischarge: true,
        sites: at.sites,
        audit: auditBy(at.userId, 'encounter', 'UPDATE'),
      });
    const sequence = async () =>
      (await prisma.encounter.findUniqueOrThrow({ where: { id: at.encounter.id } })).visitSequence; // prettier-ignore

    await refusedWithTrailClosed(prisma, 'encounter', correct);
    expect(await sequence()).toBe('FIRST_TIME');

    await correct();
    expect(await sequence()).toBe('SUBSEQUENT');
    await expect(
      prisma.accessAudit.count({ where: { resourceType: 'encounter', resourceId: at.encounter.id, action: 'UPDATE' } }), // prettier-ignore
    ).resolves.toBe(1);
  });

  it('EN-319 registrar, corregir, quitar y restaurar un procedimiento: con la fila rechazada nada queda; sin el rechazo, cada uno con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const concept = await aTariffConcept(prisma);
    const coding = new PrismaClinicalCodingRepository(asService(prisma));
    const PROCEDURE = 'encounter_procedure';
    const stamp = (action: 'CREATE' | 'UPDATE') => auditBy(at.userId, PROCEDURE, action); // prettier-ignore

    const record = () =>
      coding.addProcedure({ encounterId: at.encounter.id, conceptId: concept.id, quantity: 2, recordedById: at.userId, sites: at.sites, audit: stamp('CREATE') }); // prettier-ignore
    await refusedWithTrailClosed(prisma, PROCEDURE, record);
    expect(await prisma.encounterProcedure.count()).toBe(0);
    const procedure = await record();

    const edit = () =>
      coding.editProcedure({ encounterId: at.encounter.id, procedureId: procedure.id, quantity: 1, editedById: at.userId, mayCorrectAfterDischarge: true, sites: at.sites, audit: stamp('UPDATE') }); // prettier-ignore
    const retract = () =>
      coding.retractProcedure({ encounterId: at.encounter.id, procedureId: procedure.id, reason: 'Registrado por error', retractedById: at.userId, mayCorrectAfterDischarge: true, sites: at.sites, audit: stamp('UPDATE') }); // prettier-ignore
    const restore = () =>
      coding.restoreProcedure({ encounterId: at.encounter.id, retractionId: procedure.id, restoredById: at.userId, sites: at.sites, audit: stamp('CREATE') }); // prettier-ignore

    await refusedWithTrailClosed(prisma, PROCEDURE, edit);
    await refusedWithTrailClosed(prisma, PROCEDURE, retract);
    expect(
      await prisma.encounterProcedure.findUniqueOrThrow({ where: { id: procedure.id }, select: { quantity: true } }), // prettier-ignore
    ).toEqual({ quantity: 2 });
    expect(await prisma.encounterProcedureRetraction.count()).toBe(0);

    await edit();
    await retract();
    expect(await prisma.encounterProcedure.count()).toBe(0);
    expect(await prisma.encounterProcedureRetraction.count()).toBe(1);

    await refusedWithTrailClosed(prisma, PROCEDURE, restore);
    expect(await prisma.encounterProcedure.count()).toBe(0);
    const restored = await restore();
    expect(restored.quantity).toBe(1);

    await expect(auditRows(prisma, PROCEDURE, 'CREATE')).resolves.toBe(2);
    await expect(auditRows(prisma, PROCEDURE, 'UPDATE')).resolves.toBe(2);
  });
});

describe('EN-319 el 024: la negativa y la revocación escriben su fila en su transacción', () => {
  const TYPE = 'procedure_consent';

  it('EN-319 la negativa: con la fila rechazada no queda; sin el rechazo, queda con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const concept = await aTariffConcept(prisma);
    const consents = new PrismaProcedureConsentRepository(asService(prisma));
    const refuse = () =>
      consents.addRefusal({
        encounterId: at.encounter.id,
        refusal: {
          conceptId: concept.id,
          signer: 'PATIENT',
          representative: null,
          witness: null,
        },
        recordedById: at.userId,
        sites: at.sites,
        audit: auditBy(at.userId, TYPE, 'CREATE'),
      });

    await refusedWithTrailClosed(prisma, TYPE, refuse);
    expect(await prisma.procedureConsent.count()).toBe(0);

    const refusal = await refuse();
    expect(await prisma.procedureConsent.count({ where: { kind: 'REFUSED' } })).toBe(1); // prettier-ignore
    await expect(
      prisma.accessAudit.count({ where: { resourceType: TYPE, resourceId: refusal.id, action: 'CREATE' } }), // prettier-ignore
    ).resolves.toBe(1);
  });

  it('EN-319 la revocación: con la fila rechazada el consentimiento sigue vigente; sin el rechazo, queda revocado con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const concept = await aTariffConcept(prisma);
    const coding = new PrismaClinicalCodingRepository(asService(prisma));
    const procedure = await coding.addProcedure({
      encounterId: at.encounter.id,
      conceptId: concept.id,
      quantity: 1,
      recordedById: at.userId,
      consent: {
        paper: { kind: 'SIGNED', signer: 'PATIENT', representative: null },
        recordedById: at.userId,
      },
      sites: at.sites,
      audit: auditBy(at.userId, 'encounter_procedure', 'CREATE'),
    });
    const consentId = procedure.consent!.id;
    const consents = new PrismaProcedureConsentRepository(asService(prisma));
    const revoke = () =>
      consents.revoke({
        encounterId: at.encounter.id,
        consentId,
        revocation: { signer: 'PATIENT', representative: null },
        revokedById: at.userId,
        sites: at.sites,
        audit: auditBy(at.userId, TYPE, 'UPDATE'),
      });

    await refusedWithTrailClosed(prisma, TYPE, revoke);
    expect(await prisma.procedureConsentRevocation.count()).toBe(0);

    await revoke();
    expect(await prisma.procedureConsentRevocation.count()).toBe(1);
    await expect(
      prisma.accessAudit.count({ where: { resourceType: TYPE, resourceId: consentId, action: 'UPDATE' } }), // prettier-ignore
    ).resolves.toBe(1);
  });
});

describe('EN-319 el índice dental y los bloques de programa: la acción la nombra el resultado, en la transacción', () => {
  it('EN-319 el CPO-D: con la fila rechazada no se registra ni se corrige; sin el rechazo, CREATE y UPDATE; el mismo conteo no escribe fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma, { years: 30 });
    const dental = new PrismaDentalIndexRepository(asService(prisma));
    const TYPE = 'encounter_dental_index';
    const stamp: DentalIndexAudit = {
      userId: at.userId,
      resourceType: TYPE,
      resourceId: at.encounter.id,
    };
    const query = { encounterId: at.encounter.id, sites: at.sites };
    const counts = { decayed: 4, extracted: null, filled: 6, missing: 1 };
    const save = (decayed: number) =>
      dental.save(query, { ...counts, decayed }, at.userId, stamp);

    await refusedWithTrailClosed(prisma, TYPE, () => save(4));
    expect(await prisma.encounterDentalIndex.count()).toBe(0);
    await expect(save(4)).resolves.toMatchObject({ outcome: 'CREATED' });

    await refusedWithTrailClosed(prisma, TYPE, () => save(5));
    expect((await dental.find(query))?.decayed).toBe(4);
    await expect(save(5)).resolves.toMatchObject({ outcome: 'UPDATED' });

    // The same counts write nothing, so the closed trail does not refuse them.
    const allow = await refuseAuditRowsOf(prisma, TYPE);
    try {
      await expect(save(5)).resolves.toMatchObject({ outcome: 'UNCHANGED' });
    } finally {
      await allow();
    }

    await expect(
      prisma.accessAudit.findMany({
        where: { resourceType: TYPE },
        orderBy: { occurredAt: 'asc' },
        select: { resourceId: true, action: true },
      }),
    ).resolves.toEqual([
      { resourceId: at.encounter.id, action: 'CREATE' },
      { resourceId: at.encounter.id, action: 'UPDATE' },
    ]);
  });

  it('EN-319 el SIVAN del lactante: con la fila rechazada no se registra ni se corrige; sin el rechazo, CREATE y UPDATE con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma, { years: 0, months: 3 });
    const blocks = new PrismaProgramBlocksRepository(asService(prisma));
    const TYPE = 'encounter_program';
    const stamp: ProgramBlockAudit = {
      userId: at.userId,
      resourceType: TYPE,
      resourceId: at.encounter.id,
    };
    const query = { encounterId: at.encounter.id, sites: at.sites };
    const save = (exclusiveBreastfeeding: boolean) =>
      blocks.saveNutrition(
        query,
        { motherBreastfeeding: true, exclusiveBreastfeeding, complementaryFeeding: null }, // prettier-ignore
        at.userId,
        stamp,
      );

    await refusedWithTrailClosed(prisma, TYPE, () => save(true));
    expect(await prisma.encounterNutrition.count()).toBe(0);
    await expect(save(true)).resolves.toMatchObject({ outcome: 'CREATED' });

    await refusedWithTrailClosed(prisma, TYPE, () => save(false));
    expect((await blocks.findNutrition(query))?.exclusiveBreastfeeding).toBe(true); // prettier-ignore
    await expect(save(false)).resolves.toMatchObject({ outcome: 'UPDATED' });

    await expect(auditRows(prisma, TYPE, 'CREATE')).resolves.toBe(1);
    await expect(auditRows(prisma, TYPE, 'UPDATE')).resolves.toBe(1);
  });
});

describe('EN-319 las referencias y las interconsultas escriben su fila en su transacción', () => {
  const draft: ReferralDraft = {
    direction: 'REFERRAL',
    destination: { mspUnicode: '05176', name: 'Hospital General de Chone' },
    specialtyId: null,
    priority: 'ROUTINE',
    reason: 'Valoración por cardiología',
    summary: null,
    respondsToId: null,
  };

  it('EN-319 emitir y anular una referencia: con la fila rechazada no queda ni la referencia ni su 053, ni se anula; sin el rechazo, cada acto con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const referrals = new PrismaReferralRepository(asService(prisma));
    const query = { encounterId: at.encounter.id, sites: at.sites };
    const author = (): IssueAuthor => ({
      practitionerId: at.practitionerId,
      at: new Date(),
    });
    const issue = () => {
      const by = author();
      return referrals.issueReferral(
        query,
        draft,
        by,
        (context) => {
          const content = referralFormContent(draft, context);
          return {
            content,
            contentHash: contentHashOf({ content, signedById: by.practitionerId, signedAt: by.at }), // prettier-ignore
          };
        },
        auditBy(at.userId, 'referral', 'CREATE'),
      );
    };

    await refusedWithTrailClosed(prisma, 'referral', issue);
    expect(await prisma.referral.count()).toBe(0);
    expect(await prisma.clinicalNote.count()).toBe(0);
    const issued = await issue();
    expect(await prisma.clinicalNote.count({ where: { status: 'SIGNED' } })).toBe(1); // prettier-ignore

    const cancel = () =>
      referrals.cancelReferral(
        { ...query, referralId: issued.id },
        author(),
        'Emitida por error',
        auditBy(at.userId, 'referral', 'UPDATE'),
      );
    await refusedWithTrailClosed(prisma, 'referral', cancel);
    expect((await prisma.referral.findUniqueOrThrow({ where: { id: issued.id } })).status).toBe('ISSUED'); // prettier-ignore
    expect(await prisma.clinicalNote.count({ where: { status: 'SIGNED' } })).toBe(1); // prettier-ignore

    await cancel();
    expect((await prisma.referral.findUniqueOrThrow({ where: { id: issued.id } })).status).toBe('CANCELLED'); // prettier-ignore
    await expect(
      prisma.accessAudit.findMany({
        where: { resourceType: 'referral', resourceId: issued.id },
        orderBy: { occurredAt: 'asc' },
        select: { action: true },
      }),
    ).resolves.toEqual([{ action: 'CREATE' }, { action: 'UPDATE' }]);
  });

  it('EN-319 registrar y anular una interconsulta recibida: con la fila rechazada nada cambia; sin el rechazo, cada acto con su fila', async () => {
    const prisma = db();
    const at = await anAttention(prisma);
    const referrals = new PrismaReferralRepository(asService(prisma));
    const query = { encounterId: at.encounter.id, sites: at.sites };
    const author = (): IssueAuthor => ({
      practitionerId: at.practitionerId,
      at: new Date(),
    });
    const TYPE = 'interconsultation';
    const issue = () =>
      referrals.issueInterconsultation(
        query,
        {
          role: 'RECEIVED',
          requestedByName: 'Servicio de Medicina Interna',
          reason: 'Valoración de lesión cutánea',
          findings: null,
          opinion: 'Dermatitis de contacto; tratamiento tópico',
        },
        author(),
        null,
        auditBy(at.userId, TYPE, 'CREATE'),
      );

    await refusedWithTrailClosed(prisma, TYPE, issue);
    expect(await prisma.interconsultation.count()).toBe(0);
    const received = await issue();

    const cancel = () =>
      referrals.cancelInterconsultation(
        { ...query, interconsultationId: received.id },
        author(),
        'Registrada por error',
        auditBy(at.userId, TYPE, 'UPDATE'),
      );
    await refusedWithTrailClosed(prisma, TYPE, cancel);
    expect((await prisma.interconsultation.findUniqueOrThrow({ where: { id: received.id } })).status).toBe('ANSWERED'); // prettier-ignore

    await cancel();
    expect((await prisma.interconsultation.findUniqueOrThrow({ where: { id: received.id } })).status).toBe('CANCELLED'); // prettier-ignore
    await expect(auditRows(prisma, TYPE, 'CREATE')).resolves.toBe(1);
    await expect(auditRows(prisma, TYPE, 'UPDATE')).resolves.toBe(1);
  });
});

import type { Prisma, PrismaClient } from '@prisma/client';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';

import { PatientMergeService } from '../../src/modules/patients/application/patient-merge.service';
import { PrismaPatientRepository } from '../../src/modules/patients/infrastructure/prisma-patient.repository';
import { PrescriptionService } from '../../src/modules/prescription/application/prescription.service';
import { PrismaPrescriptionRepository } from '../../src/modules/prescription/infrastructure/prisma-prescription.repository';
import { writeItem } from '../../src/modules/prescription/domain/written-item';
import { PrismaActiveAllergyReader } from '../../src/modules/clinical-record/infrastructure/prisma-active-allergy.reader';
import { PrismaAllergyAbsenceReader } from '../../src/modules/clinical-record/infrastructure/standing-allergy-absence';
import '../../src/modules/prescription/infrastructure/prescription.constraints';
import {
  WallClockTime,
  addDays,
  atWallClock,
  clinicalDateOf,
} from '../../src/shared/domain/clinic-time';
import { extractDatabaseProblem } from '../../src/shared/http/database-problem';
import type { AccessAuditRecorder } from '../../src/shared/audit/access-audit.port';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { attemptWhileAnnulled } from './setup/encounter-race';
import { useDatabase, useOwnerDatabase } from './setup/database';
import { revisionNow } from './setup/read-revision';
import { auditBy } from './setup/write-audit';
import {
  createIssuedPrescription,
  createPatient,
  createSite,
  createUser,
  giveSiteACity,
} from './setup/fixtures';

/**
 * The prescription against a real PostgreSQL.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * THE GUARANTEES THAT ONLY THE DATABASE CAN DEMONSTRATE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 *  - PR-003: `prescription_issued_coherence`. A draft cannot carry an instant
 *    of issue and an issued prescription cannot be missing one — which is what
 *    keeps the validity of art. 18 computable for ever.
 *  - PR-011, PR-107: `prescription_discard_states_who_and_when` and
 *    `prescription_discard_only_from_draft`. Discarding a draft demands who
 *    and when TOGETHER, and cannot touch a prescription that was issued —
 *    that one is annulled, which is the other act. Both are `CHECK`s, so both
 *    are shown here rather than trusted to the service that writes them.
 *  - PR-110: `prescription_item_off_formulary`. Prescribing outside the CNMB is
 *    allowed and needs no reason (D-128.6); a line without concept carries the
 *    mark.
 *  - PR-007: the concept has to be a CNMB medicine IN FORCE on the clinical
 *    date, resolved with `AT TIME ZONE 'America/Guayaquil'`. A double returning
 *    what we asked it for proves nothing about a `daterange @>`.
 *  - PR-062: the allergy of an ABSORBED chart refuses the issue from the
 *    surviving one. This one cannot be shown any other way at all: it depends
 *    on the merge link being walked in the database.
 *
 * ⚠️ AND THE FIRST TWO ARE EXERCISED THROUGH RAW SQL AS WELL AS THROUGH THE
 * REPOSITORY, which is how an import, a `psql` or a use case somebody writes in
 * two years reaches them. If only the first path were tested, an application
 * check would look indistinguishable from a database guarantee.
 */
const db = useDatabase();
const owner = useOwnerDatabase();

/** PR-038, PR-039. Art. 5.e of the receta, demanded at the issue. */
const INDICATIONS = {
  warningSigns: 'Fiebre mayor de 39 °C o dificultad para respirar',
  nonPharmacologicalAdvice: 'Abundantes líquidos y reposo relativo',
};

const ENCOUNTER_STARTED_AT = new Date('2026-09-14T14:00:00Z');

const repositoryOf = (prisma: PrismaClient) =>
  new PrismaPrescriptionRepository(prisma as unknown as PrismaService);

const serviceOf = (prisma: PrismaClient) => {
  const audit: AccessAuditRecorder = { record: () => Promise.resolve() };
  const logger = { setContext: vi.fn(), info: vi.fn() } as unknown as PinoLogger; // prettier-ignore
  return new PrescriptionService(
    repositoryOf(prisma),
    // PR-062. El MISMO lector que usa la consulta del médico: «la ficha y las
    // que absorbió» se escribe una vez para todo el sistema.
    new PrismaActiveAllergyReader(prisma as unknown as PrismaService),
    audit,
    logger,
    // DOC-109 is proven in `documents-http.spec.ts`.
    { archiveAnnulled: () => Promise.resolve(null) },
    // PR-117. The statement the attention's band reads.
    new PrismaAllergyAbsenceReader(prisma as unknown as PrismaService),
  );
};

/**
 * PR-118. The merge admissions runs, over the real `patients` repository: the
 * point is that THIS path leaves the absorbed chart's attention open.
 */
const mergeServiceOf = (prisma: PrismaClient) =>
  new PatientMergeService(
    new PrismaPatientRepository(prisma as unknown as PrismaService),
    { setContext: vi.fn(), info: vi.fn() } as unknown as PinoLogger,
    { recordMany: () => Promise.resolve() },
  );

/** A CNMB medicine as the catalogue holds it: a system and a versioned concept. */
async function aCnmbConcept(
  prisma: PrismaClient,
  concept: {
    code: string;
    display: string;
    validFrom: Date;
    validTo?: Date;
    /** PR-070. `{ controlled: true }` marks a narcotic or psychotropic. */
    attributes?: Prisma.InputJsonObject;
  },
  systemCode = 'CNMB',
) {
  const system = await prisma.catalogSystem.upsert({
    where: { code: systemCode },
    create: { code: systemCode, name: `Catálogo ${systemCode}` },
    update: {},
  });

  return prisma.catalogConcept.create({
    data: {
      systemId: system.id,
      code: concept.code,
      display: concept.display,
      validFrom: concept.validFrom,
      validTo: concept.validTo ?? null,
      ...(concept.attributes ? { attributes: concept.attributes } : {}),
    },
  });
}

/**
 * PR-021. A site whose parish hangs off a canton, which is «la ciudad» of art.
 * 5.a.ii.
 *
 * TWO CONCEPTS AND NOT ONE, because the city is the PARENT of the parish in the
 * DPA tree: `site` has no city column (⚠️ **Falta esquema**), and the two hops
 * are what the adapter walks.
 */
async function aSiteWithCity(prisma: PrismaClient, city = 'Quito') {
  return giveSiteACity(prisma, (await createSite(prisma)).id, city);
}

/** PR-004, PR-034. A prescriber with an ACESS registration in force. */
async function aPrescriber(
  prisma: PrismaClient,
  overrides: {
    acessRegistration?: string | null;
    acessExpiresOn?: Date | null;
    contactPhone?: string | null;
  } = {},
) {
  const user = await prisma.user.create({
    data: {
      email: `medico-${Date.now()}-${Math.trunc(performance.now() * 1000)}@clinica.ec`, // prettier-ignore
      passwordHash: 'not-a-real-hash',
      firstName: 'Ana',
      lastName: 'Villacís',
      acessRegistration:
        overrides.acessRegistration === undefined
          ? 'ACESS-11223'
          : overrides.acessRegistration,
      acessExpiresOn:
        overrides.acessExpiresOn === undefined
          ? new Date('2030-01-01')
          : overrides.acessExpiresOn,
    },
  });
  return prisma.practitioner.create({
    data: {
      userId: user.id,
      // PR-040. Art. 5.e.vi — printed beside the warning signs.
      emergencyContactPhone:
        overrides.contactPhone === undefined
          ? '0991234567'
          : overrides.contactPhone,
    },
  });
}

/** An attention ready to be prescribed on, with everything art. 5 needs. */
/**
 * PR-095. The diagnosis art. 5.b.iii prints: without one the receta is not
 * issued. One CIE-10 concept per database, found or created.
 */
async function aDiagnosisOn(prisma: PrismaClient, encounterId: string) {
  const system = await prisma.catalogSystem.upsert({
    where: { code: 'CIE10' },
    create: { code: 'CIE10', name: 'CIE-10' },
    update: {},
  });
  const concept =
    (await prisma.catalogConcept.findFirst({
      where: { systemId: system.id, code: 'J029' },
    })) ??
    (await prisma.catalogConcept.create({
      data: {
        systemId: system.id,
        code: 'J029',
        display: 'Faringitis aguda, no especificada',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      },
    }));
  await prisma.encounterDiagnosis.create({
    data: {
      encounterId,
      conceptId: concept.id,
      cie10Code: 'J029',
      cie10Display: 'Faringitis aguda, no especificada',
      certainty: 'DEFINITIVE',
      occurrence: 'FIRST_TIME',
      rank: 1,
    },
  });
}

async function anEncounter(prisma: PrismaClient) {
  const site = await aSiteWithCity(prisma);
  const practitioner = await aPrescriber(prisma);
  const patient = await createPatient(prisma);

  const encounter = await prisma.encounter.create({
    data: {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
      startedAt: ENCOUNTER_STARTED_AT,
      careModality: 'MORBIDITY',
      visitSequence: 'FIRST_TIME',
    },
  });
  await aDiagnosisOn(prisma, encounter.id);

  return {
    site,
    practitioner,
    patient,
    encounter,
    requester: {
      userId: practitioner.userId,
      sites: [site.id] as const,
    },
  };
}

const aLine = (conceptId: string | null) => ({
  conceptId,
  genericName: conceptId === null ? 'Amoxicilina' : null,
  dosageForm: 'CAPSULE' as const,
  concentration: '500 mg',
  routeCode: 'ORAL',
  quantity: 20,
  doseAmount: 1,
  doseUnit: 'CAPSULE' as const,
  frequency: 'EVERY_8_HOURS' as const,
  frequencyText: null,
  durationDays: 7,
  instructions: null,
  offFormularyJustification: null,
});

/** Runs an operation expected to fail and maps whatever it threw. */
async function problemFrom(operation: Promise<unknown>) {
  try {
    await operation;
    throw new Error('the operation should have failed');
  } catch (error) {
    return extractDatabaseProblem(error);
  }
}

describe('la receta contra PostgreSQL', () => {
  it('PR-003 nace en borrador y sin instante de emisión', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });

    const prescription = await repositoryOf(prisma).create({
      encounterId: encounter.id,
      prescriberId: practitioner.id,
      audit: auditBy(practitioner.userId, 'prescription', 'CREATE'),
      ...INDICATIONS,
      items: [writeItem(aLine(concept.id))],
      sites: [...requester.sites],
    });

    expect(prescription.status).toBe('DRAFT');
    expect(prescription.issuedAt).toBeNull();
    expect(prescription.verificationCode).toBeNull();
  });

  it('PR-003 la BASE rechaza un borrador con instante de emisión', async () => {
    /**
     * `prescription_issued_coherence`: `(status = 'DRAFT') = (issued_at IS
     * NULL)`. Lo que impide es una receta que dice estar emitida y no puede
     * decir cuándo, que deja la vigencia del art. 18 sin poder calcularse nunca.
     */
    const prisma = db();
    const { encounter, practitioner } = await anEncounter(prisma);

    const problem = await problemFrom(
      prisma.$executeRawUnsafe(
        `INSERT INTO prescription (encounter_id, prescriber_id, status, issued_at, updated_at)
         VALUES ($1::uuid, $2::uuid, 'DRAFT', now(), now())`,
        encounter.id,
        practitioner.id,
      ),
    );

    expect(problem?.code).toBe('PRESCRIPTION_STATE_INCONSISTENT');
    expect(problem?.status).toBe(422);
  });

  it('PR-009 PR-110 la BASE admite una línea fuera del CNMB marcada y sin justificación, y rechaza la que no lleva la marca', async () => {
    /**
     * `prescription_item_off_formulary`, relaxed by
     * `20261005060300_prescription_off_formulary_mark`: a line with no CNMB
     * concept carries the mark (`off_formulary`) — or, written before the
     * mark existed, the justification that used to stand for it.
     */
    const prisma = db();
    const { encounter, practitioner } = await anEncounter(prisma);
    const prescription = await prisma.prescription.create({
      data: {
        encounterId: encounter.id,
        siteId: encounter.siteId,
        prescriberId: practitioner.id,
      },
    });
    const insert = (offFormulary: boolean) =>
      prisma.$executeRawUnsafe(
        `INSERT INTO prescription_item
           (prescription_id, generic_name, dose_text, frequency_text, off_formulary)
         VALUES ($1::uuid, 'Amoxicilina', '1 cápsula', 'Cada 8 horas', $2)`,
        prescription.id,
        offFormulary,
      );

    // Positive control: marked, with no justification at all, it is stored.
    await expect(insert(true)).resolves.toBe(1);

    const problem = await problemFrom(insert(false));
    expect(problem?.code).toBe('PRESCRIPTION_ITEM_OFF_FORMULARY_UNMARKED');
    expect(problem?.status).toBe(422);
  });

  it('PR-110 recetar fuera del CNMB sin escribir por qué deja la línea marcada; con concepto, sin marca', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });

    const prescription = await repositoryOf(prisma).create({
      encounterId: encounter.id,
      prescriberId: practitioner.id,
      audit: auditBy(practitioner.userId, 'prescription', 'CREATE'),
      ...INDICATIONS,
      items: [writeItem(aLine(concept.id)), writeItem(aLine(null))],
      sites: [...requester.sites],
    });

    expect(
      prescription.items.map((item) => [
        item.offFormulary,
        item.offFormularyJustification,
      ]),
    ).toEqual([
      [false, null],
      [true, null],
    ]);
    expect(prescription.items[1]?.genericName).toBe('Amoxicilina');
  });

  it('PR-110 una línea escrita antes de la marca, con su justificación, se sigue leyendo fuera del CNMB', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const prescription = await prisma.prescription.create({
      data: {
        encounterId: encounter.id,
        siteId: encounter.siteId,
        prescriberId: practitioner.id,
      },
    });
    // As the rows before the mark are: justified, `off_formulary` false.
    await prisma.$executeRawUnsafe(
      `INSERT INTO prescription_item
         (prescription_id, generic_name, dose_text, frequency_text, off_formulary_justification)
       VALUES ($1::uuid, 'Amoxicilina', '1 cápsula', 'Cada 8 horas', 'Desabastecimiento')`,
      prescription.id,
    );

    const read = await repositoryOf(prisma).findById({
      prescriptionId: prescription.id,
      sites: [...requester.sites],
    });

    expect(read?.items[0]).toMatchObject({
      offFormulary: true,
      offFormularyJustification: 'Desabastecimiento',
    });
  });

  it('PR-008 congela la DCI del concepto y no la que envíe el llamador', async () => {
    /**
     * ⚠️ ESTO ES LO QUE HACE HONESTA A LA REDUNDANCIA. La copia existe para que
     * la receta archivada siga diciendo qué se recetó aunque el CNMB se haya
     * recargado. Y esa misma copia es por donde entraría la mentira, así que el
     * valor sólo puede salir del concepto leído en la transacción que escribe.
     */
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });

    const prescription = await repositoryOf(prisma).create({
      encounterId: encounter.id,
      prescriberId: practitioner.id,
      audit: auditBy(practitioner.userId, 'prescription', 'CREATE'),
      ...INDICATIONS,
      items: [writeItem({ ...aLine(concept.id), genericName: 'Otra cosa' })],
      sites: [...requester.sites],
    });

    expect(prescription.items[0]?.genericName).toBe('Amoxicilina');
  });

  it('PR-007 rechaza un concepto que es de otro catálogo', async () => {
    // La clave foránea apunta a `catalog_concept`, que guarda TODOS los
    // catálogos: sin esta comprobación una parroquia se receta como medicamento.
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const notAMedicine = await aCnmbConcept(
      prisma,
      {
        code: 'J020',
        display: 'Faringitis',
        validFrom: new Date('2019-01-01'),
      },
      'CIE10',
    );

    await expect(
      repositoryOf(prisma).create({
        encounterId: encounter.id,
        prescriberId: practitioner.id,
        audit: auditBy(practitioner.userId, 'prescription', 'CREATE'),
        ...INDICATIONS,
        items: [writeItem(aLine(notAMedicine.id))],
        sites: [...requester.sites],
      }),
    ).rejects.toMatchObject({ code: 'CONCEPT_NOT_PRESCRIBABLE' });
  });

  it('PR-007 rechaza un medicamento retirado del CNMB antes de la atención', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const retired = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
      validTo: new Date('2025-01-01'),
    });

    await expect(
      repositoryOf(prisma).create({
        encounterId: encounter.id,
        prescriberId: practitioner.id,
        audit: auditBy(practitioner.userId, 'prescription', 'CREATE'),
        ...INDICATIONS,
        items: [writeItem(aLine(retired.id))],
        sites: [...requester.sites],
      }),
    ).rejects.toMatchObject({ code: 'CONCEPT_NOT_PRESCRIBABLE' });
  });

  it('PR-001 rechaza componer sobre una atención de otra sede', async () => {
    const prisma = db();
    const { encounter, practitioner } = await anEncounter(prisma);
    const otherSite = await createSite(prisma, 'Sede Sur');
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });

    await expect(
      repositoryOf(prisma).create({
        encounterId: encounter.id,
        prescriberId: practitioner.id,
        audit: auditBy(practitioner.userId, 'prescription', 'CREATE'),
        ...INDICATIONS,
        items: [writeItem(aLine(concept.id))],
        sites: [otherSite.id],
      }),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_ENCOUNTER_NOT_FOUND' });
  });

  it('PR-005 emite una vez y rechaza la segunda emisión', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );

    const issued = await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      {
        userId: requester.userId,
        sites: [...requester.sites],
      },
    );
    expect(issued.status).toBe('ACTIVE');
    expect(issued.issuedAt).not.toBeNull();
    expect(issued.verificationCode).toMatch(/^[0-9A-F]{16}$/);

    await expect(
      service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        {
          userId: requester.userId,
          sites: [...requester.sites],
        },
      ),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_NOT_EDITABLE' });
  });

  it('PR-020 la receta emitida vuelve con su número; el borrador, sin él', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };

    const first = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    const second = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    expect(first.prescription.sequenceNumber).toBeNull();

    expect(
      (
        await service.issue(
          second.prescription.id,
          await revisionNow(prisma, 'prescription', second.prescription.id),
          who,
        )
      ).sequenceNumber,
    ).toBe(1);
    expect(
      (
        await service.issue(
          first.prescription.id,
          await revisionNow(prisma, 'prescription', first.prescription.id),
          who,
        )
      ).sequenceNumber,
    ).toBe(2);
  });

  it('PR-038 PR-039 rechaza emitir el borrador que se compuso sin signos de alarma ni recomendaciones', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };

    const bare = await service.compose(
      { encounterId: encounter.id, items: [aLine(concept.id)] },
      who,
    );
    await expect(
      service.issue(
        bare.prescription.id,
        await revisionNow(prisma, 'prescription', bare.prescription.id),
        who,
      ),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_ITEM_INCOMPLETE',
    });
    // Control positivo: el mismo camino, con las indicaciones, emite.
    const complete = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    const issued = await service.issue(
      complete.prescription.id,
      await revisionNow(prisma, 'prescription', complete.prescription.id),
      who,
    );
    expect(issued.warningSigns).toBe(INDICATIONS.warningSigns);
    expect(issued.nonPharmacologicalAdvice).toBe(
      INDICATIONS.nonPharmacologicalAdvice,
    );
  });

  it('PR-040 rechaza emitir si la ficha del prescriptor no tiene teléfono, y emite cuando lo tiene', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    await prisma.practitioner.update({
      where: { id: practitioner.id },
      data: { emergencyContactPhone: null },
    });

    const draft = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    await expect(
      service.issue(draft.prescription.id, draft.prescription.revision, who),
    ).rejects.toMatchObject({
      code: 'PRESCRIBER_CONTACT_REQUIRED',
    });

    // Control positivo: el mismo borrador, con el teléfono en la ficha, emite.
    await prisma.practitioner.update({
      where: { id: practitioner.id },
      data: { emergencyContactPhone: '0991234567' },
    });
    await expect(
      service.issue(draft.prescription.id, draft.prescription.revision, who),
    ).resolves.toMatchObject({
      status: 'ACTIVE',
    });
  });

  it('PR-070 un estupefaciente o psicotrópico no se compone: se receta en el talonario de la ACESS', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const morphine = await aCnmbConcept(prisma, {
      code: 'N02AA01',
      display: 'Morfina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      attributes: { controlled: true },
    });
    const paracetamol = await aCnmbConcept(prisma, {
      code: 'N02BE01',
      display: 'Paracetamol',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };

    await expect(
      service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(morphine.id)],
        },
        who,
      ),
    ).rejects.toMatchObject({ code: 'CONTROLLED_SUBSTANCE_NOT_PRESCRIBABLE' });
    expect(await prisma.prescription.count()).toBe(0);

    // Control positivo: el mismo camino con un medicamento sin la marca compone.
    await expect(
      service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(paracetamol.id)],
        },
        who,
      ),
    ).resolves.toMatchObject({ prescription: { status: 'DRAFT' } });
  });

  it('PR-070 un borrador cuyo medicamento se marco despues como controlado no se emite ni toma numero', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const later = await aCnmbConcept(prisma, {
      code: 'N05BA01',
      display: 'Diazepam',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const paracetamol = await aCnmbConcept(prisma, {
      code: 'N02BE01',
      display: 'Paracetamol',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const compose = (conceptId: string) =>
      service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(conceptId)],
        },
        who,
      );
    const marked = await compose(later.id);
    const plain = await compose(paracetamol.id);

    // A CNMB republication marks it after the draft was composed (D-084).
    await prisma.catalogConcept.update({
      where: { id: later.id },
      data: { attributes: { controlled: true } },
    });

    await expect(
      service.issue(
        marked.prescription.id,
        await revisionNow(prisma, 'prescription', marked.prescription.id),
        who,
      ),
    ).rejects.toMatchObject({ code: 'CONTROLLED_SUBSTANCE_NOT_PRESCRIBABLE' });
    const refused = await prisma.prescription.findUniqueOrThrow({
      where: { id: marked.prescription.id },
    });
    expect(refused).toMatchObject({ status: 'DRAFT', sequenceNumber: null });

    // Control positivo: el otro borrador se emite, y con el número 1: la serie
    // no avanzó con la emisión rechazada.
    expect(
      (
        await service.issue(
          plain.prescription.id,
          await revisionNow(prisma, 'prescription', plain.prescription.id),
          who,
        )
      ).sequenceNumber,
    ).toBe(1);
  });

  it('PR-002 componer mientras la atención se anula: la receta no nace en una atención anulada', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const compose = () =>
      service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        who,
      );

    // Control positivo: sin carrera, el mismo camino compone.
    await expect(compose()).resolves.toMatchObject({
      prescription: { status: 'DRAFT' },
    });

    const outcome = await attemptWhileAnnulled(prisma, encounter.id, compose);

    expect(outcome).toMatchObject({
      status: 'rejected',
      reason: { code: 'PRESCRIPTION_ENCOUNTER_NOT_OPEN' },
    });
    expect(
      await prisma.prescription.count({ where: { encounterId: encounter.id } }),
    ).toBe(1);
  });

  it('PR-002 emitir mientras la atención se anula: el borrador no se emite en una atención anulada', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const draft = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );

    const outcome = await attemptWhileAnnulled(prisma, encounter.id, () =>
      service.issue(draft.prescription.id, draft.prescription.revision, who),
    );

    expect(outcome).toMatchObject({
      status: 'rejected',
      reason: { code: 'PRESCRIPTION_ENCOUNTER_NOT_OPEN' },
    });
    const stored = await prisma.prescription.findUniqueOrThrow({
      where: { id: draft.prescription.id },
    });
    expect(stored.status).toBe('DRAFT');
  });

  it('PR-010 PR-054 anula una receta emitida sin borrar ninguna fila', async () => {
    // Que algo no se borre sólo se demuestra contando. Y se anula la EMITIDA:
    // `prescription_issued_coherence` obliga a que todo estado distinto de
    // `DRAFT` lleve instante de emisión, así que un borrador no puede llegar a
    // `CANCELLED` — que es también lo que describe el art. 70.
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );

    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      {
        userId: requester.userId,
        sites: [...requester.sites],
      },
    );
    await service.cancel(composed.prescription.id, 'Pérdida', {
      userId: requester.userId,
      sites: [...requester.sites],
    });

    expect(await prisma.prescription.count()).toBe(1);
    expect(await prisma.prescriptionItem.count()).toBe(1);
    const stored = await prisma.prescription.findUniqueOrThrow({
      where: { id: composed.prescription.id },
    });
    expect(stored.status).toBe('CANCELLED');
    // PR-108. El registro del art. 70: la cuenta, el instante y el motivo.
    expect(stored.cancelledById).toBe(requester.userId);
    expect(stored.cancelReason).toBe('Pérdida');
    expect(stored.cancelledAt).not.toBeNull();
  });

  it('PR-108 la BASE exige quién, cuándo y por qué al anular, y no los deja en otro estado ni reescribirlos', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const anIssued = (code: string) =>
      createIssuedPrescription(prisma, {
        encounterId: encounter.id,
        siteId: encounter.siteId,
        prescriberId: practitioner.id,
        verificationCode: code,
      });
    const issued = await anIssued('PR108A0000000001');

    // Sin motivo, y con un motivo en blanco: el registro del art. 70 no existe.
    for (const reason of [null, '   ']) {
      const problem = await problemFrom(
        prisma.$executeRawUnsafe(
          `UPDATE prescription
              SET status = 'CANCELLED', cancelled_at = now(),
                  cancelled_by_id = $2::uuid, cancel_reason = $3
            WHERE id = $1::uuid`,
          issued.id,
          requester.userId,
          reason,
        ),
      );
      expect(problem?.code).toBe('PRESCRIPTION_CANCEL_INCOMPLETE');
      expect(problem?.status).toBe(422);
    }

    // Una receta vigente no dice quién la anuló.
    const notCancelled = await problemFrom(
      prisma.$executeRawUnsafe(
        `UPDATE prescription
            SET cancelled_at = now(), cancelled_by_id = $2::uuid,
                cancel_reason = 'Pérdida'
          WHERE id = $1::uuid`,
        issued.id,
        requester.userId,
      ),
    );
    expect(notCancelled?.code).toBe('PRESCRIPTION_CANCEL_NOT_CANCELLED');

    // Control positivo: con los tres, la misma sentencia anula.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE prescription
            SET status = 'CANCELLED', cancelled_at = now(),
                cancelled_by_id = $2::uuid, cancel_reason = 'Pérdida'
          WHERE id = $1::uuid`,
        issued.id,
        requester.userId,
      ),
    ).resolves.toBe(1);

    // Y lo que dice la anulación ya no cambia.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE prescription SET cancel_reason = 'Otro motivo' WHERE id = $1::uuid`,
        issued.id,
      ),
    ).rejects.toThrow(/prescription_frozen/);
  });

  it('PR-109 corregir anula con el motivo y abre en la misma atención un borrador con todas las líneas', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const composed = await service.compose(
      {
        encounterId: encounter.id,
        ...INDICATIONS,
        items: [
          { ...aLine(concept.id), instructions: 'Después de las comidas' },
          {
            ...aLine(null),
            genericName: 'Ibuprofeno',
            offFormularyJustification: 'Presentación pediátrica no listada',
          },
        ],
      },
      who,
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      who,
    );

    const corrected = await service.correct(
      composed.prescription.id,
      'Error de prescripción',
      who,
    );

    expect(corrected.cancelled).toMatchObject({
      id: composed.prescription.id,
      status: 'CANCELLED',
      cancelReason: 'Error de prescripción',
      cancelledBy: { id: requester.userId, name: 'Ana Villacís' },
    });
    expect(corrected.draft).toMatchObject({
      status: 'DRAFT',
      encounterId: encounter.id,
      issuedAt: null,
      sequenceNumber: null,
      ...INDICATIONS,
    });
    expect(corrected.draft.id).not.toBe(composed.prescription.id);
    // Cada campo de cada línea, salvo su identificador.
    const withoutIds = (items: readonly { id: string }[]) =>
      items.map((line) => ({ ...line, id: undefined }));
    expect(withoutIds(corrected.draft.items)).toEqual(
      withoutIds(corrected.cancelled.items),
    );
    expect(corrected.draft.items).toHaveLength(2);
    // Nada se borra: la anulada sigue con sus líneas.
    expect(await prisma.prescription.count()).toBe(2);
    expect(await prisma.prescriptionItem.count()).toBe(4);

    // Y el borrador es un borrador de verdad: se emite.
    await expect(
      service.issue(
        corrected.draft.id,
        await revisionNow(prisma, 'prescription', corrected.draft.id),
        who,
      ),
    ).resolves.toMatchObject({ status: 'ACTIVE' });
  });

  it('PR-109 si el borrador nuevo no se puede escribir, la receta NO se anula', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      who,
    );

    /**
     * EL FALLO SE FUERZA EN LA BASE, DESPUÉS DE ANULAR: un disparador de prueba
     * rechaza el INSERT del borrador de esta atención. La anulación ya se
     * escribió en la misma transacción, así que sólo la atomicidad puede
     * deshacerla.
     */
    await owner().$executeRawUnsafe(`
      CREATE OR REPLACE FUNCTION test_refuse_prescription_insert()
      RETURNS TRIGGER LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'test_forced_failure';
      END;
      $$`);
    await owner().$executeRawUnsafe(`
      CREATE TRIGGER test_refuse_prescription_insert
        BEFORE INSERT ON prescription FOR EACH ROW
        WHEN (NEW.encounter_id = '${encounter.id}'::uuid)
        EXECUTE FUNCTION test_refuse_prescription_insert()`);
    try {
      await expect(
        service.correct(composed.prescription.id, 'Error de prescripción', who),
      ).rejects.toThrow(/test_forced_failure/);
    } finally {
      await owner().$executeRawUnsafe(
        'DROP TRIGGER IF EXISTS test_refuse_prescription_insert ON prescription',
      );
      await owner().$executeRawUnsafe(
        'DROP FUNCTION IF EXISTS test_refuse_prescription_insert()',
      );
    }

    const untouched = await prisma.prescription.findUniqueOrThrow({
      where: { id: composed.prescription.id },
    });
    expect(untouched.status).toBe('ACTIVE');
    expect(untouched.cancelledAt).toBeNull();
    expect(untouched.cancelReason).toBeNull();
    expect(await prisma.prescription.count()).toBe(1);

    // Control positivo: sin el fallo, el mismo camino anula y abre el borrador.
    await service.correct(composed.prescription.id, 'Error de prescripción', who); // prettier-ignore
    expect(await prisma.prescription.count()).toBe(2);
  });

  it('PR-109 en una atención que ya no admite recetas no corrige, y no anula nada', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      who,
    );
    await prisma.encounter.update({
      where: { id: encounter.id },
      data: { status: 'DISCHARGED', endedAt: new Date(encounter.startedAt.getTime() + 20 * 60_000), dischargeCondition: 'ALIVE' }, // prettier-ignore
    });

    await expect(
      service.correct(composed.prescription.id, 'Error de prescripción', who),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_ENCOUNTER_NOT_OPEN' });
    const stored = await prisma.prescription.findUniqueOrThrow({
      where: { id: composed.prescription.id },
    });
    expect(stored.status).toBe('ACTIVE');
    expect(await prisma.prescription.count()).toBe(1);

    // Control positivo: anularla sí se puede; sólo el borrador necesita la
    // atención abierta.
    await expect(
      service.cancel(composed.prescription.id, 'Error de prescripción', who),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
  });

  it('PR-138 con el registro ACESS vencido ayer, en blanco o sin caducidad, o sin teléfono, corregir se rechaza con el código de la emisión sin anular ni abrir borrador; caduca hoy en Guayaquil y con teléfono, corrige', async () => {
    // The run's hour is fixed at noon in Guayaquil: a run that crossed
    // midnight between the test's «today» and the service's would refuse the
    // control. The late-evening edge has a test of its own, below.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(
      atWallClock(clinicalDateOf(new Date()), WallClockTime.of(12, 0)),
    );
    try {
      // D-441. El borrador de la corrección no lo podría emitir nadie (PR-100):
      // se rechaza ANTES de anular. Lo que se prueba contra la base: ni la
      // receta cambia, ni nace una receta, ni se escribe bitácora.
      const prisma = db();
      const { encounter, practitioner, requester } = await anEncounter(prisma);
      const concept = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      });
      const service = serviceOf(prisma);
      const who = { userId: requester.userId, sites: [...requester.sites] };
      const composed = await service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        who,
      );
      await service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        who,
      );
      /** The `date` column's day, offset from today in Guayaquil. */
      const clinicDay = (offset: number) =>
        new Date(
          `${addDays(clinicalDateOf(new Date()), offset)}T00:00:00.000Z`,
        );
      const profile = async (data: {
        acessRegistration: string | null;
        acessExpiresOn: Date | null;
        contactPhone: string | null;
      }) => {
        await prisma.user.update({
          where: { id: practitioner.userId },
          data: {
            acessRegistration: data.acessRegistration,
            acessExpiresOn: data.acessExpiresOn,
          },
        });
        await prisma.practitioner.update({
          where: { id: practitioner.id },
          data: { emergencyContactPhone: data.contactPhone },
        });
      };
      /** What a correction writes: the annulment, the draft, the trail. */
      const counts = async () => ({
        active: await prisma.prescription.count({
          where: { id: composed.prescription.id, status: 'ACTIVE' },
        }),
        prescriptions: await prisma.prescription.count({
          where: { encounterId: encounter.id },
        }),
        items: await prisma.prescriptionItem.count(),
        audit: await prisma.accessAudit.count(),
      });
      const before = await counts();
      expect(before).toMatchObject({ active: 1, prescriptions: 1 });

      const inForce = {
        acessRegistration: 'ACESS-11223',
        acessExpiresOn: clinicDay(30),
        contactPhone: '0991234567',
      };
      for (const [refused, code] of [
        [
          { ...inForce, acessExpiresOn: clinicDay(-1) },
          'PRESCRIBER_NOT_LICENSED',
        ],
        [{ ...inForce, acessRegistration: '   ' }, 'PRESCRIBER_NOT_LICENSED'],
        [{ ...inForce, acessExpiresOn: null }, 'PRESCRIBER_NOT_LICENSED'],
        [{ ...inForce, contactPhone: null }, 'PRESCRIBER_CONTACT_REQUIRED'],
      ] as const) {
        await profile(refused);
        await expect(
          service.correct(
            composed.prescription.id,
            'Error de prescripción',
            who,
          ),
        ).rejects.toMatchObject({ code });
        expect(await counts()).toEqual(before);
      }

      // Control positivo en el borde: caduca al final de hoy, con teléfono.
      await profile({ ...inForce, acessExpiresOn: clinicDay(0) });
      const corrected = await service.correct(
        composed.prescription.id,
        'Error de prescripción',
        who,
      );
      expect(corrected.draft.status).toBe('DRAFT');
      expect(await counts()).toEqual({
        active: 0,
        prescriptions: 2,
        items: before.items + 1,
        audit: before.audit + 2,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('PR-138 el registro que caduca hoy todavía corrige a las 23:30 de Guayaquil, cuando en UTC ya es mañana', async () => {
    // The day is the clinic's, not UTC's: judged with the annulment's instant
    // in UTC, this correction would be refused. The hour is derived from
    // today and fixed, not left to the hour of the run.
    const today = clinicalDateOf(new Date());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(atWallClock(today, WallClockTime.of(23, 30)));
    try {
      const prisma = db();
      const { encounter, practitioner, requester } = await anEncounter(prisma);
      await prisma.user.update({
        where: { id: practitioner.userId },
        data: { acessExpiresOn: new Date(`${today}T00:00:00.000Z`) },
      });
      const concept = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      });
      const service = serviceOf(prisma);
      const who = { userId: requester.userId, sites: [...requester.sites] };
      const composed = await service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        who,
      );
      await service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        who,
      );

      const corrected = await service.correct(
        composed.prescription.id,
        'Error de prescripción',
        who,
      );
      expect(corrected.cancelled.status).toBe('CANCELLED');
      expect(corrected.draft.status).toBe('DRAFT');

      // Control: one day earlier, the same correction is refused.
      const { draft } = corrected;
      await service.issue(draft.id, await revisionNow(prisma, 'prescription', draft.id), who); // prettier-ignore
      await prisma.user.update({
        where: { id: practitioner.userId },
        data: { acessExpiresOn: new Date(`${addDays(today, -1)}T00:00:00.000Z`) }, // prettier-ignore
      });
      await expect(
        service.correct(draft.id, 'Error de prescripción', who),
      ).rejects.toMatchObject({ code: 'PRESCRIBER_NOT_LICENSED' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('PR-138 PR-021 desde una sede sin parroquia, o con una parroquia sin cantón, corregir se rechaza con el código de la emisión sin anular ni abrir borrador; con la parroquia, corrige', async () => {
    // D-442 §2. Sin ciudad de prescripción el borrador no lo emite nadie: la
    // corrección se rechaza ANTES de anular. Contado contra la base.
    const prisma = db();
    const { site, encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      who,
    );
    const parish = site.parishConceptId;
    expect(parish).not.toBeNull();
    // A parish of the DPA that hangs from no canton: no city either.
    const orphan = await prisma.catalogConcept.create({
      data: {
        systemId: (
          await prisma.catalogConcept.findUniqueOrThrow({
            where: { id: parish! },
            select: { systemId: true },
          })
        ).systemId,
        code: '179999',
        display: 'Parroquia sin cantón',
        validFrom: new Date('2010-01-01'), // fecha-fija: vigente desde siempre
      },
    });

    /** What a correction writes: the annulment, the draft, the trail. */
    const counts = async () => ({
      active: await prisma.prescription.count({
        where: { id: composed.prescription.id, status: 'ACTIVE' },
      }),
      prescriptions: await prisma.prescription.count({
        where: { encounterId: encounter.id },
      }),
      items: await prisma.prescriptionItem.count(),
      audit: await prisma.accessAudit.count(),
    });
    const before = await counts();
    expect(before).toMatchObject({ active: 1, prescriptions: 1 });

    for (const parishConceptId of [null, orphan.id]) {
      await prisma.site.update({
        where: { id: site.id },
        data: { parishConceptId },
      });
      await expect(
        service.correct(composed.prescription.id, 'Error de prescripción', who),
      ).rejects.toMatchObject({
        code: 'PRESCRIPTION_ESTABLISHMENT_INCOMPLETE',
      });
      expect(await counts()).toEqual(before);
    }

    // Control positivo: con la parroquia de vuelta, la misma corrección pasa.
    await prisma.site.update({
      where: { id: site.id },
      data: { parishConceptId: parish },
    });
    const corrected = await service.correct(
      composed.prescription.id,
      'Error de prescripción',
      who,
    );
    expect(corrected.draft.status).toBe('DRAFT');
    expect(await counts()).toEqual({
      active: 0,
      prescriptions: 2,
      items: before.items + 1,
      audit: before.audit + 2,
    });
  });

  it('PR-138 PR-095 con la atención sin diagnóstico, corregir se rechaza con el código de la emisión sin anular ni abrir borrador; con el diagnóstico de vuelta, corrige', async () => {
    // D-443. Sin diagnóstico el borrador no se emite (PR-095): la corrección
    // se rechaza ANTES de anular. Contado contra la base.
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const who = { userId: requester.userId, sites: [...requester.sites] };
    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      who,
    );
    // A second issued receta of the same attention, to annul on its own below.
    const other = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      who,
    );
    await service.issue(
      other.prescription.id,
      await revisionNow(prisma, 'prescription', other.prescription.id),
      who,
    );
    // EN-180, EN-212. The doctor retracts the attention's only diagnosis, as
    // the encounter module does: archived with its reason (the receta printed
    // the code), then removed. The issued receta keeps the one it froze.
    const removed = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        INSERT INTO "encounter_diagnosis_retraction"
          ("id", "encounter_id", "concept_id", "cie10_code", "cie10_display",
           "certainty", "occurrence", "rank", "notifiable", "note",
           "recorded_at", "retracted_by_id", "reason",
           "edited_by_id", "edited_at", "edit_reason")
        SELECT "id", "encounter_id", "concept_id", "cie10_code", "cie10_display",
               "certainty", "occurrence", "rank", "notifiable", "note",
               "recorded_at", ${requester.userId}::uuid, 'Error de registro',
               "edited_by_id", "edited_at", "edit_reason"
          FROM "encounter_diagnosis"
         WHERE "encounter_id" = ${encounter.id}::uuid
      `;
      return tx.encounterDiagnosis.deleteMany({
        where: { encounterId: encounter.id },
      });
    });
    expect(removed.count).toBe(1);

    /** What a correction writes: the annulment, the draft, the trail. */
    const counts = async () => ({
      active: await prisma.prescription.count({
        where: { id: composed.prescription.id, status: 'ACTIVE' },
      }),
      prescriptions: await prisma.prescription.count({
        where: { encounterId: encounter.id },
      }),
      items: await prisma.prescriptionItem.count(),
      audit: await prisma.accessAudit.count(),
    });
    const refused = await counts();
    expect(refused).toMatchObject({ active: 1, prescriptions: 2 });

    await expect(
      service.correct(composed.prescription.id, 'Error de prescripción', who),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_DIAGNOSIS_REQUIRED' });
    expect(await counts()).toEqual(refused);

    // PR-108. Annulling alone still needs no diagnosis: a wrong receta can
    // always be withdrawn.
    await expect(
      service.cancel(other.prescription.id, 'Error de prescripción', who),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    const before = await counts();

    // Control positivo: con un diagnóstico de vuelta, la misma corrección pasa.
    await aDiagnosisOn(prisma, encounter.id);
    const corrected = await service.correct(
      composed.prescription.id,
      'Error de prescripción',
      who,
    );
    expect(corrected.draft.status).toBe('DRAFT');
    expect(await counts()).toEqual({
      active: 0,
      prescriptions: 3,
      items: before.items + 1,
      audit: before.audit + 2,
    });
  });

  it('PR-011 descarta un borrador con su motivo, sin borrar ninguna fila', async () => {
    // La salida que un borrador equivocado no tenía: nada se borra, así que se
    // demuestra contando. Y el borrador descartado sigue en la ficha, que es
    // justamente lo que permite distinguirlo de la medicación que el paciente
    // toma de verdad.
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );

    const discarded = await service.discard(
      composed.prescription.id,
      'Se tecleó en la atención equivocada',
      { userId: requester.userId, sites: [...requester.sites] },
    );

    expect(discarded.status).toBe('DISCARDED');
    expect(await prisma.prescription.count()).toBe(1);
    expect(await prisma.prescriptionItem.count()).toBe(1);

    const stored = await prisma.prescription.findUniqueOrThrow({
      where: { id: composed.prescription.id },
    });
    expect(stored.status).toBe('DISCARDED');
    // `prescription_issued_coherence` puso `DISCARDED` del lado de los estados
    // SIN instante de emisión: se descartó antes de emitirse.
    expect(stored.issuedAt).toBeNull();
    expect(stored.discardReason).toBe('Se tecleó en la atención equivocada');
    expect(stored.discardedById).toBe(requester.userId);
    expect(stored.discardedAt).not.toBeNull();
  });

  it('PR-011 PR-107 la BASE exige quién y cuándo al descartar, y ya no el motivo', async () => {
    /**
     * `prescription_discard_states_who_and_when`: sin quién ni cuándo el estado
     * no puede ser `DISCARDED`, también para una importación o un `psql`. El
     * motivo dejó de exigirse con D-126: un borrador nunca salió de la consulta.
     */
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const prescription = await prisma.prescription.create({
      data: {
        encounterId: encounter.id,
        siteId: encounter.siteId,
        prescriberId: practitioner.id,
      },
    });

    const problem = await problemFrom(
      prisma.$executeRawUnsafe(
        `UPDATE prescription
            SET status = 'DISCARDED', discarded_at = now(), updated_at = now()
          WHERE id = $1::uuid`,
        prescription.id,
      ),
    );

    expect(problem?.code).toBe('PRESCRIPTION_DISCARD_INCOMPLETE');
    expect(problem?.status).toBe(422);

    // Control positivo: con quién y cuándo, y sin motivo, la misma sentencia
    // entra.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE prescription
            SET status = 'DISCARDED', discarded_at = now(),
                discarded_by_id = $2::uuid, updated_at = now()
          WHERE id = $1::uuid`,
        prescription.id,
        requester.userId,
      ),
    ).resolves.toBe(1);
  });

  it('PR-107 la BASE deja volver un descartado a borrador sólo limpiando quién y cuándo', async () => {
    const prisma = db();
    const { encounter, practitioner, requester } = await anEncounter(prisma);
    const prescription = await prisma.prescription.create({
      data: {
        encounterId: encounter.id,
        siteId: encounter.siteId,
        prescriberId: practitioner.id,
      },
    });
    await prisma.$executeRawUnsafe(
      `UPDATE prescription
          SET status = 'DISCARDED', discarded_at = now(),
              discarded_by_id = $2::uuid, updated_at = now()
        WHERE id = $1::uuid`,
      prescription.id,
      requester.userId,
    );

    // Un borrador que arrastra el instante del descarte diría dos cosas a la vez.
    const problem = await problemFrom(
      prisma.$executeRawUnsafe(
        `UPDATE prescription SET status = 'DRAFT', updated_at = now()
          WHERE id = $1::uuid`,
        prescription.id,
      ),
    );
    expect(problem?.code).toBe('PRESCRIPTION_DISCARD_NOT_FROM_DRAFT');

    // Control positivo: limpiando las columnas del descarte, vuelve.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE prescription
            SET status = 'DRAFT', discarded_at = NULL, discarded_by_id = NULL,
                discard_reason = NULL, updated_at = now()
          WHERE id = $1::uuid`,
        prescription.id,
      ),
    ).resolves.toBe(1);
  });

  it('PR-011 la BASE no deja descartar una receta ya emitida, que se anula', async () => {
    /**
     * `prescription_discard_only_from_draft`: `discarded_at IS NULL OR status =
     * 'DISCARDED'`. Anular pesa —hay papel en la mano de alguien y el art. 70
     * describe el procedimiento— y descartar es limpieza de un borrador que
     * nunca salió de la consulta. La base no deja confundir los dos actos.
     */
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      {
        userId: requester.userId,
        sites: [...requester.sites],
      },
    );

    const problem = await problemFrom(
      prisma.$executeRawUnsafe(
        `UPDATE prescription
            SET discarded_at = now(), discarded_by_id = $2::uuid,
                discard_reason = 'me equivoqué', updated_at = now()
          WHERE id = $1::uuid`,
        composed.prescription.id,
        requester.userId,
      ),
    );

    expect(problem?.code).toBe('PRESCRIPTION_DISCARD_NOT_FROM_DRAFT');
    expect(problem?.status).toBe(422);

    // Y el servicio se adelanta con una frase que nombra el estado.
    await expect(
      service.discard(composed.prescription.id, 'Me equivoqué', {
        userId: requester.userId,
        sites: [...requester.sites],
      }),
    ).rejects.toMatchObject({
      code: 'PRESCRIPTION_NOT_EDITABLE',
      params: { status: 'ACTIVE' },
    });
  });

  it('PR-034 rechaza emitir con el registro ACESS vencido ayer, sin que nadie toque su fila', async () => {
    const prisma = db();
    const site = await aSiteWithCity(prisma);
    // Yesterday IN ECUADOR: from 19:00 in Guayaquil the UTC day before is
    // today, and the registration would still be in force.
    const yesterday = addDays(clinicalDateOf(new Date()), -1);
    const practitioner = await aPrescriber(prisma, {
      acessExpiresOn: new Date(`${yesterday}T00:00:00.000Z`),
    });
    const patient = await createPatient(prisma);
    const encounter = await prisma.encounter.create({
      data: {
        siteId: site.id,
        practitionerId: practitioner.id,
        patientId: patient.id,
        startedAt: ENCOUNTER_STARTED_AT,
        careModality: 'MORBIDITY',
        visitSequence: 'FIRST_TIME',
      },
    });
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);
    const requester = { userId: practitioner.userId, sites: [site.id] };

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      requester,
    );

    await expect(
      service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        requester,
      ),
    ).rejects.toMatchObject({ code: 'PRESCRIBER_NOT_LICENSED' });
  });

  it('PR-034 admite emitir el día en que caduca el registro, también a las 23:30 de Ecuador', async () => {
    // The control of the case above, through the real `date` column: in force
    // THROUGH its expiry date. At 23:30 in Guayaquil the UTC date is already
    // tomorrow, which is where judging in UTC would refuse; the hour is
    // derived from today and fixed, not left to the hour of the run.
    const today = clinicalDateOf(new Date());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(atWallClock(today, WallClockTime.of(23, 30)));
    try {
      const prisma = db();
      const site = await aSiteWithCity(prisma);
      const practitioner = await aPrescriber(prisma, {
        acessExpiresOn: new Date(`${today}T00:00:00.000Z`),
      });
      const patient = await createPatient(prisma);
      const encounter = await prisma.encounter.create({
        data: {
          siteId: site.id,
          practitionerId: practitioner.id,
          patientId: patient.id,
          startedAt: ENCOUNTER_STARTED_AT,
          careModality: 'MORBIDITY',
          visitSequence: 'FIRST_TIME',
        },
      });
      await aDiagnosisOn(prisma, encounter.id);
      const concept = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        // In force long before today, whatever today is.
        validFrom: new Date(`${addDays(today, -365)}T00:00:00.000Z`),
      });
      const service = serviceOf(prisma);
      const requester = { userId: practitioner.userId, sites: [site.id] };

      const composed = await service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        requester,
      );

      await expect(
        service.issue(
          composed.prescription.id,
          await revisionNow(prisma, 'prescription', composed.prescription.id),
          requester,
        ),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('PR-021 rechaza emitir desde una sede sin parroquia, porque no hay ciudad que imprimir', async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const practitioner = await aPrescriber(prisma);
    const patient = await createPatient(prisma);
    const encounter = await prisma.encounter.create({
      data: {
        siteId: site.id,
        practitionerId: practitioner.id,
        patientId: patient.id,
        startedAt: ENCOUNTER_STARTED_AT,
        careModality: 'MORBIDITY',
        visitSequence: 'FIRST_TIME',
      },
    });
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);
    const requester = { userId: practitioner.userId, sites: [site.id] };

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      requester,
    );

    await expect(
      service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        requester,
      ),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_ESTABLISHMENT_INCOMPLETE' });
  });

  it('PR-062 la alergia de la ficha ABSORBIDA impide emitir desde la superviviente', async () => {
    /**
     * ═══════════════════════════════════════════════════════════════════════
     * LA ESCENA QUE `patient-chart-scope.ts` ABRE, OCURRIENDO AQUÍ
     * ═══════════════════════════════════════════════════════════════════════
     *
     * «Admisiones fusiona correctamente las dos fichas de una paciente. La
     * absorbida llevaba su ALERGIA A LA PENICILINA. El médico abre la ficha
     * superviviente, no ve alergia, y receta.» La fusión no re-apunta nada
     * (D-031), así que leer por `patient_id` desnudo devuelve media historia
     * sin fallar ni avisar. Un doble no puede demostrar esto: depende de que el
     * enlace se recorra EN LA BASE.
     */
    const prisma = db();
    const { site, practitioner, patient, requester } =
      await anEncounter(prisma);
    const absorbed = await createPatient(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CE01',
      display: 'Penicilina G',
      validFrom: new Date('2019-01-01'),
    });

    // La alergia se queda donde se escribió, en la ficha absorbida.
    await prisma.patientAllergy.create({
      data: {
        recordedById: (await createUser(prisma)).id,
        patientId: absorbed.id,
        substanceConceptId: concept.id,
        substanceText: 'Penicilina',
        criticality: 'HIGH',
      },
    });
    await prisma.patient.update({
      where: { id: absorbed.id },
      // `patient_merged_at_matches_link` exige las dos columnas o ninguna.
      data: { mergedIntoId: patient.id, mergedAt: new Date() },
    });

    const encounter = await prisma.encounter.create({
      data: {
        siteId: site.id,
        practitionerId: practitioner.id,
        // La atención es de la ficha SUPERVIVIENTE, que no tiene alergias
        // propias: es exactamente el caso en que la lectura ingenua calla.
        patientId: patient.id,
        startedAt: ENCOUNTER_STARTED_AT,
        careModality: 'MORBIDITY',
        visitSequence: 'FIRST_TIME',
      },
    });
    await aDiagnosisOn(prisma, encounter.id);

    const service = serviceOf(prisma);
    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );

    // PR-067: al componer informa …
    expect(composed.allergyAlerts).toEqual([
      { line: 1, allergyId: expect.any(String), match: 'EXACT' },
    ]);

    // … y al emitir interrumpe.
    await expect(
      service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        {
          userId: requester.userId,
          sites: [...requester.sites],
        },
      ),
    ).rejects.toMatchObject({ code: 'ALLERGY_CONTRAINDICATION' });
  });

  /**
   * PR-118 (D-169.2). LA MITAD QUE SUBE.
   *
   * La escena: la duplicada D tiene su atención ABIERTA; admisiones la fusiona
   * en la ficha real S, que lleva la alergia ALTA. La fusión no mira las
   * atenciones, así que la de D sigue abierta, y el médico receta en ella.
   * `chartScope(D)` baja a las absorbidas de D —ninguna— y nunca sube a S: la
   * receta no avisaba, no bloqueaba y quedaba `ACTIVE`.
   *
   * LA FUSIÓN ES LA DE VERDAD (`PatientMergeService` sobre el repositorio de
   * `patients`), no un `UPDATE` a mano: lo que se demuestra es que el camino
   * que usa admisiones deja la atención de D en este estado.
   */
  describe('PR-118 la receta en la atención de una ficha ya absorbida', () => {
    async function theScene(
      prisma: PrismaClient,
      { merge }: { merge: boolean },
    ) {
      const {
        encounter,
        patient: duplicate,
        requester,
      } = await anEncounter(prisma);
      const survivor = await createPatient(prisma);
      const concept = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      });
      await prisma.patientAllergy.create({
        data: {
          recordedById: (await createUser(prisma)).id,
          // En la SUPERVIVIENTE: es la ficha que la recepción y el médico
          // mantienen, y donde se registró la alergia.
          patientId: survivor.id,
          substanceConceptId: concept.id,
          substanceText: 'Amoxicilina',
          criticality: 'HIGH',
        },
      });
      if (merge) {
        await mergeServiceOf(prisma).merge(
          { sourcePatientId: duplicate.id, targetPatientId: survivor.id },
          { userId: (await createUser(prisma)).id },
        );
      }
      const args = { userId: requester.userId, sites: [...requester.sites] };
      const service = serviceOf(prisma);
      const composed = await service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        args,
      );
      return { prisma, service, composed, args, encounter, duplicate };
    }

    it('PR-118 compone con la alerta, el documento lista la alergia y la emisión se rechaza', async () => {
      const { prisma, service, composed, args, encounter, duplicate } =
        await theScene(db(), { merge: true });

      // La premisa de D-169.2, comprobada y no supuesta: la fusión real deja
      // la duplicada absorbida y su atención abierta.
      const absorbed = await prisma.patient.findUniqueOrThrow({
        where: { id: duplicate.id },
        select: { mergedIntoId: true },
      });
      expect(absorbed.mergedIntoId).not.toBeNull();
      const stillOpen = await prisma.encounter.findUniqueOrThrow({
        where: { id: encounter.id },
        select: { status: true },
      });
      expect(stillOpen.status).toBe('OPEN');

      // PR-067: al componer informa …
      expect(composed.allergyAlerts).toEqual([
        { line: 1, allergyId: expect.any(String), match: 'EXACT' },
      ]);
      // … PR-027: el documento la dice …
      expect(
        (await service.document(composed.prescription.id, args)).allergies,
      ).toEqual(['Amoxicilina']);
      // … y PR-060: al emitir interrumpe, y la receta sigue en borrador.
      await expect(
        service.issue(
          composed.prescription.id,
          await revisionNow(prisma, 'prescription', composed.prescription.id),
          args,
        ),
      ).rejects.toMatchObject({ code: 'ALLERGY_CONTRAINDICATION' });
      const after = await prisma.prescription.findUniqueOrThrow({
        where: { id: composed.prescription.id },
        select: { status: true },
      });
      expect(after.status).toBe('DRAFT');
    });

    it('PR-118 control positivo: sin la fusión la alergia es de otra persona y se emite', async () => {
      const { service, composed, args } = await theScene(db(), {
        merge: false,
      });

      expect(composed.allergyAlerts).toEqual([]);
      expect(
        (await service.document(composed.prescription.id, args)).allergies,
      ).toEqual([]);
      await expect(
        service.issue(
          composed.prescription.id,
          composed.prescription.revision,
          args,
        ),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
    });

    /**
     * EL ORDEN MÁS PROBABLE DEL INCIDENTE: el borrador ya estaba compuesto en
     * D, sin alerta porque D y S eran todavía dos personas, y la fusión llega
     * antes de pulsar «Emitir». La emisión relee DENTRO de su transacción.
     */
    it('PR-118 un borrador compuesto antes de la fusión no se emite después de ella', async () => {
      const prisma = db();
      const {
        encounter,
        patient: duplicate,
        requester,
      } = await anEncounter(prisma);
      const survivor = await createPatient(prisma);
      const concept = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      });
      await prisma.patientAllergy.create({
        data: {
          recordedById: (await createUser(prisma)).id,
          patientId: survivor.id,
          substanceConceptId: concept.id,
          substanceText: 'Amoxicilina',
          criticality: 'HIGH',
        },
      });
      const args = { userId: requester.userId, sites: [...requester.sites] };
      const service = serviceOf(prisma);
      const composed = await service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        args,
      );
      // Control positivo: antes de la fusión es la alergia de otra persona.
      expect(composed.allergyAlerts).toEqual([]);

      await mergeServiceOf(prisma).merge(
        { sourcePatientId: duplicate.id, targetPatientId: survivor.id },
        { userId: (await createUser(prisma)).id },
      );

      // PR-067: reescribir el borrador ya la informa …
      const rewritten = await service.rewrite(
        {
          prescriptionId: composed.prescription.id,
          revision: composed.prescription.revision,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        args,
      );
      expect(rewritten.allergyAlerts).toEqual([
        { line: 1, allergyId: expect.any(String), match: 'EXACT' },
      ]);
      // … y PR-060: emitir se rechaza.
      await expect(
        service.issue(
          composed.prescription.id,
          await revisionNow(prisma, 'prescription', composed.prescription.id),
          args,
        ),
      ).rejects.toMatchObject({ code: 'ALLERGY_CONTRAINDICATION' });
    });

    /**
     * LA CUARTA RAMA DEL FILTRO: la alergia está en OTRA ficha que la misma
     * superviviente absorbió. Desde D hay que subir a S y bajar a la hermana.
     * Y deshacer la fusión de D la devuelve a ser ella sola.
     */
    it('PR-118 la alergia de otra absorbida por la misma superviviente bloquea, y deja de hacerlo al deshacer la fusión', async () => {
      const prisma = db();
      const {
        encounter,
        patient: duplicate,
        requester,
      } = await anEncounter(prisma);
      const survivor = await createPatient(prisma);
      const sibling = await createPatient(prisma);
      const concept = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      });
      await prisma.patientAllergy.create({
        data: {
          recordedById: (await createUser(prisma)).id,
          patientId: sibling.id,
          substanceConceptId: concept.id,
          substanceText: 'Amoxicilina',
          criticality: 'HIGH',
        },
      });
      const merges = mergeServiceOf(prisma);
      const desk = { userId: (await createUser(prisma)).id };
      await merges.merge(
        { sourcePatientId: sibling.id, targetPatientId: survivor.id },
        desk,
      );
      await merges.merge(
        { sourcePatientId: duplicate.id, targetPatientId: survivor.id },
        desk,
      );

      const args = { userId: requester.userId, sites: [...requester.sites] };
      const service = serviceOf(prisma);
      const composed = await service.compose(
        {
          encounterId: encounter.id,
          ...INDICATIONS,
          items: [aLine(concept.id)],
        },
        args,
      );
      expect(composed.allergyAlerts).toEqual([
        { line: 1, allergyId: expect.any(String), match: 'EXACT' },
      ]);
      await expect(
        service.issue(
          composed.prescription.id,
          await revisionNow(prisma, 'prescription', composed.prescription.id),
          args,
        ),
      ).rejects.toMatchObject({ code: 'ALLERGY_CONTRAINDICATION' });

      // Deshecha la fusión de D, la hermana vuelve a ser otra persona.
      await merges.undo({ sourcePatientId: duplicate.id }, desk);
      await expect(
        service.issue(
          composed.prescription.id,
          await revisionNow(prisma, 'prescription', composed.prescription.id),
          args,
        ),
      ).resolves.toMatchObject({ status: 'ACTIVE' });
    });
  });

  it('PR-063 una alergia refutada deja emitir', async () => {
    const prisma = db();
    const { encounter, patient, requester } = await anEncounter(prisma);
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CE01',
      display: 'Penicilina G',
      validFrom: new Date('2019-01-01'),
    });

    await prisma.patientAllergy.create({
      data: {
        recordedById: (await createUser(prisma)).id,
        patientId: patient.id,
        substanceConceptId: concept.id,
        substanceText: 'Penicilina',
        refutedAt: new Date('2026-08-01T12:00:00Z'),
        refutedNotes: 'Prueba de provocación negativa',
        refutedById: (await createUser(prisma)).id,
      },
    });

    const service = serviceOf(prisma);
    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );

    expect(composed.allergyAlerts).toEqual([]);
    await expect(
      service.issue(
        composed.prescription.id,
        await revisionNow(prisma, 'prescription', composed.prescription.id),
        {
          userId: requester.userId,
          sites: [...requester.sites],
        },
      ),
    ).resolves.toMatchObject({ status: 'ACTIVE' });
  });

  it('PR-026 el documento lleva el diagnóstico CIE de la atención y las alergias de las dos fichas', async () => {
    const prisma = db();
    const { site, practitioner, patient, requester } =
      await anEncounter(prisma);
    const absorbed = await createPatient(prisma);
    const medicine = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const disease = await aCnmbConcept(
      prisma,
      {
        code: 'J020',
        display: 'Faringitis estreptocócica',
        validFrom: new Date('2019-01-01'),
      },
      'CIE10',
    );

    await prisma.patientAllergy.create({
      data: {
        recordedById: (await createUser(prisma)).id,
        patientId: absorbed.id,
        substanceText: 'Maní',
        criticality: 'HIGH',
      },
    });
    await prisma.patient.update({
      where: { id: absorbed.id },
      // `patient_merged_at_matches_link` exige las dos columnas o ninguna.
      data: { mergedIntoId: patient.id, mergedAt: new Date() },
    });

    const encounter = await prisma.encounter.create({
      data: {
        siteId: site.id,
        practitionerId: practitioner.id,
        patientId: patient.id,
        startedAt: ENCOUNTER_STARTED_AT,
        careModality: 'MORBIDITY',
        visitSequence: 'FIRST_TIME',
      },
    });
    await prisma.encounterDiagnosis.create({
      data: {
        encounterId: encounter.id,
        conceptId: disease.id,
        cie10Code: 'J020',
        cie10Display: 'Faringitis estreptocócica',
        certainty: 'DEFINITIVE',
        occurrence: 'FIRST_TIME',
        rank: 1,
      },
    });

    const service = serviceOf(prisma);
    const requesterArgs = {
      userId: requester.userId,
      sites: [...requester.sites],
    };
    const composed = await service.compose(
      {
        encounterId: encounter.id,
        ...INDICATIONS,
        items: [aLine(medicine.id)],
      },
      requesterArgs,
    );
    await service.issue(
      composed.prescription.id,
      await revisionNow(prisma, 'prescription', composed.prescription.id),
      requesterArgs,
    );

    const document = await service.document(
      composed.prescription.id,
      requesterArgs,
    );

    expect(document.diagnoses).toEqual([
      { code: 'J020', display: 'Faringitis estreptocócica' },
    ]);
    // PR-027: la alergia alimentaria de la ficha absorbida está en el documento
    // aunque no interrumpa nada, porque el art. 5.b.iv la pone en el contenido
    // mínimo.
    expect(document.allergies).toEqual(['Maní']);
    expect(document.city).toBe('Quito');
    expect(document.items[0]?.quantityInWords).toBe('veinte');
    expect(document.prescriber.acessRegistration).toBe('ACESS-11223');

    /**
     * PR-050. Tres días CONTADOS DESDE LA FECHA DE PRESCRIPCIÓN, no desde la de
     * la atención: el art. 18 cuenta desde que se emite. Se compara contra la
     * fecha ecuatoriana del instante que la propia receta lleva, porque fijar
     * un literal aquí sería una prueba que caduca mañana.
     */
    const issuedOn = clinicalDateOf(document.issuedAt!);
    expect(document.validity).toEqual({
      days: 3,
      through: addDays(issuedOn, 2),
    });
  });

  it('PR-117 el documento dice «No registradas», la afirmación en pie de la ficha absorbida con quién y cuándo, y deja de decirla tras una alergia posterior aunque se refute', async () => {
    const prisma = db();
    const { patient, requester, encounter } = await anEncounter(prisma);
    const absorbed = await createPatient(prisma);
    await prisma.patient.update({
      where: { id: absorbed.id },
      // `patient_merged_at_matches_link` exige las dos columnas o ninguna.
      data: { mergedIntoId: patient.id, mergedAt: new Date() },
    });
    const medicine = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
    });
    const service = serviceOf(prisma);
    const requesterArgs = { userId: requester.userId, sites: [...requester.sites] }; // prettier-ignore
    const composed = await service.compose(
      {
        encounterId: encounter.id,
        ...INDICATIONS,
        items: [aLine(medicine.id)],
      },
      requesterArgs,
    );
    // PR-137. THE DRAFT, which reads the chart of today: an issued receta
    // says what it kept at its issue (PR-136, below), not what follows.
    const history = async () =>
      (await service.document(composed.prescription.id, requesterArgs))
        .allergyHistory;

    // Nobody asked: the pharmacy is told to.
    expect(await history()).toBe('No registradas: pregunte al paciente');

    // Positive control: asserted on the ABSORBED chart, read from the survivor.
    const clinician = await prisma.user.create({
      data: {
        email: `afirma-${Date.now()}@clinica.ec`,
        passwordHash: 'not-a-real-hash',
        firstName: 'Lucía',
        lastName: 'Andrade',
      },
    });
    const assertion = await prisma.patientAllergyAbsence.create({
      data: { patientId: absorbed.id, assertedById: clinician.id },
    });
    const day = clinicalDateOf(assertion.assertedAt).split('-').reverse().join('/'); // prettier-ignore
    expect(await history()).toBe(
      `Sin alergias conocidas (Lucía Andrade, ${day})`,
    );

    // EN-224, D-A-018: an allergy recorded after it, even once refuted, leaves
    // a chart nobody has asked about since.
    const later = new Date(assertion.assertedAt.getTime() + 1000);
    await prisma.patientAllergy.create({
      data: {
        patientId: patient.id,
        recordedById: clinician.id,
        substanceText: 'Látex',
        recordedAt: later,
        refutedAt: new Date(later.getTime() + 1000),
        refutedById: clinician.id,
      },
    });
    expect(await history()).toBe('No registradas: pregunte al paciente');

    // EN-226: asserted again and then withdrawn — the older one does not
    // come back behind it.
    const again = await prisma.patientAllergyAbsence.create({
      data: {
        patientId: patient.id,
        assertedById: clinician.id,
        assertedAt: new Date(later.getTime() + 2000),
      },
    });
    expect(await history()).toContain('Sin alergias conocidas (Lucía Andrade');
    await prisma.patientAllergyAbsence.update({
      where: { id: again.id },
      data: {
        retractedById: clinician.id,
        retractedAt: new Date(again.assertedAt.getTime() + 1000),
      },
    });
    expect(await history()).toBe('No registradas: pregunte al paciente');
  });

  describe('PR-136 PR-137 la receta emitida guarda lo que dijo de las alergias', () => {
    /** A draft ready to issue, on a chart of its own. */
    async function aDraft(prisma: PrismaClient) {
      const scene = await anEncounter(prisma);
      const medicine = await aCnmbConcept(prisma, {
        code: 'J01CA04',
        display: 'Amoxicilina',
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      });
      const service = serviceOf(prisma);
      const requesterArgs = { userId: scene.requester.userId, sites: [...scene.requester.sites] }; // prettier-ignore
      const composed = await service.compose(
        { encounterId: scene.encounter.id, ...INDICATIONS, items: [aLine(medicine.id)] }, // prettier-ignore
        requesterArgs,
      );
      const issue = async () =>
        service.issue(
          composed.prescription.id,
          await revisionNow(prisma, 'prescription', composed.prescription.id),
          requesterArgs,
        );
      const history = async (id = composed.prescription.id) =>
        (await service.document(id, requesterArgs)).allergyHistory;
      return { ...scene, service, requesterArgs, id: composed.prescription.id, issue, history }; // prettier-ignore
    }

    it('PR-136 PR-137 emitida con «Sulfas (sin confirmar)», confirmarla y registrar otra no la cambian; una receta nueva sí las dice (control)', async () => {
      const prisma = db();
      const scene = await aDraft(prisma);
      const nurse = await createUser(prisma);
      const doctor = await createUser(prisma);
      const sulfas = await prisma.patientAllergy.create({
        data: {
          patientId: scene.patient.id,
          recordedById: nurse.id,
          substanceText: 'Sulfas',
          verificationStatus: 'UNCONFIRMED',
          informant: 'PATIENT',
        },
      });

      await scene.issue();
      const stored = await prisma.prescription.findUniqueOrThrow({
        where: { id: scene.id },
        select: { allergiesAtIssue: true },
      });
      expect(stored.allergiesAtIssue).toEqual({
        allergies: [{ substanceText: 'Sulfas', unconfirmed: true }],
        noKnownAllergies: null,
      });
      expect(await scene.history()).toBe('Sulfas (sin confirmar)');

      const confirmedAt = new Date(sulfas.recordedAt.getTime() + 1000);
      await prisma.patientAllergy.update({
        where: { id: sulfas.id },
        data: {
          verificationStatus: 'CONFIRMED',
          confirmedById: doctor.id,
          confirmedAt,
          changedById: doctor.id,
          changedAt: confirmedAt,
        },
      });
      await prisma.patientAllergy.create({
        data: { patientId: scene.patient.id, recordedById: doctor.id, substanceText: 'Látex' }, // prettier-ignore
      });
      expect(await scene.history()).toBe('Sulfas (sin confirmar)');

      // Positive control: a new receta of the same attention reads today.
      const medicine = await prisma.catalogConcept.findFirstOrThrow({
        where: { code: 'J01CA04' },
        select: { id: true },
      });
      const another = await scene.service.compose(
        { encounterId: scene.encounter.id, ...INDICATIONS, items: [aLine(medicine.id)] }, // prettier-ignore
        scene.requesterArgs,
      );
      expect(await scene.history(another.prescription.id)).toMatch(
        /^(Sulfas, Látex|Látex, Sulfas)$/,
      );
    });

    it('PR-136 emitida sobre un «sin alergias conocidas» sin confirmar lo guarda con quién y cuándo, y retirarlo después no la cambia', async () => {
      const prisma = db();
      const scene = await aDraft(prisma);
      const nurse = await prisma.user.create({
        data: {
          email: `enfermera-${Date.now()}@clinica.ec`,
          passwordHash: 'not-a-real-hash',
          firstName: 'Rosa',
          lastName: 'Quishpe',
        },
      });
      const assertion = await prisma.patientAllergyAbsence.create({
        data: {
          patientId: scene.patient.id,
          assertedById: nurse.id,
          verificationStatus: 'UNCONFIRMED',
          informant: 'PATIENT',
        },
      });
      const day = clinicalDateOf(assertion.assertedAt).split('-').reverse().join('/'); // prettier-ignore
      const said = `Sin alergias conocidas, sin confirmar (Rosa Quishpe, ${day})`;

      await scene.issue();
      expect(await scene.history()).toBe(said);

      await prisma.patientAllergyAbsence.update({
        where: { id: assertion.id },
        data: {
          retractedById: nurse.id,
          retractedAt: new Date(assertion.assertedAt.getTime() + 1000),
        },
      });
      expect(await scene.history()).toBe(said);
    });

    it('PR-136 la BASE no deja copia en un borrador, ni emitir sin ella, ni cambiarla en una emitida; emitir con ella pasa (control)', async () => {
      const prisma = db();
      const scene = await aDraft(prisma);
      const copy = JSON.stringify({ allergies: [], noKnownAllergies: null });

      // A draft carries no copy.
      await expect(
        prisma.$executeRawUnsafe(
          'UPDATE prescription SET allergies_at_issue = $2::jsonb WHERE id = $1::uuid',
          scene.id,
          copy,
        ),
      ).rejects.toThrow(/prescription_allergies_only_when_issued/);

      // Issued without the copy: refused by the trigger, whoever writes.
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE prescription SET status = 'ACTIVE', issued_at = $2
            WHERE id = $1::uuid`,
          scene.id,
          new Date(),
        ),
      ).rejects.toThrow(/prescription_allergies_required_at_issue/);

      // Positive control: the same write WITH the copy issues it.
      await expect(
        prisma.$executeRawUnsafe(
          `UPDATE prescription SET status = 'ACTIVE', issued_at = $2,
                  allergies_at_issue = $3::jsonb
            WHERE id = $1::uuid`,
          scene.id,
          new Date(),
          copy,
        ),
      ).resolves.toBe(1);

      // And once issued, it is frozen with the rest of the receta.
      await expect(
        prisma.$executeRawUnsafe(
          'UPDATE prescription SET allergies_at_issue = $2::jsonb WHERE id = $1::uuid',
          scene.id,
          JSON.stringify({ allergies: [{ substanceText: 'Látex', unconfirmed: false }], noKnownAllergies: null }), // prettier-ignore
        ),
      ).rejects.toThrow(/prescription_frozen/);
    });
  });

  it('PR-006 no sirve el documento de una receta de otra sede', async () => {
    const prisma = db();
    const { encounter, requester } = await anEncounter(prisma);
    const otherSite = await createSite(prisma, 'Sede Sur');
    const concept = await aCnmbConcept(prisma, {
      code: 'J01CA04',
      display: 'Amoxicilina',
      validFrom: new Date('2019-01-01'),
    });
    const service = serviceOf(prisma);

    const composed = await service.compose(
      { encounterId: encounter.id, ...INDICATIONS, items: [aLine(concept.id)] },
      { userId: requester.userId, sites: [...requester.sites] },
    );

    await expect(
      service.document(composed.prescription.id, {
        userId: requester.userId,
        sites: [otherSite.id],
      }),
    ).rejects.toMatchObject({ code: 'PRESCRIPTION_NOT_FOUND' });
  });
});

import type { Prisma, PrismaClient } from '@prisma/client';
import { ATTEND_PERMISSION } from '../../../src/shared/authorisation/attendance';
import {
  addDays,
  clinicalDateOf,
} from '../../../src/shared/domain/clinic-time';

/**
 * Minimum rows needed before anything clinical can exist.
 *
 * Deliberately NOT a full seed: a fixture that creates everything hides which
 * relationship a test actually depends on, and makes a failure ambiguous.
 *
 * Every cedula here has a REAL check digit, computed with the modulus-10
 * algorithm. The database rejects invalid ones via `is_valid_cedula()`, so a
 * made-up number would fail for the wrong reason and send someone chasing a
 * bug that does not exist.
 */

let sequence = 0;
/** Unique per call, without Math.random: a failing test must be reproducible. */
function next(): string {
  sequence += 1;
  return String(sequence).padStart(6, '0');
}

/**
 * OR-032. The establishment every site belongs to: the one already registered
 * in this database, or a new one. One per database, as in a clinic.
 */
export async function establishmentId(prisma: PrismaClient): Promise<string> {
  // The oldest: a test that registers a second one keeps its sites on the
  // first, deterministically.
  const existing = await prisma.establishment.findFirst({
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  if (existing) return existing.id;
  const created = await prisma.establishment.create({
    data: {
      mspUnicode: `E${next()}`,
      typology: 'Consultorio de especialidad',
      legalName: 'Clínica de Pruebas S.A.',
    },
    select: { id: true },
  });
  return created.id;
}

export async function createSite(prisma: PrismaClient, name = 'Sede Central') {
  return prisma.site.create({
    data: {
      mspUnicode: `U${next()}`,
      name,
      establishmentId: await establishmentId(prisma),
    },
  });
}

/**
 * PR-021, PR-138. Gives a site the DPA parish whose CANTON is the city a
 * receta prints: without it the receta is not issued, nor corrected (D-442).
 */
export async function giveSiteACity(
  prisma: PrismaClient,
  siteId: string,
  city = 'Quito',
) {
  const dpa = await prisma.catalogSystem.upsert({
    where: { code: 'DPA' },
    create: { code: 'DPA', name: 'DPA', hierarchical: true },
    update: {},
  });
  const code = next();
  const canton = await prisma.catalogConcept.create({
    data: {
      systemId: dpa.id,
      code: `C${code}`,
      display: city,
      validFrom: new Date('2010-01-01'), // fecha-fija: vigente desde siempre
    },
  });
  const parish = await prisma.catalogConcept.create({
    data: {
      systemId: dpa.id,
      code: `P${code}`,
      display: 'Iñaquito',
      parentId: canton.id,
      validFrom: new Date('2010-01-01'), // fecha-fija: vigente desde siempre
    },
  });
  return prisma.site.update({
    where: { id: siteId },
    data: { parishConceptId: parish.id },
  });
}

/**
 * AS-160 (A3). Switches the assistant on at a site: a site created after the
 * migration is born with it off (D-254 §2), so a test of the assistant says
 * on the line that it wants it on — like `setSlotAtom`.
 */
export async function enableAssistant(prisma: PrismaClient, siteId: string) {
  await prisma.siteParameter.update({
    where: { siteId },
    data: { assistantEnabled: true },
  });
}

/**
 * AS-165 (A3). The patient's standing authorization to record the
 * consultation for the assistant (D-221 §3), recorded by `userId`.
 */
export async function authorizeRecording(
  prisma: PrismaClient,
  patientId: string,
  userId: string,
) {
  return prisma.patientAuthorization.create({
    data: {
      patientId,
      purpose: 'ASSISTANT_RECORDING',
      recordedAt: new Date(),
      recordedBy: userId,
    },
  });
}

/**
 * D-021. Sets what the site dices its day into.
 *
 * A SEPARATE CALL AND NOT A FIELD OF `createSite`, for the same reason
 * `linkPractitionerToSite` is separate: `trg_site_parameter_defaults` writes
 * the row of D-001 on insert (CF-062), so the grid a test operates on is
 * always a deliberate departure from the ten minutes the clinic ships with —
 * and a test that changes it should say so on the line that changes it.
 */
export async function setSlotAtom(
  prisma: PrismaClient,
  siteId: string,
  slotAtomMinutes: number,
) {
  return prisma.siteParameter.update({
    where: { siteId },
    data: { slotAtomMinutes },
  });
}

export async function createRoom(prisma: PrismaClient, siteId: string) {
  return prisma.siteRoom.create({
    data: { siteId, name: `Consultorio ${next()}` },
  });
}

/**
 * An account with no role, for the columns that only need somebody behind a
 * datum (EN-086, EN-143, EN-085): who recorded an allergy, a history entry or
 * a vital sign.
 */
export async function createUser(prisma: PrismaClient) {
  return prisma.user.create({
    data: {
      email: `autor${next()}@clinica.ec`,
      passwordHash: 'not-a-real-hash',
      firstName: 'Carmen',
      lastName: 'Salazar',
    },
  });
}

/**
 * ORD-190. The account a test's requester names, under the id the test fixed:
 * a report records who transcribed it (`diagnostic_report.recorded_by_id`,
 * a foreign key), so the session's account has to exist. The catalogue is
 * truncated between tests, so it is made in each one's `beforeEach`.
 */
export async function createAccount(prisma: PrismaClient, id: string) {
  return prisma.user.create({
    data: {
      id,
      email: `cuenta-${id}@clinica.ec`,
      passwordHash: 'not-a-real-hash',
      firstName: 'Lucía',
      lastName: 'Transcriptora',
    },
  });
}

/**
 * AS-422. A role holding `permission` (by default `assistant:voiceprint`),
 * granted to the person at every site. The catalogue is truncated between
 * tests, so the permission row is made here too.
 */
export async function grantPermission(
  prisma: PrismaClient,
  userId: string,
  permission = 'assistant:voiceprint',
) {
  await prisma.permission.upsert({
    where: { code: permission },
    create: {
      code: permission,
      resource: 'assistant',
      description: permission,
    },
    update: {},
  });
  const role = await prisma.role.create({
    data: {
      code: `ROL_${next()}`,
      name: 'Rol de prueba',
      permissions: { create: { permissionCode: permission } },
    },
  });
  const grant = await prisma.userRoleGrant.create({
    data: { userId, roleId: role.id },
  });
  return { roleId: role.id, grantId: grant.id };
}

/**
 * EN-305 (D-310 §4). An active account holding the ADMIN role, the only one
 * that marks or annuls a correction as a test. The roles are truncated
 * between tests, so the role row is made here when missing.
 */
export async function createAdministrator(prisma: PrismaClient) {
  const user = await createUser(prisma);
  const role = await prisma.role.upsert({
    where: { code: 'ADMIN' },
    create: { code: 'ADMIN', name: 'Administración' },
    update: {},
  });
  await prisma.userRoleGrant.create({
    data: { userId: user.id, roleId: role.id },
  });
  return user;
}

/** EN-316 (D-310 §5). Declares the test database an evaluation base. */
export async function declareEvaluationDatabase(prisma: PrismaClient) {
  const [row] = await prisma.$queryRaw<{ name: string }[]>`
    SELECT current_database() AS name`;
  await prisma.evaluationDatabase.create({
    data: { databaseName: row!.name, declaredFromOsUser: 'prueba' },
  });
}

/**
 * EN-029, PR-034, CER-059, ST-002. An ACESS registration in force for a year
 * from the clinic's day of the run: a number AND its expiry date, which is
 * what every signature demands. Derived from the clock, never typed.
 */
export function acessInForce(now = new Date()): {
  acessRegistration: string;
  acessExpiresOn: Date;
} {
  return {
    acessRegistration: `ACESS-${next()}`,
    acessExpiresOn: new Date(
      `${addDays(clinicalDateOf(now), 365)}T00:00:00.000Z`,
    ),
  };
}

/**
 * EN-029, PR-034, CER-059. The clinical profile of an account that signs:
 * the account gets an ACESS registration in force (`acessInForce`) first.
 */
export async function createLicensedPractitioner(
  prisma: PrismaClient,
  userId: string,
) {
  await prisma.user.update({ where: { id: userId }, data: acessInForce() });
  return prisma.practitioner.create({ data: { userId } });
}

export async function createPractitioner(prisma: PrismaClient) {
  const user = await prisma.user.create({
    data: {
      email: `medico${next()}@clinica.ec`,
      // Not a real hash: no test here exercises verification, and putting a
      // valid Argon2 hash would suggest otherwise.
      passwordHash: 'not-a-real-hash',
      firstName: 'Ana',
      lastName: 'Villacís',
      // A practitioner here is somebody who signs.
      ...acessInForce(),
    },
  });
  return prisma.practitioner.create({ data: { userId: user.id } });
}

export async function createPatient(
  prisma: PrismaClient,
  overrides: { birthDate?: Date; sex?: 'MALE' | 'FEMALE' } = {},
) {
  return prisma.patient.create({
    data: {
      mrn: `HC${next()}`,
      familyName: 'Guamán',
      givenName: 'María',
      sex: overrides.sex ?? 'FEMALE',
      birthDate: overrides.birthDate ?? new Date('1990-03-15'),
    },
  });
}

/**
 * Links a practitioner to a site.
 *
 * AG-014: without the row, no slot of theirs is offered at that site and no
 * appointment is admitted. It is a separate call on purpose — a fixture that
 * created it silently would hide the requirement it exists for.
 */
export async function linkPractitionerToSite(
  prisma: PrismaClient,
  practitionerId: string,
  siteId: string,
  /**
   * AG-218 (D-367). `true` ALSO gives the practitioner's ACCOUNT a clinical
   * role at the site (`grantAttendAt`): without it every booking here is
   * refused with `PRACTITIONER_CANNOT_ATTEND_AT_SITE`. Off by default because
   * that role carries `record:write`, and a test that did not ask for it must
   * not hold it — it made AV-014 pass a reader as a writer.
   */
  { canAttend = false }: { canAttend?: boolean } = {},
) {
  const link = await prisma.practitionerSite.create({
    data: { practitionerId, siteId },
  });
  if (canAttend) await grantAttendAt(prisma, practitionerId, siteId);
  return link;
}

/**
 * AG-218. A live grant, at `siteId` (or the whole clinic with `null`), of a
 * role carrying `ATTEND_PERMISSION` to the practitioner's account.
 *
 * ITS OWN ROLE, NOT `MEDICO`: fixtures run before `syncAuthorisation` in most
 * files, and the permission row is upserted here for the same reason. The
 * role carries nothing else, but it DOES add `record:write` at the site,
 * which is why `linkPractitionerToSite` only calls this when asked with
 * `canAttend: true`.
 */
export async function grantAttendAt(
  prisma: PrismaClient,
  practitionerId: string,
  siteId: string | null,
) {
  await prisma.permission.upsert({
    where: { code: ATTEND_PERMISSION },
    update: {},
    create: {
      code: ATTEND_PERMISSION,
      resource: 'record',
      description: 'Registrar la atención en la historia clínica',
    },
  });
  const role = await prisma.role.upsert({
    where: { code: 'ATIENDE_PRUEBA' },
    update: {},
    create: {
      code: 'ATIENDE_PRUEBA',
      name: 'Atiende (pruebas)',
      permissions: { create: { permissionCode: ATTEND_PERMISSION } },
    },
  });
  const { userId } = await prisma.practitioner.findUniqueOrThrow({
    where: { id: practitionerId },
    select: { userId: true },
  });
  return prisma.userRoleGrant.create({
    data: { userId, roleId: role.id, siteId },
  });
}

/**
 * A weekly schedule rule, in WALL CLOCK time.
 *
 * `start_time` and `end_time` are `time` columns — the one deliberate
 * exception to timestamptz — so they are written as a Date pinned to
 * 1970-01-01 whose UTC parts ARE the wall clock. Writing them with local
 * getters would shift the rule by the host's offset, which is the bug
 * `WallClockTime.fromTimeColumn` exists to avoid on the way back.
 */
export async function createScheduleRule(
  prisma: PrismaClient,
  ids: { practitionerId: string; siteId: string },
  rule: {
    /** ISO-8601: 1 = Monday .. 7 = Sunday. */
    weekday: number;
    startTime: string;
    endTime: string;
    validFrom?: Date;
    validTo?: Date | null;
    active?: boolean;
  },
) {
  return prisma.practitionerScheduleRule.create({
    data: {
      ...ids,
      weekday: rule.weekday,
      startTime: new Date(`1970-01-01T${rule.startTime}:00Z`),
      endTime: new Date(`1970-01-01T${rule.endTime}:00Z`),
      validFrom: rule.validFrom ?? new Date('2026-01-01T00:00:00Z'),
      validTo: rule.validTo ?? null,
      active: rule.active ?? true,
    },
  });
}

export async function createEncounter(
  prisma: PrismaClient,
  ids: {
    siteId: string;
    practitionerId: string;
    patientId: string;
    /** AG-045: set to hang the encounter off an appointment. */
    agendaEntryId?: string;
    /** When the age frozen on the encounter matters (ORD-036). */
    startedAt?: Date;
    /** EN-312: where it took place; changing it later is a stamped correction. */
    carePlace?: number;
  },
) {
  return prisma.encounter.create({
    data: {
      // fecha-fija: an instant in the past, whatever today is; the age it
      // freezes (ORD-036) follows from `createPatient`'s fixed birth date.
      // Pass `startedAt` when the test is about the age.
      startedAt: new Date('2026-09-14T14:00:00Z'),
      ...ids,
      // Both are required, and on purpose: the RDACAA report demands them for
      // every single consultation. Making them optional would let a record be
      // created that the Ministry then rejects, months later.
      careModality: 'MORBIDITY',
      visitSequence: 'FIRST_TIME',
    },
  });
}

/**
 * A CIE-10 diagnosis on an attention, its concept made if missing. Ranked
 * after the ones already there: 1, the principal, is unique per attention.
 */
export async function createDiagnosis(
  prisma: PrismaClient,
  encounterId: string,
  code: string,
  display = `Diagnóstico ${code}`,
  /** Stated at once: changing it afterwards is a stamped edit (EN-215). */
  certainty: 'DEFINITIVE' | 'PRESUMPTIVE' = 'DEFINITIVE',
) {
  const system = await prisma.catalogSystem.upsert({
    where: { code: 'CIE10' },
    create: { code: 'CIE10', name: 'CIE-10' },
    update: {},
  });
  const concept =
    (await prisma.catalogConcept.findFirst({
      where: { systemId: system.id, code },
    })) ??
    (await prisma.catalogConcept.create({
      data: {
        systemId: system.id,
        code,
        display,
        validFrom: new Date('2019-01-01'), // fecha-fija: vigente desde siempre
      },
    }));
  await prisma.encounterDiagnosis.create({
    data: {
      encounterId,
      conceptId: concept.id,
      cie10Code: code,
      cie10Display: concept.display,
      certainty,
      occurrence: 'FIRST_TIME',
      // 1 is the principal diagnosis, unique per attention: the next ones follow.
      rank: (await prisma.encounterDiagnosis.count({ where: { encounterId } })) + 1, // prettier-ignore
    },
  });
}

/**
 * EN-240 (D-188 §7). Answers block F of an attention — «No se aplicó» —, as
 * the doctor does before signing the 002 that discharges:
 * `trg_clinical_note_sign_needs_screening` refuses that signature without an
 * answer, and a test that signs straight in the database answers it first.
 * The rule is not weakened for tests. Call it while the attention is live:
 * `trg_violence_screening_guard` freezes block F with the discharge.
 * Idempotent: an attention already answered keeps its answer.
 */
export async function answerScreening(
  prisma: PrismaClient,
  encounterId: string,
  screenedById: string,
) {
  const answered = await prisma.violenceScreening.count({
    where: { encounterId },
  });
  if (answered > 0) return;
  await prisma.violenceScreening.create({
    data: {
      encounterId,
      result: 'NOT_APPLIED',
      screenedById,
      screenedAt: new Date(),
    },
  });
}

/** An hour of appointment, in UTC so the assertion does not depend on the host. */
export function hourSlot(hour: number): { startsAt: Date; endsAt: Date } {
  return {
    startsAt: new Date(Date.UTC(2026, 8, 14, hour, 0, 0)),
    endsAt: new Date(Date.UTC(2026, 8, 14, hour + 1, 0, 0)),
  };
}

/**
 * PR-020, PR-038. A receta ALREADY ISSUED, with its lines: born a draft with
 * them and issued afterwards, as the code does it. The lines of an issued
 * receta never change (`prescription_frozen`), not even to be added at birth.
 */
export async function createIssuedPrescription(
  prisma: PrismaClient,
  data: Prisma.PrescriptionUncheckedCreateInput,
  options: {
    /**
     * PR-137. A receta issued BEFORE PR-136, with no allergy copy: it reads
     * the chart of today. Only reachable now with the trigger that demands
     * the copy switched off for the one write, which is what this does.
     */
    issuedBeforeAllergyCopy?: boolean;
    /**
     * `useOwnerDatabase()`, with `issuedBeforeAllergyCopy`: switching a
     * trigger off is DDL, which the API's account cannot do.
     */
    owner?: PrismaClient;
  } = {},
) {
  const {
    status = 'ACTIVE',
    issuedAt = new Date(),
    verificationCode = null,
    cancelledAt,
    cancelledById,
    cancelReason,
    // PR-136. Issued with nothing on file unless the test says otherwise; a
    // draft made through here keeps none (`prescription_allergies_only_when_issued`).
    allergiesAtIssue = issuedAt === null
      ? undefined
      : { allergies: [], noKnownAllergies: null },
    ...draft
  } = data;
  const created = await prisma.prescription.create({
    data: { ...draft, status: 'DRAFT', issuedAt: null, verificationCode: null },
  });
  // PR-108. An annulled one carries the register of art. 70, or the database
  // refuses it (`prescription_cancel_states_who_when_and_why`).
  const cancellation =
    status === 'CANCELLED'
      ? {
          cancelledAt: cancelledAt ?? new Date(),
          cancelledById: cancelledById ?? (await createUser(prisma)).id,
          cancelReason: cancelReason ?? 'Pérdida',
        }
      : {};
  if (options.issuedBeforeAllergyCopy === true) {
    if (!options.owner) {
      throw new Error('issuedBeforeAllergyCopy needs the owner connection');
    }
    return options.owner.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(
        'ALTER TABLE "prescription" DISABLE TRIGGER "prescription_allergies_required_at_issue"',
      );
      const issued = await tx.prescription.update({
        where: { id: created.id },
        data: { status, issuedAt, verificationCode, ...cancellation },
        include: { items: true },
      });
      await tx.$executeRawUnsafe(
        'ALTER TABLE "prescription" ENABLE TRIGGER "prescription_allergies_required_at_issue"',
      );
      return issued;
    });
  }
  return prisma.prescription.update({
    where: { id: created.id },
    data: {
      status,
      issuedAt,
      verificationCode,
      allergiesAtIssue,
      ...cancellation,
    },
    include: { items: true },
  });
}

/**
 * BI-278 (ADR-013). A service of the catalogue, with the 0 % rate created the
 * first time a test asks and reused after — `useDatabase` truncates it
 * between tests. A consultation needs its specialty and duration
 * (`service_consultation_shape`); pass them.
 */
export async function createService(
  prisma: PrismaClient,
  service: {
    code: string;
    name: string;
    kind:
      | 'CONSULTATION'
      | 'PROCEDURE'
      | 'LAB_EXAM'
      | 'IMAGING'
      | 'SUPPLY'
      | 'OTHER';
    mspCode?: string | null;
    specialtyId?: string;
    durationMinutes?: number;
    visitKind?: 'FIRST_VISIT' | 'FOLLOW_UP' | null;
    active?: boolean;
  },
) {
  const taxRate =
    (await prisma.taxRate.findFirst({ where: { sriCode: '0' } })) ??
    (await prisma.taxRate.create({
      data: {
        sriCode: '0',
        name: '0%',
        percentage: '0',
        validFrom: new Date('2000-01-01T00:00:00Z'), // fecha-fija: vigente desde antes de toda prueba
      },
    }));
  return prisma.service.create({
    data: {
      code: service.code,
      name: service.name,
      kind: service.kind,
      mspCode: service.mspCode ?? null,
      specialtyId: service.specialtyId ?? null,
      durationMinutes: service.durationMinutes ?? null,
      visitKind: service.visitKind ?? null,
      active: service.active ?? true,
      taxRateId: taxRate.id,
    },
  });
}

/**
 * BI-284. An ordered service: the service and its order extension, which is
 * what makes it orderable (ORD-010). Laboratory unless told otherwise; the
 * extension's fields default to the table's.
 */
export async function createExamService(
  prisma: PrismaClient,
  service: {
    code: string;
    name: string;
    mspCode?: string | null;
    kind?: 'LAB_EXAM' | 'IMAGING' | 'PROCEDURE';
    active?: boolean;
    exam?: Partial<{
      form010Section: string | null;
      specimenType: string | null;
      patientPreparation: string | null;
      turnaroundHours: number | null;
      requiresFasting: boolean;
      fastingHours: number | null;
      performedExternally: boolean;
    }>;
  },
) {
  const created = await createService(prisma, {
    code: service.code,
    name: service.name,
    kind: service.kind ?? 'LAB_EXAM',
    mspCode: service.mspCode,
    active: service.active,
  });
  await prisma.serviceExam.create({
    data: { serviceId: created.id, ...(service.exam ?? {}) },
  });
  return created;
}

/** SP-001. A specialty, by name. */
export async function createSpecialty(
  prisma: PrismaClient,
  name = 'Cardiología',
) {
  return prisma.specialty.create({
    data: { code: name.toUpperCase().slice(0, 64), name },
  });
}

/**
 * EN-131, BI-236 (D-184). Closes an attention the only way there is: caja
 * settles its account, and the database closes the attention that already
 * has its discharge, with that account's instant and author. Nothing here
 * writes `COMPLETED`: `trg_patient_account_closes_its_encounter` does.
 *
 * An attention still `OPEN` is given its discharge first, an hour after it
 * started: only the state and its condition, no 002 is signed, so the trail's
 * NOTE_SIGNED row has no author. Meant for attentions with nothing invoiced:
 * the reason it is not charged (BI-237) is stated only when no charge is
 * BILLED. Any account the attention already had open is the one settled (one
 * per attention, `patient_account_one_open_per_encounter`), since one left
 * open keeps the attention waiting. The cashier is a fresh user; its role
 * does not matter to the database.
 *
 * Throws when the attention did not close: a draft order keeps it waiting
 * for its doctor (D-189), and a test that expected it closed must not go on
 * believing it is.
 */
export async function closeThroughCashier(
  prisma: PrismaClient,
  encounterId: string,
) {
  let encounter = await prisma.encounter.findUniqueOrThrow({
    where: { id: encounterId },
  });
  if (encounter.status !== 'OPEN' && encounter.status !== 'DISCHARGED') {
    throw new Error(
      `closeThroughCashier: an attention ${encounter.status} is not closed by caja`,
    );
  }
  if (encounter.status === 'OPEN') {
    encounter = await prisma.encounter.update({
      where: { id: encounterId },
      data: {
        status: 'DISCHARGED',
        endedAt: new Date(encounter.startedAt.getTime() + 3_600_000),
        dischargeCondition: 'ALIVE',
      },
    });
  }
  const payer = await prisma.payer.upsert({
    where: { code: 'PARTICULAR' },
    update: {},
    create: { code: 'PARTICULAR', name: 'Particular', kind: 'SELF_PAY' },
  });
  const priceList =
    (await prisma.priceList.findFirst({ where: { payerId: payer.id } })) ??
    (await prisma.priceList.create({
      data: { payerId: payer.id, name: 'Vigente' },
    }));
  const open = await prisma.patientAccount.findMany({
    where: { encounterId, status: 'OPEN' },
  });
  const accounts = open.length
    ? open
    : [
        await prisma.patientAccount.create({
          data: {
            patientId: encounter.patientId,
            siteId: encounter.siteId,
            encounterId,
            payerId: payer.id,
            priceListId: priceList.id,
          },
        }),
      ];
  const cashier = await createUser(prisma);
  // The app's clock, never before the discharge it closes.
  const closedAt = new Date(
    Math.max(Date.now(), encounter.endedAt?.getTime() ?? 0),
  );
  for (const account of accounts) {
    const billed = await prisma.chargeItem.count({
      where: { accountId: account.id, status: 'BILLED' },
    });
    await prisma.patientAccount.update({
      where: { id: account.id },
      data: {
        status: 'SETTLED',
        closedAt,
        changedById: cashier.id,
        changedAt: closedAt,
        noChargeReason: billed ? undefined : 'Atención sin cargo',
      },
    });
  }
  const closed = await prisma.encounter.findUniqueOrThrow({
    where: { id: encounterId },
  });
  if (closed.status !== 'COMPLETED') {
    throw new Error(
      `closeThroughCashier: the attention stayed ${closed.status} (a draft order keeps it waiting, D-189)`,
    );
  }
  return { encounter: closed, cashierId: cashier.id, closedAt };
}

/**
 * BI-279 (ADR-013). A consultation: a service of kind CONSULTATION with its
 * specialty, duration and visit, under a code no other call reuses. Its NAME
 * must be unique among active services clinic-wide
 * (`service_active_name_unique`), so two specialties cannot both have an
 * active «Control»: the caller names them apart.
 */
export async function createConsultation(
  prisma: PrismaClient,
  consultation: {
    specialtyId: string;
    name: string;
    durationMinutes?: number;
    visitKind?: 'FIRST_VISIT' | 'FOLLOW_UP' | null;
    active?: boolean;
  },
) {
  return createService(prisma, {
    code: `CONS-T${next()}`,
    name: consultation.name,
    kind: 'CONSULTATION',
    specialtyId: consultation.specialtyId,
    durationMinutes: consultation.durationMinutes ?? 20,
    visitKind: consultation.visitKind ?? null,
    active: consultation.active,
  });
}

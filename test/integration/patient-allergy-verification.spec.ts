import type { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import {
  AllergyAlreadyConfirmedError,
  AllergyInformantRequiredError,
} from '../../src/modules/clinical-record/domain/clinical-record.errors';
import { AllergyInquiryAlreadyRecordedError } from '../../src/modules/encounter/domain/encounter.errors';
import { PrismaAllergyInquiryRepository } from '../../src/modules/encounter/infrastructure/prisma-allergy-inquiry.repository';
import { PrismaPatientAllergyRepository } from '../../src/modules/clinical-record/infrastructure/prisma-patient-allergy.repository';
import { PrismaActiveAllergyReader } from '../../src/modules/clinical-record/infrastructure/prisma-active-allergy.reader';
import { findStandingAllergyAbsence } from '../../src/modules/clinical-record/infrastructure/standing-allergy-absence';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
  createUser,
} from './setup/fixtures';
import { auditBy } from './setup/write-audit';

/**
 * EN-323 to EN-326 (D-388, D-391) against a real PostgreSQL: an allergy or a
 * «sin alergias conocidas» said in the preparation is valid at once and
 * stays «sin confirmar», with who said it, until a prescriber confirms it —
 * once, and never back. What a double cannot show is that the DATABASE
 * refuses the rest.
 */
const db = useDatabase();

const allergiesOf = (prisma: PrismaClient) =>
  new PrismaPatientAllergyRepository(prisma as unknown as PrismaService);
const inquiriesOf = (prisma: PrismaClient) =>
  new PrismaAllergyInquiryRepository(prisma as unknown as PrismaService);
const activeOf = (prisma: PrismaClient) =>
  new PrismaActiveAllergyReader(prisma as unknown as PrismaService);

/** An instant `minutes` from the moment the test runs. */
const minutesFromNow = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000);

async function anUnconfirmedAllergy(prisma: PrismaClient, patientId: string) {
  const nurse = await createUser(prisma);
  const allergy = await allergiesOf(prisma).record({
    patientId,
    substanceText: 'Penicilina',
    reaction: 'Urticaria',
    criticality: 'HIGH',
    recordedById: nurse.id,
    verification: { status: 'UNCONFIRMED', informant: 'COMPANION' },
    audit: auditBy(nurse.id, 'patient_allergy', 'CREATE'),
  });
  return { nurse, allergy };
}

describe('EN-323 alergias sin confirmar, con quién lo dijo', () => {
  it('EN-323 guarda sin confirmar con el informante y cuenta como activa (EN-324); lo de un prescriptor queda confirmado', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const { nurse, allergy } = await anUnconfirmedAllergy(prisma, patient.id);
    // Control positivo: confirmada sin confirmador, la confirmó quien la registra.
    const doctor = await createUser(prisma);
    await allergiesOf(prisma).record({
      verification: { status: 'CONFIRMED', informant: null },
      patientId: patient.id,
      substanceText: 'Látex',
      criticality: 'LOW',
      recordedById: doctor.id,
      audit: auditBy(doctor.id, 'patient_allergy', 'CREATE'),
    });

    expect(allergy.verification).toMatchObject({
      status: 'UNCONFIRMED',
      informant: 'COMPANION',
      confirmedBy: null,
      confirmedAt: null,
    });
    const active = await activeOf(prisma).activeFor(patient.id);
    expect(active).toHaveLength(2);
    const bySubstance = new Map(active.map((row) => [row.substanceText, row]));
    expect(bySubstance.get('Penicilina')?.recordedBy?.id).toBe(nurse.id);
    expect(bySubstance.get('Penicilina')?.verification.status).toBe('UNCONFIRMED'); // prettier-ignore
    // Confirmed on recording: the confirmer IS the recorder, at that instant.
    expect(bySubstance.get('Látex')?.verification).toMatchObject({
      status: 'CONFIRMED',
      confirmedBy: { id: doctor.id },
    });
  });

  it('EN-323 la base rechaza una sin confirmar sin informante, y una confirmada con medio sello', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const nurse = await createUser(prisma);
    const insert = (status: string, informant: string | null, by: string | null) =>
      prisma.$executeRawUnsafe(
        `INSERT INTO patient_allergy
           (patient_id, substance_text, criticality, recorded_by,
            verification_status, informant, confirmed_by)
         VALUES ($1::uuid, 'Sulfas', 'LOW', $2::uuid,
                 $3::allergy_verification_status, $4::allergy_informant, $5::uuid)`,
        patient.id,
        nurse.id,
        status,
        informant,
        by,
      ); // prettier-ignore

    // Control positivo: sin confirmar CON informante entra.
    await insert('UNCONFIRMED', 'PATIENT', null);
    await expect(insert('UNCONFIRMED', null, null)).rejects.toThrow(
      /patient_allergy_verification_is_whole/,
    );
    // Confirmada con confirmador y sin instante: medio sello.
    await expect(insert('CONFIRMED', null, nurse.id)).rejects.toThrow(
      /patient_allergy_verification_is_whole/,
    );
    expect(await prisma.patientAllergy.count()).toBe(1);
  });
});

describe('EN-325 la confirmación del médico, una vez', () => {
  it('EN-325 confirma una vez, guarda la versión anterior, y la segunda es ALLERGY_ALREADY_CONFIRMED', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const { allergy } = await anUnconfirmedAllergy(prisma, patient.id);
    const doctor = await createUser(prisma);
    const confirm = () =>
      allergiesOf(prisma).confirm({
        patientId: patient.id,
        allergyId: allergy.id,
        now: minutesFromNow(0),
        confirmedById: doctor.id,
        audit: auditBy(doctor.id, 'patient_allergy', 'UPDATE'),
      });

    const confirmed = await confirm();

    expect(confirmed?.verification).toMatchObject({
      status: 'CONFIRMED',
      informant: 'COMPANION',
      confirmedBy: { id: doctor.id },
    });
    await expect(confirm()).rejects.toBeInstanceOf(
      AllergyAlreadyConfirmedError,
    );
    const versions = await prisma.recordVersion.findMany({
      where: { resourceId: allergy.id },
    });
    expect(versions).toHaveLength(1);
    expect(versions[0]?.data).toMatchObject({ verification_status: 'UNCONFIRMED' }); // prettier-ignore
  });

  it('EN-325 la base no deja volver a «sin confirmar», ni confirmar cambiando otra cosa, ni cambiar quién lo dijo', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const { allergy } = await anUnconfirmedAllergy(prisma, patient.id);
    const doctor = await createUser(prisma);

    // Confirmar cambiando la reacción a la vez: no.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_allergy SET verification_status = 'CONFIRMED',
                confirmed_by = $2::uuid, confirmed_at = $3, reaction = 'Otra',
                changed_by = $2::uuid, changed_at = $3
          WHERE id = $1::uuid`,
        allergy.id,
        doctor.id,
        minutesFromNow(0),
      ),
    ).rejects.toThrow(/cannot be modified this way/);
    // Control positivo: confirmar solo, sí.
    await prisma.$executeRawUnsafe(
      `UPDATE patient_allergy SET verification_status = 'CONFIRMED',
              confirmed_by = $2::uuid, confirmed_at = $3,
              changed_by = $2::uuid, changed_at = $3
        WHERE id = $1::uuid`,
      allergy.id,
      doctor.id,
      minutesFromNow(0),
    );
    // Volver atrás: no.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_allergy SET verification_status = 'UNCONFIRMED',
                confirmed_by = NULL, confirmed_at = NULL,
                changed_by = $2::uuid, changed_at = $3
          WHERE id = $1::uuid`,
        allergy.id,
        doctor.id,
        minutesFromNow(1),
      ),
    ).rejects.toThrow(/cannot be modified this way|verification_is_whole/);
    // Quién lo dijo: nunca.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_allergy SET informant = 'PATIENT',
                changed_by = $2::uuid, changed_at = $3
          WHERE id = $1::uuid`,
        allergy.id,
        doctor.id,
        minutesFromNow(2),
      ),
    ).rejects.toThrow(/cannot be modified this way/);

    const row = await prisma.patientAllergy.findUniqueOrThrow({
      where: { id: allergy.id },
    });
    expect(row).toMatchObject({
      verificationStatus: 'CONFIRMED',
      informant: 'COMPANION',
      reaction: 'Urticaria',
    });
  });

  it('EN-325 confirma el «sin alergias conocidas» en pie una vez, y deja su versión', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const nurse = await createUser(prisma);
    const doctor = await createUser(prisma);
    const repository = allergiesOf(prisma);
    const assertion = await repository.assertNoKnownAllergies({
      patientId: patient.id,
      assertedById: nurse.id,
      verification: { status: 'UNCONFIRMED', informant: 'PATIENT' },
      audit: auditBy(nurse.id, 'patient_allergy', 'CREATE'),
    });
    expect(assertion.verification.status).toBe('UNCONFIRMED');
    const confirm = () =>
      repository.confirmNoKnownAllergies({
        patientId: patient.id,
        now: minutesFromNow(0),
        confirmedById: doctor.id,
        audit: auditBy(doctor.id, 'patient_allergy', 'UPDATE'),
      });

    const confirmed = await confirm();

    expect(confirmed?.verification).toMatchObject({
      status: 'CONFIRMED',
      informant: 'PATIENT',
      confirmedBy: { id: doctor.id },
    });
    await expect(confirm()).rejects.toBeInstanceOf(
      AllergyAlreadyConfirmedError,
    );
    expect(
      await prisma.recordVersion.count({ where: { resourceId: assertion.id } }),
    ).toBe(1);
    // La base: una segunda confirmación por SQL tampoco entra.
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE patient_allergy_absence SET confirmed_by = $2::uuid, confirmed_at = $3
          WHERE id = $1::uuid`,
        assertion.id,
        nurse.id,
        minutesFromNow(5),
      ),
    ).rejects.toThrow(/cannot be modified/);
    const standing = await findStandingAllergyAbsence(prisma, patient.id);
    expect(standing?.verificationStatus).toBe('CONFIRMED');
  });
});

describe('EN-326 «no se pudo preguntar», una vez por atención', () => {
  it('EN-326 guarda una marca por atención; la segunda es ALLERGY_INQUIRY_ALREADY_RECORDED y la base no la cambia ni la borra', async () => {
    const prisma = db();
    const site = await createSite(prisma);
    const patient = await createPatient(prisma);
    const practitioner = await createPractitioner(prisma);
    const encounter = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    const nurse = await createUser(prisma);
    const mark = () =>
      inquiriesOf(prisma).record({
        encounterId: encounter.id,
        recordedById: nurse.id,
        recordedAt: minutesFromNow(0),
        reason: 'Paciente inconsciente',
        audit: auditBy(nurse.id, 'encounter_allergy_inquiry', 'CREATE'),
      });

    const first = await mark();

    expect(first).toMatchObject({
      recordedBy: { id: nurse.id },
      reason: 'Paciente inconsciente',
    });
    expect(await inquiriesOf(prisma).findFor(encounter.id)).toMatchObject({
      reason: 'Paciente inconsciente',
    });
    await expect(mark()).rejects.toBeInstanceOf(
      AllergyInquiryAlreadyRecordedError,
    );
    await expect(
      prisma.$executeRawUnsafe(
        `UPDATE encounter_allergy_inquiry SET reason = 'Otro' WHERE encounter_id = $1::uuid`,
        encounter.id,
      ),
    ).rejects.toThrow(/insert-only/);
    await expect(
      prisma.$executeRawUnsafe(
        `DELETE FROM encounter_allergy_inquiry WHERE encounter_id = $1::uuid`,
        encounter.id,
      ),
    ).rejects.toThrow(/insert-only/);
    // Un motivo en blanco no entra; sin motivo, sí (otra atención).
    const other = await createEncounter(prisma, {
      siteId: site.id,
      practitionerId: practitioner.id,
      patientId: patient.id,
    });
    await expect(
      prisma.$executeRawUnsafe(
        `INSERT INTO encounter_allergy_inquiry (encounter_id, recorded_by, recorded_at, reason)
         VALUES ($1::uuid, $2::uuid, $3, '   ')`,
        other.id,
        nurse.id,
        minutesFromNow(0),
      ),
    ).rejects.toThrow(/encounter_allergy_inquiry_reason_not_blank/);
    await prisma.$executeRawUnsafe(
      `INSERT INTO encounter_allergy_inquiry (encounter_id, recorded_by, recorded_at, reason)
       VALUES ($1::uuid, $2::uuid, $3, NULL)`,
      other.id,
      nurse.id,
      minutesFromNow(0),
    );
    expect(await prisma.encounterAllergyInquiry.count()).toBe(2);
  });
});

describe('EN-330 reactivar una confirmada, sin record:write, la deja sin confirmar', () => {
  /** A confirmed allergy (by a prescriber, no informant), then ruled out. */
  async function aRefutedConfirmed(prisma: PrismaClient, patientId: string) {
    const doctor = await createUser(prisma);
    const repository = allergiesOf(prisma);
    const allergy = await repository.record({
      patientId,
      substanceText: 'Sulfas',
      criticality: 'LOW',
      recordedById: doctor.id,
      verification: { status: 'CONFIRMED', informant: null },
      audit: auditBy(doctor.id, 'patient_allergy', 'CREATE'),
    });
    await repository.refute({
      patientId,
      allergyId: allergy.id,
      refutedById: doctor.id,
      notes: null,
      now: minutesFromNow(1),
      audit: auditBy(doctor.id, 'patient_allergy', 'UPDATE'),
    });
    return { doctor, allergy };
  }

  it('EN-330 la base admite volver sin confirmar SÓLO al reactivar, con informante y sin confirmador', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const { doctor, allergy } = await aRefutedConfirmed(prisma, patient.id);
    const nurse = await createUser(prisma);
    const update = (sql: string, minutes: number) =>
      prisma.$executeRawUnsafe(
        `UPDATE patient_allergy SET ${sql}, changed_by = $2::uuid, changed_at = $3 WHERE id = $1::uuid`,
        allergy.id,
        nurse.id,
        minutesFromNow(minutes),
      ); // prettier-ignore

    // Sin confirmar sin reactivar (sigue descartada): no.
    await expect(
      update(`verification_status = 'UNCONFIRMED', informant = 'PATIENT'`, 2),
    ).rejects.toThrow(/cannot be modified this way/);
    // Reactivar sin confirmar sin informante: la guarda (BEFORE, antes que el CHECK) lo rechaza.
    await expect(
      update(
        `refuted_at = NULL, refuted_by = NULL, refuted_notes = NULL, verification_status = 'UNCONFIRMED'`,
        3,
      ),
    ).rejects.toThrow(/cannot be modified this way/);
    // Control positivo: reactivar Y volver sin confirmar con informante, a la vez.
    await update(
      `refuted_at = NULL, refuted_by = NULL, refuted_notes = NULL, verification_status = 'UNCONFIRMED', informant = 'COMPANION'`,
      4,
    );
    const row = await prisma.patientAllergy.findUniqueOrThrow({
      where: { id: allergy.id },
    });
    expect(row).toMatchObject({
      refutedAt: null,
      verificationStatus: 'UNCONFIRMED',
      informant: 'COMPANION',
      confirmedById: null,
    });
    // Vigente: ni cambiar quién lo dijo, ni volver a confirmada sin confirmador.
    await expect(update(`informant = 'PATIENT'`, 5)).rejects.toThrow(
      /cannot be modified this way/,
    );
    // El médico la confirma (EN-325) y, vigente, ya no vuelve atrás.
    await allergiesOf(prisma).confirm({
      patientId: patient.id,
      allergyId: allergy.id,
      now: minutesFromNow(6),
      confirmedById: doctor.id,
      audit: auditBy(doctor.id, 'patient_allergy', 'UPDATE'),
    });
    await expect(
      update(
        `verification_status = 'UNCONFIRMED', confirmed_by = NULL, confirmed_at = NULL`,
        7,
      ),
    ).rejects.toThrow(/cannot be modified this way/);
  });

  it('EN-330 el repositorio: sin record:write vuelve sin confirmar con su informante y deja la versión; con record:write, confirmada (control)', async () => {
    const prisma = db();
    const patient = await createPatient(prisma);
    const repository = allergiesOf(prisma);
    const nurse = await createUser(prisma);

    const byNurse = await aRefutedConfirmed(prisma, patient.id);
    const reactivated = await repository.reactivate({
      patientId: patient.id,
      allergyId: byNurse.allergy.id,
      reactivatedById: nurse.id,
      prescribes: false,
      informant: 'PATIENT',
      now: minutesFromNow(2),
      audit: auditBy(nurse.id, 'patient_allergy', 'UPDATE'),
    });
    expect(reactivated?.verification).toMatchObject({
      status: 'UNCONFIRMED',
      informant: 'PATIENT',
      confirmedBy: null,
    });
    const versions = await prisma.recordVersion.findMany({
      where: { resourceId: byNurse.allergy.id },
      orderBy: { version: 'desc' },
    });
    expect(versions[0]?.data).toMatchObject({
      verification_status: 'CONFIRMED',
    });

    const byDoctor = await aRefutedConfirmed(prisma, patient.id);
    const kept = await repository.reactivate({
      patientId: patient.id,
      allergyId: byDoctor.allergy.id,
      reactivatedById: byDoctor.doctor.id,
      prescribes: true,
      now: minutesFromNow(2),
      audit: auditBy(byDoctor.doctor.id, 'patient_allergy', 'UPDATE'),
    });
    expect(kept?.verification.status).toBe('CONFIRMED');

    // Sin informante, ni enviado ni guardado: ALLERGY_INFORMANT_REQUIRED, y sigue descartada.
    const nobody = await aRefutedConfirmed(prisma, patient.id);
    await expect(
      repository.reactivate({
        patientId: patient.id,
        allergyId: nobody.allergy.id,
        reactivatedById: nurse.id,
        prescribes: false,
        now: minutesFromNow(2),
        audit: auditBy(nurse.id, 'patient_allergy', 'UPDATE'),
      }),
    ).rejects.toBeInstanceOf(AllergyInformantRequiredError);
    const still = await prisma.patientAllergy.findUniqueOrThrow({
      where: { id: nobody.allergy.id },
    });
    expect(still.refutedAt).not.toBeNull();
  });
});

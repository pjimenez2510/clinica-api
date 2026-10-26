import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';

import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing.ts';

import {
  ADMIN_CEDULA,
  ADMIN_EMAIL,
  CLINIC,
  RESET_RUC,
  SCHEDULE,
  clinicToday,
  staffAccounts,
  type StaffAccount,
} from './reset-plan.mts';

/**
 * What `evaluacion:reiniciar` writes after the catalogues, and what
 * `evaluacion:personal N` adds: «Clínica 1» with its one site, and the
 * numbered staff. Every write is an upsert, so running it twice leaves the
 * same rows.
 */

/** Nueva Loja (Lago Agrio, Sucumbíos): province 21, the one of the RUC. */
const SITE_PARISH_DPA = '210150';

/** PR-040: the receta prints a contact number; the doctor edits it on screen. */
const PLACEHOLDER_PHONE = '0990000000';

const TO_COMPLETE = 'COMPLETAR';

/**
 * The password every account starts with: the length bounds of the app's
 * policy (`password-policy.ts`, MIN_LENGTH and MAX_LENGTH). That file cannot be
 * imported here — its parameter properties do not run under
 * `--experimental-strip-types` — and the accounts are written directly, so the
 * bounds are what keeps the author from starting with a password the
 * change-password screen would refuse as too short.
 */
export function checkedPassword(password: string | undefined): string {
  if (!password) throw new Error('Falta la clave inicial.');
  if (password.length < 12 || password.length > 256) {
    throw new Error('La clave inicial debe tener entre 12 y 256 caracteres.');
  }
  return password;
}

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, {
    type: argon2.argon2id,
    memoryCost: PASSWORD_HASHING.memoryCost,
    timeCost: PASSWORD_HASHING.timeCost,
    parallelism: PASSWORD_HASHING.parallelism,
  });
}

/**
 * The establishment with the evaluation RUC, its one site with consulting
 * room, point of emission 001 and SRI code 001, and the assistant switched on.
 * Fiscal data the author has not given are marked, not invented, and the
 * fiscal profile stays undeclared: the administrator states it on screen.
 */
export async function ensureClinic(
  prisma: PrismaClient,
): Promise<{ siteId: string }> {
  const establishment = await prisma.establishment.upsert({
    where: { mspUnicode: CLINIC.establishmentMspUnicode },
    update: {},
    create: {
      mspUnicode: CLINIC.establishmentMspUnicode,
      typology: 'Centro de Salud Tipo A',
      legalName: CLINIC.name,
      tradeName: CLINIC.name,
      ruc: RESET_RUC,
      headOfficeAddress: `${TO_COMPLETE} dirección matriz`,
    },
  });
  const parish = await prisma.catalogConcept.findFirst({
    where: { code: SITE_PARISH_DPA, validTo: null, system: { code: 'DPA' } },
    select: { id: true },
  });
  const existing = await prisma.site.findUnique({
    where: { mspUnicode: CLINIC.siteMspUnicode },
    select: { id: true },
  });
  const site =
    existing ??
    (await prisma.site.create({
      data: {
        mspUnicode: CLINIC.siteMspUnicode,
        establishmentId: establishment.id,
        name: CLINIC.siteName,
        addressLine: `${TO_COMPLETE} dirección de la sede`,
        parishConceptId: parish?.id ?? null,
        sriEstablishmentCode: '001',
      },
      select: { id: true },
    }));
  if (!existing) {
    // AS-160: born off like any site; this clinic is evaluated with it on.
    await prisma.siteParameter.update({
      where: { siteId: site.id },
      data: { assistantEnabled: true },
    });
  }
  await prisma.siteRoom.upsert({
    where: { siteId_name: { siteId: site.id, name: 'Consultorio 1' } },
    update: {},
    create: { siteId: site.id, name: 'Consultorio 1' },
  });
  await prisma.emissionPoint.upsert({
    where: { siteId_code: { siteId: site.id, code: '001' } },
    update: {},
    create: { siteId: site.id, code: '001', description: 'Punto de emisión principal' }, // prettier-ignore
  });
  return { siteId: site.id };
}

/** The site `evaluacion:reiniciar` created, or an error saying to run it first. */
export async function clinicSite(prisma: PrismaClient): Promise<string> {
  const site = await prisma.site.findUnique({
    where: { mspUnicode: CLINIC.siteMspUnicode },
    select: { id: true },
  });
  if (!site) throw new Error('No está Clínica 1: ejecute antes pnpm evaluacion:reiniciar.'); // prettier-ignore
  return site.id;
}

export async function ensureAdmin(
  prisma: PrismaClient,
  passwordHash: string,
): Promise<void> {
  await ensureAccount(
    prisma,
    { email: ADMIN_EMAIL, firstName: 'Administración', lastName: CLINIC.name, cedula: ADMIN_CEDULA }, // prettier-ignore
    'ADMIN',
    passwordHash,
  );
}

/** Médico N, Enfermero N, Recepción N and Caja N at the site. */
export async function ensureStaff(
  prisma: PrismaClient,
  n: number,
  siteId: string,
  passwordHash: string,
  now: Date,
): Promise<StaffAccount[]> {
  const accounts = staffAccounts(n);
  const specialty = await prisma.specialty.findFirst({
    where: { code: 'medicina-general' },
    select: { id: true },
  });
  for (const account of accounts) {
    const userId = await ensureAccount(prisma, account, account.role, passwordHash); // prettier-ignore
    if (!account.practitioner) continue;

    const practitioner = await prisma.practitioner.upsert({
      where: { userId },
      update: { schedulable: true, active: true },
      create: { userId, schedulable: true, emergencyContactPhone: PLACEHOLDER_PHONE }, // prettier-ignore
    });
    await prisma.practitionerSite.upsert({
      where: { practitionerId_siteId: { practitionerId: practitioner.id, siteId } }, // prettier-ignore
      update: {},
      create: { practitionerId: practitioner.id, siteId },
    });
    // Medicina general: its consultation is priced in the starting catalogue
    // (D-161), so the visit reaches caja with something to charge.
    if (!specialty) throw new Error('Falta la especialidad medicina-general en el catálogo.'); // prettier-ignore
    {
      await prisma.practitionerSpecialty.upsert({
        where: { practitionerId_specialtyId: { practitionerId: practitioner.id, specialtyId: specialty.id } }, // prettier-ignore
        update: {},
        create: { practitionerId: practitioner.id, specialtyId: specialty.id, isPrimary: true }, // prettier-ignore
      });
    }
    for (const weekday of SCHEDULE.weekdays) {
      const startTime = new Date(`1970-01-01T${SCHEDULE.start}:00Z`);
      const rule = await prisma.practitionerScheduleRule.findFirst({
        where: { practitionerId: practitioner.id, siteId, weekday, startTime },
        select: { id: true },
      });
      if (rule) continue;
      await prisma.practitionerScheduleRule.create({
        data: {
          practitionerId: practitioner.id,
          siteId,
          weekday,
          startTime,
          endTime: new Date(`1970-01-01T${SCHEDULE.end}:00Z`),
          validFrom: clinicToday(now),
        },
      });
    }
  }
  return accounts;
}

/**
 * The account with the given role, global scope (one site, as the development
 * seed grants). An existing account keeps its id and gets the new password.
 */
async function ensureAccount(
  prisma: PrismaClient,
  account: { email: string; firstName: string; lastName: string; cedula: string }, // prettier-ignore
  roleCode: string,
  passwordHash: string,
): Promise<string> {
  const user = await prisma.user.upsert({
    where: { email: account.email },
    // The previous clinic using this N is signed out and its second factor
    // cleared, so the next one can sign in.
    update: {
      passwordHash,
      active: true,
      failedAttempts: 0,
      lockedUntil: null,
      mfaEnabledAt: null,
      mfaSecretEncrypted: null,
      mfaPendingSecretEncrypted: null,
      mfaLastStep: null,
      sessionEpoch: { increment: 1 },
    },
    create: {
      email: account.email,
      firstName: account.firstName,
      lastName: account.lastName,
      cedula: account.cedula,
      passwordHash,
    },
    select: { id: true },
  });
  await prisma.backupCode.deleteMany({ where: { userId: user.id } });
  await prisma.refreshToken.deleteMany({ where: { userId: user.id } });
  const role = await prisma.role.findUniqueOrThrow({
    where: { code: roleCode },
  });
  const grant = await prisma.userRoleGrant.findFirst({
    where: { userId: user.id, roleId: role.id, revokedAt: null },
  });
  if (!grant) {
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId: null },
    });
  }
  return user.id;
}

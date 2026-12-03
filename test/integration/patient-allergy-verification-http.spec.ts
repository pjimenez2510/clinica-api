import { Test } from '@nestjs/testing';
import { ThrottlerStorage } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { PrismaClient } from '@prisma/client';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { syncAuthorisation } from '../../prisma/seed-authorisation.mts';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/bootstrap';
import { PASSWORD_HASHING } from '../../src/modules/auth/domain/password-hashing';
import { RolePermissionRegistry } from '../../src/modules/auth/infrastructure/role-permission.registry';
import { enableBigIntSerialisation } from '../../src/shared/bigint-json';
import { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { useDatabase } from './setup/database';
import {
  createEncounter,
  createPatient,
  createPractitioner,
  createSite,
} from './setup/fixtures';
import { closeApp, listenForTests } from './setup/http-server';

/**
 * EN-323 to EN-326 (D-388, D-391) as the browser reaches them: what nursing
 * records stays «sin confirmar» with who said it, the physician confirms it
 * once, and «no se pudo preguntar» is marked once per attention — with a
 * REAL session and the exact `code` of every refusal.
 */
const PASSWORD = 'el caballo come alfalfa';

interface Problem {
  title: string;
  status: number;
  code: string;
  errors?: { field: string; code: string; message: string }[];
}

interface Verification {
  status: 'UNCONFIRMED' | 'CONFIRMED';
  informant: 'PATIENT' | 'COMPANION' | null;
  confirmedBy: { id: string; name: string } | null;
  confirmedAt: string | null;
}

interface AllergyBody {
  id: string;
  verification: Verification;
}

interface SummaryBody {
  allergies: AllergyBody[];
  noKnownAllergies: { verification: Verification } | null;
  allergyInquiry: {
    recordedBy: { id: string; name: string };
    recordedAt: string;
    reason: string | null;
  } | null;
}

describe('alergias sin confirmar y «no se pudo preguntar» por HTTP', () => {
  const db = useDatabase();
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let registry: RolePermissionRegistry;

  let siteId: string;
  let patientId: string;
  let encounterId: string;
  let doctorToken: string;
  let nurseToken: string;

  beforeEach(async () => {
    enableBigIntSerialisation();
    prisma = db();

    if (!app) {
      const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(PrismaService)
        .useValue(prisma)
        .overrideProvider(ThrottlerStorage)
        .useValue({
          increment: () =>
            Promise.resolve({
              totalHits: 1,
              timeToExpire: 1,
              isBlocked: false,
              timeToBlockExpire: 0,
            }),
        })
        .compile();

      app = moduleRef.createNestApplication<NestExpressApplication>({
        bodyParser: false,
      });
      configureApp(app);
      await listenForTests(app);
      registry = app.get(RolePermissionRegistry);
    }

    await syncAuthorisation(prisma);
    registry.invalidate();
    siteId = (await createSite(prisma)).id;
    patientId = (await createPatient(prisma)).id;
    // EN-318. The history is read and written where the patient is cared
    // for: an attention at the site where these accounts hold their grants.
    encounterId = (
      await createEncounter(prisma, {
        siteId,
        practitionerId: (await createPractitioner(prisma)).id,
        patientId,
      })
    ).id;
    doctorToken = await signIn('MEDICO', 'medico@clinica.ec', '1710034065');
    nurseToken = await signIn('ENFERMERIA', 'enfermeria@clinica.ec', '1104637283'); // prettier-ignore
  });

  afterAll(async () => {
    await closeApp(app);
  });

  /** Synthetic cedulas with a computed check digit, never a real person's. */
  async function signIn(roleCode: string, email: string, cedula: string) {
    const user = await prisma.user.create({
      data: {
        email,
        firstName: 'Ana',
        lastName: 'Villacís',
        cedula,
        passwordHash: await argon2.hash(PASSWORD, {
          type: argon2.argon2id,
          memoryCost: PASSWORD_HASHING.memoryCost,
          timeCost: PASSWORD_HASHING.timeCost,
          parallelism: PASSWORD_HASHING.parallelism,
        }),
      },
    });
    await prisma.practitioner.create({ data: { userId: user.id } });
    const role = await prisma.role.findUniqueOrThrow({
      where: { code: roleCode },
    });
    await prisma.userRoleGrant.create({
      data: { userId: user.id, roleId: role.id, siteId },
    });
    const response = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: PASSWORD })
      .expect(200);
    return (response.body as { accessToken: string }).accessToken;
  }

  const post = (path: string, token: string, body?: object) =>
    request(app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body ?? {});
  const get = (path: string, token: string) =>
    request(app.getHttpServer())
      .get(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);

  it('EN-323 enfermería guarda sin confirmar y debe decir quién lo dijo; el médico guarda confirmado', async () => {
    const missing = await post(`/patients/${patientId}/allergies`, nurseToken, {
      substanceText: 'Penicilina',
      criticality: 'HIGH',
    }).expect(422);
    expect((missing.body as Problem).code).toBe('ALLERGY_INFORMANT_REQUIRED');
    expect((missing.body as Problem).errors?.[0]?.field).toBe('informant');

    // Control positivo: con informante entra, sin confirmar.
    const said = await post(`/patients/${patientId}/allergies`, nurseToken, {
      substanceText: 'Penicilina',
      criticality: 'HIGH',
      informant: 'COMPANION',
    }).expect(201);
    expect((said.body as AllergyBody).verification).toMatchObject({
      status: 'UNCONFIRMED',
      informant: 'COMPANION',
      confirmedBy: null,
    });

    const prescribed = await post(
      `/patients/${patientId}/allergies`,
      doctorToken,
      {
        substanceText: 'Látex',
        criticality: 'LOW',
      },
    ).expect(201);
    expect((prescribed.body as AllergyBody).verification.status).toBe('CONFIRMED'); // prettier-ignore
  });

  it('EN-325 el médico confirma una vez; enfermería no puede, y la segunda vez es 409', async () => {
    const said = await post(`/patients/${patientId}/allergies`, nurseToken, {
      substanceText: 'Penicilina',
      criticality: 'HIGH',
      informant: 'PATIENT',
    }).expect(201);
    const id = (said.body as AllergyBody).id;
    const path = `/patients/${patientId}/allergies/${id}/confirm`;

    await post(path, nurseToken).expect(403);
    const confirmed = await post(path, doctorToken).expect(200);
    expect((confirmed.body as AllergyBody).verification).toMatchObject({
      status: 'CONFIRMED',
      informant: 'PATIENT',
    });
    expect((confirmed.body as AllergyBody).verification.confirmedBy).not.toBeNull(); // prettier-ignore
    const again = await post(path, doctorToken).expect(409);
    expect((again.body as Problem).code).toBe('ALLERGY_ALREADY_CONFIRMED');
  });

  it('EN-325 el «sin alergias conocidas» de enfermería queda sin confirmar hasta que el médico lo confirma', async () => {
    // Sin nada en pie, no hay qué confirmar.
    const nothing = await post(
      `/patients/${patientId}/allergies/none-known/confirm`,
      doctorToken,
    ).expect(409);
    expect((nothing.body as Problem).code).toBe(
      'NO_KNOWN_ALLERGIES_NOT_STANDING',
    );

    await post(`/patients/${patientId}/allergies/none-known`, nurseToken, {}).expect(422); // prettier-ignore
    const said = await post(
      `/patients/${patientId}/allergies/none-known`,
      nurseToken,
      { informant: 'PATIENT' },
    ).expect(201);
    expect((said.body as { verification: Verification }).verification.status).toBe('UNCONFIRMED'); // prettier-ignore

    const confirmed = await post(
      `/patients/${patientId}/allergies/none-known/confirm`,
      doctorToken,
    ).expect(200);
    expect((confirmed.body as { verification: Verification }).verification.status).toBe('CONFIRMED'); // prettier-ignore
    const again = await post(
      `/patients/${patientId}/allergies/none-known/confirm`,
      doctorToken,
    ).expect(409);
    expect((again.body as Problem).code).toBe('ALLERGY_ALREADY_CONFIRMED');
  });

  it('EN-326 «no se pudo preguntar» se marca una vez, se lee en el resumen y deja de leerse cuando la ficha responde', async () => {
    const path = `/encounters/${encounterId}/allergy-inquiry/unascertained`;
    const marked = await post(path, nurseToken, {
      reason: 'Llega inconsciente',
    }).expect(201);
    expect(marked.body).toMatchObject({ reason: 'Llega inconsciente' });

    const twice = await post(path, nurseToken, {}).expect(409);
    expect((twice.body as Problem).code).toBe(
      'ALLERGY_INQUIRY_ALREADY_RECORDED',
    );

    const before = await get(`/encounters/${encounterId}/chart-summary`, doctorToken).expect(200); // prettier-ignore
    expect((before.body as SummaryBody).allergyInquiry?.reason).toBe('Llega inconsciente'); // prettier-ignore

    await post(`/patients/${patientId}/allergies`, doctorToken, {
      substanceText: 'Penicilina',
      criticality: 'HIGH',
    }).expect(201);
    const after = await get(`/encounters/${encounterId}/chart-summary`, doctorToken).expect(200); // prettier-ignore
    expect((after.body as SummaryBody).allergyInquiry).toBeNull();
  });

  it('EN-326 no se marca sobre una ficha que ya responde: ALLERGY_STATUS_KNOWN', async () => {
    await post(`/patients/${patientId}/allergies`, nurseToken, {
      substanceText: 'Penicilina',
      criticality: 'HIGH',
      informant: 'PATIENT',
    }).expect(201);

    const known = await post(
      `/encounters/${encounterId}/allergy-inquiry/unascertained`,
      nurseToken,
      {},
    ).expect(409);
    expect((known.body as Problem).code).toBe('ALLERGY_STATUS_KNOWN');
    expect(await prisma.encounterAllergyInquiry.count()).toBe(0);
  });

  it('EN-326 el motivo admite hasta 240 caracteres', async () => {
    const path = `/encounters/${encounterId}/allergy-inquiry/unascertained`;
    const refused = await post(path, nurseToken, { reason: 'x'.repeat(241) }).expect(422); // prettier-ignore
    expect((refused.body as Problem).errors?.[0]?.field).toBe('reason');
    // Control positivo.
    await post(path, nurseToken, { reason: 'x'.repeat(240) }).expect(201);
  });
  it('EN-330 enfermería reactiva una confirmada y vuelve sin confirmar; el médico, confirmada (control); sin quién lo dijo, 422', async () => {
    const recorded = async () => {
      const made = await post(`/patients/${patientId}/allergies`, doctorToken, {
        substanceText: 'Sulfas',
        criticality: 'LOW',
      }).expect(201);
      const id = (made.body as AllergyBody).id;
      await post(`/patients/${patientId}/allergies/${id}/refute`, doctorToken, {}).expect(200); // prettier-ignore
      return id;
    };

    const byNurse = await recorded();
    // Sin informante enviado ni guardado: 422, y sigue descartada.
    const missing = await post(`/patients/${patientId}/allergies/${byNurse}/reactivate`, nurseToken).expect(422); // prettier-ignore
    expect((missing.body as Problem).code).toBe('ALLERGY_INFORMANT_REQUIRED');
    const back = await post(
      `/patients/${patientId}/allergies/${byNurse}/reactivate`,
      nurseToken,
      { informant: 'COMPANION' },
    ).expect(200);
    expect((back.body as AllergyBody).verification).toMatchObject({
      status: 'UNCONFIRMED',
      informant: 'COMPANION',
      confirmedBy: null,
    });

    // Control positivo: el médico la reactiva y queda como estaba.
    const byDoctor = await recorded();
    const kept = await post(`/patients/${patientId}/allergies/${byDoctor}/reactivate`, doctorToken).expect(200); // prettier-ignore
    expect((kept.body as AllergyBody).verification.status).toBe('CONFIRMED');

    // Y la del resumen dice lo mismo que la respuesta.
    const summary = await get(`/encounters/${encounterId}/chart-summary`, doctorToken).expect(200); // prettier-ignore
    const statuses = (summary.body as SummaryBody).allergies.map((each) => [each.id, each.verification.status]); // prettier-ignore
    expect(statuses).toEqual(
      expect.arrayContaining([
        [byNurse, 'UNCONFIRMED'],
        [byDoctor, 'CONFIRMED'],
      ]),
    );
  });
});

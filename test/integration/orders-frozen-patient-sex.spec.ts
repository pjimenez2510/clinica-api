import type { PrismaClient } from '@prisma/client';
import { beforeEach, describe, expect, it } from 'vitest';

import { PrismaDocumentSourceReader } from '../../src/modules/documents/infrastructure/prisma-document-source.reader';
import { PrismaAllergyAbsenceReader } from '../../src/modules/clinical-record/infrastructure/standing-allergy-absence';
import { DiagnosticReportService } from '../../src/modules/orders/application/diagnostic-report.service';
import { PrismaDiagnosticReportRepository } from '../../src/modules/orders/infrastructure/prisma-diagnostic-report.repository';
import { PrismaExamCatalogueRepository } from '../../src/modules/orders/infrastructure/prisma-exam-catalogue.repository';
import { PrismaServiceOrderRepository } from '../../src/modules/orders/infrastructure/prisma-service-order.repository';
import { STALE_DRAFT_AFTER_MS } from '../../src/modules/orders/domain/service-order';
import { PatientMergeService } from '../../src/modules/patients/application/patient-merge.service';
import { PrismaPatientRepository } from '../../src/modules/patients/infrastructure/prisma-patient.repository';
import type { AccessAuditRecorder } from '../../src/shared/audit/access-audit.port';
import type { PrismaService } from '../../src/shared/infrastructure/prisma/prisma.service';

import { aScene, placeIssued } from './orders-fixtures';
import { useDatabase } from './setup/database';
import { revisionNow } from './setup/read-revision';
import { createAccount, createPatient, createUser } from './setup/fixtures';
import { InProcessLiveEventBus } from '../../src/shared/events/live-event-bus';
import type { ScopedRequester } from '../../src/shared/kernel/requester';
import { orderAudit } from './setup/write-audit';

/**
 * ORD-158, ORD-159 (D-163.1): the exam order FREEZES the patient's sex when
 * it is issued, as it froze its diagnoses (ORD-121) and the attention its age
 * (EN-221). Until now the header — screen and PDF — read the chart's sex live,
 * so correcting the chart afterwards changed a paper the laboratory already
 * held. The copy is for the header ONLY: the reference range keeps following
 * the chart (ORD-036; D-171.1, the author's, retired ORD-160), because a
 * corrected sex almost always fixes a registration error.
 *
 * Proved against PostgreSQL: the copy is written by a trigger at the issue,
 * whatever the writer sends, and an issued order does not rewrite it. Every
 * refusal has its positive control beside it: the chart DID change.
 */
const db = useDatabase();
/** ORD-190. A real account: the report records it. */
const TRANSCRIBER_ID = '00000000-0000-4000-8000-0000000000a1';

// ORD-190. The requester's account exists: a report records who transcribed it.
beforeEach(async () => {
  await createAccount(db(), TRANSCRIBER_ID);
});

const silentAudit: AccessAuditRecorder = { record: () => Promise.resolve() };
const requester: ScopedRequester = { userId: TRANSCRIBER_ID, sites: 'all' };
const noopLogger = {
  setContext: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

function adapters(prisma: PrismaClient) {
  const client = prisma as unknown as PrismaService;
  const orders = new PrismaServiceOrderRepository(client);
  return {
    orders,
    reports: new DiagnosticReportService(
      new PrismaDiagnosticReportRepository(client),
      orders,
      new PrismaExamCatalogueRepository(client),
      silentAudit,
      noopLogger as never,
      new InProcessLiveEventBus(),
    ),
    documents: new PrismaDocumentSourceReader(
      client,
      'http://localhost/verificar',
      new PrismaAllergyAbsenceReader(client),
    ),
  };
}

/** A woman's attention and a draft order for the complete blood count. */
async function aDraftOrder(prisma: PrismaClient) {
  const scene = await aScene(prisma, { sex: 'FEMALE' });
  const draft = await adapters(prisma).orders.compose({
    audit: orderAudit('CREATE'),
    encounterId: scene.encounter.id,
    category: 'LABORATORY',
    priority: 'ROUTINE',
    lines: [{ serviceId: scene.bh.id }],
    sites: 'all',
  });
  return { scene, draft };
}

const frozenSexOf = async (prisma: PrismaClient, orderId: string) =>
  (
    await prisma.$queryRaw<{ patient_sex: string | null }[]>`
      SELECT patient_sex::text FROM service_order WHERE id = ${orderId}::uuid`
  )[0]?.patient_sex;

/** The chart is corrected after the issue: a woman recorded, a man in fact. */
const correctChartToMale = (prisma: PrismaClient, patientId: string) =>
  prisma.patient.update({ where: { id: patientId }, data: { sex: 'MALE' } });

describe('ORD-158 la orden congela el sexo de la ficha al emitirse', () => {
  it('ORD-158 el borrador no lo tiene; emitida, la BASE copia el de la ficha y no deja reescribirlo', async () => {
    const prisma = db();
    const { draft } = await aDraftOrder(prisma);

    expect(await frozenSexOf(prisma, draft.id)).toBeNull();
    await adapters(prisma).orders.issue({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      revision: await revisionNow(prisma, 'service_order', draft.id),
      sites: 'all',
    });
    expect(await frozenSexOf(prisma, draft.id)).toBe('FEMALE');

    await expect(
      prisma.$executeRaw`UPDATE service_order SET patient_sex = 'MALE' WHERE id = ${draft.id}::uuid`,
    ).rejects.toThrow(/service_order_frozen_once_issued/);
    expect(await frozenSexOf(prisma, draft.id)).toBe('FEMALE');
  });

  it('ORD-158 lo que mande quien emite no cuenta: la BASE escribe el sexo de la ficha', async () => {
    const prisma = db();
    const { draft } = await aDraftOrder(prisma);

    await prisma.$executeRaw`
      UPDATE service_order SET status = 'ISSUED', patient_sex = 'MALE'
       WHERE id = ${draft.id}::uuid`;

    expect(await frozenSexOf(prisma, draft.id)).toBe('FEMALE');
  });

  it('ORD-158 una orden insertada ya emitida —una importación, un psql— también toma el sexo de la ficha y no el que trae', async () => {
    const prisma = db();
    const scene = await aScene(prisma, { sex: 'FEMALE' });

    const [row] = await prisma.$queryRaw<{ id: string }[]>`
      INSERT INTO service_order
        (encounter_id, site_id, ordered_by_id, category, status, patient_sex, diagnoses, updated_at)
      VALUES (${scene.encounter.id}::uuid, ${scene.site.id}::uuid,
              ${scene.practitioner.id}::uuid, 'LABORATORY', 'ISSUED', 'MALE',
              '[]'::jsonb, ${new Date()})
      RETURNING id`;

    expect(await frozenSexOf(prisma, row!.id)).toBe('FEMALE');
  });

  it('ORD-158 un borrador no puede llevarlo, ni uno descartado', async () => {
    const prisma = db();
    const { scene, draft } = await aDraftOrder(prisma);

    await expect(
      prisma.$executeRaw`UPDATE service_order SET patient_sex = 'FEMALE' WHERE id = ${draft.id}::uuid`,
    ).rejects.toThrow(/service_order_patient_sex_frozen_when_issued/);

    const user = await createUser(prisma);
    await adapters(prisma).orders.discard({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      sites: 'all',
      userId: user.id,
    });
    expect(await frozenSexOf(prisma, draft.id)).toBeNull();
    await expect(
      prisma.$executeRaw`UPDATE service_order SET patient_sex = 'FEMALE' WHERE id = ${draft.id}::uuid`,
    ).rejects.toThrow(
      /service_order_frozen_once_issued|service_order_patient_sex_frozen_when_issued/,
    );
    // Positive control: the chart has a sex the trigger could have copied.
    const chart = await prisma.patient.findUniqueOrThrow({
      where: { id: scene.patient.id },
    });
    expect(chart.sex).toBe('FEMALE');
  });

  it('ORD-158 corregir la ficha después de emitir no cambia la orden; la que se emite después lleva el nuevo', async () => {
    const prisma = db();
    const { scene, draft } = await aDraftOrder(prisma);
    const { orders } = adapters(prisma);
    await orders.issue({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      revision: await revisionNow(prisma, 'service_order', draft.id),
      sites: 'all',
    });

    await correctChartToMale(prisma, scene.patient.id);

    expect(await frozenSexOf(prisma, draft.id)).toBe('FEMALE');
    const later = await placeIssued(orders, {
      encounterId: scene.encounter.id,
      category: 'LABORATORY',
      priority: 'ROUTINE',
      lines: [{ serviceId: scene.bh.id }],
      sites: 'all',
    });
    expect(await frozenSexOf(prisma, later.id)).toBe('MALE');
  });
});

describe('ORD-159 la cabecera de la orden dice el sexo congelado', () => {
  it('ORD-159 el PDF de la orden, generado de nuevo tras corregir la ficha, dice el sexo del día de la emisión', async () => {
    const prisma = db();
    const { scene, draft } = await aDraftOrder(prisma);
    const { orders, documents } = adapters(prisma);
    await orders.issue({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      revision: await revisionNow(prisma, 'service_order', draft.id),
      sites: 'all',
    });
    await correctChartToMale(prisma, scene.patient.id);

    const subject = await documents.findSubject({
      kind: 'SERVICE_ORDER',
      subjectId: draft.id,
      sites: 'all',
    });

    expect(subject?.kind === 'SERVICE_ORDER' && subject.data.patientSex).toBe(
      'FEMALE',
    );
  });

  it('ORD-159 la orden leída por la API trae el sexo congelado, y el borrador ninguno', async () => {
    const prisma = db();
    const { scene, draft } = await aDraftOrder(prisma);
    const { orders } = adapters(prisma);
    expect(draft.patientSex).toBeNull();

    await orders.issue({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      revision: await revisionNow(prisma, 'service_order', draft.id),
      sites: 'all',
    });
    await correctChartToMale(prisma, scene.patient.id);

    const issued = await orders.byId({ orderId: draft.id, sites: 'all' });
    expect(issued?.patientSex).toBe('FEMALE');
  });
});

describe('ORD-036 el rango sigue el sexo de la ficha, no el que la orden congeló para su cabecera (D-171.1)', () => {
  it('ORD-036 ORD-158 una hemoglobina de 12,5 en una orden que congeló «mujer» se clasifica con el rango del hombre cuando la ficha se corrigió a hombre', async () => {
    const prisma = db();
    const { scene, draft } = await aDraftOrder(prisma);
    const { orders, reports } = adapters(prisma);
    await orders.issue({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      revision: await revisionNow(prisma, 'service_order', draft.id),
      sites: 'all',
    });
    const second = await placeIssued(orders, {
      encounterId: scene.encounter.id,
      category: 'LABORATORY',
      priority: 'ROUTINE',
      lines: [{ serviceId: scene.bh.id }],
      sites: 'all',
    });

    // Positive control: with the chart still a woman's, the woman's range.
    const before = await reports.register(
      {
        orderId: draft.id,
        performedById: null,
        issuedAt: new Date(),
        results: [{ analyteDefinitionId: scene.hb.id, valueNumeric: 12.5 }],
      },
      requester,
    );
    expect(before.results[0]).toMatchObject({
      abnormalFlag: 'NORMAL',
      referenceLow: 12,
    });

    await correctChartToMale(prisma, scene.patient.id);
    // The order issued before the correction still froze «mujer» (ORD-158)…
    expect(await frozenSexOf(prisma, second.id)).toBe('FEMALE');

    // …and its result is judged with the chart's sex, the man's range.
    const after = await reports.register(
      {
        orderId: second.id,
        performedById: null,
        issuedAt: new Date(),
        results: [{ analyteDefinitionId: scene.hb.id, valueNumeric: 12.5 }],
      },
      requester,
    );
    expect(after.results[0]).toMatchObject({
      abnormalFlag: 'LOW',
      referenceLow: 13,
    });
  });
});

describe('ORD-161 la orden nombra la ficha vigente al emitirse, con su sexo, y no la cambia después (D-169.2 i, D-171.3)', () => {
  const mergesOf = (prisma: PrismaClient) =>
    new PatientMergeService(
      new PrismaPatientRepository(prisma as unknown as PrismaService),
      noopLogger as never,
      { recordMany: () => Promise.resolve() },
    );

  /**
   * A duplicate registered «mujer» by mistake, without a document, with its
   * attention open and an order issued before the merge; the real chart of the
   * same man; and the merge and its undoing, the real ones.
   */
  async function aMergedScene(prisma: PrismaClient) {
    const { scene, draft } = await aDraftOrder(prisma);
    await prisma.patient.update({
      where: { id: scene.patient.id },
      data: { familyName: 'Pilco', givenName: 'Rosa' },
    });
    const { orders, documents } = adapters(prisma);
    const beforeMerge = await orders.issue({
      audit: orderAudit('UPDATE'),
      orderId: draft.id,
      revision: await revisionNow(prisma, 'service_order', draft.id),
      sites: 'all',
    });
    const survivor = await createPatient(prisma, { sex: 'MALE' });
    await prisma.patient.update({
      where: { id: survivor.id },
      data: { familyName: 'Guamán', givenName: 'Mario' },
    });
    const desk = { userId: (await createUser(prisma)).id };
    const merges = mergesOf(prisma);
    const printed = async (orderId: string) => {
      const subject = await documents.findSubject({
        kind: 'SERVICE_ORDER',
        subjectId: orderId,
        sites: 'all',
      });
      if (subject?.kind !== 'SERVICE_ORDER') throw new Error('no order');
      return {
        name: subject.data.patient.fullName,
        mrn: subject.data.patient.mrn,
        sex: subject.data.patientSex,
      };
    };
    return {
      scene,
      survivor,
      beforeMerge,
      printed,
      merge: () =>
        merges.merge(
          { sourcePatientId: scene.patient.id, targetPatientId: survivor.id },
          desk,
        ),
      undo: () => merges.undo({ sourcePatientId: scene.patient.id }, desk),
      issueAnother: () =>
        placeIssued(orders, {
          encounterId: scene.encounter.id,
          category: 'LABORATORY',
          priority: 'ROUTINE',
          lines: [{ serviceId: scene.bh.id }],
          sites: 'all',
        }),
    };
  }

  it('ORD-161 la emitida tras unificar nombra a la vigente con su sexo; la de antes sigue nombrando a su ficha con el suyo', async () => {
    const prisma = db();
    const scene = await aMergedScene(prisma);
    const own = {
      name: 'Pilco Rosa',
      mrn: scene.scene.patient.mrn,
      sex: 'FEMALE',
    };
    // Control positivo: sin unificar, la ficha de la atención.
    expect(await scene.printed(scene.beforeMerge.id)).toEqual(own);

    await scene.merge();
    const after = await scene.issueAnother();
    expect(await scene.printed(after.id)).toEqual({
      name: 'Guamán Mario',
      mrn: scene.survivor.mrn,
      sex: 'MALE',
    });
    // Un solo papel, una sola ficha: la de antes no pasa a decir el nombre de
    // la vigente sobre el sexo de la duplicada.
    expect(await scene.printed(scene.beforeMerge.id)).toEqual(own);
  });

  it('ORD-161 deshecha la unificación, la orden emitida mientras duró sigue nombrando a la ficha y el sexo con que se emitió', async () => {
    const prisma = db();
    const scene = await aMergedScene(prisma);
    await scene.merge();
    const during = await scene.issueAnother();
    const asIssued = {
      name: 'Guamán Mario',
      mrn: scene.survivor.mrn,
      sex: 'MALE',
    };
    // Control positivo: unificada, la vigente.
    expect(await scene.printed(during.id)).toEqual(asIssued);

    await scene.undo();
    expect(await scene.printed(during.id)).toEqual(asIssued);
    await expect(
      prisma.$executeRaw`UPDATE service_order SET chart_of_record_id = ${scene.scene.patient.id}::uuid WHERE id = ${during.id}::uuid`,
    ).rejects.toThrow(/service_order_frozen_once_issued/);
  });

  it('ORD-161 un borrador no puede nombrar una ficha: la base lo rechaza', async () => {
    const prisma = db();
    const { scene, draft } = await aDraftOrder(prisma);
    // Control positivo: el borrador se edita por el mismo camino.
    await prisma.$executeRaw`UPDATE service_order SET clinical_note_text = 'Ayuno de 8 horas' WHERE id = ${draft.id}::uuid`;
    await expect(
      prisma.$executeRaw`UPDATE service_order SET chart_of_record_id = ${scene.patient.id}::uuid WHERE id = ${draft.id}::uuid`,
    ).rejects.toThrow(/service_order_chart_of_record_when_issued/);
  });

  it('ORD-176 mientras dura la unificación, el resultado de esa atención se clasifica con el sexo de la vigente; deshecha, con el de su ficha', async () => {
    const prisma = db();
    const scene = await aMergedScene(prisma);
    const hb = (orderId: string) =>
      adapters(prisma).reports.register(
        {
          orderId,
          performedById: null,
          issuedAt: new Date(),
          results: [
            { analyteDefinitionId: scene.scene.hb.id, valueNumeric: 12.5 },
          ],
        },
        requester,
      );
    await scene.merge();
    const during = await scene.issueAnother();

    // D-171 §3: la duplicada se registró «mujer»; la vigente es un hombre, y
    // 12,5 g/dL en un hombre es baja.
    expect((await hb(during.id)).results[0]).toMatchObject({
      abnormalFlag: 'LOW',
      referenceLow: 13,
    });

    // Control positivo: deshecha la unificación, vuelve el sexo de su ficha.
    await scene.undo();
    const after = await scene.issueAnother();
    expect((await hb(after.id)).results[0]).toMatchObject({
      abnormalFlag: 'NORMAL',
      referenceLow: 12,
    });
  });

  it('PA-082 la historia dice qué valores suyos están clasificados con otro sexo por su rango, también corregida la vigente y después de deshacer', async () => {
    const prisma = db();
    const scene = await aMergedScene(prisma);
    const { orders, reports } = adapters(prisma);
    const register = (
      orderId: string,
      analyteDefinitionId: string,
      value: number,
    ) =>
      // prettier-ignore
      reports.register(
        { orderId, performedById: null, issuedAt: new Date(), results: [{ analyteDefinitionId, valueNumeric: value }] }, // prettier-ignore
        requester,
      );
    // Control positivo: lo registrado ANTES de unificar es de su propio sexo.
    const before = await register(scene.beforeMerge.id, scene.scene.hb.id, 12.5); // prettier-ignore
    await scene.merge();
    const during = await scene.issueAnother();
    const hb = await register(during.id, scene.scene.hb.id, 12.5);
    // Corregida durante la unificación: sólo la versión vigente cuenta (m1).
    const fixed = await reports.correct(
      { reportId: hb.id, performedById: null, issuedAt: new Date(), results: [{ analyteDefinitionId: scene.scene.hb.id, valueNumeric: 12.6 }] }, // prettier-ignore
      requester,
    );
    // La glucosa no tiene rangos por sexo: no cambió nada (M2).
    const glucoseOrder = await placeIssued(orders, { encounterId: scene.scene.encounter.id, category: 'LABORATORY', priority: 'ROUTINE', lines: [{ serviceId: scene.scene.glucose.id }], sites: 'all' }); // prettier-ignore
    await register(glucoseOrder.id, scene.scene.glu.id, 92);
    // La vigente se corrige a mujer durante la unificación (G2): lo ya
    // clasificado como hombre sigue estándolo.
    await prisma.patient.update({ where: { id: scene.survivor.id }, data: { sex: 'FEMALE' } }); // prettier-ignore

    const desk = { userId: (await createUser(prisma)).id };
    const trail: { action: string; resourceType: string; resourceId: string }[] = []; // prettier-ignore
    const reading = new PatientMergeService(
      new PrismaPatientRepository(prisma as unknown as PrismaService),
      noopLogger as never,
      { recordMany: (entries) => { trail.push(...entries); return Promise.resolve(); } }, // prettier-ignore
    );
    const read = () => reading.classifiedWhileMerged(scene.scene.patient.id, desk, 'all'); // prettier-ignore

    const merged = await read();
    expect(merged).toMatchObject({ chartSex: 'FEMALE', hiddenCount: 0 });
    expect(merged.items).toEqual([
      expect.objectContaining({ resultId: fixed.results[0]!.id, orderId: during.id, analyteDisplay: 'Hemoglobina', valueNumeric: 12.6, classifiedSex: 'MALE', abnormalFlag: 'LOW' }), // prettier-ignore
    ]);
    expect(merged.items.map((item) => item.resultId)).not.toContain(before.results[0]!.id); // prettier-ignore
    // La lectura deja su fila por orden, como la lectura de sus informes.
    expect(trail).toEqual([expect.objectContaining({ action: 'READ', resourceType: 'diagnostic_report', resourceId: during.id })]); // prettier-ignore

    // Deshecha la unificación, sigue ahí (G1): esos valores siguen mal.
    await scene.undo();
    expect((await read()).items.map((item) => item.resultId)).toEqual([fixed.results[0]!.id]); // prettier-ignore

    // M3: lo de una sede que quien lee no ve, sólo se cuenta.
    const elsewhere = await reading.classifiedWhileMerged(scene.scene.patient.id, desk, [crypto.randomUUID()]); // prettier-ignore
    expect(elsewhere).toMatchObject({ items: [], hiddenCount: 1 });
  });

  it('ORD-161 ORD-026 la cola de pendientes nombra la misma ficha que el papel', async () => {
    const prisma = db();
    const scene = await aMergedScene(prisma);
    await scene.merge();
    const after = await scene.issueAnother();
    const names = async () =>
      new Map(
        (
          await adapters(prisma).orders.pending({
            sites: 'all',
            chartId: scene.survivor.id,
            includePatientName: true,
            now: new Date(),
            limit: 50,
          })
        ).map((entry) => [entry.orderId, entry.patientName]),
      );

    const byOrder = await names();
    // Control positivo: la de antes de unificar, con el nombre de su ficha.
    expect(byOrder.get(scene.beforeMerge.id)).toBe('Rosa Pilco');
    expect(byOrder.get(after.id)).toBe('Mario Guamán');
  });

  it('ORD-161 un borrador olvidado en esa atención nombra a la vigente', async () => {
    const prisma = db();
    const scene = await aMergedScene(prisma);
    const { orders } = adapters(prisma);
    const draft = await orders.compose({
      audit: orderAudit('CREATE'),
      encounterId: scene.scene.encounter.id,
      category: 'LABORATORY',
      priority: 'ROUTINE',
      lines: [{ serviceId: scene.scene.bh.id }],
      sites: 'all',
    });
    const nameOfDraft = async () =>
      (
        await orders.staleDrafts({
          userId: scene.scene.practitioner.userId,
          sites: 'all',
          // A day after its last edit, the open attention's draft is «olvidado».
          now: new Date(Date.now() + STALE_DRAFT_AFTER_MS + 60_000),
        })
      ).find((entry) => entry.orderId === draft.id)?.patientName;

    // Control positivo: sin unificar, la ficha de la atención.
    expect(await nameOfDraft()).toBe('Rosa Pilco');
    await scene.merge();
    expect(await nameOfDraft()).toBe('Mario Guamán');
  });
});

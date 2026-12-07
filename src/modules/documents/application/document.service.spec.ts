import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, it } from 'vitest';

import { DocumentIdentityService } from './document-identity.service';
import { DocumentService } from './document.service';
import {
  ClinicalRecordCopyNotAvailableError,
  DocumentRenderNotFoundError,
  DocumentSubjectNotFoundError,
  DocumentSubjectNotIssuableError,
  DocumentTemplateNotPublishedError,
  EncounterSummaryNotAvailableError,
  OrderResultsNotAvailableError,
  OwnSealProfileRequiredError,
} from '../domain/document.errors';
import { sampleSubject } from '../domain/document-samples';
import { CLINICAL_DOCUMENT_KINDS } from '../domain/document-kind';
import type { DocumentKind } from '../domain/document-kind';
import type { StoredImage, StoredImageSummary } from '../domain/document-image';
import type { DetachOutcome } from '../../../shared/contracts/identity-images.port';
import type {
  ClinicalRecordCopyLookup,
  DocumentContext,
  DocumentSourceReader,
  DocumentSubject,
  SubjectQuery,
} from '../domain/document-source';
import type {
  DocumentMetadata,
  DocumentRenderer,
  ImageNormaliser,
  LayoutImages,
} from '../domain/document-rendering.port';
import type { DocumentTemplate } from '../domain/document-template';
import type {
  DisclosureRecord,
  DocumentRenderSummary,
  DocumentRepository,
  NewDocumentImage,
  NewDocumentRender,
  NewDocumentTemplate,
  RenderQuery,
  StoredDocument,
} from '../domain/document.repository';
import type { DocumentLayout } from '../domain/page-layout';
import type { ScopedRequester } from '../../../shared/kernel/requester';
import type { PractitionerSigningService } from './practitioner-signing.service';
import {
  ElectronicSignatureNotAvailableError,
  ElectronicSignaturePasswordInvalidError,
  ElectronicSignatureUnavailableError,
} from '../domain/practitioner-signing.errors';
import type { SignatureBox } from '../domain/document-rendering.port';

/**
 * The use cases, exercised with in-memory doubles.
 *
 * WHAT IS DELIBERATELY NOT TESTED HERE: the immutability of the artefact. That
 * is a guarantee of the DATABASE, and a double that refuses an `update` only
 * proves the double refuses it. It lives in
 * `test/integration/documents-immutable.spec.ts`, where the attempt goes in by
 * raw SQL underneath every layer this file exercises.
 */

const template: DocumentTemplate = {
  id: 'template-1',
  kind: 'PRESCRIPTION',
  version: 2,
  accentColour: '#1f6f8b',
  footerText: null,
  headerFields: [],
  showEstablishmentRuc: false,
  showEstablishmentAddress: false,
  showEstablishmentPhone: false,
  publishedAt: new Date('2026-08-01T00:00:00Z'),
};

const context: DocumentContext = {
  siteName: 'Sede Centro',
  city: 'Quito',
  siteLine: null,
  verificationBaseUrl: 'https://clinica.example/verificar',
  establishment: {
    name: 'Centro de Especialidades Bahía',
    ruc: '0993123456001',
    addressLine: null,
    headOfficeAddress: null,
    phone: null,
    logo: null,
    keepsAccounting: false,
    specialTaxpayerResolution: null,
    withholdingAgentResolution: null,
    rimpeRegime: 'NONE',
    tradeName: null,
    email: null,
    operatingPermit: null,
  },
};

const prescriptionSubject = (status = 'ACTIVE'): DocumentSubject => ({
  kind: 'PRESCRIPTION',
  data: {
    subjectId: 'prescription-1',
    siteId: 'site-1',
    status,
    issuedAt: status === 'DRAFT' ? null : new Date('2026-08-21T01:00:00Z'),
    city: 'Guayaquil',
    verificationCode: 'RX-1',
    sequenceNumber: 1,
    warningSigns: 'Fiebre alta',
    nonPharmacologicalAdvice: 'Reposo',
    patient: {
      fullName: 'Guamán Andrade María José',
      identifier: '1710034065',
      mrn: 'HC0000000801',
      ageYears: 34,
      ageMonths: 2,
    },
    diagnoses: [],
    allergies: [],
    noKnownAllergies: null,
    prescriber: {
      fullName: 'Cedeño Rosa',
      acessRegistration: 'ACESS-1',
      mspCode: null,
      contactPhone: null,
      seal: null,
    },
    lines: [],
  },
});

const rideSubject = (): DocumentSubject => ({
  kind: 'INVOICE_RIDE',
  data: {
    subjectId: 'invoice-1',
    siteId: 'site-1',
    documentNumber: '001-001-000000001',
    accessKey: null,
    status: 'ISSUED',
    issuedAt: new Date('2026-08-21T01:00:00Z'),
    authorisedAt: null,
    buyerIdentificationType: '05',
    buyerIdentification: '1710034065',
    buyerName: 'Guamán Andrade María José',
    buyerEmail: null,
    buyerAddress: null,
    paymentMethod: '01',
    patient: null,
    attendedOn: null,
    lines: [],
    subtotalTaxed: '0.00',
    subtotalUntaxed: '0.00',
    discountTotal: '0.00',
    taxTotal: '0.00',
    total: '0.00',
  },
});

const creditNoteSubject = (status = 'ISSUED'): DocumentSubject => ({
  kind: 'CREDIT_NOTE_RIDE',
  data: {
    subjectId: 'credit-note-1',
    siteId: 'site-1',
    documentNumber: '001-001-000000002',
    accessKey: null,
    status,
    issuedAt: new Date(),
    authorisedAt: null,
    buyerIdentificationType: '05',
    buyerIdentification: '1710034065',
    buyerName: 'Guamán Andrade María José',
    buyerEmail: null,
    reason: 'Error en los datos del receptor',
    modifiedDocument: { number: '001-001-000000001', issuedAt: new Date() },
    lines: [],
    subtotalTaxed: '0.00',
    subtotalUntaxed: '0.00',
    discountTotal: '0.00',
    taxTotal: '0.00',
    total: '0.00',
  },
});

class FakeRepository implements DocumentRepository {
  readonly renders: (DocumentRenderSummary & { content: Buffer })[] = [];
  readonly disclosures: DisclosureRecord[] = [];
  readonly images: StoredImageSummary[] = [];
  templates: DocumentTemplate[] = [template];
  logoOf = new Map<string, string>();
  /** Practitioner id → seal image id. */
  sealOf = new Map<string, string>();
  /** DOC-148. Account → its active practitioner profile. */
  practitionerOfUser = new Map<string, string>();
  attachSucceeds = true;

  saveRender(
    render: NewDocumentRender,
    disclosure: DisclosureRecord | null,
  ): Promise<DocumentRenderSummary> {
    const stored = {
      id: `render-${this.renders.length + 1}`,
      kind: render.kind,
      subjectId: render.subjectId,
      siteId: render.siteId,
      byteSize: render.content.byteLength,
      sha256: render.sha256,
      mimeType: 'application/pdf',
      pdfProfile: 'PDF/A-1b',
      templateVersion: render.templateVersion,
      issuedAt: new Date('2026-08-21T02:00:00Z'),
      issuedById: render.issuedById,
      supersedesId: render.supersedesId,
      supersedeReason: render.supersedeReason,
      signature:
        render.signature === null
          ? null
          : {
              level: render.signature.level,
              timestamp: render.signature.timestamp,
              holderName: 'TITULAR DEL CERTIFICADO',
            },
      content: render.content,
    };
    this.renders.push(stored);
    if (disclosure !== null) this.disclosures.push(disclosure);
    return Promise.resolve(stored);
  }

  findRenderSummary(query: RenderQuery): Promise<DocumentRenderSummary | null> {
    return Promise.resolve(
      this.renders.find((render) => render.id === query.renderId) ?? null,
    );
  }

  findRenderContent(
    query: RenderQuery,
    disclosure: DisclosureRecord | null,
  ): Promise<StoredDocument | null> {
    const found =
      this.renders.find((render) => render.id === query.renderId) ?? null;
    if (found === null) return Promise.resolve(null);
    if (
      disclosure !== null &&
      (CLINICAL_DOCUMENT_KINDS as readonly DocumentKind[]).includes(found.kind)
    ) {
      this.disclosures.push({ ...disclosure, resourceId: found.id });
    }
    return Promise.resolve(found);
  }

  recordDisclosure(disclosure: DisclosureRecord): Promise<void> {
    this.disclosures.push(disclosure);
    return Promise.resolve();
  }

  /** DOC-119. All or nothing: a failing trail writes no row and throws. */
  failTrail = false;
  recordDisclosures(disclosures: readonly DisclosureRecord[]): Promise<void> {
    if (this.failTrail) return Promise.reject(new Error('trail refused'));
    this.disclosures.push(...disclosures);
    return Promise.resolve();
  }

  listRendersOfSubject(
    subjectId: string,
    kind: DocumentKind,
  ): Promise<readonly DocumentRenderSummary[]> {
    return Promise.resolve(
      this.renders.filter(
        (render) => render.subjectId === subjectId && render.kind === kind,
      ),
    );
  }

  findCurrentTemplate(kind: DocumentKind): Promise<DocumentTemplate | null> {
    const candidates = this.templates.filter((one) => one.kind === kind);
    if (candidates.length === 0) return Promise.resolve(null);
    return Promise.resolve(
      candidates.reduce((best, one) =>
        one.version > best.version ? one : best,
      ),
    );
  }

  listTemplates(): Promise<readonly DocumentTemplate[]> {
    return Promise.resolve(this.templates);
  }

  async publishTemplate(
    published: NewDocumentTemplate,
  ): Promise<DocumentTemplate> {
    const current = await this.findCurrentTemplate(published.kind);
    const created: DocumentTemplate = {
      ...published,
      id: `template-${this.templates.length + 1}`,
      version: (current?.version ?? 0) + 1,
      publishedAt: new Date(),
    };
    this.templates = [...this.templates, created];
    return created;
  }

  async publishTemplates(
    published: readonly NewDocumentTemplate[],
  ): Promise<DocumentTemplate[]> {
    const created: DocumentTemplate[] = [];
    for (const one of published) created.push(await this.publishTemplate(one));
    return created;
  }

  readonly savedImages: NewDocumentImage[] = [];

  saveImage(image: NewDocumentImage): Promise<StoredImageSummary> {
    this.savedImages.push(image);
    const stored: StoredImageSummary = {
      id: `image-${this.images.length + 1}`,
      mimeType: image.mimeType as 'image/png',
      byteSize: image.bytes.byteLength,
      sha256: image.sha256,
      width: image.width,
      height: image.height,
    };
    this.images.push(stored);
    return Promise.resolve(stored);
  }

  findEstablishmentLogo(): Promise<StoredImage | null> {
    return Promise.resolve(null);
  }

  findPractitionerSeal(): Promise<StoredImage | null> {
    return Promise.resolve(null);
  }

  /** `EstablishmentLogo`, organization's port, played by the same fake. */
  attachLogo(establishmentId: string, imageId: string): Promise<boolean> {
    if (!this.attachSucceeds) return Promise.resolve(false);
    this.logoOf.set(establishmentId, imageId);
    return Promise.resolve(true);
  }

  /** `PractitionerSeal`, staff's port, played by the same fake. */
  activePractitionerOf(userId: string): Promise<string | null> {
    return Promise.resolve(this.practitionerOfUser.get(userId) ?? null);
  }

  practitionerExists(): Promise<boolean> {
    return Promise.resolve(this.attachSucceeds);
  }

  attachSeal(practitionerId: string, imageId: string): Promise<boolean> {
    if (!this.attachSucceeds) return Promise.resolve(false);
    this.sealOf.set(practitionerId, imageId);
    return Promise.resolve(true);
  }

  /** DOC-134. `not-found` plays a missing establishment, like `attachLogo`. */
  detachLogo(establishmentId: string): Promise<DetachOutcome> {
    if (!this.attachSucceeds) return Promise.resolve('not-found');
    return Promise.resolve(
      this.logoOf.delete(establishmentId) ? 'detached' : 'nothing-attached',
    );
  }

  /** DOC-133. As `detachLogo`, for a practitioner's seal. */
  detachSeal(practitionerId: string): Promise<DetachOutcome> {
    if (!this.attachSucceeds) return Promise.resolve('not-found');
    return Promise.resolve(
      this.sealOf.delete(practitionerId) ? 'detached' : 'nothing-attached',
    );
  }
}

class FakeSources implements DocumentSourceReader {
  subject: DocumentSubject | null = prescriptionSubject();
  context: DocumentContext | null = context;
  readonly queries: SubjectQuery[] = [];

  findSubject(query: SubjectQuery): Promise<DocumentSubject | null> {
    this.queries.push(query);
    if (this.subject === null) return Promise.resolve(null);
    return Promise.resolve(
      this.subject.kind === query.kind ? this.subject : null,
    );
  }

  readonly contextSites: string[] = [];
  defaultSite: string | null = 'site-1';

  contextForSite(siteId: string): Promise<DocumentContext | null> {
    this.contextSites.push(siteId);
    return Promise.resolve(this.context);
  }

  firstActiveSiteId(): Promise<string | null> {
    return Promise.resolve(this.defaultSite);
  }

  findForVerification(): Promise<null> {
    return Promise.resolve(null);
  }

  copy: ClinicalRecordCopyLookup = { status: 'missing' };
  freezeClinicalRecordCopy(): Promise<null> {
    return Promise.resolve(null);
  }

  findClinicalRecordCopy(): Promise<ClinicalRecordCopyLookup> {
    return Promise.resolve(this.copy);
  }
}

class RecordingRenderer implements DocumentRenderer {
  readonly calls: { layout: DocumentLayout; metadata: DocumentMetadata }[] = [];

  render(
    layout: DocumentLayout,
    _images: LayoutImages,
    metadata: DocumentMetadata,
  ): Promise<Buffer> {
    this.calls.push({ layout, metadata });
    return Promise.resolve(
      Buffer.from(`pdf:${layout.frame.title}:${this.calls.length}`),
    );
  }

  async renderForSignature(
    layout: DocumentLayout,
    images: LayoutImages,
    metadata: DocumentMetadata,
  ) {
    return {
      content: await this.render(layout, images, metadata),
      signatureBox: { page: 0, x1: 400, y1: 260, x2: 550, y2: 320 },
    };
  }

  pageCountOf(): number {
    return this.pages;
  }

  pages = 1;
}

class FakeNormaliser implements ImageNormaliser {
  normalise(bytes: Buffer) {
    // The point of the double: what comes out is NEVER what went in.
    return Promise.resolve({
      mimeType: 'image/png' as const,
      bytes: Buffer.concat([Buffer.from('reencoded:'), bytes]),
      width: 100,
      height: 40,
    });
  }
}

const requester: ScopedRequester = { userId: 'user-1', sites: 'all' };

/** `PractitionerSigningService` as `DocumentService` uses it: grant, then sign. */
class FakeSigning {
  refuse: Error | null = null;
  failSigning: Error | null = null;
  /** What a misbehaving clinica-ai would return instead of an incremental update. */
  replaceWith: Buffer | null = null;
  readonly signed: { pdf: Buffer; box: SignatureBox; password: string; place: { reason: string; location: string | null } }[] = []; // prettier-ignore

  grant() {
    if (this.refuse) return Promise.reject(this.refuse);
    return Promise.resolve({
      certificate: { id: 'certificate-of-the-doctor' },
    });
  }

  sign(
    _grant: unknown,
    pdf: Buffer,
    box: SignatureBox,
    password: string,
    place: { reason: string; location: string | null },
  ) {
    if (this.failSigning) return Promise.reject(this.failSigning);
    this.signed.push({ pdf, box, password, place });
    return Promise.resolve({
      content: this.replaceWith ?? Buffer.concat([pdf, Buffer.from(':signed')]),
      level: 'PAdES-B-LT' as const,
      timestamp: new Date(0),
      tsa: 'http://tsa.prueba.invalid',
    });
  }
}

let repository: FakeRepository;
let sources: FakeSources;
let signing: FakeSigning;
let renderer: RecordingRenderer;
let service: DocumentService;

beforeEach(() => {
  repository = new FakeRepository();
  sources = new FakeSources();
  renderer = new RecordingRenderer();
  signing = new FakeSigning();
  service = new DocumentService(
    repository,
    sources,
    renderer,
    signing as unknown as PractitionerSigningService,
  );
});

describe('DOC-001 el borrador no archiva nada', () => {
  it('DOC-001 devuelve los bytes y no escribe ninguna fila', async () => {
    const draft = await service.draft(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );

    expect(draft.mimeType).toBe('application/pdf');
    expect(draft.content.byteLength).toBeGreaterThan(0);
    // A draft is not a document: filing every preview would fill the archive
    // with files nobody emitted and make «¿qué documentos existen de esta
    // receta?» — the ACESS art. 9 question — unanswerable.
    expect(repository.renders).toHaveLength(0);
  });

  it('DOC-091 el borrador SÍ deja fila de bitácora', async () => {
    // It is the same file. Auditing only the filed copy would leave the
    // cheapest way of taking a chart out of the building unrecorded.
    await service.draft(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    expect(repository.disclosures).toEqual([
      { userId: 'user-1', resourceId: 'prescription-1', action: 'PRINT' },
    ]);
  });

  it('DOC-014 el borrador de una receta en borrador SÍ se puede ver', async () => {
    // What DOC-014 refuses is FILING it, not looking at it.
    sources.subject = prescriptionSubject('DRAFT');
    await expect(
      service.draft(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
        requester,
      ),
    ).resolves.toMatchObject({ mimeType: 'application/pdf' });
  });
});

describe('DOC-002 la emisión materializa los bytes', () => {
  it('DOC-002 guarda el sha256 de lo que guardó, en el mismo acto', async () => {
    const stored = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );

    // SC-061: the hash has to describe the file that exists. Hashing a second
    // composition — or trusting one the caller sent — would describe a file
    // nobody has.
    const written = repository.renders[0];
    expect(written).toBeDefined();
    expect(stored.sha256).toBe(
      createHash('sha256').update(written?.content ?? Buffer.alloc(0)).digest('hex'), // prettier-ignore
    );
    expect(stored.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('DOC-033 copia el número de versión de la plantilla en la fila', async () => {
    const stored = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    expect(stored.templateVersion).toBe(2);
  });

  it('DOC-024 usa el MISMO instante en el PDF y en la fila', async () => {
    // Two clocks would make the file and the archive disagree about when the
    // document was produced.
    await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    const call = renderer.calls[0];
    expect(call?.metadata.createdAt).toBeInstanceOf(Date);
  });

  it('DOC-014 se niega a archivar una receta en borrador', async () => {
    sources.subject = prescriptionSubject('DRAFT');
    await expect(
      service.emit(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
        requester,
      ),
    ).rejects.toThrow(DocumentSubjectNotIssuableError);
    expect(repository.renders).toHaveLength(0);
  });

  it('DOC-014 SÍ archiva una receta anulada, que es la que pide una inspección', async () => {
    // Art. 70 annuls a receta that is in somebody's hand, and the paper that has
    // to be produced during a control is that one.
    sources.subject = prescriptionSubject('CANCELLED');
    await expect(
      service.emit(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
        requester,
      ),
    ).resolves.toMatchObject({ kind: 'PRESCRIPTION' });
  });

  it('DOC-007 la corrección lleva a quién anula y por qué', async () => {
    const first = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    const second = await service.emit(
      {
        kind: 'PRESCRIPTION',
        subjectId: 'prescription-1',
        supersedesId: first.id,
        reason: 'Se corrigió la posología de la segunda línea',
      },
      requester,
    );

    expect(second.supersedesId).toBe(first.id);
    expect(second.supersedeReason).toMatch(/posología/);
    // AND THE FIRST ONE DID NOT MOVE.
    expect(repository.renders[0]?.supersedesId).toBeNull();
    expect(repository.renders[0]?.sha256).toBe(first.sha256);
  });

  it('DOC-012 no encuentra el origen fuera del alcance de sedes', async () => {
    sources.subject = null;
    await expect(
      service.emit(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
        requester,
      ),
    ).rejects.toThrow(DocumentSubjectNotFoundError);
  });

  it('DOC-012 pasa el alcance del llamador al puerto, nunca una sede que le dijeron', async () => {
    await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      { userId: 'user-1', sites: ['site-1', 'site-2'] },
    );
    expect(sources.queries[0]?.sites).toEqual(['site-1', 'site-2']);
  });

  it('DOC-037 se niega a emitir sin plantilla publicada, y no inventa una', async () => {
    repository.templates = [];
    await expect(
      service.emit(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
        requester,
      ),
    ).rejects.toThrow(DocumentTemplateNotPublishedError);
  });
});

describe('DOC-006 reimprimir es servir los bytes guardados', () => {
  it('DOC-006 devuelve exactamente lo guardado, sin volver a componer', async () => {
    const emitted = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    const rendersBefore = renderer.calls.length;

    const served = await service.content(
      emitted.id,
      CLINICAL_DOCUMENT_KINDS,
      requester,
    );

    expect(served.sha256).toBe(emitted.sha256);
    // THE RENDERER WAS NOT CALLED AGAIN. Ley 67 art. 8(b) keeps «el formato en
    // el que se haya generado»; a recomposition is a different file.
    expect(renderer.calls).toHaveLength(rendersBefore);
  });

  it('DOC-090 no sirve un RIDE por la puerta clínica, ni con el identificador correcto', async () => {
    // The permission is on the ROUTE and the kind is in the ROW.
    sources.subject = rideSubject();
    repository.templates = [
      { ...template, kind: 'INVOICE_RIDE', id: 'template-ride', version: 1 },
    ];

    const ride = await service.emit(
      { kind: 'INVOICE_RIDE', subjectId: 'invoice-1' },
      requester,
    );

    await expect(
      service.content(ride.id, CLINICAL_DOCUMENT_KINDS, requester),
    ).rejects.toThrow(DocumentRenderNotFoundError);
    await expect(
      service.metadata(ride.id, CLINICAL_DOCUMENT_KINDS, requester),
    ).rejects.toThrow(DocumentRenderNotFoundError);
  });

  it('DOC-091 el RIDE no deja fila en la bitácora de accesos clínicos', async () => {
    // This table exists to answer «¿quién leyó esta historia?». Filling it with
    // invoice reads dilutes exactly the rows an investigation looks at.
    sources.subject = rideSubject();
    repository.templates = [
      { ...template, kind: 'INVOICE_RIDE', id: 'template-ride', version: 1 },
    ];

    const ride = await service.emit(
      { kind: 'INVOICE_RIDE', subjectId: 'invoice-1' },
      requester,
    );
    await service.content(ride.id, ['INVOICE_RIDE'], requester);

    expect(repository.disclosures).toHaveLength(0);
  });

  it('DOC-012 no sirve un documento que no existe', async () => {
    await expect(
      service.content('render-999', CLINICAL_DOCUMENT_KINDS, requester),
    ).rejects.toThrow(DocumentRenderNotFoundError);
  });

  it('DOC-092 los metadatos no dejan fila de bitácora', async () => {
    const emitted = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    const before = repository.disclosures.length;

    await service.metadata(emitted.id, CLINICAL_DOCUMENT_KINDS, requester);

    // Auditing what reveals nothing trains everybody to ignore the trail.
    expect(repository.disclosures).toHaveLength(before);
  });

  it('DOC-007 el historial devuelve el original y el que lo anula', async () => {
    const first = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    await service.emit(
      {
        kind: 'PRESCRIPTION',
        subjectId: 'prescription-1',
        supersedesId: first.id,
        reason: 'Se corrigió la dosis indicada',
      },
      requester,
    );

    const history = await service.history(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    expect(history).toHaveLength(2);
  });

  it('AU-072 el historial de una receta fuera de las sedes de quien pide: no encontrada', async () => {
    sources.subject = null;

    await expect(
      service.history(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
        requester,
      ),
    ).rejects.toBeInstanceOf(DocumentSubjectNotFoundError);
    expect(sources.queries.at(-1)).toMatchObject({
      subjectId: 'prescription-1',
      sites: requester.sites,
    });
  });
});

describe('SRI-089 el RIDE de la nota de crédito', () => {
  const invoiceTemplate: DocumentTemplate = {
    ...template,
    kind: 'INVOICE_RIDE',
    id: 'template-ride',
    version: 4,
  };

  it('SRI-089 se emite y archiva con la plantilla vigente del RIDE de la factura', async () => {
    sources.subject = creditNoteSubject();
    repository.templates = [invoiceTemplate];

    const stored = await service.emit(
      { kind: 'CREDIT_NOTE_RIDE', subjectId: 'credit-note-1' },
      requester,
    );

    expect(stored).toMatchObject({
      kind: 'CREDIT_NOTE_RIDE',
      subjectId: 'credit-note-1',
      siteId: 'site-1',
      templateVersion: 4,
    });
    expect(renderer.calls[0]?.layout.frame.title).toBe('NOTA DE CRÉDITO');
    // A tax document: no row in the clinical access trail (DOC-091).
    expect(repository.disclosures).toHaveLength(0);
  });

  it('SRI-089 DOC-037 sin plantilla del RIDE de la factura no se inventa una', async () => {
    sources.subject = creditNoteSubject();
    repository.templates = [template];

    await expect(
      service.emit(
        { kind: 'CREDIT_NOTE_RIDE', subjectId: 'credit-note-1' },
        requester,
      ),
    ).rejects.toThrow(DocumentTemplateNotPublishedError);
    expect(repository.renders).toHaveLength(0);
  });

  it('SRI-089 DOC-014 archiva la emitida, la autorizada y la no autorizada, y nada más', async () => {
    repository.templates = [invoiceTemplate];
    for (const status of ['ISSUED', 'AUTHORISED', 'REJECTED']) {
      sources.subject = creditNoteSubject(status);
      await expect(
        service.emit(
          { kind: 'CREDIT_NOTE_RIDE', subjectId: 'credit-note-1' },
          requester,
        ),
      ).resolves.toMatchObject({ kind: 'CREDIT_NOTE_RIDE' });
    }

    sources.subject = creditNoteSubject('DRAFT');
    await expect(
      service.emit(
        { kind: 'CREDIT_NOTE_RIDE', subjectId: 'credit-note-1' },
        requester,
      ),
    ).rejects.toThrow(DocumentSubjectNotIssuableError);
  });

  it('SRI-089 DOC-090 no se sirve por la puerta clínica, sí por la del RIDE', async () => {
    sources.subject = creditNoteSubject();
    repository.templates = [invoiceTemplate];
    const ride = await service.emit(
      { kind: 'CREDIT_NOTE_RIDE', subjectId: 'credit-note-1' },
      requester,
    );

    await expect(
      service.content(ride.id, CLINICAL_DOCUMENT_KINDS, requester),
    ).rejects.toThrow(DocumentRenderNotFoundError);
    await expect(
      service.content(ride.id, ['INVOICE_RIDE', 'CREDIT_NOTE_RIDE'], requester),
    ).resolves.toMatchObject({ kind: 'CREDIT_NOTE_RIDE' });
  });

  it('SRI-089 DOC-039 publicar la identidad no crea una plantilla de la nota de crédito', async () => {
    const published = await service.publishTemplateForAllKinds(
      slots,
      requester,
    );
    expect(published.map((one) => one.kind)).not.toContain('CREDIT_NOTE_RIDE');
    expect(published.map((one) => one.kind)).toContain('INVOICE_RIDE');
  });
});

describe('DOC-030, DOC-031 la plantilla versionada', () => {
  it('DOC-030 publicar crea la versión siguiente', async () => {
    const published = await service.publishTemplate(
      'PRESCRIPTION',
      {
        accentColour: '#003366',
        footerText: null,
        headerFields: [],
        showEstablishmentRuc: true,
        showEstablishmentAddress: false,
        showEstablishmentPhone: false,
      },
      requester,
    );
    expect(published.version).toBe(3);
  });

  it('DOC-031 la vigente es la de mayor versión, sin ninguna marca', async () => {
    await service.publishTemplate(
      'PRESCRIPTION',
      {
        accentColour: '#003366',
        footerText: null,
        headerFields: [],
        showEstablishmentRuc: false,
        showEstablishmentAddress: false,
        showEstablishmentPhone: false,
      },
      requester,
    );

    const emitted = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    expect(emitted.templateVersion).toBe(3);
  });

  it('DOC-035 rechaza una ranura mal formada antes de escribir nada', async () => {
    await expect(
      service.publishTemplate(
        'PRESCRIPTION',
        {
          accentColour: 'azul',
          footerText: null,
          headerFields: [],
          showEstablishmentRuc: false,
          showEstablishmentAddress: false,
          showEstablishmentPhone: false,
        },
        requester,
      ),
    ).rejects.toThrow(/DOCUMENT_TEMPLATE_SLOT_INVALID|Invalid template slot/);
    expect(repository.templates).toHaveLength(1);
  });
});

describe('DOC-054 la identidad visual se reencoda siempre', () => {
  it('DOC-054, SC-063 guarda los bytes reencodados y no los recibidos', async () => {
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );
    const original = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

    const stored = await identity.setEstablishmentLogo(
      'establishment-1',
      original,
      'user-1',
    );

    const hashOfOriginal = createHash('sha256').update(original).digest('hex');
    // SC-063 measured directly: the stored hash is NEVER the hash of a file a
    // client sent.
    expect(stored.sha256).not.toBe(hashOfOriginal);
    expect(repository.logoOf.get('establishment-1')).toBe(stored.id);
  });

  it('DOC-056 guarda de cada imagen sus bytes, tipo, tamaño, sha256, ancho, alto y quién la subió', async () => {
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );

    const stored = await identity.setEstablishmentLogo(
      'establishment-1',
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 9]),
      'user-7',
    );

    const reencoded = Buffer.concat([
      Buffer.from('reencoded:'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 9]),
    ]);
    expect(stored).toMatchObject({
      mimeType: 'image/png',
      byteSize: reencoded.byteLength,
      sha256: createHash('sha256').update(reencoded).digest('hex'),
      width: 100,
      height: 40,
    });
    expect(repository.savedImages.at(-1)?.uploadedById).toBe('user-7');
  });

  it('DOC-057 el sello va por profesional', async () => {
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );

    await identity.setPractitionerSeal(
      'practitioner-1',
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      { userId: 'user-1' },
    );

    expect(repository.sealOf.get('practitioner-1')).toBe('image-1');
  });

  it('DOC-148 el sello propio va a la ficha de la sesión, no a otra', async () => {
    repository.practitionerOfUser.set('user-7', 'practitioner-7');
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );

    await identity.setOwnSeal(Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
      userId: 'user-7',
    });

    expect([...repository.sealOf]).toEqual([['practitioner-7', 'image-1']]);
    expect(repository.savedImages.at(-1)?.uploadedById).toBe('user-7');

    await identity.removeOwnSeal({ userId: 'user-7' });
    expect(repository.sealOf.size).toBe(0);
  });

  it('DOC-148 sin ficha profesional activa no guarda ni la imagen', async () => {
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );

    await expect(
      identity.setOwnSeal(Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        userId: 'user-sin-ficha',
      }),
    ).rejects.toThrow(OwnSealProfileRequiredError);
    await expect(identity.ownSeal('user-sin-ficha')).rejects.toThrow(
      OwnSealProfileRequiredError,
    );
    await expect(
      identity.removeOwnSeal({ userId: 'user-sin-ficha' }),
    ).rejects.toThrow(OwnSealProfileRequiredError);
    expect(repository.savedImages).toHaveLength(0);
  });

  it('DOC-128 un profesional que no existe no deja la imagen guardada', async () => {
    repository.attachSucceeds = false;
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );

    await expect(
      identity.setPractitionerSeal(
        'nope',
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        { userId: 'user-1' },
      ),
    ).rejects.toThrow(DocumentSubjectNotFoundError);
    expect(repository.savedImages).toHaveLength(0);
  });

  it('DOC-057 avisa si el profesional o el establecimiento no existen', async () => {
    repository.attachSucceeds = false;
    const identity = new DocumentIdentityService(
      repository,
      new FakeNormaliser(),
      repository,
      repository,
    );

    await expect(
      identity.setEstablishmentLogo(
        'nope',
        Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        'user-1',
      ),
    ).rejects.toThrow(DocumentSubjectNotFoundError);
  });
});

const slots = {
  accentColour: '#0f6b5c',
  footerText: 'Pie nuevo',
  headerFields: [],
  showEstablishmentRuc: true,
  showEstablishmentAddress: true,
  showEstablishmentPhone: true,
};

describe('DOC-038 la vista previa la pinta el mismo generador, y no guarda nada', () => {
  it('DOC-038 compone la clase pedida con las ranuras propuestas y contenido de muestra', async () => {
    const preview = await service.previewTemplate('MEDICAL_CERTIFICATE', {
      ...slots,
      accentColour: '#7a3b2e',
    });

    expect(preview.mimeType).toBe('application/pdf');
    const { layout } = renderer.calls[0] ?? {};
    expect(layout?.frame.title).toBe('CERTIFICADO MÉDICO');
    expect(layout?.frame.accentColour).toBe('#7a3b2e');
    expect(JSON.stringify(layout?.blocks)).toContain('MUESTRA');
  });

  it.each([
    'PRESCRIPTION',
    'SERVICE_ORDER',
    'MEDICAL_CERTIFICATE',
    'INVOICE_RIDE',
  ] as const)(
    'DOC-038 la muestra de %s lleva MUESTRA SIN VALIDEZ en el marco',
    async (kind) => {
      await service.previewTemplate(kind, slots);
      expect(renderer.calls.at(-1)?.layout.frame.watermark).toBe(
        'MUESTRA SIN VALIDEZ',
      );
    },
  );

  it('DOC-038 no escribe ni artefacto, ni plantilla, ni bitácora', async () => {
    await service.previewTemplate('PRESCRIPTION', slots);

    expect(repository.renders).toHaveLength(0);
    expect(repository.templates).toHaveLength(1);
    expect(repository.disclosures).toHaveLength(0);
  });

  it('DOC-038 toma la identidad de la primera sede activa', async () => {
    await service.previewTemplate('PRESCRIPTION', slots);

    expect(sources.contextSites).toEqual(['site-1']);
  });

  it('DOC-038 rechaza las ranuras inválidas igual que al publicar', async () => {
    await expect(
      service.previewTemplate('PRESCRIPTION', {
        ...slots,
        accentColour: 'verde',
      }),
    ).rejects.toThrow(/DOCUMENT_TEMPLATE_SLOT_INVALID|Invalid template slot/);
    expect(renderer.calls).toHaveLength(0);
  });

  it('DOC-038 sin ninguna sede no hay identidad que mostrar', async () => {
    sources.defaultSite = null;
    await expect(
      service.previewTemplate('PRESCRIPTION', slots),
    ).rejects.toThrow(DocumentSubjectNotFoundError);
  });
});

describe('DOC-039 una sola identidad para las cuatro clases', () => {
  it('DOC-039 DOC-113 publica la versión siguiente de cada clase, el resumen incluido', async () => {
    const published = await service.publishTemplateForAllKinds(
      slots,
      requester,
    );

    expect(published.map((one) => one.kind).sort()).toEqual([
      'ENCOUNTER_SUMMARY',
      'INVOICE_RIDE',
      'MEDICAL_CERTIFICATE',
      'PRESCRIPTION',
      'SERVICE_ORDER',
    ]);
    expect(published.find((one) => one.kind === 'PRESCRIPTION')?.version).toBe(
      3,
    );
    expect(published.every((one) => one.accentColour === '#0f6b5c')).toBe(true);
  });

  it('DOC-039 DOC-035 una ranura inválida no publica ninguna', async () => {
    await expect(
      service.publishTemplateForAllKinds(
        { ...slots, accentColour: '#ZZZ' },
        requester,
      ),
    ).rejects.toThrow(/DOCUMENT_TEMPLATE_SLOT_INVALID|Invalid template slot/);
    expect(repository.templates).toHaveLength(1);
  });
});

describe('DOC-108 corregir un PDF sin escribir el motivo', () => {
  it('DOC-108 sin motivo, el servidor pone el de la causa; el que llega se guarda tal cual', async () => {
    const first = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    const automatic = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1', supersedesId: first.id }, // prettier-ignore
      requester,
    );
    expect(automatic.supersedesId).toBe(first.id);
    expect(automatic.supersedeReason).toBe('Nueva versión del documento');

    sources.subject = prescriptionSubject('CANCELLED');
    const written = await service.emit(
      {
        kind: 'PRESCRIPTION',
        subjectId: 'prescription-1',
        supersedesId: automatic.id,
        reason: 'La farmacia pidió el original',
      },
      requester,
    );
    expect(written.supersedeReason).toBe('La farmacia pidió el original');
  });
});

describe('DOC-109 al anular se archiva el PDF que sustituye al vigente', () => {
  it('DOC-109 sin ningún PDF archivado no archiva nada (control positivo)', async () => {
    sources.subject = prescriptionSubject('CANCELLED');
    await expect(
      service.archiveReplacement(
        { kind: 'PRESCRIPTION', subjectId: 'prescription-1', cause: 'ANNULMENT' }, // prettier-ignore
        requester,
      ),
    ).resolves.toBeNull();
    expect(repository.renders).toHaveLength(0);
  });

  it('DOC-109 con PDF archivado, el nuevo sustituye al último vigente con el motivo de la causa', async () => {
    const first = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    const corrected = await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1', supersedesId: first.id }, // prettier-ignore
      requester,
    );
    sources.subject = prescriptionSubject('CANCELLED');

    const archived = await service.archiveReplacement(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1', cause: 'ANNULMENT' },
      { userId: 'user-2', sites: 'all' },
    );

    expect(archived).toMatchObject({
      supersedesId: corrected.id,
      supersedeReason: 'Receta anulada',
      issuedById: 'user-2',
    });
    expect(repository.renders).toHaveLength(3);
  });

  it('DOC-109 la de una corrección dice el número de la receta corregida', async () => {
    await service.emit(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1' },
      requester,
    );
    sources.subject = prescriptionSubject('CANCELLED');

    const archived = await service.archiveReplacement(
      { kind: 'PRESCRIPTION', subjectId: 'prescription-1', cause: 'CORRECTION' }, // prettier-ignore
      requester,
    );
    expect(archived?.supersedeReason).toBe('Corrección de la receta N.º 1');
  });
});

describe('DOC-111 el resumen de la atención', () => {
  const summary = (
    data: Partial<
      Extract<DocumentSubject, { kind: 'ENCOUNTER_SUMMARY' }>['data']
    > = {},
  ): DocumentSubject => {
    const base = sampleSubject('ENCOUNTER_SUMMARY', new Date());
    if (base.kind !== 'ENCOUNTER_SUMMARY') throw new Error('sample');
    return { kind: 'ENCOUNTER_SUMMARY', data: { ...base.data, ...data } };
  };

  beforeEach(() => {
    repository.templates = [
      ...repository.templates,
      { ...template, id: 'template-summary', kind: 'ENCOUNTER_SUMMARY' },
    ];
  });

  it('DOC-111 compone el PDF, no archiva nada y deja la fila de acceso sobre la atención', async () => {
    sources.subject = summary();
    const rendered = await service.encounterSummary('encounter-1', requester);

    expect(rendered.mimeType).toBe('application/pdf');
    expect(repository.renders).toHaveLength(0);
    expect(repository.disclosures).toEqual([
      { userId: 'user-1', resourceId: 'encounter-1', action: 'PRINT', resourceType: 'encounter_summary' }, // prettier-ignore
    ]);
  });

  it('DOC-111 sin nota firmada, o con la atención anulada, no hay resumen ni fila', async () => {
    sources.subject = summary({ note: null });
    await expect(service.encounterSummary('encounter-1', requester)).rejects.toBeInstanceOf(EncounterSummaryNotAvailableError); // prettier-ignore
    sources.subject = summary({ status: 'ENTERED_IN_ERROR' });
    await expect(service.encounterSummary('encounter-1', requester)).rejects.toBeInstanceOf(EncounterSummaryNotAvailableError); // prettier-ignore
    expect(repository.disclosures).toEqual([]);
  });

  it('DOC-111 si la fila de acceso no se puede escribir, el resumen no se sirve', async () => {
    sources.subject = summary();
    repository.recordDisclosure = () =>
      Promise.reject(new Error('bitácora caída'));

    await expect(service.encounterSummary('encounter-1', requester)).rejects.toThrow('bitácora caída'); // prettier-ignore
  });
});

describe('DOC-125 los resultados de una orden', () => {
  const results = (
    data: Partial<Extract<DocumentSubject, { kind: 'ORDER_RESULTS' }>['data']> = {}, // prettier-ignore
  ): DocumentSubject => {
    const base = sampleSubject('ORDER_RESULTS', new Date());
    if (base.kind !== 'ORDER_RESULTS') throw new Error('sample');
    return { kind: 'ORDER_RESULTS', data: { ...base.data, ...data } };
  };

  beforeEach(() => {
    repository.templates = [
      ...repository.templates,
      { ...template, id: 'template-summary', kind: 'ENCOUNTER_SUMMARY' },
    ];
  });

  it('DOC-125 compone el PDF con la plantilla del resumen, no archiva nada y deja la fila de acceso sobre la orden', async () => {
    sources.subject = results();
    const rendered = await service.orderResults('order-1', requester);

    expect(rendered.mimeType).toBe('application/pdf');
    expect(rendered.fileName).toMatch(
      /^resultados-orden-1-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(sources.queries[0]).toMatchObject({ kind: 'ORDER_RESULTS', subjectId: 'order-1' }); // prettier-ignore
    expect(repository.renders).toHaveLength(0);
    expect(repository.disclosures).toEqual([
      { userId: 'user-1', resourceId: 'order-1', action: 'PRINT', resourceType: 'diagnostic_report' }, // prettier-ignore
    ]);
  });

  it('DOC-125 una orden sin ningún informe vigente no tiene resultados, ni deja fila', async () => {
    sources.subject = results({ reports: [] });

    await expect(service.orderResults('order-1', requester)).rejects.toBeInstanceOf(OrderResultsNotAvailableError); // prettier-ignore
    expect(repository.disclosures).toEqual([]);
  });

  it('DOC-125 fuera del alcance, la misma respuesta que si no existiera', async () => {
    sources.subject = null;

    await expect(service.orderResults('order-1', requester)).rejects.toBeInstanceOf(DocumentSubjectNotFoundError); // prettier-ignore
  });

  it('DOC-125 si la fila de acceso no se puede escribir, los resultados no se sirven', async () => {
    sources.subject = results();
    repository.recordDisclosure = () =>
      Promise.reject(new Error('bitácora caída'));

    await expect(service.orderResults('order-1', requester)).rejects.toThrow('bitácora caída'); // prettier-ignore
  });
});

describe('DOC-118 DOC-119 la copia certificada de la historia clínica', () => {
  const summary = sampleSubject('ENCOUNTER_SUMMARY', new Date()) as Extract<
    DocumentSubject,
    { kind: 'ENCOUNTER_SUMMARY' }
  >;
  const ready = (): ClinicalRecordCopyLookup => ({
    status: 'ready',
    data: {
      requestId: 'request-1',
      patient: { ...summary.data.patient, ageYears: null, ageMonths: null },
      patientSex: 'FEMALE',
      requestedBy: 'HOLDER',
      requesterName: null,
      requesterDocument: null,
      requesterRelationship: null,
      receivedAt: new Date(),
      copyPeriod: null,
      includesScreening: false,
      authorisedBy: 'Mera Gabriela',
      authorisedAt: new Date(),
      chartIds: ['chart-1', 'absorbed-1'],
      encounters: [
        {
          ...summary.data,
          siteName: 'Sede Norte',
          chartId: 'chart-1',
          results: [],
          evolutionNotes: [],
          screening: null,
        },
      ],
      siteId: 'site-9',
      omitsOtherSites: false,
    },
  });

  beforeEach(() => {
    repository.templates = [
      ...repository.templates,
      { ...repository.templates[0]!, kind: 'ENCOUNTER_SUMMARY' },
    ];
  });

  it('DOC-118 una solicitud que no existe es DOCUMENT_SUBJECT_NOT_FOUND; una sin autorizar, CLINICAL_RECORD_COPY_NOT_AVAILABLE, y no deja fila', async () => {
    await expect(
      service.clinicalRecordCopy('request-1', requester),
    ).rejects.toBeInstanceOf(DocumentSubjectNotFoundError);

    sources.copy = { status: 'not-available' };
    await expect(
      service.clinicalRecordCopy('request-1', requester),
    ).rejects.toBeInstanceOf(ClinicalRecordCopyNotAvailableError);
    expect(renderer.calls).toHaveLength(0);
    expect(repository.disclosures).toHaveLength(0);
  });

  it('DOC-118 DOC-119 compone la copia con el membrete de la última atención y deja una fila EXPORT por ficha y otra de la solicitud', async () => {
    sources.copy = ready();
    const copy = await service.clinicalRecordCopy('request-1', requester);

    expect(copy.mimeType).toBe('application/pdf');
    expect(copy.fileName).toMatch(
      /^copia-historia-clinica-\d{4}-\d{2}-\d{2}\.pdf$/,
    );
    expect(sources.contextSites).toEqual(['site-9']);
    expect(renderer.calls[0]!.layout.frame.title).toBe(
      'COPIA CERTIFICADA DE LA HISTORIA CLÍNICA',
    );
    expect(repository.disclosures).toEqual([
      { userId: 'user-1', resourceId: 'chart-1', action: 'EXPORT', resourceType: 'patient' }, // prettier-ignore
      { userId: 'user-1', resourceId: 'absorbed-1', action: 'EXPORT', resourceType: 'patient' }, // prettier-ignore
      { userId: 'user-1', resourceId: 'request-1', action: 'EXPORT', resourceType: 'data_subject_request' }, // prettier-ignore
    ]);
    // Never archived.
    expect(repository.renders).toHaveLength(0);
  });

  it('DOC-120 la portada dice las páginas que tiene el PDF: se pinta otra vez con la cuenta hasta que coincide', async () => {
    sources.copy = ready();
    renderer.pages = 4;
    await service.clinicalRecordCopy('request-1', requester);
    const totals = renderer.calls.map(({ layout }) => {
      const strip = layout.blocks.find((block) => block.kind === 'strip');
      return strip?.kind === 'strip'
        ? strip.entries.find((entry) => entry.label === 'Total de páginas')
            ?.value
        : undefined;
    });
    expect(totals).toEqual(['1', '4']);
  });

  it('DOC-119 si la bitácora no se puede escribir, no se sirve nada', async () => {
    sources.copy = ready();
    repository.failTrail = true;
    await expect(
      service.clinicalRecordCopy('request-1', requester),
    ).rejects.toThrow('trail refused');
  });

  it('DOC-118 sin atenciones toma el membrete de la primera sede activa', async () => {
    const lookup = ready();
    if (lookup.status !== 'ready') throw new Error('unreachable');
    sources.copy = {
      status: 'ready',
      data: { ...lookup.data, encounters: [], siteId: null },
    };
    await service.clinicalRecordCopy('request-1', requester);
    expect(sources.contextSites).toEqual(['site-1']);
  });
});

describe('DOC-138 a DOC-141 el certificado de reposo firmado', () => {
  beforeEach(() => {
    repository.templates = [
      ...repository.templates,
      { ...template, id: 'template-certificate', kind: 'MEDICAL_CERTIFICATE' },
    ];
    sources.subject = sampleSubject('MEDICAL_CERTIFICATE', new Date());
  });

  const request = { kind: 'MEDICAL_CERTIFICATE' as const, subjectId: 'sample' };

  it('DOC-138 archiva en una sola fila los bytes FIRMADOS, con su huella y la firma', async () => {
    const summary = await service.emit(request, requester, {
      password: 'clave',
    });

    expect(repository.renders).toHaveLength(1);
    const [stored] = repository.renders;
    expect(stored!.content.toString()).toMatch(/:signed$/);
    expect(stored!.sha256).toBe(
      createHash('sha256').update(stored!.content).digest('hex'),
    );
    expect(summary.signature?.level).toBe('PAdES-B-LT');
    // The box the renderer reported, and the password, only on the way to sign.
    expect(signing.signed[0]!.box).toEqual({ page: 0, x1: 400, y1: 260, x2: 550, y2: 320 }); // prettier-ignore
    expect(signing.signed[0]!.password).toBe('clave');
    // DOC-147. The QR's RAZON and LOCALIZACION: the kind and the site's city.
    expect(signing.signed[0]!.place).toEqual({ reason: 'Certificado médico', location: 'Quito' }); // prettier-ignore
  });

  it('DOC-141 el PDF que se firma se compone con el pie de firma electrónica; el que no, no', async () => {
    await service.emit(request, requester, { password: 'clave' });
    await service.emit(request, requester);

    const [signed, unsigned] = renderer.calls.map((call) =>
      JSON.stringify(call.layout.blocks),
    );
    expect(signed).toContain('Firma electrónica del profesional y sello');
    expect(unsigned).not.toContain('Firma electrónica del profesional');
  });

  it('DOC-139 si no puede firmar, no se pinta ni se archiva nada', async () => {
    signing.refuse = new ElectronicSignatureNotAvailableError();

    await expect(
      service.emit(request, requester, { password: 'clave' }),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
    expect(renderer.calls).toHaveLength(0);
    expect(repository.renders).toHaveLength(0);
  });

  it('DOC-138 lo que vuelve firmado empieza con los bytes compuestos, o no se archiva', async () => {
    signing.replaceWith = Buffer.from('%PDF-otra-cosa:signed');

    await expect(
      service.emit(request, requester, { password: 'clave' }),
    ).rejects.toBeInstanceOf(ElectronicSignatureUnavailableError);
    expect(repository.renders).toHaveLength(0);
  });

  it('DOC-140 si la firma falla, el PDF compuesto para firmarse se descarta', async () => {
    signing.failSigning = new ElectronicSignaturePasswordInvalidError();

    await expect(
      service.emit(request, requester, { password: 'mala' }),
    ).rejects.toBeInstanceOf(ElectronicSignaturePasswordInvalidError);
    expect(renderer.calls).toHaveLength(1);
    expect(repository.renders).toHaveLength(0);

    // D-046: the same document emits without a signature all the same.
    const unsigned = await service.emit(request, requester);
    expect(unsigned.signature).toBeNull();
    expect(repository.renders).toHaveLength(1);
  });
  it('DOC-145 volver a generar firmado sustituye al anterior sin firma, con el motivo «Firmado electrónicamente»', async () => {
    const original = await service.emit(request, requester);

    const corrected = await service.emit(
      { ...request, supersedesId: original.id },
      requester,
      { password: 'clave' },
    );

    expect(corrected.supersedesId).toBe(original.id);
    expect(corrected.supersedeReason).toBe('Firmado electrónicamente');
    expect(corrected.signature?.level).toBe('PAdES-B-LT');
    expect(signing.signed).toHaveLength(1);
    expect(repository.renders[1]!.content.toString()).toMatch(/:signed$/);
  });

  it('DOC-145 un motivo escrito se respeta también al firmar', async () => {
    const original = await service.emit(request, requester);
    const corrected = await service.emit(
      { ...request, supersedesId: original.id, reason: 'Se corrigió el diagnóstico' }, // prettier-ignore
      requester,
      { password: 'clave' },
    );
    expect(corrected.supersedeReason).toBe('Se corrigió el diagnóstico');
  });

  it('DOC-145 si no se puede firmar al volver a generar, nada se archiva y el anterior sigue vigente', async () => {
    const original = await service.emit(request, requester);
    signing.refuse = new ElectronicSignatureNotAvailableError();

    await expect(
      service.emit({ ...request, supersedesId: original.id }, requester, {
        password: 'clave',
      }),
    ).rejects.toBeInstanceOf(ElectronicSignatureNotAvailableError);
    expect(repository.renders).toHaveLength(1);

    // D-046: without a signature it is regenerated as always.
    const unsigned = await service.emit(
      { ...request, supersedesId: original.id },
      requester,
    );
    expect(unsigned.signature).toBeNull();
    expect(unsigned.supersedeReason).toBe('Nueva versión del documento');
  });
});

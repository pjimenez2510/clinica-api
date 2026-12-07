import { createHash } from 'node:crypto';

import { Inject, Injectable } from '@nestjs/common';

import { clinicalDateOf } from '../../../shared/domain/clinic-time';

import {
  composeClinicalRecordCopyLayout,
  composeLayout,
  type LayoutOptions,
} from '../domain/document-layout';
import {
  ElectronicSignatureNotAvailableError,
  ElectronicSignatureUnavailableError,
} from '../domain/practitioner-signing.errors';
import { signatureReasonOf } from '../domain/practitioner-signing';
import { PractitionerSigningService } from './practitioner-signing.service';
import type { ElectronicSignatureRequest } from './practitioner-signing.types';
import {
  DOCUMENT_RENDERER,
  type DocumentRenderer,
  type LayoutImages,
} from '../domain/document-rendering.port';
import {
  DOCUMENT_SOURCE_READER,
  type DocumentSourceReader,
  type DocumentSubject,
} from '../domain/document-source';
import {
  DOCUMENT_REPOSITORY,
  type DisclosureRecord,
  type DocumentRenderSummary,
  type DocumentRepository,
  type NewRenderSignature,
  type StoredDocument,
} from '../domain/document.repository';
import {
  ClinicalRecordCopyNotAvailableError,
  DocumentRenderNotFoundError,
  DocumentSubjectNotFoundError,
  DocumentSubjectNotIssuableError,
  EncounterSummaryNotAvailableError,
  OrderResultsNotAvailableError,
  PatientInstructionsNotDeliveredError,
  PatientInstructionsOutdatedError,
  DocumentTemplateNotPublishedError,
} from '../domain/document.errors';
import { assertSlotsAreValid } from '../domain/document-template';
import {
  SIGNED_REASON,
  supersedeReasonOf,
  type SupersedeCause,
} from '../domain/document-supersession';
import { SAMPLE_MARK, sampleSubject } from '../domain/document-samples';
import {
  TEMPLATE_KINDS,
  isClinicalDocumentKind,
  templateKindOf,
} from '../domain/document-kind';
import type {
  ClinicalDocumentKind,
  DocumentKind,
  SiteScopeFilter,
  TemplateKind,
} from '../domain/document-kind';
import type {
  DocumentTemplate,
  TemplateSlots,
} from '../domain/document-template';
import type { ScopedRequester } from '../../../shared/kernel/requester';

/**
 * Which document of which subject: one kind and the id of its prescription,
 * order, certificate, invoice or credit note (DOC-003).
 */
export interface RenderRequest {
  kind: DocumentKind;
  subjectId: string;
}

/**
 * DOC-007, DOC-108. Emitting a correction: the artefact it annuls, and why.
 * Without a reason the system writes the one of its cause (`cause`, the
 * subject's state when `AUTOMATIC`).
 */
export interface SupersedeRequest extends RenderRequest {
  supersedesId: string;
  reason?: string | null;
  cause?: SupersedeCause;
}

/** DOC-109. What was annulled, and how. */
export interface ReplacementRequest {
  kind: ClinicalDocumentKind;
  subjectId: string;
  cause: 'ANNULMENT' | 'CORRECTION';
}

/** The bytes plus what has to travel with them in an HTTP response. */
export interface RenderedDocument {
  content: Buffer;
  mimeType: string;
  sha256: string;
  fileName: string;
}

/**
 * The document: composing a draft, emitting the artefact, serving it again and
 * publishing a template version.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * ONE SERVICE, ONE AGGREGATE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * ADR-008 §2 splits a service when it crosses one of three limits: more than
 * ~8 public use cases, two groups of methods with no dependencies in common, or
 * two reasons to change. This has seven, they all revolve around the artefact
 * and the template version that produced it, and they change for one reason —
 * what the norm requires a printed document to be. Splitting «leer» from
 * «emitir» would be a pattern by symmetry, which CLAUDE.md §9 refuses.
 *
 * The IMAGES are the other aggregate, and they do have their own service: a
 * logo is uploaded by whoever administers the clinic's identity, changes for
 * entirely different reasons, and shares no dependency with any of this.
 *
 * ⚠️ WHAT THIS SERVICE NEVER DOES, AND EACH ABSENCE IS A REQUIREMENT:
 *
 *  - IT DOES NOT MODIFY OR DELETE AN ARTEFACT (DOC-011). There is no method,
 *    and the database refuses the statement besides.
 *  - IT DOES NOT ARCHIVE A DRAFT (DOC-014). The draft is served and forgotten;
 *    what is filed is what a pharmacy or an inspector could be handed.
 *  - IT DOES NOT SIGN BY ITSELF (§7 of the SPEC, ADR-019). The practitioner's
 *    PAdES signature is `PractitionerSigningService`'s, made in `clinica-ai`;
 *    this only composes the PDF to be signed and files it once it is.
 *  - IT DOES NOT INVENT A TEMPLATE (DOC-037). A template that exists only in
 *    the code is the version no row records.
 */
/** DOC-120. At most this many paintings to print the copy's own page count. */
const COPY_PAGE_COUNT_PASSES = 4;

@Injectable()
export class DocumentService {
  constructor(
    @Inject(DOCUMENT_REPOSITORY)
    private readonly documents: DocumentRepository,
    @Inject(DOCUMENT_SOURCE_READER)
    private readonly sources: DocumentSourceReader,
    @Inject(DOCUMENT_RENDERER)
    private readonly renderer: DocumentRenderer,
    private readonly signing: PractitionerSigningService,
  ) {}

  /**
   * DOC-001. A draft: bytes out, nothing stored.
   *
   * ⚠️ AND IT IS AUDITED ALL THE SAME. What leaves is the same file: the
   * patient's name, their age, their diagnosis and their medication. Auditing
   * only the filed copy would leave the cheapest way of taking a chart out of
   * the building unrecorded.
   */
  async draft(
    request: RenderRequest,
    requester: ScopedRequester,
  ): Promise<RenderedDocument> {
    const { subject, images, template, layout } = await this.prepare(
      request,
      requester.sites,
    );

    const content = await this.renderer.render(layout, images, {
      title: layout.frame.title,
      author: layout.frame.establishmentName,
      // A draft has no instant of emission — that is what makes it a draft —
      // so the clock is the honest answer here and only here.
      createdAt: new Date(),
    });

    // DOC-091. AND IT THROWS IF IT CANNOT BE WRITTEN. A draft is the cheapest
    // way to take a chart out of the building: the same file, without the row
    // that says who took it.
    if (isClinicalDocumentKind(subject.kind)) {
      await this.documents.recordDisclosure(
        disclosureOf(requester, request.subjectId, 'PRINT'),
      );
    }

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: fileNameFor(request.kind, template.version, 'borrador'),
    };
  }

  /**
   * DOC-111. The summary of an attention: composed now, served, never
   * archived. Like a draft, what leaves is the chart of an identifiable
   * person, so the access is recorded FIRST and nothing is served if it
   * cannot be.
   */
  async encounterSummary(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<RenderedDocument> {
    const { subject, images, layout } = await this.prepare(
      { kind: 'ENCOUNTER_SUMMARY', subjectId: encounterId },
      requester.sites,
    );
    if (subject.kind !== 'ENCOUNTER_SUMMARY') {
      throw new DocumentSubjectNotFoundError();
    }
    if (
      subject.data.note === null ||
      subject.data.status === 'ENTERED_IN_ERROR'
    ) {
      throw new EncounterSummaryNotAvailableError(subject.data.status);
    }

    const content = await this.renderer.render(layout, images, {
      title: layout.frame.title,
      author: layout.frame.establishmentName,
      // Composed on demand: the clock is the instant it was produced.
      createdAt: new Date(),
    });

    // REQ-110. Recorded before it is served, and it throws if it cannot be.
    await this.documents.recordDisclosure({
      ...disclosureOf(requester, encounterId, 'PRINT'),
      resourceType: 'encounter_summary',
    });

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: `resumen-atencion-${clinicalDateOf(subject.data.startedAt)}.pdf`,
    };
  }

  /**
   * DOC-118, DOC-119 (D-198 §1). The certified copy of the clinical record a
   * copy request of `privacy` authorised: composed now, never archived. The
   * trail —one `EXPORT` per chart whose attentions leave and one naming the
   * request— is written FIRST, in one transaction, and nothing is served if
   * it cannot be.
   *
   * D-203 §1: as far as the caller's `record:read` reaches (`requester.sites`
   * is that scope), and nothing at all without it.
   */
  async clinicalRecordCopy(
    requestId: string,
    requester: ScopedRequester,
  ): Promise<RenderedDocument> {
    const lookup = await this.sources.findClinicalRecordCopy(
      requestId,
      requester.sites,
    );
    if (lookup.status === 'missing') throw new DocumentSubjectNotFoundError();
    if (lookup.status === 'not-available') {
      throw new ClinicalRecordCopyNotAvailableError();
    }
    const { data } = lookup;

    // The latest attention's letterhead; with none, the first active site's,
    // as a template preview does (a global route takes no site).
    const siteId = data.siteId ?? (await this.sources.firstActiveSiteId());
    const context =
      siteId === null ? null : await this.sources.contextForSite(siteId);
    if (context === null) throw new DocumentSubjectNotFoundError();
    const template = await this.documents.findCurrentTemplate(
      templateKindOf('ENCOUNTER_SUMMARY'),
    );
    if (template === null) {
      throw new DocumentTemplateNotPublishedError('ENCOUNTER_SUMMARY');
    }

    // Composed on demand: the clock is the instant it was produced.
    const issuedAt = new Date();
    // DOC-120. The cover says how many pages the PDF has, which is known only
    // once it is painted: painted again with the count of the last pass until
    // the count it prints is the count it has (the number's width can move a
    // line, rarely a page).
    let totalPages = 1;
    let content: Buffer = Buffer.alloc(0);
    for (let pass = 0; pass < COPY_PAGE_COUNT_PASSES; pass++) {
      const layout = composeClinicalRecordCopyLayout(
        data,
        context,
        template,
        issuedAt,
        totalPages,
      );
      content = await this.renderer.render(
        layout,
        { logo: context.establishment.logo, seal: null, signature: null },
        {
          title: layout.frame.title,
          author: layout.frame.establishmentName,
          createdAt: issuedAt,
        },
      );
      const counted = this.renderer.pageCountOf(content);
      if (counted === totalPages) break;
      totalPages = counted;
    }

    // DOC-119, REQ-110. Before it is served, all or nothing.
    await this.documents.recordDisclosures([
      ...data.chartIds.map((chartId) => ({
        ...disclosureOf(requester, chartId, 'EXPORT'),
        resourceType: 'patient' as const,
      })),
      {
        ...disclosureOf(requester, requestId, 'EXPORT'),
        resourceType: 'data_subject_request' as const,
      },
    ]);

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: `copia-historia-clinica-${clinicalDateOf(issuedAt)}.pdf`,
    };
  }

  /**
   * EN-243. Form 053 or 007 of a referral or interconsultation: composed now
   * from its signed note, served, never archived. What leaves is the chart of
   * an identifiable person, so the access is recorded FIRST and nothing is
   * served if it cannot be.
   */
  async clinicalForm(
    noteId: string,
    requester: ScopedRequester,
  ): Promise<RenderedDocument> {
    const { subject, images, layout } = await this.prepare(
      { kind: 'CLINICAL_FORM', subjectId: noteId },
      requester.sites,
    );
    if (subject.kind !== 'CLINICAL_FORM') {
      throw new DocumentSubjectNotFoundError();
    }

    const content = await this.renderer.render(layout, images, {
      title: layout.frame.title,
      author: layout.frame.establishmentName,
      // EN-027. The instant the note was signed: two downloads of an
      // immutable note are the same paper, down to its metadata.
      createdAt: subject.data.signedAt,
    });

    // REQ-110. Recorded before it is served, and it throws if it cannot be.
    await this.documents.recordDisclosure({
      ...disclosureOf(requester, noteId, 'PRINT'),
      resourceType: 'clinical_note',
    });

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: `formulario-${subject.data.formCode}-${clinicalDateOf(subject.data.signedAt)}.pdf`,
    };
  }

  /**
   * AS-410 (E22). The patient's sheet as delivered: composed now from the
   * version `patient_instructions` froze, never archived. The access is
   * recorded FIRST and nothing is served if it cannot be.
   */
  async patientInstructions(
    encounterId: string,
    requester: ScopedRequester,
  ): Promise<RenderedDocument> {
    const { subject, images, layout } = await this.prepare(
      { kind: 'PATIENT_INSTRUCTIONS', subjectId: encounterId },
      requester.sites,
    );
    if (subject.kind !== 'PATIENT_INSTRUCTIONS') {
      throw new DocumentSubjectNotFoundError();
    }
    if (subject.data.sheet === null || subject.data.deliveredAt === null) {
      throw new PatientInstructionsNotDeliveredError();
    }
    // AS-418 (review G2). Never reprint medicines of a receta since changed.
    if (subject.data.outdated) throw new PatientInstructionsOutdatedError();

    const content = await this.renderer.render(layout, images, {
      title: layout.frame.title,
      author: layout.frame.establishmentName,
      // The instant it was handed over: two downloads are the same paper.
      createdAt: subject.data.deliveredAt,
    });

    await this.documents.recordDisclosure({
      ...disclosureOf(requester, encounterId, 'PRINT'),
      resourceType: 'patient_instructions',
    });

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: `indicaciones-${clinicalDateOf(subject.data.deliveredAt)}.pdf`,
    };
  }

  /**
   * DOC-124, DOC-125 (D-348). The results of an issued order: composed now
   * from its standing reports, served, never archived. What leaves is what
   * a person's blood said, so the access is recorded FIRST —on the order, as
   * reading its reports is (ORD-091)— and nothing is served if it cannot be.
   */
  async orderResults(
    orderId: string,
    requester: ScopedRequester,
  ): Promise<RenderedDocument> {
    const { subject, images, layout } = await this.prepare(
      { kind: 'ORDER_RESULTS', subjectId: orderId },
      requester.sites,
    );
    if (subject.kind !== 'ORDER_RESULTS') {
      throw new DocumentSubjectNotFoundError();
    }
    if (subject.data.reports.length === 0) {
      throw new OrderResultsNotAvailableError();
    }

    const content = await this.renderer.render(layout, images, {
      title: layout.frame.title,
      author: layout.frame.establishmentName,
      // D-348 §3. The instant the paper says its results are current at.
      createdAt: subject.data.generatedAt,
    });

    // REQ-110. Recorded before it is served, and it throws if it cannot be.
    await this.documents.recordDisclosure({
      ...disclosureOf(requester, orderId, 'PRINT'),
      resourceType: 'diagnostic_report',
    });

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: `resultados-orden-${subject.data.number}-${clinicalDateOf(subject.data.requestedAt)}.pdf`,
    };
  }

  /**
   * DOC-002, DOC-007, DOC-014. Emits the artefact: composes it once and files
   * the bytes.
   *
   * ⚠️ THE HASH IS TAKEN OF WHAT IS STORED, IN THE SAME BREATH. Hashing a
   * second composition — or letting the caller send one — would produce a
   * `sha256` that describes a file nobody has, which is the one thing this
   * column must never do (SC-061).
   */
  async emit(
    request: RenderRequest | SupersedeRequest,
    requester: ScopedRequester,
    electronicSignature?: ElectronicSignatureRequest,
  ): Promise<DocumentRenderSummary> {
    const { subject, images, template, layout, siteId, city } =
      await this.prepare(request, requester.sites, {
        electronicSignature: electronicSignature !== undefined,
      });

    assertIssuable(subject);

    // DOC-139, DOC-143. Asked BEFORE painting: a refusal files nothing.
    const grant =
      electronicSignature === undefined
        ? null
        : await this.signing.grant(subject, requester);

    const issuedAt = new Date();
    const metadata = {
      title: layout.frame.title,
      author: layout.frame.establishmentName,
      // DOC-024. The instant of EMISSION, and the very same one that goes into
      // the row: two clocks would make the file and the archive disagree about
      // when the document was produced.
      createdAt: issuedAt,
    };

    let content: Buffer;
    let signature: NewRenderSignature | null = null;
    if (grant === null || electronicSignature === undefined) {
      content = await this.renderer.render(layout, images, metadata);
    } else {
      // DOC-138, DOC-141. The PDF composed to be signed is filed ONLY signed:
      // if the signature fails, the throw discards it (DOC-100).
      const painted = await this.renderer.renderForSignature(layout, images, metadata); // prettier-ignore
      if (painted.signatureBox === null) {
        throw new ElectronicSignatureNotAvailableError();
      }
      const signed = await this.signing.sign(
        grant,
        painted.content,
        painted.signatureBox,
        electronicSignature.password,
        { reason: signatureReasonOf(subject.kind), location: city },
        requester,
      );
      // DOC-138. A PAdES signature is an incremental update: what comes back
      // starts with the very bytes composed here, or the clinical content
      // filed would be whatever another process returned.
      if (!startsWith(signed.content, painted.content)) {
        throw new ElectronicSignatureUnavailableError();
      }
      content = signed.content;
      signature = {
        certificateId: grant.certificate.id,
        level: signed.level,
        timestamp: signed.timestamp,
        tsa: signed.tsa,
      };
    }

    const supersedes = 'supersedesId' in request ? request : null;

    // DOC-002, DOC-091. The artefact and the row saying who produced it, in one
    // transaction. If the trail cannot be written, the artefact is not filed.
    return this.documents.saveRender(
      {
        kind: request.kind,
        templateId: template.id,
        templateVersion: template.version,
        subjectId: request.subjectId,
        siteId,
        content,
        sha256: sha256Of(content),
        issuedById: requester.userId,
        supersedesId: supersedes?.supersedesId ?? null,
        // DOC-108. The written reason, or the one of its cause.
        supersedeReason:
          supersedes === null
            ? null
            : supersedes.reason?.trim() ||
              // DOC-145. Regenerated to be signed, unless it corrects.
              (signature !== null && supersedes.cause !== 'CORRECTION'
                ? SIGNED_REASON
                : supersedeReasonOf(subject, supersedes.cause ?? 'AUTOMATIC')),
        signature,
      },
      isClinicalDocumentKind(subject.kind)
        ? disclosureOf(requester, request.subjectId, 'CREATE')
        : null,
    );
  }

  /**
   * DOC-109. After an annulment, files the PDF that replaces the CURRENT one
   * —the archived render no later one replaces—, with the mark the layout
   * prints and the reason of its cause. `null` when nothing was archived:
   * there is no paper to replace, and the next emission carries the mark
   * anyway.
   *
   * It throws like `emit` does. Not throwing into the annulment is the job of
   * the port's adapter (`AnnulledDocumentArchiverService`), not of this.
   */
  async archiveReplacement(
    request: ReplacementRequest,
    requester: ScopedRequester,
  ): Promise<DocumentRenderSummary | null> {
    const renders = await this.documents.listRendersOfSubject(
      request.subjectId,
      request.kind,
      requester.sites,
    );
    const replaced = new Set(renders.map((render) => render.supersedesId));
    const current = renders.find((render) => !replaced.has(render.id));
    if (current === undefined) return null;

    return this.emit(
      {
        kind: request.kind,
        subjectId: request.subjectId,
        supersedesId: current.id,
        cause: request.cause === 'CORRECTION' ? 'CORRECTION' : 'AUTOMATIC',
      },
      requester,
    );
  }

  /**
   * DOC-092. The metadata. Deliberately NOT audited: it carries no clinical
   * datum — a class, a size, a hash, an instant and an author.
   *
   * ⚠️ `allowed` IS AN AUTHORISATION CHECK AND NOT A CONVENIENCE (DOC-090). The
   * RIDE is served under `billing:read` and the clinical documents under
   * `record:read`, and an artefact is found by an identifier that says nothing
   * about which of the two it is. Without this, whoever bills could ask for the
   * metadata of a receta by passing its id to the RIDE route — the permission
   * would pass, because the permission is on the ROUTE and the kind is in the
   * ROW.
   */
  async metadata(
    renderId: string,
    allowed: readonly DocumentKind[],
    requester: ScopedRequester,
  ): Promise<DocumentRenderSummary> {
    const summary = await this.documents.findRenderSummary({
      renderId,
      sites: requester.sites,
    });
    if (summary === null || !allowed.includes(summary.kind)) {
      // The same answer for «no existe», «no es de su sede» and «no es de esa
      // clase»: telling them apart would confirm the existence of documents the
      // caller may not see, one guessed identifier at a time.
      throw new DocumentRenderNotFoundError();
    }
    return summary;
  }

  /**
   * DOC-006, DOC-091. Reprinting: THE STORED BYTES.
   *
   * Nothing here recomposes anything. Ley 67 art. 8(b) keeps «el formato en el
   * que se haya generado», and a recomposition is a different file — a different
   * template version, a different tariff, a different date in the metadata — so
   * it would no longer be the document somebody held.
   */
  async content(
    renderId: string,
    allowed: readonly DocumentKind[],
    requester: ScopedRequester,
  ): Promise<StoredDocument> {
    /**
     * DOC-091. THE TRAIL IS WRITTEN IN THE SAME TRANSACTION AS THE READ, so the
     * bytes leave only if the row saying who took them was written.
     *
     * The kind is not known until the row is read, so the disclosure is handed
     * over unconditionally and the adapter decides: nothing found, nothing
     * recorded; a RIDE found, nothing recorded either, because a tax document
     * is not clinical content and this table exists to watch who reads a chart.
     */
    const stored = await this.documents.findRenderContent(
      { renderId, sites: requester.sites },
      disclosureOf(requester, renderId, 'PRINT'),
    );
    if (stored === null || !allowed.includes(stored.kind)) {
      // DOC-090 again, and here it matters more: what would have travelled is
      // the FILE. The trail row was written inside the transaction and stays —
      // an attempt to reach a document of the wrong class is exactly the thing
      // an investigation wants to find.
      throw new DocumentRenderNotFoundError();
    }
    return stored;
  }

  /** The artefacts of one subject, newest first. */
  /** DOC-144. Whether the caller may sign this document now (see `PractitionerSigningService.canSign`). */
  async signable(
    request: RenderRequest,
    requester: ScopedRequester,
  ): Promise<boolean> {
    const subject = await this.sources.findSubject({
      kind: request.kind,
      subjectId: request.subjectId,
      sites: requester.sites,
    });
    if (subject === null) throw new DocumentSubjectNotFoundError();
    return this.signing.canSign(subject, requester.userId);
  }

  async history(
    request: RenderRequest,
    requester: ScopedRequester,
  ): Promise<readonly DocumentRenderSummary[]> {
    // AU-072. A receta, order or certificate outside the caller's sites is
    // «not found», like its document: an empty list would answer «it exists».
    const subject = await this.sources.findSubject({
      kind: request.kind,
      subjectId: request.subjectId,
      sites: requester.sites,
    });
    if (subject === null) throw new DocumentSubjectNotFoundError();
    return this.documents.listRendersOfSubject(
      request.subjectId,
      request.kind,
      requester.sites,
    );
  }

  /**
   * DOC-030. Every published version of every kind, newest version first within
   * a kind; the current one is the first of its kind (DOC-031).
   */
  listTemplates(): Promise<readonly DocumentTemplate[]> {
    return this.documents.listTemplates();
  }

  /** DOC-030, DOC-034 to DOC-036. Publishes the next version of a kind. */
  async publishTemplate(
    kind: TemplateKind,
    slots: TemplateSlots,
    requester: ScopedRequester,
  ): Promise<DocumentTemplate> {
    assertSlotsAreValid(slots);
    return this.documents.publishTemplate({
      ...slots,
      kind,
      publishedById: requester.userId,
    });
  }

  /**
   * DOC-039. One identity for the four classes (D-095.3): the next version of
   * each, in one transaction, so no receta goes out with the new colour while
   * the certificate still carries the old one. Every kind that HAS a template:
   * the credit note's RIDE borrows the invoice's (SRI-089).
   */
  async publishTemplateForAllKinds(
    slots: TemplateSlots,
    requester: ScopedRequester,
  ): Promise<DocumentTemplate[]> {
    assertSlotsAreValid(slots);
    return this.documents.publishTemplates(
      TEMPLATE_KINDS.map((kind) => ({
        ...slots,
        kind,
        publishedById: requester.userId,
      })),
    );
  }

  /**
   * DOC-038. The PDF a template WOULD produce: the clinic's real identity,
   * these slots, and content that is invented and says so. Nothing is stored
   * and nothing is audited — no person's data leaves in it.
   */
  async previewTemplate(
    kind: TemplateKind,
    slots: TemplateSlots,
  ): Promise<RenderedDocument> {
    assertSlotsAreValid(slots);

    // The first active site: a global route takes no site (D-023, AU-011).
    const site = await this.sources.firstActiveSiteId();
    const context =
      site === null ? null : await this.sources.contextForSite(site);
    if (context === null) throw new DocumentSubjectNotFoundError();

    // A preview is not an act: the clock is the honest instant, as in a draft.
    const now = new Date();
    const template: DocumentTemplate = {
      ...slots,
      id: 'preview',
      kind,
      version: 0,
      publishedAt: now,
    };
    const composed = composeLayout(sampleSubject(kind, now), context, template);
    // DOC-038. The letterhead is real; the paper must say it is not.
    const layout = {
      ...composed,
      frame: { ...composed.frame, watermark: SAMPLE_MARK },
    };
    const content = await this.renderer.render(
      layout,
      { logo: context.establishment.logo, seal: null, signature: null },
      {
        title: layout.frame.title,
        author: layout.frame.establishmentName,
        createdAt: now,
      },
    );

    return {
      content,
      mimeType: 'application/pdf',
      sha256: sha256Of(content),
      fileName: fileNameFor(kind, 0, 'muestra'),
    };
  }

  // ── composition ──────────────────────────────────────────────────────────

  /**
   * Everything a document needs, gathered once.
   *
   * THE SITE COMES FROM THE SUBJECT AND NEVER FROM THE REQUEST. A caller who
   * could name the site would be choosing which establishment's letterhead
   * their receta carries, which is the one thing art. 10 forbids: «en ningún
   * caso pueden ser utilizadas en otros establecimientos de salud».
   */
  private async prepare(
    request: RenderRequest,
    sites: SiteScopeFilter,
    options: LayoutOptions = {},
  ) {
    const subject = await this.sources.findSubject({
      kind: request.kind,
      subjectId: request.subjectId,
      sites,
    });
    if (subject === null) throw new DocumentSubjectNotFoundError();

    const siteId = subject.data.siteId;
    const context = await this.sources.contextForSite(siteId);
    if (context === null) throw new DocumentSubjectNotFoundError();

    // SRI-089. The credit note's RIDE is composed with the INVOICE RIDE's
    // current template: one visual identity (D-095.3), and no second template
    // the administration would have to keep in step with the first. The row
    // it files still says CREDIT_NOTE_RIDE and points at the credit note;
    // only the letterhead is borrowed, and its id and version are recorded.
    const templateKind = templateKindOf(request.kind);
    const template = await this.documents.findCurrentTemplate(templateKind);
    if (template === null) {
      throw new DocumentTemplateNotPublishedError(templateKind);
    }

    const images: LayoutImages = {
      logo: context.establishment.logo,
      seal: signerOf(subject)?.seal ?? null,
      signature: signerOf(subject)?.signature ?? null,
    };

    return {
      subject,
      siteId,
      city: context.city,
      template,
      images,
      layout: composeLayout(subject, context, template, options),
    };
  }
}

/** DOC-091. Who took what, from where. Never a cedula (REQ-110). */
function disclosureOf(
  requester: ScopedRequester,
  resourceId: string,
  action: DisclosureRecord['action'],
): DisclosureRecord {
  return {
    userId: requester.userId,
    resourceId,
    action,
    ip: requester.ip,
    userAgent: requester.userAgent,
  };
}

/** SC-061. Lowercase hex, which is what `document_render_sha256_format` demands. */
function sha256Of(content: Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

/** What the browser saves the file as. Never carries a patient's name. */
function fileNameFor(
  kind: DocumentKind,
  version: number,
  suffix?: string,
): string {
  const stem = kind.toLowerCase().replace(/_/g, '-');
  return [stem, `v${version}`, suffix].filter(Boolean).join('-') + '.pdf';
}

/** The practitioner whose seal the document carries, if it carries one. */
function signerOf(subject: DocumentSubject) {
  switch (subject.kind) {
    case 'PRESCRIPTION':
      return subject.data.prescriber;
    case 'SERVICE_ORDER':
      return subject.data.orderedBy;
    case 'MEDICAL_CERTIFICATE':
      return subject.data.issuedBy;
    case 'ENCOUNTER_SUMMARY':
    case 'PATIENT_INSTRUCTIONS':
    case 'ORDER_RESULTS':
      // DOC-126 (D-348 §2). Nobody signs the results: a transcription.
      // AS-410. The patient's sheet is a paper to read at home, not signed.
      // DOC-115 (D-139.4). Nobody signs the summary: no seal travels with it.
      return null;
    case 'CLINICAL_FORM':
      // EN-243. Whoever issued the 053 or 007 signed it.
      return subject.data.signer;
    case 'INVOICE_RIDE':
    case 'CREDIT_NOTE_RIDE':
      // A tax document is not signed by a practitioner. Returning `null` rather
      // than reaching for «somebody» is what keeps a doctor's seal off an
      // invoice.
      return null;
  }
}

/**
 * DOC-014. What may be filed.
 *
 * ⚠️ THE LIST IS PER KIND AND IT IS AN ALLOWLIST. «Everything except DRAFT»
 * would file whatever state somebody adds next, and the state somebody adds
 * next is exactly the one nobody thought about.
 */
function assertIssuable(subject: DocumentSubject): void {
  switch (subject.kind) {
    case 'PRESCRIPTION':
      // A receta is a document from the moment it is issued. `CANCELLED` is
      // filed too: art. 70 annuls a receta that is in somebody's hand, and the
      // paper that has to be produced during a control is that one.
      if (!['ACTIVE', 'COMPLETED', 'CANCELLED'].includes(subject.data.status)) {
        throw new DocumentSubjectNotIssuableError(subject.data.status);
      }
      return;
    case 'INVOICE_RIDE':
      // The RIDE of a `DRAFT` invoice has no sequential and no access key: it
      // is not a voucher, it is a quotation with the wrong title.
      if (subject.data.status === 'DRAFT') {
        throw new DocumentSubjectNotIssuableError(subject.data.status);
      }
      return;
    case 'CREDIT_NOTE_RIDE':
      // SRI-089, SRI-071. A credit note is written already issued, with its
      // number: issued, authorised or refused, its RIDE says which. Any other
      // state is one nobody thought about yet.
      if (!['ISSUED', 'AUTHORISED', 'REJECTED'].includes(subject.data.status)) {
        throw new DocumentSubjectNotIssuableError(subject.data.status);
      }
      return;
    case 'SERVICE_ORDER':
    case 'MEDICAL_CERTIFICATE':
      // Both exist only once they have been written: there is no draft state
      // for either, so there is nothing to refuse.
      return;
  }
}

function startsWith(content: Buffer, prefix: Buffer): boolean {
  return (
    content.length > prefix.length &&
    content.subarray(0, prefix.length).equals(prefix)
  );
}

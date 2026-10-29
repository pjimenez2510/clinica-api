import { Inject, Injectable } from '@nestjs/common';

import {
  ACCESS_AUDIT_RECORDER,
  type AccessAuditRecorder,
} from '../../../shared/audit/access-audit.port';
import type {
  NoteDraftWrite,
  NoteDraftWriter,
  TransactionScope,
} from '../../../shared/clinical/note-draft-writer.port';
import { assertRevision } from '../../../shared/domain/errors/record-changed.error';
import { draftContent } from '../domain/background-snapshot';
import { assertEditable } from '../domain/clinical-note';
import {
  CLINICAL_NOTE_REPOSITORY,
  type ClinicalNoteRepository,
} from '../domain/clinical-note.repository';

/**
 * AS-549. The port `assistant` writes through for «Aceptar las N»: the same
 * write as `ClinicalNoteService.updateDraft` (EN-023, EN-281, EN-169), with
 * its one `UPDATE` in the trail, and the sections' acceptance inside its
 * transaction.
 *
 * APART FROM `ClinicalNoteService` because that one asks the assistant at a
 * signature (`ASSISTANT_AT_SIGNING`), and the assistant asks this: through
 * the service, each would wait for the other to be built.
 */
@Injectable()
export class ClinicalNoteDraftWriter implements NoteDraftWriter {
  constructor(
    @Inject(CLINICAL_NOTE_REPOSITORY)
    private readonly notes: ClinicalNoteRepository,
    @Inject(ACCESS_AUDIT_RECORDER)
    private readonly audit: AccessAuditRecorder,
  ) {}

  async writeDraft(
    write: NoteDraftWrite,
    within: (scope: TransactionScope) => Promise<void>,
  ): Promise<{ revision: number }> {
    const updated = await this.notes.updateDraft(
      { encounterId: write.encounterId, noteId: write.noteId, sites: write.sites }, // prettier-ignore
      draftContent(write.content),
      (note) => {
        // Signed first: «ya está firmada» says more than «cambió».
        assertEditable(note.status);
        assertRevision(note.revision, write.revision);
      },
      within,
    );
    await this.audit.record({
      userId: write.userId,
      resourceType: 'clinical_note',
      resourceId: updated.id,
      action: 'UPDATE',
      ip: write.ip,
      userAgent: write.userAgent,
    });
    return { revision: updated.revision };
  }
}

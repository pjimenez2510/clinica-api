import { describe, expect, it, vi } from 'vitest';

import { RecordChangedError } from '../../../shared/domain/errors/record-changed.error';
import { NoteAlreadySignedError } from '../domain/encounter.errors';

import { ClinicalNoteDraftWriter } from './clinical-note-draft.writer';

const NOTE = { id: 'note-1', status: 'DRAFT', revision: 3 };

function writer(note: { status: string; revision: number } = NOTE) {
  const within = vi.fn(() => Promise.resolve());
  const notes = {
    updateDraft: vi.fn(
      async (
        _query: unknown,
        content: Record<string, unknown>,
        decide: (n: unknown) => void,
        inside?: (scope: never) => Promise<void>,
      ) => {
        decide(note);
        await inside?.(undefined as never);
        return { ...NOTE, revision: note.revision + 1, content };
      },
    ),
  };
  const subject = new ClinicalNoteDraftWriter(notes as never);
  return { subject, notes, within };
}

const WRITE = {
  encounterId: 'enc-1',
  noteId: 'note-1',
  content: { motivoConsulta: 'Dolor de garganta.' },
  revision: 3,
  userId: 'user-1',
  sites: ['site-1'],
};

describe('ClinicalNoteDraftWriter', () => {
  it('AS-549 EN-319 writes the draft with the revision read, runs `within` in its transaction and hands it the UPDATE row', async () => {
    const { subject, notes, within } = writer();

    await expect(subject.writeDraft(WRITE, within)).resolves.toEqual({ revision: 4 }); // prettier-ignore

    expect(notes.updateDraft).toHaveBeenCalledWith(
      {
        encounterId: 'enc-1',
        noteId: 'note-1',
        sites: ['site-1'],
        // EN-319. The row travels with the write, for its transaction.
        audit: { userId: 'user-1', resourceType: 'clinical_note', action: 'UPDATE', ip: undefined, userAgent: undefined }, // prettier-ignore
      },
      { motivoConsulta: 'Dolor de garganta.' },
      expect.any(Function),
      within,
    );
    expect(within).toHaveBeenCalledTimes(1);
  });

  it('AS-549 EN-281 EN-023 another revision, or a signed note: refused and `within` never runs', async () => {
    const changed = writer({ status: 'DRAFT', revision: 5 });
    await expect(changed.subject.writeDraft(WRITE, changed.within)).rejects.toBeInstanceOf(RecordChangedError); // prettier-ignore
    expect(changed.within).not.toHaveBeenCalled();

    const signed = writer({ status: 'SIGNED', revision: 3 });
    await expect(signed.subject.writeDraft(WRITE, signed.within)).rejects.toBeInstanceOf(NoteAlreadySignedError); // prettier-ignore
  });
});

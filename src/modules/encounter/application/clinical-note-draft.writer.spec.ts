import { describe, expect, it, vi } from 'vitest';

import { RecordChangedError } from '../../../shared/domain/errors/record-changed.error';
import { NoteAlreadySignedError } from '../domain/encounter.errors';

import { ClinicalNoteDraftWriter } from './clinical-note-draft.writer';

const NOTE = { id: 'note-1', status: 'DRAFT', revision: 3 };

function writer(note: { status: string; revision: number } = NOTE) {
  const audits: unknown[] = [];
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
  const subject = new ClinicalNoteDraftWriter(notes as never, {
    record: (entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  });
  return { subject, notes, audits, within };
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
  it('AS-549 writes the draft with the revision read, runs `within` in its transaction and leaves one UPDATE', async () => {
    const { subject, notes, audits, within } = writer();

    await expect(subject.writeDraft(WRITE, within)).resolves.toEqual({ revision: 4 }); // prettier-ignore

    expect(notes.updateDraft).toHaveBeenCalledWith(
      { encounterId: 'enc-1', noteId: 'note-1', sites: ['site-1'] },
      { motivoConsulta: 'Dolor de garganta.' },
      expect.any(Function),
      within,
    );
    expect(within).toHaveBeenCalledTimes(1);
    expect(audits).toEqual([expect.objectContaining({ resourceType: 'clinical_note', resourceId: 'note-1', action: 'UPDATE', userId: 'user-1' })]); // prettier-ignore
  });

  it('AS-549 EN-281 EN-023 another revision, or a signed note: refused, `within` never runs, nothing in the trail', async () => {
    const changed = writer({ status: 'DRAFT', revision: 5 });
    await expect(changed.subject.writeDraft(WRITE, changed.within)).rejects.toBeInstanceOf(RecordChangedError); // prettier-ignore
    expect(changed.within).not.toHaveBeenCalled();
    expect(changed.audits).toHaveLength(0);

    const signed = writer({ status: 'SIGNED', revision: 3 });
    await expect(signed.subject.writeDraft(WRITE, signed.within)).rejects.toBeInstanceOf(NoteAlreadySignedError); // prettier-ignore
  });
});

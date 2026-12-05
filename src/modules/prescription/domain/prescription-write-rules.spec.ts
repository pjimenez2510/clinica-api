import { describe, expect, it } from 'vitest';

import { RecordChangedError } from '../../../shared/domain/errors/record-changed.error';

import {
  ControlledSubstanceNotPrescribableError,
  PrescriptionDraftOfAnotherPrescriberError,
  PrescriptionEncounterNotOpenError,
  PrescriptionNotEditableError,
  PrescriptionOfAnotherPrescriberError,
} from './prescription.errors';
import {
  assertCorrectable,
  assertDraftOfPrescriber,
  assertDraftRewritable,
  assertNoControlledLine,
  assertRestorable,
  type LockedPrescription,
} from './prescription-write-rules';

/**
 * Audit M16 (BB-10). What the adapter decided inside five transactions, on the
 * locked rows, now decided here without a database: the adapter locks, reads
 * this snapshot and calls.
 */
const PRESCRIBER = 'prescriber-1';
const OTHER = 'prescriber-2';

function locked(
  over: Partial<LockedPrescription & { revision: number }> = {},
): LockedPrescription & { revision: number } {
  return {
    status: 'DRAFT',
    prescriberId: PRESCRIBER,
    encounterStatus: 'OPEN',
    revision: 3,
    ...over,
  };
}

describe('reescribir un borrador', () => {
  const mine = { prescriberId: PRESCRIBER, revision: 3 };
  const theirs = { prescriberId: OTHER, revision: 3 };

  it('PR-005 sólo un borrador se reescribe, y el error nombra el estado', () => {
    expect(() =>
      assertDraftRewritable(locked({ status: 'ACTIVE' }), mine),
    ).toThrow(PrescriptionNotEditableError);
    expect(() => assertDraftRewritable(locked(), mine)).not.toThrow();
  });

  it('PR-100 el borrador de otro prescriptor no se reescribe', () => {
    expect(() => assertDraftRewritable(locked(), theirs)).toThrow(
      PrescriptionDraftOfAnotherPrescriberError,
    );
  });

  it('PR-002 no se reescribe en una atención que ya no admite recetar', () => {
    expect(() =>
      assertDraftRewritable(locked({ encounterStatus: 'COMPLETED' }), mine),
    ).toThrow(PrescriptionEncounterNotOpenError);
    expect(() =>
      assertDraftRewritable(locked({ encounterStatus: 'ON_HOLD' }), mine),
    ).not.toThrow();
  });

  it('PR-121 la reescritura de otra pestaña no se pisa, y se juzga antes que la atención', () => {
    expect(() =>
      assertDraftRewritable(locked({ encounterStatus: 'COMPLETED' }), {
        prescriberId: PRESCRIBER,
        revision: 2,
      }),
    ).toThrow(RecordChangedError);
  });

  it('PR-005 el estado se juzga antes que el prescriptor', () => {
    expect(() =>
      assertDraftRewritable(locked({ status: 'CANCELLED' }), theirs),
    ).toThrow(PrescriptionNotEditableError);
  });

  it('PR-100 el prescriptor se juzga antes que la revisión: a otro no se le dice que la suya está vieja', () => {
    expect(() =>
      assertDraftRewritable(locked(), { prescriberId: OTHER, revision: 2 }),
    ).toThrow(PrescriptionDraftOfAnotherPrescriberError);
  });
});

describe('corregir una receta emitida', () => {
  it('PR-109 sólo se corrige lo vigente', () => {
    expect(() => assertCorrectable(locked(), PRESCRIBER)).toThrow(
      PrescriptionNotEditableError,
    );
    expect(() =>
      assertCorrectable(locked({ status: 'ACTIVE' }), PRESCRIBER),
    ).not.toThrow();
  });

  it('PR-109 la receta de otro profesional no se corrige', () => {
    expect(() =>
      assertCorrectable(locked({ status: 'ACTIVE' }), OTHER),
    ).toThrow(PrescriptionOfAnotherPrescriberError);
  });

  it('PR-109 el estado se juzga antes que el profesional, y el profesional antes que la atención', () => {
    expect(() => assertCorrectable(locked(), OTHER)).toThrow(
      PrescriptionNotEditableError,
    );
    expect(() =>
      assertCorrectable(
        locked({ status: 'ACTIVE', encounterStatus: 'COMPLETED' }),
        OTHER,
      ),
    ).toThrow(PrescriptionOfAnotherPrescriberError);
  });

  it('PR-002 el borrador nuevo nace en la misma atención: tiene que admitirlo', () => {
    expect(() =>
      assertCorrectable(
        locked({ status: 'ACTIVE', encounterStatus: 'DISCONTINUED' }),
        PRESCRIBER,
      ),
    ).toThrow(PrescriptionEncounterNotOpenError);
  });
});

describe('recuperar y descartar un borrador', () => {
  it('PR-107 sólo vuelve lo descartado', () => {
    expect(() => assertRestorable(locked(), PRESCRIBER)).toThrow(
      PrescriptionNotEditableError,
    );
    expect(() =>
      assertRestorable(locked({ status: 'DISCARDED' }), PRESCRIBER),
    ).not.toThrow();
  });

  it('PR-107 el descartado de otro prescriptor no vuelve, ni vuelve a una atención cerrada', () => {
    expect(() =>
      assertRestorable(locked({ status: 'DISCARDED' }), OTHER),
    ).toThrow(PrescriptionDraftOfAnotherPrescriberError);
    expect(() =>
      assertRestorable(
        locked({ status: 'DISCARDED', encounterStatus: 'COMPLETED' }),
        PRESCRIBER,
      ),
    ).toThrow(PrescriptionEncounterNotOpenError);
  });

  it('PR-107 el estado se juzga antes que el prescriptor, y el prescriptor antes que la atención', () => {
    expect(() => assertRestorable(locked(), OTHER)).toThrow(
      PrescriptionNotEditableError,
    );
    expect(() =>
      assertRestorable(
        locked({ status: 'DISCARDED', encounterStatus: 'COMPLETED' }),
        OTHER,
      ),
    ).toThrow(PrescriptionDraftOfAnotherPrescriberError);
  });

  it('PR-107 sólo su prescriptor descarta el borrador', () => {
    expect(() => assertDraftOfPrescriber(PRESCRIBER, OTHER)).toThrow(
      PrescriptionDraftOfAnotherPrescriberError,
    );
    expect(() => assertDraftOfPrescriber(PRESCRIBER, PRESCRIBER)).not.toThrow();
  });
});

describe('sustancia controlada al emitir', () => {
  it('PR-070 rechaza la primera línea controlada, numerada desde 1', () => {
    const items = [
      { conceptId: 'amoxicilina' },
      { conceptId: null },
      { conceptId: 'diazepam' },
    ];
    expect(() => assertNoControlledLine(items, new Set(['diazepam']))).toThrow(
      new ControlledSubstanceNotPrescribableError(3),
    );
    expect(() => assertNoControlledLine(items, new Set())).not.toThrow();
  });
});

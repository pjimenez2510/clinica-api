import { describe, expect, it } from 'vitest';

import {
  CLINICAL_DOCUMENT_KINDS,
  DOCUMENT_KINDS,
  RIDE_KINDS,
  isRequestableClinicalKind,
} from './document-kind';

describe('DOC-090 which kinds each permission serves', () => {
  it('DOC-090 a named clinical kind is requestable under record:read', () => {
    for (const kind of CLINICAL_DOCUMENT_KINDS) {
      expect(isRequestableClinicalKind(kind)).toBe(true);
    }
  });

  it('DOC-090 the RIDE, any other stored kind and an unknown name are not', () => {
    for (const kind of DOCUMENT_KINDS.filter(
      (k) => !(CLINICAL_DOCUMENT_KINDS as readonly string[]).includes(k),
    )) {
      expect(isRequestableClinicalKind(kind)).toBe(false);
    }
    expect(isRequestableClinicalKind('prescription')).toBe(false);
    expect(isRequestableClinicalKind('')).toBe(false);
  });

  it('DOC-090 billing:read serves the two tax documents and nothing clinical', () => {
    expect([...RIDE_KINDS].sort()).toEqual([
      'CREDIT_NOTE_RIDE',
      'INVOICE_RIDE',
    ]);
    for (const kind of RIDE_KINDS) {
      expect(isRequestableClinicalKind(kind)).toBe(false);
    }
  });
});

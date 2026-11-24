import { describe, expect, it } from 'vitest';

import { SERVICE_KINDS } from './billing.repository';
import { carriesOrderExtension } from './service-catalogue';

const AN_EXAM = { specimen: 'Sangre venosa' };

describe('BI-284 which new service carries an order extension', () => {
  it('BI-284 an exam and an imaging study carry it, with or without the extension sent', () => {
    for (const kind of ['LAB_EXAM', 'IMAGING'] as const) {
      expect(carriesOrderExtension(kind, AN_EXAM)).toBe(true);
      expect(carriesOrderExtension(kind, undefined)).toBe(true);
    }
  });

  it('BI-284 a procedure carries it only when it is sent with one', () => {
    expect(carriesOrderExtension('PROCEDURE', AN_EXAM)).toBe(true);
    expect(carriesOrderExtension('PROCEDURE', undefined)).toBe(false);
    expect(carriesOrderExtension('PROCEDURE', null)).toBe(false);
  });

  it('BI-284 no other kind carries it, even if an extension is sent', () => {
    const others = SERVICE_KINDS.filter(
      (k) => !['LAB_EXAM', 'IMAGING', 'PROCEDURE'].includes(k),
    );
    expect(others.length).toBeGreaterThan(0);
    for (const kind of others) {
      expect(carriesOrderExtension(kind, AN_EXAM)).toBe(false);
    }
  });
});

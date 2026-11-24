import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';

import { rawBodyOf } from './raw-body';
import { sendPdf, sendStored } from './send-file';

/** A response that records what was set on it. */
function responseDouble() {
  const sent: {
    status?: number;
    headers: Record<string, unknown>;
    body?: unknown;
  } = { headers: {} };
  const res = {
    status(code: number) {
      sent.status = code;
      return res;
    },
    setHeader(name: string, value: unknown) {
      sent.headers[name] = value;
      return res;
    },
    end(body: unknown) {
      sent.body = body;
      return res;
    },
  };
  return { res: res as unknown as Response, sent };
}

describe('serving a file (audit B10)', () => {
  it('DOC-006 a composed PDF goes inline, with its length, and never into a cache', () => {
    const { res, sent } = responseDouble();
    const content = Buffer.from('%PDF-1.7');

    sendPdf(res, {
      content,
      mimeType: 'application/pdf',
      fileName: 'receta-1.pdf',
    });

    expect(sent).toEqual({
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': content.byteLength,
        'Content-Disposition': 'inline; filename="receta-1.pdf"',
        'Cache-Control': 'no-store, private',
      },
      body: content,
    });
  });

  it('DOC-006 a stored artefact goes as stored, named by its kind and id, with its hash as ETag', () => {
    const { res, sent } = responseDouble();
    const content = Buffer.from('%PDF-1.7');

    sendStored(res, {
      id: 'render-1',
      kind: 'INVOICE_RIDE',
      content,
      mimeType: 'application/pdf',
      byteSize: 8,
      sha256: 'abc',
    });

    expect(sent).toEqual({
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Length': 8,
        'Content-Disposition': 'inline; filename="invoice-ride-render-1.pdf"',
        ETag: '"abc"',
        'Cache-Control': 'no-store, private',
      },
      body: content,
    });
  });
});

describe('the raw body of an upload (audit B10)', () => {
  const refusal = new Error('not a file of this kind');

  it('returns the buffer express.raw captured', () => {
    const bytes = Buffer.from([0x89, 0x50]);
    expect(rawBodyOf({ body: bytes } as Request, () => refusal)).toBe(bytes);
  });

  it('refuses with the caller own error when there is no buffer', () => {
    for (const body of [undefined, {}, 'text']) {
      expect(() => rawBodyOf({ body } as Request, () => refusal)).toThrow(
        refusal,
      );
    }
  });
});

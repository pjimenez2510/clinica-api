import { inflateSync } from 'node:zlib';

import sharp from 'sharp';
import { extractText, getDocumentProxy } from 'unpdf';
import { beforeAll, describe, expect, it } from 'vitest';

import { DocumentRenderFailedError } from '../domain/document.errors';
import { composeLayout } from '../domain/document-layout';
import { sampleSubject } from '../domain/document-samples';
import { PAGE_MARGIN_MM, millimetresToPoints } from '../domain/page-layout';
import { PdfKitDocumentRenderer } from './pdfkit-document.renderer';
import type { LayoutImages } from '../domain/document-rendering.port';
import type { StoredImage } from '../domain/document-image';
import type { DocumentHeader, DocumentLayout } from '../domain/page-layout';

/**
 * DOC-020 to DOC-024. THE PDF IS INSPECTED, NEVER BELIEVED.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY THIS TEST IS THE ONE THAT JUSTIFIES THE WHOLE `embedded-fonts.ts` FILE
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * PDFKit's fourteen standard fonts are METRICS ONLY: there is no outline data
 * to embed, so a document that uses them comes out with `/BaseFont /Helvetica`
 * and no `FontFile2` anywhere. PDF/A requires every font to be embedded, so such
 * a file is NOT PDF/A — and PDFKit does not warn: it produces a perfectly
 * legible PDF that fails only in a validator, months later, during an audit.
 *
 * These assertions look for the byte sequences that prove otherwise. They are
 * NECESSARY AND NOT SUFFICIENT — full conformance needs veraPDF, which is Java
 * and is SC-062's open question — but they close the failure mode that actually
 * happens, which is somebody adding a `doc.font('Helvetica')` line.
 */

const images: LayoutImages = { logo: null, seal: null, signature: null };

const header: DocumentHeader = {
  establishmentName: 'Centro de Especialidades Bahía',
  siteLine: null,
  establishmentRuc: null,
  establishmentAddress: null,
  establishmentPhone: null,
  establishmentEmail: null,
  operatingPermit: null,
  hasLogo: false,
  fields: [{ label: 'Permiso ACESS', value: '0000-0000' }],
};

const layout: DocumentLayout = {
  frame: {
    title: 'RECETA MÉDICA',
    reference: 'RX-7Q2K',
    confidential: true,
    accentColour: '#1f6f8b',
    establishmentName: 'Centro de Especialidades Bahía',
    header,
    hasLogo: false,
    footer: {
      text: 'Clínica de especialidades · Guayaquil',
      verification: {
        code: 'RX-7Q2K',
        url: 'https://clinica.example/verificar/RX-7Q2K',
      },
      notes: ['Copia de respaldo conservada cinco años'],
    },
    watermark: null,
  },
  blocks: [
    { kind: 'heading', text: 'Paciente' },
    {
      kind: 'fields',
      columns: 2,
      entries: [
        { label: 'Apellidos y nombres', value: 'Guamán Andrade María José' },
        { label: 'Edad', value: '1 año 2 meses' },
      ],
    },
    { kind: 'rule' },
    {
      kind: 'table',
      columns: [
        { header: '#', width: 0.1, align: 'right' },
        { header: 'Medicamento (DCI)', width: 0.5 },
        { header: 'Cantidad', width: 0.4, align: 'right' },
      ],
      rows: [['1', 'Amoxicilina', '20 (veinte)']],
    },
    {
      kind: 'signature',
      caption: 'Firma y sello del profesional',
      image: null,
    },
    { kind: 'spacer', millimetres: 4 },
  ],
  instructionsSheet: null,
};

/** DOC-073. The same document, as a receta: with the patient's sheet. */
const receta: DocumentLayout = {
  ...layout,
  instructionsSheet: {
    title: 'INDICACIONES PARA EL PACIENTE',
    reference: 'Receta N.º 128 · no válida para dispensar',
    caption: 'Indicaciones para el paciente',
    identification: [
      { label: 'Paciente', value: 'Guamán Andrade María José' },
      { label: 'Fecha', value: '20/08/2026' },
    ],
    blocks: [{ kind: 'paragraph', text: 'Tomar con alimentos' }],
  },
};

const metadata = {
  title: 'RECETA MÉDICA',
  author: 'Centro de Especialidades Bahía',
  createdAt: new Date('2026-08-21T01:00:00Z'),
};

const renderer = new PdfKitDocumentRenderer();

describe('DOC-020 a DOC-024 el artefacto es PDF/A-1b de verdad', () => {
  it('DOC-020 produce un PDF 1.4, que es sobre el que se define PDF/A-1', async () => {
    const pdf = await renderer.render(layout, images, metadata);
    expect(pdf.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  });

  it('DOC-021 incrusta la fuente: el fichero lleva FontFile2 y NO nombra Helvetica', async () => {
    // THE ASSERTION THAT PAYS FOR `embedded-fonts.ts`. Without the registered
    // TTF this same document comes out with `/BaseFont /Helvetica` and no
    // `FontFile2` — legible, and not PDF/A.
    const pdf = await renderer.render(layout, images, metadata);
    const raw = pdf.toString('latin1');

    expect(raw).toContain('FontFile2');
    expect(raw).not.toContain('Helvetica');
    expect(raw).not.toContain('Times-Roman');
    expect(raw).not.toContain('Courier');
  });

  it('DOC-025 incrusta Source Sans 3 y Source Serif 4, y ninguna otra fuente', async () => {
    // D-095.2. The subset prefix varies (`ABCDEF+`); the family name does not.
    const raw = (await renderer.render(layout, images, metadata)).toString(
      'latin1',
    );
    const families = new Set(
      [...raw.matchAll(/\/BaseFont \/(?:[A-Z]{6}\+)?([A-Za-z0-9-]+)/g)].map(
        (match) => match[1],
      ),
    );

    expect(families).toContain('SourceSans3-Regular');
    expect(families).toContain('SourceSerif4-Semibold');
    expect(
      [...families].every(
        (family) =>
          family?.startsWith('SourceSans3-') ||
          family?.startsWith('SourceSerif4-'),
      ),
    ).toBe(true);
  });

  it('DOC-022 lleva el OutputIntent con el perfil sRGB y los metadatos pdfaid', async () => {
    const raw = (await renderer.render(layout, images, metadata)).toString(
      'latin1',
    );

    expect(raw).toContain('OutputIntent');
    expect(raw).toContain('GTS_PDFA1');
    expect(raw).toContain('sRGB IEC61966-2.1');
    expect(raw).toContain('pdfaid');
    expect(raw).toContain('<pdfaid:part>1</pdfaid:part>');
    expect(raw).toContain('<pdfaid:conformance>B</pdfaid:conformance>');
  });

  it('DOC-023 no cifra el documento', async () => {
    // PDF/A-1b forbids encryption outright.
    const raw = (await renderer.render(layout, images, metadata)).toString(
      'latin1',
    );
    expect(raw).not.toContain('/Encrypt');
  });

  it('DOC-024 fija la fecha de creación al instante de emisión, no al reloj', async () => {
    // Two identical documents produced from the same act have to be the same
    // file; a `new Date()` inside the renderer would make the `sha256`
    // meaningless.
    const raw = (await renderer.render(layout, images, metadata)).toString(
      'latin1',
    );
    // PDFKit writes `D:YYYYMMDDHHmmssZ` in UTC.
    expect(raw).toContain('D:20260821010000Z');
  });

  it('DOC-024 lleva el título y el establecimiento en sus metadatos', async () => {
    const raw = (await renderer.render(layout, images, metadata)).toString(
      'latin1',
    );
    expect(raw).toContain('/Title');
    expect(raw).toContain('/Author');
  });
});

describe('DOC-070, DOC-071, DOC-073 la geometría de la página', () => {
  it('DOC-070 compone en A4 vertical', async () => {
    const raw = (await renderer.render(layout, images, metadata)).toString(
      'latin1',
    );
    // 595.28 × 841.89 points is A4. PDFKit rounds to two decimals.
    expect(raw).toMatch(/MediaBox[^\]]*595\.28[^\]]*841\.89/);
  });

  it('DOC-071 numera todas las páginas, incluida la única', async () => {
    const pdf = await renderer.render(layout, images, metadata);
    // The text is subset-encoded, so the string is not searchable in the bytes.
    // What IS checkable is that exactly one page object exists and that the
    // second pass ran without leaving the document unflushed.
    const raw = pdf.toString('latin1');
    expect(raw).toContain('/Count 1');
    expect(pdf.byteLength).toBeGreaterThan(1000);
  });

  it('DOC-073 la receta ya no dibuja línea de corte: las indicaciones van en su hoja', async () => {
    // The dashed cut line was a `[4 3] 0 d` dash operator; no stroke of the
    // receta is dashed now.
    const pdf = await renderer.render(receta, images, metadata);
    expect(contentOf(pdf)).not.toMatch(/\[4 3\] 0 d/);
    expect((await getDocumentProxy(new Uint8Array(pdf))).numPages).toBe(2);
  });

  it('DOC-071 pagina cuando el contenido no cabe, sin partir una línea', async () => {
    // Sixty prescription lines do not fit on one A4.
    const many: DocumentLayout = {
      ...layout,
      blocks: [
        {
          kind: 'table',
          columns: [
            { header: '#', width: 0.1, align: 'right' },
            { header: 'Medicamento (DCI)', width: 0.5 },
            { header: 'Cantidad', width: 0.4, align: 'right' },
          ],
          rows: Array.from({ length: 60 }, (_, index) => [
            String(index + 1),
            'Amoxicilina 500 mg tableta recubierta',
            '20 (veinte)',
          ]),
        },
      ],
    };

    const raw = (await renderer.render(many, images, metadata)).toString(
      'latin1',
    );
    expect(raw).not.toContain('/Count 1');
    expect(raw).toMatch(/\/Count [2-9]/);
  });
});

describe('DOC-073 PR-038 una receta corriente: la receta en la hoja 1 y las indicaciones en la 2', () => {
  it('DOC-073 PR-038 PR-040 una línea con signos de alarma, teléfono y recomendaciones ocupa dos hojas, y ninguna se mete en la otra', async () => {
    const issuedAt = new Date();
    const composed = composeLayout(
      sampleSubject('PRESCRIPTION', issuedAt),
      {
        siteName: 'Sede Centro',
        city: null,
        siteLine: null,
        verificationBaseUrl: 'https://clinica.example/verificar',
        establishment: {
          name: 'Centro de Especialidades Bahía',
          ruc: '0993123456001',
          addressLine: 'Av. 9 de Octubre 123',
          phone: '04-2345678',
          logo: null,
          keepsAccounting: true,
          specialTaxpayerResolution: null,
          withholdingAgentResolution: null,
          rimpeRegime: 'NONE',
          tradeName: null,
          email: null,
          operatingPermit: null,
          headOfficeAddress: null,
        },
      },
      {
        id: 'template-1',
        kind: 'PRESCRIPTION',
        version: 1,
        accentColour: '#1f6f8b',
        footerText: 'Clínica de especialidades · Guayaquil',
        headerFields: [],
        showEstablishmentRuc: true,
        showEstablishmentAddress: true,
        showEstablishmentPhone: true,
        publishedAt: issuedAt,
      },
    );

    const pdf = await renderer.render(composed, images, metadata);
    expect((await getDocumentProxy(new Uint8Array(pdf))).numPages).toBe(2);

    const first = await pageText(pdf, 1);
    const second = await pageText(pdf, 2);
    expect(first).toContain('Prescriptor');
    expect(first).not.toMatch(/indicaciones para el\s+paciente/i);
    expect(first).not.toContain('Signos de alarma');
    expect(second).toMatch(/indicaciones para el\s+paciente/i);
    expect(second).toContain('Signos de alarma');
    expect(second).toContain('Si aparece alguno, llame al');
    expect(second).toContain('Registro ACESS');
    expect(second).not.toContain('Prescriptor');
  });
});

describe('DOC-101 la firma nunca queda sola en una página', () => {
  it('DOC-101 CER-028 el título, los datos del profesional y la firma pasan juntos de página', async () => {
    const closing = 'E. Datos del profesional responsable';
    const caption = 'Firma (credencial del profesional en el sistema) y sello';
    const pagesOf = async (filler: number): Promise<string[]> => {
      const pdf = await renderer.render(
        {
          ...layout,
          instructionsSheet: null,
          blocks: [
            { kind: 'spacer', millimetres: filler },
            { kind: 'heading', text: closing },
            {
              kind: 'fields',
              columns: 3,
              entries: [
                { label: 'Fecha', value: '2026-10-01' }, // fecha-fija: texto impreso, no un instante
                { label: 'Hora', value: '02:40' },
                { label: 'Nombres y apellidos', value: 'Ana Torres' },
                { label: 'Número de documento', value: '1710034065' },
              ],
            },
            { kind: 'signature', caption, image: null },
          ],
        },
        images,
        metadata,
      );
      const proxy = await getDocumentProxy(new Uint8Array(pdf));
      const { text } = await extractText(proxy, { mergePages: false });
      return text;
    };

    let movedWhole = 0;
    // Across the bottom edge of the first page, every few millimetres.
    for (let filler = 170; filler <= 230; filler += 5) {
      const pages = await pagesOf(filler);
      const withHeading = pages.findIndex((page) => page.includes(closing));
      const withBox = pages.findIndex((page) => page.includes('credencial'));
      expect(withBox, `relleno de ${filler} mm`).toBe(withHeading);
      if (withHeading === 1) movedWhole += 1;
    }
    // Control: the sweep does push the group to the second page.
    expect(movedWhole).toBeGreaterThan(0);
  });
});

describe('DOC-076 las cajas no se parten ni pisan el pie', () => {
  const boxes = {
    kind: 'boxes' as const,
    left: [{ kind: 'paragraph' as const, text: 'Información adicional' }],
    right: [
      {
        kind: 'table' as const,
        columns: [
          { header: 'Subtotales', width: 0.7 },
          { header: 'Valor', width: 0.3, align: 'right' as const },
        ],
        rows: Array.from({ length: 10 }, (_, index) => [
          index === 9 ? 'VALOR TOTAL' : `SUBTOTAL ${index}`,
          '0.00',
        ]),
      },
    ],
  };
  const lines = (count: number) => ({
    kind: 'table' as const,
    columns: [{ header: 'Descripción', width: 1 }],
    rows: Array.from({ length: count }, (_, index) => [`Línea ${index + 1}`]),
  });
  const pagesOf = async (pdf: Buffer): Promise<string[]> => {
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    return (await extractText(proxy, { mergePages: false })).text;
  };

  it('DOC-076 una pareja de cajas que no cabe en lo que queda pasa entera a la página siguiente', async () => {
    const base: DocumentLayout = { ...layout, instructionsSheet: null };
    // The longest detail that still fits on ONE page by itself: right after
    // it there is no room for the totals.
    let fitting = 0;
    for (let count = 10; count <= 80; count += 1) {
      const alone = await renderer.render(
        { ...base, blocks: [lines(count)] },
        images,
        metadata,
      );
      if ((await pagesOf(alone)).length > 1) break;
      fitting = count;
    }

    const pages = await pagesOf(
      await renderer.render(
        { ...base, blocks: [lines(fitting), boxes] },
        images,
        metadata,
      ),
    );
    expect(pages).toHaveLength(2);
    expect(pages[0]).toContain(`Línea ${fitting}`);
    expect(pages[0]).not.toContain('VALOR TOTAL');
    expect(pages[1]).toContain('VALOR TOTAL');
  });
});

describe('DOC-059, DOC-060 las imágenes de la identidad', () => {
  /**
   * A real 8 × 8 opaque PNG, BUILT rather than pasted as base64.
   *
   * PDFKit decodes the file for real, so a hand-copied blob that is one byte
   * short fails inside the engine and the test would be measuring the fixture.
   * Building it with the same encoder the normaliser uses also keeps the shape
   * honest: OPAQUE, because PDF/A-1b forbids transparency (DOC-055).
   */
  let image: StoredImage;

  beforeAll(async () => {
    const bytes = await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: { r: 20, g: 90, b: 140 },
      },
    })
      .png()
      .toBuffer();

    image = {
      id: 'image-1',
      mimeType: 'image/png',
      bytes,
      byteSize: bytes.byteLength,
      sha256: 'a'.repeat(64),
      width: 8,
      height: 8,
    };
  });

  it('DOC-059 emite sin logo y no se queja', async () => {
    // A clinic installed this morning has to be able to print a receta this
    // afternoon: the logo is not a mandatory field of any of the four
    // documents.
    await expect(
      renderer.render(layout, images, metadata),
    ).resolves.toBeInstanceOf(Buffer);
  });

  it('DOC-059 pinta el logo cuando lo hay', async () => {
    const withLogo: DocumentLayout = {
      ...layout,
      frame: {
        ...layout.frame,
        hasLogo: true,
        header: { ...header, hasLogo: true },
      },
    };
    const pdf = await renderer.render(
      withLogo,
      { logo: image, seal: null, signature: null },
      metadata,
    );
    expect(pdf.toString('latin1')).toContain('/XObject');
  });

  it('DOC-060 pinta el sello guardado en lugar del recuadro vacío', async () => {
    const sealed: DocumentLayout = {
      ...layout,
      blocks: [
        {
          kind: 'signature',
          caption: 'Firma y sello del profesional',
          image: 'seal',
        },
      ],
    };
    const pdf = await renderer.render(
      sealed,
      { logo: null, seal: image, signature: null },
      metadata,
    );
    expect(pdf.toString('latin1')).toContain('/XObject');
  });
});

describe('DOC-093 el fallo de composición no cuenta nada al llamador', () => {
  it('DOC-093 traduce cualquier fallo del motor a DOCUMENT_RENDER_FAILED', async () => {
    // A stack trace from a PDF engine says nothing to a receptionist and can
    // carry a field value out with it.
    //
    // THE TRIGGER IS A CORRUPT IMAGE, which is the failure that can actually
    // reach this code: everything else the layout carries is a string this
    // module composed. The bytes stored are re-encoded (DOC-054), so a corrupt
    // one means the row was written around the application — and the answer is
    // still a sentence, not a decoder's stack.
    const withLogo: DocumentLayout = {
      ...layout,
      frame: {
        ...layout.frame,
        hasLogo: true,
        header: { ...header, hasLogo: true },
      },
    };
    const corrupt: StoredImage = {
      id: 'image-broken',
      mimeType: 'image/png',
      bytes: Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00,
      ]),
      byteSize: 9,
      sha256: 'b'.repeat(64),
      width: 1,
      height: 1,
    };

    await expect(
      renderer.render(
        withLogo,
        { logo: corrupt, seal: null, signature: null },
        metadata,
      ),
    ).rejects.toThrow(DocumentRenderFailedError);
  });
});

/** The text a person reads on the page, extracted by a PDF reader. */
async function textOf(pdf: Buffer): Promise<string> {
  const proxy = await getDocumentProxy(new Uint8Array(pdf));
  const { text } = await extractText(proxy, { mergePages: true });
  return text;
}

/** How many rectangles the page streams draw: a QR is hundreds of them. */
function rectanglesIn(pdf: Buffer): number {
  const raw = pdf.toString('latin1');
  let count = 0;
  for (const match of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    const body = Buffer.from(match[1] ?? '', 'latin1');
    let content: string;
    try {
      content = inflateSync(body).toString('latin1');
    } catch {
      continue;
    }
    count += (content.match(/ re\b/g) ?? []).length;
  }
  return count;
}

describe('DOC-080 a DOC-084 el marco aprobado, pintado', () => {
  it('DOC-080 la cabecera lleva nombre, título, referencia, correo y permiso', async () => {
    const text = await textOf(
      await renderer.render(
        {
          ...layout,
          frame: {
            ...layout.frame,
            reference: 'Receta N.º 128',
            header: {
              ...header,
              establishmentEmail: 'contacto@example.com',
              operatingPermit: 'ACESS-2026-0456',
            },
          },
        },
        images,
        metadata,
      ),
    );

    expect(text).toContain('Centro de Especialidades Bahía');
    expect(text).toContain('RECETA MÉDICA');
    expect(text).toContain('Receta N.º 128');
    expect(text).toContain('contacto@example.com');
    expect(text).toContain('ACESS-2026-0456');
  });

  it('DOC-081 pinta la línea de sede sólo cuando el marco la trae', async () => {
    const without = await textOf(
      await renderer.render(layout, images, metadata),
    );
    const withSite = await textOf(
      await renderer.render(
        {
          ...layout,
          frame: {
            ...layout.frame,
            header: { ...header, siteLine: 'Sede Norte · Unicódigo 012345' },
          },
        },
        images,
        metadata,
      ),
    );

    expect(without).not.toContain('Unicódigo');
    expect(withSite).toContain('Sede Norte · Unicódigo 012345');
  });

  it('DOC-082 rotula CONFIDENCIAL sólo cuando el documento lleva diagnóstico', async () => {
    const confidential = await textOf(
      await renderer.render(layout, images, metadata),
    );
    const plain = await textOf(
      await renderer.render(
        { ...layout, frame: { ...layout.frame, confidential: false } },
        images,
        metadata,
      ),
    );

    expect(confidential).toContain('CONFIDENCIAL');
    expect(plain).not.toContain('CONFIDENCIAL');
  });

  it('DOC-082 CONFIDENCIAL va en el gris de las etiquetas, nunca en rojo', async () => {
    const fillsOf = async (confidential: boolean): Promise<string[]> =>
      [
        ...contentOf(
          await renderer.render(
            { ...layout, frame: { ...layout.frame, confidential } },
            images,
            metadata,
          ),
        ).matchAll(/([\d.]+) ([\d.]+) ([\d.]+) scn\b/g),
      ].map((fill) =>
        [fill[1], fill[2], fill[3]]
          .map((channel) => Math.round(Number(channel) * 255))
          .join(','),
      );
    const count = (fills: string[], colour: string): number =>
      fills.filter((fill) => fill === colour).length;
    const marked = await fillsOf(true);
    const plain = await fillsOf(false);

    // The legend adds one grey fill, and no red one.
    expect(count(marked, '92,92,92')).toBe(count(plain, '92,92,92') + 1);
    expect(count(marked, '138,44,31')).toBe(count(plain, '138,44,31'));
  });

  it('DOC-132 la firma es una línea continua bajo el sitio del sello, con su rótulo', async () => {
    // The empty box's grey (#8c8c8c), stroked at 0.75 pt.
    const line = /0\.75 w\n(?:[^\n]*\n){0,2}0\.549\d* 0\.549\d* 0\.549\d* SCN/;
    const signed = contentOf(await renderer.render(layout, images, metadata));
    const unsigned = contentOf(
      await renderer.render(
        {
          ...layout,
          blocks: layout.blocks.filter((block) => block.kind !== 'signature'),
        },
        images,
        metadata,
      ),
    );

    expect(signed).toMatch(line);
    expect(unsigned).not.toMatch(line);
    expect(
      await textOf(await renderer.render(layout, images, metadata)),
    ).toContain('Firma y sello del profesional');
  });

  it('DOC-104 la franja es una fila entre dos filetes finos, sin fondo', async () => {
    const hairlines = (content: string): number =>
      content.match(/0\.4 w\n(?:[^\n]*\n){0,2}0\.74\d* 0\.74\d* 0\.74\d* SCN/g)
        ?.length ?? 0;
    const without = contentOf(await renderer.render(layout, images, metadata));
    const withStrip = contentOf(
      await renderer.render(
        {
          ...layout,
          blocks: [
            {
              kind: 'strip',
              entries: [
                { label: 'Fecha', value: '05/12/2026' },
                { label: 'Prioridad', value: 'Rutina' },
              ],
            },
            ...layout.blocks,
          ],
        },
        images,
        metadata,
      ),
    );

    expect(hairlines(withStrip)).toBe(hairlines(without) + 2);
  });

  it('DOC-132 el pie no dice «generado por el sistema» ni lleva el esquema de la dirección', async () => {
    const text = await textOf(await renderer.render(layout, images, metadata));

    expect(text).toContain('Código de verificación RX-7Q2K');
    expect(text).not.toContain('https://');
    expect(text).not.toMatch(/generado por el sistema/i);
  });

  it('DOC-132 una dirección de verificación larga pasa a su propia línea, entera', async () => {
    const url = `https://${'verificacion.'.repeat(5)}clinica.example/verificar/9D8C57BE57B7CAF5`; // prettier-ignore
    const text = await textOf(
      await renderer.render(
        {
          ...layout,
          frame: {
            ...layout.frame,
            footer: {
              ...layout.frame.footer,
              verification: { code: '9D8C57BE57B7CAF5', url },
            },
          },
        },
        images,
        metadata,
      ),
    );

    expect(text).toContain('Código de verificación 9D8C57BE57B7CAF5');
    expect(text).toContain(url.replace('https://', ''));
    expect(text).not.toContain('…');
  });

  it('DOC-071 DOC-083 el pie lleva página x de y, el código, la dirección y la nota', async () => {
    const text = await textOf(await renderer.render(layout, images, metadata));

    expect(text).toContain('Página 1 de 1');
    expect(text).toContain('RX-7Q2K');
    // The address without its scheme, as it is read aloud; the QR keeps it whole.
    expect(text).toContain('clinica.example/verificar/RX-7Q2K');
    expect(text).toContain('Copia de respaldo conservada cinco años');
  });

  it('DOC-071 numera cada página sobre el total cuando el documento ocupa varias', async () => {
    const long: DocumentLayout = {
      ...layout,
      blocks: Array.from({ length: 80 }, (_, index) => ({
        kind: 'paragraph' as const,
        text: `Párrafo ${index + 1} de un documento largo`,
      })),
    };
    const text = await textOf(await renderer.render(long, images, metadata));

    expect(text).toContain('Página 1 de');
    expect(text).toMatch(/Página (\d+) de \1/);
  });

  it('DOC-083 dibuja el QR como trazos, y no lo dibuja sin verificación', async () => {
    const withQr = rectanglesIn(
      await renderer.render(layout, images, metadata),
    );
    const withoutQr = rectanglesIn(
      await renderer.render(
        {
          ...layout,
          frame: {
            ...layout.frame,
            footer: { ...layout.frame.footer, verification: null },
          },
        },
        images,
        metadata,
      ),
    );

    // A version-2 QR has 25×25 modules and roughly half of them are dark.
    expect(withQr - withoutQr).toBeGreaterThan(150);
  });

  it('DOC-084 sin cabecera común no pinta ni título ni CONFIDENCIAL: el RIDE trae los suyos', async () => {
    const text = await textOf(
      await renderer.render(
        {
          ...layout,
          instructionsSheet: null,
          frame: {
            ...layout.frame,
            title: 'FACTURA',
            confidential: false,
            header: null,
            footer: {
              text: null,
              verification: null,
              notes: [
                'Representación impresa del comprobante electrónico (RIDE)',
              ],
            },
          },
        },
        images,
        metadata,
      ),
    );

    expect(text).not.toContain('Centro de Especialidades Bahía');
    expect(text).toContain(
      'Representación impresa del comprobante electrónico',
    );
    expect(text).toContain('Página 1 de 1');
  });
});

describe('DOC-083 el pie nunca abre páginas', () => {
  it('DOC-034 DOC-083 el pie de la clínica sale también en la receta, con verificación y nota', async () => {
    const text = await textOf(
      await renderer.render(recetaWith(1), images, metadata),
    );
    expect(text).toContain('Código de verificación');
    expect(text).toContain('Copia de respaldo conservada cinco años');
    expect(text).toContain('Clínica de especialidades · Guayaquil');
  });

  it('DOC-071 DOC-083 un pie de seis líneas no añade páginas ni miente sobre el total', async () => {
    const longFooter = Array.from(
      { length: 6 },
      (_, index) =>
        `Línea ${index + 1} del pie que la clínica escribió en la plantilla`,
    ).join('\n');
    const pdf = await renderer.render(
      {
        ...layout,
        frame: {
          ...layout.frame,
          footer: { ...layout.frame.footer, text: longFooter },
        },
      },
      images,
      metadata,
    );

    expect(pdf.toString('latin1')).toContain('/Count 1');
    expect(await textOf(pdf)).toContain('Página 1 de 1');
  });
});

describe('DOC-038 la muestra lo dice en cada página', () => {
  it('DOC-038 pinta MUESTRA SIN VALIDEZ cuando el marco la trae, y nada cuando no', async () => {
    const sample = await textOf(
      await renderer.render(
        {
          ...layout,
          frame: { ...layout.frame, watermark: 'MUESTRA SIN VALIDEZ' },
        },
        images,
        metadata,
      ),
    );
    const issued = await textOf(
      await renderer.render(layout, images, metadata),
    );

    expect(sample).toContain('MUESTRA SIN VALIDEZ');
    expect(issued).not.toContain('MUESTRA SIN VALIDEZ');
  });
});

/** Where a text sits on page `n`, in points from the BOTTOM edge (PDF space). */
async function heightOf(pdf: Buffer, needle: string, n = 1): Promise<number> {
  const proxy = await getDocumentProxy(new Uint8Array(pdf));
  const page = await proxy.getPage(n);
  const content = await page.getTextContent();
  const item = content.items.find(
    (entry) => 'str' in entry && entry.str.includes(needle),
  );
  if (!item || !('transform' in item)) throw new Error(`no «${needle}»`);
  return (item.transform as number[])[5] ?? 0;
}

const longIndication =
  'Tome una tableta cada ocho horas con alimentos; no conduzca ni opere maquinaria; suspenda si aparece sarpullido y consulte.';

function recetaWith(lines: number): DocumentLayout {
  return {
    ...layout,
    instructionsSheet: {
      title: 'INDICACIONES PARA EL PACIENTE',
      reference: 'Receta N.º 128 · no válida para dispensar',
      caption: 'Indicaciones para el paciente',
      identification: [
        { label: 'Paciente', value: 'Guamán Andrade María José' },
        { label: 'Fecha', value: '20/08/2026' },
      ],
      blocks: [
        {
          kind: 'fields',
          columns: 1,
          entries: Array.from({ length: lines }, (_, index) => ({
            label: `Línea ${index + 1}`,
            value: longIndication,
          })),
        },
        { kind: 'signature', caption: 'Sello del profesional', image: null },
      ],
    },
  };
}

describe('DOC-073 DOC-083 la hoja de indicaciones y el pie de la receta', () => {
  it('DOC-083 la hoja 1 ya no reserva la banda: su pie va al borde inferior, con QR y página', async () => {
    const pdf = await renderer.render(recetaWith(1), images, metadata);
    // Inside the bottom margin plus the footer's own lines: where a band of
    // 70 mm used to push it up.
    const nearTheEdge = millimetresToPoints(PAGE_MARGIN_MM * 2);

    expect(await heightOf(pdf, 'Receta · página 1 de 1')).toBeLessThan(nearTheEdge); // prettier-ignore
    expect(await heightOf(pdf, 'Indicaciones · página 1 de 1', 2)).toBeLessThan(nearTheEdge); // prettier-ignore
  });

  it('DOC-073 D-310 cada hoja se numera aparte: la farmacia no recibe una «página 1 de 2»', async () => {
    const pdf = await renderer.render(recetaWith(1), images, metadata);
    const first = await pageText(pdf, 1);
    const second = await pageText(pdf, 2);

    expect(first).toContain('Receta · página 1 de 1');
    expect(second).toContain('Indicaciones · página 1 de 1');
    expect(await textOf(pdf)).not.toMatch(/de 2\b/);
    // Control positivo: un documento sin hoja de indicaciones sigue con
    // «Página x de y».
    expect(
      await textOf(await renderer.render({ ...recetaWith(1), instructionsSheet: null }, images, metadata)), // prettier-ignore
    ).toContain('Página 1 de 1');
  });

  it('DOC-073 D-310 la hoja de indicaciones no pasa por receta: su cabecera lo dice y no lleva código de verificación ni QR', async () => {
    const pdf = await renderer.render(recetaWith(1), images, metadata);
    const first = await pageText(pdf, 1);
    const second = await pageText(pdf, 2);

    // Control positivo: la hoja 1 es la receta, con su verificación.
    expect(first).toContain('RECETA MÉDICA');
    expect(first).toContain('Código de verificación');
    expect(second).toContain('INDICACIONES PARA EL PACIENTE');
    expect(second).toContain('no válida para dispensar');
    expect(second).not.toContain('RECETA MÉDICA');
    expect(second).not.toContain('Código de verificación');
    expect(second).not.toContain('RX-7Q2K');
  });

  it('DOC-073 dos indicaciones largas: la receta sola en la hoja 1 y las indicaciones en la 2', async () => {
    const pdf = await renderer.render(recetaWith(2), images, metadata);
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    expect(proxy.numPages).toBe(2);

    const first = await pageText(pdf, 1);
    expect(first).toContain('Amoxicilina');
    expect(first).not.toMatch(/indicaciones para el\s+paciente/i);
    expect(first).not.toContain('Línea 1');
    const second = await pageText(pdf, 2);
    expect(second).toMatch(/indicaciones para el\s+paciente/i);
    expect(second).toContain('Guamán Andrade María José');
    expect(second).toContain('Línea 2');
    expect(second).not.toContain('Amoxicilina');
  });

  it('DOC-071 DOC-073 si las indicaciones no caben en su hoja, siguen en otra con cabecera, continuación y el nombre del paciente', async () => {
    // A whole page of indications holds about twenty of these.
    const pdf = await renderer.render(recetaWith(40), images, metadata);
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    expect(proxy.numPages).toBeGreaterThan(2);

    expect(await pageText(pdf, 1)).not.toContain('Línea 1');
    for (let n = 2; n <= proxy.numPages; n += 1) {
      const text = await pageText(pdf, n);
      expect(text).toContain('Centro de Especialidades Bahía');
      expect(text).toMatch(/indicaciones para el\s+paciente/i);
      expect(text).toContain('Guamán Andrade María José');
      expect(text).toContain(`Indicaciones · página ${n - 1} de ${proxy.numPages - 1}`); // prettier-ignore
      if (n > 2) expect(text).toContain('continuación');
    }
    expect(await pageText(pdf, 2)).not.toContain('continuación');
    // Every indication is printed.
    const all = await textOf(pdf);
    for (let line = 1; line <= 40; line += 1) {
      expect(all).toContain(`Línea ${line}`);
    }
  });

  it('DOC-101 DOC-073 el sello de la hoja de indicaciones nunca queda solo en una página: va con las recomendaciones', async () => {
    // Whatever the length, the page of the seal carries the block above it.
    for (let lines = 10; lines <= 40; lines += 1) {
      const sheet = recetaWith(lines).instructionsSheet!;
      const pdf = await renderer.render(
        {
          ...layout,
          instructionsSheet: {
            ...sheet,
            blocks: [
              sheet.blocks[0]!,
              {
                kind: 'fields',
                columns: 2,
                entries: [
                  { label: 'Signos de alarma', value: longIndication },
                  {
                    label: 'Recomendaciones no farmacológicas',
                    value: longIndication,
                  },
                ],
              },
              {
                kind: 'signature',
                caption: 'Firma y sello del profesional',
                image: null,
              },
            ],
          },
        },
        images,
        metadata,
      );
      const proxy = await getDocumentProxy(new Uint8Array(pdf));
      const last = await pageText(pdf, proxy.numPages);
      expect(last, `${lines} líneas`).toContain(
        'Firma y sello del profesional',
      );
      expect(last, `${lines} líneas`).toContain(
        'Recomendaciones no farmacológicas',
      );
    }
  });

  it('DOC-073 un documento sin hoja de indicaciones no abre una página de más', async () => {
    const pdf = await renderer.render(layout, images, metadata);
    expect(pdf.toString('latin1')).toContain('/Count 1');
  });
});

/** The text of page `n`, joined. */
async function pageText(pdf: Buffer, n: number): Promise<string> {
  const proxy = await getDocumentProxy(new Uint8Array(pdf));
  const page = await proxy.getPage(n);
  return (await page.getTextContent()).items
    .map((item) => ('str' in item ? item.str : ''))
    .join(' ');
}

describe('DOC-085 la tinta y las etiquetas del marco aprobado', () => {
  it('DOC-085 pinta el texto en tinta #1a1a1a y las etiquetas en #5c5c5c, no en negro puro', async () => {
    const pdf = await renderer.render(layout, images, metadata);
    let streams = '';
    for (const match of pdf
      .toString('latin1')
      .matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
      try {
        streams += inflateSync(Buffer.from(match[1] ?? '', 'latin1')).toString(
          'latin1',
        );
      } catch {
        // Not a content stream (an embedded font, the ICC profile).
      }
    }
    const fills = [...streams.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) scn/g)].map(
      (fill) =>
        [fill[1], fill[2], fill[3]]
          .map((channel) => Math.round(Number(channel) * 255))
          .join(','),
    );

    expect(fills).toContain('26,26,26'); // #1a1a1a
    expect(fills).toContain('92,92,92'); // #5c5c5c
    expect(fills).not.toContain('0,0,0');
  });
});

/** Every content stream of the file, inflated: where the drawing operators are. */
function contentOf(pdf: Buffer): string {
  let streams = '';
  for (const match of pdf
    .toString('latin1')
    .matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    try {
      streams += inflateSync(Buffer.from(match[1] ?? '', 'latin1')).toString(
        'latin1',
      );
    } catch {
      // Not a content stream (an embedded font, the ICC profile).
    }
  }
  return streams;
}

describe('DOC-103 DOC-104 la cabecera y los títulos como la plantilla', () => {
  let logo: StoredImage;

  beforeAll(async () => {
    const bytes = await sharp({
      create: { width: 88, height: 64, channels: 3, background: '#0f6b5c' },
    })
      .png()
      .toBuffer();
    logo = {
      id: 'logo',
      mimeType: 'image/png',
      bytes,
      byteSize: bytes.byteLength,
      sha256: 'b'.repeat(64),
      width: 88,
      height: 64,
    };
  });

  it('DOC-103 el logo queda centrado verticalmente con el bloque del establecimiento', async () => {
    // A header whose text is clearly taller than the logo's 17 mm.
    const tall: DocumentLayout = {
      ...layout,
      frame: {
        ...layout.frame,
        hasLogo: true,
        header: {
          ...header,
          hasLogo: true,
          siteLine: 'Sede Norte · Unicódigo 012345',
          establishmentAddress: 'Av. Amazonas N34-120 y Naciones Unidas, Quito',
          establishmentPhone: '02-2456789',
          establishmentEmail: 'contacto@clinica.example',
          establishmentRuc: '1791234567001',
          operatingPermit: 'ACESS-2026-0456',
        },
      },
    };
    const content = contentOf(
      await renderer.render(
        tall,
        { logo, seal: null, signature: null },
        metadata,
      ),
    );

    const image = /([\d.]+) 0 0 (-[\d.]+) ([\d.]+) ([\d.]+) cm\n\/I\d+ Do/.exec(content); // prettier-ignore
    const rule =
      /[\d.]+ ([\d.]+) m\n[\d.]+ [\d.]+ l\n0.75 w\n(?:[^\n]*\n){0,2}0\.12\d* 0\.43\d* 0\.54\d* SCN/.exec(
        content,
      );
    expect(image).not.toBeNull();
    expect(rule).not.toBeNull();

    const logoHeight = -Number(image?.[2]);
    const logoTop = Number(image?.[4]) - logoHeight;
    const headerTop = millimetresToPoints(15);
    // The rule sits 3.5 mm under the tallest column of the header.
    const headerBottom = Number(rule?.[1]) - millimetresToPoints(3.5);

    expect(logoTop).toBeGreaterThan(headerTop + millimetresToPoints(1));
    expect(
      Math.abs(logoTop + logoHeight / 2 - (headerTop + headerBottom) / 2),
    ).toBeLessThan(1.5);
  });

  it('DOC-106 el logo del RIDE va centrado en su columna', async () => {
    const content = contentOf(
      await renderer.render(
        { ...layout, instructionsSheet: null, frame: { ...layout.frame, header: null }, blocks: [{ kind: 'logo' }] }, // prettier-ignore
        { logo, seal: null, signature: null },
        metadata,
      ),
    );
    const image = /([\d.]+) 0 0 (-[\d.]+) ([\d.]+) ([\d.]+) cm\n\/I\d+ Do/.exec(content); // prettier-ignore
    expect(image).not.toBeNull();
    const width = Number(image?.[1]);
    const x = Number(image?.[3]);
    const margin = millimetresToPoints(15);
    const column = millimetresToPoints(210 - 30);
    // As much room on its left as on its right.
    expect(Math.abs(x - margin - (margin + column - (x + width)))).toBeLessThan(
      1,
    );
  });

  it('DOC-132 DOC-085 DOC-104 el acento sólo en el filete del membrete: títulos y encabezados en tinta', async () => {
    const content = contentOf(await renderer.render(layout, images, metadata));
    const colours = (operator: 'scn' | 'SCN'): string[] =>
      [
        ...content.matchAll(
          new RegExp(`([\\d.]+) ([\\d.]+) ([\\d.]+) ${operator}\\b`, 'g'),
        ),
      ].map(
        // prettier-ignore
        (colour) =>
          [colour[1], colour[2], colour[3]]
            .map((channel) => Math.round(Number(channel) * 255))
            .join(','),
      );
    // #1f6f8b is the accent of this layout: stroked once per page, never a
    // fill — the title and «Paciente» are ink.
    expect(colours('SCN')).toContain('31,111,139');
    expect(colours('scn')).not.toContain('31,111,139');
    expect(colours('scn')).toContain('26,26,26');
  });
});

describe('DOC-106 los campos «Etiqueta: valor» no se pisan', () => {
  it('DOC-106 una dirección que se parte en dos líneas empuja a la siguiente, en un recuadro estrecho', async () => {
    // Long enough that the bold label plus the value wrap within half a page.
    const matriz = 'Av. Amazonas y Naciones Unidas, Quito';
    const pdf = await renderer.render(
      {
        ...layout,
        instructionsSheet: null,
        blocks: [
          {
            kind: 'boxes',
            left: [
              {
                kind: 'box',
                blocks: [
                  {
                    kind: 'fields',
                    columns: 1,
                    inline: true,
                    entries: [
                      { label: 'DIRECCIÓN MATRIZ', value: matriz },
                      { label: 'DIRECCIÓN ESTABLECIMIENTO', value: 'Av. de los Granados' }, // prettier-ignore
                    ],
                  },
                ],
              },
            ],
            right: [],
          },
        ],
      },
      images,
      metadata,
    );
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    const page = await proxy.getPage(1);
    const items = (await page.getTextContent()).items.flatMap((item) =>
      'str' in item && item.str.trim() !== ''
        ? [{ text: item.str, y: item.transform[5] as number }]
        : [],
    );
    const lineOf = (needle: string): number[] =>
      items.filter((item) => item.text.includes(needle)).map((item) => item.y);

    // Control: the first entry did wrap, so there is something to overlap.
    const first = lineOf('DIRECCIÓN MATRIZ');
    const firstLines = new Set(
      items
        .filter(
          (item) => (first[0] ?? 0) - item.y < 30 && (first[0] ?? 0) >= item.y,
        )
        .filter(
          (item) =>
            matriz.includes(item.text.trim()) ||
            item.text.includes('DIRECCIÓN MATRIZ'),
        )
        .map((item) => Math.round(item.y)),
    );
    expect(firstLines.size).toBeGreaterThan(1);

    // PDF y grows upwards: the second entry starts below the first one's last line.
    const lowestOfFirst = Math.min(...firstLines);
    const second = Math.max(...lineOf('DIRECCIÓN ESTABLECIMIENTO'));
    expect(lowestOfFirst - second).toBeGreaterThan(8);
  });
});

describe('DOC-071 DOC-105 un recuadro más alto que una página se parte, sin pisar el pie', () => {
  /** Each page's text items with their baseline, in points from the bottom. */
  const itemsOf = async (pdf: Buffer) => {
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    const pages = [];
    for (let number = 1; number <= proxy.numPages; number += 1) {
      const page = await proxy.getPage(number);
      pages.push(
        (await page.getTextContent()).items.flatMap((item) =>
          'str' in item && item.str.trim() !== ''
            ? [{ text: item.str, y: item.transform[5] as number }]
            : [],
        ),
      );
    }
    return pages;
  };
  /** The footer starts 15 + 18 mm above the bottom edge: the body stays above. */
  const footerTop = millimetresToPoints(15 + 18);
  const base: DocumentLayout = { ...layout, instructionsSheet: null };

  it('DOC-105 un bloque D con sesenta diagnósticos sigue en la página siguiente con su título', async () => {
    const pages = await itemsOf(
      await renderer.render(
        {
          ...base,
          blocks: [
            {
              kind: 'section',
              title: 'D. Diagnóstico',
              rows: [
                {
                  kind: 'table',
                  columns: [
                    { header: 'Diagnóstico', width: 0.8 },
                    { header: 'CIE', width: 0.2 },
                  ],
                  rows: Array.from({ length: 60 }, (_, index) => [
                    `Diagnóstico número ${index + 1}`,
                    'J00',
                  ]),
                },
              ],
            },
          ],
        },
        images,
        metadata,
      ),
    );

    expect(pages.length).toBeLessThanOrEqual(3);
    // The first page is not left empty: the block starts on it.
    expect(pages[0]?.some((item) => item.text === 'Diagnóstico número 1')).toBe(true); // prettier-ignore
    const rows = pages.flat().filter((item) => /^Diagnóstico número \d+$/.test(item.text)); // prettier-ignore
    // Every row once, and none over the footer.
    expect(new Set(rows.map((row) => row.text)).size).toBe(60);
    expect(rows).toHaveLength(60);
    expect(rows.every((row) => row.y > footerTop)).toBe(true);
    // The continuation says what it is.
    expect(pages[1]?.some((item) => item.text.includes('(CONTINUACIÓN)'))).toBe(true); // prettier-ignore
  });

  it('DOC-072 unas indicaciones de orden que no caben siguen en otro recuadro, sin pisar el pie', async () => {
    const pages = await itemsOf(
      await renderer.render(
        {
          ...base,
          blocks: [
            {
              kind: 'box',
              light: true,
              blocks: [
                { kind: 'caption', text: 'Indicaciones al paciente' },
                {
                  kind: 'fields',
                  columns: 1,
                  entries: Array.from({ length: 45 }, (_, index) => ({
                    label: 'Preparación',
                    value: `Preparación número ${index + 1}`,
                  })),
                },
              ],
            },
          ],
        },
        images,
        metadata,
      ),
    );

    expect(pages.length).toBeLessThanOrEqual(3);
    const rows = pages.flat().filter((item) => /^Preparación número \d+$/.test(item.text)); // prettier-ignore
    expect(rows).toHaveLength(45);
    expect(rows.every((row) => row.y > footerTop)).toBe(true);
  });

  it('DOC-106 un detalle de RIDE que cambia de página repite su cabecera', async () => {
    const pages = await itemsOf(
      await renderer.render(
        {
          ...base,
          blocks: [
            {
              kind: 'table',
              framed: 'grid',
              columns: [
                { header: 'Cód. principal', width: 0.3 },
                { header: 'Descripción', width: 0.7 },
              ],
              rows: Array.from({ length: 70 }, (_, index) => [`C${index + 1}`, 'Línea']), // prettier-ignore
            },
          ],
        },
        images,
        metadata,
      ),
    );
    expect(pages.length).toBeGreaterThan(1);
    for (const page of pages) {
      expect(page.some((item) => item.text === 'Cód. principal')).toBe(true);
    }
  });
});

describe('DOC-101 DOC-071 los trozos de un recuadro firmado', () => {
  const itemsOf = async (pdf: Buffer) => {
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    const pages = [];
    for (let number = 1; number <= proxy.numPages; number += 1) {
      const page = await proxy.getPage(number);
      pages.push(
        (await page.getTextContent()).items.flatMap((item) =>
          'str' in item && item.str.trim() !== ''
            ? [{ text: item.str, y: item.transform[5] as number }]
            : [],
        ),
      );
    }
    return pages;
  };
  const footerTop = millimetresToPoints(15 + 18);
  const base: DocumentLayout = { ...layout, instructionsSheet: null };
  // A value that fits a full-width row and wraps beside the seal's column.
  // One line at full width, two beside the seal's 53 mm column.
  const wide = (n: number) =>
    `Valor ${n} ${'abcdefg '.repeat(14)}que en el ancho completo cabe en una línea pero no al lado del sello`;
  /** The footer's own lines, which live under its top by design. */
  const footer =
    /^(Código de verificación|Copia de respaldo|Clínica de especialidades|Página|Receta · página|Indicaciones · página)/;

  it('DOC-101 el último trozo de un bloque firmado se mide con su sello, y nada pisa el pie', async () => {
    for (const count of [13, 15, 29, 44]) {
      const pages = await itemsOf(
        await renderer.render(
          {
            ...base,
            blocks: [
              {
                kind: 'section',
                title: 'E. Datos del profesional responsable',
                rows: Array.from({ length: count }, (_, index) => ({
                  kind: 'cells' as const,
                  cells: [
                    {
                      label: `Dato ${index + 1}`,
                      value: wide(index + 1),
                      width: 1,
                    },
                  ],
                })),
                signature: { caption: 'Firma y sello del bloque', image: null },
              },
            ],
          },
          images,
          metadata,
        ),
      );
      for (const [index, page] of pages.entries()) {
        // Every page is one the renderer opened: with its header.
        expect(page.some((item) => item.text === 'RECETA MÉDICA'), `${count} filas, página ${index + 1}`).toBe(true); // prettier-ignore
        const body = page.filter((item) => !footer.test(item.text));
        expect(body.filter((item) => item.y <= footerTop), `${count} filas, página ${index + 1}`).toEqual([]); // prettier-ignore
      }
      // The seal shares its page with data it closes.
      const sealed = pages.find((page) => page.some((item) => item.text.includes('Firma y sello del bloque'))); // prettier-ignore
      expect(sealed?.some((item) => item.text.startsWith('Valor '))).toBe(true);
    }
  });

  it('DOC-101 un recuadro con campos y sello que se parte no deja el sello solo', async () => {
    const pages = await itemsOf(
      await renderer.render(
        {
          ...base,
          blocks: [
            {
              kind: 'box',
              blocks: [
                {
                  kind: 'fields',
                  columns: 1,
                  entries: Array.from({ length: 38 }, (_, index) => ({
                    label: `Campo ${index + 1}`,
                    value: `Valor del campo ${index + 1}`,
                  })),
                },
                {
                  kind: 'signature',
                  caption: 'Sello del recuadro',
                  image: null,
                },
              ],
            },
          ],
        },
        images,
        metadata,
      ),
    );
    const sealed = pages.find((page) => page.some((item) => item.text.includes('Sello del recuadro'))); // prettier-ignore
    expect(
      sealed?.some((item) => item.text.startsWith('Valor del campo')),
    ).toBe(true);
  });

  it('DOC-071 un bloque largo empieza en lo que queda de la página, no en la siguiente', async () => {
    const pages = await itemsOf(
      await renderer.render(
        {
          ...base,
          blocks: [
            {
              kind: 'section',
              title: 'A. Datos',
              rows: Array.from({ length: 8 }, (_, index) => ({
                kind: 'cells' as const,
                cells: [{ label: `A${index + 1}`, value: 'x', width: 1 }],
              })),
            },
            {
              kind: 'section',
              title: 'D. Diagnóstico',
              rows: [
                {
                  kind: 'table',
                  columns: [{ header: 'Diagnóstico', width: 1 }],
                  rows: Array.from({ length: 80 }, (_, index) => [`Diagnóstico número ${index + 1}`]), // prettier-ignore
                },
              ],
            },
          ],
        },
        images,
        metadata,
      ),
    );
    expect(pages[0]?.some((item) => item.text === 'Diagnóstico número 1')).toBe(true); // prettier-ignore
  });

  it('DOC-072 la continuación de un recuadro sin título repite su rótulo', async () => {
    const pages = await itemsOf(
      await renderer.render(
        {
          ...base,
          blocks: [
            {
              kind: 'box',
              light: true,
              blocks: [
                { kind: 'caption', text: 'Indicaciones al paciente' },
                {
                  kind: 'fields',
                  columns: 1,
                  entries: Array.from({ length: 45 }, (_, index) => ({
                    label: 'Preparación',
                    value: `Preparación número ${index + 1}`,
                  })),
                },
              ],
            },
          ],
        },
        images,
        metadata,
      ),
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(pages[1]?.some((item) => item.text.includes('Indicaciones al paciente (continuación)'))).toBe(true); // prettier-ignore
  });
});

describe('DOC-126 los resultados de una orden en dos hojas', () => {
  it('DOC-126 cada hoja dice de qué paciente es: la segunda, separada de la primera, no queda sin dueño (ISO 15189 §7.4.1.6)', async () => {
    const issuedAt = new Date();
    const sample = sampleSubject('ORDER_RESULTS', issuedAt);
    if (sample.kind !== 'ORDER_RESULTS') throw new Error('muestra');
    const first = sample.data.exams[0]!;
    const many = {
      ...sample,
      data: {
        ...sample.data,
        exams: [
          {
            ...first,
            values: Array.from({ length: 40 }, (_, index) => ({
              ...first.values[0]!,
              analyte: `Determinación ${index + 1}`,
            })),
          },
        ],
      },
    };
    const composed = composeLayout(
      many,
      {
        siteName: 'Sede Centro',
        city: null,
        siteLine: null,
        verificationBaseUrl: 'https://clinica.example/verificar',
        establishment: {
          name: 'Centro de Especialidades Bahía',
          ruc: '0993123456001',
          addressLine: 'Av. 9 de Octubre 123',
          phone: '04-2345678',
          logo: null,
          keepsAccounting: true,
          specialTaxpayerResolution: null,
          withholdingAgentResolution: null,
          rimpeRegime: 'NONE',
          tradeName: null,
          email: null,
          operatingPermit: null,
          headOfficeAddress: null,
        },
      },
      {
        id: 'template-1',
        kind: 'ENCOUNTER_SUMMARY',
        version: 1,
        accentColour: '#1f6f8b',
        footerText: null,
        headerFields: [],
        showEstablishmentRuc: false,
        showEstablishmentAddress: false,
        showEstablishmentPhone: false,
        publishedAt: issuedAt,
      },
    );

    const pdf = await renderer.render(composed, images, metadata);
    const proxy = await getDocumentProxy(new Uint8Array(pdf));
    const pages = (await extractText(proxy, { mergePages: false })).text;

    expect(pages.length).toBeGreaterThanOrEqual(2);
    const who = `Paciente: ${sample.data.patient.fullName} · Historia clínica ${sample.data.patient.mrn}`; // prettier-ignore
    for (const page of pages) {
      expect(page.replace(/\s+/g, ' ')).toContain(who);
    }
  });
});

describe('DOC-132 papelería: sin rellenos, sin curvas, sin punteados', () => {
  const issuedAt = new Date();
  const context = {
    siteName: 'Sede Centro',
    city: null,
    siteLine: null,
    verificationBaseUrl: 'https://clinica.example/verificar',
    establishment: {
      name: 'Centro de Especialidades Bahía',
      ruc: '0993123456001',
      addressLine: 'Av. 9 de Octubre 123',
      phone: '04-2345678',
      logo: null,
      keepsAccounting: true,
      specialTaxpayerResolution: null,
      withholdingAgentResolution: null,
      rimpeRegime: 'NONE' as const,
      tradeName: null,
      email: null,
      operatingPermit: null,
      headOfficeAddress: null,
    },
  };
  const templateOf = (kind: Parameters<typeof sampleSubject>[0]) => ({
    id: 'template-1',
    kind,
    version: 1,
    accentColour: '#1f6f8b',
    footerText: null,
    headerFields: [],
    showEstablishmentRuc: false,
    showEstablishmentAddress: false,
    showEstablishmentPhone: false,
    publishedAt: issuedAt,
  });
  /** Ink, the labels' grey, a note's ink and the allergies' red. */
  const ALLOWED_FILLS = ['26,26,26', '92,92,92', '61,61,61', '138,44,31'];

  it.each([
    'PRESCRIPTION',
    'SERVICE_ORDER',
    'MEDICAL_CERTIFICATE',
    'INVOICE_RIDE',
    'CREDIT_NOTE_RIDE',
    'ENCOUNTER_SUMMARY',
    'CLINICAL_FORM',
    'PATIENT_INSTRUCTIONS',
    'ORDER_RESULTS',
  ] as const)(
    'DOC-132 %s no rellena nada de color ni redondea una esquina',
    async (kind) => {
      const composed = composeLayout(
        sampleSubject(kind, issuedAt),
        context,
        templateOf(kind),
      );
      const content = contentOf(
        await renderer.render(composed, images, metadata),
      );
      const fills = [
        ...content.matchAll(/([\d.]+) ([\d.]+) ([\d.]+) scn\b/g),
      ].map((fill) =>
        [fill[1], fill[2], fill[3]]
          .map((channel) => Math.round(Number(channel) * 255))
          .join(','),
      );

      // Control positivo: the text is there, in ink.
      expect(fills).toContain('26,26,26');
      // The sample prescription records an allergy: the one red on paper.
      if (kind === 'PRESCRIPTION') expect(fills).toContain('138,44,31');
      expect(fills.filter((fill) => !ALLOWED_FILLS.includes(fill))).toEqual([]);
      // A rounded corner is a Bézier curve; nothing on the page draws one.
      expect(content).not.toMatch(/ c\n/);
      // No dashed rule: the signature is a continuous line.
      expect(content).not.toMatch(/\] [\d.]+ d\n/);
    },
  );

  it('DOC-106 el número de autorización del RIDE cabe entero en una línea', async () => {
    const accessKey = '0512202601210103102500110010010000005023975417317';
    const sample = sampleSubject('INVOICE_RIDE', issuedAt);
    if (sample.kind !== 'INVOICE_RIDE') throw new Error('sample kind');
    const authorised = {
      ...sample,
      data: { ...sample.data, accessKey, authorisedAt: issuedAt },
    };
    const text = await textOf(
      await renderer.render(
        composeLayout(authorised, context, templateOf('INVOICE_RIDE')),
        images,
        metadata,
      ),
    );

    // Twice whole: the authorisation number, and the key under the barcode.
    // Split over two lines, the first one loses its last digits.
    expect(text.split(accessKey).length - 1).toBe(2);
  });

  it('DOC-132 un encabezado sobre una tabla no dibuja su filete: la tabla trae el suyo', async () => {
    /** Strokes in the light rule's grey, #bdbdbd. */
    const lightRules = async (blocks: DocumentLayout['blocks']) =>
      [
        ...contentOf(
          await renderer.render(
            { ...layout, instructionsSheet: null, blocks },
            images,
            metadata,
          ),
        ).matchAll(/0\.74\d* 0\.74\d* 0\.74\d* SCN/g),
      ].length;
    const table = {
      kind: 'table' as const,
      columns: [{ header: 'Diagnóstico', width: 1 }],
      rows: [['Hipertensión esencial (primaria)']],
    };
    const heading = { kind: 'heading' as const, text: 'Diagnósticos' };
    const paragraph = { kind: 'paragraph' as const, text: 'Sin diagnósticos' };

    // Control positivo: over a paragraph the heading draws its hairline.
    expect(
      (await lightRules([heading, paragraph])) -
        (await lightRules([paragraph])),
    ).toBe(1);
    expect(
      (await lightRules([heading, table])) - (await lightRules([table])),
    ).toBe(0);
  });
});

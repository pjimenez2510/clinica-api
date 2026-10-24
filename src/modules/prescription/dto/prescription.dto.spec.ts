import { describe, expect, it } from 'vitest';

import {
  cancelPrescriptionSchema,
  composePrescriptionSchema,
  correctPrescriptionSchema,
  discardPrescriptionSchema,
} from './prescription.dto';

/** The transport's half of PR-031 and PR-105: the line as it is sent. */
const line = (overrides: Record<string, unknown> = {}) => ({
  conceptId: '0192f0c4-7d6e-7a40-9a2b-3c4d5e6f7a8b',
  dosageForm: 'TABLET',
  concentration: '500 mg',
  routeCode: 'ORAL',
  quantity: 1,
  doseAmount: 1,
  doseUnit: 'TABLET',
  frequency: 'EVERY_8_HOURS',
  durationDays: 7,
  ...overrides,
});

const parse = (item: Record<string, unknown>) =>
  composePrescriptionSchema.safeParse({ items: [item] });

const failedPaths = (item: Record<string, unknown>) =>
  parse(item).error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('la duración de una línea de receta', () => {
  it('PR-031 con cualquier frecuencia que no sea «Dosis única», la duración es obligatoria', () => {
    expect(failedPaths(line({ durationDays: undefined }))).toEqual([
      'items.0.durationDays',
    ]);
    expect(parse(line()).success).toBe(true);
  });

  it('PR-105 con «Dosis única» la línea se admite sin duración', () => {
    const result = parse(
      line({ frequency: 'SINGLE_DOSE', durationDays: undefined }),
    );

    expect(result.success).toBe(true);
  });

  it('PR-105 con «Dosis única» una duración se rechaza nombrando el campo', () => {
    const result = parse(line({ frequency: 'SINGLE_DOSE', durationDays: 1 }));

    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['items', 0, 'durationDays'],
        message: 'Con «Dosis única» no se indica duración',
      }),
    ]);
  });
});

describe('«Uso continuo» en lugar de días (D-293 §6)', () => {
  it('PR-123 una línea de uso continuo se admite sin días y viaja la marca', () => {
    const result = parse(
      line({ continuousUse: true, durationDays: undefined, quantity: 90 }),
    );

    expect(result.success).toBe(true);
    expect(result.data?.items[0]?.continuousUse).toBe(true);
  });

  it('PR-123 sin la marca, la línea es de días y se compone como siempre', () => {
    expect(parse(line()).success).toBe(true);
    expect(parse(line()).data?.items[0]?.continuousUse).toBeUndefined();
  });

  it('PR-123 días y «Uso continuo» a la vez se rechazan nombrando el campo', () => {
    const result = parse(line({ continuousUse: true, durationDays: 30 }));

    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['items', 0, 'durationDays'],
        message: 'Con «Uso continuo» no se indican días',
      }),
    ]);
  });

  it('PR-123 la cantidad a dispensar sigue siendo obligatoria con «Uso continuo»', () => {
    expect(
      failedPaths(
        line({
          continuousUse: true,
          durationDays: undefined,
          quantity: undefined,
        }),
      ),
    ).toEqual(['items.0.quantity']);
  });

  it('PR-124 «Dosis única» y «Uso continuo» se rechazan nombrando el campo', () => {
    const result = parse(
      line({
        frequency: 'SINGLE_DOSE',
        continuousUse: true,
        durationDays: undefined,
      }),
    );

    expect(result.error?.issues).toEqual([
      expect.objectContaining({
        path: ['items', 0, 'continuousUse'],
        message: '«Dosis única» no es de uso continuo',
      }),
    ]);
  });

  it('PR-123 sin días ni «Uso continuo», el mensaje ofrece las dos salidas', () => {
    expect(parse(line({ durationDays: undefined })).error?.issues).toEqual([
      expect.objectContaining({
        path: ['items', 0, 'durationDays'],
        message:
          'Indique cuántos días dura el tratamiento, o marque «Uso continuo»',
      }),
    ]);
  });
});

describe('recetar fuera del CNMB', () => {
  it('PR-110 una línea sin concepto del CNMB se admite sin justificación; si llega, viaja', () => {
    const outside = line({ conceptId: undefined, genericName: 'Amoxicilina' });

    expect(parse(outside).success).toBe(true);
    expect(
      parse({
        ...outside,
        offFormularyJustification: 'Desabastecimiento del cuadro',
      }).data?.items[0]?.offFormularyJustification,
    ).toBe('Desabastecimiento del cuadro');
  });
});

describe('descartar un borrador de receta', () => {
  it('PR-107 no pide motivo: sin cuerpo, o con el motivo en blanco, el motivo es nulo', () => {
    expect(discardPrescriptionSchema.parse({})).toEqual({ reason: null });
    expect(discardPrescriptionSchema.parse({ reason: '   ' })).toEqual({
      reason: null,
    });
  });

  it('PR-107 el motivo que se escribe se guarda, y no pasa del ancho de su columna', () => {
    expect(discardPrescriptionSchema.parse({ reason: ' Paciente equivocado ' })).toEqual({ reason: 'Paciente equivocado' }); // prettier-ignore
    expect(
      discardPrescriptionSchema.safeParse({ reason: 'x'.repeat(501) }).error
        ?.issues[0]?.path,
    ).toEqual(['reason']);
  });
});

describe('anular y corregir una receta emitida', () => {
  it.each([
    ['PR-108', cancelPrescriptionSchema],
    ['PR-109', correctPrescriptionSchema],
  ] as const)(
    '%s exige el motivo: sin él, o con menos de 5 letras, se nombra el campo',
    (_id, schema) => {
      for (const body of [{}, { reason: '   ' }, { reason: 'Abc' }]) {
        expect(schema.safeParse(body).error?.issues[0]?.path).toEqual([
          'reason',
        ]);
      }
    },
  );

  it.each([
    ['PR-108', cancelPrescriptionSchema],
    ['PR-109', correctPrescriptionSchema],
  ] as const)(
    '%s guarda el motivo de la lista o el que se escribió, sin espacios, y hasta 500',
    (_id, schema) => {
      expect(schema.parse({ reason: ' Pérdida ' })).toEqual({ reason: 'Pérdida' }); // prettier-ignore
      expect(schema.parse({ reason: 'x'.repeat(500) }).reason).toHaveLength(
        500,
      );
      expect(
        schema.safeParse({ reason: 'x'.repeat(501) }).error?.issues[0]?.path,
      ).toEqual(['reason']);
    },
  );
});

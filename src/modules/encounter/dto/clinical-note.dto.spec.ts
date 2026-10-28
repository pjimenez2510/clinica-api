import { describe, expect, it } from 'vitest';

import { signNoteSchema } from './clinical-note.dto';

/** The transport's half of EN-313 at the signature. */
describe('el cuerpo de la firma', () => {
  it('EN-313 admite primera vez y modalidad, las dos opcionales', () => {
    expect(signNoteSchema.safeParse({}).success).toBe(true);
    expect(
      signNoteSchema.safeParse({
        dischargeCondition: 'ALIVE',
        visitSequence: 'SUBSEQUENT',
        careModality: 'PREVENTION',
      }).data,
    ).toEqual({
      dischargeCondition: 'ALIVE',
      visitSequence: 'SUBSEQUENT',
      careModality: 'PREVENTION',
    });
  });

  it('EN-313 rechaza un valor que no es de los dos admitidos, por campo', () => {
    const parsed = signNoteSchema.safeParse({
      visitSequence: 'SECOND_TIME',
      careModality: 'SURGERY',
    });

    expect(parsed.error?.issues.map((issue) => issue.path.join('.'))).toEqual([
      'visitSequence',
      'careModality',
    ]);
  });
});

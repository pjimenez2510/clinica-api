import { describe, expect, it } from 'vitest';

import {
  constraintNameOf,
  driverCauseOf,
  isPrismaError,
  refusedBy,
  sqlStateOf,
} from './prisma-error';

/**
 * Audit M17 (BC-13). The ONE reading of Prisma 7's error over the PG driver
 * adapter. The shapes below are the ones captured against PostgreSQL and
 * already asserted, copy by copy, in each module's `*-database-errors.spec.ts`.
 */
function prismaError(cause: Record<string, unknown>, message = ''): unknown {
  return {
    code: 'P2002',
    clientVersion: '7.0.0',
    message,
    meta: { driverAdapterError: { cause } },
  };
}

describe('prisma-error (audit M17)', () => {
  it('reconoce un error de Prisma por su código P#### y su clientVersion', () => {
    expect(isPrismaError(prismaError({}))).toBe(true);
    expect(isPrismaError({ code: 'P2002' })).toBe(false);
    expect(isPrismaError({ code: '23505', clientVersion: '7.0.0' })).toBe(
      false,
    );
    expect(isPrismaError(new Error('P2002'))).toBe(false);
    expect(isPrismaError(null)).toBe(false);
  });

  it('lee el SQLSTATE bajo code o bajo originalCode', () => {
    expect(sqlStateOf(prismaError({ code: '23505' }))).toBe('23505');
    expect(sqlStateOf(prismaError({ originalCode: '23514' }))).toBe('23514');
    expect(sqlStateOf(prismaError({ code: 23505 }))).toBeUndefined();
    expect(sqlStateOf({ code: 'P2025', clientVersion: '7' })).toBeUndefined();
  });

  it('lee la restricción del índice antes que del mensaje', () => {
    expect(
      constraintNameOf(
        prismaError({
          constraint: { index: 'role_code_key' },
          originalMessage: 'violates unique constraint "other"',
        }),
      ),
    ).toBe('role_code_key');
  });

  it('lee la restricción del mensaje original, anclada a la redacción de PostgreSQL', () => {
    expect(
      constraintNameOf(
        prismaError({
          originalMessage:
            'update or delete on table "site" violates foreign key constraint "room_site_id_fkey" on table "room"',
        }),
      ),
    ).toBe('room_site_id_fkey');
    // Un valor de fila que imita un nombre no cuenta: sin la redacción, nada.
    expect(
      constraintNameOf(
        prismaError({ originalMessage: 'constraint "role_code_key"' }),
      ),
    ).toBeUndefined();
  });

  it('un DELETE rechazado llega como P2039 con meta vacío: la restricción sale del mensaje de fuera', () => {
    const refused = {
      code: 'P2039',
      clientVersion: '7.0.0',
      message:
        'Error: update or delete on table "role" violates RESTRICT setting of foreign key constraint "user_role_role_id_fkey"',
      meta: {},
    };
    expect(constraintNameOf(refused)).toBeUndefined();
    const plain = {
      ...refused,
      message: 'violates foreign key constraint "user_role_role_id_fkey"',
    };
    expect(constraintNameOf(plain)).toBe('user_role_role_id_fkey');
  });

  it('refusedBy exige el SQLSTATE y la restricción, por el índice o por el mensaje', () => {
    const byIndex = prismaError({
      code: '23505',
      constraint: { index: 'patient_authorization_one_standing' },
    });
    const byMessage = prismaError({
      code: '23514',
      originalMessage: 'privacy_notice_version_is_next: not the next number',
    });
    expect(
      refusedBy(byIndex, '23505', 'patient_authorization_one_standing'),
    ).toBe(true);
    expect(
      refusedBy(byIndex, '23514', 'patient_authorization_one_standing'),
    ).toBe(false);
    expect(
      refusedBy(byMessage, '23514', 'privacy_notice_version_is_next'),
    ).toBe(true);
    expect(refusedBy(byMessage, '23514', 'other_rule')).toBe(false);
    expect(refusedBy(new Error('23505'), '23505', 'x')).toBe(false);
  });

  it('refusedBy lee el nombre sólo donde lo escribe PostgreSQL o el disparador, nunca dentro de un valor', () => {
    const byWording = prismaError({
      code: '23505',
      originalMessage:
        'duplicate key value violates unique constraint "ai_suggestion_one_per_ordered_exam"',
    });
    const inAValue = prismaError({
      code: '23514',
      originalMessage:
        'some_rule: value "privacy_notice_version_is_next: x" is not allowed',
    });
    expect(
      refusedBy(byWording, '23505', 'ai_suggestion_one_per_ordered_exam'),
    ).toBe(true);
    expect(refusedBy(inAValue, '23514', 'privacy_notice_version_is_next')).toBe(
      false,
    );
    expect(refusedBy(inAValue, '23514', 'some_rule')).toBe(true);
  });

  it('driverCauseOf devuelve la causa del adaptador, o nada', () => {
    expect(driverCauseOf(prismaError({ code: '23000' }))).toEqual({
      code: '23000',
    });
    expect(driverCauseOf({})).toBeUndefined();
    expect(driverCauseOf(null)).toBeUndefined();
  });
});

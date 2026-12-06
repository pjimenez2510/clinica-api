import { describe, expect, it } from 'vitest';

import {
  indexesThatLockWrites,
  migrationsUnderIndexPolicy,
} from './migration-index-policy.mts';

/**
 * Audit M14 (BT-12). Once there is a production database, an index built on a
 * table that already holds rows must not block its writes while it builds.
 */
describe('indexesThatLockWrites (audit M14)', () => {
  it('señala un índice sobre una tabla existente construido sin CONCURRENTLY', () => {
    const sql = [
      '-- comment: CREATE INDEX "ignored" ON "x" ("y");',
      'CREATE INDEX "encounter_by_x" ON "encounter" ("x");',
      'CREATE UNIQUE INDEX IF NOT EXISTS "invoice_u" ON public.invoice USING btree (a);',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([
      {
        line: 2,
        kind: 'CREATE INDEX',
        index: 'encounter_by_x',
        table: 'encounter',
      },
      { line: 3, kind: 'CREATE INDEX', index: 'invoice_u', table: 'invoice' },
    ]);
  });

  it('deja pasar CONCURRENTLY, en una o en varias líneas', () => {
    const sql = [
      'CREATE INDEX CONCURRENTLY "a" ON "encounter" ("x");',
      'CREATE UNIQUE INDEX CONCURRENTLY "b"',
      '    ON "invoice" ("y");',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([]);
  });

  it('deja pasar el índice de una tabla creada en la misma migración: no tiene filas', () => {
    const sql = [
      'CREATE TABLE "probe" (id uuid);',
      'CREATE INDEX "probe_by_id" ON "probe" ("id");',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([]);
  });

  it('lee el índice partido en varias líneas', () => {
    const sql = 'CREATE INDEX "c"\n    ON "observation_result" ("x");';

    expect(indexesThatLockWrites(sql)).toEqual([
      {
        line: 1,
        kind: 'CREATE INDEX',
        index: 'c',
        table: 'observation_result',
      },
    ]);
  });
});

describe('indexesThatLockWrites: lo que toma el mismo bloqueo (audit M14)', () => {
  it('señala el índice sin nombre, el DROP INDEX sin CONCURRENTLY y la restricción que construye su índice', () => {
    const sql = [
      'CREATE INDEX ON "encounter" ("x");',
      'DROP INDEX IF EXISTS "access_audit_occurred_at_idx";',
      'ALTER TABLE "invoice" ADD CONSTRAINT "invoice_u" UNIQUE ("a");',
      'ALTER TABLE ONLY public.price ADD CONSTRAINT "p" EXCLUDE USING gist (x WITH =);',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([
      { line: 1, kind: 'CREATE INDEX', index: '(unnamed)', table: 'encounter' },
      {
        line: 2,
        kind: 'DROP INDEX',
        index: 'access_audit_occurred_at_idx',
        table: '',
      },
      { line: 3, kind: 'ADD CONSTRAINT', index: 'invoice_u', table: 'invoice' },
      { line: 4, kind: 'ADD CONSTRAINT', index: 'p', table: 'price' },
    ]);
  });

  it('deja pasar DROP INDEX CONCURRENTLY, la restricción que adopta un índice y la de una tabla nueva', () => {
    const sql = [
      'DROP INDEX CONCURRENTLY IF EXISTS "a";',
      'ALTER TABLE "invoice" ADD CONSTRAINT "invoice_u" UNIQUE USING INDEX "invoice_u_idx";',
      'CREATE TABLE "probe" (id uuid);',
      'ALTER TABLE "probe" ADD CONSTRAINT "probe_pkey" PRIMARY KEY ("id");',
      'ALTER TABLE "invoice" ADD CONSTRAINT "invoice_fk" FOREIGN KEY ("a") REFERENCES "x"("id");',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([]);
  });
});

describe('indexesThatLockWrites: lo que la norma prohíbe aunque no bloquee (audit M14)', () => {
  it('señala CONCURRENTLY con IF NOT EXISTS: tras un fallo daría por hecho un índice INVALID', () => {
    const sql = [
      'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "patient_u" ON "patient" ("a");',
      'CREATE INDEX CONCURRENTLY IF NOT EXISTS "t_idx" ON "probe" ("a");',
      'CREATE TABLE "probe" (a int);',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([
      {
        line: 1,
        kind: 'CONCURRENTLY IF NOT EXISTS',
        index: 'patient_u',
        table: 'patient',
      },
    ]);
  });
});

describe('indexesThatLockWrites: el EXCLUDE, que no puede adoptar un índice (audit M14)', () => {
  it('deja pasar el EXCLUDE con el bloqueo aceptado y su motivo en la línea anterior', () => {
    const sql = [
      '-- index-lock-accepted: ventana de mantenimiento del 10-01, sin escrituras',
      'ALTER TABLE "agenda_entry" ADD CONSTRAINT "agenda_entry_no_room_overlap" EXCLUDE USING gist (x WITH =);',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([]);
  });

  it('sin motivo, o sobre un UNIQUE, la marca no exime: el UNIQUE sí puede adoptar un índice', () => {
    const sql = [
      '-- index-lock-accepted:',
      'ALTER TABLE "agenda_entry" ADD CONSTRAINT "e" EXCLUDE USING gist (x WITH =);',
      '-- index-lock-accepted: porque sí',
      'ALTER TABLE "invoice" ADD CONSTRAINT "u" UNIQUE ("a");',
    ].join('\n');

    expect(indexesThatLockWrites(sql)).toEqual([
      { line: 2, kind: 'ADD CONSTRAINT', index: 'e', table: 'agenda_entry' },
      { line: 4, kind: 'ADD CONSTRAINT', index: 'u', table: 'invoice' },
    ]);
  });
});

describe('migrationsUnderIndexPolicy (audit M14)', () => {
  const names = ['20261001_a', '20261208_b', '20270101_c'];

  it('en desarrollo no rige: se reescriben migraciones y no hay filas que bloquear', () => {
    expect(migrationsUnderIndexPolicy(names, 'development', null)).toEqual([]);
  });

  it('en producción rige para las migraciones posteriores a la última aplicada allí', () => {
    expect(
      migrationsUnderIndexPolicy(names, 'production', '20261208_b'),
    ).toEqual(['20270101_c']);
  });

  it('en producción sin línea base declarada, rige para todas: falla cerrado', () => {
    expect(migrationsUnderIndexPolicy(names, 'production', null)).toEqual(
      names,
    );
  });
});

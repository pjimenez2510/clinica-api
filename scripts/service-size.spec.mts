/**
 * `pnpm arch:size` (ADR-008 §2, audit A11): what it counts and when it warns.
 * The control that a ninth public method is noticed lives here.
 */

import { describe, expect, it } from 'vitest';

import {
  CEILING,
  countServices,
  publicMethods,
  review,
} from './service-size.mts';

const service = (methods: number, extra = '') =>
  `export class S {\n  constructor(private readonly r: R) {}\n${Array.from({ length: methods }, (_, i) => `  async m${i}() {}`).join('\n')}\n${extra}}`;

describe('arch:size — métodos públicos por servicio (ADR-008 §2)', () => {
  it('cuenta los públicos, no el constructor, ni private/protected/#, ni los accesores', () => {
    expect(
      publicMethods(
        service(
          3,
          '  private a() {}\n  protected b() {}\n  #c() {}\n  get d() { return 1; }\n  static e() {}\n',
        ),
      ),
    ).toBe(4);
  });

  it('control positivo: un servicio nuevo con 9 métodos públicos avisa; con 8 no', () => {
    const at = (n: number) =>
      review(
        new Map([
          ['src/modules/x/application/x.service.ts', publicMethods(service(n))],
        ]),
        {},
      );
    expect(at(CEILING)).toEqual([]);
    expect(at(CEILING + 1).map((f) => f.file)).toEqual([
      'src/modules/x/application/x.service.ts',
    ]);
  });

  it('avisa si uno de la línea base crece, y si su número quedó viejo', () => {
    const file = 'src/modules/x/application/x.service.ts';
    expect(review(new Map([[file, 12]]), { [file]: 12 })).toEqual([]);
    expect(review(new Map([[file, 13]]), { [file]: 12 })[0]?.message).toMatch(
      /creció de 12 a 13/,
    );
    expect(review(new Map([[file, 10]]), { [file]: 12 })[0]?.message).toMatch(
      /baja el número/,
    );
    expect(review(new Map([[file, 8]]), { [file]: 12 })[0]?.message).toMatch(
      /borra su línea/,
    );
  });

  // Not a gate: whether main is over the baseline today is what `pnpm arch:size`
  // prints. Here, only that the walk finds the services at all.
  it('recorre los servicios de src/', () => {
    expect(countServices(process.cwd()).size).toBeGreaterThan(50);
  });
});

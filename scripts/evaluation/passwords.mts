import { randomBytes } from 'node:crypto';

import { DEV_PASSWORD } from '../../prisma/seed.mts';

/**
 * The passwords of the seeded accounts. In production each account gets its
 * own random one, printed once by the command and stored nowhere else: the
 * development password is public (it is in the repository) and a shared one
 * would let any evaluator sign as any other. Outside production, the
 * development password (`--clave-desarrollo`), a shared EVALUACION_CLAVE, or
 * random ones.
 */
export interface Passwords {
  kind: 'random' | 'shared' | 'development';
  byEmail: Map<string, string>;
}

export function passwordsFor(
  emails: readonly string[],
  options: { production: boolean; development: boolean; shared: string | undefined }, // prettier-ignore
): Passwords {
  if (options.production && (options.development || options.shared)) {
    throw new Error(
      'En producción cada cuenta recibe una clave aleatoria: sin --clave-desarrollo ni EVALUACION_CLAVE.',
    );
  }
  if (options.development) {
    return { kind: 'development', byEmail: new Map(emails.map((e) => [e, DEV_PASSWORD])) }; // prettier-ignore
  }
  if (options.shared !== undefined) {
    if (options.shared.length < 12) throw new Error('EVALUACION_CLAVE: 12 caracteres o más.'); // prettier-ignore
    const shared = options.shared;
    return { kind: 'shared', byEmail: new Map(emails.map((e) => [e, shared])) };
  }
  return {
    kind: 'random',
    byEmail: new Map(emails.map((e) => [e, randomBytes(15).toString('base64url')])), // prettier-ignore
  };
}

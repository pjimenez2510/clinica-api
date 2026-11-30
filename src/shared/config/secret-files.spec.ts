import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { SECRET_NAMES, resolveSecretFiles } from './secret-files';

const dir = mkdtempSync(join(tmpdir(), 'secret-files-'));
function file(name: string, content: string): string {
  const path = join(dir, name);
  writeFileSync(path, content, { mode: 0o600 });
  return path;
}

describe('resolveSecretFiles', () => {
  it('AU-089 leaves an inline value as it is, outside production', () => {
    const result = resolveSecretFiles({ JWT_PRIVATE_KEY: 'inline' });

    expect(result.problems).toEqual([]);
    expect(result.env.JWT_PRIVATE_KEY).toBe('inline');
    expect(result.fromFile).toEqual([]);
  });

  it('AU-089 reads <NAME>_FILE once and drops the final line break', () => {
    const path = file('mfa', 'the-key\n');
    const result = resolveSecretFiles({ MFA_ENCRYPTION_KEY_FILE: path });

    expect(result.problems).toEqual([]);
    expect(result.env.MFA_ENCRYPTION_KEY).toBe('the-key');
    expect(result.env).not.toHaveProperty('MFA_ENCRYPTION_KEY_FILE');
    expect(result.fromFile).toEqual(['MFA_ENCRYPTION_KEY']);
  });

  it('AU-089 drops a Windows line break too, and keeps the inner ones of a PEM', () => {
    const pem = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----';
    const path = file('pem', `${pem}\r\n`);

    const result = resolveSecretFiles({ JWT_PRIVATE_KEY_FILE: path });

    expect(result.env.JWT_PRIVATE_KEY).toBe(pem);
  });

  it('AU-089 drops a byte-order mark and the trailing whitespace an editor leaves', () => {
    const path = file('editor', '\uFEFFthe-token \n\n');

    const result = resolveSecretFiles({ METRICS_TOKEN_FILE: path });

    expect(result.env.METRICS_TOKEN).toBe('the-token');
  });

  it('AU-089 the list of secrets is the one AU-089 names, no more and no less', () => {
    // Written out, not imported: dropping a name from SECRET_NAMES would make
    // production accept that secret inline again, and every test that loops
    // over the same list would stay green.
    expect([...SECRET_NAMES].sort()).toEqual(
      [
        'JWT_PRIVATE_KEY',
        'MFA_ENCRYPTION_KEY',
        'METRICS_TOKEN',
        'S3_SECRET_KEY',
        'IDENTITY_LOOKUP_DIGEST_KEY',
        'IDENTITY_PROVIDER_API_KEY',
        'ASSISTANT_GEMINI_API_KEY',
        'ASSISTANT_ANTHROPIC_API_KEY',
        'ASSISTANT_OPENAI_API_KEY',
        'ASSISTANT_AI_SERVICE_SECRET',
        'ASSISTANT_AUDIO_KEY',
      ].sort(),
    );
  });

  it('AU-089 JWT_PUBLIC_KEY, which is not secret, may also come from a file', () => {
    const path = file('public', 'public-pem\n');

    const result = resolveSecretFiles({ JWT_PUBLIC_KEY_FILE: path });

    expect(result.env.JWT_PUBLIC_KEY).toBe('public-pem');
  });

  it('AU-089 an empty file is the variable not declared, like KEY= in a .env', () => {
    const path = file('empty', '\n');

    const result = resolveSecretFiles({ METRICS_TOKEN_FILE: path });

    expect(result.problems).toEqual([]);
    expect(result.env.METRICS_TOKEN).toBeUndefined();
    expect(result.fromFile).toEqual([]);
  });

  it('AU-089 refuses the value and the file at once, naming both', () => {
    const path = file('both', 'from-file');

    const result = resolveSecretFiles({
      S3_SECRET_KEY: 'inline-secret-value',
      S3_SECRET_KEY_FILE: path,
    });

    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('S3_SECRET_KEY');
    expect(result.problems[0]).toContain('S3_SECRET_KEY_FILE');
    expect(result.problems[0]).not.toContain('inline-secret-value');
    expect(result.problems[0]).not.toContain('from-file');
  });

  it('AU-089 an empty inline value beside the file is not «both»: KEY= means not declared', () => {
    const path = file('blank-inline', 'from-file');

    const result = resolveSecretFiles({
      ASSISTANT_AI_SERVICE_SECRET: '',
      ASSISTANT_AI_SERVICE_SECRET_FILE: path,
    });

    expect(result.problems).toEqual([]);
    expect(result.env.ASSISTANT_AI_SERVICE_SECRET).toBe('from-file');
  });

  it('AU-089 refuses a file that does not exist, naming the variable and the path', () => {
    const path = join(dir, 'missing');

    const result = resolveSecretFiles({ JWT_PRIVATE_KEY_FILE: path });

    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('JWT_PRIVATE_KEY_FILE');
    expect(result.problems[0]).toContain(path);
  });

  it('AU-089 refuses a path that cannot be read as a file (a directory)', () => {
    const result = resolveSecretFiles({ JWT_PRIVATE_KEY_FILE: dir });

    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('JWT_PRIVATE_KEY_FILE');
  });

  it.each([
    [
      'a PEM',
      '-----BEGIN PRIVATE KEY-----\nMC4CAQAwBQYDK2VwBCIEI\n-----END PRIVATE KEY-----',
    ],
    [
      'a hex key',
      'a3f1c2d4e5b6a7980123456789abcdef0123456789abcdef0123456789abcd',
    ],
    [
      'a base64 key with a slash',
      'AbCd/EfGh+IjKlMnOpQrStUvWxYz0123456789abcd=',
    ],
  ])(
    'AU-091 a value written in <NAME>_FILE by mistake (%s) is not echoed back',
    (_, value) => {
      const result = resolveSecretFiles({ JWT_PRIVATE_KEY_FILE: value });

      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]).toContain('JWT_PRIVATE_KEY_FILE');
      expect(result.problems[0]).not.toContain(value);
      expect(result.problems[0]).not.toContain(value.slice(0, 12));
    },
  );

  it('AU-089 refuses what is not a regular file before reading it (a device)', () => {
    const result = resolveSecretFiles({ METRICS_TOKEN_FILE: '/dev/zero' });

    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('METRICS_TOKEN_FILE');
    expect(result.problems[0]).toContain('/dev/zero');
  });

  it('AU-089 refuses a file too large to be a secret', () => {
    const path = file('large', 'x'.repeat(64 * 1024 + 1));

    const result = resolveSecretFiles({ METRICS_TOKEN_FILE: path });

    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain('METRICS_TOKEN_FILE');
    // Positive control: at the limit it is read.
    const atLimit = file('at-limit', 'x'.repeat(64 * 1024));
    expect(
      resolveSecretFiles({ METRICS_TOKEN_FILE: atLimit }).problems,
    ).toEqual([]);
  });

  it('AU-089 an empty <NAME>_FILE is not declared either', () => {
    const result = resolveSecretFiles({
      JWT_PRIVATE_KEY: 'inline',
      JWT_PRIVATE_KEY_FILE: '',
    });

    expect(result.problems).toEqual([]);
    expect(result.env.JWT_PRIVATE_KEY).toBe('inline');
  });

  it('AU-089 ignores <NAME>_FILE for a variable that is not on the list', () => {
    const result = resolveSecretFiles({ LOG_LEVEL_FILE: join(dir, 'missing') });

    expect(result.problems).toEqual([]);
    expect(result.env).not.toHaveProperty('LOG_LEVEL');
  });

  it('does not change the object it was given', () => {
    const path = file('immutable', 'x');
    const raw = { METRICS_TOKEN_FILE: path };

    resolveSecretFiles(raw);

    expect(raw).toEqual({ METRICS_TOKEN_FILE: path });
  });

  describe('AU-090 in production', () => {
    it('refuses every secret written inline, without its value', () => {
      const result = resolveSecretFiles({
        NODE_ENV: 'production',
        JWT_PRIVATE_KEY: 'inline-private-key',
        MFA_ENCRYPTION_KEY: 'inline-mfa-key',
      });

      expect(result.problems).toHaveLength(2);
      expect(result.problems[0]).toContain('JWT_PRIVATE_KEY_FILE');
      expect(result.problems[1]).toContain('MFA_ENCRYPTION_KEY_FILE');
      expect(result.problems.join('\n')).not.toMatch(/inline-/);
    });

    it.each(SECRET_NAMES)('refuses %s inline', (name) => {
      const result = resolveSecretFiles({
        NODE_ENV: 'production',
        [name]: 'inline-value',
      });

      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]).toContain(`${name}_FILE`);
      expect(result.problems[0]).not.toContain('inline-value');
    });

    it('accepts the same value through the file (positive control)', () => {
      const path = file('production', 'inline-private-key\n');

      const result = resolveSecretFiles({
        NODE_ENV: 'production',
        JWT_PRIVATE_KEY_FILE: path,
      });

      expect(result.problems).toEqual([]);
      expect(result.env.JWT_PRIVATE_KEY).toBe('inline-private-key');
    });

    it('accepts JWT_PUBLIC_KEY inline: it is not a secret', () => {
      const result = resolveSecretFiles({
        NODE_ENV: 'production',
        JWT_PUBLIC_KEY: 'public-pem',
      });

      expect(result.problems).toEqual([]);
    });

    it('an empty inline value is not declared, so it is not refused', () => {
      const result = resolveSecretFiles({
        NODE_ENV: 'production',
        ASSISTANT_OPENAI_API_KEY: '',
      });

      expect(result.problems).toEqual([]);
    });
  });
});

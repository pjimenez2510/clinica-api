/**
 * `pnpm arch:size` — ADR-008 §2: a service holds ONE aggregate's use cases,
 * about eight of them. Past that it mixes aggregates, and the next person
 * cannot tell which half to move when splitting it (audit finding A11).
 *
 * Counts the public methods of every `*.service.ts` under `src/` and WARNS —
 * it never fails: the ceiling is «unos 8», a judgement, not a contract. What
 * it prevents is silence: a service that crosses 8, or one already past it that
 * keeps growing, is named on every `pnpm verify`.
 *
 * THE BASELINE is 23-11-2026 (chore/guardas-arquitectura): the services past 8
 * that day, with their count. Lower a number when its service is split; delete
 * the line when it is back under 9. A line that went stale is reported too.
 *
 * Usage: node --experimental-strip-types scripts/service-size.mts
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import ts from 'typescript';

export const CEILING = 8;

/** Services past the ceiling on 23-11-2026 (A11), with their public methods. */
export const BASELINE: Readonly<Record<string, number>> = {
  'src/modules/agenda/application/agenda.service.ts': 14,
  'src/modules/assistant/application/listening-audio.service.ts': 9,
  'src/modules/assistant/application/listening.service.ts': 12,
  'src/modules/assistant/application/note-draft.service.ts': 12,
  'src/modules/billing/application/patient-account.service.ts': 10,
  'src/modules/billing/application/service-catalogue.service.ts': 9,
  'src/modules/documents/application/document.service.ts': 15,
  'src/modules/encounter/application/clinical-coding.service.ts': 14,
  'src/modules/encounter/application/encounter.service.ts': 11,
  'src/modules/orders/application/diagnostic-report.service.ts': 13,
  'src/modules/orders/application/service-order.service.ts': 11,
  'src/modules/organization/application/organization.service.ts': 10,
  'src/modules/organization/application/site-resources.service.ts': 11,
  'src/modules/prescription/application/prescription.service.ts': 10,
  'src/modules/privacy/application/data-subject-requests.service.ts': 10,
  'src/modules/sri/application/voucher-monitor.service.ts': 9,
};

/** Public methods of each class in a source text (constructor, accessors and `private`/`protected`/`#` excluded). */
export function publicMethods(text: string): number {
  const tree = ts.createSourceFile('x.ts', text, ts.ScriptTarget.Latest, true);
  let count = 0;
  for (const statement of tree.statements) {
    if (!ts.isClassDeclaration(statement)) continue;
    for (const member of statement.members) {
      if (!ts.isMethodDeclaration(member)) continue;
      if (ts.isPrivateIdentifier(member.name)) continue;
      const hidden = (ts.getModifiers(member) ?? []).some(
        (m) =>
          m.kind === ts.SyntaxKind.PrivateKeyword ||
          m.kind === ts.SyntaxKind.ProtectedKeyword,
      );
      if (!hidden) count++;
    }
  }
  return count;
}

export interface Finding {
  readonly file: string;
  readonly message: string;
}

/** What to warn about, given each service's count and the baseline. */
export function review(
  counts: ReadonlyMap<string, number>,
  baseline: Readonly<Record<string, number>> = BASELINE,
): Finding[] {
  const findings: Finding[] = [];
  for (const [file, count] of counts) {
    const known = baseline[file];
    if (known === undefined && count > CEILING) {
      findings.push({ file, message: `${count} métodos públicos (techo ${CEILING}, ADR-008 §2): parte el servicio por agregado` }); // prettier-ignore
    } else if (known !== undefined && count > known) {
      findings.push({ file, message: `creció de ${known} a ${count} métodos públicos: ya pasaba de ${CEILING} (A11)` }); // prettier-ignore
    }
  }
  for (const [file, known] of Object.entries(baseline)) {
    const count = counts.get(file) ?? 0;
    if (count <= CEILING) {
      findings.push({ file, message: `ya tiene ${count} métodos públicos (≤ ${CEILING}): borra su línea de scripts/service-size.mts` }); // prettier-ignore
    } else if (count < known) {
      findings.push({ file, message: `la línea base dice ${known} y hoy tiene ${count}: baja el número en scripts/service-size.mts` }); // prettier-ignore
    }
  }
  return findings;
}

function services(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return services(path);
    return entry.name.endsWith('.service.ts') ? [path] : [];
  });
}

export function countServices(root: string): Map<string, number> {
  return new Map(
    services(join(root, 'src')).map((path) => [
      relative(root, path).split(sep).join('/'),
      publicMethods(readFileSync(path, 'utf8')),
    ]),
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const counts = countServices(process.cwd());
  const findings = review(counts);
  const past = [...counts.values()].filter((n) => n > CEILING).length;
  // stdout/stderr, not console: this is a report for a terminal, not a log line.
  if (process.argv.includes('--baseline')) {
    for (const [file, n] of [...counts].sort())
      if (n > CEILING) process.stdout.write(`  '${file}': ${n},\n`);
  } else if (findings.length === 0) {
    process.stdout.write(`arch:size — ${counts.size} servicios; ${past} pasan de ${CEILING} métodos públicos, todos en la línea base.\n`); // prettier-ignore
  } else {
    process.stderr.write(`arch:size — AVISO (no bloquea): ${findings.length} servicio(s) a mirar (ADR-008 §2, A11)\n`); // prettier-ignore
    for (const f of findings)
      process.stderr.write(`  ⚠ ${f.file}: ${f.message}\n`);
  }
}

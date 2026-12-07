import { createHash } from 'node:crypto';

/** A stretch of the conversation a proposal cites, on the listening's clock. */
export interface Cite {
  fromMs: number;
  toMs: number;
}

interface Span {
  startMs: number;
  endMs: number;
}

/** How many milliseconds a line and a cite share; a touching edge shares none. */
function shared(cite: Cite, line: Span): number {
  return Math.max(
    0,
    Math.min(cite.toMs, line.endMs) - Math.max(cite.fromMs, line.startMs),
  );
}

/**
 * AS-650. The line a cite points at: the one it overlaps the most —the first
 * on a tie—, or none. The whole pass (C6) moves edges by 20 ms to ~1.7 s:
 * the line «that holds `fromMs`» or «that fits whole inside» would then be
 * the one before, or none at all. A cite of one instant (`fromMs ===
 * toMs`) overlaps nothing: it is the line that holds it, as the screen reads
 * it (AS-100; code review).
 */
export function citedLine<L extends Span>(
  cite: Cite,
  lines: readonly L[],
): L | null {
  if (cite.fromMs === cite.toMs) {
    return (
      lines.find(
        (line) => line.startMs <= cite.fromMs && cite.fromMs < line.endMs,
      ) ?? null
    );
  }
  let best: L | null = null;
  let most = 0;
  for (const line of lines) {
    const overlap = shared(cite, line);
    if (overlap > most) {
      best = line;
      most = overlap;
    }
  }
  return best;
}

/**
 * AS-650. The lines a cite reads, in order: its line (`citedLine`) and every
 * other more than half of which falls inside it, so a cite of two lines still
 * reads both once their edges moved, and the few milliseconds of a
 * neighbouring line it grazes are not read as part of it. Empty when no line
 * overlaps it — also once the purge took them (AS-057).
 */
export function overlapping<L extends Span>(
  cite: Cite,
  lines: readonly L[],
): L[] {
  const cited = citedLine(cite, lines);
  return lines.filter(
    (line) =>
      line === cited || shared(cite, line) * 2 > line.endMs - line.startMs,
  );
}

/**
 * AS-649. The version of a transcript: SHA-256, in hex, of its lines in
 * order —start, end, who said it and text—. The same transcript is always
 * the same version; a moved edge, a voice or a word is another one, even
 * when its end does not change.
 */
export function transcriptVersion(
  lines: readonly (Span & { speaker?: string | null; text: string })[],
): string {
  const body = JSON.stringify(
    lines.map((line) => [line.startMs, line.endMs, line.speaker ?? null, line.text]), // prettier-ignore
  );
  return createHash('sha256').update(body).digest('hex');
}

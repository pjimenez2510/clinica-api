import type { PrismaClient } from '@prisma/client';

/** A sentence as a test says it: its stretch of the clock and who said it. */
export interface SaidLine {
  startMs: number;
  endMs: number;
  text: string;
  /** `PROFESSIONAL`, `PATIENT`, or nobody. */
  speaker?: string | null;
  /** `MODEL` (the default with a speaker) or `PROFESSIONAL`, by hand. */
  speakerSource?: string | null;
}

const VOICE: Record<string, string> = {
  PROFESSIONAL: 'professional',
  PATIENT: 'other-1',
};

/**
 * AS-644, AS-645. What the listening heard, kept as the final pass keeps it:
 * word by word in `transcript_word`, evenly over each line's stretch, after
 * the words the attention already has. The professional is the
 * `professional` voice and the patient the first other; a line without
 * speaker is nobody's. Every reader reads the turns of these words.
 */
export async function sayLines(
  prisma: PrismaClient,
  encounterId: string,
  lines: readonly SaidLine[],
  options: { scope?: string; createdAt?: Date } = {},
): Promise<void> {
  const scope = options.scope ?? 'CONSULTATION';
  const last = await prisma.transcriptWord.aggregate({
    where: { encounterId, scope },
    _max: { seq: true },
  });
  let seq = (last._max.seq ?? -1) + 1;
  const data = lines.flatMap((line) => {
    const said = line.text.split(/\s+/u).filter((word) => word !== '');
    const each = Math.max(1, Math.floor((line.endMs - line.startMs) / said.length)); // prettier-ignore
    const voice = line.speaker ? (VOICE[line.speaker] ?? null) : null;
    return said.map((text, at) => ({
      encounterId,
      scope,
      seq: seq++,
      startMs: line.startMs + at * each,
      endMs: at === said.length - 1 ? line.endMs : line.startMs + (at + 1) * each, // prettier-ignore
      text,
      speaker: voice,
      speakerSource: voice === null ? null : (line.speakerSource ?? 'MODEL'),
      createdAt: options.createdAt ?? new Date(),
    }));
  });
  if (data.length > 0) await prisma.transcriptWord.createMany({ data });
}

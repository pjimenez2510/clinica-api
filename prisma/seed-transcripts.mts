import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

/**
 * E33 (AS-520 to AS-530). Something to erase by hand in Parámetros ›
 * «Transcripciones»: two attentions of `medico@` at the site of his first
 * grant, each with phrases kept as the listening keeps them. One discharged,
 * which «Borrar ahora» erases; one still open, which it counts apart and
 * leaves (AS-530). Once: a second run finds the first phrase.
 */
const MINUTE = 60_000;
const MARK = 'Doctor, me duele la garganta desde el lunes.';
const PHRASES = [
  MARK,
  '¿Ha tenido fiebre?',
  'Sí, por las noches, como treinta y ocho.',
];

async function main() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('This seed is for development only.');
  }
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
  const prisma = new PrismaClient({ adapter });
  try {
    const already = await prisma.transcriptSegment.findFirst({
      where: { text: MARK },
      select: { id: true },
    });
    if (already) {
      console.log('Las transcripciones de prueba ya estaban sembradas.');
      return;
    }
    const doctor = await prisma.user.findUniqueOrThrow({
      where: { email: 'medico@clinica.ec' },
      select: { practitioner: { select: { id: true } }, roleGrants: { select: { siteId: true } } }, // prettier-ignore
    });
    if (!doctor.practitioner) throw new Error('medico@ has no practitioner');
    const siteId =
      doctor.roleGrants.find((grant) => grant.siteId !== null)?.siteId ??
      (await prisma.site.findFirstOrThrow({ select: { id: true } })).id;
    const patients = await prisma.patient.findMany({
      select: { id: true },
      take: 2,
      orderBy: { id: 'asc' },
    });
    if (patients.length < 2) throw new Error('Run db:seed:patients first');

    const now = Date.now();
    const heard = async (
      patientId: string,
      startedAt: Date,
      discharged: boolean,
    ) => {
      const encounter = await prisma.encounter.create({
        data: {
          siteId,
          practitionerId: doctor.practitioner!.id,
          patientId,
          startedAt,
          careModality: 'MORBIDITY',
          visitSequence: 'FIRST_TIME',
          ...(discharged
            ? {
                status: 'DISCHARGED' as const,
                endedAt: new Date(startedAt.getTime() + 20 * MINUTE),
                dischargeCondition: 'ALIVE' as const,
              }
            : {}),
        },
      });
      await prisma.transcriptSegment.createMany({
        data: PHRASES.map((text, i) => ({
          encounterId: encounter.id,
          startMs: i * 4_000,
          endMs: i * 4_000 + 3_000,
          text,
          createdAt: new Date(startedAt.getTime() + i * 4_000),
        })),
      });
    };
    await heard(patients[0]!.id, new Date(now - 3 * 60 * MINUTE), true);
    await heard(patients[1]!.id, new Date(now - 30 * MINUTE), false);
    console.log(
      'Transcripciones de prueba sembradas: una atención cerrada y una en curso (E33).',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});

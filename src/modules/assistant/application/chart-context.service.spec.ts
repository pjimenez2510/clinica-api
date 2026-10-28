import { describe, expect, it } from 'vitest';

import type { CodeUse, CodingContextReader, CodingEncounter } from '../../../shared/clinical/coding-context.port'; // prettier-ignore
import type { Cie10Entry, Cie10Lookup } from '../../../shared/clinical/cie10-lookup.port'; // prettier-ignore
import type { ChartBackgroundReader } from '../../../shared/clinical/chart-background.port'; // prettier-ignore
import type { AllergyAbsenceReader } from '../../../shared/clinical/allergy-absence.port'; // prettier-ignore
import type { SurvivingChartAllergyReader } from '../../../shared/clinical/patient-allergy.port'; // prettier-ignore
import type { ArrivalReferralReader, EncounterArrivalReferral } from '../../../shared/clinical/arrival-referral.port'; // prettier-ignore
import { EMPTY_CHART, type SavedVitals } from '../domain/chart-context';

import { ChartContextService, HISTORY_SENT } from './chart-context.service';
import { EARLIER_DIAGNOSES } from './earlier-diagnoses';
import type { EncounterVitalsReader } from './encounter-vitals.reader';

/**
 * AS-470, AS-474. What the chart says of an attention, read through the
 * shared readers: the surviving chart's allergies and history, the
 * attention's own vitals and the codes of earlier attentions with the
 * catalogue's names.
 */
const encounter: CodingEncounter = {
  id: 'enc-1',
  patientId: 'chart-absorbed',
  siteId: 'site-1',
  practitionerUserId: 'doctor-1',
  status: 'OPEN',
  clinicalDate: '2026-10-20', // fecha-fija: la fecha clínica solo se pasa al catálogo falso
};

const VITALS = { systolicBp: 112, diastolicBp: 74 } as SavedVitals;

function service(
  over: {
    vitals?: SavedVitals | null;
    allergies?: { substanceText: string; reaction: string | null }[];
    absence?: boolean;
    history?: { kind: 'PERSONAL' | 'FAMILY'; description: string; relative: string | null }[]; // prettier-ignore
    codes?: CodeUse[];
    catalogue?: Record<string, string>;
    referral?: EncounterArrivalReferral | null;
  } = {},
) {
  const asked: { history: unknown[]; absence: string[]; background: string[]; referral: string[] } = { history: [], absence: [], background: [], referral: [] }; // prettier-ignore
  const vitals: EncounterVitalsReader = { savedFor: () => Promise.resolve(over.vitals ?? null) }; // prettier-ignore
  const allergies = {
    activeForSurvivorOf: (chart: string) => Promise.resolve(chart === 'chart-absorbed' ? (over.allergies ?? []).map((each, index) => ({ id: `a${index}`, patientId: 'chart-survivor', substanceConceptId: null, criticality: 'UNABLE_TO_ASSESS' as const, recordedAt: new Date(0), ...each })) : []), // prettier-ignore
  } as SurvivingChartAllergyReader;
  const absences: AllergyAbsenceReader = {
    standingAbsenceFor: (chart) => {
      asked.absence.push(chart);
      return Promise.resolve(over.absence ? { assertedByName: 'Dra. Ficticia', assertedAt: new Date(0) } : null); // prettier-ignore
    },
  };
  const background = {
    survivorOf: () => Promise.resolve('chart-survivor'),
    activeHistory: (chart: string) => {
      asked.background.push(chart);
      return Promise.resolve(over.history ?? []);
    },
  } as unknown as ChartBackgroundReader;
  const context = {
    patientHistory: (...args: unknown[]) => {
      asked.history.push(args);
      return Promise.resolve(over.codes ?? []);
    },
  } as unknown as CodingContextReader;
  const catalogue = {
    resolveWritten: (codes: readonly string[]) =>
      Promise.resolve(codes.map((code): Cie10Entry | null => over.catalogue?.[code] ? { conceptId: `c-${code}`, code, display: over.catalogue[code] } : null)), // prettier-ignore
  } as unknown as Cie10Lookup;
  const referrals: ArrivalReferralReader = {
    referralOfEncounter: (encounterId) => {
      asked.referral.push(encounterId);
      return Promise.resolve(over.referral ?? null);
    },
  };
  return { charts: new ChartContextService(vitals, allergies, absences, background, context, catalogue, referrals), asked }; // prettier-ignore
}

describe('ChartContextService (AS-470, AS-474)', () => {
  it('AS-470 an empty chart reads as empty', async () => {
    expect(await service().charts.read(encounter, ['site-1'])).toEqual(
      EMPTY_CHART,
    );
  });

  it("AS-470 reads the attention's vitals, the surviving chart's allergies, absence and history", async () => {
    const { charts, asked } = service({
      vitals: VITALS,
      allergies: [{ substanceText: 'Amoxicilina', reaction: 'ronchas' }],
      absence: true,
      history: [{ kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre' }], // prettier-ignore
    });

    const read = await charts.read(encounter, ['site-1']);

    expect(read).toMatchObject({
      vitals: { encounterId: 'enc-1', values: VITALS },
      allergies: [{ substance: 'Amoxicilina', reaction: 'ronchas' }],
      noKnownAllergies: true,
      history: [{ kind: 'FAMILY', description: 'Hipertensión arterial', relative: 'Madre' }], // prettier-ignore
    });
    // D-169.2. What the screen shows: the surviving chart.
    expect(asked.absence).toEqual(['chart-survivor']);
    expect(asked.background).toEqual(['chart-survivor']);
  });

  it('AS-470 AS-474 names the codes of earlier attentions by the catalogue, within the sites given, and leaves out what it no longer has', async () => {
    const { charts, asked } = service({
      codes: [
        { code: 'E03.9', times: 3, lastUsedOn: '2026-07-01' }, // fecha-fija: no se lee, solo viaja en el dato falso
        { code: 'Z99.9', times: 1, lastUsedOn: '2026-06-01' }, // fecha-fija: no se lee, solo viaja en el dato falso
      ],
      catalogue: { 'E03.9': 'Hipotiroidismo, no especificado' },
    });

    const diagnoses = await charts.diagnoses(encounter, ['site-1']);

    expect(diagnoses).toEqual([{ conceptId: 'c-E03.9', code: 'E03.9', display: 'Hipotiroidismo, no especificado', times: 3 }]); // prettier-ignore
    expect(asked.history).toEqual([['chart-absorbed', 'enc-1', ['site-1'], EARLIER_DIAGNOSES, { definitiveOnly: true }]]); // prettier-ignore
  });

  it('AS-470 M2 sends at most the 15 most recent history entries, oldest first (M1: the reader orders by recordedAt, id)', async () => {
    const history = Array.from({ length: 20 }, (_, index) => ({ kind: 'PERSONAL' as const, description: `Antecedente ${index + 1}`, relative: null })); // prettier-ignore
    const { charts } = service({ history });

    const read = await charts.read(encounter, ['site-1']);

    expect(read.history.map((each) => each.description)).toEqual(history.slice(5).map((each) => each.description)); // prettier-ignore
    expect(HISTORY_SENT).toBe(15);
  });

  it('AS-536 reads the referral of the arrival the attention was born from: the origin and the reason', async () => {
    const { charts, asked } = service({
      referral: { origin: 'Centro de Salud Tipo C', reason: 'Valoración por cardiología' }, // prettier-ignore
    });

    const read = await charts.read(encounter, ['site-1']);

    expect(read.arrivalReferral).toEqual({
      origin: 'Centro de Salud Tipo C',
      reason: 'Valoración por cardiología',
    });
    expect(asked.referral).toEqual(['enc-1']);
  });

  it('AS-536 carries nothing of the sheet, even if a reader ever handed it over', async () => {
    const { charts } = service({
      referral: {
        origin: 'Centro de Salud Tipo C',
        reason: null,
        attachment: { fileName: 'hoja.pdf', mimeType: 'application/pdf' },
      } as EncounterArrivalReferral,
    });

    const read = await charts.read(encounter, ['site-1']);

    expect(read.arrivalReferral).toEqual({ origin: 'Centro de Salud Tipo C', reason: null }); // prettier-ignore
    expect(JSON.stringify(read)).not.toMatch(/hoja|pdf/i);
  });

  it('AS-536 an attention not born from a referred arrival has no referral', async () => {
    expect((await service().charts.read(encounter, ['site-1'])).arrivalReferral).toBeNull(); // prettier-ignore
  });
});

import { describe, expect, it } from 'vitest';

import { RECORDED_AND_CONFIRMED } from '../../../shared/clinical/allergy-verification.fixtures';
import type { CodeUse, CodingContextReader, CodingEncounter } from '../../../shared/clinical/coding-context.port'; // prettier-ignore
import type { Cie10Entry, Cie10Lookup } from '../../../shared/clinical/cie10-lookup.port'; // prettier-ignore
import type { ChartBackgroundReader } from '../../../shared/clinical/chart-background.port'; // prettier-ignore
import type { AllergyAbsenceReader } from '../../../shared/clinical/allergy-absence.port'; // prettier-ignore
import type { SurvivingChartAllergyReader } from '../../../shared/clinical/patient-allergy.port'; // prettier-ignore
import type { ArrivalReferralReader, EncounterArrivalReferral } from '../../../shared/clinical/arrival-referral.port'; // prettier-ignore
import { addDays, atWallClock, clinicalDateOf, WallClockTime } from '../../../shared/domain/clinic-time'; // prettier-ignore
import type { HistorySummarySwitch } from '../../../shared/clinical/history-summary-switch.port'; // prettier-ignore
import { EMPTY_CHART, type SavedVitals } from '../domain/chart-context';
import type {
  HistoryResult,
  PrescribedLine,
} from '../../../shared/clinical/clinical-history';
import type { SummaryAttention } from '../../../shared/clinical/history-summary';

import { ChartContextService, HISTORY_SENT } from './chart-context.service';
import { EARLIER_DIAGNOSES } from './earlier-diagnoses';
import type { ClinicalHistoryQuery, ClinicalHistoryReader } from '../../../shared/clinical/clinical-history.port'; // prettier-ignore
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

// Every date of the summary is derived from the clock: none is written by hand.
const NOW = new Date();
const TODAY = clinicalDateOf(NOW);
const at = (offset: number) => atWallClock(addDays(TODAY, offset), WallClockTime.parse('10:00')); // prettier-ignore
const LINE: PrescribedLine = {
  prescriptionId: 'rx-1',
  encounterId: 'enc-earlier',
  issuedAt: at(-40),
  conceptId: 'cnmb-C09CA01',
  genericName: 'Losartán',
  concentration: '50 mg',
  presentation: 'Tableta',
  dosageFormCode: 'TABLET',
  routeCode: 'ORAL',
  doseText: '1 tableta',
  frequencyText: 'cada 24 horas',
  durationDays: 90,
  fromMergedChart: false,
};

function service(
  over: {
    vitals?: SavedVitals | null;
    allergies?: { substanceText: string; reaction: string | null }[];
    absence?: boolean;
    history?: { kind: 'PERSONAL' | 'FAMILY'; description: string; relative: string | null }[]; // prettier-ignore
    codes?: CodeUse[];
    catalogue?: Record<string, string>;
    referral?: EncounterArrivalReferral | null;
    summaryOn?: boolean;
    lines?: PrescribedLine[];
    attentions?: Omit<SummaryAttention, 'medicines'>[];
    results?: HistoryResult[];
  } = {},
) {
  const asked: { history: unknown[]; absence: string[]; background: string[]; referral: string[]; switch: string[]; summary: ClinicalHistoryQuery[]; results: ClinicalHistoryQuery[] } = { history: [], absence: [], background: [], referral: [], switch: [], summary: [], results: [] }; // prettier-ignore
  const vitals: EncounterVitalsReader = { savedFor: () => Promise.resolve(over.vitals ?? null) }; // prettier-ignore
  const allergies = {
    activeForSurvivorOf: (chart: string) => Promise.resolve(chart === 'chart-absorbed' ? (over.allergies ?? []).map((each, index) => ({ id: `a${index}`, patientId: 'chart-survivor', substanceConceptId: null, criticality: 'UNABLE_TO_ASSESS' as const, recordedAt: new Date(0), ...RECORDED_AND_CONFIRMED, ...each })) : []), // prettier-ignore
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
  const summarySwitch: HistorySummarySwitch = {
    isOnAt: (siteId) => {
      asked.switch.push(siteId);
      return Promise.resolve(over.summaryOn ?? false);
    },
  };
  const history = {
    prescribedLines: (query: ClinicalHistoryQuery) => {
      asked.summary.push(query);
      return Promise.resolve(over.lines ?? []);
    },
    summaryAttentions: () => Promise.resolve(over.attentions ?? []),
    results: (query: ClinicalHistoryQuery) => {
      asked.results.push(query);
      return Promise.resolve(over.results ?? []);
    },
  } as unknown as ClinicalHistoryReader;
  return { charts: new ChartContextService(vitals, allergies, absences, background, context, catalogue, summarySwitch, history, () => NOW, referrals), asked }; // prettier-ignore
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

describe('ChartContextService with the history summary (AS-537 to AS-539)', () => {
  it('AS-537 with the site off, the summary is not read and the chart is the one of AS-470', async () => {
    const { charts, asked } = service({ lines: [LINE] });

    const read = await charts.read(encounter, ['site-1', 'site-2']);

    expect(read).toEqual(EMPTY_CHART);
    expect('summary' in read).toBe(false);
    expect(asked.switch).toEqual(['site-1']);
    expect(asked.summary).toEqual([]);
  });

  it("AS-538 AS-539 with the site on, sends the surviving chart at the attention's site only, and each earlier attention carries its own medicines", async () => {
    const { charts, asked } = service({
      summaryOn: true,
      lines: [LINE, { ...LINE, prescriptionId: 'rx-2', encounterId: 'enc-other', genericName: 'Amoxicilina', conceptId: 'cnmb-J01CA04', durationDays: 5, issuedAt: at(-90) }], // prettier-ignore
      attentions: [
        { encounterId: 'enc-1', startedAt: at(0), reason: 'Hoy', diagnoses: [], plan: null, noteSigned: true }, // prettier-ignore
        { encounterId: 'enc-earlier', startedAt: at(-40), reason: 'Control', diagnoses: [], plan: 'Seguir igual.', noteSigned: true }, // prettier-ignore
      ],
    });

    const read = await charts.read(encounter, ['site-1', 'site-2']);

    // The attention's site for what is sent; every site only to decide what is
    // still active or altered (D-313, decisión del autor 1).
    expect(asked.summary).toEqual([{ patientId: 'chart-survivor', sites: ['site-1'] }, { patientId: 'chart-survivor', sites: 'all' }]); // prettier-ignore
    expect(read.summary).toEqual({
      medications: [expect.objectContaining({ name: 'Losartán', daysAgo: 40 })],
      attentions: [{ daysAgo: 40, reason: 'Control', diagnoses: [], plan: 'Seguir igual.', medicines: ['Losartán'] }], // prettier-ignore
      results: [],
    });
  });

  it('AS-545 the summary alone, for the reading of problems, follows the same switch', async () => {
    expect(await service().charts.summary(encounter)).toBeNull();
    const on = await service({ summaryOn: true, lines: [LINE] }).charts.summary(encounter); // prettier-ignore
    expect(on?.medications.map((each) => each.name)).toEqual(['Losartán']);
  });
});

describe('ChartContextService — the results the reading of problems sends (AS-602)', () => {
  const ofThisOne = { id: '1', encounterId: encounter.id } as HistoryResult;
  const ofAnother = { id: '2', encounterId: 'enc-earlier' } as HistoryResult;

  it("AS-602 reads the surviving chart at the attention's site, and with the summary off sends only this attention's", async () => {
    const { charts, asked } = service({ results: [ofThisOne, ofAnother] });

    expect(await charts.orderResults(encounter)).toEqual([ofThisOne]);
    expect(asked.results).toEqual([{ patientId: 'chart-survivor', sites: ['site-1'] }]); // prettier-ignore
  });

  it('AS-602 with the summary on, those of other attentions go too (control)', async () => {
    const { charts } = service({ summaryOn: true, results: [ofThisOne, ofAnother] }); // prettier-ignore

    expect(await charts.orderResults(encounter)).toEqual([
      ofThisOne,
      ofAnother,
    ]);
  });
});

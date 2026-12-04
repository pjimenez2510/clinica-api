import type { WrittenItem } from '../../src/modules/prescription/domain/written-item.ts';

import type { PlannedPatient, Scenario } from './plan.mts';

/**
 * What each visit scenario writes —note, CIE-10 codes, CNMB drugs, laboratory—
 * and the measurements and results a patient of a given age and profile gets.
 * Pure data and functions, shared by `db:evaluacion` (`seed-history.mts`) and
 * `db:seed:demo` (`scripts/demo/`), so both write the same clinic.
 */
const DAY = 86_400_000;

// --- Clinical content of each scenario ----------------------------------

export interface Drug {
  cnmb: string;
  dosageForm: WrittenItem['dosageForm'];
  concentration: string;
  routeCode: string;
  quantity: number;
  doseAmount: number;
  doseUnit: WrittenItem['doseUnit'];
  frequency: NonNullable<WrittenItem['frequency']>;
  durationDays: number;
  instructions: string | null;
}
export interface Content {
  complaint: string;
  illness: string;
  exam: string;
  plan: string;
  codes: string[];
  drugs: Drug[];
  labs: string[];
  restDays?: number;
  /** A fever the note speaks of is the one the nurse measured. */
  temperatureC?: number;
}
export const tab = (cnmb: string, concentration: string, frequency: Drug['frequency'], days: number, quantity: number, instructions: string | null = null): Drug => ({ cnmb, dosageForm: 'TABLET', concentration, routeCode: 'ORAL', quantity, doseAmount: 1, doseUnit: 'TABLET', frequency, durationDays: days, instructions }); // prettier-ignore

export const SCENARIOS: Record<Scenario, Content> = {
  HTA_CONTROL: { complaint: 'Control de presión arterial', illness: 'Paciente hipertenso en tratamiento, refiere adherencia; niega cefalea, dolor torácico o edemas.', exam: 'Ruidos cardíacos rítmicos, sin soplos. Pulmones limpios. Sin edema de miembros inferiores.', plan: 'Continuar antihipertensivo, dieta hiposódica, actividad física. Control en 6 a 8 semanas con biometría y glucosa.', codes: ['I10.X'], drugs: [tab('C09AA02', '10 mg', 'EVERY_12_HOURS', 60, 120)], labs: ['LAB-GLUCOSA-AYUNAS', 'LAB-BH'] }, // prettier-ignore
  DM2_CONTROL: { complaint: 'Control de diabetes', illness: 'Diabetes tipo 2 en tratamiento oral; refiere poliuria ocasional, sin hipoglucemias.', exam: 'Pies sin lesiones, pulsos pedios presentes, sensibilidad conservada.', plan: 'Metformina, plan de alimentación y ejercicio. Glucosa en ayunas de control. Educación en signos de alarma.', codes: ['E11.9'], drugs: [tab('A10BA02', '850 mg', 'EVERY_12_HOURS', 60, 120, 'Tomar con las comidas')], labs: ['LAB-GLUCOSA-AYUNAS'] }, // prettier-ignore
  HTA_DM2_CONTROL: { complaint: 'Control de hipertensión y diabetes', illness: 'Adulto mayor con hipertensión, diabetes y dislipidemia; refiere cansancio leve, sin dolor torácico.', exam: 'Ruidos cardíacos rítmicos. Pies sin úlceras. Sin edemas.', plan: 'Losartán, metformina y atorvastatina. Glucosa y biometría de control.', codes: ['I10.X', 'E11.9', 'E78.5'], drugs: [tab('C09CA01', '50 mg', 'ONCE_DAILY', 30, 30), tab('A10BA02', '850 mg', 'EVERY_12_HOURS', 30, 60, 'Tomar con las comidas'), tab('C10AA05', '20 mg', 'AT_BEDTIME', 30, 30)], labs: ['LAB-GLUCOSA-AYUNAS', 'LAB-BH'] }, // prettier-ignore
  ASMA_CRISIS: { complaint: 'Dificultad para respirar y silbido de pecho', illness: 'Dos días de tos y sibilancias tras cuadro gripal; usa inhalador de rescate más de tres veces al día.', exam: 'Sibilancias espiratorias difusas, sin tiraje. Saturación conservada.', plan: 'Salbutamol inhalado, signos de alarma, control en una semana.', codes: ['J45.9'], drugs: [{ cnmb: 'R03AC02', dosageForm: 'INHALER', concentration: '0,1 mg/dosis', routeCode: 'INHALATION', quantity: 1, doseAmount: 2, doseUnit: 'PUFF', frequency: 'EVERY_6_HOURS', durationDays: 7, instructions: 'Con espaciador' }], labs: [], restDays: 2 }, // prettier-ignore
  ASMA_CONTROL: { complaint: 'Control de asma', illness: 'Asma con buen control; síntomas diurnos menos de dos veces por semana.', exam: 'Murmullo vesicular conservado, sin sibilancias.', plan: 'Salbutamol de rescate. Evitar desencadenantes.', codes: ['J45.9'], drugs: [{ cnmb: 'R03AC02', dosageForm: 'INHALER', concentration: '0,1 mg/dosis', routeCode: 'INHALATION', quantity: 1, doseAmount: 2, doseUnit: 'PUFF', frequency: 'EVERY_8_HOURS', durationDays: 30, instructions: 'Solo si hay silbido o falta de aire' }], labs: [] }, // prettier-ignore
  HIPOTIROIDISMO_CONTROL: { complaint: 'Control de tiroides', illness: 'Hipotiroidismo en reemplazo; refiere menos cansancio, sin palpitaciones.', exam: 'Tiroides no palpable. Piel normal. Reflejos normales.', plan: 'Levotiroxina en ayunas. Biometría de control.', codes: ['E03.9'], drugs: [tab('H03AA01', '50 mcg', 'ONCE_DAILY', 60, 60, 'En ayunas, 30 minutos antes del desayuno')], labs: ['LAB-BH'] }, // prettier-ignore
  EMBARAZO_CONTROL: { complaint: 'Control prenatal', illness: 'Embarazo de curso normal; movimientos fetales presentes, sin sangrado ni pérdida de líquido.', exam: 'Altura uterina acorde a la edad gestacional. Frecuencia cardíaca fetal presente.', plan: 'Hierro y ácido fólico, signos de alarma obstétrica, control mensual.', codes: ['Z34.9'], drugs: [tab('B03AD', '60 mg + 400 mcg', 'ONCE_DAILY', 30, 30)], labs: ['LAB-EMO'] }, // prettier-ignore
  EMBARAZO_ANEMIA: { complaint: 'Control prenatal; cansancio', illness: 'Embarazo de primer trimestre; refiere cansancio y palidez.', exam: 'Conjuntivas pálidas. Resto normal.', plan: 'Hierro y ácido fólico, biometría de control.', codes: ['O99.0'], drugs: [tab('B03AD', '60 mg + 400 mcg', 'ONCE_DAILY', 30, 30)], labs: ['LAB-BH', 'LAB-EMO'] }, // prettier-ignore
  NINO_RESFRIADO: { complaint: 'Tos y moco desde hace tres días', illness: 'Rinorrea hialina, tos seca y febrícula; come bien.', exam: 'Faringe levemente eritematosa. Pulmones limpios.', plan: 'Paracetamol por fiebre, lavados nasales, signos de alarma respiratoria.', codes: ['J06.9'], drugs: [{ cnmb: 'N02BE01', dosageForm: 'ORAL_SUSPENSION', concentration: '160 mg/5 mL', routeCode: 'ORAL', quantity: 1, doseAmount: 5, doseUnit: 'MILLILITRE', frequency: 'EVERY_6_HOURS', durationDays: 3, instructions: 'Solo si la temperatura pasa de 38 °C' }], labs: [] }, // prettier-ignore
  NINO_DIARREA: { complaint: 'Deposiciones líquidas', illness: 'Cuatro deposiciones líquidas al día sin sangre; tolera la vía oral.', exam: 'Hidratado, abdomen blando, ruidos hidroaéreos aumentados.', plan: 'Hidratación oral, dieta, signos de deshidratación.', codes: ['A09.9'], drugs: [{ cnmb: 'N02BE01', dosageForm: 'ORAL_SUSPENSION', concentration: '160 mg/5 mL', routeCode: 'ORAL', quantity: 1, doseAmount: 5, doseUnit: 'MILLILITRE', frequency: 'EVERY_8_HOURS', durationDays: 2, instructions: 'Si hay fiebre' }], labs: [] }, // prettier-ignore
  NINO_PARASITOSIS: { complaint: 'Dolor de barriga y poco apetito', illness: 'Dolor abdominal difuso intermitente y prurito anal nocturno.', exam: 'Abdomen blando, depresible, sin masas.', plan: 'Albendazol dosis única, higiene de manos, desparasitar a la familia.', codes: ['B82.9'], drugs: [{ cnmb: 'P02CA03', dosageForm: 'ORAL_SUSPENSION', concentration: '20 mg/mL', routeCode: 'ORAL', quantity: 1, doseAmount: 20, doseUnit: 'MILLILITRE', frequency: 'SINGLE_DOSE', durationDays: 1, instructions: null }], labs: ['LAB-BH'] }, // prettier-ignore
  NINO_CONTROL: { complaint: 'Control de niño sano', illness: 'Asintomático; desarrollo acorde a la edad, vacunas al día.', exam: 'Examen físico normal para la edad.', plan: 'Alimentación, estimulación, próximo control.', codes: ['Z00.1'], drugs: [], labs: [] }, // prettier-ignore
  FARINGITIS: { temperatureC: 38.5, complaint: 'Dolor de garganta y fiebre', illness: 'Odinofagia intensa y fiebre de 38,5 °C desde ayer, sin tos.', exam: 'Amígdalas hipertróficas con exudado, adenopatías cervicales dolorosas.', plan: 'Amoxicilina por 10 días, paracetamol, reposo.', codes: ['J02.9'], drugs: [{ ...tab('J01CA04', '500 mg', 'EVERY_8_HOURS', 10, 30), dosageForm: 'CAPSULE', doseUnit: 'CAPSULE' }, tab('N02BE01', '500 mg', 'EVERY_8_HOURS', 3, 9, 'Si hay fiebre o dolor')], labs: [], restDays: 2 }, // prettier-ignore
  IVU: { complaint: 'Ardor al orinar', illness: 'Disuria y polaquiuria de dos días, sin fiebre ni dolor lumbar.', exam: 'Puño percusión negativa. Dolor leve suprapúbico.', plan: 'Nitrofurantoína, abundantes líquidos, EMO de control.', codes: ['N39.0'], drugs: [tab('J01XE01', '100 mg', 'EVERY_12_HOURS', 5, 10)], labs: ['LAB-EMO'] }, // prettier-ignore
  LUMBALGIA: { complaint: 'Dolor de espalda baja', illness: 'Dolor lumbar mecánico tras cargar peso, sin irradiación ni pérdida de fuerza.', exam: 'Contractura paravertebral lumbar. Lasègue negativo.', plan: 'Ibuprofeno, calor local, reposo relativo.', codes: ['M54.5'], drugs: [tab('M01AE01', '400 mg', 'EVERY_8_HOURS', 5, 15, 'Después de las comidas')], labs: [], restDays: 3 }, // prettier-ignore
  GASTRITIS: { complaint: 'Ardor en el estómago', illness: 'Epigastralgia urente postprandial de dos semanas.', exam: 'Dolor leve a la palpación en epigastrio, sin signos peritoneales.', plan: 'Omeprazol, dieta, evitar AINE y alcohol.', codes: ['K29.7'], drugs: [{ ...tab('A02BC01', '20 mg', 'ONCE_DAILY', 28, 28, 'En ayunas'), dosageForm: 'CAPSULE', doseUnit: 'CAPSULE' }], labs: [] }, // prettier-ignore
  GASTROENTERITIS: { complaint: 'Diarrea y vómito', illness: 'Cinco deposiciones líquidas y dos vómitos desde anoche; tolera líquidos.', exam: 'Mucosas semihúmedas, abdomen blando, ruidos aumentados.', plan: 'Hidratación oral, dieta, paracetamol si hay fiebre.', codes: ['A09.9'], drugs: [tab('N02BE01', '500 mg', 'EVERY_8_HOURS', 2, 6, 'Si hay fiebre')], labs: ['LAB-BH'], restDays: 2 }, // prettier-ignore
};

// --- Measurements -----------------------------------------------------

const wobble = (seed: number, size: number) => Math.round(Math.sin(seed * 1.7) * size * 10) / 10; // prettier-ignore

export function ageYears(patient: PlannedPatient, at: Date): number {
  return (at.getTime() - new Date(`${patient.birthDate}T12:00:00-05:00`).getTime()) / (365.25 * DAY); // prettier-ignore
}

export function vitalsFor(
  patient: PlannedPatient,
  ordinal: number,
  at: Date,
  complaint: string,
  feverC?: number,
) {
  const age = ageYears(patient, at);
  const seed = patient.index * 10 + ordinal;
  if (age < 12) {
    const heightCm = Math.round((age < 2 ? 50 + age * 25 : 75 + (age - 1) * 6.5) * 10) / 10; // prettier-ignore
    return {
      weightKg: Math.round((age < 2 ? 3.4 + age * 6 : 9 + age * 2.6) * 10) / 10,
      heightCm,
      heightPosition: age < 2 ? ('LYING' as const) : ('STANDING' as const),
      ...(age < 5 ? { headCircumferenceCm: Math.round((age < 1 ? 35 + age * 11 : 46 + (age - 1) * 1.2) * 10) / 10 } : {}), // prettier-ignore
      heartRate: Math.round(age < 2 ? 120 : 95 + wobble(seed, 8)),
      respiratoryRate: age < 2 ? 32 : 22,
      temperatureC: feverC ?? Math.round((37.2 + wobble(seed, 0.6)) * 10) / 10,
      oxygenSaturation: 97,
      presentingComplaint: complaint,
    };
  }
  const chronicBp = ['HTA', 'HTA_DM2'].includes(patient.profile);
  // Pressure improves visit after visit for the hypertensive.
  const systolic = chronicBp
    ? 152 - ordinal * 4 + wobble(seed, 5)
    : 116 + wobble(seed, 6);
  const baseWeight = patient.sex === 'FEMALE' ? 64 : 76;
  // Adolescents keep growing from where the child curve left them.
  const teen = age < 18 ? { weightKg: 40 + (age - 12) * 5, heightCm: 146 + (age - 12) * 4 } : null; // prettier-ignore
  const weightKg = teen
    ? teen.weightKg
    : patient.profile === 'EMBARAZO'
      ? 58 + ordinal * 2.4
      : baseWeight + (patient.index % 7) * 2 - (['DM2', 'HTA_DM2'].includes(patient.profile) ? ordinal * 0.8 : 0); // prettier-ignore
  return {
    weightKg: Math.round(weightKg * 10) / 10,
    heightCm: teen ? Math.round(teen.heightCm * 10) / 10 : patient.sex === 'FEMALE' ? 155 + (patient.index % 9) : 166 + (patient.index % 11), // prettier-ignore
    heightPosition: 'STANDING' as const,
    abdominalCircumferenceCm: Math.round(weightKg + 12),
    systolicBp: Math.round(systolic),
    diastolicBp: Math.round(systolic * 0.62),
    heartRate: Math.round(74 + wobble(seed, 8)),
    respiratoryRate: patient.profile === 'ASMA' && ordinal % 2 === 0 ? 24 : 16,
    temperatureC: feverC ?? Math.round((36.6 + wobble(seed, 0.3)) * 10) / 10,
    oxygenSaturation: patient.profile === 'ASMA' && ordinal % 2 === 0 ? 93 : 97,
    presentingComplaint: complaint,
  };
}

/**
 * Children's liquid doses follow the weight the nurse measured: paracetamol
 * 15 mg/kg (160 mg/5 mL, up to 15 mL); albendazole 200 mg under two years,
 * 400 mg from two (WHO).
 */
export function childDose(
  d: Drug,
  p: PlannedPatient,
  ordinal: number,
  at: Date,
): Partial<WrittenItem> {
  if (d.doseUnit !== 'MILLILITRE') return {};
  if (d.cnmb === 'P02CA03')
    return { doseAmount: ageYears(p, at) < 2 ? 10 : 20 };
  const { weightKg } = vitalsFor(p, ordinal, at, '');
  return {
    doseAmount: Math.min(
      15,
      Math.max(1, Math.round(((15 * weightKg) / 32) * 2) / 2),
    ),
  };
}

/** One patient's fasting glucose goes past the critical limit once (and is phoned). */
export const CRITICAL_PATIENT = 7;

export function resultsFor(
  service: string,
  patient: PlannedPatient,
  ordinal: number,
  scenario: Scenario,
) {
  const seed = patient.index * 10 + ordinal;
  const diabetic = ['DM2', 'HTA_DM2'].includes(patient.profile);
  switch (service) {
    case 'LAB-GLUCOSA-AYUNAS':
      return [{ code: 'GLU', valueNumeric: diabetic ? (patient.index === CRITICAL_PATIENT && ordinal === 1 ? 438 : Math.round(186 - ordinal * 12 + wobble(seed, 10))) : Math.round(88 + wobble(seed, 8)) }]; // prettier-ignore
    case 'LAB-BH': {
      const female = patient.sex === 'FEMALE';
      const anaemic = patient.profile === 'EMBARAZO' && ordinal === 1;
      const hb = anaemic ? 9.6 : (female ? 13.1 : 14.8) + wobble(seed, 0.8);
      return [
        { code: 'HB', valueNumeric: Math.round(hb * 10) / 10 },
        { code: 'HCT', valueNumeric: Math.round(hb * 3 * 10) / 10 },
        {
          code: 'WBC',
          valueNumeric: Math.round((7.4 + wobble(seed, 2)) * 10) / 10,
        },
        { code: 'PLT', valueNumeric: Math.round(260 + wobble(seed, 50)) },
        { code: 'NEUT-PCT', valueNumeric: Math.round(58 + wobble(seed, 8)) },
        { code: 'LYMPH-PCT', valueNumeric: Math.round(32 + wobble(seed, 6)) },
      ];
    }
    case 'LAB-EMO': {
      const infected = scenario === 'IVU';
      return [
        { code: 'EMO-COLOR', valueCode: 'Amarillo' },
        { code: 'EMO-ASPECTO', valueCode: infected ? 'Turbio' : 'Claro' },
        { code: 'EMO-DENSIDAD', valueNumeric: 1.02 },
        { code: 'EMO-PH', valueNumeric: 6 },
        { code: 'EMO-PROTEINAS', valueCode: 'Negativo' },
        { code: 'EMO-GLUCOSA', valueCode: 'Negativo' },
        { code: 'EMO-NITRITOS', valueCode: infected ? 'Positivo' : 'Negativo' },
        { code: 'EMO-LEUCOCITOS-CAMPO', valueNumeric: infected ? 25 : 2 },
        { code: 'EMO-HEMATIES-CAMPO', valueNumeric: infected ? 6 : 1 },
        { code: 'EMO-CELULAS-EPITELIALES', valueCode: 'Escasas' },
        {
          code: 'EMO-BACTERIAS',
          valueCode: infected ? 'Abundantes' : 'Escasas',
        },
      ];
    }
    default:
      return [];
  }
}

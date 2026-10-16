import { describe, expect, it } from 'vitest';

import { readCertificate } from './certificate-reading';

const said = (...texts: string[]) =>
  texts.map((text, at) => ({ startMs: at * 10_000, endMs: at * 10_000 + 9_000, text })); // prettier-ignore

describe('AS-299 the certificate said aloud, read by rules', () => {
  it('AS-299 Carmen: a rest for one day, each with its phrase, though a «no» about work comes before', () => {
    const read = readCertificate(
      said(
        'Le receto nitrofurantoína.',
        'doctora me puede dar un certificado hoy no voy a poder ir a trabajar si le hago un certificado de reposo por un día muchas gracias doctora',
      ),
    );

    expect(read).toEqual({
      type: { value: 'MEDICAL_REST', quote: 'certificado de reposo', startMs: 10_000 }, // prettier-ignore
      days: { value: 1, quote: 'por un día', startMs: 10_000 },
    });
  });

  it('AS-299 the days in figures, and an attendance certificate has no days', () => {
    expect(readCertificate(said('Le doy un certificado médico de reposo por 3 días.'))?.days?.value).toBe(3); // prettier-ignore
    expect(
      readCertificate(said('Le hago un certificado de asistencia.')),
    ).toEqual({
      type: { value: 'ATTENDANCE', quote: 'certificado de asistencia', startMs: 0 }, // prettier-ignore
      days: null,
    });
  });

  it('AS-299 a rest whose days were not said proposes the type alone', () => {
    expect(readCertificate(said('Le hago un certificado de reposo.'))?.days).toBeNull(); // prettier-ignore
  });

  it('AS-299 nothing when no certificate was said, when only one was asked for without a type, or when it is denied', () => {
    expect(readCertificate(said('Tome mucha agua.'))).toBeNull();
    expect(readCertificate(said('Doctora, ¿me puede dar un certificado?'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('No le hago un certificado de reposo, no hace falta.'))).toBeNull(); // prettier-ignore
    // Control: the same sentence without its «no» is read.
    expect(readCertificate(said('Le hago un certificado de reposo, no hace falta más.'))?.type.value).toBe('MEDICAL_REST'); // prettier-ignore
  });

  it('AS-299 the last said wins, and a rest beyond thirty days is left to type', () => {
    const read = readCertificate(said('Le hago un certificado de reposo por dos días.', 'Mejor, un certificado de reposo por 45 días.')); // prettier-ignore
    expect(read?.type.startMs).toBe(10_000);
    expect(read?.days).toBeNull();
  });
});

describe('AS-299 what takes a certificate back (revisión M1)', () => {
  it('AS-299 a denial said after it takes it back, and a denial further back in its clause still denies', () => {
    expect(readCertificate(said('Le hago un certificado de reposo por dos días.', 'No, mejor no le hago el certificado de reposo.'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('No, no le voy a hacer el certificado de reposo.'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('No creo que haga falta un certificado de reposo.'))).toBeNull(); // prettier-ignore
  });

  it('AS-299 the patient asking for one is not the certificate said', () => {
    expect(readCertificate(said('Doctora, ¿me puede dar un certificado de reposo por tres días?'))).toBeNull(); // prettier-ignore
    // Control: the physician's answer is.
    expect(readCertificate(said('Doctora, ¿me puede dar un certificado de reposo por tres días?', 'Sí, le hago un certificado de reposo por tres días.'))?.days?.value).toBe(3); // prettier-ignore
  });
});

describe('AS-385 the certificate said with its days and no «de reposo» after it (D-270 §1)', () => {
  it('AS-385 «certificado por 3 días» and «certificado por un día de reposo» are a rest for the days said', () => {
    const l19 = readCertificate(said('Biometría hemática y la prueba de dengue NS1 con anticuerpos. Le doy certificado por 3 días. Si sangra, vomita o le duele mucho la barriga, a emergencia inmediatamente.')); // prettier-ignore
    expect(l19).toMatchObject({ type: { value: 'MEDICAL_REST', quote: 'certificado' }, days: { value: 3, quote: 'por 3 días' } }); // prettier-ignore
    expect(readCertificate(said('Un coproparasitario. Le doy certificado por un día de reposo.'))).toMatchObject({ type: { value: 'MEDICAL_REST' }, days: { value: 1 } }); // prettier-ignore
    expect(readCertificate(said('Le doy un certificado médico por dos días.'))?.days?.value).toBe(2); // prettier-ignore
  });

  it('AS-385 only the days said: a certificate asked for with no days leaves them empty, whatever the diagnosis', () => {
    // Control: the same consultation with its days said proposes them.
    expect(readCertificate(said('Es dengue sin signos de alarma.', 'Le doy certificado de reposo por 5 días.'))?.days?.value).toBe(5); // prettier-ignore
    expect(readCertificate(said('Es dengue sin signos de alarma.', 'Le doy certificado de reposo.', 'Descanse en casa.'))).toMatchObject({ type: { value: 'MEDICAL_REST' }, days: null }); // prettier-ignore
    // A «por N días» of another thing is no certificate: the pills, the return.
    expect(readCertificate(said('Tome amoxicilina por 7 días y vuelva si no mejora en 3 días.'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('Doctora, ¿me da certificado por 3 días?'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('No le doy certificado por 3 días.'))).toBeNull(); // prettier-ignore
  });
});

describe('AS-385 (revisión clínica G5): a rest not given to this patient now is none', () => {
  it('AS-385 G5: denied after it, replaced by another type, conditional, asked for, someone else’s or past', () => {
    expect(readCertificate(said('Certificado por 3 días no, solo le doy certificado de asistencia.'))?.type.value).toBe('ATTENDANCE'); // prettier-ignore
    expect(readCertificate(said('Le doy certificado de asistencia, el certificado por 3 días se lo da el IESS.'))?.type.value).toBe('ATTENDANCE'); // prettier-ignore
    for (const line of [
      'Certificado por 3 días no le puedo dar.',
      'A usted, la mamá, le doy un certificado por 3 días para que cuide al niño.',
      'El certificado por dos días que le dieron en el otro centro ya venció.',
      'Ya tiene certificado por 3 días del IESS.',
      'Si no mejora, le doy certificado por 3 días.',
      'Doctora me da certificado por 3 días',
      'La vez pasada me dieron certificado por 3 días y no me curé.',
    ])
      expect(readCertificate(said(line)), line).toBeNull();
    // Controls: Carmen, unpunctuated, and a rest for the IESS.
    expect(readCertificate(said('doctora me puede dar un certificado hoy no voy a poder ir a trabajar si le hago un certificado de reposo por un día muchas gracias'))?.days?.value).toBe(1); // prettier-ignore
    expect(readCertificate(said('Le doy certificado de reposo por 3 días para el IESS.'))?.days?.value).toBe(3); // prettier-ignore
  });
});

describe('AS-385 (revisión clínica, segunda ronda G-F, I-F): in doubt, none', () => {
  it('AS-385 G-F: denied later, conditional, for someone else, past or asked for', () => {
    expect(readCertificate(said('Le doy certificado de reposo por 3 días.', 'Bueno, mejor sin certificado.'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('Le doy certificado de reposo por 3 días.', 'Mejor no, no le doy certificado.'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('El certificado de reposo, no se lo doy.'))).toBeNull(); // prettier-ignore
    expect(readCertificate(said('Le doy certificado de reposo por 2 días… no, mejor de asistencia.'))?.type.value).not.toBe('MEDICAL_REST'); // prettier-ignore
    for (const line of [
      'En caso de que empeore, le doy certificado de reposo por 3 días.',
      'Si la fiebre sube, le doy certificado de reposo por 3 días.',
      'Si mañana amanece con fiebre, regrese y le doy certificado de reposo por 3 días.',
      'Cuando regrese con los exámenes le doy certificado de reposo por 3 días.',
      'A su esposo le doy certificado de reposo por 3 días.',
      'Para su hija le hago certificado de reposo por 3 días.',
      'La semana anterior le di certificado de reposo por 3 días.',
      'Usted tuvo certificado de reposo por 3 días el mes pasado.',
      'Quiero certificado de reposo por 3 días.',
      'Necesito certificado de reposo por 3 días.',
      'Doctor, me puede hacer certificado de reposo por 3 días.',
      'Deme certificado de reposo por 3 días.',
      'Mi jefe me pide certificado de reposo por 3 días.',
    ])
      expect(readCertificate(said(line)), line).toBeNull();
  });

  it('AS-385 I-F: a «sí» with a condition elsewhere, or a «no se preocupe», still gives it', () => {
    expect(readCertificate(said('Si tiene fiebre tome paracetamol, y le doy certificado de reposo por 3 días.'))?.days?.value).toBe(3); // prettier-ignore
    expect(readCertificate(said('No se preocupe le doy certificado de reposo por 2 días'))?.days?.value).toBe(2); // prettier-ignore
    expect(readCertificate(said('Le doy certificado de reposo para su trabajo por 2 días.'))?.type.value).toBe('MEDICAL_REST'); // prettier-ignore
  });
});

import { composeForm117 } from '../../../shared/domain/form-117/form-117';

import type { DocumentKind } from './document-kind';
import type {
  DocumentSubject,
  PatientIdentity,
  PractitionerIdentity,
} from './document-source';

/**
 * DOC-038. The fictitious content a template preview is painted with.
 *
 * ═══════════════════════════════════════════════════════════════════════════
 * WHY THE PREVIEW IS A REAL DOCUMENT WITH INVENTED CONTENT
 * ═══════════════════════════════════════════════════════════════════════════
 *
 * The preview is painted by THE SAME generator that issues: an HTML imitation
 * would be the browser printing D-095 retired, and what the administrator saw
 * would not be what comes out. So the identity — logo, name, colour, footer —
 * is the clinic's real one, and only the CONTENT is made up, and says so on
 * every line a pharmacist could mistake for a real prescription.
 *
 * Nothing here is a person: the cédula carries a computed check digit and the
 * names say «MUESTRA».
 */

/** Printed wherever a sample could be mistaken for a real document. */
export const SAMPLE_MARK = 'MUESTRA SIN VALIDEZ';

/**
 * The sample's verification code. Its QR leads to the public page, which
 * answers that no document has it — which is the truth.
 */
export const SAMPLE_CODE = 'MUESTRA';

const patient: PatientIdentity = {
  fullName: 'MUESTRA PACIENTE Ejemplo',
  identifier: '1710034065',
  mrn: 'HC0000000000',
  ageYears: 42,
  ageMonths: 3,
};

const practitioner: PractitionerIdentity = {
  fullName: 'MUESTRA PROFESIONAL Ejemplo',
  acessRegistration: 'ACESS-0000-0000',
  mspCode: null,
  seal: null,
  signature: null,
  contactPhone: '0990000000',
};

const diagnoses = [
  { code: 'I10', display: 'Hipertensión esencial (primaria)' },
] as const;

/**
 * One sample subject of the given class, issued at `issuedAt` — the instant
 * comes in, as every instant in this layer does.
 */
export function sampleSubject(
  kind: DocumentKind,
  issuedAt: Date,
): DocumentSubject {
  switch (kind) {
    case 'PRESCRIPTION':
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          status: 'ACTIVE',
          issuedAt,
          city: 'Quito',
          sequenceNumber: 1,
          verificationCode: SAMPLE_CODE,
          warningSigns: `${SAMPLE_MARK}. Dolor de cabeza intenso.`,
          nonPharmacologicalAdvice:
            'Reduzca la sal y camine treinta minutos al día.',
          patient,
          diagnoses,
          allergies: [{ substanceText: 'Penicilina', unconfirmed: false }],
          noKnownAllergies: null,
          prescriber: practitioner,
          lines: [
            {
              genericName: 'Enalapril',
              presentation: 'Tableta',
              concentration: '10 mg',
              routeCode: 'ORAL',
              quantity: 30,
              doseText: '1 tableta',
              frequencyText: 'cada 24 horas',
              durationDays: 30,
              continuousUse: false,
              instructions: 'Tome 1 tableta cada mañana. No la suspenda.',
              offFormulary: false,
              offFormularyJustification: null,
            },
          ],
        },
      };
    case 'SERVICE_ORDER':
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          number: 1,
          verificationCode: SAMPLE_CODE,
          requestedAt: issuedAt,
          category: 'LABORATORY',
          priority: 'ROUTINE',
          clinicalNoteText: SAMPLE_MARK,
          patient,
          patientSex: 'FEMALE',
          diagnoses,
          orderedBy: practitioner,
          items: [
            {
              code: 'MUESTRA',
              display: 'Creatinina sérica',
              specimen: 'Sangre',
              preparation: 'Ayuno de 8 horas.',
              fasting: { hours: 8 },
              section: 'QUÍMICA SANGUÍNEA',
              status: 'REQUESTED',
            },
          ],
        },
      };
    case 'MEDICAL_CERTIFICATE':
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          issuedByUserId: 'sample',
          // The same composer the issued certificate goes through: a sample
          // laid out by hand would preview a 117 nobody issues.
          form: composeForm117({
            certificate: {
              id: 'sample',
              number: 1,
              verificationCode: SAMPLE_CODE,
              type: 'ATTENDANCE',
              issuedAt,
              restFrom: null,
              restTo: null,
              includeDiagnosis: true,
              contingencyType: null,
              maternity: null,
              revokedAt: null,
              revocationReason: null,
            },
            site: {
              name: 'MUESTRA',
              mspUnicode: '000000',
              city: 'Quito',
              address: null,
              phone: null,
            },
            patient: {
              familyName: 'MUESTRA',
              secondFamilyName: null,
              givenName: 'PACIENTE',
              secondGivenName: 'Ejemplo',
              sex: 'FEMALE',
              mrn: 'MUESTRA',
              employerName: null,
              jobTitle: null,
              residenceAddressLine: null,
              phone: null,
              identifiers: [{ type: 'CEDULA', value: '1710034065' }],
            },
            encounter: {
              startedAt: issuedAt,
              endedAt: issuedAt,
              ageYears: patient.ageYears,
              ageMonths: patient.ageMonths,
              ageDays: null,
            },
            // CER-027. The sample marks DEF, so the preview shows the column.
            diagnoses: diagnoses.map((d) => ({
              ...d,
              certainty: 'DEFINITIVE' as const,
            })),
            practitioner: {
              givenNames: 'MUESTRA',
              familyNames: 'PROFESIONAL Ejemplo',
              cedula: null,
              primarySpecialty: null,
              hasSeal: false,
            },
          }),
          issuedBy: practitioner,
        },
      };
    case 'ENCOUNTER_SUMMARY':
      // DOC-113. The preview of the summary's template, on invented data.
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          verificationCode: SAMPLE_CODE,
          status: 'COMPLETED',
          startedAt: issuedAt,
          patient,
          patientSex: 'FEMALE',
          practitioner,
          vitals: [
            { label: 'Presión arterial', value: '120/80 mmHg' },
            { label: 'Temperatura', value: '36,8 °C' },
          ],
          note: {
            signedAt: issuedAt,
            amendedAt: null,
            withoutCertificate: true,
            sections: [
              { title: 'Motivo de consulta', text: SAMPLE_MARK },
              { title: 'Plan de tratamiento', text: 'Control en un mes.' },
            ],
          },
          diagnoses: diagnoses.map((d, index) => ({
            ...d,
            principal: index === 0,
            certainty: 'DEFINITIVE',
          })),
          prescriptions: [],
          exams: [{ orderNumber: 1, display: 'Creatinina sérica' }],
          certificates: [],
        },
      };
    case 'INVOICE_RIDE':
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          documentNumber: '000-000-000000000',
          accessKey: null,
          status: 'DRAFT',
          issuedAt,
          authorisedAt: null,
          // «Consumidor final»: no a person, unlike a cédula-shaped number.
          buyerIdentificationType: 'CONSUMIDOR_FINAL',
          buyerIdentification: '9999999999999',
          buyerName: SAMPLE_MARK,
          buyerEmail: null,
          buyerAddress: null,
          paymentMethod: '01',
          patient: null,
          attendedOn: issuedAt,
          lines: [
            {
              code: 'MUESTRA',
              auxiliaryCode: null,
              description: 'Consulta de medicina general',
              quantity: '1',
              unitPrice: '0.00',
              discount: '0.00',
              total: '0.00',
              taxSriCode: '0',
              taxPercentage: '0.00',
            },
          ],
          subtotalTaxed: '0.00',
          subtotalUntaxed: '0.00',
          discountTotal: '0.00',
          taxTotal: '0.00',
          total: '0.00',
        },
      };
    case 'CREDIT_NOTE_RIDE':
      // SRI-089. Never previewed on its own —it borrows the invoice RIDE's
      // template—, but a sample of every kind keeps this exhaustive.
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          documentNumber: '000-000-000000000',
          accessKey: null,
          status: 'ISSUED',
          issuedAt,
          authorisedAt: null,
          buyerIdentificationType: '05',
          buyerIdentification: '9999999999',
          buyerName: SAMPLE_MARK,
          buyerEmail: null,
          reason: SAMPLE_MARK,
          modifiedDocument: { number: '000-000-000000000', issuedAt },
          lines: [
            {
              code: 'MUESTRA',
              auxiliaryCode: null,
              description: 'Consulta de medicina general',
              quantity: '1',
              unitPrice: '0.00',
              discount: '0.00',
              total: '0.00',
              taxSriCode: '0',
              taxPercentage: '0.00',
            },
          ],
          subtotalTaxed: '0.00',
          subtotalUntaxed: '0.00',
          discountTotal: '0.00',
          taxTotal: '0.00',
          total: '0.00',
        },
      };
    case 'CLINICAL_FORM':
      // EN-243. Never previewed on its own —it borrows the summary's
      // template—, but a sample of every kind keeps this exhaustive.
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          formCode: '053',
          title: 'REFERENCIA',
          annulled: false,
          signedAt: issuedAt,
          withoutCertificate: true,
          encounterStartedAt: issuedAt,
          patient,
          signer: practitioner,
          sections: [
            { title: 'Establecimiento de destino', text: SAMPLE_MARK },
            { title: 'Motivo', text: SAMPLE_MARK },
          ],
        },
      };
    case 'PATIENT_INSTRUCTIONS':
      // AS-410. Borrows the summary's template, like the 053.
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          encounterStartedAt: issuedAt,
          patient,
          physician: practitioner,
          deliveredAt: issuedAt,
          outdated: false,
          sheet: {
            condition: SAMPLE_MARK,
            medications: [
              { drug: 'Amoxicilina 500 mg', dose: '1 cápsula', frequency: 'Cada 8 horas', route: 'Vía oral', days: 'Durante 7 días', total: '21 cápsulas', instructions: null }, // prettier-ignore
            ],
            avoid: SAMPLE_MARK,
            warningSigns: SAMPLE_MARK,
            returnWhen: SAMPLE_MARK,
            contact: null,
          },
        },
      };
    case 'ORDER_RESULTS':
      // DOC-124. Borrows the summary's template, like the sheet.
      return {
        kind,
        data: {
          subjectId: 'sample',
          siteId: 'sample',
          number: 1,
          requestedAt: issuedAt,
          category: 'LABORATORY',
          priority: 'ROUTINE',
          generatedAt: issuedAt,
          patient,
          patientSex: 'FEMALE',
          diagnoses,
          orderedBy: practitioner,
          exams: [
            {
              code: 'GLU',
              display: SAMPLE_MARK,
              section: 'QUÍMICA SANGUÍNEA',
              complete: true,
              values: [
                { analyte: 'Glucosa en ayunas', value: '92', unit: 'mg/dL', reference: '70 – 100', flag: 'NORMAL', notices: [], report: 0, correctedAt: null, rangeSex: null }, // prettier-ignore
              ],
            },
          ],
          unmatched: [],
          reports: [
            { issuedAt, recordedAt: issuedAt, recordedBy: practitioner.fullName, conclusion: null, replaces: null }, // prettier-ignore
          ],
        },
      };
  }
}

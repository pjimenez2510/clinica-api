import { describe, expect, it } from 'vitest';

import { contactLines } from './patient-contact';

const EMERGENCY = 'Si es grave o la clínica está cerrada, vaya a la emergencia más cercana o llame al 911.'; // prettier-ignore

describe('AS-446 who to turn to under the warning signs', () => {
  it('AS-446 the way out comes first, then the telephone and the address of the site', () => {
    expect(contactLines({ phone: '02 255 0000', address: 'Av. Amazonas N24-03' })).toEqual([EMERGENCY, 'En horario de atención, llame al 02 255 0000 o venga a Av. Amazonas N24-03.']); // prettier-ignore
  });

  it('AS-446 only the part the site has (control: a blank one counts as none)', () => {
    expect(contactLines({ phone: '02 255 0000', address: '  ' })).toEqual([EMERGENCY, 'En horario de atención, llame al 02 255 0000.']); // prettier-ignore
    expect(contactLines({ phone: null, address: 'Av. Amazonas N24-03' })).toEqual([EMERGENCY, 'En horario de atención, venga a Av. Amazonas N24-03.']); // prettier-ignore
  });

  it('AS-446 a site with neither keeps the way out alone', () => {
    expect(contactLines({ phone: null, address: null })).toEqual([EMERGENCY]);
  });
});

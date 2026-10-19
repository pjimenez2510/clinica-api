/**
 * AS-446 (D-290 §4, §6; clinical review). Who to turn to when a sign shows:
 * first, always, the way out at night or when it is serious —a site may have
 * no emergency room and be closed—, then the site's telephone and address,
 * only the part it has. One wording for the screen and the paper: the sheet
 * returns these lines and the PDF prints them.
 */
export function contactLines(contact: {
  phone: string | null;
  address: string | null;
}): string[] {
  const phone = contact.phone?.trim() || null;
  const address = contact.address?.trim() || null;
  const reach = [
    phone === null ? null : `llame al ${phone}`,
    address === null ? null : `venga a ${address}`,
  ].filter(Boolean);
  return [
    'Si es grave o la clínica está cerrada, vaya a la emergencia más cercana o llame al 911.', // prettier-ignore
    ...(reach.length === 0 ? [] : [`En horario de atención, ${reach.join(' o ')}.`]), // prettier-ignore
  ];
}

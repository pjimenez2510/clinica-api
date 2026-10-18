import { NotFoundException } from '@nestjs/common';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';

import type { CurrentUserService } from '../../shared/authorisation/current-user.service';
import type { AssistantSiteSwitch } from '../../shared/clinical/assistant-site-switch.port';

import type { ConsultationVitalsReadingService } from './application/consultation-vitals-reading.service';
import { AssistantConsultationVitalsController } from './assistant-consultation-vitals.controller';

describe('AS-428 the switch of the consultation read for Signos', () => {
  it('AS-428 off, the route answers 404 without reading anything; on, it reads', async () => {
    const read = vi.fn(() => Promise.resolve({}));
    const reading = { read } as unknown as ConsultationVitalsReadingService;
    const principal = { sitesFor: () => ['site-1'] };
    const currentUser = { requireUserId: () => 'a-doctor', requirePrincipal: () => principal } as unknown as CurrentUserService; // prettier-ignore
    const siteSwitch = { enabledSites: () => Promise.resolve(['site-1']) } as unknown as AssistantSiteSwitch; // prettier-ignore
    const req = { ip: '127.0.0.1', get: () => undefined } as unknown as Request;

    const off = new AssistantConsultationVitalsController(reading, currentUser, siteSwitch, false); // prettier-ignore
    await expect(off.read('encounter', req)).rejects.toBeInstanceOf(NotFoundException); // prettier-ignore
    expect(read).not.toHaveBeenCalled();

    const on = new AssistantConsultationVitalsController(reading, currentUser, siteSwitch, true); // prettier-ignore
    await on.read('encounter', req);
    expect(read).toHaveBeenCalledWith('encounter', expect.objectContaining({ userId: 'a-doctor', sites: ['site-1'] })); // prettier-ignore
  });
});

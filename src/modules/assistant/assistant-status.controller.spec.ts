import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import type { CurrentUserService } from '../../shared/authorisation/current-user.service';
import { ALL_SITES } from '../../shared/authorisation/principal';

import type { AssistantStatusService } from './application/assistant-status.service';
import { AssistantStatusController } from './assistant-status.controller';

const ENCOUNTER = '0190a2b4-0000-7000-8000-000000000001';
const STATUS = { active: true, service: 'ok', speech: 'ok', demo: false };

function controller(enabled: boolean, scopes: Record<string, unknown>) {
  const statuses = { status: vi.fn(() => Promise.resolve(STATUS)) };
  const currentUser = {
    requirePrincipal: () => ({
      sitesFor: (permission: string) => scopes[permission] ?? [],
    }),
  } as unknown as CurrentUserService;
  return {
    statuses,
    controller: new AssistantStatusController(
      statuses as unknown as AssistantStatusService,
      currentUser,
      enabled,
    ),
  };
}

describe('AssistantStatusController', () => {
  it('AS-548 AS-026 with ASSISTANT_ENABLED off it answers 404 and probes nothing', async () => {
    const { controller: off, statuses } = controller(false, {});

    await expect(off.status(ENCOUNTER)).rejects.toBeInstanceOf(NotFoundException); // prettier-ignore
    expect(statuses.status).not.toHaveBeenCalled();
  });

  it('AS-548 asks with the sites of either permission: the physician’s and nursing’s', async () => {
    const { controller: on, statuses } = controller(true, {
      'assistant:use': ['site-1'],
      'assistant:dictate-vitals': ['site-2', 'site-1'],
    });

    await expect(on.status(ENCOUNTER)).resolves.toEqual(STATUS);
    expect(statuses.status).toHaveBeenCalledWith(ENCOUNTER, ['site-1', 'site-2']); // prettier-ignore
  });

  it('AS-548 either one everywhere: every site', async () => {
    const { controller: on, statuses } = controller(true, {
      'assistant:dictate-vitals': ALL_SITES,
    });

    await on.status(ENCOUNTER);
    expect(statuses.status).toHaveBeenCalledWith(ENCOUNTER, 'all');
  });
});

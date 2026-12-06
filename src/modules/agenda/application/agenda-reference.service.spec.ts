import { afterEach, describe, expect, it, vi } from 'vitest';

import { AgendaReferenceService } from './agenda-reference.service';
import { repositoryDouble, doublesWith } from './agenda.fixtures';

afterEach(() => {
  vi.useRealTimers();
});

function serviceWith(overrides: Parameters<typeof doublesWith>[0] = {}) {
  const doubles = doublesWith(overrides);
  return {
    ...doubles,
    service: new AgendaReferenceService(doubles.repository),
  };
}

describe('las listas de referencia', () => {
  // Pass-throughs a propósito: la política es el ALCANCE que llega como
  // argumento (AG-107) y la consulta filtrada del adaptador (AG-108), probada
  // contra PostgreSQL real en agenda-http.spec.ts. Aquí solo se clava que el
  // servicio no altera ni el filtro ni el resultado por el camino.
  it('AG-107 entrega al repositorio exactamente el alcance recibido', async () => {
    const scopes: unknown[] = [];
    const { service } = serviceWith();
    const spied = new AgendaReferenceService({
      ...repositoryDouble().repository,
      listSites: (scope) => {
        scopes.push(scope);
        return Promise.resolve([{ id: 'site-1', name: 'Sede Norte' }]);
      },
    });

    await expect(spied.sitesFor(['site-1'])).resolves.toEqual([
      { id: 'site-1', name: 'Sede Norte' },
    ]);
    await spied.sitesFor('all');
    expect(scopes).toEqual([['site-1'], 'all']);
    expect(service).toBeDefined();
  });

  it('AG-108 delega la sede sin transformarla', async () => {
    const asked: string[] = [];
    const spied = new AgendaReferenceService({
      ...repositoryDouble().repository,
      listSchedulablePractitioners: (siteId) => {
        asked.push(siteId);
        return Promise.resolve([
          {
            id: 'p-1',
            userId: 'u-1',
            fullName: 'Ana Villacís',
            specialties: [],
          },
        ]);
      },
    });

    await expect(spied.schedulablePractitioners('site-9')).resolves.toEqual([
      { id: 'p-1', userId: 'u-1', fullName: 'Ana Villacís', specialties: [] },
    ]);
    expect(asked).toEqual(['site-9']);
  });

  it('AG-112 pide las consultas por especialidad y no por sede', async () => {
    // La sede de la ruta AUTORIZA (AG-071) y no filtra: un servicio es
    // de la clínica. Si algún día llegara hasta el repositorio sería porque
    // alguien creyó que acota, y acotar por ella daría listas distintas en
    // dos sedes para el mismo catálogo.
    const asked: unknown[] = [];
    const spied = new AgendaReferenceService({
      ...repositoryDouble().repository,
      listConsultations: (...args) => {
        asked.push(args);
        return Promise.resolve([
          {
            id: 'st-1',
            name: 'Control',
            durationMinutes: 20,
            visitKind: 'FOLLOW_UP',
          },
        ]);
      },
    });

    await expect(spied.consultationsOf('sp-1')).resolves.toEqual([
      {
        id: 'st-1',
        name: 'Control',
        durationMinutes: 20,
        visitKind: 'FOLLOW_UP',
      },
    ]);
    expect(asked).toEqual([['sp-1']]);
  });
});

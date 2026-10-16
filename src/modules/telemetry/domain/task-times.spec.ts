import { describe, expect, it } from 'vitest';

import {
  TASK_TIME_CSV_HEADER,
  type TaskTimeCsvRow,
  type TaskTimeFigures,
  sortFigures,
  taskTimesCsv,
} from './task-times';

const figures = (over: Partial<TaskTimeFigures>): TaskTimeFigures => ({
  task: 'note',
  arm: 'ASSISTED',
  encounters: 1,
  usedEncounters: 0,
  medianMs: 1000,
  p90Ms: 1000,
  ...over,
});

const row = (over: Partial<TaskTimeCsvRow>): TaskTimeCsvRow => ({
  professional: 'P-3d4e5f',
  clinicalDate: '2026-10-16', // fecha-fija: una etiqueta que el CSV copia tal cual
  siteName: 'Sede Norte',
  task: 'note',
  roleCode: 'MEDICO',
  arm: 'ASSISTED',
  available: true,
  used: false,
  activeMs: 61_500,
  elapsedMs: 90_000,
  closes: 1,
  ...over,
});

describe('sortFigures', () => {
  it('TM-025 puts the note first, then the tasks in the order of the encounter, each arm in turn', () => {
    const sorted = sortFigures([
      figures({ task: 'certificate', arm: 'NONE' }),
      figures({ task: 'preparation', arm: 'NONE' }),
      figures({ task: 'note', arm: 'UNASSISTED' }),
      figures({ task: 'note', arm: 'ASSISTED' }),
    ]);
    expect(sorted.map((f) => `${f.task}/${f.arm}`)).toEqual([
      'note/ASSISTED',
      'note/UNASSISTED',
      'preparation/NONE',
      'certificate/NONE',
    ]);
  });
});

describe('taskTimesCsv', () => {
  it('TM-023 writes one line per encounter and task, in seconds, with the pseudonyms and no identifiers', () => {
    const csv = taskTimesCsv([
      row({}),
      row({
        task: 'certificate',
        arm: 'NONE',
        used: null,
        roleCode: null,
        closes: 2,
      }),
    ]);
    const lines = csv.split('\r\n');

    expect(lines[0]).toBe(TASK_TIME_CSV_HEADER.join(','));
    expect(lines[1]).toBe(
      'P-3d4e5f,2026-10-16,Sede Norte,nota,MEDICO,con_asistente,1,0,61.5,90,1',
    );
    expect(lines[2]).toBe(
      'P-3d4e5f,2026-10-16,Sede Norte,certificado,,sin_sorteo,1,,61.5,90,2',
    );
    expect(lines[3]).toBe('');
  });

  it('TM-023 quotes a site name with a comma (RFC 4180)', () => {
    const csv = taskTimesCsv([row({ siteName: 'Norte, "La Y"' })]);
    expect(csv.split('\r\n')[1]).toContain('"Norte, ""La Y"""');
  });

  it('TM-023 keeps a site name that looks like a formula from running in a spreadsheet', () => {
    const csv = taskTimesCsv([row({ siteName: '=HYPERLINK("x")' })]);
    expect(csv.split('\r\n')[1]).toContain(`"'=HYPERLINK(""x"")"`);
  });

  it('TM-023 gives just the header when nothing was measured', () => {
    expect(taskTimesCsv([])).toBe(`${TASK_TIME_CSV_HEADER.join(',')}\r\n`);
  });
});

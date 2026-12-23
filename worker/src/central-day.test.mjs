// "Today" is the shop's day (Central), in the evening and in summer too.
import test from 'node:test';
import assert from 'node:assert/strict';
import { centralDay } from './central-day.ts';
import { buildNewJob } from './mcp/schedule.ts';
import { findTool, runTool } from './mcp/tools.ts';
import { blankProject } from './room-state.ts';
import { ApsRoom } from './room-do.ts';
import { makeFakeState } from './test-fakes.mjs';

const WINTER_7PM = Date.UTC(2026, 11, 24, 1);          // Dec 23, 7:00 PM CST
const SUMMER_1130PM = Date.UTC(2026, 6, 15, 4, 30);    // Jul 14, 11:30 PM CDT
const SUMMER_1230AM = Date.UTC(2026, 6, 15, 5, 30);    // Jul 15, 12:30 AM CDT (a fixed UTC-6 still says the 14th)

test('evenings, summer nights and the clock changes', () => {
  assert.equal(centralDay(WINTER_7PM), '2026-12-23');
  assert.equal(centralDay(SUMMER_1130PM), '2026-07-14');
  assert.equal(centralDay(SUMMER_1230AM), '2026-07-15');
  assert.equal(centralDay(Date.UTC(2026, 2, 8, 5, 59)), '2026-03-07');    // the night clocks go forward
  assert.equal(centralDay(Date.UTC(2026, 2, 8, 6, 1)), '2026-03-08');
  assert.equal(centralDay(Date.UTC(2026, 2, 9, 4, 59)), '2026-03-08');
  assert.equal(centralDay(Date.UTC(2026, 10, 2, 5, 59)), '2026-11-01');   // the day they go back
});

function project() {
  const p = blankProject('APS');
  p.boardColumns = [{ id: 'design', label: 'Design' }, { id: 'cut', label: 'Cut' }];
  return p;
}

test('a job made in the evening starts in the stage it is in today, not tomorrow\'s', () => {
  let n = 0;
  const { card } = buildNewJob(project(), { name: 'Smith', color: '#111111', stageDates: [{ stage: 'Design', start: '2026-12-20', finish: '2026-12-23' }, { stage: 'Cut', start: '2026-12-24', finish: '2026-12-24' }] }, WINTER_7PM, () => 'id' + (++n));
  assert.equal(card.column, 'design');
});

test('job_status says today is the shop\'s day', async () => {
  const p = project();
  p.jobs.j1 = { id: 'j1', name: 'Smith', tasks: [{ id: 't1', name: 'Design', columnId: 'design', start: '2026-12-23', finish: '2026-12-23' }] };
  const ctx = {
    user: { username: 'karl', displayName: 'Karl', role: 'admin', assignedProjectId: null },
    room: { read: async () => ({ projects: { p1: p } }), apply: async () => ({}) },
    maintenance: async () => ({ active: false, message: '' }), now: () => WINTER_7PM, newId: () => 'x',
  };
  const r = await runTool(findTool('job_status'), ctx, { projectId: 'p1', jobId: 'j1' });
  assert.match(r.text, /today is Dec 23/);
  assert.match(r.text, /NOW/);
});

test('the Built page\'s today, after midnight in summer', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: SUMMER_1230AM });
  const room = new ApsRoom(makeFakeState([]), {});
  room.roomState = { projects: {} };
  const res = await room.fetch(new Request('https://internal/internal/built', { method: 'POST', body: JSON.stringify({ action: 'today', user: { username: 'k', role: 'admin', assignedProjectId: null } }) }));
  assert.equal((await res.json()).today, '2026-07-15');
});

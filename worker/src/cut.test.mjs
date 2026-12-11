// The Cut area's pages (cut.ts): what is being cut now, what comes next, what the saws have loaded.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutToday } from './cut.ts';
import { builtRequest } from './built.ts';
import { writeSaw } from './saw.ts';
import { makeFakeStorage } from './test-fakes.mjs';

const folder = () => ({
  id: '2026/B/2632 - Howard', po: '2632', name: 'Howard', customer: 'B', year: 2026, folder: 'Jobs/2026/B/2632 - Howard', building: '',
  design: [{ file: 'H3Ext.ehx', folder: 'VX\\3rd', floor: '3', part: 'Ext', date: '2026-12-01', panels: 2, feet: 24, w: 2 }],
  stacking: [], built: [], deliveries: [], vertex: [], bunkOrganizer: [],
});
const task = (id, col, start, finish) => ({ id, columnId: col, name: col, start, finish });
const makeState = () => ({ projects: { p1: { name: 'P', boardColumns: [{ id: 'cut', label: 'Cut' }, { id: 'panel', label: 'Panel' }],
  boardCards: { k1: { id: 'k1', jobId: 'j1', column: 'cut', customFields: { poNumber: 'APS2632' } }, k2: { id: 'k2', jobId: 'j2', column: 'cut', customFields: {} } },
  jobs: {
    j1: { id: 'j1', name: 'Howard', tasks: [task('c1', 'cut', '2026-12-10', '2026-12-11'), task('p1', 'panel', '2026-12-14', '2026-12-15')] },
    j2: { id: 'j2', name: 'Later', tasks: [task('c2', 'cut', '2026-12-16', '2026-12-17'), task('c3', 'cut', '2026-11-01', '2026-11-02'), task('c4', 'cut', '2027-02-01', '2027-02-02')] },
  } } } });
const saws = () => [{ saw: 'Saw 2', receivedAt: 1, jobs: [
  { job: 'H3Ext', batch: 'b1', pieces: 200, cut: 50, panels: 2, panelsDone: 0, first: '2026-12-10T07:00', last: '2026-12-11T14:05', savedAt: '2026-12-11T14:06', batches: 1, open: [{ t: 'Plate', l: 120, n: 50 }, { t: 'Sheet', l: 96, n: 100 }] },
  { job: 'H3Ext (1)', batch: 'b0', pieces: 200, cut: 10, panels: 2, panelsDone: 0, first: '2026-12-09T07:00', last: '2026-12-09T09:00', savedAt: '2026-12-09T09:01' },   // an older batch of the same file
  { job: 'Mystery', batch: 'b2', pieces: 10, cut: 0, panels: 1, panelsDone: 0, first: '', last: '', savedAt: '2026-12-11T08:00' },
  { job: 'OldJob', batch: 'b3', pieces: 10, cut: 10, panels: 1, panelsDone: 1, first: '2026-10-01T08:00', last: '2026-10-01T09:00', savedAt: '2026-10-01T09:00' },
] }];
const admin = { username: 'a', displayName: 'A', role: 'admin', assignedProjectId: null };

test('the Cut page: the bars running now, the ones starting this week, and each saw\'s files', () => {
  const t = cutToday(makeState(), [folder()], saws(), admin, '2026-12-11');
  assert.deepEqual(t.now.map((r) => [r.name, r.finish, r.panel]), [['Howard', '2026-12-11', '2026-12-14']]);
  assert.deepEqual(t.next.map((r) => [r.name, r.start]), [['Later', '2026-12-16']]);   // long past and far off are left out
  // the newest batch of a file counts; sheathing never goes on the saw: 50 of 100; a file untouched for weeks is gone
  assert.deepEqual(t.saws, [{ saw: 'Saw 2', files: [
    { file: 'H3Ext', job: 'Howard', cut: 50, of: 100, pct: 50, last: '2026-12-11T14:05' },
    { file: 'Mystery', job: '', cut: 0, of: 10, pct: 0, last: '' },
  ] }]);
  // someone below project admin sees only the files of jobs they can see (a member of none: none)
  const viewer = { username: 'v', displayName: 'V', role: 'viewer', assignedProjectId: null };
  assert.deepEqual(cutToday(makeState(), [folder()], saws(), viewer, '2026-12-11').saws[0].files, []);
});

test('the Cut page is read through /hub/built { action: "cut" }', async () => {
  const { storage } = makeFakeStorage();
  await writeSaw(storage, 'Saw 2', saws()[0].jobs, 1);
  const res = await builtRequest(storage, makeState(), { action: 'cut', user: admin }, '2026-12-11');
  assert.equal(res.status, 200);
  assert.deepEqual(res.data.saws.map((s) => s.saw), ['Saw 2']);
  assert.deepEqual(res.data.now.map((r) => r.name), ['Howard']);
});

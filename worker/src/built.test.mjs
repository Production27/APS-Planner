// Panels built (built.ts): the Built page's view and taps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { builtView, applyTaps, tappedOf, fileKey, builtRequest, panelToday } from './built.ts';
import { writeHub, readHub, readWalls, cleanHubJob } from './hub.ts';
import { makeFakeStorage } from './test-fakes.mjs';

const folder = () => ({
  id: '2026/B/2632 - Howard', po: '2632', name: 'Howard', customer: 'B', year: 2026, folder: 'Jobs/2026/B/2632 - Howard', building: '',
  design: [
    { file: 'H3.ehx', folder: 'VX\\3rd', floor: '3', part: '', date: '2026-12-01', panels: 4, feet: 40, w: 4 },          // whole floor: left out
    { file: 'H3Ext.ehx', folder: 'VX\\3rd', floor: '3', part: 'Ext', date: '2026-12-01', panels: 2, feet: 24, w: 2 },
    { file: 'H3IntNB.ehx', folder: 'VX\\3rd', floor: '3', part: 'Int NB', date: '2026-12-01', panels: 2, feet: 16, w: 2 },
  ],
  stacking: [], built: [], deliveries: [], vertex: [],
  bunkOrganizer: [{ project: 'Howard', floor: '3', bunks: 1, walls: 2, savedAt: '', plan: { label: '', file: '', updatedAt: '', precut: [], yard: null, trucks: null,
    bunks: [{ n: 1, type: 'EXT', unit: '', layers: [['3E-2'], ['3E-1']], weight: 0, height: 0, flags: [] }] } }],
});
const walls = () => new Map([['2026/B/2632 - Howard', new Map([[0, [['3E-1', 144], ['3E-2', 144], ['3I-200', 96], ['3I-201', 96]]], [1, [['3E-1', 144], ['3E-2', 144]]], [2, [['3I-200', 96], ['3I-201', 96]]]])]]);

test('the view groups a floor by bunk, then what no bunk holds; a whole-floor file is left out', () => {
  const v = builtView([folder()], walls(), new Map());
  assert.equal(v.floors.length, 1);
  const f = v.floors[0];
  assert.deepEqual([f.label, f.built, f.total, f.files], ['Floor 3', 0, 40, ['vx/3rd/h3ext.ehx', 'vx/3rd/h3intnb.ehx']]);
  assert.deepEqual(f.groups.map((g) => [g.name, g.kind, g.panels.map((p) => p.id)]), [['Bunk 1', 'ext', ['3E-2', '3E-1']], ['Interior non-bearing, not in a bunk yet', 'int', ['3I-200', '3I-201']]]);
});

test('taps mark panels built, add up per day and per kind, and can be undone', () => {
  const h = folder(), row = { hub: h.id, walls: {} };
  const mine = walls().get(h.id);
  assert.equal(applyTaps(row, h, mine, [['vx/3rd/h3ext.ehx', '3E-1'], ['vx/3rd/h3intnb.ehx', '3I-200'], ['vx/3rd/h3ext.ehx', 'nope'], ['vx/3rd/h3.ehx', '3E-2']], true, 'reid', '2026-12-11'), 2);
  assert.equal(applyTaps(row, h, mine, [['vx/3rd/h3ext.ehx', '3E-1']], true, 'reid', '2026-12-12'), 0);   // already built: its day stays
  assert.equal(applyTaps(row, h, mine, [['vx/3rd/h3ext.ehx', '3E-2']], true, 'reid', '2026-12-12'), 1);
  const v = builtView([h], walls(), new Map([[h.id, row]]));
  assert.deepEqual([v.built, v.total], [32, 40]);
  assert.deepEqual(v.days, [{ date: '2026-12-12', feet: 12, ext: 12, int: 0 }, { date: '2026-12-11', feet: 20, ext: 12, int: 8 }]);
  assert.equal(v.floors[0].groups[0].panels[1].d, '2026-12-11');
  assert.deepEqual(tappedOf(row), { files: { 'vx/3rd/h3ext.ehx': 24, 'vx/3rd/h3intnb.ehx': 8 }, last: '2026-12-12', feet: 32 });
  assert.equal(applyTaps(row, h, mine, [['vx/3rd/h3ext.ehx', '3E-2']], false, 'reid', '2026-12-12'), 1);
  assert.equal(tappedOf(row).feet, 20);
  assert.equal(fileKey(h.design[1]), 'vx/3rd/h3ext.ehx');
});

test('a scan keeps each file\'s panels in their own rows, and the Built page reads, marks and lists them', async () => {
  const storage = makeFakeStorage().storage;
  const sent = folder();
  sent.design.forEach((f, i) => { f.walls = walls().get(sent.id).get(i); delete f.w; });
  await writeHub(storage, { scannedAt: 'x', source: 'test' }, [cleanHubJob(sent)], 1);
  const hub = await readHub(storage);
  assert.deepEqual(hub.jobs[0].design.map((f) => [f.w, f.walls]), [[4, undefined], [2, undefined], [2, undefined]]);
  assert.deepEqual((await readWalls(storage, sent.id)).get(1), [['3E-1', 144], ['3E-2', 144]]);

  const state = { projects: { p1: { name: 'P', jobs: { j1: { id: 'j1', name: 'Howard' } }, boardColumns: [{ id: 'c', label: 'Panel' }],
    boardCards: { k1: { id: 'k1', jobId: 'j1', column: 'c', customFields: { poNumber: 'APS2632', members: ['reid', 'v'] } } } } } };
  const reid = { username: 'reid', displayName: 'Reid', role: 'editor', assignedProjectId: null };
  const list = await builtRequest(storage, state, { action: 'jobs', user: reid }, '2026-12-11');
  assert.deepEqual(list.data.jobs, [{ projectId: 'p1', jobId: 'j1', name: 'Howard', rank: 0, built: 0, total: 40 }]);
  // a job that is past the shop (Billing) with nothing marked is not offered
  state.projects.p1.boardColumns[0].label = 'Billing';
  assert.deepEqual((await builtRequest(storage, state, { action: 'jobs', user: reid }, '2026-12-11')).data.jobs, []);
  state.projects.p1.boardColumns[0].label = 'Panel';
  const set = await builtRequest(storage, state, { action: 'set', user: reid, projectId: 'p1', jobId: 'j1', hub: sent.id, panels: [['vx/3rd/h3ext.ehx', '3E-1']], built: true }, '2026-12-11');
  assert.deepEqual([set.status, set.data.built, set.data.days], [200, 12, [{ date: '2026-12-11', feet: 12, ext: 12, int: 0 }]]);
  // an editor only has the jobs they are a member of, as everywhere in TeamSync
  assert.deepEqual((await builtRequest(storage, state, { action: 'jobs', user: { username: 'other', displayName: 'O', role: 'editor', assignedProjectId: null } }, '2026-12-11')).data.jobs, []);
  // a viewer may look but not mark
  const viewer = { username: 'v', displayName: 'V', role: 'viewer', assignedProjectId: null };
  assert.equal((await builtRequest(storage, state, { action: 'set', user: viewer, projectId: 'p1', jobId: 'j1', hub: sent.id, panels: [['vx/3rd/h3ext.ehx', '3E-2']] }, '2026-12-11')).status, 403);
  assert.equal((await builtRequest(storage, state, { action: 'get', user: viewer, projectId: 'p1', jobId: 'j1' }, '2026-12-11')).data.built, 12);
  // a forgotten day is filled in afterwards: the panel goes on the picked day, and one already
  // marked on another day moves to it
  const ask = (panels, built, day) => builtRequest(storage, state, { action: 'set', user: reid, projectId: 'p1', jobId: 'j1', hub: sent.id, panels, built, day }, '2026-12-11');
  const back = await ask([['vx/3rd/h3ext.ehx', '3E-2'], ['vx/3rd/h3ext.ehx', '3E-1']], true, '2026-12-05');
  assert.deepEqual([back.status, back.data.days.map((d) => d.date)], [200, ['2026-12-05']]);
  assert.equal((await ask([['vx/3rd/h3ext.ehx', '3E-2']], false, '2026-12-05')).data.built, 12);
  // not tomorrow, not a day that does not exist, not long ago
  for (const day of ['2026-12-12', '2026-02-30', 'saturday', '2026-06-01']) assert.equal((await ask([['vx/3rd/h3ext.ehx', '3E-2']], true, day)).status, 400, day);
  assert.equal((await builtRequest(storage, state, { action: 'get', user: reid, projectId: 'p1', jobId: 'j1' }, '2026-12-11')).data.built, 12);
  // the next scan replaces the panel rows but never the taps
  await writeHub(storage, { scannedAt: 'y', source: 'test' }, [cleanHubJob(sent)], 2);
  assert.equal((await readHub(storage)).jobs[0].tapped.feet, 12);
  assert.equal((await builtRequest(storage, state, { action: 'all', user: reid }, '2026-12-11')).data.rows.length, 1);
});

test('the Panel page: what is being built now, what comes from Cut, and the feet per day by job', () => {
  const h = folder();
  const task = (id, col, start, finish) => ({ id, columnId: col, name: col, start, finish });
  const state = { projects: { p1: { name: 'P', boardColumns: [{ id: 'cut', label: 'Cut' }, { id: 'panel', label: 'Panel' }, { id: 'deliver', label: 'Deliver' }],
    boardCards: { k1: { id: 'k1', jobId: 'j1', column: 'panel', customFields: { poNumber: 'APS2632' } }, k2: { id: 'k2', jobId: 'j2', column: 'cut', customFields: {} } },
    jobs: {
      j1: { id: 'j1', name: 'Howard', tasks: [task('c1', 'cut', '2026-12-07', '2026-12-08'), task('p1', 'panel', '2026-12-10', '2026-12-11'), task('d1', 'deliver', '2026-12-14', '2026-12-14')] },
      j2: { id: 'j2', name: 'Later', tasks: [task('p2', 'panel', '2026-12-16', '2026-12-17'), task('p3', 'panel', '2026-11-01', '2026-11-02'), task('p4', 'panel', '2027-02-01', '2027-02-02')] },
    } } } };
  const row = { hub: h.id, walls: { 'vx/3rd/h3ext.ehx|3E-1': { d: '2026-12-11', by: 'reid', in: 144, k: 'ext' }, 'vx/3rd/h3intnb.ehx|3I-200': { d: '2026-12-09', by: 'reid', in: 96, k: 'int' }, 'vx/3rd/h3ext.ehx|3E-2': { d: '2026-12-01', by: 'reid', in: 144, k: 'ext' } } };
  h.tapped = tappedOf(row);
  const admin = { username: 'a', displayName: 'A', role: 'admin', assignedProjectId: null };
  const t = panelToday(state, [h], new Map([[h.id, row]]), admin, '2026-12-11');   // a Friday
  assert.deepEqual(t.feet, { today: 12, ext: 12, int: 0, week: 20 });
  assert.deepEqual(t.days.map((d) => [d.date, d.feet, d.jobs]), [['2026-12-11', 12, [{ name: 'Howard', feet: 12 }]], ['2026-12-09', 8, [{ name: 'Howard', feet: 8 }]], ['2026-12-01', 12, [{ name: 'Howard', feet: 12 }]]]);
  assert.deepEqual(t.now.map((r) => [r.name, r.pct, r.finish, r.deliver]), [['Howard', 80, '2026-12-11', '2026-12-14']]);   // 32 of 40 ft tapped
  assert.deepEqual(t.next.map((r) => [r.name, r.start]), [['Later', '2026-12-16']]);   // long past and far off are left out
  assert.equal(t.canMark, true);
});

test("the Deliver page's trucks: each job's Bunk Organizer floors with their truck count; a newer web save wins", async () => {
  const storage = makeFakeStorage().storage;
  const sent = folder();
  sent.bunkOrganizer[0].savedAt = '2026-12-01 08:00';
  sent.bunkOrganizer[0].summary = sent.bunkOrganizer[0].plan;   // the office PC sends the plan as "summary"
  await writeHub(storage, { scannedAt: 'x', source: 'test' }, [cleanHubJob(sent)], 1);
  const state = { projects: { p1: { name: 'P', jobs: { j1: { id: 'j1', name: 'Howard' }, j2: { id: 'j2', name: 'Other' } }, boardColumns: [{ id: 'c', label: 'Deliver' }],
    boardCards: { k1: { id: 'k1', jobId: 'j1', column: 'c', customFields: { poNumber: 'APS2632' } } } } } };
  const admin = { username: 'karl', displayName: 'Karl', role: 'admin', assignedProjectId: null };
  // the office PC's plan: trucks not planned yet
  let res = await builtRequest(storage, state, { action: 'trucks', user: admin }, '2026-12-14');
  assert.deepEqual(res.data.jobs, [{ projectId: 'p1', jobId: 'j1', plans: [{ project: 'Howard', floor: '3', label: '', trucks: null, hand: false }] }]);
  // a newer save from the web Bunk Organizer, with 4 trucks
  const load = (n) => ({ n, trailer: 'dovetail', bunks: [], order: [], weight: 1000 });
  const web = [{ project: 'Howard', floor: '3', bunks: 1, walls: null, savedAt: '2026-12-08 16:18', web: true,
    plan: { label: 'Howard Lake 3rd floor', file: '', updatedAt: '2026-12-08T16:18', bunks: [], precut: [], yard: null, trucks: { hand: false, choice: 'dovetail', yardChanged: false, loads: [load(1), load(2), load(3), load(4)], notOnTruck: [] } } }];
  res = await builtRequest(storage, state, { action: 'trucks', user: admin, web }, '2026-12-14');
  assert.deepEqual(res.data.jobs[0].plans, [{ project: 'Howard', floor: '3', label: 'Howard Lake 3rd floor', trucks: 4, hand: false }]);
});

// How far along a job is (progress.ts): which files a schedule bar stands for, and its numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopeOf, partOf, progressOf, shown, cutStarts } from './progress.ts';

const ehx = (file, floor, part, feet, date = '2026-12-04') => ({ file, floor, part, date, feet, panels: 10 });
const cut = (saw, job, c, toCut, last = '2026-12-09T15:49') => ({ saw, job, batch: 'b', pieces: toCut * 2, cut: c, toCut, pct: 0, panels: 0, panelsDone: 0, first: '', last, savedAt: last });
const sheet = (part, feet, last) => ({ file: part + '.xlsx', part, date: last, feet, days: [{ date: last, feet }] });
const hub = () => [{
  id: 'hl', po: '2632', name: 'Howard Lake Apartments', customer: 'Bludorn Builders', year: 2026, folder: 'x', building: '',
  design: [
    ehx('Howard_Lake1.ehx', '1', '', 2048, '2026-10-12'), ehx('Howard_Lake1Ext.ehx', '1', 'Ext', 519, '2026-10-12'), ehx('Howard_Lake1IntNB.ehx', '1', 'Int NB', 563, '2026-10-12'),
    ehx('Howard_Lake2Ext.ehx', '2', 'Ext', 505, '2026-10-15'), ehx('Howard_Lake2IntNB.ehx', '2', 'Int NB', 1185, '2026-10-15'),
    ehx('Howard_Lake3Ext.ehx', '3', 'Ext', 505), ehx('Howard_Lake3IntB.ehx', '3', 'Int B', 903), ehx('Howard_Lake3IntNB.ehx', '3', 'Int NB', 1196),
  ],
  cut: [cut('Saw 1', 'Howard_Lake3Ext (1)', 1080, 1100, '2026-12-10T06:43'), cut('Saw 1', 'Howard_Lake3IntB', 426, 800), cut('Saw 2', 'Howard_Lake3IntB', 76, 800, '2026-12-08T13:04')],
  built: [sheet('Ext', 1275, '2026-12-09'), sheet('Int NB', 2239, '2026-12-08'), Object.assign(sheet('Ext', 999, '2026-12-01'), { sameAs: ['other'] })],
  stacking: [], deliveries: [], bunkOrganizer: [], vertex: [],
}];
const task = (id, columnId, start, finish) => ({ id, columnId, start, finish });
const project = () => ({
  boardColumns: [{ id: 'c', label: 'Cut' }, { id: 'p', label: 'Panel' }, { id: 'd', label: 'Deliver' }],
  boardCards: { k: { jobId: 'j', phaseId: 'f2', customFields: { poNumber: '2632', bidHours: '80 / 100 / 300' } } },
  jobs: { j: { id: 'j', name: 'Howard lake', phases: [
    { id: 'f2', name: 'F2', subPhases: [{ id: 'f2e', name: 'Ext', tasks: [task('f2-ext-panel', 'p', '2026-10-23', '2026-10-27')] }, { id: 'f2n', name: 'Int NB', tasks: [task('f2-inb-cut', 'c', '2026-10-15', '2026-10-16')] }] },
    { id: 'f3', name: 'F3', subPhases: [
      { id: 'f3e', name: 'Ext', tasks: [task('f3-ext-cut', 'c', '2026-12-07', '2026-12-08'), task('f3-ext-panel', 'p', '2026-12-08', '2026-12-11'), task('f3-ext-del', 'd', '2026-12-18', '2026-12-18')] },
      { id: 'f3b', name: 'Int B', tasks: [task('f3-ib-cut', 'c', '2026-12-08', '2026-12-11'), task('f3-ib-panel', 'p', '2026-12-10', '2026-12-11')] },
      { id: 'f3n', name: 'Int NB', tasks: [task('f3-inb-cut', 'c', '2026-12-07', '2026-12-11'), task('f3-inb-panel', 'p', '2026-12-09', '2026-12-11')] },
    ] },
  ] } },
});

test('a phase and sub-phase name which floor and part a bar stands for', () => {
  assert.deepEqual(scopeOf('3 F2', 'Int NB'), { building: '3', floor: '2', part: 'Int NB' });
  assert.deepEqual(scopeOf('F3', 'Ext'), { building: '', floor: '3', part: 'Ext' });
  assert.deepEqual(scopeOf('2nd floor', ''), { building: '', floor: '2', part: '' });
  assert.deepEqual(scopeOf('', ''), { building: '', floor: '', part: '' });
  assert.deepEqual(['Int B', 'INB', 'int. n.b.', 'Exterior', 'IB', 'Garage'].map(partOf), ['Int B', 'Int NB', 'Int NB', 'Ext', 'Int B', '']);
});

test('each bar gets the numbers of its own floor and part', () => {
  const out = { jobs: {}, phases: {}, tasks: {} };
  progressOf(project(), hub(), '2026-12-10', out, () => true);
  // cut: 3rd floor exterior 1,080 of 1,100 on one saw; Int B on both saws together 502 of 800
  assert.equal(out.tasks['f3-ext-cut'], 100);          // 98%, dates gone by: close = done
  assert.equal(out.tasks['f3-ib-cut'], 62);
  assert.equal(out.tasks['f3-inb-cut'], 0);            // exported Dec 4, on no saw yet
  assert.equal(out.tasks['f2-inb-cut'], undefined);    // an October file no saw lists any more: unknown
  // panel: 1,275 ft of exterior built; floors 1 and 2 took 1,024, so 251 of the 3rd floor's 505
  assert.equal(out.tasks['f3-ext-panel'], 49);
  assert.equal(out.tasks['f2-ext-panel'], 100);
  assert.equal(out.tasks['f3-inb-panel'], 41);         // 2,239 - 563 - 1,185 = 491 of 1,196
  assert.equal(out.tasks['f3-ib-panel'], undefined);   // no feet sheet for Int B
  assert.equal(out.tasks['f3-ext-del'], undefined);    // nothing measures a delivery
  assert.deepEqual(Object.keys(out.phases).sort(), ['j|f2', 'j|f2|f2e', 'j|f3', 'j|f3|f3b', 'j|f3|f3e', 'j|f3|f3n']);
  assert.deepEqual(out.phases['j|f3|f3e'], { pct: 49, stage: 'Built', cut: 100, panel: 49 });   // panels under way: it says Built
  assert.deepEqual(out.phases['j|f3|f3b'], { pct: 62, stage: 'Cut', cut: 62, panel: null });      // still cutting: it says Cut
  assert.equal(out.phases['j|f3'].panel, 28);   // 251 + 0 + 491 of 505 + 903 + 1,196
  const j = out.jobs.j;
  assert.ok(j.pct > 0 && j.pct < 100 && j.cut !== null && j.panel !== null);
  // a folder that is not this job's gives nothing
  const none = { jobs: {}, phases: {}, tasks: {} };
  const other = project(); other.boardCards.k.customFields.poNumber = '9999'; other.jobs.j.name = 'Elsewhere';
  progressOf(other, hub(), '2026-12-10', none, () => true);
  assert.deepEqual(none, { jobs: {}, phases: {}, tasks: {} });
  // and a job the caller cannot see is left out
  progressOf(project(), hub(), '2026-12-10', none, () => false);
  assert.deepEqual(none, { jobs: {}, phases: {}, tasks: {} });
});

test('once the dates have gone by: close is done, stale is unknown, late and still moving shows', () => {
  assert.equal(shown(55, '2026-12-09', '2026-12-12', '2026-12-10'), 55);
  assert.equal(shown(92, '2026-11-01', '2026-12-08', '2026-12-10'), 100);
  assert.equal(shown(55, '2026-12-09', '2026-12-08', '2026-12-10'), 55);
  assert.equal(shown(55, '2026-11-20', '2026-12-08', '2026-12-10'), null);
  assert.equal(shown(null, '', '2026-12-08', '2026-12-10'), null);
});

test('the first cut on a saw pulls the Cut start to that day, and nothing else', () => {
  const p = project();
  // 3rd floor Int B: first cut Dec 9 (below), Cut scheduled from Dec 14
  p.jobs.j.phases[1].subPhases[1].tasks[0] = task('f3-ib-cut', 'c', '2026-12-14', '2026-12-15');
  p.jobs.j.updatedAt = 50;
  const h = hub();
  h[0].cut.forEach((c) => { c.first = c.job === 'Howard_Lake3IntB' ? (c.saw === 'Saw 1' ? '2026-12-09T11:39' : '2026-12-10T08:00') : '2026-11-01T08:00'; });
  const moves = cutStarts({ p1: p }, h, '2026-12-10');
  assert.equal(moves.length, 1);
  assert.deepEqual([moves[0].projectId, moves[0].before], ['p1', 50]);
  assert.match(moves[0].what, /^the saw started cutting; Howard lake - F3 - Int B: Cut now starts 2026-12-09 \(was 2026-12-14\)$/);
  const t = moves[0].job.phases[1].subPhases[1].tasks;
  assert.deepEqual([t[0].start, t[0].finish, t[1].start], ['2026-12-09', '2026-12-15', '2026-12-10']);
  assert.equal(p.jobs.j.phases[1].subPhases[1].tasks[0].start, '2026-12-14');   // the room's own copy is untouched
  // already in Cut by its dates, a first cut too long ago, nothing cut yet, an archived job: no change
  assert.equal(cutStarts({ p1: project() }, h, '2026-12-10').length, 0);
  assert.equal(cutStarts({ p1: p }, h, '2026-12-20').length, 0);
  h[0].cut.forEach((c) => { c.cut = 0; });
  assert.equal(cutStarts({ p1: p }, h, '2026-12-10').length, 0);
});

test('a cut long before the Cut task starts is other work, and a job with no dated Cut task gets no cut number', () => {
  const h = hub();
  // the only cut on the 3rd floor Int B file was three weeks before its Cut task starts
  h[0].cut = [cut('Saw 2', 'Howard_Lake3IntB', 800, 800, '2026-11-17T10:00')];
  const p = project();
  p.jobs.j.phases[1].subPhases[1].tasks = [task('f3-ib-cut', 'c', '2026-12-14', '2026-12-15')];
  const out = { jobs: {}, phases: {}, tasks: {} };
  progressOf(p, h, '2026-12-10', out, () => true);
  assert.equal(out.tasks['f3-ib-cut'], undefined);
  assert.equal(out.phases['j|f3|f3b'], undefined);
  // design-only: files in the folder, a Cut task with no dates
  const q = project();
  q.jobs.j.phases = [{ id: 'f3', name: 'F3', subPhases: [{ id: 'f3b', name: 'Int B', tasks: [{ id: 'x', columnId: 'c', start: '', finish: '' }] }] }];
  const none = { jobs: {}, phases: {}, tasks: {} };
  progressOf(q, hub(), '2026-12-10', none, () => true);
  assert.deepEqual(none, { jobs: {}, phases: {}, tasks: {} });
});

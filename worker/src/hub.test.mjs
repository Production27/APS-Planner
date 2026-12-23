// Tests for the hub job record (hub.ts): POST /hub/sync from the office PC,
// storage beside (never inside) the schedule, and the connector's
// job_status tool that puts the schedule beside what the job folders show.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { ApsRoom } from './room-do.ts';
import { makeFakeState } from './test-fakes.mjs';
import { signRoomToken } from './room-token.ts';
import { findTool, runTool } from './mcp/tools.ts';
import { roomGateway } from './mcp/handler.ts';
import { cleanHubSync, hubJobsFor, hubJobLines, words, HUB_PREFIX } from './hub.ts';

const TOKEN = 'x'.repeat(40);
const COLUMNS = [
  { id: 'design', label: 'Design' }, { id: 'cut', label: 'Cut' }, { id: 'panel', label: 'Panel' }, { id: 'deliver', label: 'Deliver' },
];
const t = (id, col, start, finish) => ({ id, name: col, columnId: col, start, finish, notes: '', order: 1 });

function seed() {
  return {
    projects: {
      p1: {
        name: 'APS',
        jobs: {
          hl: {
            id: 'hl', name: 'Highland', archived: false, updatedAt: 1, comments: [],
            phases: [
              { id: 'a', name: '3 F1', subPhases: [{ id: 'a1', name: 'Ext', tasks: [t('d1', 'design', '2026-10-12', '2026-10-16'), t('v1', 'deliver', '2026-11-13', '2026-11-13')] }] },
              { id: 'b', name: '4 F1', subPhases: [{ id: 'b1', name: 'Ext', tasks: [t('d2', 'design', '2026-12-07', '2026-12-11'), t('c2', 'cut', '2026-12-21', '2026-12-22')] }] },
            ],
          },
          other: { id: 'other', name: 'Weber', archived: false, updatedAt: 1, tasks: [t('w', 'cut', '2026-12-01', '2026-12-02')] },
          hidden: { id: 'hidden', name: 'Members Job', archived: false, updatedAt: 1, tasks: [] },
        },
        boardCards: {
          c1: { id: 'c1', jobId: 'hl', phaseId: 'a', column: 'design', customFields: { customer: 'Bludorn Builders' } },
          c2: { id: 'c2', jobId: 'other', phaseId: null, column: 'cut', customFields: { customer: 'Other Co', poNumber: 'APS2621' } },
          c3: { id: 'c3', jobId: 'hidden', phaseId: null, column: 'cut', customFields: { members: ['someoneelse'] } },
        },
        calendarEvents: {}, boardColumns: COLUMNS, fieldOptions: {}, deletedIds: {}, header: {}, activityLog: [], rev: 1,
        fieldRevisions: { boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 },
      },
    },
  };
}

const HL3 = {
  id: '2641', po: '2641', name: 'Highland Apartments 3', customer: 'Bludorn Builders', year: 2026, folder: 'Jobs/2026/Bludorn Builders/2641-Highland Apartments 3', building: '3',
  design: [{ file: 'HL31Ext.ehx', floor: '1', part: 'Ext', date: '2026-10-27', panels: 90, feet: 705 }],
  stacking: [{ file: 'bunks.xlsx', floor: '1', part: '', date: '2026-11-05' }],
  built: [{ file: 'ext lineal.xlsx', part: 'Ext', date: '2026-12-02', feet: 2012, days: [{ date: '2026-11-03', feet: 99 }, { date: '2026-12-02', feet: 294 }] }],
  deliveries: [{ file: 'Load 1.pdf', floor: '', part: '', date: '2026-11-12' }],
  bunkOrganizer: [{ project: 'Highland #3', floor: '2', bunks: 62, walls: 437, savedAt: '2026-11-19 16:45' }], vertex: [{ project: 'Highland', changed: '2026-11-05' }],
};
const empty = (o) => Object.assign({ design: [], stacking: [], built: [], deliveries: [], bunkOrganizer: [], vertex: [], building: '', year: 2026, folder: 'Jobs/x' }, o);
const HL4 = empty({ id: '2642', po: '2642', name: 'Highland Apartment 4', customer: 'Bludorn Builders' });
const GARAGES_EMPTY = empty({ id: '2026/Bludorn Builders/Highland 3 Garages', po: '', name: 'Highland 3 Garages', customer: 'Bludorn Builders' });
const OTHER_CUSTOMER = empty({ id: '2599', po: '2599', name: 'Highland Lofts', customer: 'Someone Else', deliveries: [{ file: 'a.pdf', floor: '', part: '', date: '2026-01-01' }] });
const WEBER = empty({ id: '2621', po: '2621', name: 'Weber', customer: 'Bludorn Builders' });
test('a feet sheet copied with another folder is shown as a copy, not as feet built', () => {
  const copied = empty({ id: '2625', po: '2625', name: 'Mortenson', customer: 'X', built: [{ file: 'exterior lineal foot.xlsx', part: 'Ext', date: '2026-06-01', feet: 705, days: [{ date: '2026-03-01', feet: 705 }], sameAs: ['The Reserve Sales Center', 7] }] });
  const c = cleanHubSync({ jobs: [copied] }).jobs[0];
  assert.deepEqual(c.built[0].sameAs, ['The Reserve Sales Center', '7']);
  const text = hubJobLines(c).join('\n');
  assert.match(text, /same numbers as The Reserve Sales Center, 7 \(copied with the folder, so not counted as built\)/);
  assert.ok(!/705 ft/.test(text));
});

async function setup(withToken = true) {
  const state = makeFakeState([]);
  const env = { USERS_KV: { get: async () => null }, ROOM_TOKEN_SECRET: 's' };
  if (withToken) env.HUB_SYNC_TOKEN = TOKEN;
  const room = new ApsRoom(state, env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (input, init) => room.fetch(input instanceof Request ? input : new Request(input, init)) }) };
  const imported = await room.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify(seed()) }));
  assert.equal(imported.status, 200);
  return { env, room, state };
}

function sync(env, body, token = TOKEN) {
  const raw = typeof body === 'string' ? body : JSON.stringify(body);
  return worker.fetch(new Request('https://w/hub/sync', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: raw }), env, { waitUntil() {} });
}

function ctx(env, role = 'admin', username = 'karl') {
  const user = { username, displayName: 'Karl', role, assignedProjectId: null };
  return {
    user, room: roomGateway(env, user),
    hub: async () => (await env.APS_ROOM.get().fetch('https://internal/internal/hub-read', { method: 'POST' })).json(),
    maintenance: async () => ({ active: false, message: '' }), now: () => Date.UTC(2026, 11, 8, 15), newId: () => 'id',
  };
}

test('/hub/sync: refuses without the secret set, with a wrong or missing token, bad JSON and bad shapes', async () => {
  const off = await setup(false);
  assert.equal((await sync(off.env, { jobs: [] })).status, 503);
  const { env } = await setup();
  assert.equal((await sync(env, { jobs: [] }, 'wrong'.padEnd(40, 'y'))).status, 401);
  const none = await worker.fetch(new Request('https://w/hub/sync', { method: 'POST', body: '{}' }), env, { waitUntil() {} });
  assert.equal(none.status, 401);
  assert.equal((await sync(env, '{nope')).status, 400);
  assert.equal((await sync(env, { jobs: 'x' })).status, 400);
  const get = await worker.fetch(new Request('https://w/hub/sync', { method: 'GET', headers: { Authorization: 'Bearer ' + TOKEN } }), env, { waitUntil() {} });
  assert.notEqual(get.status, 200, 'only POST syncs');
});

test('/hub/sync stores the records beside the schedule and replaces the whole set each time', async () => {
  const { env, room, state } = await setup();
  const before = JSON.parse(JSON.stringify(await room.loadRoomState()));
  const r = await sync(env, { scannedAt: '2026-12-08T14:00', source: 'test', jobs: [HL3, HL4, WEBER] });
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, jobs: 3 });
  let keys = [...state._store.keys()].filter((k) => k.startsWith(HUB_PREFIX));
  assert.equal(keys.length, 4, 'three records + meta');
  await sync(env, { scannedAt: '2026-12-08T15:00', source: 'test', jobs: [HL3] });
  keys = [...state._store.keys()].filter((k) => k.startsWith(HUB_PREFIX));
  assert.equal(keys.length, 2, 'the old records are gone');
  // The schedule is untouched, also after the room reloads from storage.
  assert.deepEqual(JSON.parse(JSON.stringify(await room.loadRoomState())), before);
  const fresh = new ApsRoom(state, env);
  assert.deepEqual(JSON.parse(JSON.stringify(await fresh.loadRoomState())), before);
});

test('cleanHubSync keeps known fields only, caps sizes, drops duplicates and bad dates', () => {
  const c = cleanHubSync({ scannedAt: 'now', jobs: [Object.assign({}, HL3, { evil: '<script>', po: 'APS2641', design: [{ file: 'a'.repeat(1000), date: 'yesterday', panels: '9' }] }), HL3, { name: 'no id' }] });
  assert.equal(c.jobs.length, 1);
  const j = c.jobs[0];
  assert.equal(j.evil, undefined);
  assert.equal(j.po, '', 'only a bare 4-digit PO is kept');
  assert.equal(j.design[0].file.length, 300);
  assert.equal(j.design[0].date, '');
  assert.equal(j.design[0].panels, undefined);
  assert.deepEqual(cleanHubSync({ jobs: new Array(3001).fill(HL3) }), { error: 'too many jobs (at most 3000)' });
});

test('matching: customer + every word of the job name, or the PO on the card; empty folders and other customers left out', () => {
  const project = seed().projects.p1;
  const hub = [HL3, HL4, GARAGES_EMPTY, OTHER_CUSTOMER, WEBER];
  assert.deepEqual(hubJobsFor(project.jobs.hl, project, hub).map((h) => h.id), ['2641', '2642'], 'Highland = buildings 3 and 4');
  assert.deepEqual(hubJobsFor(project.jobs.other, project, hub).map((h) => h.id), ['2621'], 'PO on the card links even an empty folder and another customer');
  assert.deepEqual(words('2641-Highland Apartments 3'), ['2641', 'highland', '3']);
});

test('job_status: schedule by phase marked past / NOW / coming, beside the folder facts', async () => {
  const { env } = await setup();
  await sync(env, { scannedAt: '2026-12-08T14:00', source: 'test', jobs: [HL3, HL4, GARAGES_EMPTY] });
  const r = await runTool(findTool('job_status'), ctx(env), { query: 'highland' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /3 F1: Design Oct 12–Oct 16 \(past\) · Deliver Nov 13–Nov 13 \(past\)/);
  assert.match(r.text, /4 F1: Design Dec 7–Dec 11 \(NOW\) · Cut Dec 21–Dec 22 \(coming\)/);
  assert.match(r.text, /PO 2641 — Highland Apartments 3/);
  assert.match(r.text, /floor 1: Ext Oct 27 \(90 panels, 705 ft\)/);
  assert.match(r.text, /Built \(shop feet sheet ext lineal.xlsx\): 2,012 ft Ext over 2 days, last Dec 2/);
  assert.match(r.text, /Delivery tickets \(1\): Nov 12 Load 1/);
  assert.match(r.text, /Bunk Organizer: floor 2: 62 bunks, 437 walls/);
  assert.match(r.text, /PO 2642 — Highland Apartment 4[^\n]*\n  - Design exported: no .ehx files in the folder yet/);
  assert.match(r.text, /Delivery tickets \(1\): Nov 12 Load 1/);
  assert.ok(!/Garages/.test(r.text), 'an empty folder without a PO is not shown');
  assert.deepEqual(r.structured.folders.map((f) => f.po).sort(), ['2641', '2642']);
});

test('job_status: by jobId; no scan yet; no folder; several matches; visibility like the app', async () => {
  const { env } = await setup();
  let r = await runTool(findTool('job_status'), ctx(env), { projectId: 'p1', jobId: 'hl' });
  assert.match(r.text, /Shop record: not received yet/);
  await sync(env, { scannedAt: '2026-12-08T14:00', source: 'test', jobs: [HL3] });
  r = await runTool(findTool('job_status'), ctx(env), { projectId: 'p1', jobId: 'other' });
  assert.match(r.text, /no job folder matched/);
  r = await runTool(findTool('job_status'), ctx(env), { query: 'e' });
  assert.match(r.text, /jobs match "e"/);
  r = await runTool(findTool('job_status'), ctx(env, 'viewer', 'vic'), { projectId: 'p1', jobId: 'hidden' });
  assert.ok(r.isError, 'a viewer who is not a member cannot see the job');
  r = await runTool(findTool('job_status'), ctx(env), { query: 'nothing like this' });
  assert.ok(r.isError);
  r = await runTool(findTool('job_status'), ctx(env), {});
  assert.ok(r.isError);
});

// ---- Bunk Organizer plans (bunk-organizer/hub_export.py) ----
const PLAN = {
  version: 1, project: 'Highland #3', floor: '2', label: 'Highland #3 2nd floor', file: 'Highland Panels2.pdf', updatedAt: '2026-12-08T16:14',
  bunks: [
    { n: 1, type: 'EXT', unit: '', layers: [['2E-3'], ['2E-2'], ['2E-1']], weight: 1506.4, height: 16.5, flags: ['only 3 layers high (target 4)'] },
    { n: 2, type: 'INT B', unit: '', layers: [['2I-10', '2I-11'], ['2I-12']], weight: 900, height: 11, flags: [] },
    { n: 3, type: 'INT NB', unit: 'Unit 201', layers: [['2I-201', '2I-202']], weight: 400, height: 3.5, flags: [], evil: 'x' },
  ],
  precut: ['2I-99'],
  yard: { placed: true, since: '2026-12-01 10:00', changed: false, columns: [{ name: 'A', piles: [{ name: 'A1', type: 'EXT', bunks: [1] }, { name: 'A2', type: 'INT', bunks: [2, 3] }] }] },
  trucks: { hand: false, choice: 'dovetail', yardChanged: false, loads: [{ n: 1, trailer: 'dovetail', bunks: [1, 2], order: [2, 1], weight: 2406 }], notOnTruck: [3] },
};
const HL3_PLAN = Object.assign({}, HL3, { bunkOrganizer: [Object.assign({}, HL3.bunkOrganizer[0], { summary: PLAN })] });

test('bunk plans: kept in their own rows, read back whole; job_status gives the short line', async () => {
  const { env, state } = await setup();
  const r0 = await sync(env, { scannedAt: '2026-12-08T16:00', source: 'test', jobs: [HL3_PLAN, HL4] });
  assert.equal(r0.status, 200);
  const keys = [...state._store.keys()].filter((k) => k.startsWith(HUB_PREFIX)).sort();
  assert.deepEqual(keys, ['hub|b|2641|0', 'hub|j|2641', 'hub|j|2642', 'hub|meta']);
  assert.equal(state._store.get('hub|j|2641').bunkOrganizer[0].plan, undefined, 'the record itself stays small');
  assert.equal(state._store.get('hub|b|2641|0').bunks[2].evil, undefined, 'known fields only');
  const r = await runTool(findTool('job_status'), ctx(env), { query: 'highland' });
  assert.match(r.text, /Bunk Organizer, Highland #3 2nd floor \(updated Dec 8\): 3 bunks \(1 EXT, 1 INT B, 1 INT NB\), heaviest 1,506 lbs, 1 with notes; yard: put in the yard Dec 1; 1 trucks \(the automatic Dove Tail plan; 1 bunks not on a truck yet\) \(details: bunk_plan\)/);
  // a sync without plans removes the old plan rows
  await sync(env, { scannedAt: '2026-12-08T17:00', source: 'test', jobs: [HL3] });
  assert.deepEqual([...state._store.keys()].filter((k) => k.startsWith('hub|b|')), []);
});

test('bunk_plan: whole floor, one wall, one bunk, one truck, wrong floor, nothing sent yet', async () => {
  const { env } = await setup();
  const tool = findTool('bunk_plan');
  let r = await runTool(tool, ctx(env), { query: 'highland' });
  assert.match(r.text, /not been received yet/);
  await sync(env, { scannedAt: '2026-12-08T16:00', source: 'test', jobs: [HL3_PLAN, HL4] });
  r = await runTool(tool, ctx(env), { query: 'highland' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /- truck 1 \(Dove Tail, 2 bunks, 2,406 lbs\): bunks 1, 2/);
  assert.match(r.text, /- not on a truck yet: bunks 3/);
  assert.match(r.text, /- column A: A1 EXT \[1\] · A2 INT \[2, 3\]/);
  assert.match(r.text, /- Bunk 2 \(INT B\): 2I-10 \+ 2I-11 \/ 2I-12 — 2 layers, 11" tall, 900 lbs, yard pile A2, on truck 1/);
  assert.match(r.text, /- Bunk 1 \(EXT\): 2E-3 \/ 2E-2 \/ 2E-1 — 3 layers, 1'-4.5" tall, 1,506 lbs, yard pile A1, on truck 1 — notes: only 3 layers high/);
  assert.match(r.text, /Precut parts \(not in bunks\): 2I-99/);
  r = await runTool(tool, ctx(env), { query: 'highland', wall: '2i-12' });
  assert.match(r.text, /Wall 2I-12 is in bunk 2, layer 2 of 2 \(counting from the bottom\)\./);
  r = await runTool(tool, ctx(env), { query: 'highland', wall: '2I-99' });
  assert.match(r.text, /Wall 2I-99 is a precut part/);
  r = await runTool(tool, ctx(env), { query: 'highland', bunk: 3 });
  assert.match(r.text, /Bunk 3 \(INT NB, Unit 201\): 2I-201 \+ 2I-202 — 1 layers, 3.5" tall, 400 lbs, yard pile A2, not on a truck yet/);
  r = await runTool(tool, ctx(env), { query: 'highland', truck: 1 });
  assert.match(r.text, /Truck 1 \(Dove Tail, 2 bunks, 2,406 lbs\), loaded in this order: 2, 1/);
  r = await runTool(tool, ctx(env), { query: 'highland', truck: 2 });
  assert.match(r.text, /There is no truck 2/);
  r = await runTool(tool, ctx(env), { query: 'highland', floor: '2nd floor', bunk: 1 });
  assert.match(r.text, /Bunk 1 \(EXT\)/);
  r = await runTool(tool, ctx(env), { query: 'highland', floor: '3' });
  assert.match(r.text, /no Bunk Organizer plan for floor "3"\. Plans: Highland #3 2nd floor\./);
  r = await runTool(tool, ctx(env), { query: 'highland', bunk: 1.5 });
  assert.ok(r.isError);
  r = await runTool(tool, ctx(env), { projectId: 'p1', jobId: 'other' });
  assert.match(r.text, /no Bunk Organizer plan has been sent for this job yet/);
  r = await runTool(tool, ctx(env, 'viewer', 'vic'), { projectId: 'p1', jobId: 'hidden' });
  assert.ok(r.isError, 'visibility like the app');
});

test('plans from the Bunk Organizer inside TeamSync (R2) are matched to folders and win over older desktop saves', async () => {
  const { mergeWebPlans, readWebPlans, WEB_PLAN_PREFIX } = await import('./hub.ts');
  const files = new Map([
    [WEB_PLAN_PREFIX + 'Highland3_2.json', JSON.stringify(Object.assign({}, PLAN, { updatedAt: '2026-12-09T09:00' }))],
    [WEB_PLAN_PREFIX + 'Other_1.json', JSON.stringify(Object.assign({}, PLAN, { project: 'Weber', floor: '1', label: 'Weber 1st floor' }))],
    [WEB_PLAN_PREFIX + 'broken.json', '{nope'],
  ]);
  const bucket = {
    async list({ prefix }) { return { objects: [...files.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })), truncated: false }; },
    async get(k) { return files.has(k) ? { text: async () => files.get(k) } : null; },
  };
  const web = await readWebPlans(bucket);
  assert.equal(web.length, 2, 'the broken file is skipped');
  assert.equal(await readWebPlans(undefined).then((x) => x.length), 0);
  const garages = Object.assign({}, GARAGES_EMPTY, { design: [{ file: 'g.ehx', floor: '1', part: 'Ext', date: '2026-10-01' }] });
  const [hl3, g, weber] = mergeWebPlans([HL3_PLAN, garages, WEBER], web);
  assert.equal(hl3.bunkOrganizer.length, 1, 'the same job and floor: one plan');
  assert.equal(hl3.bunkOrganizer[0].web, true);
  assert.equal(hl3.bunkOrganizer[0].savedAt, '2026-12-09 09:00');
  assert.equal(g.bunkOrganizer.length, 0, 'not on the garages folder');
  assert.equal(weber.bunkOrganizer[0].plan.label, 'Weber 1st floor');
  // a newer desktop save stays
  const newer = Object.assign({}, HL3_PLAN, { bunkOrganizer: [Object.assign({}, HL3_PLAN.bunkOrganizer[0], { savedAt: '2026-12-10 08:00', plan: PLAN })] });
  assert.equal(mergeWebPlans([newer], web)[0].bunkOrganizer[0].web, undefined);
});

test('/hub/folders: editors get the job folders that have a Drive link, newest year first; viewers and bad sign-ins do not', async () => {
  const { env, room } = await setup();
  const m = new Map();
  env.USERS_KV = room.accounts.kv = { async get(k, t) { const v = m.has(k) ? m.get(k) : null; return v !== null && t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, v); } };
  for (const [u, role] of [['ed', 'editor'], ['vic', 'viewer']]) {
    await env.USERS_KV.put('user:' + u, JSON.stringify({ username: u, displayName: u, role, assignedProjectId: null, salt: 's', passwordHash: 'x', createdAt: 1 }));
  }
  const link = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp';
  const old = empty({ id: '2025/A/Old', po: '', name: 'Old', customer: 'A', year: 2025, folder: 'Jobs/2025/A/Old', link: link + 'q' });
  const bad = empty({ id: 'bad', po: '', name: 'Bad', customer: 'A', link: 'javascript:alert(1)' });
  await sync(env, { jobs: [Object.assign({}, HL3, { link }), HL4, old, bad] });
  const ask = async (token) => worker.fetch(new Request('https://w/hub/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) }), env, { waitUntil() {} });
  const tok = (u, role) => signRoomToken('s', { username: u, displayName: u, role, assignedProjectId: null });
  let r = await ask(await tok('ed', 'editor'));
  assert.equal(r.status, 200);
  const { folders } = await r.json();
  assert.deepEqual(folders, [
    { name: '2641-Highland Apartments 3', customer: 'Bludorn Builders', year: 2026, po: '2641', link },
    { name: 'Old', customer: 'A', year: 2025, po: '', link: link + 'q' },
  ], 'only real Drive folder links; no link, no entry');
  assert.equal((await ask(await tok('vic', 'viewer'))).status, 403);
  assert.equal((await ask('nope')).status, 401);
});

test('real hours: kept per job when they add up to something, shown in the job record; junk dropped', () => {
  const sync = cleanHubSync({ scannedAt: '2026-12-10T08:00', source: 't', jobs: [
    { id: '2026/A/2649 - Modern Roots', po: '2649', name: 'Modern Roots', customer: 'A', year: 2026, folder: 'Jobs/2026/A/2649 - Modern Roots',
      hours: { design: 20.6, cut: 13.9, panel: 7.7, delivery: 0, other: 2.3, total: 44.5, first: '2026-11-21', last: '2026-12-09', through: '2026-12-10' } },
    { id: '2026/A/2650 - None', po: '2650', name: 'None', customer: 'A', year: 2026, folder: 'x', hours: { design: 'lots', total: 0 } },
    { id: '2026/A/2651 - Bad', po: '2651', name: 'Bad', customer: 'A', year: 2026, folder: 'x', hours: 'many' },
  ] });
  assert.deepEqual(sync.jobs[0].hours, { design: 20.6, cut: 13.9, panel: 7.7, delivery: 0, other: 2.3, total: 44.5, first: '2026-11-21', last: '2026-12-09', through: '2026-12-10' });
  assert.equal(sync.jobs[1].hours, undefined);
  assert.equal(sync.jobs[2].hours, undefined);
  const text = hubJobLines(sync.jobs[0]).join('\n');
  assert.match(text, /Real hours \(QuickBooks Time, through .*\): design 20\.6 \/ cut 13\.9 \/ panel 7\.7, other 2\.3, total 44\.5/);
  assert.doesNotMatch(hubJobLines(sync.jobs[1]).join('\n'), /Real hours/);
});

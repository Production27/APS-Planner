// What the hub reads fetch: every web plan (none silently left out), and never
// the bunk plans or the whole room for something that doesn't need them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { ApsRoom } from './room-do.ts';
import { progressOf } from './progress.ts';
import { builtRequest } from './built.ts';
import { readWebPlans, writeHub, readHub, WEB_PLAN_PREFIX } from './hub.ts';
import { signRoomToken } from './room-token.ts';
import { blankProject } from './room-state.ts';
import { centralDay } from './central-day.ts';
import { makeFakeState, makeFakeStorage, makeFakeR2 } from './test-fakes.mjs';

const HUB_TOKEN = 'h'.repeat(40);
const today = centralDay(Date.now());
const plan = (n) => ({ project: 'Job ' + n, floor: '1', updatedAt: '2026-12-09T09:00', bunks: [{ n: 1, type: 'EXT', unit: '', layers: [['1E-1']], weight: 1, height: 1, flags: [] }] });
const folder = (more = {}) => ({
  id: 'hl', po: '2632', name: 'Howard Lake', customer: 'B', year: 2026, folder: 'Jobs/2026/B/2632 - Howard', building: '', link: 'https://drive.google.com/drive/folders/abc',
  design: [{ file: 'H1Ext.ehx', floor: '1', part: 'Ext', date: today, feet: 100, panels: 4, w: 2, walls: [['1E-1', 144], ['1E-2', 144]] }],
  built: [{ file: 'Ext.xlsx', part: 'Ext', date: today, feet: 40, days: [{ date: today, feet: 40 }] }], stacking: [], deliveries: [], vertex: [],
  bunkOrganizer: [{ project: 'Howard', floor: '1', bunks: 1, walls: 1, savedAt: '', plan: { ...plan(1), label: '', file: '', precut: [], yard: null, trucks: null } }], ...more,
});
const project = (jobId) => ({ ...blankProject('P'), boardColumns: [{ id: 'c', label: 'Cut' }, { id: 'p', label: 'Panel' }],
  boardCards: { k: { id: 'k', jobId, column: 'p', customFields: { poNumber: '2632', members: ['ann', 'pat'] } } },
  jobs: { [jobId]: { id: jobId, name: 'Howard', tasks: [{ id: jobId + '-panel', columnId: 'p', start: today, finish: today }] } } });

test('every web plan is read, 25 at a time, past 200 files and past the first page of names', async () => {
  const files = {};
  for (let i = 0; i < 430; i++) files[WEB_PLAN_PREFIX + 'Job' + i + '_1.json'] = JSON.stringify(plan(i));
  files[WEB_PLAN_PREFIX + 'broken.json'] = '{';
  const bucket = makeFakeR2(files, { page: 100 });
  let now = 0, most = 0;
  const get = bucket.get;
  bucket.get = async (k) => { most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 1)); now--; return get(k); };
  const plans = await readWebPlans(bucket);
  assert.equal(new Set(plans.map((p) => p.project)).size, 430);
  assert.ok(most > 1 && most <= 25, String(most));
  assert.equal((await readWebPlans(bucket, () => null)).length, 0);
});

async function setup() {
  const state = makeFakeState([]);
  const listed = [];
  const list = state.storage.list;
  state.storage.list = (o) => { listed.push(o.prefix); return list(o); };
  const users = new Map([['ann', 'viewer', null], ['pat', 'viewer', 'p2']].map(([username, role, assignedProjectId]) => ['user:' + username, JSON.stringify({ username, displayName: username, role, assignedProjectId, passwordHash: 'x' })]));
  const env = { ROOM_TOKEN_SECRET: 's', HUB_SYNC_TOKEN: HUB_TOKEN, USERS_KV: { get: async (k) => users.get(k) || null } };
  const room = new ApsRoom(state, env);
  const asked = [];
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (u, i) => { asked.push(new URL(u).pathname); return room.fetch(new Request(u, i)); } }) };
  room.roomState = { projects: { p1: project('j1'), p2: project('j2') } };
  await writeHub(state.storage, { scannedAt: 'then', source: 't' }, [folder()], 1);
  listed.length = 0;
  const post = async (path, who, headers = {}) => {
    const u = who && JSON.parse(users.get('user:' + who));
    const body = who ? { token: await signRoomToken('s', { username: who, displayName: who, role: u.role, assignedProjectId: u.assignedProjectId }) } : {};
    const res = await worker.fetch(new Request('https://x' + path, { method: 'POST', headers, body: JSON.stringify(body) }), env, { waitUntil() {}, passThroughOnException() {} });
    return { status: res.status, data: await res.json() };
  };
  return { room, asked, listed, post, state, users };
}

test('/hub/progress is worked out in the room: same numbers, each person\'s own projects, no plans read', async () => {
  const t = await setup();
  const { status, data } = await t.post('/hub/progress', 'ann');
  assert.equal(status, 200);
  const want = { jobs: {}, phases: {}, tasks: {} };
  const hub = (await readHub(t.state.storage)).jobs;
  t.listed.length = 0;
  Object.values(t.room.roomState.projects).forEach((p) => progressOf(p, hub, today, want, () => true));
  assert.deepEqual(data, want);
  assert.equal(data.jobs.j1.panel, 40);
  assert.deepEqual(Object.keys((await t.post('/hub/progress', 'pat')).data.jobs), ['j2']);
  const office = await t.post('/hub/progress', '', { Authorization: 'Bearer ' + HUB_TOKEN });
  assert.deepEqual(office.data.list.map((x) => [x.job, x.panel]), [['Howard', 40], ['Howard', 40]]);
  assert.equal((await t.post('/hub/progress', '')).status, 401);
  assert.deepEqual([...new Set(t.asked)].filter((p) => p !== '/internal/account'), ['/internal/progress']); // besides who is asking
  assert.ok(!t.listed.includes('hub|b|'), 'the bunk plans stay where they are');
});

test('/hub/folders reads the folders only', async () => {
  const t = await setup();
  t.users.set('user:ed', JSON.stringify({ username: 'ed', displayName: 'ed', role: 'editor', assignedProjectId: null, passwordHash: 'x' }));
  const { data } = await t.post('/hub/folders', 'ed');
  assert.deepEqual([data.folders.length, data.scannedAt], [1, 'then']);
  assert.ok(!t.listed.includes('hub|b|'));
});

test('the Built page still gets its bunks', async () => {
  const { storage } = makeFakeStorage();
  await writeHub(storage, { scannedAt: 'x', source: 't' }, [folder()], 1);
  const state = { projects: { p1: project('j1') } };
  const res = await builtRequest(storage, state, { action: 'get', user: { username: 'a', displayName: 'a', role: 'admin', assignedProjectId: null }, projectId: 'p1', jobId: 'j1' }, today);
  assert.equal(res.data.floors[0].groups[0].name, 'Bunk 1');
});

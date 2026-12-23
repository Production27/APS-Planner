// Sync version 3 on the server: item versions, per-item answers, replays
// and preconditions (see sync-wire.ts). The conflict behavior between two
// real browsers is in tests/sync-two-browsers.spec.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApsRoom } from './room-do.ts';
import { applyMessage, handleUpsertJob } from './room-state.ts';
import { makeFakeState, makeFakeWs } from './test-fakes.mjs';

const admin = { username: 'a', displayName: 'Ann', role: 'admin', assignedProjectId: null };
const as = (role) => ({ username: role, displayName: role, role, assignedProjectId: null });
const project = (extra = {}) => ({
  name: 'P1', jobs: { j1: { id: 'j1', name: 'Job 1', comments: [], updatedAt: 100 } }, boardCards: { c1: { id: 'c1', jobId: 'j1', updatedAt: 50 } }, calendarEvents: {},
  boardColumns: [{ id: 'x' }], fieldOptions: {}, workflowItems: [], deletedIds: {}, header: { title: 'P1' }, activityLog: [], rev: 0,
  fieldRevisions: { boardColumns: 2, fieldOptions: 0, header: 0, workflowItems: 0 }, ...extra,
});
const room = (extra) => ({ projects: { p1: project(extra) } });
const batch = (jobs, base, more = {}) => ({ type: 'upsertProjectBatch', projectId: 'p1', msgId: 'm1', jobs, boardCards: [], calendarEvents: [], base: { jobs: base, boardCards: {}, calendarEvents: {} }, ...more });
const one = (r) => r.ack.items[0];

test('a save from the current version is stored under a new, higher version the server picks', () => {
  const r = applyMessage(room(), batch([{ id: 'j1', name: 'New', updatedAt: 1 }], { j1: 100 }), admin);
  assert.equal(one(r).status, 'saved');
  assert.ok(one(r).version > 100);
  assert.equal(r.state.projects.p1.jobs.j1.updatedAt, one(r).version);
});

test('versions go up even when the stored one is from a clock far in the future', () => {
  const future = Date.now() + 9e9;
  const r = applyMessage(room({ jobs: { j1: { id: 'j1', name: 'Job 1', updatedAt: future } } }), batch([{ id: 'j1', name: 'New' }], { j1: future }), admin);
  assert.equal(one(r).version, future + 1);
});

test('a save from an old version is not stored; the answer carries what the server has', () => {
  const r = applyMessage(room(), batch([{ id: 'j1', name: 'Old edit', updatedAt: Date.now() + 1e9 }], { j1: 99 }), admin);
  assert.equal(r.changed, false);
  assert.deepEqual(one(r), { kind: 'jobs', id: 'j1', status: 'conflict', version: 100, item: { id: 'j1', name: 'Job 1', comments: [], updatedAt: 100 } });
});

test('every item in a batch gets its own answer', () => {
  const state = room({ deletedIds: { gone: Date.now() } });
  const r = applyMessage(state, batch([
    { id: 'j1', name: 'Job 1', comments: [] }, { id: 'new', name: 'N' }, { id: 'gone', name: 'G' }, { id: 'vanished', name: 'V' }, { id: 'bad', color: 'red' },
  ], { j1: 5, new: null, gone: 3, vanished: 3, bad: null }), admin);
  assert.deepEqual(r.ack.items.map((i) => [i.id, i.status]), [['j1', 'same'], ['new', 'saved'], ['gone', 'deleted'], ['vanished', 'deleted'], ['bad', 'refused']]);
  assert.deepEqual(Object.keys(r.state.projects.p1.jobs), ['j1', 'new']);
});

test('roles: refusals are reported, and a commenter\'s comment is kept when the rest of the job is refused', () => {
  const create = applyMessage(room(), batch([{ id: 'n', name: 'N' }], { n: null }), as('editor'));
  assert.deepEqual([one(create).status, one(create).reason, create.changed], ['refused', 'role', false]);
  const edit = applyMessage(room(), batch([{ id: 'j1', name: 'X', comments: [] }], { j1: 100 }), as('commenter'));
  assert.deepEqual([one(edit).status, one(edit).item.name, edit.changed], ['refused', 'Job 1', false]);
  const comment = { id: 'k', text: 'hi', when: 5, author: 'Someone else' };
  const both = applyMessage(room(), batch([{ id: 'j1', name: 'X', comments: [comment] }], { j1: 100 }), as('commenter'));
  assert.equal(one(both).status, 'refused');
  assert.equal(both.state.projects.p1.jobs.j1.name, 'Job 1');
  assert.deepEqual(both.state.projects.p1.jobs.j1.comments, [{ ...comment, author: 'commenter' }]);
  const only = applyMessage(room(), batch([{ id: 'j1', name: 'Job 1', comments: [comment] }], { j1: 100 }), as('commenter'));
  assert.equal(one(only).status, 'saved');
});

test('an ordinary save can\'t change the project\'s name or header; only the one that starts it does', () => {
  const r = applyMessage(room(), batch([], {}, { name: 'Old name', header: { title: 'Old name' } }), admin);
  assert.equal(r.changed, false);
  const c = applyMessage({ projects: {} }, batch([{ id: 'j', name: 'J' }], { j: null }, { create: true, name: 'New', header: { title: 'New' } }), admin);
  assert.equal(c.state.projects.p1.name, 'New');
  assert.equal(one(c).status, 'saved');
});

test('nothing but a create brings a removed project back', () => {
  const empty = { projects: {} };
  assert.equal(one(applyMessage(empty, batch([{ id: 'j1' }], { j1: 100 }), admin)).status, 'deleted');
  for (const m of [{ type: 'logActivity', what: 'x' }, { type: 'deleteFromMap', mapKey: 'jobs', id: 'j1' }, { type: 'recordTombstone', id: 'z' }]) {
    const r = applyMessage(empty, { projectId: 'p1', msgId: 'q', ...m }, admin);
    assert.equal(r.changed, false);
    assert.equal(r.ack.msgId, 'q');
  }
  assert.match(applyMessage(empty, { type: 'setHeader', projectId: 'p1', value: {}, baseFieldRevision: 0, exact: true }, admin).error, /no longer exists/);
});

test('settings: the exact revision is required, a guess ahead is refused, a repeat is not a conflict', () => {
  const set = (value, rev) => applyMessage(room(), { type: 'setBoardColumns', projectId: 'p1', value, baseFieldRevision: rev, exact: true, msgId: 'f' }, admin);
  assert.equal(set([{ id: 'y' }], 2).ack.newFieldRevision, 3);
  assert.equal(set([{ id: 'y' }], 7).rejected.reason, 'stale');
  assert.equal(set([{ id: 'y' }], 1).rejected.reason, 'stale');
  assert.deepEqual([set([{ id: 'x' }], 1).changed, set([{ id: 'x' }], 1).ack.newFieldRevision], [false, 2]);
  const named = applyMessage(room(), { type: 'setHeader', projectId: 'p1', value: { title: 'Z' }, name: 'Z', baseFieldRevision: 0, exact: true }, admin);
  assert.equal(named.state.projects.p1.name, 'Z');
});

test('a repeated activity line, delete or tombstone does nothing the second time, even after a restart', async () => {
  const ws = makeFakeWs({ ...admin, proto: 2 });
  const state = makeFakeState([ws]);
  const first = new ApsRoom(state, {});
  first.roomState = { projects: {} };
  await first.persist(null);
  await first.webSocketMessage(ws, JSON.stringify(batch([{ id: 'j1', name: 'J' }], { j1: null }, { create: true, name: 'P' })));
  const log = JSON.stringify({ type: 'logActivity', projectId: 'p1', what: 'moved', msgId: 'log-1' });
  const del = JSON.stringify({ type: 'deleteFromMap', projectId: 'p1', mapKey: 'jobs', id: 'j1', msgId: 'del-1' });
  await first.webSocketMessage(ws, log);
  await first.webSocketMessage(ws, del);
  const again = new ApsRoom(state, {});
  const before = JSON.parse(JSON.stringify(await again.loadRoomState()));
  await again.webSocketMessage(ws, log);
  await again.webSocketMessage(ws, del);
  await again.webSocketMessage(ws, del.replace('del-1', 'del-2'));
  assert.deepEqual(again.roomState, before);
  assert.equal(before.projects.p1.activityLog.length, 1);
  assert.equal(ws._sent.filter((m) => m.type === 'ack').length, 6, 'every repeat is still answered');
  assert.equal(JSON.stringify(ws._sent).includes('recentMsgIds'), false, 'the id memory stays on the server');
});

test('older apps: items are still accepted by timestamp, a fast clock is capped, and the ack says what was skipped', () => {
  const old = (item) => applyMessage(room(), { type: 'upsertProjectBatch', projectId: 'p1', msgId: 'm9', jobs: [item] }, admin);
  assert.equal(one(old({ id: 'j1', name: 'Behind', updatedAt: 99 })).status, 'stale');
  const ahead = old({ id: 'j1', name: 'Ahead', updatedAt: Date.now() + 9e9 });
  assert.equal(one(ahead).status, 'saved');
  assert.ok(ahead.state.projects.p1.jobs.j1.updatedAt <= Date.now());
  assert.ok(handleUpsertJob(project(), { job: { id: 'j1', updatedAt: 100 } }).project.jobs.j1.updatedAt > 100, 'never reuses a version');
});

test('older apps: what the role filter dropped is in the ack too', async () => {
  const r = new ApsRoom(makeFakeState([]), {});
  r.roomState = room();
  const res = await r.applyAsUser({ type: 'upsertProjectBatch', projectId: 'p1', jobs: [{ id: 'j1', name: 'X', updatedAt: Date.now() }, { id: 'n', updatedAt: 1 }] }, as('commenter'));
  assert.deepEqual(res.ack.items.map((i) => [i.id, i.status, i.reason]), [['j1', 'refused', 'role'], ['n', 'refused', 'role']]);
});

test('everyone else hears about a stored edit even when its sender\'s socket died', async () => {
  const writer = makeFakeWs({ ...admin, proto: 2 });
  writer.send = () => { throw new Error('socket closed'); };
  const other = makeFakeWs({ ...as('editor'), proto: 2 });
  const r = new ApsRoom(makeFakeState([writer, other]), {});
  r.roomState = room();
  await r.webSocketMessage(writer, JSON.stringify(batch([{ id: 'j1', name: 'New' }], { j1: 100 })));
  assert.equal(other._sent.find((m) => m.type === 'delta').projects.p1.jobs.j1.name, 'New');
});

test('a failed save says it can be retried', async () => {
  const ws = makeFakeWs({ ...admin, proto: 2 });
  const r = new ApsRoom(makeFakeState([ws], { putFails: true }), {});
  r.roomState = room();
  await r.webSocketMessage(ws, JSON.stringify(batch([{ id: 'j1', name: 'New' }], { j1: 100 })));
  assert.deepEqual([ws._sent[0].type, ws._sent[0].retry, ws._sent.length], ['error', true, 1]);
});

test('a precondition on the card is checked as well as the one on the job', async () => {
  const r = new ApsRoom(makeFakeState([]), {});
  r.roomState = room();
  const edit = (expect) => r.commitAsUser([{ type: 'upsertCard', projectId: 'p1', card: { id: 'c1', jobId: 'j1', due: 'x', updatedAt: Date.now() }, expect }], admin, { expect: true });
  assert.equal((await edit({ projectId: 'p1', jobId: 'j1', updatedAt: 100, cardId: 'c1', cardUpdatedAt: 49 })).rejected.reason, 'stale');
  assert.equal((await edit({ projectId: 'p1', jobId: 'j1', updatedAt: 100, cardId: 'c1', cardUpdatedAt: 50 })).ok, true);
});

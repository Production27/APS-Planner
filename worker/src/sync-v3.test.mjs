// Sync version 3 on the server: item versions, per-item answers, replays
// and preconditions (see sync-wire.ts). The conflict behavior between two
// real browsers is in tests/sync-two-browsers.spec.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApsRoom } from './room-do.ts';
import { applyMessage, handleUpsertJob, restoredState, needsCurrentApp, RECENT_MSG_IDS_CAP } from './room-state.ts';
import { stageMoves } from './stage-day.ts';
import { readItemizedRoom, writeFullRoom } from './room-storage.ts';
import { makeFakeState, makeFakeWs } from './test-fakes.mjs';

const admin = { username: 'a', displayName: 'Ann', role: 'admin', assignedProjectId: null };
const as = (role) => ({ username: role, displayName: role, role, assignedProjectId: null });
// Everyone here is on the job: only members get a job (visibility.test.mjs).
const onIt = { customFields: { members: ['viewer', 'commenter', 'editor'] } };
const project = (extra = {}) => ({
  name: 'P1', jobs: { j1: { id: 'j1', name: 'Job 1', comments: [], updatedAt: 100 } }, boardCards: { c1: { id: 'c1', jobId: 'j1', updatedAt: 50, ...onIt } }, calendarEvents: {},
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

test('a create for a project that exists changes neither its name nor its header, whoever sends it', () => {
  for (const role of ['commenter', 'editor', 'projectAdmin', 'admin']) {
    const r = applyMessage(room(), batch([{ id: 'j1', name: 'Job 1', comments: [] }], { j1: 100 }, { create: true, name: 'Taken over', header: { title: 'Taken over' } }), as(role));
    assert.equal(r.changed, false, role);
    assert.equal(one(r).status, 'same', role);
    assert.deepEqual([r.state.projects.p1.name, r.state.projects.p1.header.title], ['P1', 'P1'], role);
  }
  for (const role of ['commenter', 'editor']) {
    const r = applyMessage({ projects: {} }, batch([], {}, { create: true, name: 'N', header: { title: 'N' } }), as(role));
    assert.match(r.error, /isn’t allowed/, role);
    assert.deepEqual(r.state.projects, {});
  }
});

test('the same through a connection: a commenter and an editor can\'t rename a project with a create', async () => {
  for (const role of ['commenter', 'editor']) {
    const ws = makeFakeWs({ ...as(role), proto: 2, sync: 3 });
    const r = new ApsRoom(makeFakeState([ws]), {});
    r.roomState = room();
    await r.webSocketMessage(ws, JSON.stringify(batch([], {}, { create: true, name: 'Taken over', header: { title: 'Taken over' } })));
    assert.deepEqual([r.roomState.projects.p1.name, r.roomState.projects.p1.header.title], ['P1', 'P1'], role);
  }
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
  const phase = JSON.stringify({ type: 'recordTombstone', projectId: 'p1', id: 'phase-1', msgId: 'phase-1' });
  await first.webSocketMessage(ws, log);
  await first.webSocketMessage(ws, del);
  await first.webSocketMessage(ws, phase);
  const again = new ApsRoom(state, {});
  const before = JSON.parse(JSON.stringify(await again.loadRoomState()));
  await again.webSocketMessage(ws, log);
  await again.webSocketMessage(ws, del);
  await again.webSocketMessage(ws, phase);
  await again.webSocketMessage(ws, del.replace('del-1', 'del-2'));
  assert.deepEqual(again.roomState, before);
  assert.equal(before.projects.p1.activityLog.length, 1);
  assert.equal(ws._sent.filter((m) => m.type === 'ack').length, 8, 'every repeat is still answered');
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

// ── Restoring a backup ──

test('restore: everything put back outranks every copy an app may still hold, by version and by timestamp', () => {
  const future = Date.now() + 5e8;
  const now = room({ jobs: { j1: { id: 'j1', name: 'Wrecked', updatedAt: future }, added: { id: 'added', name: 'Added later', updatedAt: 200 } }, deletedIds: { back: Date.now() } });
  const backup = { projects: { p1: project({ jobs: { j1: { id: 'j1', name: 'Good', comments: [], updatedAt: 90 }, back: { id: 'back', name: 'Deleted later', updatedAt: 80 } }, fieldRevisions: { boardColumns: 1, fieldOptions: 0, header: 0, workflowItems: 0 } }) } };
  const state = restoredState(now, backup);
  const p = state.projects.p1;
  assert.ok(state.restoredAt > 0);
  assert.equal(p.jobs.j1.updatedAt, future + 1);
  assert.equal(p.fieldRevisions.boardColumns, 3);
  assert.deepEqual(Object.keys(p.deletedIds), ['added']);
  assert.equal(backup.projects.p1.jobs.j1.updatedAt, 90, 'the backup itself is not changed');
  // An older app pushes back what it had: edited job, unedited job, a job added after the backup.
  const pushed = applyMessage(state, { type: 'upsertProjectBatch', projectId: 'p1', msgId: 'o', jobs: [{ id: 'j1', name: 'Wrecked', updatedAt: Date.now() }, { id: 'added', name: 'Added later', updatedAt: Date.now() }], boardCards: [], calendarEvents: [] }, admin);
  assert.deepEqual(Object.values(pushed.state.projects.p1.jobs).map((j) => j.name), ['Good', 'Deleted later']);
  // A new one with the version it knew.
  const known = applyMessage(state, batch([{ id: 'j1', name: 'Wrecked again' }], { j1: future }), admin);
  assert.equal(one(known).status, 'conflict');
  assert.equal(one(known).item.name, 'Good');
  assert.equal(applyMessage(state, { type: 'setBoardColumns', projectId: 'p1', msgId: 'f', value: [], baseFieldRevision: 2, exact: true }, admin).changed, false);
  // Restoring the safety copy afterwards undoes it all again.
  const undone = restoredState(state, now);
  assert.deepEqual(Object.keys(undone.projects.p1.jobs), ['j1', 'added']);
  assert.deepEqual(Object.keys(undone.projects.p1.deletedIds), ['back']);
  assert.ok(undone.restoredAt > state.restoredAt);
});

test('restore: the mark survives a server restart and is in every snapshot', async () => {
  const state = makeFakeState();
  const first = new ApsRoom(state, {});
  const put = (r, name) => r.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify({ projects: { p1: project({ header: { title: name } }) } }) }));
  await put(first, 'one');
  await put(first, 'two');
  const again = new ApsRoom(state, {});
  const ws = makeFakeWs({});
  await again.welcome(ws, admin);
  const snapshot = ws._sent.find((m) => m.type === 'snapshot');
  assert.ok(snapshot.restore > 0);
  assert.equal(snapshot.restore, (await first.loadRoomState()).restoredAt);
});

// ── Deletes carry the version of what was deleted ──

const del = (extra) => ({ type: 'deleteFromMap', projectId: 'p1', mapKey: 'jobs', id: 'j1', msgId: 'd', base: 100, restore: 0, also: [{ kind: 'boardCards', id: 'c1', base: 50 }], ...extra });

test('a delete of the current version takes the job and its cards together; the same delete again does nothing', () => {
  const r = applyMessage(room(), del(), admin);
  assert.deepEqual([Object.keys(r.state.projects.p1.jobs), Object.keys(r.state.projects.p1.boardCards)], [[], []]);
  assert.deepEqual(Object.keys(r.state.projects.p1.deletedIds).sort(), ['c1', 'j1']);
  assert.equal(r.state.projects.p1.recentMsgIds, undefined, 'its version is its memory');
  const again = applyMessage(r.state, del(), admin);
  assert.deepEqual([again.changed, again.ack.msgId, again.ack.items], [false, 'd', undefined]);
});

test('a delete of something changed since keeps all of it and sends it back', () => {
  const cases = [
    del({ base: 99 }), del({ also: [{ kind: 'boardCards', id: 'c1', base: 49 }] }), del({ base: null }), del({ also: [] }), del({ restore: 5 }),
  ];
  for (const msg of cases) {
    const r = applyMessage(room(), msg, admin);
    assert.equal(r.changed, false, JSON.stringify(msg));
    assert.deepEqual(r.ack.items.map((i) => [i.kind, i.status, i.item.id]), [['jobs', 'conflict', 'j1'], ['boardCards', 'conflict', 'c1']], JSON.stringify(msg));
  }
  const phase = applyMessage(room({ boardCards: { c1: { id: 'c1', jobId: 'j1', phaseId: 'ph', updatedAt: 50 } } }), { type: 'recordTombstone', projectId: 'p1', id: 'ph', jobId: 'j1', base: 99, restore: 0, also: [{ kind: 'boardCards', id: 'c1', base: 50 }], msgId: 'q' }, admin);
  assert.deepEqual([phase.changed, phase.ack.items.map((i) => i.status)], [false, ['conflict', 'conflict']]);
});

test('a deleted phase goes with its card and leaves the job alone', () => {
  const state = room({ boardCards: { c1: { id: 'c1', jobId: 'j1', phaseId: 'ph', updatedAt: 50 }, c2: { id: 'c2', jobId: 'j1', phaseId: 'other', updatedAt: 7 } } });
  const r = applyMessage(state, { type: 'recordTombstone', projectId: 'p1', id: 'ph', jobId: 'j1', base: 100, restore: 0, also: [{ kind: 'boardCards', id: 'c1', base: 50 }], msgId: 'q' }, admin);
  assert.deepEqual([Object.keys(r.state.projects.p1.jobs), Object.keys(r.state.projects.p1.boardCards), Object.keys(r.state.projects.p1.deletedIds).sort()], [['j1'], ['c2'], ['c1', 'ph']]);
});

test('a delete from before a backup was restored removes nothing', () => {
  const state = restoredState(room(), { projects: { p1: project() } });
  const v = state.projects.p1.jobs.j1.updatedAt, c = state.projects.p1.boardCards.c1.updatedAt;
  assert.equal(applyMessage(state, del({ base: v, also: [{ kind: 'boardCards', id: 'c1', base: c }] }), admin).changed, false);
  assert.equal(applyMessage(state, del({ base: v, restore: state.restoredAt, also: [{ kind: 'boardCards', id: 'c1', base: c }] }), admin).changed, true);
});

test('a project that a restore brought back is not removed by a message from before it', () => {
  const state = restoredState(room(), { projects: { p1: project({ jobs: {}, boardCards: {} }) } });
  assert.match(applyMessage(state, { type: 'removeProject', projectId: 'p1' }, admin).error, /backup was restored/);
  assert.ok(state.projects.p1);
  assert.equal(applyMessage(state, { type: 'removeProject', projectId: 'p1', restore: state.restoredAt }, admin).changed, true);
});

test('a restore into an empty room outranks what apps still hold as well', () => {
  const state = restoredState({ projects: {} }, room(), 5000);
  assert.equal(state.restoredAt, 5000);
  assert.ok(state.projects.p1.jobs.j1.updatedAt >= 5000);
  assert.equal(one(applyMessage(state, batch([{ id: 'j1', name: 'Old edit' }], { j1: 100 }), admin)).status, 'conflict');
  assert.equal(applyMessage(state, del({ base: 100 }), admin).changed, false);
});

test('an older app connected since before a restore can\'t save over it, not even with a later clock; after reconnecting it can', async () => {
  const r = new ApsRoom(makeFakeState([]), {});
  r.roomState = room();
  const ws = makeFakeWs();
  await r.welcome(ws, { ...admin, proto: 2 });
  await r.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify({ projects: { p1: project() } }) }));
  let closed = 0;
  ws.close = (code) => { closed = code; };
  const later = JSON.stringify({ ...oldSave, jobs: [{ ...oldSave.jobs[0], updatedAt: Date.now() + 60000 }] });
  await r.webSocketMessage(ws, later);
  assert.deepEqual([closed, r.roomState.projects.p1.jobs.j1.name], [4003, 'Job 1']);
  const again = makeFakeWs();
  await r.welcome(again, { ...admin, proto: 2 });
  await r.webSocketMessage(again, later);
  assert.equal(r.roomState.projects.p1.jobs.j1.name, 'Old copy');
});

test('a project with anything in it can\'t be removed; an empty one can', () => {
  for (const kind of ['jobs', 'boardCards', 'calendarEvents']) {
    const state = room({ jobs: {}, boardCards: {}, calendarEvents: {}, [kind]: { x: { id: 'x' } } });
    const r = applyMessage(state, { type: 'removeProject', projectId: 'p1', msgId: 'r' }, admin);
    assert.match(r.error, /not removed/);
    assert.equal(r.state, state);
  }
  assert.equal(applyMessage(room({ jobs: {}, boardCards: {} }), { type: 'removeProject', projectId: 'p1' }, admin).changed, true);
});

test('an activity line sent again after 301 other ones, or after more than are remembered, is still added once', () => {
  let state = room();
  const line = (n, when) => ({ type: 'logActivity', projectId: 'p1', what: 'line ' + n, msgId: 'm-' + n, when });
  const say = (n, when) => { const r = applyMessage(state, line(n, when), admin); state = r.state; return r; };
  const start = Date.now() - 1000;
  say('first', start);
  for (let i = 0; i < 301; i++) say(i, Date.now());
  assert.equal(say('first', start).changed, false);
  for (let i = 301; i < RECENT_MSG_IDS_CAP + 5; i++) say(i, Date.now() + 1);
  assert.equal(state.projects.p1.recentMsgIds.length, RECENT_MSG_IDS_CAP);
  const late = say('first', start);
  assert.deepEqual([late.changed, late.ack.msgId], [false, 'm-first'], 'too old to tell: answered, not added');
  assert.equal(say('new', Date.now() + 1).changed, true);
  assert.ok(JSON.stringify(state.projects.p1.recentMsgIds.map((s) => s.split('.')[0] + '.m-' + '0'.repeat(36))).length < 60000);
});

// ── REFUSE_OLD_APPS ──

const oldSave = { type: 'upsertProjectBatch', projectId: 'p1', msgId: 'm9', jobs: [{ id: 'j1', name: 'Old copy', comments: [], updatedAt: Date.now() + 5 }], boardCards: [], calendarEvents: [] };

test('with REFUSE_OLD_APPS on, an older app\'s saves, renames, headers and deletes are refused without an answer', async () => {
  const old = [oldSave, { type: 'upsertJob', projectId: 'p1', job: { id: 'j1' } }, { type: 'renameProject', projectId: 'p1', name: 'Old' }, { type: 'setHeader', projectId: 'p1', value: { title: 'Old' }, baseFieldRevision: 9 },
    { type: 'deleteFromMap', projectId: 'p1', mapKey: 'jobs', id: 'j1' }, { type: 'recordTombstone', projectId: 'p1', id: 'z' }];
  for (const msg of old) {
    const ws = makeFakeWs({ ...admin, proto: 2 });
    let closed = 0;
    ws.close = (code) => { closed = code; };
    const r = new ApsRoom(makeFakeState([ws]), { REFUSE_OLD_APPS: 'on' });
    r.roomState = room();
    const before = JSON.stringify(r.roomState);
    await r.webSocketMessage(ws, JSON.stringify(msg));
    assert.deepEqual([closed, ws._sent.length, JSON.stringify(r.roomState) === before], [4003, 0, true], msg.type);
  }
  for (const msg of [batch([], {}), { type: 'setHeader', exact: true }, del(), { type: 'logActivity' }]) assert.equal(needsCurrentApp(msg), false);
});

test('REFUSE_OLD_APPS: off by default; on, it turns away older apps that could save, not ones that only look, and not the connector', async () => {
  const off = new ApsRoom(makeFakeState([]), {});
  off.roomState = room();
  const ws = makeFakeWs({ ...admin, proto: 2 });
  await off.webSocketMessage(ws, JSON.stringify(oldSave));
  assert.equal(off.roomState.projects.p1.jobs.j1.name, 'Old copy');
  assert.equal(off.isRefusedApp('admin', 0), false);
  const on = new ApsRoom(makeFakeState([]), { REFUSE_OLD_APPS: 'on' });
  assert.deepEqual([on.isRefusedApp('admin', 0), on.isRefusedApp('commenter', 0), on.isRefusedApp('viewer', 0), on.isRefusedApp('admin', 3)], [true, true, false, false]);
  on.roomState = room();
  const saved = await on.applyMcpMessages({ ...admin, view: null, projectId: null }, [{ type: 'upsertJob', projectId: 'p1', job: { id: 'j1', name: 'By Claude', updatedAt: Date.now() }, expect: { projectId: 'p1', jobId: 'j1', updatedAt: 100 } }]);
  assert.equal(saved.result.ok, true);
});

// ── Projects stored before some of their parts existed ──

test('a stored project without revisions, tombstones or an activity log can be loaded and edited', async () => {
  const state = makeFakeState([]);
  await writeFullRoom(state.storage, { projects: { p1: { name: 'Old', jobs: { j1: { id: 'j1', name: 'J' } }, boardCards: {}, calendarEvents: {}, boardColumns: [{ id: 'x' }], header: {} } } });
  assert.equal((await readItemizedRoom(state.storage)).projects.p1.fieldRevisions, undefined);
  const r = new ApsRoom(state, {});
  const ws = makeFakeWs({ ...admin, proto: 2 });
  await r.webSocketMessage(ws, JSON.stringify({ type: 'setBoardColumns', projectId: 'p1', value: [{ id: 'y' }], baseFieldRevision: 0, exact: true, msgId: 'a' }));
  await r.webSocketMessage(ws, JSON.stringify(batch([{ id: 'j1', name: 'J2' }], { j1: 0 })));
  await r.webSocketMessage(ws, JSON.stringify({ type: 'logActivity', projectId: 'p1', what: 'x', msgId: 'b' }));
  assert.deepEqual(ws._sent.filter((m) => m.type === 'ack').map((m) => m.newFieldRevision || (m.items && m.items[0].status) || 'ok'), [1, 'saved', 'ok']);
});

// ── Stages follow the dates, once, on the server ──

test('cards whose dates reached another stage are moved by the shop\'s day, and only those', async () => {
  const columns = [{ id: 'design', label: 'Design' }, { id: 'cut', label: 'Cut', autoAssignChecklist: true, defaultChecklist: [{ id: 'k', text: 'Check' }] }, { id: 'hold', label: 'Hold', hideFromSchedule: true }];
  const tasks = (d) => [{ id: 't2', columnId: 'cut', start: d, finish: d }, { id: 't1', name: 'design', start: '2026-01-01', finish: '2026-01-02' }];
  const card = (id, jobId, column, more) => ({ id, jobId, phaseId: null, column, updatedAt: 5, ...more });
  // 11 in the evening on March 9th in Minnesota is already the 10th in UTC.
  const evening = Date.UTC(2026, 2, 10, 4), morning = Date.UTC(2026, 2, 10, 15);
  const p = project({
    boardColumns: columns,
    jobs: { a: { id: 'a', tasks: tasks('2026-03-10') }, b: { id: 'b', tasks: tasks('2026-03-10') }, c: { id: 'c', tasks: tasks('2026-03-10'), archived: true }, d: { id: 'd', tasks: [] },
      e: { id: 'e', phases: [{ id: 'ph', subPhases: [{ id: 's', tasks: tasks('2026-03-10') }] }] } },
    boardCards: { a: card('a', 'a', 'design'), b: card('b', 'b', 'design', { manualColumn: 'design', manualColumnUntil: morning + 1 }), c: card('c', 'c', 'design'), d: card('d', 'd', 'design'), e: { ...card('e', 'e', 'design'), phaseId: 'ph' } },
  });
  assert.equal(stageMoves('p1', p, evening), null);
  const move = stageMoves('p1', p, morning);
  assert.deepEqual(move.boardCards.map((c) => [c.id, c.column, c.columnEnteredAt, c.checklists.cut.length]), [['a', 'cut', morning, 1], ['e', 'cut', morning, 1]]);
  const r = applyMessage({ projects: { p1: p } }, move, admin);
  assert.deepEqual(r.ack.items.map((i) => i.status), ['saved', 'saved']);
  assert.equal(stageMoves('p1', r.state.projects.p1, morning), null, 'nothing left to do');
});

test('when the connector changes a job\'s dates, its card follows in the same save', async () => {
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date());
  const ws = makeFakeWs({ ...admin, proto: 2 });
  const r = new ApsRoom(makeFakeState([ws]), {});
  r.roomState = room({ boardColumns: [{ id: 'design', label: 'Design' }, { id: 'cut', label: 'Cut' }], boardCards: { c1: { id: 'c1', jobId: 'j1', phaseId: null, column: 'design', updatedAt: 50, ...onIt } } });
  const job = { id: 'j1', name: 'Job 1', comments: [], tasks: [{ id: 't', columnId: 'cut', start: day, finish: day }], updatedAt: Date.now() };
  await r.applyMcpMessages({ ...as('editor'), view: null, projectId: null }, [{ type: 'upsertJob', projectId: 'p1', job, expect: { projectId: 'p1', jobId: 'j1', updatedAt: 100 } }]);
  assert.equal(r.roomState.projects.p1.boardCards.c1.column, 'cut');
  assert.equal(ws._sent.filter((m) => m.type === 'delta').length, 1);
});

// Who gets what from the server (visibility.ts): members-only jobs and
// private calendar events, in everything the room sends or answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ApsRoom } from './room-do.ts';
import { applyMessage } from './room-state.ts';
import { writeFullRoom, readItemizedRoom } from './room-storage.ts';
import { writeHub, cleanHubJob } from './hub.ts';
import { makeFakeState, makeFakeWs } from './test-fakes.mjs';
import { projectFor } from './visibility.ts';

const who = (username, role = 'editor', extra = {}) => ({ username, displayName: username, role, assignedProjectId: null, proto: 2, sync: 3, ...extra });
const card = (n, members) => ({ id: 'c' + n, jobId: 'j' + n, phaseId: null, title: 'SECRET card ' + n, column: 'x', customFields: { members }, updatedAt: 10 });
const job = (n) => ({ id: 'j' + n, name: 'SECRET job ' + n, comments: [], order: n, updatedAt: 10 });
const event = (id, visibility, extra = {}) => ({ id, title: 'SECRET ' + id, start: '2026-10-06', visibility, visibleMembers: [], createdBy: 'boss', updatedAt: 10, ...extra });
// ed is on job 1 only, and picked for the event "some".
const room = () => ({ projects: {
  p1: {
    name: 'P1', jobs: { j1: job(1), j2: job(2) }, boardCards: { c1: card(1, ['ed']), c2: card(2, ['boss']) },
    calendarEvents: { open: event('open', 'all'), priv: event('priv', 'private'), some: event('some', 'members', { visibleMembers: ['ed'] }) },
    boardColumns: [{ id: 'x', label: 'X' }], fieldOptions: {}, workflowItems: [], deletedIds: {}, header: {}, activityLog: [], rev: 0,
    fieldRevisions: { boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 },
  },
} });
const ids = (p) => ['jobs', 'boardCards', 'calendarEvents'].map((k) => Object.keys((p && p[k]) || {}).sort().join());
const save = (items, base, more = {}) => ({
  type: 'upsertProjectBatch', projectId: 'p1', msgId: 'm' + Math.random(), jobs: [], boardCards: [], calendarEvents: [], ...items,
  base: { jobs: {}, boardCards: {}, calendarEvents: {}, ...base }, ...more,
});
const one = (r) => r.ack.items[0];
function connected(...people) {
  const sockets = people.map(makeFakeWs);
  const r = new ApsRoom(makeFakeState(sockets), {});
  r.roomState = room();
  return { r, sockets, send: (ws, msg) => r.webSocketMessage(ws, JSON.stringify(msg)), last: (ws) => ws._sent.filter((m) => m.type === 'delta').pop()?.projects.p1 };
}

test('a snapshot holds only what its person may see', async () => {
  const seen = async (person) => {
    const { r } = connected();
    const ws = makeFakeWs(null);
    await r.welcome(ws, person);
    return ids(ws._sent.find((m) => m.type === 'snapshot').projects.p1);
  };
  assert.deepEqual(await seen(who('ed')), ['j1', 'c1', 'open,some']);
  assert.deepEqual(await seen(who('new', 'viewer')), ['', '', 'open']);
  assert.deepEqual(await seen(who('boss')), ['j2', 'c2', 'open,priv']);
  assert.deepEqual(await seen(who('ad', 'admin')), ['j1,j2', 'c1,c2', 'open']);
  assert.deepEqual(await seen(who('pa', 'projectAdmin')), ['j1,j2', 'c1,c2', 'open,priv,some']);
});

test('a phase\'s card goes with its job, and only the first phase\'s card says who is on it', async () => {
  const { r } = connected();
  const p = r.roomState.projects.p1;
  p.jobs.j2.phases = [{ id: 'a' }, { id: 'b' }];
  p.boardCards = { ca: { ...card(2, ['ed']), id: 'ca', phaseId: 'a' }, cb: { ...card(2, ['boss']), id: 'cb', phaseId: 'b' } };
  const seen = async (person) => { const ws = makeFakeWs(null); await r.welcome(ws, person); return ids(ws._sent.find((m) => m.type === 'snapshot').projects.p1).slice(0, 2); };
  assert.deepEqual(await seen(who('ed')), ['j2', 'ca,cb']);
  assert.deepEqual(await seen(who('boss')), ['', '']);
});

test('someone else\'s change reaches only the people who may see it, on every kind of connection', async () => {
  const { sockets: [pa, ed, boss, ad, old], send, last } = connected(who('pa', 'projectAdmin'), who('ed'), who('boss'), who('ad', 'admin'), who('ed', 'editor', { proto: undefined, sync: 0 }));
  await send(pa, save({ jobs: [{ ...job(2), name: 'SECRET new name' }], calendarEvents: [event('priv', 'private', { title: 'SECRET moved' })] }, { jobs: { j2: 10 }, calendarEvents: { priv: 10 } }));
  assert.deepEqual(ids(last(pa)), ['j2', '', 'priv']);
  assert.deepEqual(ids(last(boss)), ['j2', '', 'priv']);
  assert.deepEqual(ids(last(ad)), ['j2', '', '']);
  assert.equal(ed._sent.length, 0, 'nothing at all, not even that something changed');
  assert.deepEqual(old._sent.map((m) => ids(m.projects.p1)), [['j1', 'c1', 'open,some']]);
});

test('added to a job: it arrives whole; taken off: it goes from their app and stays on the server, not as a delete', async () => {
  const { r, sockets: [pa, ed], send, last } = connected(who('pa', 'projectAdmin'), who('ed'));
  await writeFullRoom(r.state.storage, r.roomState);
  await send(pa, save({ boardCards: [card(2, ['boss', 'ed'])] }, { boardCards: { c2: 10 } }));
  assert.deepEqual(ids(last(ed)), ['j2', 'c2', '']);
  assert.equal(last(ed).jobs.j2.name, 'SECRET job 2');
  const v = r.roomState.projects.p1.boardCards.c2.updatedAt;
  await send(pa, save({ boardCards: [card(2, ['boss'])] }, { boardCards: { c2: v } }));
  const d = last(ed);
  assert.deepEqual([d.removedIds, d.hidden, d.deletedIds], [{ jobs: ['j2'], boardCards: ['c2'] }, { jobs: ['j2'], boardCards: ['c2'] }, undefined]);
  assert.doesNotMatch(JSON.stringify(d), /SECRET|boss/);
  const stored = (await readItemizedRoom(r.state.storage)).projects.p1;
  assert.deepEqual([Object.keys(stored.boardCards).includes('c2'), r.roomState.projects.p1.jobs.j2.name, r.roomState.projects.p1.deletedIds], [true, 'SECRET job 2', {}]);
});

test('an event made private goes from the others and comes back when it is shared; a real delete still says so', async () => {
  const { r, sockets: [boss, ed], send, last } = connected(who('boss'), who('ed'));
  await send(boss, save({ calendarEvents: [event('open', 'private')] }, { calendarEvents: { open: 10 } }));
  assert.deepEqual([last(ed).removedIds, last(ed).hidden], [{ calendarEvents: ['open'] }, { calendarEvents: ['open'] }]);
  assert.doesNotMatch(JSON.stringify(ed._sent), /SECRET/);
  await send(boss, save({ calendarEvents: [event('open', 'members', { visibleMembers: ['ed', 'boss'] })] }, { calendarEvents: { open: r.roomState.projects.p1.calendarEvents.open.updatedAt } }));
  assert.deepEqual(ids(last(ed)), ['', '', 'open']);
  await send(boss, { type: 'deleteFromMap', projectId: 'p1', mapKey: 'calendarEvents', id: 'open', msgId: 'd', base: r.roomState.projects.p1.calendarEvents.open.updatedAt, restore: 0, also: [] });
  assert.deepEqual([last(ed).removedIds, last(ed).hidden], [{ calendarEvents: ['open'] }, undefined]);
  assert.ok(last(ed).deletedIds.open);
});

test('saving or deleting something you can\'t see changes nothing and says nothing about it', () => {
  const ed = who('ed');
  const tries = [
    save({ jobs: [{ id: 'j2', name: 'Mine now' }] }, { jobs: { j2: 10 } }),
    save({ jobs: [{ id: 'j2', name: 'Mine now' }] }, { jobs: { j2: 3 } }),
    save({ jobs: [{ id: 'j2' }] }, { jobs: { j2: null } }),
    save({ boardCards: [card(2, ['ed'])] }, { boardCards: { c2: 10 } }),
    save({ boardCards: [{ id: 'fresh', jobId: 'j2', customFields: { members: ['ed'] } }] }, { boardCards: { fresh: null } }),
    save({ boardCards: [{ ...card(1, ['ed']), jobId: 'j2' }] }, { boardCards: { c1: 10 } }),
    save({ calendarEvents: [event('priv', 'all', { title: 'x' })] }, { calendarEvents: { priv: 10 } }),
    // older apps: whole items by timestamp
    { ...save({ jobs: [{ id: 'j2', name: 'Mine now', updatedAt: Date.now() }], calendarEvents: [{ id: 'priv', title: 'x', updatedAt: Date.now() }] }), base: undefined },
    { type: 'upsertJob', projectId: 'p1', msgId: 'a', job: { id: 'j2', name: 'Mine now', updatedAt: Date.now() } },
    { type: 'upsertCard', projectId: 'p1', msgId: 'b', card: { ...card(2, ['ed']), updatedAt: Date.now() } },
    { type: 'upsertCalendarEvent', projectId: 'p1', msgId: 'c', event: { ...event('priv', 'all'), title: 'x', updatedAt: Date.now() } },
    { type: 'deleteFromMap', projectId: 'p1', mapKey: 'calendarEvents', id: 'priv', msgId: 'd', base: 10, restore: 0, also: [] },
    { type: 'deleteFromMap', projectId: 'p1', mapKey: 'calendarEvents', id: 'priv', msgId: 'e' },
    { type: 'recordTombstone', projectId: 'p1', id: 'priv', msgId: 'f' },
    { type: 'recordTombstone', projectId: 'p1', id: 'ph', jobId: 'j2', msgId: 'g', base: 10, restore: 0, also: [{ kind: 'boardCards', id: 'c2', base: 10 }] },
  ];
  for (const msg of tries) {
    const state = room();
    const r = applyMessage(state, msg, ed);
    const what = JSON.stringify(msg);
    assert.equal(r.changed, false, what);
    assert.deepEqual(r.state.projects.p1.jobs.j2, job(2), what);
    const answer = JSON.stringify(r.ack || r.error);
    assert.doesNotMatch(answer.replace('SECRET card 1', ''), /SECRET|boss/, what);
  }
});

test('making a private event, taking yourself off a job, and an event for others only all still save', async () => {
  const mine = applyMessage(room(), save({ calendarEvents: [event('n', 'private', { createdBy: 'ad' })] }, { calendarEvents: { n: null } }), who('ad', 'admin'));
  assert.deepEqual([one(mine).status, one(mine).hidden], ['saved', undefined]);
  const own = applyMessage(room(), save({ calendarEvents: [event('some', 'private', { createdBy: 'ed' })] }, { calendarEvents: { some: 10 } }), who('ed'));
  assert.deepEqual([one(own).status, one(own).hidden], ['saved', undefined]);
  const { r, sockets: [ed], send, last } = connected(who('ed'));
  await send(ed, save({ boardCards: [card(1, [])] }, { boardCards: { c1: 10 } }));
  assert.deepEqual([ed._sent[0].items[0].status, ed._sent[0].items[0].hidden], ['saved', true]);
  assert.deepEqual(last(ed).hidden, { jobs: ['j1'], boardCards: ['c1'] });
  assert.deepEqual(r.roomState.projects.p1.boardCards.c1.customFields.members, []);
  const others = applyMessage(room(), save({ calendarEvents: [event('o', 'members', { createdBy: 'ad', visibleMembers: ['boss'] })] }, { calendarEvents: { o: null } }), who('ad', 'admin'));
  assert.deepEqual([one(others).status, one(others).hidden, Object.keys(others.state.projects.p1.calendarEvents).includes('o')], ['saved', true, true]);
});

test('activity: only project admins and admins get it, and a line that names an event only while the event is open to all', async () => {
  const { r, sockets: [boss, ed, ad, pa], send } = connected(who('boss'), who('ed'), who('ad', 'admin'), who('pa', 'projectAdmin'));
  await send(boss, { type: 'logActivity', projectId: 'p1', msgId: 'a', what: 'updated calendar event "SECRET priv"', eventId: 'priv' });
  await send(boss, { type: 'logActivity', projectId: 'p1', msgId: 'b', what: 'renamed a job' });
  await send(boss, { type: 'deleteFromMap', projectId: 'p1', mapKey: 'calendarEvents', id: 'priv', msgId: 'c' });
  const lines = (ws) => { const d = ws._sent.filter((m) => m.type === 'delta' && m.projects.p1.activityLog).pop(); return d ? d.projects.p1.activityLog.map((e) => Object.keys(e).sort().join() + ' ' + e.what) : null; };
  assert.deepEqual(lines(ad), ['what,when,who renamed a job']);
  assert.deepEqual(lines(pa), ['what,when,who renamed a job']);
  assert.deepEqual([lines(ed), lines(boss)], [null, null]);
  assert.doesNotMatch(JSON.stringify(ad._sent.concat(ed._sent)), /SECRET/);
  // One everybody can see: named, also after it is deleted, but not once it is private.
  const named = async (id, what) => { await send(boss, { type: 'logActivity', projectId: 'p1', msgId: what, what: what + ' calendar event "SECRET ' + id + '"', eventId: id }); return lines(ad); };
  assert.equal((await named('open', 'updated')).length, 2);
  await send(boss, save({ calendarEvents: [event('open', 'private')] }, { calendarEvents: { open: 10 } }));
  assert.deepEqual([lines(ad).length, lines(pa).length], [1, 1]);
  await send(boss, save({ calendarEvents: [event('open', 'all')] }, { calendarEvents: { open: r.roomState.projects.p1.calendarEvents.open.updatedAt } }));
  await send(boss, { type: 'deleteFromMap', projectId: 'p1', mapKey: 'calendarEvents', id: 'open', msgId: 'z' });
  assert.equal(lines(ad).length, 2);
  await send(boss, { type: 'logActivity', projectId: 'p1', msgId: 'y', what: 'renamed a board' });
  assert.equal(lines(ad).length, 3);
});

test('the Built page lists only the assigned project of a restricted account', async () => {
  const state = makeFakeState([]);
  const two = room();
  two.projects.p2 = JSON.parse(JSON.stringify(two.projects.p1));
  for (const [pid, po] of [['p1', '2632'], ['p2', '2633']]) { two.projects[pid].boardColumns[0].label = 'Panel'; two.projects[pid].boardCards.c1.customFields.poNumber = 'APS' + po; }
  await writeFullRoom(state.storage, two);
  await writeHub(state.storage, { scannedAt: 'x', source: 'test' }, ['2632', '2633'].map((po) => cleanHubJob({
    id: '2026/B/' + po, po, name: 'J' + po, customer: 'B', year: 2026, folder: 'Jobs/2026/B/' + po, building: '', stacking: [], built: [], deliveries: [], vertex: [], bunkOrganizer: [],
    design: [{ file: 'H3Ext.ehx', folder: 'VX', floor: '3', part: 'Ext', date: '2026-12-01', panels: 1, feet: 12, walls: [['3E-1', 144]] }],
  })), 1);
  const r = new ApsRoom(state, {});
  const list = async (user) => (await (await r.fetch(new Request('https://room/internal/built', { method: 'POST', body: JSON.stringify({ action: 'jobs', user }) }))).json()).jobs.map((j) => j.projectId);
  assert.deepEqual(await list(who('ed')), ['p1', 'p2']);
  assert.deepEqual(await list(who('ed', 'editor', { assignedProjectId: 'p2' })), ['p2']);
});

test('a name stored with capitals, as it was once typed at sign-in, is still that person, and no one else', () => {
  const p = room().projects.p1;
  p.boardCards.c1.customFields.members = ['Ed'];
  p.calendarEvents.mine = event('mine', 'private', { createdBy: 'Ed' });
  p.calendarEvents.some.visibleMembers = ['ED '];
  p.calendarEvents.lost = event('lost', 'private', { createdBy: '' });
  assert.deepEqual(ids(projectFor(p, who('ed'))), ['j1', 'c1', 'mine,open,some']);
  assert.deepEqual(ids(projectFor(p, who('eddy'))), ['', '', 'open']);
  assert.deepEqual(ids(projectFor(p, who('boss', 'admin'))), ['j1,j2', 'c1,c2', 'open,priv']);
});

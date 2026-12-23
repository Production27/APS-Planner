// Removing an attachment never takes a file another card uses, and nothing is
// gone for good for 60 days (attachment-files.ts), against the real room object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { ApsRoom } from './room-do.ts';
import { blankProject } from './room-state.ts';
import { tendTrash, findOrphans, weeklyOrphanCount, CLEANUP_STATUS_KEY } from './attachment-files.ts';
import { signRoomToken } from './room-token.ts';
import { makeFakeState, makeFakeR2 } from './test-fakes.mjs';

const DAY = 86400e3;
const id = (n) => String(n).padStart(8, '0') + '-1111-4111-8111-111111111111';
const file = (n) => 'attachments/' + id(n) + '.pdf';
const card = (cid, ...n) => ({ id: cid, attachments: n.map((x) => ({ name: 'Plan.pdf', key: file(x) })) });

async function setup(projects) {
  const kv = new Map([['ann', 'admin', null], ['ed', 'editor', 'p1']].map(([username, role, assignedProjectId]) => ['user:' + username, JSON.stringify({ username, displayName: username, role, assignedProjectId, passwordHash: 'x' })]));
  const env = { ROOM_TOKEN_SECRET: 's', BACKUP_BUCKET: makeFakeR2(), USERS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); }, list: async ({ prefix = '' } = {}) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) } };
  const room = new ApsRoom(makeFakeState([]), env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (u, i) => room.fetch(new Request(u, i)) }) };
  room.roomState = { projects };
  for (let i = 1; i <= 4; i++) env.BACKUP_BUCKET.set(file(i), 'file ' + i, { httpMetadata: { contentType: 'application/pdf' } });
  const call = async (path, body, who = 'ed') => {
    const role = who === 'ann' ? 'admin' : 'editor';
    const token = await signRoomToken('s', { username: who, displayName: who, role, assignedProjectId: null });
    return worker.fetch(new Request('https://x' + path, { method: 'POST', body: JSON.stringify({ token, ...body }) }), env, { waitUntil() {}, passThroughOnException() {} });
  };
  const open = async (key) => {
    const token = await signRoomToken('s', { username: 'ed', displayName: 'ed', role: 'editor', assignedProjectId: null });
    const res = await worker.fetch(new Request('https://x/attachments/download?key=' + encodeURIComponent(key) + '&token=' + token), env, { waitUntil() {}, passThroughOnException() {} });
    return res.status === 200 ? res.text() : res.status;
  };
  const has = (k) => env.BACKUP_BUCKET.store.has(k);
  return { env, kv, room, call, open, has, remove: async (key) => { const r = await call('/attachments/delete', { key }); assert.deepEqual([r.status, await r.json()], [200, { success: true }]); } };
}
const project = (cards, more = {}) => ({ ...blankProject('P'), boardCards: Object.fromEntries(cards.map((c) => [c.id, c])), ...more });

test('a file a duplicated job still uses is kept when it is removed from the copy, whichever arrives first', async () => {
  // the delete first: the removing card's save is still on its way
  let t = await setup({ p1: project([card('orig', 1), card('copy', 1)]) });
  await t.remove(file(1));
  t.room.roomState = { projects: { p1: project([card('orig', 1), card('copy')]) } };
  await tendTrash(t.env);
  assert.equal(await t.open(file(1)), 'file 1');
  assert.ok(t.has(file(1)));
  // the save first
  t = await setup({ p1: project([card('orig', 1), card('copy')]) });
  await t.remove(file(1));
  await tendTrash(t.env);
  assert.ok(t.has(file(1)) && !t.has('trash/' + file(1)));
});

test('the last card letting go puts the file in the trash, whichever arrives first', async () => {
  // the save first: at once
  let t = await setup({ p1: project([card('a')]) });
  await t.remove(file(1));
  assert.ok(!t.has(file(1)) && t.has('trash/' + file(1)));
  assert.equal(t.env.BACKUP_BUCKET.store.get('trash/' + file(1)).httpMetadata.contentType, 'application/pdf');
  // the delete first: once the card has let go
  t = await setup({ p1: project([card('a', 1)]) });
  await t.remove(file(1));
  assert.ok(t.has(file(1)));
  t.room.roomState = { projects: { p1: project([card('a')]) } };
  assert.equal((await tendTrash(t.env)).trashed, 1);
  assert.ok(!t.has(file(1)) && t.has('trash/' + file(1)));
});

test('uses the caller cannot see count: another project, an archived job, a card with a full link', async () => {
  const archived = { id: 'j', archived: true, attachments: [{ key: file(2) }] };
  const t = await setup({ p1: project([card('a')]), p2: project([card('b', 1), { id: 'c', text: 'https://x/attachments/download?key=' + encodeURIComponent(file(3)) }], { jobs: { j: archived } }) });
  for (const n of [1, 2, 3, 4]) await t.remove(file(n));
  assert.deepEqual([1, 2, 3, 4].map((n) => t.has(file(n))), [true, true, true, false]);
});

test('the file is kept when the room cannot be asked or the trash copy fails', async () => {
  const t = await setup({ p1: project([]) });
  t.env.BACKUP_BUCKET.putFails = (k) => k.startsWith('trash/');
  await t.remove(file(1));
  assert.ok(t.has(file(1)));
  t.env.BACKUP_BUCKET.putFails = null;
  // The room refusing, breaking, or answering nonsense about who uses the file.
  const real = t.env.APS_ROOM.get;
  for (const answer of [() => new Response('no', { status: 503 }), () => { throw new Error('room down'); }, () => new Response('<html>')]) {
    let asked = 0;
    t.env.APS_ROOM.get = () => ({ fetch: async (u, i) => { if (!u.endsWith('/internal/attachments')) return real().fetch(u, i); asked++; return answer(); } });
    await t.remove(file(1));
    assert.equal(asked, 1);
    assert.ok(t.has(file(1)) && !t.has('trash/' + file(1)));
    await assert.rejects(tendTrash(t.env));
  }
  t.env.APS_ROOM.get = real;
  await t.remove(file(1));
  assert.ok(t.has('trash/' + file(1)), 'and once it answers, it goes');
});

test('the trash keeps what a kept backup still mentions, and everything when one cannot be read', async () => {
  const t = await setup({ p1: project([]) });
  const now = Date.now(), r2 = t.env.BACKUP_BUCKET;
  await t.remove(file(1)); await t.remove(file(2));
  r2.set('backups/teamsync-2026-01-01T00:00:00.000Z.json', JSON.stringify({ version: 3, projects: { p1: { boardCards: [card('x', 1)] } } }));
  r2.set('backups/manual-broken.json', 'garbage');
  assert.equal((await tendTrash(t.env, now + 90 * DAY)).deleted, 0);
  r2.store.delete('backups/manual-broken.json');
  assert.equal((await tendTrash(t.env, now + 91 * DAY)).deleted, 1);
  assert.deepEqual([t.has('trash/' + file(1)), t.has('trash/' + file(2))], [true, false]);
  r2.store.delete('backups/teamsync-2026-01-01T00:00:00.000Z.json');
  assert.equal((await tendTrash(t.env, now + 92 * DAY)).deleted, 0, 'looked at once a week');
  assert.equal((await tendTrash(t.env, now + 98 * DAY)).deleted, 1);
});

test('undo: a file in the trash still opens, and goes back once a card uses it again, however old', async () => {
  const t = await setup({ p1: project([card('a')]) });
  await t.remove(file(1));
  assert.equal(await t.open(file(1)), 'file 1');
  t.room.roomState = { projects: { p1: project([card('a', 1)]) } };
  assert.deepEqual(await tendTrash(t.env, Date.now() + 90 * DAY), { trashed: 0, putBack: 1, deleted: 0 });
  assert.ok(t.has(file(1)) && !t.has('trash/' + file(1)));
});

test('the trash is emptied after 60 days, and an admin can take a file back before that', async () => {
  const t = await setup({ p1: project([]) });
  await t.remove(file(1)); await t.remove(file(2));
  assert.equal((await tendTrash(t.env, Date.now() + 59 * DAY)).deleted, 0);
  assert.equal((await t.call('/attachments/trash', {})).status, 403);
  assert.equal((await (await t.call('/attachments/trash', {}, 'ann')).json()).files.length, 2);
  assert.equal((await t.call('/attachments/trash', { restore: file(1) }, 'ann')).status, 200);
  assert.equal((await t.call('/attachments/trash', { restore: '../backups/x' }, 'ann')).status, 404);
  assert.ok(t.has(file(1)));
  assert.equal((await tendTrash(t.env, Date.now() + 61 * DAY)).deleted, 1);
  assert.equal(await t.open(file(2)), 404);
  assert.ok(t.has(file(1)));
});

async function oldRoom(historyDays) {
  const t = await setup({ p1: project([card('a', 1)]) });
  const now = Date.now(), r2 = t.env.BACKUP_BUCKET;
  for (const n of [1, 2, 3]) r2.set(file(n), 'x', { uploaded: new Date(now - 200 * DAY) }); // 4 is new
  const backup = (name, days, ...n) => r2.set('backups/' + name + '-' + new Date(now - days * DAY).toISOString() + '.json', JSON.stringify({ version: 3, projects: { p1: { boardCards: [card('x', ...n)] } } }), { uploaded: new Date(now - days * DAY) });
  backup('teamsync', historyDays); backup('teamsync', 1); backup('manual', 100, 2);
  return { ...t, now };
}

test('unused files: only the ones no card, no kept backup and no recent upload could need', async () => {
  const t = await oldRoom(70);
  assert.deepEqual((await findOrphans(t.env, t.now)).map((o) => o.key), [file(3)]);
  await weeklyOrphanCount(t.env, t.now);
  assert.deepEqual(JSON.parse(t.kv.get(CLEANUP_STATUS_KEY)), { at: t.now, ready: true, unused: 1, bytes: 1, moved: 0 });
  assert.ok(t.has(file(3)), 'counted, not touched');
  t.env.ATTACHMENT_CLEANUP = 'on';
  await weeklyOrphanCount(t.env, t.now + DAY);
  assert.ok(t.has(file(3)), 'once a week');
  await weeklyOrphanCount(t.env, t.now + 7 * DAY);
  assert.ok(!t.has(file(3)) && t.has('trash/' + file(3)), 'moved to the trash, not deleted');
});

test('unused files: no answer at all when the backups do not reach back far enough or one cannot be read', async () => {
  assert.equal(await findOrphans((await oldRoom(30)).env), null);
  const t = await oldRoom(70);
  t.env.BACKUP_BUCKET.set('backups/teamsync-broken.json', 'garbage');
  assert.equal(await findOrphans(t.env, t.now), null);
});

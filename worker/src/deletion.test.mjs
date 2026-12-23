// Scheduled "delete all our data" (compliance.ts). Run with:
//   node --test worker/src/deletion.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  handleDeletionSchedule, handleDeletionCancel, handleDeletionStatus, runDueDeletion,
  DELETION_KV_KEY, DELETION_DELAY_MS, DELETION_CONFIRM_PHRASE, DELETION_TIMING
} from './compliance.ts';
import { AUDIT_PREFIX } from './audit.ts';
import { blankProject } from './room-state.ts';
import { hashPasswordPBKDF2, resolveIdentityFromToken } from './users.ts';
import { signRoomToken } from './room-token.ts';
import { ApsRoom } from './room-do.ts';
import { handleAttachmentUpload } from './attachments.ts';
import worker from './index.ts';
import { makeFakeState, makeFakeWs, makeFakeR2 } from './test-fakes.mjs';

DELETION_TIMING.waitMs = 0;

async function user(username, role, password) {
  const salt = '00112233445566778899aabbccddeeff';
  return { username, displayName: username, role, assignedProjectId: null, salt, passwordHash: await hashPasswordPBKDF2(password, salt), createdAt: 1 };
}

async function makeEnv() {
  const kv = new Map();
  for (const u of [await user('boss', 'admin', 'boss-password'), await user('second', 'admin', 'second-password'), await user('eddie', 'editor', 'eddie-password')]) {
    kv.set('user:' + u.username, JSON.stringify(u));
  }
  kv.set('authfail:someone', '2');
  const r2 = new Map([['backups/teamsync-1.json', 'b1'], ['backups/teamsync-2.json', 'b2'], ['attachments/x.pdf', 'x'], ['other/keep.txt', 'k'],
    ...['backups-shop/a.json', 'backups-audit/2026-12-01.json', 'backups-accounts/latest.json', 'trash/attachments/y.pdf', 'sawfiles/1', 'bunk-organizer/saved_jobs/x.json'].map((k) => [k, 'x'])]);
  const state = makeFakeState([]);
  const p = blankProject('Advanced');
  p.jobs = { j1: { id: 'j1', name: 'Smith House' } };
  await state.storage.put({ 'p|p1|j|j1': { id: 'j1' }, meta: { v: 2 } });
  let backupsRun = 0;
  const env = {
    ROOM_TOKEN_SECRET: 'test-secret',
    USERS_KV: {
      async get(k) { return kv.has(k) ? kv.get(k) : null; },
      async put(k, v) { kv.set(k, v); },
      async delete(k) { kv.delete(k); },
      async list({ prefix, cursor } = {}) {
        const keys = [...kv.keys()].filter((k) => !prefix || k.startsWith(prefix)).sort();
        const start = cursor ? Number(cursor) : 0;
        const page = keys.slice(start, start + 2); // small pages, to exercise the cursor
        const done = start + 2 >= keys.length;
        return { keys: page.map((name) => ({ name })), list_complete: done, cursor: done ? undefined : String(start + 2) };
      },
    },
    BACKUP_BUCKET: {
      async list({ prefix = '', limit = 1000 } = {}) {
        const objects = [...r2.keys()].filter((k) => k.startsWith(prefix)).slice(0, limit).map((key) => ({ key, size: 1, uploaded: new Date(0) }));
        return { objects, truncated: false };
      },
      async delete(keys) { (Array.isArray(keys) ? keys : [keys]).forEach((k) => r2.delete(k)); },
      async put(k, v) { r2.set(k, v); if (k.startsWith('backups/')) backupsRun++; },
    },
    APS_ROOM: { idFromName: (n) => ({ n }), get: ({ n }) => ({ fetch: (url, init) => (n === 'aps-claude-mail' ? env._mail : env._room).fetch(new Request(url, init)) }) },
    ACCOUNTS_BUCKET: makeFakeR2({ 'backups-accounts/latest.json': 'x', 'anything else': 'x' }),
    _kv: kv, _r2: r2, _state: state, get _backupsRun() { return backupsRun; },
  };
  const room = new ApsRoom(state, env), mail = new ApsRoom(makeFakeState([]), env);
  room.roomState = { projects: { p1: p } };
  env._room = room;
  env._mail = mail;
  return env;
}
const tokenFor = (username, role) => signRoomToken('test-secret', { username, displayName: username, role, assignedProjectId: null });
const req = (body) => ({ json: async () => body, headers: new Headers({ 'CF-Connecting-IP': '192.0.2.5' }) });
const auditActions = (env) => [...env._state._store].filter(([k]) => k.startsWith(AUDIT_PREFIX)).map(([, v]) => v.action);
async function schedule(env, over) {
  return handleDeletionSchedule(req(Object.assign({ token: await tokenFor('boss', 'admin'), password: 'boss-password', confirm: DELETION_CONFIRM_PHRASE }, over || {})), env, {});
}

test('scheduling is refused for non-admins, a wrong phrase, or a wrong password, and then nothing is scheduled', async () => {
  const env = await makeEnv();
  assert.equal((await handleDeletionSchedule(req({ token: await tokenFor('eddie', 'editor'), password: 'eddie-password', confirm: DELETION_CONFIRM_PHRASE }), env, {})).status, 403);
  assert.equal((await schedule(env, { confirm: 'delete all data' })).status, 400);
  assert.equal((await schedule(env, { password: 'wrong' })).status, 403);
  assert.equal(env._kv.has(DELETION_KV_KEY), false);
});

test('scheduling sets the date 7 days out on the server, is audited, and a second request does not move the date', async () => {
  const env = await makeEnv();
  const before = Date.now();
  const res = await schedule(env);
  assert.equal(res.status, 200);
  const { scheduled } = await res.json();
  assert.equal(scheduled.requestedBy, 'boss');
  assert.ok(scheduled.executeAt >= before + DELETION_DELAY_MS && scheduled.executeAt <= Date.now() + DELETION_DELAY_MS);
  assert.ok(auditActions(env).includes('Scheduled deletion of all company data'));
  const again = await (await schedule(env)).json();
  assert.equal(again.scheduled.executeAt, scheduled.executeAt);
});

test('every signed-in user can see a pending deletion; signed-out callers cannot', async () => {
  const env = await makeEnv();
  await schedule(env);
  const seen = await (await handleDeletionStatus(req({ token: await tokenFor('eddie', 'editor') }), env, {})).json();
  assert.equal(seen.scheduled.requestedBy, 'boss');
  assert.equal((await handleDeletionStatus(req({}), env, {})).status, 401);
});

test('any admin can cancel (audited); non-admins cannot', async () => {
  const env = await makeEnv();
  await schedule(env);
  assert.equal((await handleDeletionCancel(req({ token: await tokenFor('eddie', 'editor') }), env, {})).status, 403);
  assert.equal(env._kv.has(DELETION_KV_KEY), true);
  assert.equal((await handleDeletionCancel(req({ token: await tokenFor('second', 'admin') }), env, {})).status, 200);
  assert.equal(env._kv.has(DELETION_KV_KEY), false);
  assert.ok(auditActions(env).includes('Cancelled deletion of all company data'));
});

test('nothing is deleted when no deletion is scheduled, or before its date', async () => {
  const env = await makeEnv();
  assert.equal(await runDueDeletion(env), false);
  await schedule(env);
  assert.equal(await runDueDeletion(env, Date.now() + DELETION_DELAY_MS - 60000), false);
  assert.equal(env._r2.size, 10);
  assert.ok(env._kv.has('user:boss'));
  assert.ok(env._state._store.has('p|p1|j|j1'));
});

test('once due, everything is deleted: project data, audit trail, backups, attachments, accounts; one final audit entry remains', async () => {
  const ws = makeFakeWs({ username: 'eddie', role: 'editor', proto: 2 });
  const env = await makeEnv();
  env._state.getWebSockets = () => [ws];
  await schedule(env);
  assert.equal(await runDueDeletion(env, Date.now() + DELETION_DELAY_MS + 1000), true);
  assert.deepEqual([...env._r2.keys()], ['other/keep.txt'], 'backups and attachments gone');
  assert.equal(env._kv.size, 0, 'accounts, lockout counters and the schedule itself gone');
  assert.equal(env.ACCOUNTS_BUCKET.store.size, 0);
  const left = [...env._state._store];
  assert.deepEqual(left.map(([k]) => k.startsWith(AUDIT_PREFIX) ? 'audit' : k), ['audit', 'wiped-at'], 'only the final audit entry remains in room storage, and when it happened');
  assert.equal(left[0][1].action, 'Deleted all company data');
  assert.equal(left[0][1].user, 'boss');
  assert.equal(ws._closed.code, 4002, 'connected users are disconnected');
  const reloaded = await env._room.loadRoomState();
  assert.deepEqual(Object.keys(reloaded.projects).length, 0, 'the room starts empty');
});

test('a deletion that fails half-way stays scheduled and finishes on the next run; the mailbox is wiped too', async () => {
  const env = await makeEnv();
  await schedule(env);
  const due = Date.now() + DELETION_DELAY_MS + 1000;
  const wiped = [], inner = env.APS_ROOM.get;
  env.APS_ROOM.get = (id) => ({ fetch: (url, init) => { if (url.endsWith('/wipe')) wiped.push(id.n); return inner(id).fetch(url, init); } });
  const del = env.USERS_KV.delete;
  let left = 3;
  env.USERS_KV.delete = async (k) => { if (!left--) throw new Error('KV down'); return del(k); };
  await assert.rejects(runDueDeletion(env, due));
  assert.ok(env._kv.has(DELETION_KV_KEY));
  env.USERS_KV.delete = del;
  assert.equal(await runDueDeletion(env, due), true);
  assert.equal(env._kv.size, 0);
  assert.deepEqual(wiped.slice(0, 2), ['aps-production-room', 'aps-claude-mail']);
});

// What an app older than sync version 3 sends, and today's.
const OLD_BATCH = { type: 'upsertProjectBatch', projectId: 'p1', msgId: 'm1', name: 'Advanced', jobs: [{ id: 'j1', name: 'Smith House', updatedAt: 5 }], boardCards: [], calendarEvents: [] };
const NEW_BATCH = { ...OLD_BATCH, base: { jobs: { j1: 3 }, boardCards: {}, calendarEvents: {} } };
const due = () => Date.now() + DELETION_DELAY_MS + 1000;
const hook = (obj, name, fn) => { const real = obj[name].bind(obj); obj[name] = (...a) => fn(real, ...a); return () => { obj[name] = real; }; };

test('from the start of a deletion until it has finished, nobody gets in and nothing is written, by any way in', async () => {
  const env = await makeEnv();
  await schedule(env);
  const ctx = { waitUntil() {}, passThroughOnException() {} }, token = await tokenFor('boss', 'admin');
  const ws = makeFakeWs({ username: 'eddie', role: 'editor', proto: 2 });
  let tried = 0;
  // In the middle of it, once the room has been emptied:
  const unhook = hook(env.BACKUP_BUCKET, 'delete', async (real, keys) => {
    if (!tried++) {
      const ask = (path, init) => worker.fetch(new Request('https://x' + path, init), { ...env, USERS_KV: Object.create(env.USERS_KV) }, ctx); // another copy of the Worker
      for (const path of ['/auth', '/account/me', '/attachments/upload', '/hub/saw', '/trigger-backup', '/report-error', '/bo/open', '/data/delete/cancel']) {
        assert.equal((await ask(path, { method: 'POST', body: JSON.stringify({ token }) })).status, 503, path);
      }
      assert.equal((await ask('/bo/s/abc/')).status, 503);
      // One that hasn't heard yet still gets nothing from the room itself.
      for (const path of ['/internal/export', '/internal/account', '/internal/audit', '/internal/mcp-apply', '/internal/hub-put']) {
        assert.equal((await env._room.fetch(new Request('https://internal' + path, { method: 'POST', body: '{}' }))).status, 503, path);
      }
      assert.equal((await env._room.fetch(new Request('https://internal/room?token=' + token, { headers: { Upgrade: 'websocket' } }))).status, 503);
      await env._room.webSocketMessage(ws, JSON.stringify({ type: 'upsertJob', projectId: 'p1', job: { id: 'late' } }));
      assert.equal(ws._closed.code, 4002);
      for (const msg of [OLD_BATCH, NEW_BATCH, { ...NEW_BATCH, create: true }]) {
        const late = makeFakeWs({ username: 'boss', role: 'admin', proto: 2 });
        await env._room.webSocketMessage(late, JSON.stringify(msg));
        assert.deepEqual([late._closed.code, late._sent], [4002, []], 'no answer, so nobody takes it for saved');
      }
      let refused = '';
      await worker.email({ setReject: (m) => { refused = m; } }, env, ctx);
      assert.ok(refused);
    }
    return real(keys);
  });
  assert.equal(await runDueDeletion(env, due()), true);
  unhook();
  assert.ok(tried);
  assert.equal(env._state._store.size, 2, 'only the final audit entry and when it happened');
  // Open again for whoever starts over.
  assert.equal((await env._room.fetch(new Request('https://internal/internal/export'))).status, 200);
});

test('something written behind its back is found by the last look, and goes too', async () => {
  const env = await makeEnv();
  await schedule(env);
  let late = 0;
  hook(env.USERS_KV, 'delete', async (real, k) => { if (!late++) { env._r2.set('bunk-organizer/saved_jobs/late.json', 'x'); env.ACCOUNTS_BUCKET.set('late', 'x'); env._mail.state._store.set('mail|late', {}); } return real(k); });
  assert.equal(await runDueDeletion(env, due()), true);
  assert.deepEqual([...env._r2.keys()], ['other/keep.txt']);
  assert.deepEqual([env.ACCOUNTS_BUCKET.store.size, env._mail.state._store.size, env._kv.size], [0, 0, 0]);
});

test('a store that will not empty: the schedule stays, TeamSync stays closed after a restart, and the next run finishes', async () => {
  const env = await makeEnv();
  await schedule(env);
  const unhook = hook(env.USERS_KV, 'delete', async (real, k) => { if (k !== 'user:eddie') return real(k); });
  await assert.rejects(runDueDeletion(env, due()), /still something in: accounts and settings/);
  assert.ok(JSON.parse(env._kv.get(DELETION_KV_KEY)).startedAt);
  const restarted = new ApsRoom(env._state, env);
  assert.equal((await restarted.fetch(new Request('https://internal/internal/export'))).status, 503);
  assert.equal((await handleDeletionCancel(req({ token: await tokenFor('second', 'admin') }), env, {})).status, 503, 'too late to cancel');
  unhook();
  assert.equal(await runDueDeletion(env, due()), true);
  assert.equal(env._kv.size, 0);
});

// Cancels while the scheduled job is just reading the request, whichever way
// round the two then happen (a room object may make the cancellation wait).
function cancelDuringStart(env) {
  let answer = null;
  const unhook = hook(env.USERS_KV, 'get', async (real, k) => {
    const v = await real(k);
    if (k === DELETION_KV_KEY && !answer) {
      answer = tokenFor('second', 'admin').then((token) => handleDeletionCancel(req({ token }), env, {}));
      await Promise.race([answer, new Promise((r) => setTimeout(r, 50))]);
    }
    return v;
  });
  return async () => { unhook(); return answer; };
}
test('cancelled at the very moment it starts: either nothing is deleted, or the admin is told it has started', async () => {
  const env = await makeEnv();
  await schedule(env);
  const cancelled = cancelDuringStart(env);
  const ran = await runDueDeletion(env, due());
  const res = await cancelled();
  if (res.status === 200) assert.ok(!ran && env._kv.has('user:boss') && env._state._store.has('p|p1|j|j1'), 'told it was cancelled, and it ran');
  else assert.match((await res.json()).error, /has started/);
  assert.notEqual(ran, res.status === 200);
});

test('a cancelled deletion never runs, not even when KV would not let go of it; what is left in KV goes on the next run', async () => {
  const env = await makeEnv();
  await schedule(env);
  const unhook = hook(env.USERS_KV, 'delete', async (real, k) => { if (k === DELETION_KV_KEY) throw new Error('KV down'); return real(k); });
  assert.equal((await handleDeletionCancel(req({ token: await tokenFor('second', 'admin') }), env, {})).status, 200);
  unhook();
  assert.ok(env._kv.has(DELETION_KV_KEY));
  assert.equal(await runDueDeletion(env, due()), false);
  assert.ok(env._kv.has('user:boss') && env._state._store.has('p|p1|j|j1'));
  assert.equal(env._kv.has(DELETION_KV_KEY), false);
});

test('a request that makes no sense deletes and closes nothing, and is taken away', async () => {
  const at = Date.now() - DELETION_DELAY_MS;
  for (const bad of ['{', '5', { executeAt: 0 }, { executeAt: 0, startedAt: 1 }, { requestedBy: 'boss', requestedAt: 0, executeAt: 0, startedAt: 1 }, { requestedAt: at, executeAt: at + DELETION_DELAY_MS },
    { requestedBy: 'boss', requestedAt: at, executeAt: at + 1 }, { requestedBy: 'boss', requestedAt: at, executeAt: at + DELETION_DELAY_MS, startedAt: 'yes' }]) {
    const env = await makeEnv(), text = typeof bad === 'string' ? bad : JSON.stringify(bad);
    env._kv.set(DELETION_KV_KEY, text);
    assert.notEqual((await worker.fetch(new Request('https://x/account/me', { method: 'POST', body: '{}' }), env, { waitUntil() {}, passThroughOnException() {} })).status, 503, text);
    assert.equal(await runDueDeletion(env), false, text);
    assert.ok(env._kv.has('user:boss') && env._state._store.has('p|p1|j|j1'), text);
    assert.equal(env._kv.has(DELETION_KV_KEY), false, text);
  }
});

test('a room and mailbox left closed with no deletion to finish open again on the next scheduled run', async () => {
  const env = await makeEnv();
  for (const o of [env._room, env._mail]) await o.fetch(new Request('https://internal/internal/wipe?step=close', { method: 'POST', body: '{"id":"gone"}' }));
  assert.equal((await env._room.fetch(new Request('https://internal/internal/export'))).status, 503);
  await worker.scheduled({}, env, { waitUntil() {} }).catch(() => {});
  for (const o of [env._room, env._mail]) assert.equal((await o.fetch(new Request('https://internal/internal/export'))).status, 200);
  assert.ok(env._state._store.has('p|p1|j|j1'));
});

test('a start that cannot be stored leaves TeamSync open, and the next run does it', async () => {
  const env = await makeEnv();
  await schedule(env);
  const unhook = hook(env._state.storage, 'put', async (real, k, v) => { if (k === 'closed-for-deletion') throw new Error('storage'); return real(k, v); });
  await runDueDeletion(env, due()).catch(() => {});
  unhook();
  assert.equal((await env._room.fetch(new Request('https://internal/internal/export'))).status, 200);
  assert.ok(env._kv.has('user:boss'));
  assert.equal(await runDueDeletion(env, due()), true);
});

test('with the version before this one, which only knows KV: its request runs when due and can be cancelled, and its cancellation counts', async () => {
  const at = Date.now() - DELETION_DELAY_MS, old = JSON.stringify({ requestedBy: 'boss', requestedAt: at, executeAt: at + DELETION_DELAY_MS });
  let env = await makeEnv();
  env._kv.set(DELETION_KV_KEY, old);
  assert.equal((await (await handleDeletionStatus(req({ token: await tokenFor('eddie', 'editor') }), env, {})).json()).scheduled.requestedBy, 'boss');
  assert.equal(await runDueDeletion(env), true);
  env = await makeEnv();
  env._kv.set(DELETION_KV_KEY, old);
  assert.equal((await handleDeletionCancel(req({ token: await tokenFor('second', 'admin') }), env, {})).status, 200);
  assert.equal(await runDueDeletion(env), false);
  assert.ok(env._kv.has('user:boss'));
  // Ours, cancelled there: it takes the record out of KV and tells nobody.
  await schedule(env);
  env._kv.delete(DELETION_KV_KEY);
  const now = Date.now;
  Date.now = () => now() + DELETION_DELAY_MS + 1000;
  try { assert.equal(await runDueDeletion(env), false); } finally { Date.now = now; }
  assert.ok(env._kv.has('user:boss'));
});

test('a file that finishes uploading after the deletion does not stay', async () => {
  const env = await makeEnv();
  await schedule(env);
  const put = env.BACKUP_BUCKET.put;
  env.BACKUP_BUCKET.put = async (k, v) => { env.BACKUP_BUCKET.put = put; await runDueDeletion(env, due()); return put(k, v); };
  const res = await handleAttachmentUpload(new Request('https://x/attachments/upload?name=a.pdf', { method: 'POST', body: 'x', headers: { 'X-Aps-Token': await tokenFor('boss', 'admin') } }), env, {}, new URL('https://x/attachments/upload?name=a.pdf'));
  assert.equal(res.status, 503);
  assert.deepEqual([...env._r2.keys()], ['other/keep.txt']);
});

test('the scheduled job runs a due deletion instead of that run\'s backup, and backs up normally otherwise', async () => {
  const env = await makeEnv();
  await worker.scheduled({}, env, { waitUntil() {} });
  assert.equal(env._backupsRun, 1, 'no deletion pending: normal backup');
  await schedule(env);
  const realNow = Date.now;
  Date.now = () => realNow() + DELETION_DELAY_MS + 1000;
  try { await worker.scheduled({}, env, { waitUntil() {} }); } finally { Date.now = realNow; }
  assert.equal(env._backupsRun, 1, 'no backup written on the deletion run');
  assert.equal(env._kv.size, 0);
});

test('after a deletion, nothing an app held from before it can fill the room again; an app that started clean can', async () => {
  const env = await makeEnv();
  await schedule(env);
  assert.equal(await runDueDeletion(env, due()), true);
  const room = new ApsRoom(env._state, env); // restarted since
  const send = async (wiped, msg, r = room) => {
    const ws = makeFakeWs({ username: 'boss', displayName: 'boss', role: 'admin', assignedProjectId: null, proto: 2, wiped });
    await r.webSocketMessage(ws, JSON.stringify(msg));
    return ws._sent.find((m) => m.type !== 'presence' && m.type !== 'delta') || null;
  };
  const wipedAt = env._state._store.get('wiped-at');
  const old = [OLD_BATCH, NEW_BATCH, { ...NEW_BATCH, create: true }, { type: 'upsertJob', projectId: 'p1', msgId: 'm2', job: { id: 'j1', name: 'Smith House' } },
    { type: 'setHeader', projectId: 'p1', msgId: 'm3', value: { title: 'Advanced' }, baseFieldRevision: 0 }, { type: 'renameProject', projectId: 'p1', msgId: 'm4', name: 'Advanced' },
    { type: 'logActivity', projectId: 'p1', msgId: 'm5', who: 'boss', what: 'x', when: 1 }];
  for (const wiped of [undefined, 0, wipedAt - 1]) for (const msg of old) {
    const answer = await send(wiped, msg);
    assert.equal(answer && answer.type, 'error', msg.type);
    assert.equal(answer.msgId, msg.msgId);
    assert.match(answer.message, /deleted.*Reload/);
  }
  assert.deepEqual(Object.keys((await room.loadRoomState()).projects), []);
  // Every app is told, so it can start clean.
  const joined = makeFakeWs({});
  await room.welcome(joined, { username: 'boss', displayName: 'boss', role: 'admin', assignedProjectId: null, view: null, projectId: null });
  assert.equal(joined._sent[0].wiped, wipedAt);
  assert.equal((await send(wipedAt, { ...NEW_BATCH, base: { jobs: {}, boardCards: {}, calendarEvents: {} }, create: true })).type, 'ack');
  assert.deepEqual(Object.keys((await room.loadRoomState()).projects), ['p1']);
});

test('a room that was never emptied says nothing about it and takes changes from every app', async () => {
  const env = await makeEnv();
  await schedule(env);
  assert.equal((await handleDeletionCancel(req({ token: await tokenFor('second', 'admin') }), env, {})).status, 200);
  assert.equal(await runDueDeletion(env, due()), false, 'cancelled');
  const ws = makeFakeWs({});
  await env._room.welcome(ws, { username: 'boss', displayName: 'boss', role: 'admin', assignedProjectId: null, view: null, projectId: null });
  assert.equal('wiped' in ws._sent[0], false);
  await env._room.webSocketMessage(ws, JSON.stringify({ ...OLD_BATCH, jobs: [{ id: 'j9', name: 'New', updatedAt: 5 }] }));
  assert.ok(ws._sent.some((m) => m.type === 'ack'));
});

test('a sign-in from before the deletion does not count for an account made again under the same name', async () => {
  const env = await makeEnv();
  await schedule(env);
  const before = await tokenFor('boss', 'admin');
  assert.equal(await runDueDeletion(env, due()), true);
  await new Promise((r) => setTimeout(r, 5));
  env._kv.set('user:boss', JSON.stringify({ ...await user('boss', 'admin', 'new-password'), createdAt: Date.now() }));
  assert.equal(await resolveIdentityFromToken(env, before), null);
  assert.equal((await env._room.fetch(new Request('https://internal/room?token=' + before, { headers: { Upgrade: 'websocket' } }))).status, 401);
  assert.equal((await resolveIdentityFromToken(env, await tokenFor('boss', 'admin'))).username, 'boss');
});

// Account changes (accounts.ts): one at a time, on the newest copy, only the
// named fields, with KV allowed to be behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from './accounts.ts';
import { ApsRoom } from './room-do.ts';
import { handleUsersUpdate, handleUsersRemove, handleUsersList, handleUsersResetPassword } from './users-admin.ts';
import { handleAccountMe } from './account.ts';
import { handleMfaSetup, handleMfaEnable } from './mfa-handlers.ts';
import { handleAuth } from './auth.ts';
import { totpCode } from './mfa.ts';
import { hashPasswordPBKDF2, genSaltHex } from './users.ts';
import { signRoomToken } from './room-token.ts';
import { makeFakeStorage, makeFakeState, makeFakeWs } from './test-fakes.mjs';

const person = (username, role = 'editor', more = {}) => ({ username, displayName: username, role, assignedProjectId: null, passwordHash: 'h1', salt: 's', createdAt: 1, ...more });

// A KV that can serve an old copy (freeze) and refuse writes (down).
function makeKV(users = []) {
  const live = new Map(users.map((u) => ['user:' + u.username, JSON.stringify(u)]));
  const old = new Map();
  return {
    live, down: false,
    freeze(key) { old.set(key, live.get(key) ?? null); },
    thaw() { old.clear(); },
    async get(k) { return old.has(k) ? old.get(k) : (live.get(k) ?? null); },
    async put(k, v) { if (this.down) throw new Error('KV down'); live.set(k, String(v)); },
    async delete(k) { if (this.down) throw new Error('KV down'); live.delete(k); },
    async list({ prefix }) { return { keys: [...live.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}
const setup = (users) => { const kv = makeKV(users); return { kv, store: new AccountStore(makeFakeStorage().storage, kv) }; };
const change = (username, set, more = {}) => ({ op: 'change', username, set, ...more });
const saved = (kv, name) => JSON.parse(kv.live.get('user:' + name));

test('a change made on a stale KV copy does not undo a demotion or a password reset', async () => {
  const { kv, store } = setup([person('ann', 'admin'), person('bob', 'admin')]);
  kv.freeze('user:bob');
  await store.run(change('bob', { role: 'viewer' }));
  await store.run(change('bob', { passwordHash: 'h2', tokensValidAfter: 500 }));
  // KV still answers with the admin record here.
  await store.run(change('bob', { calFeedToken: 'feed' }));
  const bob = saved(kv, 'bob');
  assert.equal(bob.role, 'viewer');
  assert.equal(bob.passwordHash, 'h2');
  assert.equal(bob.tokensValidAfter, 500);
  assert.equal(bob.calFeedToken, 'feed');
  assert.equal((await store.current('bob')).user.role, 'viewer');
});

test('changes sent together all land', async () => {
  const { kv, store } = setup([person('ann', 'admin'), person('bob')]);
  await Promise.all([store.run(change('bob', { role: 'viewer' })), store.run(change('bob', { displayName: 'Bobby' })), store.run(change('bob', { calFeedToken: 't' }))]);
  const bob = saved(kv, 'bob');
  assert.deepEqual([bob.role, bob.displayName, bob.calFeedToken], ['viewer', 'Bobby', 't']);
});

test('a forced sign-out is never moved back', async () => {
  const { kv, store } = setup([person('bob', 'editor', { tokensValidAfter: 900 })]);
  await store.run(change('bob', { tokensValidAfter: 100 }));
  assert.equal(saved(kv, 'bob').tokensValidAfter, 900);
});

test('two admins demoting each other at once: one stays admin', async () => {
  const { kv, store } = setup([person('ann', 'admin'), person('bob', 'admin')]);
  const r = await Promise.all([
    store.run(change('bob', { role: 'viewer' }, { actor: 'ann' })),
    store.run(change('ann', { role: 'viewer' }, { actor: 'bob' })),
  ]);
  assert.deepEqual(r.map((x) => x.ok), [true, false]);
  assert.equal(r[1].problem, 'not-admin');
  assert.equal(saved(kv, 'ann').role, 'admin');
});

test('the last admin cannot be demoted or removed', async () => {
  const { store } = setup([person('ann', 'admin'), person('bob')]);
  assert.equal((await store.run(change('ann', { role: 'viewer' }))).problem, 'last-admin');
  assert.equal((await store.run({ op: 'remove', username: 'ann' })).problem, 'last-admin');
});

test('a demoted admin whose KV copy still says admin cannot promote themselves', async () => {
  const kv = makeKV([person('ann', 'admin'), person('bob', 'admin')]);
  const env = { USERS_KV: kv, ROOM_TOKEN_SECRET: 'x'.repeat(40) };
  const room = new ApsRoom(makeFakeState(), env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (u, i) => room.fetch(new Request(u, i)) }) };
  const token = await signRoomToken(env.ROOM_TOKEN_SECRET, { username: 'bob', displayName: 'bob', role: 'admin', assignedProjectId: null });
  kv.freeze('user:bob');
  await room.accounts.run(change('bob', { role: 'viewer' }));
  const res = await handleUsersUpdate(new Request('https://x/users/update', { method: 'POST', body: JSON.stringify({ token, targetUsername: 'bob', newRole: 'admin' }) }), env, {});
  assert.equal(res.status, 403);
  assert.equal(saved(kv, 'bob').role, 'viewer');
});

test('a two-step code or recovery code works once, even sent twice at the same moment', async () => {
  const mfa = { secret: 'enc', enabledAt: 1, lastStep: 10, recovery: ['r1', 'r2'] };
  const { kv, store } = setup([person('bob', 'editor', { mfa })]);
  const code = { op: 'spendCode', username: 'bob', mfaSecret: 'enc', step: 11 };
  assert.deepEqual((await Promise.all([store.run(code), store.run(code)])).map((r) => r.ok), [true, false]);
  const rec = { op: 'spendCode', username: 'bob', mfaSecret: 'enc', recovery: 'r1' };
  assert.deepEqual((await Promise.all([store.run(rec), store.run(rec)])).map((r) => r.ok), [true, false]);
  assert.deepEqual(saved(kv, 'bob').mfa.recovery, ['r2']);
});

test('a self-service password change loses to a reset that landed first', async () => {
  const { store } = setup([person('bob')]);
  await store.run(change('bob', { passwordHash: 'reset' }));
  assert.equal((await store.run(change('bob', { passwordHash: 'mine' }, { expect: { passwordHash: 'h1' } }))).problem, 'changed');
});

test('a change written by the previous version of the Worker is taken over', async () => {
  const { kv, store } = setup([person('bob')]);
  await store.run(change('bob', { displayName: 'B' }));
  kv.live.set('user:bob', JSON.stringify({ ...saved(kv, 'bob'), role: 'viewer' })); // reads whole, writes whole: same counter
  await store.run(change('bob', { displayName: 'C' }));
  assert.equal(saved(kv, 'bob').role, 'viewer');
  assert.equal(saved(kv, 'bob').displayName, 'C');
});

test('a KV record put back by the recovery script counts, though it has no counter', async () => {
  const { kv, store } = setup([person('ann', 'admin'), person('bob')]);
  await store.run({ op: 'remove', username: 'bob' });
  kv.live.set('user:bob', JSON.stringify(person('bob')));
  assert.equal((await store.current('bob')).user, null); // just an old copy, as far as anyone can tell
  kv.live.set('user:bob', JSON.stringify(person('bob', 'editor', { acctRestored: Date.now() + 5 })));
  assert.equal((await store.current('bob')).user.username, 'bob');
});

test('KV refusing a write: the change has happened, and KV gets it when it can', async () => {
  const kv = makeKV([person('bob')]), waits = [];
  const store = new AccountStore(makeFakeStorage().storage, kv, (ms) => waits.push(ms));
  kv.down = true;
  const r = await store.run(change('bob', { role: 'viewer' }));
  assert.deepEqual([r.ok, r.user.role], [true, 'viewer']);
  assert.equal(saved(kv, 'bob').role, 'editor');
  assert.equal((await store.current('bob')).user.role, 'viewer');
  assert.equal((await store.run({ op: 'flush' })).ok, false);
  assert.ok(waits.length === 2 && waits[0] <= 2000 && waits[1] > waits[0], 'asked to be woken, less often each time: ' + waits);
  kv.down = false;
  assert.equal((await store.run({ op: 'flush' })).ok, true);
  assert.equal(saved(kv, 'bob').role, 'viewer');
});

test('an address that is not in KV yet already signs in, and its old one no longer does', async () => {
  const { kv, store } = setup([person('bob', 'editor', { email: 'old@x.co', emailConfirmed: true })]);
  kv.live.set('email:old@x.co', 'bob');
  kv.down = true;
  await store.run(change('bob', {}, { email: { address: 'new@x.co', confirmed: true } }));
  assert.equal((await store.byEmail('NEW@x.co')).username, 'bob');
  assert.equal(await store.byEmail('old@x.co'), null);
  kv.down = false;
  await store.run({ op: 'flush' });
  assert.deepEqual([kv.live.get('email:new@x.co'), kv.live.has('email:old@x.co')], ['bob', false]);
});

// ---- A rollback: the previous Worker changes KV by itself, then we are back ----
// It reads a whole record, changes it and writes it all back, counter included.
const oldWorker = (kv, name, set) => kv.live.set('user:' + name, JSON.stringify({ ...saved(kv, name), ...set }));
const LATER = 60 * 60 * 1000;
async function later(ms, fn) { const now = Date.now; Date.now = () => now() + ms; try { return await fn(); } finally { Date.now = now; } }

test('rollback with nothing waiting: what the old Worker did counts, whenever we are back', async () => {
  for (const after of [0, LATER]) {
    const { kv, store } = setup([person('ann', 'admin'), person('bob'), person('cat'), person('dan')]);
    for (const n of ['bob', 'cat', 'dan']) await store.run(change(n, { displayName: n + '!' }));
    await store.run({ op: 'remove', username: 'dan' });
    oldWorker(kv, 'bob', { role: 'viewer' });
    kv.live.delete('user:cat');
    kv.live.set('user:dan', JSON.stringify(person('dan', 'viewer', { createdAt: Date.now() + 5 }))); // added again
    await later(after, async () => {
      assert.equal((await store.current('bob')).user.role, 'viewer');
      assert.equal((await store.current('cat')).user, null);
      assert.equal((await store.current('dan')).user.role, 'viewer');
      assert.equal((await store.run(change('cat', { role: 'admin' }))).problem, 'missing', 'not brought back by a change');
      await store.run(change('bob', { isLead: true }));
      assert.deepEqual([saved(kv, 'bob').role, saved(kv, 'bob').isLead, saved(kv, 'bob').displayName], ['viewer', true, 'bob!']);
    });
  }
});

test('pending + rollback + redeploy: what the old Worker did is kept, and so is ours where it did not touch it', async () => {
  const mfa = { secret: 'enc', enabledAt: 1, lastStep: 10, recovery: ['r1'] };
  const { kv, store } = setup([person('ann', 'admin'), person('bob', 'admin'), person('cat'), person('dan'), person('eve', 'editor', { mfa }), person('fay', 'editor', { mfa })]);
  for (const n of ['bob', 'cat']) await store.run(change(n, { isLead: true })); // these have been through us before, the others never
  kv.down = true;
  await store.run(change('bob', { role: 'viewer', displayName: 'Ours' }));
  await store.run(change('cat', { role: 'projectAdmin' }));
  await store.run(change('dan', { displayName: 'Ours' }));
  await store.run({ op: 'remove', username: 'eve' });
  await store.run(change('fay', {}, { recovery: ['n1', 'n2'] }));
  kv.down = false;
  // Rolled back before any of it reached KV:
  oldWorker(kv, 'bob', { passwordHash: 'reset', salt: 's2', tokensValidAfter: Date.now() + 5, displayName: 'Theirs' });
  kv.live.delete('user:cat');
  oldWorker(kv, 'eve', { mfa: { ...mfa, lastStep: 20 } });       // she signed in
  oldWorker(kv, 'fay', { mfa: { ...mfa, lastStep: 20 } });
  // Deployed again: a new object over the same storage, whose alarm sends what waits.
  const again = new AccountStore(store.storage, kv);
  assert.equal((await again.run({ op: 'flush' })).ok, true);
  const bob = saved(kv, 'bob');
  assert.deepEqual([bob.passwordHash, bob.salt, bob.displayName, bob.role], ['reset', 's2', 'Theirs', 'viewer'], 'their reset and name, our demotion');
  assert.equal(kv.live.has('user:cat'), false, 'deleted there: stays deleted');
  assert.equal(saved(kv, 'dan').displayName, 'Ours');
  assert.equal(kv.live.has('user:eve'), false, 'signing in does not undo a removal');
  assert.deepEqual([saved(kv, 'fay').mfa.recovery, saved(kv, 'fay').mfa.lastStep], [['n1', 'n2'], 20]);
  assert.equal((await again.current('cat')).user, null);
});

test('pending + rollback: an address given to someone else there is not taken back', async () => {
  const { kv, store } = setup([person('bob'), person('cat')]);
  kv.down = true;
  await store.run(change('bob', {}, { email: { address: 'shop@x.co', confirmed: true } }));
  kv.down = false;
  oldWorker(kv, 'cat', { email: 'shop@x.co', emailConfirmed: true });
  kv.live.set('email:shop@x.co', 'cat');
  oldWorker(kv, 'bob', { isLead: true });
  await store.run({ op: 'flush' });
  assert.equal(kv.live.get('email:shop@x.co'), 'cat');
  assert.deepEqual([saved(kv, 'bob').email, saved(kv, 'bob').isLead], [undefined, true]);
});

// ---- Through the endpoints, KV refusing every write ----
async function liveRoom(users) {
  const kv = makeKV(users), state = makeFakeState();
  const env = { USERS_KV: kv, ROOM_TOKEN_SECRET: 'x'.repeat(40) };
  const room = new ApsRoom(state, env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (u, i) => room.fetch(new Request(u, i)) }) };
  const post = async (handler, who, body) => {
    const token = await signRoomToken(env.ROOM_TOKEN_SECRET, { username: who, displayName: who, role: 'admin', assignedProjectId: null });
    const res = await handler(new Request('https://x/', { method: 'POST', body: JSON.stringify({ token, ...body }) }), env, {});
    return { status: res.status, data: await res.json() };
  };
  const actions = () => [...state._store].filter(([k]) => k.startsWith('audit|')).map(([, v]) => v.action);
  return { kv, state, env, room, post, actions };
}

test('a demotion or removal while KV is down disconnects the person, is recorded, and reaches KV by the alarm', async () => {
  const t = await liveRoom([person('ann', 'admin'), person('bob', 'admin'), person('cat')]);
  const bob = makeFakeWs({ username: 'bob', role: 'admin' }), cat = makeFakeWs({ username: 'cat', role: 'editor' });
  t.state.getWebSockets = () => [bob, cat];
  t.kv.down = true;
  assert.deepEqual(await t.post(handleUsersUpdate, 'ann', { targetUsername: 'bob', newRole: 'viewer', newAssignedProjectId: null }), { status: 200, data: { success: true } });
  assert.deepEqual(await t.post(handleUsersRemove, 'ann', { targetUsername: 'cat' }), { status: 200, data: { success: true } });
  assert.deepEqual([bob._closed.code, cat._closed.code], [4001, 4001]);
  assert.deepEqual(t.actions(), ['Changed user account', 'Removed user account']);
  assert.equal((await t.post(handleUsersList, 'bob', {})).status, 403);
  assert.equal((await t.post(handleAccountMe, 'cat', {})).status, 401, 'also where any account will do');
  assert.ok(t.state.storage.alarm > Date.now());
  t.kv.down = false;
  await t.room.alarm();
  assert.equal(saved(t.kv, 'bob').role, 'viewer');
  assert.equal(t.kv.live.has('user:cat'), false);
});

test('two-step turned on while KV is down shows the recovery codes, and sign-in asks for it', async () => {
  const salt = genSaltHex();
  const t = await liveRoom([person('bob', 'editor', { salt, passwordHash: await hashPasswordPBKDF2('pw-bob-1', salt) })]);
  t.kv.down = true;
  const { data: setupData } = await t.post(handleMfaSetup, 'bob', { password: 'pw-bob-1' });
  const on = await t.post(handleMfaEnable, 'bob', { code: await totpCode(setupData.secret, Math.floor(Date.now() / 30000)) });
  assert.equal(on.status, 200);
  assert.ok(on.data.recoveryCodes.length >= 8);
  const signIn = await (await handleAuth(new Request('https://x/auth', { method: 'POST', body: JSON.stringify({ username: 'bob', password: 'pw-bob-1' }) }), t.env, {})).json();
  assert.equal(signIn.mfaRequired, true);
});

test('a new object sends what an earlier one left waiting, from its first request on', async () => {
  const t = await liveRoom([person('bob')]);
  t.kv.down = true;
  await t.room.accounts.run(change('bob', { role: 'viewer' }));
  await t.state.storage.deleteAlarm();
  const next = new ApsRoom(t.state, t.env);
  await next.accounts.run({ op: 'get', username: 'bob' });
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(t.state.storage.alarm);
});

test('a failed note that KV has it, or a lost answer: still reported as done, the person disconnected', async () => {
  for (const kind of ['note', 'answer']) {
    const t = await liveRoom([person('ann', 'admin'), person('bob', 'admin')]);
    const bob = makeFakeWs({ username: 'bob', role: 'admin' });
    t.state.getWebSockets = () => [bob];
    const put = t.state.storage.put.bind(t.state.storage), get = t.env.APS_ROOM.get;
    let lost = 0;
    if (kind === 'note') t.state.storage.put = async (e, v) => { if (e['acct|bob'] && !e['acct|bob'].pending) throw new Error('storage'); return put(e, v); };
    else t.env.APS_ROOM.get = () => ({ fetch: async (u, i) => { const r = await get().fetch(u, i); if (/"op":"change"/.test(i && i.body) && !lost++) throw new Error('lost'); return r; } });
    assert.equal((await t.post(handleUsersUpdate, 'ann', { targetUsername: 'bob', newRole: 'viewer', newAssignedProjectId: null })).status, 200, kind);
    assert.equal(bob._closed && bob._closed.code, 4001, kind);
    assert.deepEqual(t.actions(), ['Changed user account']);
    assert.equal((await t.room.accounts.current('bob')).user.role, 'viewer');
  }
});

test('an odd date on an account locks nobody out, and a forced sign-out still works on it', async () => {
  const salt = genSaltHex(), passwordHash = await hashPasswordPBKDF2('pw-ann-12', salt), now = Date.now();
  for (const odd of [undefined, null, 'x', '2024-05-01T00:00:00Z', String(now), Math.floor(now / 1000), now * 1000, now + 15 * 60e3, 1e300]) {
    const t = await liveRoom([person('ann', 'admin', { salt, passwordHash, createdAt: odd, tokensValidAfter: odd }), person('bob', 'admin')]);
    const { token } = await (await handleAuth(new Request('https://x/auth', { method: 'POST', body: JSON.stringify({ username: 'ann', password: 'pw-ann-12' }) }), t.env, {})).json();
    const list = () => handleUsersList(new Request('https://x/', { method: 'POST', body: JSON.stringify({ token }) }), t.env, {});
    assert.equal((await list()).status, 200, String(odd));
    await new Promise((r) => setTimeout(r, 3));
    assert.equal((await t.post(handleUsersResetPassword, 'bob', { targetUsername: 'ann', newPassword: 'another-1' })).status, 200);
    assert.equal((await list()).status, 401, 'signed out: ' + odd);
  }
});

test('pending + rollback: nothing of the old account passes to one made again under the same name', async () => {
  const { kv, store } = setup([person('ann', 'admin'), person('bob', 'viewer')]);
  kv.down = true;
  await store.run(change('bob', { role: 'admin', isLead: true }));
  kv.down = false;
  kv.live.set('user:bob', JSON.stringify(person('bob', 'viewer', { createdAt: Date.now() + 5, passwordHash: 'new' })));
  await store.run({ op: 'flush' });
  assert.deepEqual([saved(kv, 'bob').role, saved(kv, 'bob').isLead, saved(kv, 'bob').passwordHash], ['viewer', undefined, 'new']);
});

test('a change waiting for KV is not sent while KV cannot be read: it may hold something newer', async () => {
  const { kv, store } = setup([person('bob', 'viewer')]);
  kv.down = true;
  await store.run(change('bob', { isLead: true }));
  kv.down = false;
  oldWorker(kv, 'bob', { displayName: 'Theirs' });
  const get = kv.get;
  kv.get = async () => { throw new Error('KV read'); };
  assert.equal((await store.run({ op: 'flush' })).ok, false);
  await store.run(change('bob', { role: 'editor' }));
  assert.equal(saved(kv, 'bob').displayName, 'Theirs');
  assert.deepEqual((await store.run({ op: 'waiting' })).waiting, ['bob']);
  kv.get = get;
  await store.run({ op: 'flush' });
  assert.deepEqual([saved(kv, 'bob').displayName, saved(kv, 'bob').isLead, saved(kv, 'bob').role], ['Theirs', true, 'editor']);
});

test('while the room cannot say who is an admin, signing in works but admin actions are refused', async () => {
  const salt = genSaltHex();
  const t = await liveRoom([person('ann', 'admin', { salt, passwordHash: await hashPasswordPBKDF2('pw-ann-12', salt) })]);
  t.env.APS_ROOM.get = () => ({ fetch: async () => { throw new Error('room down'); } });
  assert.equal((await handleAuth(new Request('https://x/auth', { method: 'POST', body: JSON.stringify({ username: 'ann', password: 'pw-ann-12' }) }), t.env, {})).status, 200);
  assert.equal((await t.post(handleAccountMe, 'ann', {})).status, 200);
  const res = await t.post(handleUsersList, 'ann', {});
  assert.equal(res.status, 503);
  assert.match(res.data.error, /Try again/);
});

test('a confirmed email moves from an account that only typed it in', async () => {
  const { kv, store } = setup([person('ann'), person('bob', 'editor', { email: 'a@x.co', emailConfirmed: false })]);
  kv.live.set('email:a@x.co', 'bob');
  const r = await store.run(change('ann', {}, { email: { address: 'A@x.co', confirmed: true } }));
  assert.equal(r.ok, true);
  assert.equal(saved(kv, 'ann').email, 'a@x.co');
  assert.equal(saved(kv, 'bob').email, undefined);
  assert.equal(kv.live.get('email:a@x.co'), 'ann');
  assert.equal((await store.run(change('bob', {}, { email: { address: 'a@x.co', confirmed: true } }))).problem, 'email');
});

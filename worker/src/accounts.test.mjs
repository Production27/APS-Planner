// Account changes (accounts.ts): one at a time, on the newest copy, only the
// named fields, with KV allowed to be behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AccountStore } from './accounts.ts';
import { ApsRoom } from './room-do.ts';
import { handleUsersUpdate } from './users-admin.ts';
import { signRoomToken } from './room-token.ts';
import { makeFakeStorage, makeFakeState } from './test-fakes.mjs';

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
const setup = (users) => { const kv = makeKV(users); return { kv, store: new AccountStore(makeFakeStorage().storage, kv, 0) }; };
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

test('KV refusing a write: reported, still counts here, and is sent later', async () => {
  const { kv, store } = setup([person('bob')]);
  kv.down = true;
  assert.equal((await store.run(change('bob', { role: 'viewer' }))).problem, 'unsaved');
  assert.equal(saved(kv, 'bob').role, 'editor');
  assert.equal((await store.current('bob')).user.role, 'viewer');
  assert.equal((await store.run({ op: 'flush' })).ok, false);
  kv.down = false;
  assert.equal((await store.run({ op: 'flush' })).ok, true);
  assert.equal(saved(kv, 'bob').role, 'viewer');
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

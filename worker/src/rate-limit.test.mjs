import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import worker from './index.ts';
import { tooMany, personAllowed, addressKey } from './rate-limit.ts';
import { handleReportError, REPORT_MAX_BYTES } from './errors.ts';
import { handleUsersAdd, handleUsersResetPassword } from './users-admin.ts';
import { hashPasswordPBKDF2 } from './users.ts';
import { signRoomToken } from './room-token.ts';

// Counts like the binding: `limit` calls per key.
const limiter = (limit) => { const n = new Map(); return { n, async limit({ key }) { n.set(key, (n.get(key) || 0) + 1); return { success: n.get(key) <= limit }; } }; };
const req = (path, method = 'POST', body = '{}', ip = '1.2.3.4') => new Request('https://x' + path, { method, headers: ip ? { 'CF-Connecting-IP': ip } : {}, body: method === 'GET' ? undefined : body });
const ctx = { waitUntil() {}, passThroughOnException() {} };
const kvOf = (entries = {}) => { const m = new Map(Object.entries(entries)); return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); }, delete: async (k) => { m.delete(k); }, list: async () => ({ keys: [], list_complete: true }) }; };

test('each open path is limited per address, on its own count, and others are not', async () => {
  const env = { RL_ADDRESS: limiter(2) };
  for (const [path, method] of [['/auth', 'POST'], ['/auth/mfa', 'POST'], ['/report-error', 'POST'], ['/register', 'POST'], ['/sso/google/start', 'GET']]) {
    assert.equal(await tooMany(req(path, method), env), null);
    assert.equal(await tooMany(req(path, method), env), null);
    const res = await tooMany(req(path, method), env);
    assert.equal(res.status, 429, path);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal(await tooMany(req(path, method, '{}', '5.6.7.8'), env), null, 'another address');
  }
  for (let i = 0; i < 9; i++) assert.equal(await tooMany(req('/users/list'), env), null);
  assert.ok(await tooMany(req('/'), env), 'the older address of /auth counts with it');
});

test('without the binding, without an address, or when the check fails, everything is allowed', async () => {
  const broken = { limit: async () => { throw new Error('down'); } };
  for (const env of [{}, { RL_ADDRESS: broken, RL_PERSON: broken }]) {
    assert.equal(await tooMany(req('/auth'), env), null);
    assert.equal(await personAllowed(env, req('/auth'), 'ann'), true);
  }
  assert.equal(await tooMany(req('/auth', 'POST', '{}', ''), { RL_ADDRESS: limiter(0) }), null);
});

test('the whole shop signing in at once from one address gets in; one name tried over and over does not', async () => {
  // the limits as they are deployed
  const conf = readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
  const of = (name) => Number(new RegExp('"' + name + '"[^}]*"limit": (\\d+)').exec(conf)[1]);
  const people = {};
  for (let i = 0; i < 40; i++) people['user:p' + i] = JSON.stringify({ username: 'p' + i, displayName: 'P', role: 'editor', salt: 's', passwordHash: await hashPasswordPBKDF2('right', 's') });
  const env = { ROOM_TOKEN_SECRET: 's', USERS_KV: kvOf(people), RL_ADDRESS: limiter(of('RL_ADDRESS')), RL_PERSON: limiter(of('RL_PERSON')) };
  for (let i = 0; i < 40; i++) assert.equal((await worker.fetch(req('/auth', 'POST', JSON.stringify({ username: 'p' + i, password: 'right' })), env, ctx)).status, 200);
  let last;
  for (let i = 0; i < 16; i++) last = await worker.fetch(req('/auth', 'POST', JSON.stringify({ username: 'p1', password: 'right' })), env, ctx);
  assert.equal(last.status, 429);
  assert.match((await last.json()).error, /Too many attempts/);
  assert.equal((await worker.fetch(req('/auth', 'POST', JSON.stringify({ username: 'p2', password: 'right' })), env, ctx)).status, 200, 'nobody else is held up');
});

test('one IPv6 network counts as one address', () => {
  assert.equal(addressKey('2001:db8:0:1:aaaa::1'), addressKey('2001:0db8:0000:0001:bbbb:cccc:dddd:eeee'));
  assert.notEqual(addressKey('2001:db8:0:1::1'), addressKey('2001:db8:0:2::1'));
  assert.equal(addressKey('::1'), '0:0:0:0');
  assert.equal(addressKey('1.2.3.4'), '1.2.3.4');
});

test('an oversized error report is refused, stated or not, and nothing is stored', async () => {
  const env = { USERS_KV: kvOf() };
  const big = JSON.stringify({ message: 'x'.repeat(REPORT_MAX_BYTES) });
  assert.equal((await handleReportError(req('/report-error', 'POST', big), env, {})).status, 413);
  let pulled = 0;
  const endless = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(8192)); } });
  assert.equal((await handleReportError(new Request('https://x', { method: 'POST', body: endless, duplex: 'half' }), env, {})).status, 413);
  assert.ok(pulled < 10);
  assert.equal(env.USERS_KV.m.size, 0);
  assert.equal((await handleReportError(req('/report-error', 'POST', JSON.stringify({ message: 'm'.repeat(900), stack: 's'.repeat(3000) })), env, {})).status, 200);
});

test('a new password needs 8 characters; an existing shorter one still signs in', async () => {
  const env = { ROOM_TOKEN_SECRET: 's', USERS_KV: kvOf({ 'user:ann': JSON.stringify({ username: 'ann', displayName: 'A', role: 'admin', salt: 's', passwordHash: await hashPasswordPBKDF2('sixsix', 's') }) }) };
  const res = await worker.fetch(req('/auth', 'POST', JSON.stringify({ username: 'ann', password: 'sixsix' })), env, ctx);
  assert.equal(res.status, 200);
  const token = await signRoomToken('s', { username: 'ann', displayName: 'A', role: 'admin' });
  const body = (o) => new Request('https://x', { method: 'POST', body: JSON.stringify({ token, ...o }) });
  for (const [password, status] of [['sevensv', 400], ['eighteig', 200]]) {
    assert.equal((await handleUsersAdd(body({ newUsername: 'n' + status, newDisplayName: 'N', newPassword: password, newRole: 'editor' }), env, {})).status, status);
    assert.equal((await handleUsersResetPassword(body({ targetUsername: 'ann', newPassword: password, currentPassword: 'sixsix' }), env, {})).status, status);
  }
});

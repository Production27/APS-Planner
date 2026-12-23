// Bunk Organizer inside TeamSync (bunk-organizer.ts): the door checks the sign-in, gives a pass that works
// inside TeamSync's frame, and passes the page's requests on to the Bunk Organizer Worker.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { signRoomToken } from './room-token.ts';

function makeKv() {
  const m = new Map();
  return { async get(k, t) { const v = m.has(k) ? m.get(k) : null; return v !== null && t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { m.set(k, v); }, async delete(k) { m.delete(k); }, async list() { return { keys: [...m.keys()].map((name) => ({ name })), list_complete: true }; } };
}

async function setup(withBo = true) {
  const usersKv = makeKv();
  for (const [u, role] of [['karl', 'admin'], ['ed', 'editor'], ['vic', 'viewer']]) {
    await usersKv.put('user:' + u, JSON.stringify({ username: u, displayName: u, role, assignedProjectId: null, salt: 's', passwordHash: 'x', createdAt: 1 }));
  }
  const seen = [];
  const env = { USERS_KV: usersKv, ROOM_TOKEN_SECRET: 'test-secret' };
  if (withBo) {
    env.BUNK_ORGANIZER = { async fetch(req) {
      seen.push({ url: req.url, method: req.method, user: req.headers.get('x-bo-user'), cookie: req.headers.get('cookie'), auth: req.headers.get('authorization'), body: req.method === 'POST' ? await req.text() : '' });
      return new Response('<html>bo</html>', { headers: { 'Content-Type': 'text/html' } });
    } };
  }
  return { env, seen, usersKv };
}
const tokenFor = (env, username, role) => signRoomToken(env.ROOM_TOKEN_SECRET, { username, displayName: username, role, assignedProjectId: null });
const call = (env, path, init = {}) => worker.fetch(new Request('https://w' + path, init), env, { waitUntil() {} });
const open = async (env, token) => call(env, '/bo/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });

test('/bo/open: editors and above get a link; viewers, bad tokens and a switched-off Bunk Organizer do not', async () => {
  const { env } = await setup();
  let r = await open(env, await tokenFor(env, 'ed', 'editor'));
  assert.equal(r.status, 200);
  const { url } = await r.json();
  assert.match(url, /^https:\/\/w\/bo\/s\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\/$/);
  r = await open(env, await tokenFor(env, 'vic', 'viewer'));
  assert.equal(r.status, 403);
  r = await open(env, 'nope');
  assert.equal(r.status, 401);
  const off = await setup(false);
  r = await open(off.env, await tokenFor(off.env, 'karl', 'admin'));
  assert.equal(r.status, 503);
  assert.equal((await r.json()).off, true);
});

test('/bo/s/<pass>/...: passes the request on with the person, never TeamSync sign-ins; framing only by TeamSync', async () => {
  const { env, seen } = await setup();
  const { url } = await (await open(env, await tokenFor(env, 'karl', 'admin'))).json();
  const path = new URL(url).pathname;
  let r = await call(env, path + 'api/organize?x=1', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'a=b', Authorization: 'Bearer z' }, body: '{"job":"j"}' });
  assert.equal(r.status, 200);
  assert.deepEqual(seen[0], { url: 'http://bunk-organizer/api/organize?x=1', method: 'POST', user: 'karl', cookie: null, auth: null, body: '{"job":"j"}' });
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/app\.useteamsync\.com/);
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  r = await call(env, path.slice(0, -1));
  assert.equal(r.status, 302, 'no trailing slash: sent to the folder so relative links work');
  r = await call(env, path + '_store/manifest');
  assert.equal(r.status, 404, 'the storage addresses are never reachable from outside');
  r = await call(env, path + '__sync');
  assert.equal(r.status, 404, 'the copy-out check is only for the hub key');
  r = await call(env, path + 'static.js');
  assert.equal(r.headers.get('cache-control'), 'private, max-age=600');
  assert.equal(seen.length, 2);
});

test('/bo/s/: a forged, expired or other-purpose pass, or a person demoted since, is refused', async () => {
  const { env, seen, usersKv } = await setup();
  const { url } = await (await open(env, await tokenFor(env, 'ed', 'editor'))).json();
  const path = new URL(url).pathname;
  const forged = path.replace(/\.([A-Za-z0-9_-])/, '.X$1');
  assert.equal((await call(env, forged)).status, 401);
  const roomToken = await tokenFor(env, 'karl', 'admin');            // a TeamSync sign-in is not a pass
  assert.equal((await call(env, '/bo/s/' + roomToken + '/')).status, 401);
  const old = await signRoomToken('test-secret|bunk-organizer-pass', { purpose: 'bunk-organizer', username: 'ed' }, -1000);
  assert.equal((await call(env, '/bo/s/' + old + '/')).status, 401);
  await usersKv.put('user:ed', JSON.stringify({ username: 'ed', displayName: 'ed', role: 'viewer', assignedProjectId: null, salt: 's', passwordHash: 'x', createdAt: 1 }));
  assert.equal((await call(env, path)).status, 403);
  assert.equal(seen.length, 0);
});

test('/bo/probe: only with the hub key, only a few read-only addresses', async () => {
  const { env, seen } = await setup();
  env.HUB_SYNC_TOKEN = 'h'.repeat(40);
  const probe = (q, key) => call(env, '/bo/probe?path=' + q, { headers: key ? { Authorization: 'Bearer ' + key } : {} });
  assert.equal((await probe('api/recent')).status, 401);
  assert.equal((await probe('api/recent', 'x'.repeat(40))).status, 401);
  assert.equal((await probe('api/organize', 'h'.repeat(40))).status, 400);
  assert.equal((await probe('_store/manifest', 'h'.repeat(40))).status, 400);
  const r = await probe('api/recent', 'h'.repeat(40));
  assert.equal(r.status, 200);
  assert.equal(seen[0].url, 'http://bunk-organizer/api/recent');
  assert.equal(seen[0].method, 'GET');
  await probe('__sync-full', 'h'.repeat(40));
  assert.equal(seen[1].url, 'http://bunk-organizer/__sync?full=1');
});

test('/bo/s/: a pass from before a forced sign-out is refused', async () => {
  const { env, usersKv } = await setup();
  const { url } = await (await open(env, await tokenFor(env, 'ed', 'editor'))).json();
  assert.equal((await call(env, new URL(url).pathname)).status, 200);
  await new Promise((r) => setTimeout(r, 3));
  await usersKv.put('user:ed', JSON.stringify({ ...JSON.parse(await usersKv.get('user:ed')), tokensValidAfter: Date.now() }));
  assert.equal((await call(env, new URL(url).pathname)).status, 401);
});

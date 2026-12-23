// Who is here, sent only when it changes; and maintenance mode told to open apps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApsRoom } from './room-do.ts';
import { handleSetMaintenanceStatus } from './maintenance.ts';
import { signRoomToken } from './room-token.ts';
import { makeFakeState, makeFakeWs } from './test-fakes.mjs';

const beat = (view = 'board') => JSON.stringify({ type: 'setPresence', view, projectId: 'p1', sessionId: 's1' });
const setup = () => {
  const a = makeFakeWs({ username: 'ann', displayName: 'Ann' }), b = makeFakeWs({ username: 'bob', displayName: 'Bob', lastSeen: Date.now(), sessionId: 's2' });
  const state = makeFakeState([a, b]);
  return { a, b, state, room: new ApsRoom(state, {}) };
};

test('a heartbeat that changes nothing is not sent on; a change is', async () => {
  const { a, b, room } = setup();
  await room.webSocketMessage(a, beat());
  assert.equal(b._sent.length, 1);
  for (let i = 0; i < 5; i++) await room.webSocketMessage(a, beat());
  assert.deepEqual([a._sent.length, b._sent.length], [1, 1]);
  await room.webSocketMessage(a, beat('gantt'));
  assert.equal(b._sent[1].users[0].view, 'gantt');
});

test('a new connection always gets the list; a closing one is off it at once', async () => {
  const { a, b, room } = setup();
  room.broadcastPresence();
  room.broadcastPresence({ to: b });
  assert.deepEqual([a._sent.length, b._sent.length], [1, 2]);
  await room.webSocketClose(b, 1000, '', true);
  assert.deepEqual(a._sent[1].users.map((u) => u.username), ['ann']);
});

test('someone quiet drops off after 3 minutes, unless their background tab still pings', () => {
  const { a, b, state, room } = setup();
  b._attachment.lastSeen = Date.now() - 170 * 1000;
  room.broadcastPresence();
  assert.equal(a._sent[0].users.length, 2, 'two missed beats are fine');
  b._attachment.lastSeen = Date.now() - 3600 * 1000;
  room.broadcastPresence();
  assert.equal(a._sent[1].users.length, 1);
  state.getWebSocketAutoResponseTimestamp = (ws) => (ws === b ? new Date(Date.now() - 60 * 1000) : null);
  room.broadcastPresence();
  assert.equal(a._sent[2].users.length, 2);
});

test('turning maintenance mode on tells every open app', async () => {
  const { a, b, room } = setup();
  const kv = new Map([['user:ann', JSON.stringify({ username: 'ann', role: 'admin' })]]);
  const env = { ROOM_TOKEN_SECRET: 's', USERS_KV: { get: async (k) => kv.get(k) || null, put: async (k, v) => { kv.set(k, v); } } };
  room.accounts.kv = env.USERS_KV;
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (u, i) => room.fetch(new Request(u, i)) }) };
  const token = await signRoomToken('s', { username: 'ann', displayName: 'ann', role: 'admin' });
  const res = await handleSetMaintenanceStatus(new Request('https://x', { method: 'POST', body: JSON.stringify({ token, active: true, message: 'Back at 5' }) }), env, {});
  assert.equal(res.status, 200);
  for (const ws of [a, b]) assert.deepEqual(ws._sent.at(-1), { type: 'maintenance', status: { active: true, message: 'Back at 5' } });
});

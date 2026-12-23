import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entriesToRestore, serverTime, KEEP } from '../scripts/recover-accounts.mjs';
import { KEEP as APP_KEEP } from './backup-parts.ts';

const file = {
  format: 'teamsync-accounts-v1', at: 'x',
  users: [{ username: 'ann', role: 'admin', passwordHash: 'h', email: 'A@x.co', acctRev: 7, calFeedToken: 'T' }, { username: 'bob', role: 'editor', passwordHash: 'h' }],
  settings: { 'sso-settings': '{}', 'notify:bob': '{}', 'notify:ann': '{}' },
};

test('everything gone: accounts, their email index and settings come back, signed out', () => {
  const out = Object.fromEntries(entriesToRestore(file, [], 1000).map((e) => [e.key, e.value]));
  assert.deepEqual(Object.keys(out).sort(), ['email:a@x.co', 'notify:ann', 'notify:bob', 'sso-settings', 'user:ann', 'user:bob']);
  const ann = JSON.parse(out['user:ann']);
  assert.deepEqual([ann.passwordHash, ann.tokensValidAfter, ann.acctRestored, ann.acctRev, ann.calFeedToken], ['h', 1000, 1000, undefined, undefined]);
});
test("an address another account has now stays there", () => {
  const without = [], owners = { 'email:a@x.co': 'cat' };
  const out = Object.fromEntries(entriesToRestore(file, ['user:cat', 'email:a@x.co'], 1000, ['ann'], (e) => owners[e], without).map((e) => [e.key, e.value]));
  assert.equal(out['email:a@x.co'], undefined);
  assert.equal(JSON.parse(out['user:ann']).email, undefined);
  assert.deepEqual(without, ['ann']);
  owners['email:a@x.co'] = 'ann'; // only the account was lost, its index entry was not
  assert.equal(JSON.parse(entriesToRestore(file, ['email:a@x.co'], 1000, ['ann'], (e) => owners[e]).find((e) => e.key === 'user:ann').value).email, 'A@x.co');
});
test('what exists is never overwritten, and --only limits it', () => {
  assert.deepEqual(entriesToRestore(file, ['user:ann', 'sso-settings', 'email:a@x.co'], 1000).map((e) => e.key), ['notify:bob', 'user:bob']);
  assert.deepEqual(entriesToRestore(file, ['sso-settings'], 1000, ['Ann']).map((e) => e.key), ['email:a@x.co', 'notify:ann', 'user:ann']);
  assert.throws(() => entriesToRestore({ version: 3 }, [], 1));
});
test('an address held under the older index stays there too; only known settings; the time is Cloudflare\'s', async () => {
  const out = entriesToRestore({ ...file, settings: { ...file.settings, 'data-deletion-scheduled': '{}' } }, ['user:cat', 'sso-email:a@x.co'], 1000, ['ann'], () => 'cat');
  assert.deepEqual(out.map((e) => e.key), ['sso-settings', 'notify:ann', 'user:ann']);
  assert.equal(JSON.parse(out[2].value).email, undefined);
  assert.equal(KEEP.source, APP_KEEP.source);
  assert.equal(await serverTime(async () => new Response('', { headers: { date: 'Wed, 23 Dec 2026 18:00:00 GMT' } })), Date.UTC(2026, 11, 23, 18));
  await assert.rejects(serverTime(async () => new Response('')));
});

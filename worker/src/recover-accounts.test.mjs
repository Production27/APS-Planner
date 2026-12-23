import { test } from 'node:test';
import assert from 'node:assert/strict';
import { entriesToRestore } from '../scripts/recover-accounts.mjs';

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
  const without = [], owners = { 'a@x.co': 'cat' };
  const out = Object.fromEntries(entriesToRestore(file, ['user:cat', 'email:a@x.co'], 1000, ['ann'], (e) => owners[e], without).map((e) => [e.key, e.value]));
  assert.equal(out['email:a@x.co'], undefined);
  assert.equal(JSON.parse(out['user:ann']).email, undefined);
  assert.deepEqual(without, ['ann']);
  owners['a@x.co'] = 'ann'; // only the account was lost, its index entry was not
  assert.equal(JSON.parse(entriesToRestore(file, ['email:a@x.co'], 1000, ['ann'], (e) => owners[e])[0].value).email, 'A@x.co');
});
test('what exists is never overwritten, and --only limits it', () => {
  assert.deepEqual(entriesToRestore(file, ['user:ann', 'sso-settings', 'email:a@x.co'], 1000).map((e) => e.key), ['user:bob', 'notify:bob']);
  assert.deepEqual(entriesToRestore(file, ['sso-settings'], 1000, ['Ann']).map((e) => e.key), ['user:ann', 'email:a@x.co', 'notify:ann']);
  assert.throws(() => entriesToRestore({ version: 3 }, [], 1));
});

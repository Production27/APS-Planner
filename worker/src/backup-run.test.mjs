// The whole backup and restore path against the real room object (room-do.ts)
// and a stand-in bucket.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from './index.ts';
import { ApsRoom } from './room-do.ts';
import { blankProject } from './room-state.ts';
import { runBackup, runRestore, handleListBackups, handleDownloadBackup, handleRestoreBackup, handleTriggerBackup, BACKUP_STATUS_KEY, RETENTION_KEY } from './backup.ts';
import { expiredBackups } from './backup-retention.ts';
import { signRoomToken } from './room-token.ts';
import { auditKey } from './audit.ts';
import { makeFakeState, makeFakeR2 } from './test-fakes.mjs';

const person = (username, role, more = {}) => ({ username, displayName: username, role, assignedProjectId: null, passwordHash: 'hash-' + username, salt: 's', createdAt: 1, ...more });

// Every field a project has, plus one nobody knows yet.
function fullProject() {
  return {
    ...blankProject('Advanced'),
    jobs: { j1: { id: 'j1', order: 2, name: 'Smith', custom: { a: [1] } }, j2: { id: 'j2', order: 1 }, odd: { id: 'other', order: 3 }, noid: { name: 'no id' } },
    boardCards: { 7: { id: 7, title: 'Card' } },
    calendarEvents: { e1: { id: 'e1', exceptions: { '2026-01-01': null } } },
    boardColumns: [{ id: 'bid', label: 'Bid' }], fieldOptions: { pm: ['A'] }, deletedIds: { gone: 5 },
    header: { title: 'T', subtitle: 'S', theme: { c1: '#1', c2: '#2' }, logo: 'data:x' },
    workflowItems: [{ id: 'w1' }], activityLog: [{ who: 'A', what: 'x', when: 1 }], rev: 42,
    fieldRevisions: { boardColumns: 3, fieldOptions: 1, header: 2, workflowItems: 5 },
    somethingNew: { added: 'later' },
  };
}

function setup({ users = [person('ann', 'admin'), person('bob', 'editor')], page } = {}) {
  const kv = new Map(users.map((u) => ['user:' + u.username, JSON.stringify(u)]));
  const env = {
    ROOM_TOKEN_SECRET: 'test-secret',
    BACKUP_BUCKET: makeFakeR2({}, { page }), ACCOUNTS_BUCKET: makeFakeR2({}, { page }),
    USERS_KV: {
      async get(k) { return kv.has(k) ? kv.get(k) : null; }, async put(k, v) { kv.set(k, String(v)); }, async delete(k) { kv.delete(k); },
      async list({ prefix = '', cursor } = {}) { // two at a time
        const keys = [...kv.keys()].filter((k) => k.startsWith(prefix) && (!cursor || k > cursor)).sort();
        return { keys: keys.slice(0, 2).map((name) => ({ name })), list_complete: keys.length <= 2, cursor: keys[1] };
      },
    },
  };
  const state = makeFakeState([]);
  let room = new ApsRoom(state, env);
  env.APS_ROOM = { idFromName: () => 'id', get: () => ({ fetch: (u, i) => room.fetch(new Request(u, i)) }) };
  return {
    env, kv, state, r2: env.BACKUP_BUCKET, accounts: env.ACCOUNTS_BUCKET, get room() { return room; },
    restartRoom() { room = new ApsRoom(state, env); },
    keys: (prefix) => [...env.BACKUP_BUCKET.store.keys(), ...(env.ACCOUNTS_BUCKET ? env.ACCOUNTS_BUCKET.store.keys() : [])].filter((k) => k.startsWith(prefix)).sort(),
    json: (key) => JSON.parse((key.startsWith('backups-accounts/') ? env.ACCOUNTS_BUCKET : env.BACKUP_BUCKET).store.get(key).body),
  };
}
async function putRoom(t, projects) {
  const res = await t.room.fetch(new Request('https://internal/internal/import', { method: 'POST', body: JSON.stringify({ projects }) }));
  assert.equal(res.status, 200);
}
const call = async (t, handler, body, who = 'ann', role = 'admin') => {
  const token = await signRoomToken(t.env.ROOM_TOKEN_SECRET, { username: who, displayName: who, role, assignedProjectId: null });
  return handler(new Request('https://x/', { method: 'POST', body: JSON.stringify({ token, ...body }) }), t.env, {});
};
const actions = (t) => [...t.state._store].filter(([k]) => k.startsWith('audit|')).map(([, v]) => v.action);

const unversioned = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'updatedAt' ? undefined : x)));

test('room -> R2 -> restore -> room: every project field comes back exactly, unknown ones too', async () => {
  const t = setup();
  const before = { p1: fullProject(), p2: { ...blankProject('Second'), jobs: { x: { id: 'x' } } } };
  await putRoom(t, before);
  const { key, failed } = await runBackup(t.env);
  assert.deepEqual(failed, {});
  await putRoom(t, { p1: blankProject('Wrecked') });
  await runRestore(t.env, key);
  t.restartRoom(); // read back from storage, not from memory
  const after = (await t.room.loadRoomState()).projects;
  for (const pid of Object.keys(before)) {
    // Every item gets a new version, and every field revision goes up, so an
    // app that still holds what was here before can't put it back.
    for (const field of Object.keys(before[pid])) {
      if (field === 'fieldRevisions') { for (const f of Object.keys(before[pid][field])) assert.ok(after[pid][field][f] > before[pid][field][f], f); continue; }
      assert.deepEqual(unversioned(after[pid][field]), unversioned(before[pid][field]), pid + '.' + field);
    }
    // Nothing invented either, except the workflowItems default on a project without any.
    assert.deepEqual(Object.keys(after[pid]).filter((f) => !(f in before[pid])), pid === 'p1' ? [] : ['workflowItems']);
  }
});

test('old v2 and v3 files still restore', async () => {
  for (const version of [2, 3]) {
    const t = setup();
    t.r2.set('backups/teamsync-old.json', JSON.stringify({ version, activeProjectId: 'p1', projects: { p1: { id: 'p1', name: 'Old', jobs: [{ id: 'j1', order: 0 }], boardColumns: [], boardCards: [{ id: 3 }], calendarEvents: [], fieldOptions: {}, deletedIds: {}, header: { title: 'Old' } } } }));
    await runRestore(t.env, 'backups/teamsync-old.json');
    const p = (await t.room.loadRoomState()).projects.p1;
    assert.equal(p.name, 'Old'); assert.ok(p.jobs.j1); assert.ok(p.boardCards['3']); assert.equal(p.id, undefined);
  }
});

test('a restore stops, changing nothing, when the safety copy cannot be saved', async () => {
  const t = setup();
  await putRoom(t, { p1: fullProject() });
  const { key } = await runBackup(t.env);
  const [shop] = t.keys('backups-shop/');
  await putRoom(t, { p1: blankProject('Now') });
  await t.state.storage.put({ 'built|x': { feet: 1 } });
  t.r2.putFails = (k) => k.includes('pre-restore-safety');
  for (const k of [key, shop]) {
    const res = await call(t, handleRestoreBackup, { key: k, confirm: 'RESTORE' });
    assert.equal(res.status, 500);
  }
  assert.equal((await t.room.loadRoomState()).projects.p1.name, 'Now');
  assert.ok(t.state._store.has('built|x'));
});

test('shop records: saved, and put back exactly as they were', async () => {
  const t = setup();
  const rows = { 'built|a': { feet: 10 }, 'rep|d|2026-12-01': { text: 'r' }, 'saw|Saw 1': { jobs: [] }, 'hub|meta': { scannedAt: 'x' }, 'hub|j|1': { id: '1' } };
  await t.state.storage.put(rows);
  await runBackup(t.env);
  const [key] = t.keys('backups-shop/');
  await t.state.storage.delete(['built|a']);
  await t.state.storage.put({ 'built|new': { feet: 1 }, 'saw|Saw 1': { jobs: [1] } });
  assert.equal((await call(t, handleRestoreBackup, { key, confirm: 'RESTORE' })).status, 200);
  const now = Object.fromEntries([...t.state._store].filter(([k]) => /^(built|rep|saw|hub)\|/.test(k)));
  assert.deepEqual(now, rows);
  assert.equal(t.keys('backups-shop/pre-restore-safety-').length, 1);
});

test('many large rows are read over several pages without losing any', async () => {
  const t = setup();
  const rows = {};
  for (let i = 0; i < 450; i++) rows['hub|b|' + String(i).padStart(4, '0')] = { pad: 'x'.repeat(20000), i };
  rows['built|1'] = { a: 1 }; rows['saw|9'] = { b: 1 };
  await t.state.storage.put(rows);
  await runBackup(t.env);
  assert.deepEqual(Object.fromEntries(t.json(t.keys('backups-shop/')[0]).rows), rows);
});

test('audit trail: one file a day, carried on each run, and a restore only adds what is missing', async () => {
  const t = setup();
  const day = (d, h, a) => [auditKey(Date.parse(d + 'T' + h + ':00:00Z'), a), { at: Date.parse(d + 'T' + h + ':00:00Z'), user: 'u', action: a }];
  await t.state.storage.put(Object.fromEntries([day('2026-12-01', '10', 'one'), day('2026-12-02', '10', 'two')]));
  await runBackup(t.env);
  await t.state.storage.put(Object.fromEntries([day('2026-12-02', '20', 'late'), day('2026-12-03', '10', 'three')]));
  await runBackup(t.env);
  assert.deepEqual(t.keys('backups-audit/').slice(0, 3), ['backups-audit/2026-12-01.json', 'backups-audit/2026-12-02.json', 'backups-audit/2026-12-03.json']);
  assert.deepEqual(t.json('backups-audit/2026-12-02.json').rows.map((r) => r[1].action), ['two', 'late']);
  const [k] = day('2026-12-02', '10', 'two');
  await t.state.storage.delete([k]);
  const res = await (await call(t, handleRestoreBackup, { key: 'backups-audit/2026-12-02.json', confirm: 'RESTORE' })).json();
  assert.equal(res.rows, 1);
  assert.equal(t.state._store.get(k).action, 'two');
});

test('accounts file: accounts and sign-in settings, no tokens or sign-in state', async () => {
  const t = setup({ users: [person('ann', 'admin', { calFeedToken: 'SECRETFEED', mfaPending: { secret: 'PEND' }, email: 'a@x.co' }), person('bob', 'editor')] });
  for (const [k, v] of Object.entries({ 'sso-settings': '{"on":1}', 'security-policy': '{"requireMfa":true}', 'notify:bob': '{}', 'sso-state:1': 'S', 'sso-code:1': 'S', 'calfeed:SECRETFEED': 'ann', 'mcp-authreq:1': 'S', 'authfail:bob': '3', maintenance_mode: '{}' })) t.kv.set(k, v);
  await runBackup(t.env);
  const file = t.json('backups-accounts/latest.json');
  assert.deepEqual(file.users.map((u) => u.username).sort(), ['ann', 'bob']);
  assert.equal(file.users.find((u) => u.username === 'ann').passwordHash, 'hash-ann');
  assert.deepEqual(Object.keys(file.settings).sort(), ['notify:bob', 'security-policy', 'sso-settings']);
  assert.ok(!/SECRETFEED|PEND|acctRev/.test(JSON.stringify(file)));
});

test('an accounts copy without an admin is refused, keeping the last good one', async () => {
  const t = setup();
  await runBackup(t.env);
  const good = t.accounts.store.get('backups-accounts/latest.json').body;
  t.kv.clear();
  const { failed } = await runBackup(t.env);
  assert.match(failed.accounts, /No admin account/);
  assert.equal(t.accounts.store.get('backups-accounts/latest.json').body, good);
});

test('accounts restore: lists what is missing, brings back only the ones named, never touches the others', async () => {
  const t = setup({ users: [person('ann', 'admin'), person('bob', 'admin', { email: 'b@x.co', emailConfirmed: true }), person('cat', 'editor'), person('dan', 'editor')] });
  t.kv.set('security-policy', '{"requireMfa":true}');
  await runBackup(t.env);
  const [key] = t.keys('backups-accounts/accounts-');
  await t.room.accounts.run({ op: 'remove', username: 'cat' });
  await t.room.accounts.run({ op: 'remove', username: 'dan' });
  await t.room.accounts.run({ op: 'change', username: 'bob', set: { role: 'viewer' } });
  t.kv.delete('security-policy');
  assert.deepEqual((await (await call(t, handleRestoreBackup, { key })).json()).missing, ['cat', 'dan']);
  assert.equal((await call(t, handleRestoreBackup, { key, accounts: ['cat'] })).status, 400, 'needs the typed RESTORE');
  const out = await (await call(t, handleRestoreBackup, { key, accounts: ['cat', 'bob'], confirm: 'RESTORE' })).json();
  assert.deepEqual([out.accounts, out.settings], [['cat'], ['security-policy']]);
  const cat = (await t.room.accounts.current('cat')).user;
  assert.equal(cat.passwordHash, 'hash-cat');
  assert.ok(cat.tokensValidAfter > 0, 'has to sign in again');
  assert.equal((await t.room.accounts.current('bob')).user.role, 'viewer', 'the demotion stands');
  assert.equal((await t.room.accounts.current('dan')).user, null, 'not asked for');
});

test('only admins restore, and the accounts file and the rest of the bucket cannot be downloaded', async () => {
  const t = setup();
  await runBackup(t.env);
  t.r2.set('attachments/a.pdf', 'x'); t.r2.set('sawfiles/a', 'x');
  for (const key of t.keys('backups')) assert.equal((await call(t, handleRestoreBackup, { key, confirm: 'RESTORE', accounts: ['cat'] }, 'bob', 'admin')).status, 403);
  for (const key of ['backups-accounts/latest.json', ...t.keys('backups-accounts/accounts-')]) assert.equal((await call(t, handleDownloadBackup, { key })).status, 403);
  for (const key of ['attachments/a.pdf', 'sawfiles/a', 'backups/']) assert.equal((await call(t, handleDownloadBackup, { key })).status, 404);
  assert.equal((await call(t, handleDownloadBackup, { key: t.keys('backups/')[0] })).status, 200);
  assert.equal((await call(t, handleRestoreBackup, { key: 'attachments/a.pdf', confirm: 'RESTORE' })).status, 400);
});

test('one part failing: the others are still saved, admins are told, and the list says so', async () => {
  const t = setup();
  t.r2.putFails = (k) => k.startsWith('backups/');
  await assert.rejects(worker.scheduled({}, t.env, {}), /Backup failed/);
  assert.equal(t.keys('backups-accounts/').length, 2);
  assert.ok(actions(t).includes('Backup failed'));
  assert.match(t.kv.get('admin_notices'), /Backup failed/);
  let list = await (await call(t, handleListBackups, {})).json();
  assert.deepEqual([list.status.projects.lastGoodAt, list.status.projects.overdue, list.status.accounts.overdue], [null, true, false]);
  const res = await call(t, handleTriggerBackup, {});
  assert.equal(res.status, 500);
  t.r2.putFails = null;
  assert.equal((await call(t, handleTriggerBackup, {})).status, 200);
  list = await (await call(t, handleListBackups, {})).json();
  assert.equal(list.status.projects.overdue, false);
  assert.equal(list.status.projects.error, undefined);
  t.kv.set(BACKUP_STATUS_KEY, JSON.stringify({ projects: { okAt: Date.now() - 14 * 3600e3 } }));
  assert.equal((await (await call(t, handleListBackups, {})).json()).status.projects.overdue, true);
});

const HOUR = 3600e3, DAYS = 24 * HOUR;
const named = (kind, at) => 'backups/' + kind + '-' + new Date(at).toISOString() + '.json';

test('clearing out: past the first page of names, told in the audit log first, done on the run after', async () => {
  const t = setup({ page: 7 });
  t.kv.set(RETENTION_KEY, JSON.stringify({ since: 0, listed: [] })); // these rules have been running all along
  const now = Date.now(), all = [];
  for (let i = 0; i < 300; i++) all.push(named('teamsync', now - HOUR - i * 6 * HOUR)); // 75 days, four a day, none of them just turning 7 or 60 days old
  all.forEach((k) => t.r2.set(k, '{}'));
  const odd = ['backups/teamsync-1.json', 'backups/teamsync-2020-01-01.json', 'backups/copy-' + new Date(now - 70 * DAYS).toISOString() + '.json', 'backups/' + new Date(now - 70 * DAYS).toISOString() + '.json', named('teamsync', now - 70 * DAYS).replace('.json', '.json.bak'), 'backups/x/teamsync-2020-01-01T00:00:00.000Z.json', 'backups/teamsync-2020-02-30T00:00:00.000Z.json'];
  odd.forEach((k) => t.r2.set(k, '{}'));
  await runBackup(t.env);
  assert.equal(all.filter((k) => t.r2.store.has(k)).length, 300, 'the first time, nothing goes');
  const said = [...t.state._store].filter(([k, v]) => k.startsWith('audit|') && v.action === 'Old backups to be cleared on the next run').map(([, v]) => v.details).join(', ').split(', ');
  await runBackup(t.env);
  const gone = all.filter((k) => !t.r2.store.has(k));
  assert.ok(gone.length > 180 && gone.length < 240, String(gone.length));
  assert.deepEqual(gone.map((k) => k.slice(8)).sort(), said.sort(), 'exactly what was announced');
  odd.forEach((k) => assert.ok(t.r2.store.has(k), k + ' is not a name of ours'));
  const list = await (await call(t, handleListBackups, {})).json();
  assert.equal(list.backups.length, t.keys('backups/').length);
});

test('a copy that was not in the announced list is announced itself before it goes', async () => {
  const t = setup();
  const start = Date.now(), all = [];
  t.kv.set(RETENTION_KEY, JSON.stringify({ since: 0, listed: [] }));
  for (let i = 0; i < 60; i++) all.push(named('teamsync', start - i * 6 * HOUR));
  all.forEach((k) => t.r2.set(k, '{}'));
  const said = () => [...t.state._store].filter(([k, v]) => k.startsWith('audit|') && v.action.startsWith('Old backups')).flatMap(([, v]) => v.details.split(', ')).map((n) => 'backups/' + n);
  const realNow = Date.now;
  try {
    for (const day of [0, 2, 4, 6]) {
      const before = new Set(said());
      Date.now = () => start + day * DAYS;
      await runBackup(t.env);
      all.filter((k) => !t.r2.store.has(k)).forEach((k) => assert.ok(before.has(k), 'day ' + day + ': ' + k));
    }
  } finally { Date.now = realNow; }
  assert.ok(all.some((k) => !t.r2.store.has(k)), 'something did go');
});

test('an accounts restore that stopped at the settings is finished by running it again', async () => {
  const t = setup();
  t.kv.set('notify:bob', '{"a":1}');
  await runBackup(t.env);
  await t.room.accounts.run({ op: 'remove', username: 'bob' });
  t.kv.delete('notify:bob');
  const put = t.env.USERS_KV.put, restore = () => call(t, handleRestoreBackup, { key: 'backups-accounts/latest.json', accounts: ['bob'], confirm: 'RESTORE' });
  t.env.USERS_KV.put = async (k, v) => { if (k === 'notify:bob') throw new Error('KV'); return put(k, v); };
  assert.equal((await restore()).status, 500);
  t.env.USERS_KV.put = put;
  assert.deepEqual((await (await call(t, handleRestoreBackup, { key: 'backups-accounts/latest.json' })).json()).missing, ['bob'], 'still offered');
  assert.equal((await restore()).status, 200);
  assert.equal(t.kv.get('notify:bob'), '{"a":1}');
  assert.ok((await t.room.accounts.current('bob')).user);
});

test('copies from before these rules stay until they are 60 days old', async () => {
  const t = setup();
  const start = Date.now(), old = [];
  for (let i = 1; i <= 30; i++) old.push(named('teamsync', start - i * 6 * HOUR)); // what the old rule leaves: the newest 30
  for (let i = 0; i < 5; i++) old.push(named('pre-restore-safety', start - 20 * DAYS - i * 60e3));
  old.forEach((k) => t.r2.set(k, '{}'));
  const realNow = Date.now;
  try {
    for (const day of [0, 0.25, 10, 10.25, 38, 38.25]) {
      Date.now = () => start + day * DAYS;
      await runBackup(t.env);
      assert.equal(old.filter((k) => t.r2.store.has(k)).length, 35, 'day ' + day);
    }
    for (const day of [70, 70.25]) { Date.now = () => start + day * DAYS; await runBackup(t.env); }
    assert.ok(old.filter((k) => t.r2.store.has(k)).length <= 4, 'one a month from then on');
  } finally { Date.now = realNow; }
});

test('without the accounts bucket: the rest is backed up as usual, admins are told once, nothing lands in the main bucket', async () => {
  const t = setup();
  delete t.env.ACCOUNTS_BUCKET;
  await worker.scheduled({}, t.env, {});
  await worker.scheduled({}, t.env, {});
  assert.equal(t.keys('backups/').length, 2);
  assert.equal([...t.r2.store.keys()].filter((k) => k.includes('accounts')).length, 0);
  assert.equal(actions(t).filter((a) => a === 'Backup failed').length, 1);
  assert.match(t.kv.get('admin_notices'), /aps-planner-accounts/);
  assert.equal((await call(t, handleTriggerBackup, {})).status, 200);
  const list = await (await call(t, handleListBackups, { part: 'accounts' })).json();
  assert.deepEqual(list.backups, []);
  assert.match(list.status.accounts.error, /not set up/);
  assert.equal((await call(t, handleRestoreBackup, { key: 'backups-accounts/latest.json' })).status, 500);
});

test('the accounts file is in its own bucket only, out of reach of the version before this one', async () => {
  const t = setup();
  await runBackup(t.env);
  assert.deepEqual([...t.r2.store.keys()].filter((k) => /hash-ann/.test(t.r2.store.get(k).body)), []);
  assert.equal([...t.accounts.store.keys()].length, 2);
});

test('an account comes back without its address when another account has it now, confirmed or not', async () => {
  for (const emailConfirmed of [true, false]) {
    const t = setup({ users: [person('ann', 'admin'), person('bob', 'editor'), person('cat', 'editor', { email: 'shop@x.co', emailConfirmed: true })] });
    await runBackup(t.env);
    await t.room.accounts.run({ op: 'remove', username: 'cat' });
    await t.room.accounts.run({ op: 'change', username: 'bob', email: { address: 'shop@x.co', confirmed: emailConfirmed } });
    const out = await (await call(t, handleRestoreBackup, { key: 'backups-accounts/latest.json', accounts: ['cat'], confirm: 'RESTORE' })).json();
    assert.deepEqual([out.accounts, out.withoutEmail], [['cat'], ['cat']]);
    const bob = (await t.room.accounts.current('bob')).user, cat = (await t.room.accounts.current('cat')).user;
    assert.deepEqual([bob.email, bob.emailConfirmed, cat.email], ['shop@x.co', emailConfirmed, undefined]);
    assert.equal(t.kv.get('email:shop@x.co'), 'bob');
    assert.ok([...t.state._store.values()].some((v) => v && /without their email/.test(v.details || '')), 'and the audit log says so');
  }
});

test('what is kept: all for 7 days, one a day to 60, one a month after; manual copies never push scheduled ones out', () => {
  const now = Date.parse('2026-12-23T18:00:00Z'), day = 86400e3;
  const at = (kind, ms) => 'backups/' + kind + '-' + new Date(ms).toISOString() + '.json';
  const keys = [];
  for (let i = 0; i < 400 * 4; i++) keys.push(at('teamsync', now - i * 6 * 3600e3));
  for (let i = 0; i < 100; i++) keys.push(at('manual', now - i * 60e3), at('pre-restore-safety', now - i * 60e3));
  keys.push('backups/something-else.json');
  const drop = new Set(expiredBackups(keys, now));
  const kept = keys.filter((k) => !drop.has(k));
  const ages = kept.filter((k) => k.includes('/teamsync-')).map((k) => (now - Date.parse(k.slice(17, -5))) / day);
  assert.equal(ages.filter((a) => a <= 7).length, 29);
  const daily = ages.filter((a) => a > 7 && a <= 60).length;
  assert.ok(daily === 53 || daily === 54, String(daily));
  const monthly = ages.filter((a) => a > 60).length;
  assert.ok(monthly >= 11 && monthly <= 13, String(monthly));
  assert.equal(kept.filter((k) => k.includes('/manual-')).length, 100);
  assert.ok(kept.includes('backups/something-else.json'));
  // Running it every 6 hours for a year keeps a copy for every month.
  let store = [];
  for (let i = 400 * 4; i >= 0; i--) { const t = now - i * 6 * 3600e3; store.push(at('teamsync', t)); const d = new Set(expiredBackups(store, t)); store = store.filter((k) => !d.has(k)); }
  const months = new Set(store.map((k) => k.slice(17, 24)));
  assert.ok(months.size >= 13, String(months.size));
});

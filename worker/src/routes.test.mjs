// Every route of the Worker, who may call it, and exactly what each kind of
// caller gets back. ROLES (routes-recorder.mjs) is the list to read; routes.golden.json is the
// recorded answer of every route to every caller, taken before the routes
// were moved into one table, so a change of any status, message or header shows
// up here. After changing one on purpose:
//   UPDATE_ROUTES=1 node --import ./worker/test-setup.mjs --test worker/src/routes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import worker from './index.ts';
import { ROUTES } from './routes.ts';
import { ApsRoom } from './room-do.ts';
import { blankProject } from './room-state.ts';
import { ROLES, use, callers, ask, real, quiet, record } from './routes-recorder.mjs';

use({ worker, ApsRoom, blankProject });
const GOLDEN = new URL('./routes.golden.json', import.meta.url);

test('the route table is exactly the list above', () => {
  const lines = (list) => list.map((r) => `${r.method} ${r.path} ${r.auth}`).sort();
  assert.deepEqual(lines(ROUTES), lines(ROLES));
});

test('every route answers every kind of caller as recorded', async () => {
  const got = await record();
  if (process.env.UPDATE_ROUTES || !existsSync(GOLDEN)) writeFileSync(GOLDEN, JSON.stringify(got, null, 1) + '\n');
  assert.deepEqual(got, JSON.parse(readFileSync(GOLDEN, 'utf8')));
});

test('each route asks for the role listed', async () => {
  const people = await callers();
  const answer = (r, name) => ask(r.method === 'ANY' ? 'POST' : r.method, real(r.path), people[name]);
  const status = async (r, name) => Number((await answer(r, name)).split(' ')[0]);
  // Turned away: 401 or 403, and not what someone who is certainly allowed gets
  // too (a few routes then ask for a password, and say 403 to a missing one).
  const refused = async (r, name) => {
    const sure = r.auth === 'hub' || r.auth === 'saw' ? r.auth + ' key' : 'admin', a = await answer(r, name);
    return /^40[13] /.test(a) && (name === sure || a !== await answer(r, sure));
  };
  const PASSWORD_NEXT = new Set(['/account/email', '/mfa/setup', '/mfa/disable', '/mfa/recovery-codes', '/data/delete/schedule']);
  await quiet(async () => {
    for (const r of ROLES) {
      if (r.auth === 'public') continue;
      const label = r.method + ' ' + r.path;
      assert.equal(await status(r, 'nobody'), 401, label + ' nobody');
      assert.equal(await status(r, 'forged'), 401, label + ' forged');
      // Your own password as any user, someone else's only as an admin: users-admin.test.mjs.
      if (r.path === '/users/reset-password') continue;
      const roles = ['viewer', 'commenter', 'editor', 'projectAdmin', 'admin'];
      const from = r.auth.startsWith('user') ? 0 : r.auth === 'editor' ? 2 : r.auth === 'admin' ? 4 : 5;
      for (let i = 0; i < roles.length; i++) assert.equal(await refused(r, roles[i]) && !(roles[i] === 'admin' && PASSWORD_NEXT.has(r.path)), i < from, label + ' ' + roles[i]);
      if (r.auth === 'admin') assert.equal(await status(r, 'demoted admin'), 403, label + ' demoted');
      for (const key of ['hub', 'saw']) assert.equal(await refused(r, key + ' key'), !r.auth.split('+').includes(key), label + ' ' + key);
    }
  });
});

// routes.before.json is what the router of f3db2fa, the last version before any
// of this work, answers to the very same questions (scripts/record-old-routes.mjs).
// Everything must be the same but for what was changed on purpose:
const NEW_ROUTES = ['POST /attachments/trash', 'GET /attachments/trash'];
const CHANGED = ['POST /list-backups | admin: 200 | application/json | * | backups -> 200 | application/json | * | accountsWaiting,backups,part,status'];
test('the answers are those of the version before the route table, but for what is listed', () => {
  const was = JSON.parse(readFileSync(new URL('./routes.before.json', import.meta.url), 'utf8')), now = JSON.parse(readFileSync(GOLDEN, 'utf8'));
  const flat = (rec) => Object.fromEntries(Object.entries(rec).flatMap(([route, answers]) => Object.entries(answers).flatMap(([a, names]) => names.split(', ').map((n) => [route + ' | ' + n, a]))));
  const a = flat(was), b = flat(now);
  const different = Object.keys({ ...a, ...b }).filter((k) => a[k] !== b[k] && !NEW_ROUTES.includes(k.split(' | ')[0])).map((k) => k + ': ' + a[k] + ' -> ' + b[k]);
  assert.deepEqual(different, CHANGED);
});

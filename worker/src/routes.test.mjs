// Every route of the Worker, who may call it, and exactly what each kind of
// caller gets back. ROLES is the list to read; routes.golden.json is the
// recorded answer of every route to every caller below, taken before the routes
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
import { signRoomToken } from './room-token.ts';
import { makeFakeState, makeFakeR2 } from './test-fakes.mjs';

// public: anyone. user: any account. editor / admin: at least that role.
// hub / saw: the office PC's or a saw's own key. user+hub: either.
const ROLES = `
GET  /health                    public
GET  /sso/config                public
GET  /sso/google/start          public
GET  /sso/google/callback       public
POST /sso/redeem                public
POST /sso/settings              admin
POST /sso/link-ticket           user
POST /account/me                user
POST /account/email             user
ANY  /                          public
ANY  /auth                      public
POST /auth/mfa                  public
POST /mfa/status                user
POST /mfa/setup                 user
POST /mfa/enable                user
POST /mfa/disable               user
POST /mfa/recovery-codes        user
POST /users/reset-mfa           admin
POST /security/policy           admin
POST /trigger-backup            admin
POST /list-backups              admin
POST /download-backup           admin
POST /restore-backup            admin
POST /users/list                admin
POST /users/roster              user
POST /users/add                 admin
POST /users/update              admin
POST /users/remove              admin
POST /users/reset-password      user
POST /report-error              public
POST /errors/list               admin
POST /admin/notices             admin
POST /admin/notices/seen        admin
GET  /maintenance-status        public
POST /maintenance-status/set    admin
POST /audit/export              admin
POST /data/delete/status        user
POST /data/delete/schedule      admin
POST /data/delete/cancel        admin
POST /data/export               admin
POST /notifications/state       user
POST /calendar-feed/link        user
GET  /cal/*                     public
POST /hub/sync                  hub
POST /hub/folders               editor
POST /hub/stages                hub
POST /hub/progress              user+hub
POST /hub/built                 user+hub
POST /hub/saw                   saw
GET  /hub/saw                   hub
POST /hub/saw/file              saw
GET  /hub/saw/file              hub
GET  /hub/saw/files             hub
POST /hub/saw/files/done        hub
ANY  /hub/mail/*                hub
POST /hub/report                user
POST /assistant/chat            user
POST /assistant/confirm         user
POST /assistant/probe           hub
POST /bo/open                   editor
GET  /bo/probe                  hub
ANY  /bo/s/*                    public
POST /attachments/upload        editor
ANY  /attachments/download      user
POST /attachments/delete        editor
POST /attachments/trash         admin
GET  /authorize                 public
POST /authorize                 public
POST /connected-apps            user
`.trim().split('\n').map((l) => { const [method, path, auth] = l.trim().split(/\s+/); return { method, path, auth }; });

const HUB = 'h'.repeat(40), SAW = 's'.repeat(40);
const PEOPLE = { viewer: 'viewer', commenter: 'commenter', editor: 'editor', projectAdmin: 'projectAdmin', admin: 'admin', demoted: 'editor' };

async function setup(secrets = true) {
  const kv = new Map(Object.entries(PEOPLE).map(([name, role]) => [name.toLowerCase(), role]).map(([username, role]) => ['user:' + username, JSON.stringify({ username, displayName: username, role, assignedProjectId: null, passwordHash: 'x', salt: 's', createdAt: 1 })]));
  const env = {
    ROOM_TOKEN_SECRET: 's', BACKUP_BUCKET: makeFakeR2(), ...(secrets ? { HUB_SYNC_TOKEN: HUB, SAW_SYNC_TOKEN: SAW } : {}),
    USERS_KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, String(v)); }, delete: async (k) => { kv.delete(k); }, list: async ({ prefix = '' } = {}) => ({ keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) },
  };
  const rooms = new Map();
  env.APS_ROOM = { idFromName: (n) => n, get: (n) => {
    if (!rooms.has(n)) { const r = new ApsRoom(makeFakeState([]), env); r.roomState = { projects: { p1: blankProject('P') } }; rooms.set(n, r); }
    return { fetch: (u, i) => rooms.get(n).fetch(new Request(u, i)) };
  } };
  return env;
}

// Callers: what they send, by name.
async function callers() {
  const token = (u, role) => signRoomToken('s', { username: u, displayName: u, role, assignedProjectId: null });
  const out = { nobody: {}, garbled: { raw: '{' }, forged: { token: 'abc.def' }, 'demoted admin': { token: await token('demoted', 'admin') } };
  for (const role of ['viewer', 'commenter', 'editor', 'projectAdmin', 'admin']) out[role] = { token: await token(role.toLowerCase(), role) };
  return Object.assign(out, {
    'hub key': { bearer: HUB }, 'saw key': { bearer: SAW }, 'wrong key': { bearer: 'x'.repeat(40) },
    'hub key, garbled': { bearer: HUB, raw: '{' }, 'saw key, garbled': { bearer: SAW, raw: '{' },
    'hub key, not set up': { bearer: HUB, unset: true }, 'saw key, not set up': { bearer: SAW, unset: true },
  });
}

async function ask(method, path, who) {
  const env = await setup(!who.unset);
  const url = 'https://x' + path + (method === 'GET' || path === '/attachments/download' ? '?token=' + (who.token || '') + '&key=attachments/none' : '');
  const headers = { 'Content-Type': 'application/json' };
  if (who.bearer) headers.Authorization = 'Bearer ' + who.bearer;
  if (path === '/attachments/upload' && who.token) headers['X-Aps-Token'] = who.token;
  const body = method === 'GET' ? undefined : who.raw || JSON.stringify(who.token ? { token: who.token } : {});
  let res;
  try { res = await worker.fetch(new Request(url, { method, headers, body }), env, { waitUntil() {}, passThroughOnException() {} }); } catch (e) { return 'throws ' + e.name; }
  const text = await res.text();
  let said = '';
  if (res.status >= 400) said = text.length > 300 ? 'page' : text;
  else { try { const d = JSON.parse(text); said = d && typeof d === 'object' ? Object.keys(d).sort().join(',') : text; } catch (e) { said = res.headers.get('Location') ? 'redirect' : 'text'; } }
  return [res.status, (res.headers.get('Content-Type') || '-').split(';')[0], res.headers.get('Access-Control-Allow-Origin') || '-', said].join(' | ');
}

const real = (path) => path.replace(/^\/hub\/mail\/\*$/, '/hub/mail/pending').replace('*', 'abc');
const GOLDEN = new URL('./routes.golden.json', import.meta.url);
const quiet = async (fn) => { const { error, warn, log } = console; console.error = console.warn = console.log = () => {}; try { return await fn(); } finally { Object.assign(console, { error, warn, log }); } };

test('the route table is exactly the list above', () => {
  const lines = (list) => list.map((r) => `${r.method} ${r.path} ${r.auth}`).sort();
  assert.deepEqual(lines(ROUTES), lines(ROLES));
});

test('every route answers every kind of caller as recorded', async () => {
  const people = await callers(), got = {};
  await quiet(async () => {
    for (const r of ROLES) {
      for (const method of r.method === 'ANY' ? ['GET', 'POST'] : [r.method]) {
        const answers = {};
        for (const [name, who] of Object.entries(people)) (answers[await ask(method, real(r.path), who)] ||= []).push(name);
        got[method + ' ' + r.path] = Object.fromEntries(Object.entries(answers).map(([a, names]) => [a, names.join(', ')]));
      }
      // The other method is not a route at all.
      const other = r.method === 'POST' ? 'GET' : r.method === 'GET' ? 'POST' : 'PUT';
      if (!ROLES.some((x) => x.path === r.path && x.method === other)) got[other + ' ' + r.path] = { [await ask(other, real(r.path), people.admin)]: 'admin' };
    }
    for (const p of ['/nothing', '/hub', '/cal', '/users/list/', '/hub/mail', '/bo/s']) got['POST ' + p] = { [await ask('POST', p, people.admin)]: 'admin' };
    got['OPTIONS /users/list'] = { [await ask('OPTIONS', '/users/list', people.nobody)]: 'nobody' };
    for (const p of ['send', 'send-report', 'done', 'listen', 'nope']) got['POST /hub/mail/' + p] = { [await ask('POST', '/hub/mail/' + p, people['hub key'])]: 'hub key', [await ask('POST', '/hub/mail/' + p, people.admin)]: 'admin' };
  });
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

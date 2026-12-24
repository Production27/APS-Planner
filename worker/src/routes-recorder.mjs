// Asks a version of this Worker every route as every kind of caller and writes
// down what it answers. Shared by routes.test.mjs and scripts/record-old-routes.mjs,
// which runs it on the version from before the routes were one table; `use()` says
// which version is asked.
import { signRoomToken } from './room-token.ts';
import { makeFakeState, makeFakeR2 } from './test-fakes.mjs';

let worker, ApsRoom, blankProject;
export function use(version) { ({ worker, ApsRoom, blankProject } = version); }

// public: anyone. user: any account. editor / admin: at least that role.
// hub / saw: the office PC's or a saw's own key. user+hub: either.
export const ROLES = `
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

export async function setup(secrets = true) {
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
export async function callers() {
  const token = (u, role) => signRoomToken('s', { username: u, displayName: u, role, assignedProjectId: null });
  const out = { nobody: {}, garbled: { raw: '{' }, forged: { token: 'abc.def' }, 'demoted admin': { token: await token('demoted', 'admin') } };
  for (const role of ['viewer', 'commenter', 'editor', 'projectAdmin', 'admin']) out[role] = { token: await token(role.toLowerCase(), role) };
  return Object.assign(out, {
    'hub key': { bearer: HUB }, 'saw key': { bearer: SAW }, 'wrong key': { bearer: 'x'.repeat(40) },
    'hub key, garbled': { bearer: HUB, raw: '{' }, 'saw key, garbled': { bearer: SAW, raw: '{' },
    'hub key, not set up': { bearer: HUB, unset: true }, 'saw key, not set up': { bearer: SAW, unset: true },
  });
}

export async function ask(method, path, who) {
  const env = await setup(!who.unset);
  const url = 'https://x' + path + (method === 'GET' || path === '/attachments/download' ? '?token=' + (who.token || '') + '&key=attachments/none' : '');
  const headers = { 'Content-Type': 'application/json' };
  if (who.bearer) headers.Authorization = 'Bearer ' + who.bearer;
  if (path === '/attachments/upload' && who.token) headers['X-Aps-Token'] = who.token;
  const body = method === 'GET' ? undefined : who.raw || JSON.stringify(who.token ? { token: who.token } : {});
  let res;
  try { res = await worker.fetch(new Request(url, { method, headers, body }), env, { waitUntil() {}, passThroughOnException() {} }); } catch (e) { return 'throws ' + e.name; }
  // Today's date is not part of the answer: the record has to hold tomorrow too.
  const text = (await res.text()).replace(/(no report was saved for )\d{4}-\d\d-\d\d/, '$1<today>');
  let said = '';
  if (res.status >= 400) said = text.length > 300 ? 'page' : text;
  else { try { const d = JSON.parse(text); said = d && typeof d === 'object' ? Object.keys(d).sort().join(',') : text; } catch (e) { said = res.headers.get('Location') ? 'redirect' : 'text'; } }
  return [res.status, (res.headers.get('Content-Type') || '-').split(';')[0], res.headers.get('Access-Control-Allow-Origin') || '-', said].join(' | ');
}

export const real = (path) => path.replace(/^\/hub\/mail\/\*$/, '/hub/mail/pending').replace('*', 'abc');
export const quiet = async (fn) => { const { error, warn, log } = console; console.error = console.warn = console.log = () => {}; try { return await fn(); } finally { Object.assign(console, { error, warn, log }); } };

export async function record() {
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
  return got;
}

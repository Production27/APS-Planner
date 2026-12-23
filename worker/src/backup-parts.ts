// --- BACKUPS BESIDE THE PROJECTS ---
// backup.ts copies the projects. These are the other three parts, each in its
// own folder of the backup bucket, so one failing never stops the others:
//   backups-shop/      panels built, morning reports, saw cut counts, the hub job record
//   backups-audit/     the audit trail, one file per day (the trail itself keeps a year)
//   backups-accounts/  accounts and sign-in settings, in a bucket of their own
// The accounts file holds password hashes, so nothing in the app ever sends it
// out: the backups window lists it and can restore from it, never download it.
// It has its own bucket (ACCOUNTS_BUCKET, aps-planner-accounts) because the
// version of this Worker before it hands out any file of the main one to an
// admin, and that version can come back in a rollback.
// If every account is lost, nobody can sign in to press Restore: see
// docs/recover-accounts.md and worker/scripts/recover-accounts.mjs.
import { getRoomStub } from './room-stub.ts';
import { listAll } from './r2.ts';
import { backupName } from './backup-retention.ts';
import { changeAccount, currentUsers } from './accounts.ts';
import { normalizeUsername } from './users.ts';
import { auditKey } from './audit.ts';
import type { Row, RowsPage, RowsRequest } from './backup-rows.ts';
import type { UserRecord } from './types.ts';

export const SHOP_BACKUPS = 'backups-shop/';
export const AUDIT_BACKUPS = 'backups-audit/';
export const ACCOUNT_BACKUPS = 'backups-accounts/';
export const LATEST_ACCOUNTS = ACCOUNT_BACKUPS + 'latest.json';

// Not a failure of the backup: the bucket was never made or isn't bound.
export class NotSetUp extends Error {}
export function accountsBucket(env: Env): R2Bucket | null {
  return (env as unknown as { ACCOUNTS_BUCKET?: R2Bucket }).ACCOUNTS_BUCKET || null;
}
function bucketFor(env: Env, key: string): R2Bucket {
  if (!key.startsWith(ACCOUNT_BACKUPS)) return env.BACKUP_BUCKET;
  const bucket = accountsBucket(env);
  if (!bucket) throw new NotSetUp('Accounts are not being backed up: the storage for them (aps-planner-accounts) is not set up');
  return bucket;
}

export async function putJson(env: Env, key: string, data: unknown): Promise<string> {
  await bucketFor(env, key).put(key, JSON.stringify(data), { httpMetadata: { contentType: 'application/json' } });
  return key;
}
export async function getJson(env: Env, key: string): Promise<any> {
  const obj = await bucketFor(env, key).get(key);
  if (!obj) throw new Error('Backup not found: ' + key);
  return JSON.parse(await obj.text());
}

async function rows<T>(env: Env, body: RowsRequest): Promise<T> {
  const res = await getRoomStub(env).fetch('https://internal/internal/backup-rows', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error('Room rows (' + body.part + ' ' + body.op + ') failed: ' + res.status);
  return await res.json() as T;
}

// ---- Shop records ----
export async function backupShop(env: Env, name: string): Promise<string> {
  for (let tries = 0; ; tries++) {
    const all: Row[] = [];
    let after: string | undefined, stamp: string | null = null, torn = false;
    do {
      const page: RowsPage = await rows<RowsPage>(env, { op: 'read', part: 'shop', after });
      if (stamp !== null && stamp !== page.stamp) { torn = true; break; }
      stamp = page.stamp;
      all.push(...page.rows);
      after = page.cursor || undefined;
    } while (after);
    if (!torn) return putJson(env, SHOP_BACKUPS + name, { format: 'teamsync-shop-v1', at: new Date().toISOString(), rows: all });
    if (tries >= 2) throw new Error('The folder scan kept changing the shop records during the backup');
  }
}
export async function restoreShop(env: Env, key: string): Promise<{ rows: number }> {
  const file = await getJson(env, key);
  if (!file || file.format !== 'teamsync-shop-v1' || !Array.isArray(file.rows)) throw new Error("That file isn't a shop records backup");
  // Stops here if the copy of what is there now can't be saved.
  await backupShop(env, 'pre-restore-safety-' + new Date().toISOString() + '.json');
  return rows(env, { op: 'replace', part: 'shop', rows: file.rows });
}

// ---- Audit trail ----
// Each run adds what is new: it carries on from the newest day already saved
// (written again, since it was probably saved half-way through that day).
export async function backupAudit(env: Env): Promise<string> {
  const have = (await listAll(env.BACKUP_BUCKET, AUDIT_BACKUPS)).map((o) => o.key).filter((k) => backupName(k)).sort();
  const last = have.length ? Date.parse(have[have.length - 1].slice(AUDIT_BACKUPS.length, -'.json'.length)) : 0;
  const start = auditKey(Number.isFinite(last) ? last : 0, '');
  const dayOf = (k: string) => new Date(Number(k.split('|')[1])).toISOString().slice(0, 10);
  let day = '', held: Row[] = [], after: string | undefined;
  const save = async () => { if (held.length) await putJson(env, AUDIT_BACKUPS + day + '.json', { format: 'teamsync-audit-v1', day, rows: held }); held = []; };
  do {
    const page: RowsPage = await rows<RowsPage>(env, { op: 'read', part: 'audit', start, after });
    for (const r of page.rows) {
      const d = dayOf(r[0]);
      if (d !== day) { await save(); day = d; }
      held.push(r);
    }
    after = page.cursor || undefined;
  } while (after);
  await save();
  return AUDIT_BACKUPS + (day || 'nothing new');
}
// Puts back missing entries; never changes or removes one that is there.
export async function restoreAudit(env: Env, key: string): Promise<{ rows: number }> {
  const file = await getJson(env, key);
  if (!file || file.format !== 'teamsync-audit-v1' || !Array.isArray(file.rows)) throw new Error("That file isn't an audit log backup");
  return rows(env, { op: 'add', part: 'audit', rows: file.rows });
}

// ---- Accounts and sign-in settings ----
export interface AccountsFile { format: 'teamsync-accounts-v1'; at: string; users: UserRecord[]; settings: Record<string, string> }
// The same list is in worker/scripts/recover-accounts.mjs; a test compares them.
export const KEEP = /^(sso-settings|security-policy|admin_notices|admin_notices_seen:.+|notify:.+)$/;
// Sign-in state and tokens (all short-lived or made again), counters, the
// email index (rebuilt from the accounts), and switches that must not come back
// by themselves.
const SKIP = /^(user:|email:|sso-email:|calfeed:|authfail|sso-state:|sso-code:|mcp-authreq:|mcp-used:|assistant-day\||client_errors$|maintenance_mode$|data-deletion-scheduled$|backup-status$|backup-retention$|attachment-cleanup$|attachment-trash-emptied$|saw-files-notice$)/;

export async function backupAccounts(env: Env, name: string): Promise<string> {
  bucketFor(env, ACCOUNT_BACKUPS);
  const users = await currentUsers(env);
  if (!users) throw new Error('Could not read the accounts');
  // An accounts list nobody could sign in with is a loss, not a backup.
  if (!users.some((u) => u.role === 'admin')) throw new Error('No admin account found, so the last good accounts backup was kept as it is');
  const settings: Record<string, string> = {};
  let cursor: string | undefined;
  do {
    const page = await env.USERS_KV.list({ cursor });
    for (const { name: k } of page.keys) {
      if (KEEP.test(k)) { const v = await env.USERS_KV.get(k); if (v !== null) settings[k] = v; }
      else if (!SKIP.test(k)) console.warn('Not in the accounts backup (unknown setting):', k);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  const file: AccountsFile = { format: 'teamsync-accounts-v1', at: new Date().toISOString(), users: users.map(forBackup), settings };
  const key = await putJson(env, ACCOUNT_BACKUPS + name, file);
  // A fixed name the recovery script can ask for (wrangler can't list a bucket).
  await putJson(env, LATEST_ACCOUNTS, file);
  return key;
}
function forBackup(user: UserRecord): UserRecord {
  const { acctRev, acctRestored, mfaPending, calFeedToken, ...rest } = user;
  return rest as UserRecord;
}

export async function readAccounts(env: Env, key: string): Promise<AccountsFile> {
  const file = await getJson(env, key);
  if (!file || file.format !== 'teamsync-accounts-v1' || !Array.isArray(file.users)) throw new Error("That file isn't an accounts backup");
  return file;
}
export async function missingAccounts(env: Env, file: AccountsFile): Promise<string[]> {
  const now = await currentUsers(env);
  if (!now) throw new Error('Could not read the accounts');
  const have = new Set(now.map((u) => u.username));
  return file.users.map((u) => u.username).filter((n) => !have.has(n));
}
// Brings back accounts that are gone, and only the ones named: someone removed
// on purpose must not come back unasked. An account that exists is never
// touched, so a restore can't undo a demotion or a password reset. Whoever
// comes back has to sign in again. An address another account has by now stays
// with that account: the person comes back without it, and is named in
// `withoutEmail`. The settings go first and an account only after its own, so a
// restore that stops half-way is finished by running it again.
export async function restoreAccounts(env: Env, file: AccountsFile, names: string[], actor: string): Promise<{ accounts: string[]; settings: string[]; withoutEmail: string[] }> {
  const wanted = new Set(names.map(normalizeUsername));
  const accounts: string[] = [], settings: string[] = [], withoutEmail: string[] = [];
  const now = await currentUsers(env);
  if (!now) throw new Error('Could not read the accounts');
  // Someone named who is there already gets the settings they lack, unless it
  // is another account under the same name.
  const theirs = new Set(file.users.filter((u) => { const n = now.find((x) => x.username === u.username); return wanted.has(u.username) && (!n || n.createdAt === u.createdAt); }).map((u) => u.username));
  for (const [k, v] of Object.entries(file.settings || {})) {
    const whose = /^(?:notify|admin_notices_seen):(.+)$/.exec(k);
    if (!KEEP.test(k) || (whose && !theirs.has(whose[1]))) continue;
    if ((await env.USERS_KV.get(k)) !== null) continue;
    await env.USERS_KV.put(k, v);
    settings.push(k);
  }
  for (const saved of file.users) {
    if (!wanted.has(saved.username)) continue;
    const { email, emailConfirmed, googleEmail, ...rest } = forBackup(saved);
    const record = Object.assign(rest, { tokensValidAfter: Date.now(), acctRestored: Date.now() }) as UserRecord;
    const address = email || googleEmail;
    let r = await changeAccount(env, { op: 'create', actor, record, email: address ? { address, confirmed: emailConfirmed !== false, onlyIfFree: true } : undefined });
    if (r.problem === 'email') {
      r = await changeAccount(env, { op: 'create', actor, record });
      if (r.ok) withoutEmail.push(saved.username);
    }
    if (r.ok) accounts.push(saved.username);
    else if (r.problem !== 'taken') throw new Error('@' + saved.username + ': ' + (r.error || r.problem));
  }
  return { accounts, settings, withoutEmail };
}

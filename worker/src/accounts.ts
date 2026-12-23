// --- ACCOUNT CHANGES, ONE AT A TIME ---
// Accounts live in Workers KV ("user:<username>", users.ts), which every
// request reads. KV can hand back a copy up to a minute old, so reading a
// whole record, changing one field and writing the whole record back could
// quietly undo what someone else just did: a demotion, a password reset.
//
// So every change goes through the room's Durable Object (one instance, one
// change at a time), names only the fields it touches, and is applied to the
// newest copy of the account, which the object keeps beside the room data:
//   acct|<username>   { rev, at, json, pending? }
// The result is then written to KV, in the same shape as always plus a
// counter (acctRev), so the previous version of this Worker still reads it.
//
// Which copy is newest (see current()):
//   - KV carries the counter of our last write but different contents: something
//     else (an older version of this Worker, a hand edit) changed it after us. KV wins.
//   - KV carries an older counter: a stale copy. Ours wins.
//   - KV has no counter, or no record: stale for the first minutes after our
//     write, a deliberate outside change after that.
//   - KV never took our last write (pending): ours wins, and is sent again.
import { getUser, normalizeUserRecord, normalizeUsername, normalizeEmail, isValidEmail } from './users.ts';
import { getRoomStub } from './room-stub.ts';
import type { UserRecord } from './types.ts';

export const ACCOUNT_PREFIX = 'acct|';
// KV says a change is visible everywhere within about a minute; well past that.
const KV_SETTLE_MS = 10 * 60 * 1000;
// KV takes one write per second to the same key.
const KV_RETRY_MS = 1100;
const KV_TRIES = 3;

interface AccountRow { rev: number; at: number; json: string | null; pending?: boolean }

export interface AccountChange {
  op: 'change';
  username: string;
  // The admin making the change, checked against the newest copy of their account.
  actor?: string;
  // Refused ("changed") unless the account is still what the caller checked it against.
  expect?: { passwordHash?: string; mfaSecret?: string | null; pendingSecret?: string; calFeedToken?: string | null };
  set?: Partial<UserRecord>;
  unset?: string[];
  // Replaces the recovery codes and leaves the rest of the two-step settings alone.
  recovery?: string[];
  // '' removes the address.
  email?: { address: unknown; confirmed: boolean };
}
export type AccountOp = AccountChange
  | { op: 'get'; username: string }
  | { op: 'list' }
  | { op: 'create'; actor?: string; record: UserRecord; email?: { address: unknown; confirmed: boolean } }
  | { op: 'remove'; username: string; actor?: string }
  // Uses up a two-step code (its time step) or a recovery code, once.
  | { op: 'spendCode'; username: string; mfaSecret: string; step?: number; recovery?: string }
  // Sends anything KV didn't take last time.
  | { op: 'flush' };

export type AccountProblem = 'not-admin' | 'missing' | 'taken' | 'changed' | 'last-admin' | 'email' | 'unsaved';
export interface AccountResult {
  account: true;   // how the caller tells a real answer from anything else
  ok: boolean;
  user?: UserRecord | null;
  before?: UserRecord;
  users?: UserRecord[];
  problem?: AccountProblem;
  error?: string;
}

// What this needs of the Durable Object's storage and of KV.
interface RowStorage {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put(entries: Record<string, unknown>): Promise<void>;
  list<T = unknown>(options: { prefix: string }): Promise<Map<string, T>>;
}

export class AccountStore {
  private storage: RowStorage;
  private kv: KVNamespace;
  private retryMs: number;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(storage: RowStorage, kv: KVNamespace, retryMs = KV_RETRY_MS) {
    this.storage = storage;
    this.kv = kv;
    this.retryMs = retryMs;
  }

  // One change at a time, in the order they arrived.
  run(op: AccountOp): Promise<AccountResult> {
    if (op.op === 'get') return this.current(op.username).then((c) => ({ account: true, ok: true, user: c.user }));
    const next = this.queue.then(() => this.apply(op));
    this.queue = next.catch(() => undefined);
    return next;
  }

  async current(username: string): Promise<{ user: UserRecord | null; rev: number }> {
    const name = normalizeUsername(username);
    if (!name) return { user: null, rev: 0 };
    const row = await this.storage.get<AccountRow>(ACCOUNT_PREFIX + name);
    const raw = await this.kv.get('user:' + name);
    const fromKv = raw ? JSON.parse(raw) as UserRecord : null;
    const kvRev = fromKv && typeof fromKv.acctRev === 'number' ? fromKv.acctRev : 0;
    const read = (json: string | null) => (json ? normalizeUserRecord(JSON.parse(json)) as UserRecord : null);
    if (!row) return { user: read(raw), rev: kvRev };
    const rev = Math.max(row.rev, kvRev);
    if (row.pending) return { user: read(row.json), rev };
    if (kvRev >= row.rev) return { user: read(raw), rev };
    if (kvRev) return { user: read(row.json), rev };
    const restored = !!fromKv && typeof fromKv.acctRestored === 'number' && fromKv.acctRestored > row.at;
    return { user: restored || Date.now() - row.at > KV_SETTLE_MS ? read(raw) : read(row.json), rev };
  }

  private async all(): Promise<UserRecord[]> {
    const names = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await this.kv.list({ prefix: 'user:', cursor });
      page.keys.forEach((k) => names.add(k.name.slice('user:'.length)));
      cursor = page.list_complete ? undefined : (page as { cursor?: string }).cursor;
    } while (cursor);
    (await this.storage.list({ prefix: ACCOUNT_PREFIX })).forEach((_, k) => names.add(k.slice(ACCOUNT_PREFIX.length)));
    const users = await Promise.all(Array.from(names).map((n) => this.current(n)));
    return users.map((c) => c.user).filter((u): u is UserRecord => !!u);
  }

  // Ours first, then KV. A write KV refuses stays marked, so the change still
  // counts here and is sent again on the next account change or backup run.
  private async save(name: string, user: UserRecord | null, rev: number): Promise<boolean> {
    const json = user ? JSON.stringify(Object.assign({}, user, { acctRev: rev })) : null;
    const row: AccountRow = { rev, at: Date.now(), json };
    await this.storage.put({ [ACCOUNT_PREFIX + name]: Object.assign({ pending: true }, row) });
    if (!(await this.toKv(name, json))) return false;
    await this.storage.put({ [ACCOUNT_PREFIX + name]: row });
    return true;
  }
  private async toKv(name: string, json: string | null): Promise<boolean> {
    for (let i = 0; i < KV_TRIES; i++) {
      if (i) await new Promise((r) => setTimeout(r, this.retryMs));
      try {
        if (json === null) await this.kv.delete('user:' + name); else await this.kv.put('user:' + name, json);
        return true;
      } catch (e) { console.error('Account write to KV failed (try ' + (i + 1) + '):', e); }
    }
    return false;
  }
  private async flush(): Promise<boolean> {
    let ok = true;
    for (const [key, row] of await this.storage.list<AccountRow>({ prefix: ACCOUNT_PREFIX })) {
      if (!row.pending) continue;
      if (await this.toKv(key.slice(ACCOUNT_PREFIX.length), row.json)) await this.storage.put({ [key]: { rev: row.rev, at: Date.now(), json: row.json } });
      else ok = false;
    }
    return ok;
  }

  private async apply(op: AccountOp): Promise<AccountResult> {
    const no = (problem: AccountProblem, error?: string): AccountResult => ({ account: true, ok: false, problem, error });
    const yes = (user: UserRecord | null, before?: UserRecord): AccountResult => ({ account: true, ok: true, user, before });
    if (op.op === 'flush') return (await this.flush()) ? yes(null) : no('unsaved');
    if (op.op === 'list') return { account: true, ok: true, users: await this.all() };
    if (op.op === 'get') return yes((await this.current(op.username)).user);
    if ('actor' in op && op.actor !== undefined) {
      const actor = (await this.current(op.actor)).user;
      if (!actor || actor.role !== 'admin') return no('not-admin');
    }
    const lastAdmin = async () => (await this.all()).filter((u) => u.role === 'admin').length <= 1;

    if (op.op === 'create') {
      const name = normalizeUsername(op.record.username);
      const was = await this.current(name);
      if (was.user) return no('taken');
      const record = Object.assign({}, op.record);
      if (op.email) { const error = await this.setEmail(record, op.email); if (error) return no('email', error); }
      return (await this.save(name, record, was.rev + 1)) ? yes(record) : no('unsaved');
    }

    const name = normalizeUsername(op.username);
    const { user, rev } = await this.current(name);
    if (!user) return no('missing');
    const before = JSON.parse(JSON.stringify(user)) as UserRecord;

    if (op.op === 'remove') {
      if (user.role === 'admin' && await lastAdmin()) return no('last-admin');
      await this.clearEmail(user);
      return (await this.save(name, null, rev + 1)) ? yes(null, before) : no('unsaved');
    }

    if (op.op === 'spendCode') {
      if (!user.mfa || user.mfa.secret !== op.mfaSecret) return no('changed');
      if (op.recovery !== undefined) {
        const i = user.mfa.recovery.indexOf(op.recovery);
        if (i === -1) return no('changed');
        user.mfa.recovery.splice(i, 1);
      } else {
        if (typeof op.step !== 'number' || op.step <= user.mfa.lastStep) return no('changed');
        user.mfa.lastStep = op.step;
      }
      return (await this.save(name, user, rev + 1)) ? yes(user, before) : no('unsaved');
    }

    const e = op.expect || {};
    if (e.passwordHash !== undefined && user.passwordHash !== e.passwordHash) return no('changed');
    if (e.mfaSecret !== undefined && ((user.mfa && user.mfa.secret) || null) !== e.mfaSecret) return no('changed');
    if (e.pendingSecret !== undefined && (user.mfaPending && user.mfaPending.secret) !== e.pendingSecret) return no('changed');
    if (e.calFeedToken !== undefined && (user.calFeedToken || null) !== e.calFeedToken) return no('changed');
    const set = op.set || {};
    if (user.role === 'admin' && set.role !== undefined && set.role !== 'admin' && await lastAdmin()) return no('last-admin');
    if (op.email) { const error = await this.setEmail(user, op.email); if (error) return no('email', error); }
    const signedOut = user.tokensValidAfter;
    Object.assign(user, set);
    // A forced sign-out is never taken back.
    if (typeof signedOut === 'number') user.tokensValidAfter = Math.max(signedOut, user.tokensValidAfter || 0);
    (op.unset || []).forEach((k) => { delete user[k]; });
    if (op.recovery && user.mfa) user.mfa.recovery = op.recovery;
    return (await this.save(name, user, rev + 1)) ? yes(user, before) : no('unsaved');
  }

  // Puts the address on `user` (the caller saves it) and keeps the
  // "email:<address>" index in step (see "Account email" in users.ts).
  // Returns why it was refused, or null.
  private async setEmail(user: UserRecord, email: { address: unknown; confirmed: boolean }): Promise<string | null> {
    const next = normalizeEmail(email.address), prev = normalizeEmail(user.email), me = normalizeUsername(user.username);
    if (next === prev) {
      if (next && email.confirmed) user.emailConfirmed = true;
      return null;
    }
    if (next) {
      if (!isValidEmail(next)) return "That email address doesn't look right";
      const ownerName = await this.kv.get('email:' + next);
      if (ownerName && ownerName !== me) {
        const { user: owner, rev } = await this.current(ownerName);
        if (owner && normalizeEmail(owner.email) === next) {
          if (owner.emailConfirmed || !email.confirmed) {
            return email.confirmed ? 'That email is already used by @' + ownerName : 'That email is already used by another account';
          }
          delete owner.email;
          delete owner.emailConfirmed;
          await this.save(ownerName, owner, rev + 1);
        }
      }
      await this.kv.put('email:' + next, me);
    }
    await this.clearEmail(user);
    if (next) { user.email = next; user.emailConfirmed = email.confirmed; } else { delete user.email; delete user.emailConfirmed; }
    delete user.googleEmail;
    return null;
  }
  private async clearEmail(user: UserRecord): Promise<void> {
    const prev = normalizeEmail(user.email);
    if (!prev) return;
    for (const key of ['email:' + prev, 'sso-email:' + prev]) {
      if ((await this.kv.get(key)) === normalizeUsername(user.username)) await this.kv.delete(key);
    }
  }
}

// ---- From the Worker ----
async function call(env: Env, op: AccountOp): Promise<AccountResult> {
  if (!env.APS_ROOM) return standIn(env).run(op);
  const res = await getRoomStub(env).fetch('https://internal/internal/account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op) });
  const out = res.ok ? await res.json().catch(() => null) as AccountResult | null : null;
  if (!out || out.account !== true) throw new Error('account ' + op.op + ' answered ' + res.status);
  return out;
}
// Only for running without a Durable Object (unit tests of one handler).
const standIns = new WeakMap<object, AccountStore>();
function standIn(env: Env): AccountStore {
  let s = standIns.get(env.USERS_KV);
  if (!s) {
    const rows = new Map<string, unknown>();
    s = new AccountStore({
      get: async <T>(k: string) => rows.get(k) as T | undefined,
      put: async (e) => { Object.keys(e).forEach((k) => rows.set(k, e[k])); },
      list: async <T>() => new Map(rows) as Map<string, T>,
    }, env.USERS_KV, 0);
    standIns.set(env.USERS_KV, s);
  }
  return s;
}

const SAVE_FAILED = "Couldn't save the account change. Try again in a moment.";
export async function changeAccount(env: Env, op: Exclude<AccountOp, { op: 'get' | 'list' }>): Promise<AccountResult> {
  try {
    const r = await call(env, op);
    return r.problem === 'unsaved' ? Object.assign(r, { error: SAVE_FAILED }) : r;
  } catch (e) {
    console.error('Account change failed:', e);
    return { account: true, ok: false, problem: 'unsaved', error: SAVE_FAILED };
  }
}

// The account as it is right now, for the checks that must not run on an old
// copy (signing in, admin rights). Falls back to KV, so signing in still
// works if the room can't answer.
export async function currentUser(env: Env, username: string): Promise<UserRecord | null> {
  if (!normalizeUsername(username)) return null;
  try { return (await call(env, { op: 'get', username })).user || null; } catch (e) {
    console.error('Account read fell back to KV:', e);
    return getUser(env, username);
  }
}
export async function currentUsers(env: Env): Promise<UserRecord[] | null> {
  try { return (await call(env, { op: 'list' })).users || null; } catch (e) { console.error('Account list fell back to KV:', e); return null; }
}

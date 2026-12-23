// --- ACCOUNT CHANGES, ONE AT A TIME ---
// Accounts live in Workers KV ("user:<username>", users.ts), which every
// request reads. KV can hand back a copy up to a minute old, so reading a
// whole record, changing one field and writing the whole record back could
// quietly undo what someone else just did: a demotion, a password reset.
//
// So every change goes through the room's Durable Object (one instance, one
// change at a time), names only the fields it touches, and is applied to the
// newest copy of the account, which the object keeps beside the room data as
// acct|<username>. Once that row is stored the change HAS happened: the caller
// is told so and acts on it. KV is a copy, in the same shape as always plus a
// counter (acctRev), so the previous version of this Worker still reads it. If
// KV doesn't take it, the row stays `pending` and is sent again by the
// object's alarm within seconds, then minutes, and on every scheduled run.
//
// KV may differ from our row for two reasons, told apart in changedElsewhere():
//   - it is behind: it holds something we know was there before. Ours counts.
//   - something else changed it after our last write reached it: the previous
//     version of this Worker during a rollback, the recovery script, a hand
//     edit. That counts. If a change of ours was still waiting to be sent, the
//     two are combined field by field (combine()), theirs winning where both
//     changed the same thing.
import { getUser, normalizeUserRecord, normalizeUsername, normalizeEmail, isValidEmail } from './users.ts';
import { getRoomStub } from './room-stub.ts';
import type { UserRecord } from './types.ts';

export const ACCOUNT_PREFIX = 'acct|';
// KV says a change is visible everywhere within about a minute; well past that.
const KV_SETTLE_MS = 3 * 60 * 1000;
// KV takes one write per second to the same key, so the first retry is soon.
const RETRY_MS = [2000, 10 * 1000, 60 * 1000, 5 * 60 * 1000];
const KNOWN_MAX = 12;

interface AccountRow {
  rev: number;
  json: string | null;    // the account now; null = removed
  kv: string | null;      // what KV held when we last knew for sure, and when that was
  kvAt: number;
  known: string[];        // hashes of what KV held or was sent before: an old copy, not news
  pending?: boolean;      // KV hasn't confirmed `json` yet
  drop?: string[];        // addresses whose "email:" index entry is to go
}
// An account as read: the newest copy, and what the next row builds on.
interface Current { user: UserRecord | null; rev: number; kv: string | null; kvAt: number; known: string[]; pending: boolean; drop: string[]; elsewhere: boolean }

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
  email?: EmailChange;
}
export interface EmailChange {
  address: unknown;       // '' removes it
  confirmed: boolean;
  // An address the account already has keeps the status it has.
  keepStatus?: boolean;
  // Never taken from another account, not even an unconfirmed one.
  onlyIfFree?: boolean;
}
export type AccountOp = AccountChange
  | { op: 'get'; username: string }
  | { op: 'list' }
  | { op: 'byEmail'; email: string }
  | { op: 'create'; actor?: string; record: UserRecord; email?: EmailChange }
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

async function hash(json: string | null): Promise<string> {
  if (json === null) return 'none';
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(json)));
  return Array.from(d.slice(0, 12)).map((b) => b.toString(16).padStart(2, '0')).join('');
}
const parse = (json: string | null): UserRecord | null => (json ? normalizeUserRecord(JSON.parse(json)) as UserRecord : null);
const revOf = (json: string | null): number => { const u = parse(json); return u && typeof u.acctRev === 'number' ? u.acctRev : 0; };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

async function changedElsewhere(row: AccountRow, raw: string | null, now: number): Promise<boolean> {
  if (raw === row.json || raw === row.kv) return false;
  const settled = now - row.kvAt > KV_SETTLE_MS, known = row.known.includes(await hash(raw));
  // An account that was just added can read as missing for a moment.
  if (raw === null) return !known || settled;
  if (known) return false;
  // Whoever writes back a record it read keeps our counter on it (none, on an
  // account we have never written).
  if (revOf(raw) >= revOf(row.kv)) return true;
  const u = parse(raw)!;
  const newest = Math.max(...[u.createdAt, u.tokensValidAfter, u.acctRestored, u.mfa && u.mfa.enabledAt].map((t) => (typeof t === 'number' ? t : 0)));
  return settled || newest > row.kvAt;
}

// Fields that only make sense together.
const GROUPS = [['passwordHash', 'salt'], ['email', 'emailConfirmed', 'googleEmail'], ['mfa', 'mfaPending']];
// Our change that KV never took, and a change made to KV elsewhere meanwhile,
// both made to `base`.
function combine(base: UserRecord | null, ours: UserRecord | null, theirs: UserRecord | null): UserRecord | null {
  if (!theirs) return null;
  // We removed it: that stands, unless the account was added again or put back
  // since. (Just signing in writes to an account that has two-step on.)
  if (!ours) return base && theirs.createdAt === base.createdAt && theirs.acctRestored === base.acctRestored ? null : theirs;
  if (!base) return theirs;
  const out = Object.assign({}, theirs), grouped = GROUPS.flat();
  const singles = Object.keys(Object.assign({}, base, ours, theirs)).filter((k) => !grouped.includes(k)).map((k) => [k]);
  for (const group of [...GROUPS, ...singles]) {
    if (!group.every((k) => same(theirs[k], base[k]))) continue;
    for (const k of group) { if (ours[k] === undefined) delete out[k]; else out[k] = ours[k]; }
  }
  // New recovery codes were shown to someone: a sign-in elsewhere doesn't undo them.
  if (ours.mfa && theirs.mfa && base.mfa && ours.mfa.secret === theirs.mfa.secret && same(theirs.mfa.recovery, base.mfa.recovery)) {
    out.mfa = Object.assign({}, theirs.mfa, { recovery: ours.mfa.recovery, lastStep: Math.max(ours.mfa.lastStep, theirs.mfa.lastStep) });
  }
  return out;
}

export class AccountStore {
  private storage: RowStorage;
  private kv: KVNamespace;
  // Asks for a flush() after this long (the object's alarm).
  private retryIn: (ms: number) => void;
  private fails = 0;
  private looked = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(storage: RowStorage, kv: KVNamespace, retryIn: (ms: number) => void = () => {}) {
    this.storage = storage;
    this.kv = kv;
    this.retryIn = retryIn;
  }

  // One change at a time, in the order they arrived.
  run(op: AccountOp): Promise<AccountResult> {
    // A new object (after a deploy, say) picks up what an earlier one left unsent.
    if (!this.looked) { this.looked = true; if (op.op !== 'flush') this.lookForUnsent().catch((e) => console.error('Unsent accounts not looked for:', e)); }
    if (op.op === 'get') return this.current(op.username).then((c) => ({ account: true, ok: true, user: c.user }));
    if (op.op === 'byEmail') return this.byEmail(op.email).then((user) => ({ account: true, ok: true, user }));
    const next = this.queue.then(() => this.apply(op));
    this.queue = next.catch(() => undefined);
    return next;
  }
  private async lookForUnsent(): Promise<void> {
    for (const row of (await this.storage.list<AccountRow>({ prefix: ACCOUNT_PREFIX })).values()) if (row.pending) return this.retryIn(RETRY_MS[0]);
  }

  async current(username: string): Promise<Current> {
    const name = normalizeUsername(username), now = Date.now();
    if (!name) return { user: null, rev: 0, kv: null, kvAt: now, known: [], pending: false, drop: [], elsewhere: false };
    const row = await this.storage.get<AccountRow>(ACCOUNT_PREFIX + name);
    let raw: string | null;
    try { raw = await this.kv.get('user:' + name); } catch (e) {
      if (!row) throw e;
      console.error('KV could not be read, using our own copy:', e);
      raw = row.kv;
    }
    if (!row) return { user: parse(raw), rev: revOf(raw), kv: raw, kvAt: now, known: [await hash(raw)], pending: false, drop: [], elsewhere: false };
    const ours = parse(row.json);
    if (!(await changedElsewhere(row, raw, now))) {
      const landed = raw === row.json;
      return { user: ours, rev: row.rev, kv: landed ? raw : row.kv, kvAt: landed && row.kv !== raw ? now : row.kvAt, known: row.known, pending: !!row.pending, drop: row.drop || [], elsewhere: false };
    }
    const user = row.pending ? combine(parse(row.kv), ours, parse(raw)) : parse(raw);
    // A forced sign-out is never taken back.
    if (user && ours && ours.tokensValidAfter) user.tokensValidAfter = Math.max(ours.tokensValidAfter, user.tokensValidAfter || 0);
    return { user, rev: Math.max(row.rev, revOf(raw)), kv: raw, kvAt: now, known: row.known.concat(await hash(raw)), pending: !!row.pending, drop: row.drop || [], elsewhere: true };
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

  // Our own rows first: the index in KV may not have heard of the latest yet.
  async byEmail(email: string): Promise<UserRecord | null> {
    const address = normalizeEmail(email);
    if (!address) return null;
    const names: string[] = [];
    (await this.storage.list<AccountRow>({ prefix: ACCOUNT_PREFIX })).forEach((row, k) => { if (row.json && row.json.toLowerCase().includes(address)) names.push(k.slice(ACCOUNT_PREFIX.length)); });
    for (const key of ['email:', 'sso-email:']) {
      try { const n = await this.kv.get(key + address); if (n) names.push(n); } catch (e) { if (!names.length) throw e; }
    }
    for (const n of names) {
      const { user } = await this.current(n);
      if (user && normalizeEmail(user.email) === address) return user;
    }
    return null;
  }

  // The rows of one change, stored together; then a first try at KV.
  private async save(changes: { was: Current; name: string; user: UserRecord | null; drop?: string[] }[]): Promise<boolean> {
    const rows: Record<string, AccountRow> = {};
    for (const { was, name, user, drop } of changes) {
      const rev = was.rev + 1, json = user ? JSON.stringify(Object.assign({}, user, { acctRev: rev })) : null;
      const keep = user ? normalizeEmail(user.email) : '';
      rows[ACCOUNT_PREFIX + name] = {
        rev, json, kv: was.kv, kvAt: was.kvAt, pending: true,
        known: Array.from(new Set(was.known.concat(await hash(was.kv), await hash(json)))).slice(-KNOWN_MAX),
        drop: Array.from(new Set(was.drop.concat(drop || []))).filter((e) => e && e !== keep),
      };
    }
    await this.storage.put(rows);
    let sent = true;
    for (const { name } of changes) if (!(await this.send(name))) sent = false;
    this.retry(sent);
    return sent;
  }
  private retry(sent: boolean): void {
    if (sent) this.fails = 0; else this.retryIn(RETRY_MS[Math.min(this.fails++, RETRY_MS.length - 1)]);
  }

  // Copies one pending row to KV, with the "email:<address>" index that lets a
  // sign-in find an account by its address (users.ts).
  private async send(name: string): Promise<boolean> {
    const key = ACCOUNT_PREFIX + name, row = await this.storage.get<AccountRow>(key);
    if (!row || !row.pending) return true;
    try {
      const email = normalizeEmail(parse(row.json)?.email);
      if (row.json === null) await this.kv.delete('user:' + name); else await this.kv.put('user:' + name, row.json);
      for (const address of row.drop || []) {
        for (const k of ['email:' + address, 'sso-email:' + address]) if ((await this.kv.get(k)) === name) await this.kv.delete(k);
      }
      if (email && (await this.kv.get('email:' + email)) !== name) await this.kv.put('email:' + email, name);
    } catch (e) {
      console.error('Account change not in KV yet, will be sent again:', name, e);
      return false;
    }
    await this.storage.put({ [key]: { rev: row.rev, json: row.json, kv: row.json, kvAt: Date.now(), known: row.known } });
    return true;
  }

  // Sends what KV hasn't taken, after looking at what KV holds by now.
  private async flush(): Promise<boolean> {
    let ok = true;
    for (const [key, row] of await this.storage.list<AccountRow>({ prefix: ACCOUNT_PREFIX })) {
      if (!row.pending) continue;
      const name = key.slice(ACCOUNT_PREFIX.length);
      try {
        const now = await this.current(name);
        if (now.elsewhere) {
          // An address someone else has been given since stays theirs.
          const address = normalizeEmail(now.user?.email), owner = address ? await this.kv.get('email:' + address) : null;
          if (owner && owner !== name && normalizeEmail((await this.current(owner)).user?.email) === address) { delete now.user!.email; delete now.user!.emailConfirmed; delete now.user!.googleEmail; }
          if (!(await this.save([{ was: now, name, user: now.user }]))) ok = false;
        } else if (!(await this.send(name))) ok = false;
      } catch (e) { console.error('Account change still not in KV:', name, e); ok = false; }
    }
    this.retry(ok);
    return ok;
  }

  private async apply(op: AccountOp): Promise<AccountResult> {
    const no = (problem: AccountProblem, error?: string): AccountResult => ({ account: true, ok: false, problem, error });
    const yes = (user: UserRecord | null, before?: UserRecord): AccountResult => ({ account: true, ok: true, user, before });
    if (op.op === 'flush') return (await this.flush()) ? yes(null) : no('unsaved');
    if (op.op === 'list') return { account: true, ok: true, users: await this.all() };
    if (op.op === 'get') return yes((await this.current(op.username)).user);
    if (op.op === 'byEmail') return yes(await this.byEmail(op.email));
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
      const mail = await this.setEmail(record, op.email);
      if (mail.error) return no('email', mail.error);
      await this.save([...mail.others, { was, name, user: record, drop: mail.drop }]);
      return yes(record);
    }

    const name = normalizeUsername(op.username);
    const was = await this.current(name), user = was.user;
    if (!user) return no('missing');
    const before = JSON.parse(JSON.stringify(user)) as UserRecord;

    if (op.op === 'remove') {
      if (user.role === 'admin' && await lastAdmin()) return no('last-admin');
      await this.save([{ was, name, user: null, drop: [normalizeEmail(user.email)] }]);
      return yes(null, before);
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
      await this.save([{ was, name, user }]);
      return yes(user, before);
    }

    const e = op.expect || {};
    if (e.passwordHash !== undefined && user.passwordHash !== e.passwordHash) return no('changed');
    if (e.mfaSecret !== undefined && ((user.mfa && user.mfa.secret) || null) !== e.mfaSecret) return no('changed');
    if (e.pendingSecret !== undefined && (user.mfaPending && user.mfaPending.secret) !== e.pendingSecret) return no('changed');
    if (e.calFeedToken !== undefined && (user.calFeedToken || null) !== e.calFeedToken) return no('changed');
    const set = op.set || {};
    if (user.role === 'admin' && set.role !== undefined && set.role !== 'admin' && await lastAdmin()) return no('last-admin');
    const mail = await this.setEmail(user, op.email);
    if (mail.error) return no('email', mail.error);
    const signedOut = user.tokensValidAfter;
    Object.assign(user, set);
    // A forced sign-out is never taken back.
    if (typeof signedOut === 'number') user.tokensValidAfter = Math.max(signedOut, user.tokensValidAfter || 0);
    (op.unset || []).forEach((k) => { delete user[k]; });
    if (op.recovery && user.mfa) user.mfa.recovery = op.recovery;
    await this.save([...mail.others, { was, name, user, drop: mail.drop }]);
    return yes(user, before);
  }

  // Puts the address on `user` (the caller saves it): why it was refused, or
  // the index entry to drop and another account that has to let go of it
  // (see "Account email" in users.ts).
  private async setEmail(user: UserRecord, email: EmailChange | undefined): Promise<{ error?: string; drop: string[]; others: { was: Current; name: string; user: UserRecord }[] }> {
    const none = { drop: [], others: [] };
    if (!email) return none;
    const next = normalizeEmail(email.address), prev = normalizeEmail(user.email), me = normalizeUsername(user.username);
    if (next === prev) {
      if (next && email.confirmed && !email.keepStatus) user.emailConfirmed = true;
      return none;
    }
    const others: { was: Current; name: string; user: UserRecord }[] = [];
    if (next) {
      if (!isValidEmail(next)) return { ...none, error: "That email address doesn't look right" };
      const holder = await this.byEmail(next);
      if (holder && normalizeUsername(holder.username) !== me) {
        if (holder.emailConfirmed || !email.confirmed || email.onlyIfFree) {
          return { ...none, error: email.confirmed ? 'That email is already used by @' + holder.username : 'That email is already used by another account' };
        }
        const name = normalizeUsername(holder.username), was = await this.current(name), owner = was.user!;
        delete owner.email;
        delete owner.emailConfirmed;
        delete owner.googleEmail;
        others.push({ was, name, user: owner });
      }
    }
    if (next) { user.email = next; user.emailConfirmed = email.confirmed; } else { delete user.email; delete user.emailConfirmed; }
    delete user.googleEmail;
    return { drop: prev ? [prev] : [], others };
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
    }, env.USERS_KV);
    standIns.set(env.USERS_KV, s);
  }
  return s;
}

const SAVE_FAILED = "Couldn't save the account change. Try again in a moment.";
export async function changeAccount(env: Env, op: Exclude<AccountOp, { op: 'get' | 'list' | 'byEmail' }>): Promise<AccountResult> {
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
// Someone signing in with their address.
export async function currentUserByEmail(env: Env, email: string): Promise<UserRecord | null> {
  return (await call(env, { op: 'byEmail', email })).user || null;
}
export async function currentUsers(env: Env): Promise<UserRecord[] | null> {
  try { return (await call(env, { op: 'list' })).users || null; } catch (e) { console.error('Account list fell back to KV:', e); return null; }
}

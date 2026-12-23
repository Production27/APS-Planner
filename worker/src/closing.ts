// --- "DELETE ALL COMPANY DATA": THE REQUEST, AND CLOSED WHILE IT RUNS ---
// The request is kept, asked for, cancelled and started in one place, the room
// object, which does one thing at a time (DeletionDesk below). So a
// cancellation either comes first, and then nothing is deleted, or it is told
// that the deletion has started. A copy is in KV, in the shape the version
// before this one uses, so either version sees and can cancel what the other
// scheduled.
//
// From the moment it starts until it has finished (runDueDeletion() in
// compliance.ts), nothing may be read or written, or a half-emptied room would
// be filled again. Two locks:
//   - this one, in the Worker: the copy in KV says it has started. KV takes
//     up to a minute to show that everywhere, so the deletion waits that out;
//   - the room objects themselves (CLOSED_KEY, room-do.ts), which refuse
//     everything else at once.
import { pastTime } from './users.ts';
import { getRoomStub } from './room-stub.ts';

export const DELETION_KV_KEY = 'data-deletion-scheduled';
export const DELETION_DELAY_MS = 7 * 24 * 60 * 60 * 1000;
export const CLOSED_MESSAGE = 'TeamSync is closed: the deletion of all company data has started.';
export interface ScheduledDeletion { id?: string; requestedBy: string; requestedAt: number; executeAt: number; startedAt?: number }

// A request, or null for anything that isn't exactly what this app (or the
// version before it) writes: a damaged one never closes or deletes anything.
export function readDeletion(value: unknown): ScheduledDeletion | null {
  let d = value as ScheduledDeletion | null;
  if (typeof value === 'string') try { d = JSON.parse(value); } catch (e) { return null; }
  if (!d || typeof d !== 'object' || typeof d.requestedBy !== 'string' || !d.requestedBy) return null;
  if (pastTime(d.requestedAt) < Date.UTC(2025, 0, 1) || d.executeAt !== d.requestedAt + DELETION_DELAY_MS) return null;
  if (d.startedAt !== undefined && !(pastTime(d.startedAt) >= d.requestedAt)) return null;
  return d;
}

// ---- In the Worker ----
// Asked on every request, so remembered for a few seconds.
const REMEMBER_MS = 10 * 1000;
const seen = new WeakMap<object, { at: number; closed: boolean }>();
export async function isClosed(env: Env): Promise<boolean> {
  if (!env.USERS_KV) return false;
  const known = seen.get(env.USERS_KV);
  if (known && Date.now() - known.at < REMEMBER_MS) return known.closed;
  try {
    const d = readDeletion(await env.USERS_KV.get(DELETION_KV_KEY));
    const closed = !!(d && d.startedAt);
    seen.set(env.USERS_KV, { at: Date.now(), closed });
    return closed;
  } catch (e) { return known ? known.closed : false; } // the objects still refuse
}

export async function closedAnswer(request: Request, env: Env): Promise<Response | null> {
  if (request.method === 'OPTIONS' || new URL(request.url).pathname === '/health' || !(await isClosed(env))) return null;
  return new Response(JSON.stringify({ error: CLOSED_MESSAGE }), {
    status: 503, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
  });
}

// ---- In the room object ----
// Row holding { id, scheduled? } while an object is closed for a deletion.
export const CLOSED_KEY = 'closed-for-deletion';
export const WIPED_KEY = 'wiped-at';
const REQUEST_KEY = 'deletion';
// KV shows a change everywhere within about a minute; well past that.
const KV_SETTLE_MS = 3 * 60 * 1000;
export interface Closure { id: string; scheduled?: ScheduledDeletion }
// `endedAt`: every request made up to then was cancelled.
interface RequestRow { scheduled?: ScheduledDeletion; endedAt?: number }

export type DeletionOp = { op: 'get' } | { op: 'schedule'; by: string } | { op: 'cancel' } | { op: 'start'; now?: number };
export interface DeletionAnswer {
  scheduled: ScheduledDeletion | null;  // cancel: what was cancelled
  isNew?: boolean;      // schedule: made by this call; start: started by this call
  wipedAt?: number;
  damaged?: string;     // start: a KV record that made no sense, now removed
}
type DeskStorage = Pick<DurableObjectStorage, 'get' | 'put' | 'delete'>;

export class DeletionDesk {
  private storage: DeskStorage;
  private kv: KVNamespace;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(storage: DeskStorage, kv: KVNamespace) { this.storage = storage; this.kv = kv; }

  run(op: DeletionOp): Promise<DeletionAnswer> {
    const next = this.queue.then(() => this.apply(op));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async current(strict: boolean): Promise<{ scheduled: ScheduledDeletion | null; raw: string | null; wipedAt: number }> {
    const wipedAt = pastTime(await this.storage.get(WIPED_KEY));
    const closed = await this.storage.get<Closure>(CLOSED_KEY), started = readDeletion(closed && closed.scheduled);
    if (started) return { scheduled: started, raw: null, wipedAt };
    const row = (await this.storage.get<RequestRow>(REQUEST_KEY)) || {}, own = readDeletion(row.scheduled);
    let raw: string | null;
    try { raw = await this.kv.get(DELETION_KV_KEY); } catch (e) { if (strict) throw e; return { scheduled: own, raw: null, wipedAt }; }
    let theirs = readDeletion(raw);
    if (theirs && theirs.requestedAt <= Math.max(pastTime(row.endedAt), wipedAt)) theirs = null; // an old copy
    const scheduled = own && theirs && theirs.requestedAt <= own.requestedAt ? own
      // Scheduled by the version before this one, which only knows KV.
      : theirs ? { id: 'kv-' + theirs.requestedAt, requestedBy: theirs.requestedBy, requestedAt: theirs.requestedAt, executeAt: theirs.executeAt }
      // Not in KV: just made, or cancelled by the version before this one.
      : own && Date.now() - own.requestedAt < KV_SETTLE_MS ? own : null;
    return { scheduled, raw, wipedAt };
  }

  private async apply(op: DeletionOp): Promise<DeletionAnswer> {
    const { scheduled, raw, wipedAt } = await this.current(op.op === 'schedule' || op.op === 'start');
    if (op.op === 'get') return { scheduled, wipedAt };

    if (op.op === 'schedule') {
      if (scheduled) return { scheduled };
      const now = Date.now(), made: ScheduledDeletion = { id: crypto.randomUUID(), requestedBy: op.by, requestedAt: now, executeAt: now + DELETION_DELAY_MS };
      await this.storage.put(REQUEST_KEY, { scheduled: made });
      try { await this.kv.put(DELETION_KV_KEY, JSON.stringify(made)); } catch (e) {
        await this.storage.put(REQUEST_KEY, { endedAt: now });
        throw e;
      }
      return { scheduled: made, isNew: true };
    }

    if (op.op === 'cancel') {
      if (scheduled && scheduled.startedAt) return { scheduled };
      await this.storage.put(REQUEST_KEY, { endedAt: Date.now() });
      // The line above is what counts. A copy left in KV is removed by the next scheduled run.
      try { await this.kv.delete(DELETION_KV_KEY); } catch (e) { console.error('Cancelled deletion still in KV:', e); }
      return { scheduled };
    }

    // start
    if (scheduled && scheduled.startedAt) return { scheduled };
    if (scheduled && scheduled.executeAt <= (op.now === undefined ? Date.now() : op.now)) {
      const started = Object.assign({}, scheduled, { startedAt: Date.now() });
      await this.storage.put(CLOSED_KEY, { id: started.id, scheduled: started });
      try { await this.kv.put(DELETION_KV_KEY, JSON.stringify(started)); } catch (e) {
        await this.storage.delete(CLOSED_KEY);
        throw e;
      }
      return { scheduled: started, isNew: true };
    }
    // Nothing to run: clear what an interrupted run or cancellation left behind.
    if (await this.storage.get(CLOSED_KEY)) await this.storage.delete(CLOSED_KEY);
    if (!raw) return { scheduled: null };
    if (scheduled) { if (readDeletion(raw)?.startedAt) await this.kv.put(DELETION_KV_KEY, JSON.stringify(scheduled)); return { scheduled: null }; }
    await this.kv.delete(DELETION_KV_KEY);
    return { scheduled: null, damaged: readDeletion(raw) ? undefined : raw.slice(0, 200) };
  }
}

// ---- From the Worker to the desk ----
export async function deletion(env: Env, op: DeletionOp): Promise<DeletionAnswer> {
  const res = await getRoomStub(env).fetch('https://internal/internal/deletion', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(op) });
  if (!res.ok) throw new Error('deletion ' + op.op + ' answered ' + res.status);
  return await res.json() as DeletionAnswer;
}

// For a file that took a while to arrive, asked once it is stored: if company
// data was, or is being, deleted since `since`, the file goes too.
export async function removeIfDeleted(env: Env, key: string, since: number): Promise<boolean> {
  try {
    const d = await deletion(env, { op: 'get' });
    if (!(d.scheduled && d.scheduled.startedAt) && (d.wipedAt || 0) < since) return false;
  } catch (e) { return false; }
  await env.BACKUP_BUCKET.delete(key);
  return true;
}

// --- KEEPING ATTACHED FILES SAFE ---
// A file lives in R2 under attachments/<id>.<ext>; cards only point at it. A
// duplicated job points at the SAME files as the original, so "remove this
// attachment" may never delete a file another card still uses. The room says
// who uses what, over every project, archived jobs included, whoever asks.
//
//   removed, no card uses it      -> trash/attachments/... for 60 days, and
//       for as long after that as a kept backup mentions it
//   removed, a card still uses it -> stays. It may be only the card it is being
//       removed from, whose own save is still on its way, so the request is
//       remembered (attdel|<key>) and looked at again on each scheduled run.
//   in the trash but used (an undo, a restored backup, a copy saved late)
//       -> still opens, and goes back where it was on the next scheduled run.
//
// Files no card has pointed at for a long time (their job or card was deleted)
// are counted once a week. They are only moved to the trash when the Worker
// variable ATTACHMENT_CLEANUP is "on"; see findOrphans() for what must hold.
import { getRoomStub } from './room-stub.ts';
import { listAll } from './r2.ts';
import { recordAudit } from './audit.ts';
import type { KvStorage } from './room-storage.ts';
import type { RoomState } from './types.ts';

export const ATTACHMENTS = 'attachments/';
export const TRASH = 'trash/';
const DAY = 24 * 60 * 60 * 1000;
export const TRASH_DAYS = 60;
const ASKED = 'attdel|';
const ASKED_DAYS = 7;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

export function fileId(key: string): string | null {
  const m = key.match(UUID);
  return m ? m[m.length - 1] : null;
}
// Every id that appears anywhere in a text: more than the attachments, never less.
export function idsIn(text: string, into = new Set<string>()): Set<string> {
  for (const id of text.match(UUID) || []) into.add(id);
  return into;
}
function uses(roomText: string, key: string): boolean {
  const id = fileId(key);
  // A key without an id is looked for as written, in both ways it could be.
  return id ? roomText.includes(id) : roomText.includes(JSON.stringify(key).slice(1, -1)) || roomText.includes(encodeURIComponent(key));
}

// ---- Inside the room (room-do.ts, /internal/attachments) ----
export async function attachmentsRequest(storage: KvStorage, state: RoomState, body: { remove?: string; settled?: string[]; now?: number }): Promise<unknown> {
  const text = JSON.stringify(state), now = body.now || Date.now();
  if (body.settled) { for (const k of body.settled) await storage.delete([ASKED + k]); return { ok: true }; }
  if (typeof body.remove === 'string') {
    const used = uses(text, body.remove);
    if (used) await storage.put({ [ASKED + body.remove]: now });
    return { used };
  }
  const due: string[] = [];
  for (const [row, at] of await storage.list<number>({ prefix: ASKED })) {
    const key = row.slice(ASKED.length);
    if (!uses(text, key)) due.push(key);
    else if (now - at > ASKED_DAYS * DAY) await storage.delete([row]);
  }
  return { due, ids: Array.from(idsIn(text)) };
}

async function askRoom<T>(env: Env, body: unknown): Promise<T> {
  const res = await getRoomStub(env).fetch('https://internal/internal/attachments', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error('room attachments answered ' + res.status);
  return await res.json() as T;
}

// ---- In the Worker ----
// Copy first, then delete: a failure half-way leaves two files, never none.
async function move(env: Env, from: string, to: string, meta?: Record<string, string>): Promise<boolean> {
  const obj = await env.BACKUP_BUCKET.get(from);
  if (!obj) return false;
  await env.BACKUP_BUCKET.put(to, obj.body, { httpMetadata: obj.httpMetadata, customMetadata: meta });
  await env.BACKUP_BUCKET.delete(from);
  return true;
}
const toTrash = (env: Env, key: string, why: string) => move(env, key, TRASH + key, { why: why.slice(0, 200) });

// Returns what happened to the file. When in doubt it is kept.
export async function removeAttachment(env: Env, key: string, who: string): Promise<'trashed' | 'kept'> {
  try {
    if ((await askRoom<{ used: boolean }>(env, { remove: key })).used) return 'kept';
    await toTrash(env, key, 'removed by ' + who);
    return 'trashed';
  } catch (e) {
    console.error('Attachment kept, could not be put in the trash:', key, e);
    return 'kept';
  }
}

export async function openAttachment(env: Env, key: string): Promise<R2ObjectBody | null> {
  return (await env.BACKUP_BUCKET.get(key)) || env.BACKUP_BUCKET.get(TRASH + key);
}

export async function listTrash(env: Env): Promise<{ key: string; size: number; trashedAt: string }[]> {
  return (await listAll(env.BACKUP_BUCKET, TRASH + ATTACHMENTS)).map((o) => ({ key: o.key.slice(TRASH.length), size: o.size, trashedAt: new Date(o.uploaded).toISOString() }));
}
export async function restoreFromTrash(env: Env, key: string): Promise<boolean> {
  return key.startsWith(ATTACHMENTS) && move(env, TRASH + key, key);
}

// Adds every id a kept project backup mentions. False if one can't be read.
async function addBackupIds(env: Env, used: Set<string>, backups?: R2Object[]): Promise<boolean> {
  for (const b of backups || await listAll(env.BACKUP_BUCKET, 'backups/')) {
    const obj = await env.BACKUP_BUCKET.get(b.key);
    const text = obj ? await obj.text() : '';
    if (!text.includes('"projects"')) { console.error('Backup not readable, so no attached file is cleared:', b.key); return false; }
    idsIn(text, used);
  }
  return true;
}

// Each scheduled run: finish removals and put back what is used. Once a week,
// delete for good what has been in the trash for 60 days and no kept backup
// mentions (restoring that backup would need the file again).
const EMPTIED_KEY = 'attachment-trash-emptied';
export async function tendTrash(env: Env, now = Date.now()): Promise<{ trashed: number; putBack: number; deleted: number }> {
  const out = { trashed: 0, putBack: 0, deleted: 0 };
  const { due, ids } = await askRoom<{ due: string[]; ids: string[] }>(env, { now });
  const used = new Set(ids), old: string[] = [];
  for (const key of due) if (await toTrash(env, key, 'removed')) out.trashed++;
  if (due.length) await askRoom(env, { settled: due });
  for (const o of await listAll(env.BACKUP_BUCKET, TRASH + ATTACHMENTS)) {
    const id = fileId(o.key);
    if (id && used.has(id)) { if (await move(env, o.key, o.key.slice(TRASH.length))) out.putBack++; }
    // A name without an id can't be looked for in the backups: it stays.
    else if (id && now - new Date(o.uploaded).getTime() > TRASH_DAYS * DAY) old.push(o.key);
  }
  if (!old.length || now - (Number(await env.USERS_KV.get(EMPTIED_KEY)) || 0) < 7 * DAY - 60 * 60 * 1000) return out;
  const kept = new Set<string>();
  if (!(await addBackupIds(env, kept))) return out;
  for (const key of old) if (!kept.has(fileId(key) as string)) { await env.BACKUP_BUCKET.delete(key); out.deleted++; }
  await env.USERS_KV.put(EMPTIED_KEY, String(now));
  return out;
}

// Files nothing can need any more. All of this must hold for each one:
//   - no card in the room points at it now;
//   - no backup still kept points at it (all copies of 7 days, one a day to
//     60 days, one a month before that), so no restore can bring it back;
//   - it was uploaded more than 60 days ago, and the scheduled backups reach
//     back at least that far, so it has been unused that whole time and no
//     undo in an open tab is waiting for it.
// Anything unreadable stops the whole count: null, nothing is touched.
export async function findOrphans(env: Env, now = Date.now()): Promise<R2Object[] | null> {
  const files = (await listAll(env.BACKUP_BUCKET, ATTACHMENTS)).filter((o) => fileId(o.key) && now - new Date(o.uploaded).getTime() > TRASH_DAYS * DAY);
  const backups = await listAll(env.BACKUP_BUCKET, 'backups/');
  const oldest = Math.min(...backups.filter((b) => b.key.startsWith('backups/teamsync-')).map((b) => new Date(b.uploaded).getTime()));
  if (!(now - oldest >= TRASH_DAYS * DAY)) return null;
  const used = new Set((await askRoom<{ ids: string[] }>(env, { now })).ids);
  if (!(await addBackupIds(env, used, backups))) return null;
  return files.filter((o) => !used.has(fileId(o.key) as string));
}

export const CLEANUP_STATUS_KEY = 'attachment-cleanup';
export async function weeklyOrphanCount(env: Env, now = Date.now()): Promise<void> {
  const last = JSON.parse((await env.USERS_KV.get(CLEANUP_STATUS_KEY)) || '{}') as { at?: number };
  if (last.at && now - last.at < 7 * DAY - 60 * 60 * 1000) return;
  const orphans = await findOrphans(env, now);
  const on = (env as unknown as { ATTACHMENT_CLEANUP?: string }).ATTACHMENT_CLEANUP === 'on';
  const status = { at: now, ready: !!orphans, unused: orphans ? orphans.length : 0, bytes: (orphans || []).reduce((s, o) => s + o.size, 0), moved: 0 };
  if (on && orphans) for (const o of orphans) if (await toTrash(env, o.key, 'no card or backup uses it')) status.moved++;
  await env.USERS_KV.put(CLEANUP_STATUS_KEY, JSON.stringify(status));
  console.log('Unused attachments:', JSON.stringify(status));
  if (status.moved) await recordAudit(env, { user: 'TeamSync', action: 'Moved unused attachments to the trash', details: status.moved + ' files' });
}

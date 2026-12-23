// Undo for high-impact actions (roadmap B7): deleting a job, deleting a
// phase, archiving a job, and deleting a board. Each shows a toast with an
// Undo button for UNDO_WINDOW_MS; only one action is undoable at a time —
// offering a new one finalizes the previous. Deliberately NOT used for
// moves or date changes (Karl's call: only the actions that lose things).
//
// Two shapes of undoable action:
//   - Plain restore (archive, phase, board): the change is saved and synced
//     immediately as always; undo() just puts things back, and commit() is
//     a no-op.
//   - Held-back delete (a job): the server remembers deleted ids for 7 days
//     (TOMBSTONE_TTL_MS in worker/src/sync-wire.ts) and refuses to take one
//     back, so once a job's delete reaches the server it can't be re-added
//     under the same id — and its id is what cross-project links point at. So the job is
//     removed and tombstoned LOCALLY only (the local tombstone keeps a
//     snapshot/delta from bringing it back meanwhile), and the actual
//     server delete is sent by commit(): when the window ends, when
//     another undoable action replaces it, when the project changes, or
//     when the page is closed. The pending delete is also written to
//     localStorage so a crash/kill mid-window still finishes it on the
//     next load instead of leaving it deleted here but not for anyone else.
//     Meanwhile the removed job and cards keep receiving other people's
//     changes (heldDelete(), used by src/sync/inbound.ts), so Undo brings
//     back the job as it is now, not as it was.
import { pageOwner, signedInUser, restoreNumber } from '../sync/outbox';
import { notify } from '../sync/notices';
import type { SyncKind, DeletedWith } from '../../worker/src/sync-wire';
import { deleteItem, jobCardsAsDeleted } from '../sync/outbound';
import { copyVersion, serverCopy, localList } from '../sync/server-copy';
import { afterChanges } from '../sync/inbound';
import { alignActiveProject } from './project';
import { clone } from '../sync/merge';
import { genId } from '../utils/id';
import { mergeTombstones } from './boot';

export const UNDO_WINDOW_MS = 10000;
const PENDING_DELETES_KEY = 'teamsync_pending_deletes_v1';

interface UndoableAction {
  undo: () => void;
  commit: () => void;
}

interface PendingJobDelete {
  projectId: string;
  jobId: string;
  cardIds: string[];
  // Who deleted it, and until when Undo is offered. Absent on records
  // written before these were kept: those are finished right away.
  user?: string;
  until?: number;
  op?: string;             // which delete this is
  // What was deleted: the versions then, and the backup restore known then.
  // If any of it changed by the time this is sent, nothing is deleted.
  base?: number | null;
  also?: DeletedWith[];
  restore?: number;
  undone?: boolean;        // only for a moment, so other open tabs hear of the Undo
}

interface HeldItem { projectId: string; kind: SyncKind; item: any; gone: boolean }
let held: HeldItem[] = [];
let heldOp = '';

// The locally deleted, still undoable copy of an item, if it is one.
// markGone: someone else deleted it for real in the meantime.
export function heldDelete(projectId: string, kind: SyncKind, id: string, markGone?: boolean): any | null {
  const h = held.find(function (x) { return x.projectId === projectId && x.kind === kind && String(x.item.id) === id; });
  if (h && markGone) h.gone = true;
  return h ? h.item : null;
}
// Ids that must stay hidden here although the server still has them.
export function heldDeleteIds(projectId: string): string[] {
  const user = pageOwner() || signedInUser();
  return readPending().filter(function (p) { return p.projectId === projectId && !p.undone && (!p.user || p.user === user); }).flatMap(function (p) { return [p.jobId].concat(p.cardIds); });
}

let current: UndoableAction | null = null;
let currentTimer: ReturnType<typeof setTimeout> | null = null;
let currentToast: HTMLElement | null = null;

function removeToast(): void {
  if (!currentToast) return;
  const t = currentToast;
  currentToast = null;
  t.style.animation = 'none';
  t.style.opacity = '0';
  t.style.transform = 'translateX(20px)';
  t.style.transition = 'all 0.3s ease';
  setTimeout(() => t.remove(), 300);
}

function clearCurrent(): UndoableAction | null {
  const a = current;
  current = null;
  if (currentTimer) { clearTimeout(currentTimer); currentTimer = null; }
  removeToast();
  return a;
}

// Finalizes whatever is currently undoable (no-op if nothing is). Called
// before a project switch — every undo() works on the ACTIVE project's
// globals (jobs/boardCards/BOARD_COLUMNS), so it must never run after the
// active project has changed underneath it.
export function commitPendingUndo(): void {
  const a = clearCurrent();
  if (a) a.commit();
}

export function offerUndo(message: string, action: UndoableAction): void {
  commitPendingUndo();
  current = action;

  const container = document.getElementById('toastContainer')!;
  const toast = document.createElement('div');
  toast.className = 'toast info undo-toast';
  toast.setAttribute('role', 'status');
  const text = document.createElement('span');
  text.textContent = message;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'undo-toast-btn';
  btn.textContent = 'Undo';
  btn.addEventListener('click', function () {
    const a = clearCurrent();
    if (a) a.undo();
  });
  toast.appendChild(text);
  toast.appendChild(btn);
  container.appendChild(toast);
  currentToast = toast;

  currentTimer = setTimeout(commitPendingUndo, UNDO_WINDOW_MS);
}

// ---- Held-back job delete ----

function readPending(): PendingJobDelete[] {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_DELETES_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch (e) { return []; }
}
function writePending(list: PendingJobDelete[]): void {
  try {
    if (list.length) localStorage.setItem(PENDING_DELETES_KEY, JSON.stringify(list));
    else localStorage.removeItem(PENDING_DELETES_KEY);
  } catch (e) { /* storage unavailable — the in-memory commit still runs */ }
}
function samePending(a: PendingJobDelete, b: PendingJobDelete): boolean {
  return a.projectId === b.projectId && a.jobId === b.jobId && a.user === b.user && a.op === b.op;
}
// This browser's own save from just before the delete was confirmed after it:
// that is the version that was deleted.
export function advancePendingDelete(projectId: string, kind: SyncKind, id: string, version: number): void {
  if (!held.some(function (h) { return h.projectId === projectId && h.kind === kind && String(h.item.id) === id; })) return;
  const list = readPending();
  list.forEach(function (p) {
    if (p.projectId !== projectId || p.op !== heldOp) return;
    if (kind === 'jobs' && p.jobId === id) p.base = version;
    (p.also || []).forEach(function (a) { if (a.kind === kind && a.id === id) a.base = version; });
  });
  writePending(list);
}

function sendJobDelete(p: PendingJobDelete): void {
  const now = readPending().find(function (x) { return samePending(x, p); }) || p;
  deleteItem(p.projectId, 'jobs', p.jobId, { base: now.base === undefined ? null : now.base, also: now.also || [], restore: now.restore });
  writePending(readPending().filter(function (x) { return !samePending(x, p); }));
}

// Local-only tombstones: same map deleteFromSharedMap() writes, without the
// server message. Inbound sync already skips anything tombstoned here.
function tombstoneLocally(projectId: string, ids: string[]): void {
  const proj = projects[projectId];
  if (!proj) return;
  const add: Record<string, number> = {};
  ids.forEach(function (id) { add[String(id)] = Date.now(); });
  proj.deletedIds = mergeTombstones(proj.deletedIds, add);
}
function untombstoneLocally(projectId: string, ids: string[]): void {
  const proj = projects[projectId];
  if (!proj || !proj.deletedIds) return;
  ids.forEach(function (id) { delete proj.deletedIds[String(id)]; });
}

// Called by the delete-job flow AFTER it has already removed the job and
// its cards from the local arrays (passed as `removed`). restore() puts
// them back locally; the server never saw the delete, so nothing needs
// re-sending.
export function holdBackJobDelete(pending: PendingJobDelete, removed: { job: any; cards: any[] }, message: string, restore: () => void): void {
  commitPendingUndo();
  pending.user = pageOwner() || signedInUser();
  pending.until = Date.now() + UNDO_WINDOW_MS;
  pending.op = heldOp = genId();
  pending.base = copyVersion(pending.projectId, 'jobs', pending.jobId);
  pending.also = jobCardsAsDeleted(pending.projectId, pending.jobId);
  pending.restore = restoreNumber();
  const holding: HeldItem[] = [{ projectId: pending.projectId, kind: 'jobs' as SyncKind, item: removed.job, gone: false }]
    .concat(removed.cards.map(function (c) { return { projectId: pending.projectId, kind: 'boardCards' as SyncKind, item: c, gone: false }; }));
  held = holding;
  tombstoneLocally(pending.projectId, [pending.jobId].concat(pending.cardIds));
  writePending(readPending().filter(function (x) { return !samePending(x, pending); }).concat([pending]));
  offerUndo(message, {
    undo: function () {
      untombstoneLocally(pending.projectId, [pending.jobId].concat(pending.cardIds));
      const rest = readPending().filter(function (x) { return !samePending(x, pending); });
      if (!holding[0].gone) writePending(rest.concat([Object.assign({}, pending, { undone: true })]));
      writePending(rest);
      held = [];
      if (holding[0].gone) {
        tombstoneLocally(pending.projectId, [pending.jobId].concat(pending.cardIds));
        notify('Someone else deleted this job too, so it can’t be brought back.');
        return;
      }
      restore();
    },
    commit: function () { held = []; sendJobDelete(pending); },
  });
}

// Boot: finish any delete a previous page load held back but never sent
// (tab killed mid-window). Another open tab may still be offering Undo for
// it, so wait until that time is over, and only then send it if it's still
// listed. Messages queue in pendingWrites until the room socket opens, so
// this is safe to call before the connection is up.
export function finishLeftoverJobDeletes(): void {
  const user = pageOwner() || signedInUser();
  readPending().forEach(function (p) {
    if (p.user && p.user !== user) return;
    if (p.undone) { writePending(readPending().filter(function (x) { return !samePending(x, p); })); return; }
    // Written by an older version of the app: go by what this browser had.
    if (p.base === undefined) {
      p.base = copyVersion(p.projectId, 'jobs', p.jobId);
      p.also = jobCardsAsDeleted(p.projectId, p.jobId);
      const listed = p.also;
      p.cardIds.forEach(function (id) { if (!listed.some(function (a) { return a.id === id; })) listed.push({ kind: 'boardCards', id: id, base: copyVersion(p.projectId, 'boardCards', id) }); });
      p.restore = restoreNumber();
      writePending(readPending().map(function (x) { return samePending(x, p) ? p : x; }));
    }
    tombstoneLocally(p.projectId, [p.jobId].concat(p.cardIds));
    const wait = p.until ? Math.min(p.until - Date.now(), UNDO_WINDOW_MS) + 5000 : 0;
    if (wait <= 0) { sendJobDelete(p); return; }
    setTimeout(function () { if (readPending().some(function (x) { return samePending(x, p) && !x.undone; })) sendJobDelete(p); }, wait);
  });
}

// Page closing mid-window: send the held-back delete now, while the socket
// is still open, rather than leave it for the next load.
export function initUndo(): void {
  window.addEventListener('pagehide', commitPendingUndo);
  window.addEventListener('storage', function (e) {
    if (e.key !== PENDING_DELETES_KEY || !e.newValue) return;
    let list: PendingJobDelete[] = [];
    try { list = JSON.parse(e.newValue); } catch (err) { return; }
    const user = pageOwner() || signedInUser();
    if (Array.isArray(list)) list.forEach(function (p) { if (p && p.undone && p.user === user) undoneElsewhere(p); });
  });
}
// Undo was pressed in another tab. The job was never deleted, so show it here
// again too, as the server has it.
function undoneElsewhere(p: PendingJobDelete): void {
  const proj = projects[p.projectId];
  const ids = [p.jobId].concat(p.cardIds);
  if (!proj || !proj.deletedIds || !ids.some(function (id) { return proj.deletedIds![String(id)]; })) return;
  untombstoneLocally(p.projectId, ids);
  if (p.projectId === activeProjectId) alignActiveProject();
  const known = serverCopy(p.projectId).items;
  const back = function (kind: 'jobs' | 'boardCards', id: string) {
    const item = known[kind].get(String(id));
    const list = localList(proj, kind);
    if (item && !list.some(function (x: any) { return x && String(x.id) === String(id); })) list.push(clone(item));
  };
  back('jobs', p.jobId);
  p.cardIds.forEach(function (id) { back('boardCards', id); });
  localList(proj, 'jobs').sort(function (a: any, b: any) { return (a.order || 0) - (b.order || 0); });
  afterChanges(p.projectId, true);
}

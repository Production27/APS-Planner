// Outbound sync: sending this browser's own changes to the shared room.
//
// What is sent:
//   - Jobs, cards, calendar events: whatever differs from the server's copy
//     (src/sync/server-copy.ts), each with the version it was edited from.
//     One batch at a time per project; the server's answer for every item
//     is handled in src/sync/inbound.ts, and anything it didn't take is
//     still different afterwards, so it goes out again by itself.
//   - Board columns, field options, workflow items, header: when the user
//     changed them, one at a time per field, with their revision.
//   - Deletes and activity lines ("ops"): queued until answered. A delete
//     names the version of what it deletes; if someone changed that since, the
//     server keeps it and the person is told. An activity line has an id the
//     server remembers, so sending one twice does nothing.
// Nothing is sent before the snapshot that follows each (re)connect has been
// merged in, so what goes out is always based on what the server has now.
// Everything unconfirmed is also kept on this device, from before it is sent
// (src/sync/outbox.ts).
//
// Wire contract: worker/src/sync-wire.ts. Receiving: src/sync/inbound.ts.
import { setSyncIndicator, refreshSyncIndicator } from './connection';
import { USERNAME_KEY, DISPLAY_NAME_KEY, getStoredDisplayName, setStoredSessionToken } from '../auth/session';
import { renderActivityLogSidebar } from '../app/activity-log';
import { hasMinTier } from '../auth/permissions';
import { alignActiveProject } from '../app/project';
import { clone, same, patchInPlace } from './merge';
import { serverCopy, unsavedItems, unsavedFields, copyVersion, fieldValue, setFieldValue, startCreating, itemKey, sendTidied, localList } from './server-copy';
import { openOutbox, saveUnsent, setAsideWaiting, restoreNumber } from './outbox';
import { tellSetAside } from './notices';
import { genId } from '../utils/id';
import { syncCardColumns } from '../core/jobs';
import { advancePendingDelete } from '../app/undo';
import type { SyncKind, FieldName, SaveItemsMessage, SetFieldMessage, DeletedWith } from '../../worker/src/sync-wire';

// Ambient globals this file shares verbatim with other src/ files
// (roomSocket, activeProjectId, projects, saveProjects(),
// mergeTombstones(), etc.) are declared once in src/shared-globals.d.ts,
// not repeated here.
declare global {
  // eslint-disable-next-line no-var
  var localActivityLog: { who: string; what: string; when: number }[];
  function getActiveProject(): any;
  function flushAutoSaveJobForm(): void;
  function flushCardAutosave(): void;
}

const STUCK_AFTER_MS = 8000;
const GIVE_UP_AFTER_MS = 20000;
let stuckWriteTimer: ReturnType<typeof setTimeout> | null = null;
let syncPushTimer: ReturnType<typeof setTimeout> | null = null;

// msgId -> { msg, sentAt } — everything sent and not answered yet, plus the
// ops still waiting to be sent (sentAt 0). Batches and field saves are
// dropped from here when the connection drops: what they carried is still
// unsaved, so it is worked out afresh after the next snapshot. Ops are sent
// again as they are.
export const pendingWrites = new Map<string, { msg: Record<string, unknown>; sentAt: number }>();

export interface SentItem { kind: SyncKind; id: string; base: number | null; content: any }
interface SentBatch { projectId: string; items: SentItem[]; create: boolean }
interface SentField { projectId: string; field: FieldName; value: any; wire: unknown }
const sentBatches = new Map<string, SentBatch>();
const sentFields = new Map<string, SentField>();

// True between a snapshot and the next disconnect. `serverSync`: what the
// server said it speaks (3 = item versions; older servers say nothing).
let ready = false;
let serverSync = 0;
function serverHasVersions(): boolean { return serverSync >= 3; }
export function isReady(): boolean { return ready; }

// Below commenter nothing may be saved, so nothing is sent; the app's own
// tidying up (a missing card, a derived stage) just stays local.
function canSend(): boolean { return hasMinTier('commenter'); }

function newMsgId(): string { return 'm-' + genId(); }

// ---- The save debounce ----

const queuedProjects = new Set<string>();

// Projects are remembered by id, not "whatever is active when the timer
// fires": a save queued just before a project switch still goes where it
// belongs.
function queueSharedSync(projectId?: string): void {
  const id = projectId || activeProjectId;
  if (id) queuedProjects.add(id);
  clearTimeout(syncPushTimer as ReturnType<typeof setTimeout>);
  syncPushTimer = setTimeout(flushPendingRoomPush, 300);
  // On this device at once, not when it is sent: a crash takes no edit along.
  if (keepTimer === null) keepTimer = setTimeout(keepUnsent, 0);
}
let keepTimer: ReturnType<typeof setTimeout> | null = null;
function flushPendingRoomPush(): void {
  clearTimeout(syncPushTimer as ReturnType<typeof setTimeout>);
  syncPushTimer = null;
  const ids = [...queuedProjects];
  queuedProjects.clear();
  ids.forEach(sendChanges);
  if (ids.length) keepUnsent();
}

// Writes what's unconfirmed to this device and updates the indicator.
function keepUnsent(): void {
  if (keepTimer !== null) { clearTimeout(keepTimer); keepTimer = null; }
  alignActiveProject();
  const ops: Record<string, unknown>[] = [];
  pendingWrites.forEach(function (entry, id) { if (!sentBatches.has(id) && !sentFields.has(id)) ops.push(entry.msg); });
  saveUnsent(ops, canSend());
  refreshSyncIndicator();
}

// Without this, a page close/refresh within that 300ms window loses the
// edit entirely: it's already in memory, but the debounced push (and
// the batched local-copy save) never fires. Flush any pending push the moment the tab
// is hidden or about to unload.
function flushPendingSync(): void {
  flushAutoSaveJobForm();
  flushCardAutosave();
  flushPendingRoomPush();
  // The changes themselves first: if storage is nearly full they matter
  // more than the copy of everything else.
  keepUnsent();
  // Last, after the flushes above have saved any in-progress edit.
  flushProjectsToLocalCache({ closing: true });
}
document.addEventListener('visibilitychange', function () {
  if (document.visibilityState === 'hidden') flushPendingSync();
});
window.addEventListener('pagehide', flushPendingSync);

// A full reload rather than a manual in-place reset of every module-level
// global (currentUserRole, currentAssignedProjectId, roomSocket,
// pendingWrites, activeProjectId, ...) — reusing the app's own already-
// proven fresh-boot path is safer than hand-rolling a teardown that has to
// remember every one of them.
function logout(): void {
  if (!window.confirm('Log out of TeamSync?')) return;
  flushPendingSync();
  if (roomSocket) { try { roomSocket.close(); } catch (e) { /* already closed/closing */ } }
  setStoredSessionToken(null);
  localStorage.removeItem(USERNAME_KEY);
  localStorage.removeItem(DISPLAY_NAME_KEY);
  window.location.reload();
}

// ---- Ops: deletes, activity lines ----
function sendRoomMessage(msg: Record<string, unknown>): string {
  const msgId = newMsgId();
  msg.msgId = msgId;
  if (!canSend()) return msgId;
  pendingWrites.set(msgId, { msg: msg, sentAt: 0 });
  sendWaitingOps();
  keepUnsent();
  return msgId;
}
export function sendWaitingOps(): void {
  if (!ready) return;
  [...pendingWrites].forEach(function ([msgId, entry]) {
    if (entry.sentAt) return;
    const projectId = entry.msg.projectId as string;
    // A project being created comes first; the server answers in order.
    if (serverCopy(projectId).creating && !isBatchOut(projectId)) return;
    if (isDelete(entry.msg)) {
      const next = entry.msg.type === 'recordTombstone' && entry.msg.jobId ? readyPhaseDelete(entry.msg) : isOnItsWay(entry.msg) ? 'wait' : 'send';
      if (next === 'drop') pendingWrites.delete(msgId);
      if (next !== 'send') return;
      if (!serverHasVersions()) forOlderServer(entry.msg);
    }
    transmit(entry);
  });
}
function isDelete(msg: Record<string, unknown>): boolean { return msg.type === 'deleteFromMap' || msg.type === 'recordTombstone'; }
export function deletes(msg: Record<string, unknown>): DeletedWith[] { return (msg.also as DeletedWith[]) || []; }
// A save of the same item is still unanswered: the delete has to name the
// version that comes out of it.
function isOnItsWay(msg: Record<string, unknown>): boolean {
  const keys = deletes(msg).map(function (a) { return itemKey(a.kind, a.id); }).concat(itemKey(msg.mapKey as SyncKind, msg.id as string));
  return [...sentBatches.values()].some(function (b) { return b.projectId === msg.projectId && b.items.some(function (it) { return keys.indexOf(itemKey(it.kind, it.id)) !== -1; }); });
}
// This browser's own save of the item went in: what was deleted here is that
// version, not the one before it.
export function ownSaveArrived(projectId: string, kind: SyncKind, id: string, version: number): void {
  pendingWrites.forEach(function (entry) {
    const m = entry.msg;
    if (m.projectId !== projectId || entry.sentAt > 0 || m.type !== 'deleteFromMap') return;
    if (m.mapKey === kind && String(m.id) === id) m.base = version;
    deletes(m).forEach(function (a) { if (a.kind === kind && a.id === id) a.base = version; });
  });
  advancePendingDelete(projectId, kind, id, version);
}
// The delete of a phase goes out once the job is saved without it. If the
// phase is back by then (someone changed it meanwhile), there is no delete.
function readyPhaseDelete(msg: Record<string, unknown>): 'send' | 'wait' | 'drop' {
  const projectId = msg.projectId as string, jobId = String(msg.jobId), phaseId = String(msg.id);
  const proj = projects[projectId], copy = serverCopy(projectId);
  if (!proj) return 'drop';
  if (isBatchOut(projectId)) return 'wait';
  const job = (proj.jobs || []).find(function (j: any) { return j && String(j.id) === jobId; });
  if (!job) return 'drop';           // deleted since, its cards with it
  const cards = deletes(msg);
  if ((job.phases || []).some(function (p: any) { return p && String(p.id) === phaseId; })) {
    [phaseId].concat(cards.map(function (c) { return c.id; })).forEach(function (id) { if (proj.deletedIds) delete proj.deletedIds[id]; });
    cards.forEach(function (c) {
      const card = copy.items.boardCards.get(c.id);
      const list = localList(proj, 'boardCards');
      if (card && !list.some(function (x: any) { return x && String(x.id) === c.id; })) list.push(clone(card));
    });
    return 'drop';
  }
  if (unsavedItems(projectId).some(function (u) { return u.kind === 'jobs' ? u.item.id === job.id : u.kind === 'boardCards' && u.item.jobId === job.id; })) return 'wait';
  msg.base = copyVersion(projectId, 'jobs', jobId);
  msg.restore = restoreNumber();
  msg.also = cardsOfPhase(projectId, jobId, phaseId)
    .concat(cards.filter(function (c) { return copy.items.boardCards.has(c.id); }).map(function (c) { return { kind: c.kind, id: c.id, base: copyVersion(projectId, c.kind, c.id) }; }))
    .filter(function (c, i, all) { return all.findIndex(function (x) { return x.id === c.id; }) === i; });
  return 'send';
}
// The server's cards of a phase that aren't in use here any more.
function cardsOfPhase(projectId: string, jobId: string, phaseId: string): DeletedWith[] {
  const here = new Set((projects[projectId].boardCards || []).map(function (c: any) { return c && String(c.id); }));
  const out: DeletedWith[] = [];
  serverCopy(projectId).items.boardCards.forEach(function (c, id) {
    if (String(c.jobId) === jobId && String(c.phaseId) === phaseId && !here.has(id)) out.push({ kind: 'boardCards', id: id, base: c.updatedAt || 0 });
  });
  return out;
}
// A server from before sync version 3 deletes one item per message.
function forOlderServer(msg: Record<string, unknown>): void {
  const also = deletes(msg);
  delete msg.also;
  also.forEach(function (a) {
    const one = { type: 'deleteFromMap', projectId: msg.projectId, mapKey: a.kind, id: a.id, base: a.base, msgId: newMsgId() };
    pendingWrites.set(one.msgId, { msg: one, sentAt: 0 });
    transmit(pendingWrites.get(one.msgId)!);
  });
}
function isBatchOut(projectId: string): boolean {
  return [...sentBatches.values()].some(function (b) { return b.projectId === projectId; });
}
function transmit(entry: { msg: Record<string, unknown>; sentAt: number }): void {
  if (!roomSocket || roomSocket.readyState !== 1) return;
  entry.sentAt = Date.now();
  try { roomSocket.send(JSON.stringify(entry.msg)); } catch (err) { console.error('Failed to send room message', err); }
  armStuckWriteWatch();
}
function track(msg: Record<string, unknown>): void {
  const entry = { msg: msg, sentAt: 0 };
  pendingWrites.set(msg.msgId as string, entry);
  keepUnsent();
  transmit(entry);
}

// ---- Sending a project's changes ----

// Sends everything unsaved in the project, unless a batch for it is still
// waiting for its answer (the answer calls this again).
function sendChanges(projectId: string): void {
  const proj = projects[projectId];
  if (!proj || !canSend()) return;
  if (projectId === activeProjectId) alignActiveProject();
  if (!ready || isWaitingForRetry(projectId)) return;
  if (isBatchOut(projectId)) return;
  try {
    const create = serverCopy(projectId).creating;
    bringAlong(projectId);
    const changed = unsavedItems(projectId);
    if (changed.length || create) sendBatch(projectId, changed, create);
    if (!create) sendFields(projectId);
  } catch (e) {
    console.error(e);
    setSyncIndicator('problem', 'Save failed: ' + (e as Error).message);
  }
}

// A changed job takes its cards along: a missing one that was filled in here,
// or a stage that follows from its new dates.
function bringAlong(projectId: string): void {
  const jobIds = new Set(unsavedItems(projectId).filter(function (u) { return u.kind === 'jobs'; }).map(function (u) { return String(u.item.id); }));
  if (!jobIds.size || !hasMinTier('editor')) return;
  if (projectId === activeProjectId) syncCardColumns();
  sendTidied(projectId, jobIds);
}

function sendBatch(projectId: string, changed: { kind: SyncKind; item: any }[], create: boolean): void {
  const msgId = newMsgId();
  const msg: SaveItemsMessage = { type: 'upsertProjectBatch', projectId: projectId, msgId: msgId, jobs: [], boardCards: [], calendarEvents: [], base: { jobs: {}, boardCards: {}, calendarEvents: {} } };
  const items: SentItem[] = changed.map(function (u) {
    const id = String(u.item.id);
    const base = copyVersion(projectId, u.kind, id);
    const content = clone(u.item);
    // The server assigns the real version. This stamp is only read by a
    // server older than sync version 3, which keeps the newer of the two.
    content.updatedAt = Math.max(Date.now(), (base || 0) + 1);
    msg[u.kind].push(content);
    msg.base![u.kind][id] = base;
    return { kind: u.kind, id: id, base: base, content: content };
  });
  if (create) {
    msg.create = true;
    msg.name = projects[projectId].name;
    msg.header = headerForWire(projects[projectId]);
  }
  sentBatches.set(msgId, { projectId: projectId, items: items, create: create });
  items.forEach(function (it) { serverCopy(projectId).unanswered.set(itemKey(it.kind, it.id), it.content); });
  track(msg as unknown as Record<string, unknown>);
  if (create) sendWaitingOps();
}

const FIELD_MESSAGE: Record<FieldName, SetFieldMessage['type']> = { boardColumns: 'setBoardColumns', fieldOptions: 'setFieldOptions', header: 'setHeader', workflowItems: 'setWorkflowItems' };

function headerForWire(proj: any): Record<string, unknown> {
  return Object.assign({}, proj.header, { title: (proj.header && proj.header.title) || proj.name });
}
function sendFields(projectId: string): void {
  unsavedFields(projectId).forEach(function (field) {
    if ([...sentFields.values()].some(function (s) { return s.projectId === projectId && s.field === field; })) return;
    const proj = projects[projectId];
    const msgId = newMsgId();
    const value = clone(fieldValue(proj, field));
    const wire = field === 'header' ? headerForWire(proj) : value;
    const known = serverCopy(projectId).fields[field];
    const msg: SetFieldMessage = { type: FIELD_MESSAGE[field], projectId: projectId, msgId: msgId, value: wire, baseFieldRevision: known.rev, exact: true };
    if (field === 'header') {
      msg.name = proj.name;
      // An older server doesn't read the name there.
      if (!serverHasVersions() && known.value && known.value.name !== proj.name) sendRoomMessage({ type: 'renameProject', projectId: projectId, name: proj.name });
    }
    sentFields.set(msgId, { projectId: projectId, field: field, value: value, wire: wire });
    serverCopy(projectId).unanswered.set(field, value);
    track(msg as unknown as Record<string, unknown>);
  });
}

// ---- Answers and disconnects (called from inbound.ts / connection.ts) ----

function clearPendingWrite(msgId: string): void {
  pendingWrites.delete(msgId);
  sentBatches.delete(msgId);
  sentFields.delete(msgId);
  if (pendingWrites.size === 0 && stuckWriteTimer) { clearTimeout(stuckWriteTimer); stuckWriteTimer = null; }
}
// Takes the message off the waiting list and says what it was.
export function takeAnswered(msgId: string): { batch?: SentBatch; field?: SentField; op?: Record<string, unknown> } {
  const entry = pendingWrites.get(msgId);
  const out = { batch: sentBatches.get(msgId), field: sentFields.get(msgId), op: entry && entry.msg };
  clearPendingWrite(msgId);
  return out;
}

// The snapshot is in: send everything that's waiting.
export function connectionReady(sync: number): void {
  ready = true;
  serverSync = sync;
  retries.clear();
  sendWaitingOps();
  Object.keys(projects).forEach(sendChanges);
  keepUnsent();
}
export function connectionLost(): void {
  ready = false;
  // What they carried stays in `unanswered`: it may have arrived.
  sentBatches.forEach(function (_batch, msgId) { pendingWrites.delete(msgId); });
  sentFields.forEach(function (_f, msgId) { pendingWrites.delete(msgId); });
  sentBatches.clear();
  sentFields.clear();
  pendingWrites.forEach(function (entry) { entry.sentAt = 0; });
  if (stuckWriteTimer) { clearTimeout(stuckWriteTimer); stuckWriteTimer = null; }
}

// The server couldn't save (its storage failed): try again a little later,
// waiting longer each time.
const RETRY_AFTER_MS = [2000, 5000, 15000, 30000];
const retries = new Map<string, { count: number; timer: ReturnType<typeof setTimeout> | null }>();
function isWaitingForRetry(projectId: string): boolean { const r = retries.get(projectId); return !!(r && r.timer); }
export function retryLater(projectId: string, op?: Record<string, unknown>): void {
  if (op) pendingWrites.set(op.msgId as string, { msg: op, sentAt: -1 });
  const r = retries.get(projectId) || { count: 0, timer: null };
  retries.set(projectId, r);
  setSyncIndicator('problem', 'The server could not save your last change. It is kept here and will be tried again.');
  if (r.timer) return;
  r.timer = setTimeout(function () {
    r.timer = null;
    if (!ready) return;
    pendingWrites.forEach(function (entry) { if (entry.sentAt === -1 && entry.msg.projectId === projectId) entry.sentAt = 0; });
    sendWaitingOps();
    sendChanges(projectId);
    if (!hasPendingWriteForProject(projectId)) { retries.delete(projectId); refreshSyncIndicator(); }
  }, RETRY_AFTER_MS[Math.min(r.count++, RETRY_AFTER_MS.length - 1)]);
}
export function savedFine(projectId: string): void {
  const r = retries.get(projectId);
  if (r && !r.timer) retries.delete(projectId);
}
export function isRetrying(): boolean { return retries.size > 0; }

// A backup was restored: what was changed here before that and isn't saved
// yet goes back to what the server had, so the snapshot replaces it, and the
// person is told. Items and projects that are new stay and are sent.
export function setAsideUnsaved(): void {
  const items: { projectId: string; kind: SyncKind; mine: any; base: any }[] = [];
  let other = false;
  Object.keys(projects).forEach(function (projectId) {
    const copy = serverCopy(projectId);
    if (copy.creating) return;
    unsavedItems(projectId).forEach(function (u) {
      const base = copy.items[u.kind].get(String(u.item.id));
      if (!base) return;
      items.push({ projectId: projectId, kind: u.kind, mine: clone(u.item), base: base });
      patchInPlace(u.item, base);
    });
    unsavedFields(projectId).forEach(function (f) { other = true; setFieldValue(projects[projectId], f, copy.fields[f].value); });
    copy.editedFields.clear();
    copy.unanswered.clear();
  });
  pendingWrites.forEach(function (entry, id) {
    // Already sent: it reached the server before the restore, or is
    // answered like any other.
    if (entry.sentAt > 0 || serverCopy(entry.msg.projectId as string).creating) return;
    if (entry.msg.type !== 'logActivity') other = true;
    pendingWrites.delete(id);
  });
  tellSetAside(items, other);
  setAsideWaiting();
}

// A project that no longer exists has nothing left to send.
export function dropProjectWrites(projectId: string): void {
  queuedProjects.delete(projectId);
  retries.delete(projectId);
  [...pendingWrites].forEach(function ([msgId, entry]) { if (entry.msg.projectId === projectId) clearPendingWrite(msgId); });
}

// When the oldest unanswered message was sent; null if there is none.
export function oldestUnanswered(): number | null {
  let oldest: number | null = null;
  pendingWrites.forEach(function (entry) { if (entry.sentAt > 0 && (oldest === null || entry.sentAt < oldest)) oldest = entry.sentAt; });
  return oldest;
}

// Another try for a delete the server answered with something newer.
export function sendAgain(op: Record<string, unknown>): void { pendingWrites.set(op.msgId as string, { msg: op, sentAt: 0 }); }

// Is a save of this item or field still waiting for its answer?
export function isUnanswered(projectId: string, kind: SyncKind | null, id: string): boolean {
  if (!kind) return [...sentFields.values()].some(function (f) { return f.projectId === projectId && f.field === id; });
  return [...sentBatches.values()].some(function (b) { return b.projectId === projectId && b.items.some(function (it) { return it.kind === kind && it.id === id; }); });
}

// Ids with a delete on its way to the server.
export function pendingDeleteIds(projectId: string): string[] {
  const ids: string[] = [];
  pendingWrites.forEach(function (entry) {
    const m = entry.msg;
    if (m.projectId === projectId && isDelete(m)) ids.push(String(m.id), ...deletes(m).map(function (a) { return a.id; }));
  });
  return ids;
}

function armStuckWriteWatch(): void {
  if (stuckWriteTimer) return;
  stuckWriteTimer = setTimeout(function () {
    stuckWriteTimer = null;
    const oldest = oldestUnanswered();
    if (oldest === null) return;
    const age = Date.now() - oldest;
    if (age >= STUCK_AFTER_MS) {
      console.error('Room sync stuck — ' + pendingWrites.size + ' change(s) not yet confirmed by the server after 8+ seconds.');
      setSyncIndicator('problem', 'Your last change isn’t confirmed yet. It is kept here and will be sent again.');
      // The connection may be dead without the browser knowing: start over,
      // which sends whatever is still unsaved.
      if (age >= GIVE_UP_AFTER_MS && roomSocket && roomSocket.reconnect) { roomSocket.reconnect(); return; }
    }
    armStuckWriteWatch();
  }, STUCK_AFTER_MS);
}

// True while this project has a change the server hasn't confirmed.
function hasPendingWriteForProject(projectId: string): boolean {
  if (queuedProjects.has(projectId)) return true;
  for (const entry of pendingWrites.values()) if (entry.msg.projectId === projectId) return true;
  return false;
}

// Sends what changed in one project now, without the debounce.
function pushProjectToShared(projectId: string): void {
  sendChanges(projectId);
  keepUnsent();
}
// First save of a project made in this browser: its name, header and
// everything in it.
function createProjectOnServer(projectId: string): void {
  startCreating(projectId);
  pushProjectToShared(projectId);
}

// ---- Startup ----

// Picks up what an earlier visit (or a tab closed just now) couldn't send.
// `changed` is called with the projects whose data changed here.
export function initOutbox(changed: (projectIds: string[]) => void): void {
  openOutbox(isReady, function (adopted) {
    // Deletes with nothing to compare came from an older version of the app,
    // before they carried what they deleted: they go by the copy here.
    adopted.ops.forEach(function (op) {
      if (isDelete(op) && op.base === undefined) op.base = op.type === 'deleteFromMap' ? copyVersion(op.projectId as string, op.mapKey as SyncKind, op.id as string) : null;
    });
    adopted.ops.forEach(function (op) { if (!pendingWrites.has(op.msgId as string)) pendingWrites.set(op.msgId as string, { msg: op, sentAt: 0 }); });
    if (adopted.projectIds.length) changed(adopted.projectIds);
    keepUnsent();
    sendWaitingOps();
    adopted.projectIds.forEach(function (id) { queueSharedSync(id); });
  });
}

// Explicit, targeted deletes for one job/card/calendar event — the only
// things that actually remove a key from the shared data, called at the
// exact moment the user deletes something. Also tombstones the id, since
// a stale tab's later routine upsert could otherwise resurrect the very
// thing just deleted here (see the comment above pushProjectToShared()).
function tombstoneHere(projectId: string, ids: string[]): void {
  const proj = projects[projectId];
  if (!proj) return;
  const add: Record<string, number> = {};
  ids.forEach(function (id) { add[id] = Date.now(); });
  proj.deletedIds = mergeTombstones(proj.deletedIds, add);
}
// `what`: the version that was deleted and everything that goes with it; for
// a delete that waited (Undo), as they were when it was asked for.
export function deleteItem(projectId: string, kind: SyncKind, id: string, what: { base: number | null; also: DeletedWith[]; restore?: number }): void {
  tombstoneHere(projectId, [id].concat(what.also.map(function (a) { return a.id; })));
  sendRoomMessage({ type: 'deleteFromMap', projectId: projectId, mapKey: kind, id: id, base: what.base, also: what.also, restore: what.restore });
}
function deleteFromSharedMap(projectId: string | null, mapKey: string, id: string | number): void {
  if (!projectId) return;
  const keyMap: Record<string, SyncKind> = { jobsMap: 'jobs', boardCardsMap: 'boardCards', calendarEventsMap: 'calendarEvents' };
  const kind = keyMap[mapKey] || mapKey as SyncKind;
  const copy = serverCopy(projectId), base = copyVersion(projectId, kind, String(id));
  copy.localOnly.delete(itemKey(kind, String(id)));
  // The server never had it.
  if (base === null && !copy.unanswered.has(itemKey(kind, String(id)))) { tombstoneHere(projectId, [String(id)]); return; }
  deleteItem(projectId, kind, String(id), { base: base, also: kind === 'jobs' ? jobCardsAsDeleted(projectId, String(id)) : [], restore: restoreNumber() });
}
// The versions of a job's cards, as this browser knows them now.
export function jobCardsAsDeleted(projectId: string, jobId: string): DeletedWith[] {
  const ids = new Set<string>(), copy = serverCopy(projectId);
  copy.items.boardCards.forEach(function (c, id) { if (String(c.jobId) === jobId) ids.add(id); });
  copy.unanswered.forEach(function (c, key) { if (c && key === itemKey('boardCards', String(c.id)) && String(c.jobId) === jobId) ids.add(String(c.id)); });
  return [...ids].map(function (id) { return { kind: 'boardCards' as SyncKind, id: id, base: copyVersion(projectId, 'boardCards', id) }; });
}
function deleteJobFromShared(projectId: string, jobId: string | number): void { deleteFromSharedMap(projectId, 'jobsMap', jobId); }
// Signatures below match the ambient declarations already made by
// src/views/board.ts/calendar.ts — TypeScript's global declaration
// merging requires this file's real implementation to match exactly.
function deleteCardFromShared(projectId: string | null, cardId: string): void { deleteFromSharedMap(projectId, 'boardCardsMap', cardId); }
function deleteCalendarEventFromShared(projectId: string | null, eventId: string): void { deleteFromSharedMap(projectId, 'calendarEventsMap', eventId); }

// A phase isn't an item of its own: it goes with the next save of its job.
// This says it was deleted on purpose, and takes its card. Sent after that
// save (readyPhaseDelete() above).
function deletePhaseFromShared(projectId: string, jobId: string, phaseId: string): void {
  if (!projects[projectId]) return;
  alignActiveProject();
  const cards = cardsOfPhase(projectId, jobId, phaseId);
  tombstoneHere(projectId, [phaseId].concat(cards.map(function (c) { return c.id; })));
  sendRoomMessage({ type: 'recordTombstone', projectId: projectId, id: phaseId, jobId: jobId, base: null, also: cards });
}

// Board columns, field options, workflow items and the header: only the
// functions that change one of them on purpose call these.
function pushFieldToShared(projectId: string, fieldKey: FieldName): void {
  if (!projects[projectId]) return;
  serverCopy(projectId).editedFields.add(fieldKey);
  // Every job has a task for every board: they change with the Boards.
  if (fieldKey === 'boardColumns' && hasMinTier('editor')) sendTidied(projectId);
  pushProjectToShared(projectId);
}
function pushBoardColumnsToShared(projectId: string): void { pushFieldToShared(projectId, 'boardColumns'); }
function pushFieldOptionsToShared(projectId: string): void { pushFieldToShared(projectId, 'fieldOptions'); }
function pushWorkflowItemsToShared(projectId: string): void { pushFieldToShared(projectId, 'workflowItems'); }
function pushHeaderToShared(projectId: string): void { pushFieldToShared(projectId, 'header'); }

// `eventId`: the calendar event it names (one that isn't open to everyone is
// never named: logEvent() in src/views/calendar-event-form.ts).
function logActivity(actionText: string, eventId?: string): void {
  const p = getActiveProject();
  if (!p) return;
  const name = getStoredDisplayName() || 'Someone';
  const entry = { who: name, what: actionText, when: Date.now() };

  // Always keep a local copy so it works even when offline
  localActivityLog.push(entry);
  while (localActivityLog.length > 50) localActivityLog.shift();

  sendRoomMessage({ type: 'logActivity', projectId: p.id, who: name, what: actionText, when: entry.when, eventId: eventId });

  const sidebar = document.getElementById('activitySidebar');
  if (sidebar && !sidebar.classList.contains('collapsed')) {
    renderActivityLogSidebar();
  }
}

function pushRoomState(): void {
  if (activeProjectId) pushProjectToShared(activeProjectId);
}

export {
  queueSharedSync,
  flushPendingRoomPush,
  flushPendingSync,
  logout,
  sendRoomMessage,
  armStuckWriteWatch,
  clearPendingWrite,
  hasPendingWriteForProject,
  pushProjectToShared,
  createProjectOnServer,
  keepUnsent,
  deleteFromSharedMap,
  deleteJobFromShared,
  deleteCardFromShared,
  deleteCalendarEventFromShared,
  deletePhaseFromShared,
  pushFieldToShared,
  pushBoardColumnsToShared,
  pushFieldOptionsToShared,
  pushWorkflowItemsToShared,
  pushHeaderToShared,
  logActivity,
  pushRoomState,
};

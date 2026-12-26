// Inbound sync: what the server sends, merged into what's here.
//
// Snapshots (on every connect), deltas (one change) and the answer to a
// save that clashed all go through receiveItem()/receiveField(), so there
// is one rule: something with no unsent change here is simply replaced;
// something with one is merged (src/sync/merge.ts), item by item and field
// by field. Whatever is still different afterwards is sent again
// (src/sync/outbound.ts).
//
// The live arrays (jobs, boardCards, ...) are always brought up to date at
// once, also while a form is open or something is being dragged; only the
// redraw waits (pendingRemoteRefresh). Existing objects are updated in
// place, so a drag or form holding on to a job or task keeps the live one.
import { isBusyEditing, connectionCaughtUp } from './connection';
import { renderPresenceAvatars, PresenceUser } from './presence';
import {
  queueSharedSync, createProjectOnServer, deletePhaseFromShared, keepUnsent, takeAnswered, deletes, isUnanswered, ownSaveArrived, sendAgain,
  connectionReady, sendWaitingOps, retryLater, savedFine, pendingDeleteIds, dropProjectWrites, isReady, setAsideUnsaved, SentItem,
} from './outbound';
import { serverCopy, forgetProject, fieldValue, setFieldValue, itemKey, copyVersion, unsavedItems, unsavedFields, knownItem, forgetTidying, sameEdit, localList } from './server-copy';
import { tidy } from './tidy';
import { adoptWaiting, isNewRestore, restoreNumber } from './outbox';
import { merge3, clone, same, sameItem, patchInPlace, settleUnanswered, differences } from './merge';
import { tellLost, visibleChanges, itemName, notify } from './notices';
import { heldDelete, heldDeleteIds } from '../app/undo';
import { startCleanAfterWipe } from '../app/local-store';
import { SYNC_KINDS, FIELD_NAMES } from '../../worker/src/sync-wire';
import type { SyncKind, FieldName, WireProject, WireProjectDelta, AckMessage, ErrorMessage, ItemResult } from '../../worker/src/sync-wire';
import { isGanttReorderAnimating, GANTT_REORDER_MS } from '../views/gantt-reorder';
import { renderGantt } from '../views/gantt';
import { renderBoard } from '../views/board';
import { ensureCalendarEventIds } from '../views/calendar-events';
import { closeLostCalendarEvent } from '../views/calendar-event-form';
import { renderCalendar } from '../views/calendar';
import { hasUnsavedJobEdits, refreshJobFormIfOpen } from '../views/job-form';
import { DEFAULT_THEME_COLOR, applyProjectBgVisual } from '../app/theme';
import { ensureCardIds, ensureJobAndTaskIds } from '../core/jobs';
import { Job } from '../core/types';
import { enforceFixedProjectSet, alignActiveProject, showLiveArrays, leaveActiveProject } from '../app/project';
import { renderActivityLogSidebar } from '../app/activity-log';
import { isPanelActive } from '../utils/ui';
import { renderMyChecklist } from '../views/checklist';
import { renderReportsIfActive } from '../views/reports';
import { renderJobListWhenVisible } from '../views/job-list';
import { renderJobChatIfShown } from '../views/job-chat';
import { refreshVisibleStage } from '../app/stage-today';
import { refreshNotifications } from '../app/notifications';
import { maintenancePushed } from '../app/maintenance';

// Ambient globals this file shares verbatim with other src/ files
// (roomEverConnected, activeProjectId, projects, latestPresenceUsers,
// mergeTombstones(), renderJobList(), etc.) are declared once in
// src/shared-globals.d.ts, not repeated here.
declare global {
  // eslint-disable-next-line no-var
  var pendingRemoteRefresh: boolean;
  function enforceProjectScopeForRole(): void;
  function loadActiveProjectData(): void;
  function renderAll(): void;
  function hideFreshLoadOverlay(): void;
  function updateJobCount(): void;
  function refreshArchivedJobsListIfOpen(): void;
}

function handleRoomMessage(msg: any): void {
  if (!msg || typeof msg.type !== 'string') return;
  switch (msg.type) {
    case 'snapshot': {
      // Everything here is from before all company data was deleted: merge and send nothing.
      if (startCleanAfterWipe(msg.wiped)) { if (roomSocket) roomSocket.close(); return; }
      const isFirst = !roomEverConnected;
      roomEverConnected = true;
      if (isNewRestore(msg.restore)) { alignActiveProject(); setAsideUnsaved(); }
      applyRoomSnapshot(msg.projects || {}, isFirst);
      connectionReady(typeof msg.sync === 'number' ? msg.sync : 0);
      connectionCaughtUp(typeof msg.sync === 'number' ? msg.sync : 0);
      refreshNotifications();
      return;
    }
    case 'delta':
      applyRoomDelta(msg.projects || {});
      refreshNotifications();
      return;
    case 'presence':
      latestPresenceUsers = msg.users || [];
      renderPresenceAvatars();
      return;
    case 'maintenance': maintenancePushed(msg.status); return;
    case 'ack': handleAck(msg); return;
    // Someone changed the same field first. The snapshot right behind this
    // brings their version; ours is merged into it and sent again.
    case 'rejected': forgetSent(takeAnswered(msg.msgId)); return;
    case 'error': handleError(msg); return;
  }
}

// ===== One item from the server =====

function normalizeIncoming(kind: SyncKind, item: any): any {
  if (kind === 'jobs') { ensureJobAndTaskIds([item] as Job[]); if (!item.notes) item.notes = ''; }
  else if (kind === 'boardCards') ensureCardIds([item]);
  else ensureCalendarEventIds([item]);
  return item;
}

// The server answered: what was sent is no longer up in the air.
function forgetSent(answered: ReturnType<typeof takeAnswered>): void {
  const b = answered.batch, f = answered.field;
  if (b && projects[b.projectId]) b.items.forEach(function (it) { serverCopy(b.projectId).unanswered.delete(itemKey(it.kind, it.id)); });
  if (f && projects[f.projectId]) serverCopy(f.projectId).unanswered.delete(f.field);
}

// Projects where two people put the jobs in another order at the same time.
const orderClash = new Set<string>();
// Half of each would be nobody's order: the one already saved stays.
// `before`: the places of the jobs that just went in with this browser's.
function settleOrder(projectId: string, before?: Map<string, number>): boolean {
  if (!orderClash.delete(projectId)) return false;
  const known = serverCopy(projectId).items.jobs;
  localList(projects[projectId], 'jobs').forEach(function (job) {
    const id = String(job.id), copy = known.get(id);
    const place = before && before.has(id) ? before.get(id) : copy && copy.order;
    if (place !== undefined) job.order = place;
  });
  notify('Someone else rearranged the jobs at the same time, so their order was kept.');
  return true;
}

// Phases made here that the job doesn't have now, because the other person
// divided it up first (takeTheirLayout() in merge.ts). Their cards go too.
function dropPhases(projectId: string, jobId: string, phaseIds: string[]): void {
  const proj = projects[projectId], copy = serverCopy(projectId);
  if (projectId === activeProjectId) alignActiveProject();
  phaseIds.forEach(function (phaseId) {
    localList(proj, 'boardCards').slice().forEach(function (card) {
      if (!card || String(card.jobId) !== jobId || String(card.phaseId) !== phaseId) return;
      const known = copy.items.boardCards.get(String(card.id));
      // The job's own card goes where it is on the server.
      if (known && String(known.phaseId) !== phaseId) { card.phaseId = known.phaseId || null; card.title = known.title; return; }
      const cards = localList(proj, 'boardCards');
      cards.splice(cards.indexOf(card), 1);
      copy.localOnly.delete(itemKey('boardCards', card.id));
    });
  });
  // One of those cards may have reached the server; let the rest of this
  // message be dealt with first.
  setTimeout(function () {
    phaseIds.forEach(function (phaseId) { deletePhaseFromShared(projectId, jobId, phaseId); });
  }, 0);
}

// Takes in the server's version of one item. True if anything here changed.
function receiveItem(projectId: string, kind: SyncKind, incoming: any, at?: Map<string, any>): boolean {
  const proj = projects[projectId];
  const id = String(incoming.id);
  // A job deleted here a moment ago, still undoable: keep the held copy up
  // to date, so Undo brings back the current job.
  const held = heldDelete(projectId, kind, id);
  const theirs = normalizeIncoming(kind, clone(incoming));
  const copy = serverCopy(projectId);
  const key = itemKey(kind, id);
  let base = knownItem(projectId, kind, id);
  const sent = copy.unanswered.get(key);
  if (sent) {
    base = settleUnanswered(base, sent, theirs);
    if (sameItem(sent, theirs)) ownSaveArrived(projectId, kind, id, theirs.updatedAt || 0);
    if (!isUnanswered(projectId, kind, id)) copy.unanswered.delete(key);
  }
  copy.items[kind].set(id, theirs);
  copy.refused.delete(key);
  forgetTidying(projectId, kind, id);
  // Deleted here: the server's answer to that decides.
  if (!held && proj.deletedIds && proj.deletedIds[id]) return false;

  const list = localList(proj, kind);
  const mine = held || (at ? at.get(id) : list.find(function (x) { return x && String(x.id) === id; }));
  if (!mine) { list.push(clone(theirs)); return true; }
  let next = theirs;
  if (!base || !sameItem(mine, base)) {
    const result = merge3(kind, base, mine, theirs);
    next = result.merged;
    tellLost(projectId, kind, mine, result.lost);
    if (kind === 'jobs' && result.lost.some(function (l) { return l.path.length === 1 && l.path[0] === 'order'; })) orderClash.add(projectId);
    if (result.droppedPhases.length) dropPhases(projectId, id, result.droppedPhases);
  }
  const changed = !sameItem(mine, next);
  if (changed) patchInPlace(mine, next);
  mine.updatedAt = theirs.updatedAt;
  return changed && !held;
}

// The server no longer has this item, or (`hidden`) it isn't for this person
// any more: it goes from here, and nothing is sent about it.
function receiveRemoval(projectId: string, kind: SyncKind, id: string, hidden = false): boolean {
  const proj = projects[projectId];
  const copy = serverCopy(projectId);
  const known = copy.items[kind].get(id);
  copy.items[kind].delete(id);
  copy.unanswered.delete(itemKey(kind, id));
  copy.refused.delete(itemKey(kind, id));
  forgetTidying(projectId, kind, id);
  const held = heldDelete(projectId, kind, id);
  if (held) { heldDelete(projectId, kind, id, true); return false; }
  // Its cards go right after it: what was changed on them, or in the open job
  // form, counts as changes to the job, so there is one notice.
  const cardOrFormEdits = hidden && kind === 'jobs' && (hasUnsavedJobEdits(id) || localList(proj, 'boardCards').some(function (c) {
    const was = c && String(c.jobId) === id && copy.items.boardCards.get(String(c.id));
    return !!was && visibleChanges(projectId, 'boardCards', c, differences('boardCards', c, was)).length > 0;
  }));
  // Cards the app made here for this job (src/sync/tidy.ts) go with it.
  if (kind === 'jobs') localList(proj, 'boardCards').slice().forEach(function (c) {
    if (!c || String(c.jobId) !== id || !copy.localOnly.delete(itemKey('boardCards', c.id))) return;
    proj.boardCards!.splice(proj.boardCards!.indexOf(c), 1);
  });
  const list = localList(proj, kind);
  const at = list.findIndex(function (x) { return x && String(x.id) === id; });
  if (at === -1) return false;
  const mine = list[at];
  list.splice(at, 1);
  // Not worth a word for a card: it goes when its job or phase goes.
  const lost = cardOrFormEdits || (kind !== 'boardCards' && visibleChanges(projectId, kind, mine, known ? differences(kind, mine, known) : [{ path: ['name'], mine: '', theirs: '' }]).length > 0);
  const windowClosed = hidden && kind === 'calendarEvents' && closeLostCalendarEvent(id);
  if (lost) {
    notify(itemName(projectId, kind, mine) + (hidden ? ' isn’t shared with you any more' : ' was deleted by someone else') + ', so your last change to it was not saved.');
  } else if (windowClosed) notify(itemName(projectId, kind, mine) + ' isn’t shared with you any more, so it was closed.');
  // At once, also while typing: nothing typed from here on could be saved.
  if (hidden && kind === 'jobs') refreshJobFormIfOpen(id, lost);
  return true;
}

// The server's value of a whole-project field, and its revision.
function receiveField(projectId: string, field: FieldName, value: any, rev: number): boolean {
  const proj = projects[projectId];
  const copy = serverCopy(projectId);
  let base = copy.fields[field].value;
  const sent = copy.unanswered.get(field);
  if (sent !== undefined) {
    base = settleUnanswered(base, sent, value);
    if (!isUnanswered(projectId, null, field)) copy.unanswered.delete(field);
  }
  copy.fields[field] = { value: clone(value), rev: rev };
  const mine = fieldValue(proj, field);
  let next = value;
  if (copy.editedFields.has(field)) {
    const result = merge3('field', base, mine, value);
    next = result.merged;
    tellLost(projectId, 'field', null, result.lost, FIELD_NAME[field]);
  }
  if (same(mine, next)) return false;
  setFieldValue(proj, field, next);
  return true;
}
const FIELD_NAME: Record<FieldName, string> = { boardColumns: 'Boards', fieldOptions: 'Field choices', workflowItems: 'Workflow', header: 'Project' };

// The fields present in a snapshot or delta.
function receiveFields(projectId: string, remote: WireProject): { changed: boolean; listChanged: boolean } {
  const proj = projects[projectId];
  const revs = remote.fieldRevisions || {} as Record<FieldName, number>;
  const rev = function (f: FieldName): number { return typeof revs[f] === 'number' ? revs[f] : serverCopy(projectId).fields[f].rev; };
  let changed = false, listChanged = false;
  // An empty column list means "none stored yet", not "all deleted".
  if (Array.isArray(remote.boardColumns) && remote.boardColumns.length) changed = receiveField(projectId, 'boardColumns', remote.boardColumns, rev('boardColumns')) || changed;
  if (Array.isArray(remote.workflowItems)) changed = receiveField(projectId, 'workflowItems', remote.workflowItems, rev('workflowItems')) || changed;
  if (remote.fieldOptions && typeof remote.fieldOptions === 'object') {
    // Choices this browser knows that the server never stored stay.
    changed = receiveField(projectId, 'fieldOptions', safeMergeInto(Object.assign({}, serverCopy(projectId).fields.fieldOptions.value), remote.fieldOptions), rev('fieldOptions')) || changed;
  }
  if (remote.header || typeof remote.name === 'string') {
    const known = Object.assign({}, serverCopy(projectId).fields.header.value || fieldValue(proj, 'header'));
    if (typeof remote.name === 'string') known.name = remote.name;
    ['title', 'subtitle', 'theme', 'logo', 'archived'].forEach(function (k) {
      const v = remote.header && remote.header[k];
      if (v !== undefined && v !== null && !(k === 'theme' && !v)) known[k] = v;
    });
    const before = clone(fieldValue(proj, 'header'));
    if (receiveField(projectId, 'header', known, rev('header'))) {
      changed = true;
      const after = fieldValue(proj, 'header');
      listChanged = ['name', 'logo', 'archived'].some(function (k) { return !same(before[k], after[k]); });
      if (projectId === activeProjectId && before.logo !== after.logo) applyProjectBgVisual();
    }
  }
  FIELD_NAMES.forEach(function (f) { if (typeof revs[f] === 'number') serverCopy(projectId).fields[f].rev = revs[f]; });
  proj.fieldRevisions = Object.assign({ boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 }, proj.fieldRevisions, remote.fieldRevisions);
  return { changed: changed, listChanged: listChanged };
}

function sortJobs(proj: any): void {
  proj.jobs.sort(function (a: any, b: any) { return (a.order || 0) - (b.order || 0) || (String(a.id) < String(b.id) ? -1 : 1); });
}

// ===== The server's answers =====

function handleAck(msg: AckMessage): void {
  const answered = takeAnswered(String(msg.msgId));
  forgetSent(answered);
  if (answered.field) {
    const { projectId, field, value } = answered.field;
    if (projects[projectId]) {
      const known = serverCopy(projectId).fields[field];
      const rev = typeof msg.newFieldRevision === 'number' ? msg.newFieldRevision : known.rev + 1;
      serverCopy(projectId).fields[field] = { value: value, rev: rev };
      if (projects[projectId].fieldRevisions) projects[projectId].fieldRevisions[field] = rev;
      savedFine(projectId);
      afterAnswer(projectId, false);
    }
  } else if (answered.batch) {
    const { projectId, items, create } = answered.batch;
    if (!projects[projectId]) return;
    if (create) serverCopy(projectId).creating = false;
    if (projectId === activeProjectId) alignActiveProject();
    let changed = false;
    const places = new Map<string, number>();
    items.forEach(function (it) {
      const result = msg.items && msg.items.find(function (r) { return r.kind === it.kind && String(r.id) === it.id; });
      const was = it.kind === 'jobs' && serverCopy(projectId).items.jobs.get(it.id);
      if (was && was.order !== undefined && result && result.status === 'saved') places.set(it.id, was.order);
      changed = settleItem(projectId, it, result, !msg.items) || changed;
    });
    if (settleOrder(projectId, places)) { sortJobs(projects[projectId]); changed = true; }
    savedFine(projectId);
    if (create) {
      // The project exists now: its columns, options and activity can follow.
      const header = serverCopy(projectId).fields.header;
      if (!header.value) header.value = clone(fieldValue(projects[projectId], 'header'));
    }
    afterAnswer(projectId, changed);
    // Deletes wait for the save before them.
    sendWaitingOps();
  } else {
    if (answered.op && projects[String(answered.op.projectId)]) settleDelete(String(answered.op.projectId), answered.op, msg.items || []);
    keepUnsent();
  }
}

// The answer to a delete. If someone else changed any of it since, nothing
// was deleted and it all comes back here, as it is now.
function settleDelete(projectId: string, op: Record<string, unknown>, items: ItemResult[]): void {
  if (op.type !== 'deleteFromMap' && op.type !== 'recordTombstone') return;
  const proj = projects[projectId], copy = serverCopy(projectId);
  if (projectId === activeProjectId) alignActiveProject();
  const isPhase = op.type === 'recordTombstone';
  const all = deletes(op).slice();
  if (!isPhase) all.push({ kind: op.mapKey as SyncKind, id: String(op.id), base: null });
  if (!items.some(function (r) { return r.status === 'conflict'; })) {
    if (items.some(function (r) { return r.reason === 'hidden'; })) {
      if (proj.deletedIds) all.forEach(function (a) { delete proj.deletedIds![a.id]; });
      notify('That was not deleted, because it isn’t shared with you any more.');
    }
    all.forEach(function (a) { copy.items[a.kind].delete(a.id); copy.unanswered.delete(itemKey(a.kind, a.id)); forgetTidying(projectId, a.kind, a.id); });
    return;
  }
  let changed = false;
  // A phase: the job as it is now decides, see readyPhaseDelete().
  if (!isPhase && proj.deletedIds) {
    all.map(function (a) { return a.id; }).concat(items.map(function (r) { return String(r.id); })).forEach(function (id) { delete proj.deletedIds[id]; });
  }
  items.forEach(function (r) { if (r.item && receiveItem(projectId, r.kind, r.item)) changed = true; });
  if (isPhase) {
    sendAgain(op);
    sendWaitingOps();
  } else {
    const kind = op.mapKey as SyncKind;
    const name = itemName(projectId, kind, copy.items[kind].get(String(op.id)));
    notify(name + (op.restore !== restoreNumber()
      ? ' was not deleted, because a backup was restored after you deleted it. Delete it again if it should go.'
      : ' was not deleted, because someone else changed it. Delete it again if it should still go.'));
  }
  sortJobs(proj);
  if (changed || isPhase) afterAnswer(projectId, true);
}
function afterAnswer(projectId: string, changed: boolean): void {
  if (changed) afterChanges(projectId, true);
  resend(projectId);
  keepUnsent();
}

// What the server did with one item of a batch.
function settleItem(projectId: string, it: SentItem, result: ItemResult | undefined, olderServer: boolean): boolean {
  const proj = projects[projectId];
  const copy = serverCopy(projectId);
  const list = localList(proj, it.kind);
  const mine = heldDelete(projectId, it.kind, it.id) || list.find(function (x) { return x && String(x.id) === it.id; });
  if (!result) {
    // An older server only says "received". If nobody else's version came in
    // since, ours is what it has; otherwise the item stays unsaved and goes
    // out again.
    if (olderServer && mine && copyVersion(projectId, it.kind, it.id) === it.base) copy.items[it.kind].set(it.id, it.content);
    return false;
  }
  switch (result.status) {
    case 'saved':
    case 'same':
      it.content.updatedAt = result.version;
      if (mine) mine.updatedAt = result.version;
      copy.items[it.kind].set(it.id, it.content);
      forgetTidying(projectId, it.kind, it.id);
      ownSaveArrived(projectId, it.kind, it.id, result.version || 0);
      return result.hidden ? receiveRemoval(projectId, it.kind, it.id, true) : false;
    case 'conflict':
    case 'stale':
      return result.item ? receiveItem(projectId, it.kind, result.item) : false;
    case 'deleted':
      return receiveRemoval(projectId, it.kind, it.id);
    case 'refused':
      if (result.reason === 'hidden' && !result.item) return receiveRemoval(projectId, it.kind, it.id, true);
      return settleRefused(projectId, it, result, mine);
  }
  return false;
}

function settleRefused(projectId: string, it: SentItem, result: ItemResult, mine: any): boolean {
  const copy = serverCopy(projectId);
  const name = itemName(projectId, it.kind, it.content);
  if (result.reason === 'invalid') {
    copy.refused.set(itemKey(it.kind, it.id), it.content);
    notify(name + ' could not be saved: something in it isn’t accepted. Change it and it will be tried again.');
    return false;
  }
  if (!result.item) {
    // New, and this account may not add it. A card is only the app filling
    // in for a job without one: keep it here, don't send it again.
    if (it.kind === 'boardCards') { copy.refused.set(itemKey(it.kind, it.id), it.content); return false; }
    const list = localList(projects[projectId], it.kind);
    const at = list.indexOf(mine);
    if (at !== -1) list.splice(at, 1);
    notify(name + ' was not added: your account isn’t allowed to add ' + (it.kind === 'jobs' ? 'jobs.' : 'events.'));
    return at !== -1;
  }
  const theirs = normalizeIncoming(it.kind, clone(result.item));
  copy.items[it.kind].set(it.id, theirs);
  forgetTidying(projectId, it.kind, it.id);
  if (!mine) return false;
  if (sameEdit(it.kind, it.content, theirs)) { mine.updatedAt = theirs.updatedAt; copy.refused.set(itemKey(it.kind, it.id), it.content); return false; }
  const said = visibleChanges(projectId, it.kind, it.content, differences(it.kind, it.content, theirs));
  // Back to what the server has, keeping anything typed since.
  patchInPlace(mine, merge3(it.kind, it.content, mine, theirs).merged);
  mine.updatedAt = theirs.updatedAt;
  notify(name + ': your account isn’t allowed to change ' + (said.length ? 'the ' + said.slice(0, 3).join(', ') : 'this') + ', so it was put back.');
  return true;
}

function handleError(msg: ErrorMessage): void {
  console.error('Room reported an error processing a message', msg);
  if (msg.msgId === undefined) return;
  const answered = takeAnswered(String(msg.msgId));
  forgetSent(answered);
  const projectId = answered.batch ? answered.batch.projectId : answered.field ? answered.field.projectId : answered.op ? String(answered.op.projectId) : '';
  if (!projectId) return;
  if (msg.retry || /failed to save/i.test(msg.message || '')) {
    retryLater(projectId, answered.batch || answered.field ? undefined : answered.op);
    keepUnsent();
    return;
  }
  const proj = projects[projectId];
  if (answered.field && proj) {
    const { field, value } = answered.field;
    const copy = serverCopy(projectId);
    if (copy.fields[field].value !== undefined) setFieldValue(proj, field, merge3('field', value, fieldValue(proj, field), copy.fields[field].value).merged);
    copy.editedFields.delete(field);
    notify(FIELD_NAME[field] + ': your change could not be saved, so it was put back. (' + msg.message + ')');
    afterChanges(projectId, true);
  } else if (answered.batch && proj) {
    // The whole batch was turned down (an older server does that when one
    // item in it isn't allowed).
    answered.batch.items.forEach(function (it) { serverCopy(projectId).refused.set(itemKey(it.kind, it.id), it.content); });
    if (answered.batch.items.some(function (it) { const base = serverCopy(projectId).items[it.kind].get(it.id); return visibleChanges(projectId, it.kind, it.content, base ? differences(it.kind, it.content, base) : [{ path: ['name'], mine: '', theirs: '' }]).length && it.kind !== 'boardCards'; })) {
      notify('Your last change could not be saved: ' + msg.message);
    }
  } else if (answered.op && proj && (answered.op.type === 'deleteFromMap' || answered.op.type === 'recordTombstone')) {
    // The delete didn't happen: get the item back.
    if (proj.deletedIds) deletes(answered.op).map(function (a) { return a.id; }).concat(String(answered.op.id)).forEach(function (id) { delete proj.deletedIds[id]; });
    notify('That could not be deleted: ' + msg.message);
    if (roomSocket && roomSocket.reconnect) roomSocket.reconnect();
  }
  keepUnsent();
}

// ===== After something changed =====

function resend(projectId: string): void {
  // Also what the refresh just tidied up locally (a missing card, a stage).
  if (isReady() && projects[projectId] && (unsavedItems(projectId).length || unsavedFields(projectId).length)) queueSharedSync(projectId);
}

// Shows changes to a project's data. The live arrays are switched over at
// once; the redraw waits while someone is typing or dragging.
function afterChanges(projectId: string, changed: boolean): void {
  saveProjects();
  if (!changed || projectId !== activeProjectId) return;
  healOrphanedCardsForProject(projects[projectId], projectId);
  showLiveArrays();
  if (isBusyEditing()) pendingRemoteRefresh = true;
  else { pendingRemoteRefresh = false; refreshActiveProjectFromShared(); }
  updateProjectToggle();
}

// Best-effort recovery for a board card whose jobId doesn't match any job
// in the synced jobs — reconstructs a minimal job shell from what the card
// still has (title, color) with one blank task per board column, the same
// shape addNewJob() gives a brand-new job. Whatever the original job's own
// dates/notes/tasks were are gone (only the card survived); this recovers
// the job's existence and its link back to the card, not its history.
function synthesizeJobFromOrphanCard(card: any, boardColumns: { id: string; label: string; color?: string }[]): any {
  // Ids made from the job's or phase's, so everyone's app makes the same.
  const unit = card.phaseId || card.jobId;
  const tasks = (boardColumns || []).map(function (col, i) {
    return { id: unit + '-' + col.id, name: col.label, columnId: col.id, start: '', finish: '', notes: '', color: col.color || '#3949ab', order: i };
  });
  return {
    id: card.jobId,
    name: card.title || 'Recovered job',
    color: card.color || '#3949ab',
    archived: false,
    comments: [],
    tasks: tasks
  };
}

// Jobs and cards can arrive in the same snapshot but a moment apart in
// spirit (the server applies one message at a time, but two nearly-
// simultaneous pushes from different tabs can still interleave which
// snapshot each field lands in first from this client's point of view) —
// so a card can be seen before its job in some edge case, which looks
// identical to a genuine sync gap at the instant a snapshot is processed.
// Giving each orphan a grace period before deciding it's really gone
// avoids treating that as permanent. Keyed by jobId so a second pass while
// one's already waiting doesn't stack duplicate timers.
const ORPHAN_RECOVERY_GRACE_MS = 5000;
const pendingOrphanRecovery: Record<string, ReturnType<typeof setTimeout>> = {};

// Object.assign({}, ..., remoteFieldOpts) below merges JSON parsed
// straight off the WebSocket — unlike an object literal, JSON.parse
// creates "__proto__" as an ordinary own-enumerable data property (not
// prototype-setting syntax), and Object.assign copies via [[Set]], which
// DOES trigger the target's inherited __proto__ setter for a key with
// that exact name. A remote payload carrying a top-level "__proto__" key
// would silently repoint local.fieldOptions's prototype. Filters that
// (and the two other prototype-chain property names) out before merging.
function safeMergeInto(target: any, source: any): any {
  if (!source || typeof source !== 'object') return target;
  Object.keys(source).forEach(function (key) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    target[key] = source[key];
  });
  return target;
}

// Shared timeout-scheduling shape behind applyRoomSnapshot()'s two card-
// orphan recovery paths below (healOrphanedJobCards/healOrphanedPhaseCards)
// — a job-level card whose job hasn't arrived yet, and a phase-level card
// whose job exists but is missing that one phase. They differ in what
// they recheck/recover, not in the dedup + grace-period + recheck-before-
// recovering bookkeeping itself, so only that shape is shared; the
// domain-specific filter/recheck/recover logic stays in the two distinct
// caller functions rather than being forced into one generic callback.
// Defined as an ordinary top-level function (not nested inside
// applyRoomSnapshot) since it has no dependency on that function's own
// closure — projectId/recheckFn/recoverFn are passed in explicitly.
//
// recheckFn(proj) returns true if recovery is still needed (job/phase
// still missing, not tombstoned, card still present) — checked fresh
// after the grace period in case something else already resolved the
// gap. recoverFn(proj) does the actual reconstruction once recheckFn
// confirms it's still needed.
function scheduleOrphanRecovery(key: string, projectId: string, recheckFn: (proj: any) => boolean, recoverFn: (proj: any) => void): void {
  if (pendingOrphanRecovery[key]) return;
  pendingOrphanRecovery[key] = setTimeout(function () {
    delete pendingOrphanRecovery[key];
    const proj = projects[projectId];
    if (!proj) return;
    if (projectId === activeProjectId) alignActiveProject();
    if (!recheckFn(proj)) return;
    // Everyone's app fills this in; it is sent once someone changes the job.
    tidy(projectId, function () { recoverFn(proj); });
    if (projectId === activeProjectId) refreshActiveProjectFromShared();
  }, ORPHAN_RECOVERY_GRACE_MS);
}

// Self-heals the "card shows but job doesn't" sync gap: if the jobId is
// tombstoned, the job was deliberately deleted and this card is a
// leftover that should have gone with it — leave it out here (it is never
// deleted for everyone) instead of resurrecting a job nobody wants back. Otherwise it's the genuine sync
// gap: reconstruct a minimal job shell from what the card still has and
// re-link it, after a grace period in case the job is just still in
// flight.
function healOrphanedJobCards(local: any, projectId: string): void {
  const orphanCards = local.boardCards.filter(function (c: any) { return c.jobId && !local.jobs.some(function (j: any) { return j.id === c.jobId; }) && !heldDelete(projectId, 'jobs', String(c.jobId)); });
  if (!orphanCards.length) return;
  const staleCards = orphanCards.filter(function (c: any) { return local.deletedIds[String(c.jobId)]; });
  const trulyOrphaned = orphanCards.filter(function (c: any) { return !local.deletedIds[String(c.jobId)]; });

  if (staleCards.length) {
    console.warn('applyRoomSnapshot: dropping ' + staleCards.length + ' card(s) whose job was deliberately deleted for project ' + projectId, staleCards.map(function (c: any) { return { cardId: c.id, title: c.title, jobId: c.jobId }; }));
    local.boardCards = local.boardCards.filter(function (c: any) { return staleCards.indexOf(c) === -1; });
  }

  trulyOrphaned.forEach(function (card: any) {
    const jobId = card.jobId;
    scheduleOrphanRecovery(jobId, projectId, function (proj) {
      const stillMissing = !proj.jobs.some(function (j: any) { return j.id === jobId; });
      const stillTombstoned = proj.deletedIds && proj.deletedIds[String(jobId)];
      const stillHasCard = proj.boardCards.some(function (c: any) { return c.id === card.id; });
      return stillMissing && !stillTombstoned && stillHasCard;
    }, function (proj) {
      console.warn('applyRoomSnapshot: job ' + jobId + ' still missing ' + (ORPHAN_RECOVERY_GRACE_MS / 1000) + 's after its card arrived — reconstructing from card for project ' + projectId, { cardId: card.id, title: card.title, jobId: jobId });
      proj.jobs.push(synthesizeJobFromOrphanCard(card, proj.boardColumns));
    });
  });
}

// A narrower version of the same gap, one level down: the card's own job
// DOES exist, but that job is phased and its phases array is missing the
// specific phase this card belongs to. Same stale-vs-genuine split and
// grace period as healOrphanedJobCards(), keyed by "jobId|phaseId" so it
// can't collide with that function's whole-job pendingOrphanRecovery keys.
function healOrphanedPhaseCards(local: any, projectId: string): void {
  const phaseOrphanCards = local.boardCards.filter(function (c: any) {
    if (!c.jobId || !c.phaseId) return false;
    const j = local.jobs.find(function (j: any) { return j.id === c.jobId; });
    return !!(j && j.phases && j.phases.length && !j.phases.some(function (p: any) { return p.id === c.phaseId; }));
  });
  if (!phaseOrphanCards.length) return;
  const stalePhaseCards = phaseOrphanCards.filter(function (c: any) { return local.deletedIds[String(c.phaseId)]; });
  const trulyPhaseOrphaned = phaseOrphanCards.filter(function (c: any) { return !local.deletedIds[String(c.phaseId)]; });

  if (stalePhaseCards.length) {
    console.warn('applyRoomSnapshot: dropping ' + stalePhaseCards.length + ' card(s) whose phase was deliberately deleted for project ' + projectId, stalePhaseCards.map(function (c: any) { return { cardId: c.id, title: c.title, phaseId: c.phaseId }; }));
    local.boardCards = local.boardCards.filter(function (c: any) { return stalePhaseCards.indexOf(c) === -1; });
  }

  trulyPhaseOrphaned.forEach(function (card: any) {
    const key = card.jobId + '|' + card.phaseId;
    scheduleOrphanRecovery(key, projectId, function (proj) {
      const j = proj.jobs.find(function (j: any) { return j.id === card.jobId; });
      if (!j || !j.phases) return false;
      const stillMissing = !j.phases.some(function (p: any) { return p.id === card.phaseId; });
      const stillTombstoned = proj.deletedIds && proj.deletedIds[String(card.phaseId)];
      const stillHasCard = proj.boardCards.some(function (c: any) { return c.id === card.id; });
      return stillMissing && !stillTombstoned && stillHasCard;
    }, function (proj) {
      const j = proj.jobs.find(function (j: any) { return j.id === card.jobId; });
      console.warn('applyRoomSnapshot: phase ' + card.phaseId + ' of job ' + card.jobId + ' still missing after grace period — reconstructing from card for project ' + projectId, { cardId: card.id, title: card.title });
      const shell = synthesizeJobFromOrphanCard(card, proj.boardColumns);
      j.phases.push({ id: card.phaseId, name: (card.title || 'Recovered phase').split(' — ').pop(), order: j.phases.length, tasks: shell.tasks });
    });
  });
}

// Scoped to the active project only in applyRoomSnapshot() below — that's
// the only project whose merged local.jobs is actually being viewed/
// relied on for immediate feedback right now.
function healOrphanedCardsForProject(local: any, projectId: string): void {
  healOrphanedJobCards(local, projectId);
  healOrphanedPhaseCards(local, projectId);
}

// ===== A whole project, or all of them =====

function newLocalProject(projectId: string, remote: WireProject): any {
  const name = remote.name || 'Untitled Project';
  return {
    id: projectId, name: name, jobs: [], boardColumns: clone(DEFAULT_BOARD_COLUMNS), workflowItems: [], boardCards: [], calendarEvents: [],
    deletedIds: {}, fieldOptions: {}, header: { title: name, subtitle: '', theme: DEFAULT_THEME_COLOR, bgPhoto: null, boardBgPhoto: null },
  };
}

// Everything the server has in one project. What it doesn't have is gone,
// unless it is new here and just hasn't been sent.
function receiveProject(projectId: string, remote: WireProject): { changed: boolean; listChanged: boolean } {
  let changed = false, listChanged = false;
  if (!projects[projectId]) { projects[projectId] = newLocalProject(projectId, remote); changed = listChanged = true; }
  const proj = projects[projectId];
  const copy = serverCopy(projectId);
  copy.creating = false;
  copy.refused.clear();

  // The server's list of deleted ids replaces ours (after a backup is
  // restored it is shorter), plus deletes of ours it hasn't had yet.
  const ours: Record<string, number> = {};
  pendingDeleteIds(projectId).concat(heldDeleteIds(projectId)).forEach(function (id) { ours[id] = Date.now(); });
  proj.deletedIds = mergeTombstones(remote.deletedIds || {}, ours);

  SYNC_KINDS.forEach(function (kind) {
    const incoming = remote[kind] || {};
    const items = Object.values(incoming).filter(function (x) { return x && typeof x === 'object'; });
    // Old jobs without an order get their place in the list, not all 0.
    if (kind === 'jobs') ensureJobAndTaskIds(items as unknown as Job[]);
    const list = localList(proj, kind);
    const at = new Map<string, any>(list.filter(Boolean).map(function (x) { return [String(x.id), x]; }));
    const place = new Map<string, number>();
    items.forEach(function (item, i) {
      place.set(String(item.id), i);
      if (receiveItem(projectId, kind, item, at)) changed = true;
    });
    new Set([...at.keys(), ...copy.items[kind].keys()]).forEach(function (id) {
      if (place.has(id)) {
        const here = list.indexOf(at.get(id));
        if (here !== -1 && proj.deletedIds[id]) { list.splice(here, 1); changed = true; }
        return;
      }
      if (copy.items[kind].has(id) || proj.deletedIds![id]) { if (receiveRemoval(projectId, kind, id, !proj.deletedIds![id])) changed = true; }
    });
    if (kind !== 'jobs') {
      const rank = function (x: any): number { const p = place.get(String(x.id)); return p === undefined ? Infinity : p; };
      const was = list.map(function (x) { return x.id; }).join();
      list.sort(function (a, b) { const x = rank(a), y = rank(b); return x === y ? 0 : x - y; });
      if (was !== list.map(function (x) { return x.id; }).join()) changed = true;
    }
  });
  if (settleOrder(projectId)) changed = true;
  sortJobs(proj);
  const fields = receiveFields(projectId, remote);
  if (Array.isArray(remote.activityLog)) proj.activityLog = remote.activityLog;
  // What isn't in here didn't arrive, unless its answer is still to come.
  [...copy.unanswered.keys()].forEach(function (key) {
    const at = key.indexOf(':');
    if (!(at === -1 ? isUnanswered(projectId, null, key) : isUnanswered(projectId, key.slice(0, at) as SyncKind, key.slice(at + 1)))) copy.unanswered.delete(key);
  });
  return { changed: changed || fields.changed, listChanged: listChanged || fields.listChanged };
}

// A project was removed on the server. The open one gets the same careful
// goodbye as a switch by hand (forms closed, undo finished).
function receiveProjectRemoval(projectId: string, quietly: boolean, staying?: Record<string, unknown>): boolean {
  if (!projects[projectId] || Object.keys(projects).length <= 1) return false;
  const name = projects[projectId].name;
  const wasActive = projectId === activeProjectId;
  if (wasActive) {
    leaveActiveProject();
    const others = Object.keys(projects).filter(function (id) { return id !== projectId; });
    activeProjectId = others.find(function (id) { return staying && staying[id]; }) || others[0];
  }
  delete projects[projectId];
  dropProjectWrites(projectId);
  forgetProject(projectId);
  if (wasActive && !quietly) notify('The project “' + name + '” was removed. You are now in “' + projects[activeProjectId as string].name + '”.');
  return wasActive;
}

function applyRoomSnapshot(remoteProjects: Record<string, any>, isFirstSnapshot: boolean): void {
  if (!remoteProjects || typeof remoteProjects !== 'object') return;
  alignActiveProject();
  let activeChanged = false;
  let listChanged = false;

  Object.keys(remoteProjects).forEach(function (projectId) {
    const remote = remoteProjects[projectId];
    if (!remote || typeof remote !== 'object') { console.warn('applyRoomSnapshot: skipping malformed entry for', projectId); return; }
    const r = receiveProject(projectId, remote);
    if (r.listChanged) listChanged = true;
    if (r.changed && projectId === activeProjectId) activeChanged = true;
  });

  const hasRemoteData = Object.keys(remoteProjects).length > 0;
  Object.keys(projects).forEach(function (id) {
    if (remoteProjects[id] || serverCopy(id).creating) return;
    if (receiveProjectRemoval(id, isFirstSnapshot, remoteProjects)) activeChanged = true;
    listChanged = true;
  });

  // Changes kept from an earlier visit, for projects that weren't in this
  // browser's copy until now.
  adoptWaiting(true).forEach(function (id) { if (id === activeProjectId) activeChanged = true; });

  if (isFirstSnapshot) {
    // An empty room (a brand-new install) is started from this browser's
    // open project.
    if (enforceFixedProjectSet().length) activeChanged = true;
    if (!hasRemoteData && activeProjectId) createProjectOnServer(activeProjectId);
  }
  if (activeProjectId && projects[activeProjectId]) afterChanges(activeProjectId, activeChanged || isFirstSnapshot);
  // The account may be limited to a project this browser didn't have yet.
  if (isFirstSnapshot) enforceProjectScopeForRole();
  if (listChanged) updateProjectToggle();
  refreshActivitySidebar();
  // Real data (or a started empty room) is on screen now — no-op if the
  // loading screen was never shown.
  if (isFirstSnapshot) hideFreshLoadOverlay();
}

// ===== One change: only what's different is in the message =====
function applyRoomDelta(deltaProjects: Record<string, WireProjectDelta>): void {
  if (!deltaProjects || typeof deltaProjects !== 'object') return;
  alignActiveProject();
  let activeChanged = false;
  let listChanged = false;
  let logChanged = false;

  Object.keys(deltaProjects).forEach(function (projectId) {
    const d = deltaProjects[projectId];
    if (!d || typeof d !== 'object') return;
    if (d.projectRemoved) {
      if (receiveProjectRemoval(projectId, false)) activeChanged = true;
      listChanged = true;
      return;
    }
    if (d.replace) {
      const r = receiveProject(projectId, d.replace);
      if (r.changed && projectId === activeProjectId) activeChanged = true;
      listChanged = true;
      return;
    }
    const proj = projects[projectId];
    if (!proj) return;
    let changed = false;
    if (d.deletedIds && typeof d.deletedIds === 'object') proj.deletedIds = mergeTombstones(proj.deletedIds, d.deletedIds);
    SYNC_KINDS.forEach(function (kind) {
      const gone = new Set<string>(((d.removedIds && d.removedIds[kind]) || []).map(String));
      Object.keys(d.deletedIds || {}).forEach(function (id) { if (serverCopy(projectId).items[kind].has(id)) gone.add(id); });
      const hidden = (d.hidden && d.hidden[kind]) || [];
      gone.forEach(function (id) { if (receiveRemoval(projectId, kind, id, hidden.indexOf(id) !== -1)) changed = true; });
      const incoming = d[kind];
      if (!incoming || typeof incoming !== 'object') return;
      Object.values(incoming).forEach(function (item) {
        if (item && typeof item === 'object' && receiveItem(projectId, kind, item)) changed = true;
      });
    });
    if (settleOrder(projectId)) changed = true;
    if (changed) sortJobs(proj);
    const fields = receiveFields(projectId, d);
    if (Array.isArray(d.activityLog)) { proj.activityLog = d.activityLog; logChanged = true; }
    if (fields.listChanged) listChanged = true;
    if ((changed || fields.changed) && projectId === activeProjectId) activeChanged = true;
    resend(projectId);
  });

  saveProjects();
  if (activeChanged && activeProjectId) {
    afterChanges(activeProjectId, true);
    resend(activeProjectId);
  }
  if (listChanged) updateProjectToggle();
  if (logChanged) refreshActivitySidebar();
}

function refreshActivitySidebar(): void {
  const sidebar = document.getElementById('activitySidebar');
  if (sidebar && !sidebar.classList.contains('collapsed')) renderActivityLogSidebar();
}

// See refreshActiveProjectFromShared()'s own comment on why the Gantt
// render specifically needs this and the other three panel renders don't.
// A single shared flag (not one setTimeout per call) — multiple snapshots
// landing inside one ~1.1s animation window is the normal case here (the
// echo, plus anyone else's concurrent writes), and without this they'd
// otherwise queue up N redundant renders instead of coalescing into one.
let ganttRefreshDeferred = false;
function deferGanttRefreshUntilAnimationDone(): void {
  if (ganttRefreshDeferred) return;
  ganttRefreshDeferred = true;
  setTimeout(function () {
    ganttRefreshDeferred = false;
    if (!isPanelActive('gantt')) return; // user switched tabs while waiting
    if (isGanttReorderAnimating()) { deferGanttRefreshUntilAnimationDone(); return; } // a new drag started in the meantime
    renderGantt();
  }, GANTT_REORDER_MS);
}

// Section 6/1 schema-lock plus Section 5's card sync both already run as
// part of this chain: loadActiveProjectData() normalizes every job's tasks
// and its card (also adopting/migrating orphaned cards), and renderBoard()
// calls syncCardColumns() as its first line — so a remote task-date or
// board-column change is reflected here without any extra wiring.
function refreshActiveProjectFromShared(): void {
  loadActiveProjectData();
  // Each render runs independently — a bug in one view (e.g. malformed
  // data breaking Calendar rendering) must never prevent the others from
  // updating, or silently make it look like sync is broken for a teammate
  // even though the underlying data merged in fine (loadActiveProjectData
  // already succeeded above; a page refresh would show it's actually there).
  //
  // This fires on EVERY incoming snapshot broadcast — including the room's
  // own echo of a write THIS client just made (see room-do.ts's
  // broadcastSnapshot(), which doesn't exclude the sender), so on a real
  // project it's essentially continuous during active use, not an
  // occasional event. renderGantt/renderBoard/renderCalendar/
  // renderHomeDashboard were all running unconditionally regardless of
  // which tab was actually on screen — real full-rebuild cost for views
  // nobody was looking at, same as the direct-edit call sites job-list.ts/
  // job-form.ts/calendar.ts/board.ts already guard with isPanelActive()
  // (see its own comment). Missing it here specifically fed straight into
  // a Gantt reorder animation still mid-flight when this fires (near-
  // guaranteed given the echo's timing) — renderGantt() itself was the
  // dominant remaining cost even after the isPanelActive() guard below
  // (measured ~45ms on a 68-job project), because Gantt IS the active tab
  // during a Gantt drag, so guarding by tab visibility alone can't skip
  // it. deferGanttRefreshUntilAnimationDone() (above) closes that specific
  // gap: while animateReorderedBars() still has a row in flight
  // (isGanttReorderAnimating()), this echo's own renderGantt() call is
  // deferred until the animation is done rather than fought for the main
  // thread mid-flight — the same "defer until safe" idiom isBusyEditing()
  // already uses for a LIVE drag, just extended to cover the ~1.1s after
  // one ends too, which isBusyEditing() itself doesn't watch for.
  // switchTab() already does a full, unconditional render of whichever
  // tab it switches TO (see its own body), so a skipped tab's data is
  // simply correct again the next time the user actually navigates there.
  // renderJobList/updateJobCount/refreshArchivedJobsListIfOpen stay
  // unconditional, matching isPanelActive()'s own doc comment on why: no
  // tab-switch hook exists to refresh them lazily the way the four panel
  // views have.
  const renders: (() => void)[] = [renderJobListWhenVisible, updateJobCount, refreshArchivedJobsListIfOpen, renderJobChatIfShown];
  if (isPanelActive('gantt')) {
    if (isGanttReorderAnimating()) deferGanttRefreshUntilAnimationDone();
    else renders.push(renderGantt);
  }
  if (isPanelActive('board')) renders.push(renderBoard);
  if (isPanelActive('calendar')) renders.push(renderCalendar);
  if (isPanelActive('home')) renders.push(renderHomeDashboard);
  if (isPanelActive('checklist')) renders.push(renderMyChecklist);
  if (isPanelActive('reports')) renders.push(renderReportsIfActive);
  renders.push(refreshVisibleStage);
  // CRITICAL: if a job is open in Job Manager, its form fields (task dates
  // in particular) are plain DOM state — they don't track the `jobs` array
  // automatically. autoSaveJobForm() reads those fields directly on every
  // save, from ANY field changing (not just task edits). Without refreshing
  // them here, the next keystroke in, say, Description would silently
  // overwrite a teammate's concurrent task-date change with this browser's
  // stale, pre-sync values — exactly the "our jobs don't quite match"
  // failure mode. Must run before the renders below in case one of them
  // (e.g. a render bug) throws and skips the rest.
  if (editingJobId) renders.unshift(function () { refreshJobFormIfOpen(editingJobId as string); });
  renders.forEach(function (fn) {
    try { fn(); } catch (err) { console.error('refreshActiveProjectFromShared: ' + (fn.name || 'refreshJobFormIfOpen') + ' failed', err); }
  });
  // No toast here on purpose — this fires on every incoming change from
  // anyone else in the room, so during normal collaborative use it was
  // one of the most frequent, most intrusive notifications in the app.
  // The UI updating is the notification; a routine sync doesn't need an
  // announcement on top of it.
}

// A remote update can land while the user is mid-edit (isBusyEditing()),
// in which case afterChanges() puts off the redraw above and sets
// pendingRemoteRefresh. Catch up the moment focus leaves the form instead
// of waiting on another remote change to retrigger the sync.
document.addEventListener('focusout', function () {
  if (!pendingRemoteRefresh) return;
  setTimeout(function () {
    if (pendingRemoteRefresh && !isBusyEditing()) {
      pendingRemoteRefresh = false;
      refreshActiveProjectFromShared();
    }
  }, 0);
});

export {
  handleRoomMessage,
  synthesizeJobFromOrphanCard,
  safeMergeInto,
  scheduleOrphanRecovery,
  healOrphanedJobCards,
  healOrphanedPhaseCards,
  healOrphanedCardsForProject,
  applyRoomSnapshot,
  applyRoomDelta,
  afterChanges,
  refreshActiveProjectFromShared,
};

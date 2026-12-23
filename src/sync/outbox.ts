// Changes the server hasn't confirmed yet, kept in localStorage so they
// survive closing the tab. One small record per tab, rewritten whenever
// something is queued or confirmed and removed when nothing is left.
//
// Each changed item is stored with the version of it the edit was made
// from, so when it is picked up later (next visit, or another tab after
// this one closed) it is merged like any other edit instead of overwriting
// what happened in between.
//
// A record belongs to the person who made the changes and is only picked
// up while that same person is signed in; anyone else leaves it alone.
import { merge3, clone, sameItem, same, settleUnanswered } from './merge';
import { serverCopy, unconfirmedItems, unsavedFields, fieldValue, setFieldValue, itemKey, startCreating } from './server-copy';
import { tellLost, tellSetAside } from './notices';
import { getStoredSessionToken, getStoredUsername, decodeSessionTokenPayload } from '../auth/session';
import { PROJECTS_KEY } from '../app/project';
import { mayKeepLocally } from '../app/local-store';
import { genId } from '../utils/id';
import type { SyncKind, FieldName } from '../../worker/src/sync-wire';

const PREFIX = 'aps-planner:unsent:';

interface UnsentItem { p: string; k: SyncKind; mine: any; base: any; sent?: any }
interface UnsentField { p: string; f: FieldName; mine: any; base: any; rev: number; sent?: any }
interface Unsent { user: string; items: UnsentItem[]; fields: UnsentField[]; ops: Record<string, unknown>[]; creating: string[]; restore?: number | null }

export function signedInUser(): string {
  const payload = decodeSessionTokenPayload(getStoredSessionToken());
  return String((payload && payload.username) || getStoredUsername() || '').toLowerCase();
}

// Fixed at startup: everything this page holds belongs to this person.
let owner = '';
const tabId = genId();
// Changes picked up for a project this browser hasn't loaded yet.
let waiting: { items: UnsentItem[]; fields: UnsentField[] } = { items: [], fields: [] };

// ---- Backups ----
// Which restore of a backup this browser last knew about (sync-wire.ts,
// SnapshotMessage.restore); null = never told. Changes made before a newer
// one are not sent: they would quietly undo part of it.
const RESTORE_KEY = 'aps-planner:restore';
let knownRestore: number | null = null;
export function restoreNumber(): number | undefined { return knownRestore === null ? undefined : knownRestore; }
// True if a backup was restored since the last snapshot this page had.
export function isNewRestore(restore: unknown): boolean {
  if (typeof restore !== 'number') return false;
  const isNew = knownRestore !== null && restore !== knownRestore;
  if (restore !== knownRestore) {
    knownRestore = restore;
    try { localStorage.setItem(RESTORE_KEY, String(restore)); } catch (e) { /* full: asked again next time */ }
  }
  return isNew;
}
// Only what the server had is set aside. Something new that was never sent
// undoes nothing, so it stays.
export function setAsideWaiting(): void {
  tellSetAside(waiting.items.filter(function (e) { return e.base; }).map(function (e) { return { projectId: e.p, kind: e.k, mine: e.mine, base: e.base }; }), waiting.fields.length > 0);
  waiting = { items: waiting.items.filter(function (e) { return !e.base; }), fields: [] };
}

let unsentCount = 0;
export function unsentChangeCount(): number { return unsentCount; }
export function pageOwner(): string { return owner; }

// False while this device has no room for the waiting changes: then they are
// only in this page, and the status pill says so.
let kept = true;
export function keptOnDevice(): boolean { return kept; }
// Records picked up here that aren't stored under this tab yet.
const pickedUp = new Set<string>();

// `ops`: queued messages that aren't item or field saves (deletes and
// activity lines).
export function saveUnsent(ops: Record<string, unknown>[], canSend: boolean): void {
  if (!owner || !mayKeepLocally()) return;
  const box: Unsent = { user: owner, items: waiting.items.slice(), fields: waiting.fields.slice(), ops: ops, creating: [], restore: knownRestore };
  if (canSend) {
    Object.keys(projects).forEach(function (p) {
      const copy = serverCopy(p);
      if (copy.creating) box.creating.push(p);
      unconfirmedItems(p).forEach(function (u) {
        box.items.push({ p: p, k: u.kind, mine: u.item, base: copy.items[u.kind].get(String(u.item.id)) || null, sent: copy.unanswered.get(itemKey(u.kind, u.item.id)) });
      });
      unsavedFields(p).forEach(function (f) {
        box.fields.push({ p: p, f: f, mine: fieldValue(projects[p], f), base: copy.fields[f].value, rev: copy.fields[f].rev, sent: copy.unanswered.get(f) });
      });
    });
  }
  // A job and its card count as one change.
  const changed = new Set<string>();
  box.items.forEach(function (i) { changed.add(i.p + (i.k === 'boardCards' && i.mine.jobId ? 'jobs' + i.mine.jobId : i.k + i.mine.id)); });
  box.fields.forEach(function (f) { changed.add(f.p + f.f); });
  unsentCount = changed.size + ops.filter(function (m) { return m.type === 'deleteFromMap' && m.mapKey !== 'boardCards'; }).length;
  kept = write(PREFIX + tabId, box.items.length || box.fields.length || ops.length || box.creating.length ? JSON.stringify(box) : null);
  if (kept) { pickedUp.forEach(function (key) { write(key, null); }); pickedUp.clear(); }
}

// Says whether it worked. If not, what was stored before is still there.
function write(key: string, text: string | null): boolean {
  try {
    if (text === null) { localStorage.removeItem(key); return true; }
    try { localStorage.setItem(key, text); } catch (e) {
      // Full: the copy of all projects kept there is the big one, and it can
      // be loaded again from IndexedDB or the server. These changes can't.
      localStorage.removeItem(PROJECTS_KEY);
      localStorage.setItem(key, text);
    }
    return true;
  } catch (e) { console.error('Unsent changes could not be kept on this device', e); return false; }
}

// ---- Picking up what an earlier or closed tab left behind ----

export interface Adopted { projectIds: string[]; ops: Record<string, unknown>[] }

function adoptItem(e: UnsentItem, connected: boolean): boolean {
  const proj = projects[e.p];
  if (!proj) return false;
  const list: any[] = proj[e.k] || (proj[e.k] = []);
  const copies = serverCopy(e.p).items[e.k];
  const id = String(e.mine.id);
  const at = list.findIndex(function (x) { return x && String(x.id) === id; });
  if (e.sent) serverCopy(e.p).unanswered.set(itemKey(e.k, id), e.sent);
  if (at === -1) {
    // Not here: new, or (its copy too) deleted or not loaded yet. The next
    // snapshot tells which.
    list.push(clone(e.mine));
    if (e.base && !copies.has(id)) copies.set(id, clone(e.base));
    return true;
  }
  if (!connected && e.base && (list[at].updatedAt || 0) === (e.base.updatedAt || 0)) {
    // The local copy of the project may already include this edit; what the
    // server had is what the record says. Anything typed since this page
    // opened goes on top.
    list[at] = merge3(e.k, copies.get(id), e.mine, list[at]).merged;
    copies.set(id, clone(e.base));
    return true;
  }
  const base = e.sent ? settleUnanswered(e.base || undefined, e.sent, list[at]) : e.base || undefined;
  const result = merge3(e.k, base, e.mine, list[at]);
  const merged = result.merged;
  tellLost(e.p, e.k, e.mine, result.lost);
  merged.updatedAt = list[at].updatedAt;
  if (!e.base && !connected) copies.delete(id);
  if (sameItem(merged, list[at])) return !e.base;
  list[at] = merged;
  return true;
}
function adoptField(e: UnsentField, connected: boolean): boolean {
  const proj = projects[e.p];
  if (!proj) return false;
  const copy = serverCopy(e.p);
  if (e.sent) copy.unanswered.set(e.f, e.sent);
  if (!connected && copy.fields[e.f].rev === e.rev) {
    copy.fields[e.f] = { value: clone(e.base), rev: e.rev };
    setFieldValue(proj, e.f, e.mine);
  } else {
    const now = fieldValue(proj, e.f);
    const merged = merge3('field', e.base, e.mine, now).merged;
    if (same(merged, now)) return false;
    setFieldValue(proj, e.f, merged);
  }
  copy.editedFields.add(e.f);
  return true;
}

// Tries again for projects that weren't loaded yet; `giveUp` once a
// snapshot has shown everything there is.
export function adoptWaiting(giveUp: boolean): string[] {
  const touched = new Set<string>();
  const before = waiting;
  waiting = { items: [], fields: [] };
  before.items.forEach(function (e) { if (!projects[e.p]) { if (!giveUp) waiting.items.push(e); } else if (adoptItem(e, true)) touched.add(e.p); });
  before.fields.forEach(function (e) { if (!projects[e.p]) { if (!giveUp) waiting.fields.push(e); } else if (adoptField(e, true)) touched.add(e.p); });
  return [...touched];
}

function adoptRecord(key: string, isConnected: () => boolean, done: (a: Adopted) => void): void {
  let box: Unsent | null = null;
  try { box = JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { /* unreadable: drop it below */ }
  if (box && box.user !== owner) return;
  const adopted: Adopted = { projectIds: [], ops: [] };
  if (box && typeof box.restore === 'number' && box.restore !== knownRestore) {
    // From before a backup was restored.
    tellSetAside((box.items || []).filter(function (e) { return e.base; }).map(function (e) { return { projectId: e.p, kind: e.k, mine: e.mine, base: e.base }; }), !!(box.fields || []).length || !!(box.ops || []).length);
    box.items = (box.items || []).filter(function (e) { return !e.base; });
    box.fields = [];
    box.ops = [];
  }
  if (box) {
    const connected = isConnected();
    const touched = new Set<string>();
    (box.creating || []).forEach(function (p) { if (projects[p] && !connected) { startCreating(p); touched.add(p); } });
    (box.items || []).forEach(function (e) { if (!projects[e.p]) waiting.items.push(e); else if (adoptItem(e, connected)) touched.add(e.p); });
    (box.fields || []).forEach(function (e) { if (!projects[e.p]) waiting.fields.push(e); else if (adoptField(e, connected)) touched.add(e.p); });
    adopted.projectIds = [...touched];
    adopted.ops = box.ops || [];
  }
  // `done` stores them under this tab, and only then the old record goes.
  pickedUp.add(key);
  done(adopted);
}

// Runs once at startup, after the projects are loaded. `done` is called for
// each record picked up. A record whose tab is still open is left alone
// until that tab closes (each open tab holds a browser lock named after its
// record).
export function openOutbox(isConnected: () => boolean, done: (a: Adopted) => void): void {
  owner = signedInUser();
  try { const r = localStorage.getItem(RESTORE_KEY); knownRestore = r === null ? null : Number(r); } catch (e) { /* storage unavailable */ }
  const locks = typeof navigator !== 'undefined' && navigator.locks;
  if (locks) locks.request(PREFIX + tabId, function () { return new Promise(function () { /* held until the tab closes */ }); }).catch(function () { /* page closing */ });
  const pickUp = function (key: string) {
    if (key === PREFIX + tabId) return;
    if (!locks) { adoptRecord(key, isConnected, done); return; }
    locks.request(key, function () { adoptRecord(key, isConnected, done); }).catch(function () { /* page closing */ });
  };
  const keys: string[] = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf(PREFIX) === 0) keys.push(k); } } catch (e) { /* storage unavailable */ }
  keys.forEach(pickUp);
  // A tab opened after this one: wait for it to close too.
  const watched = new Set(keys);
  window.addEventListener('storage', function (e) {
    if (!locks || !e.key || !e.newValue || e.key.indexOf(PREFIX) !== 0 || watched.has(e.key)) return;
    watched.add(e.key);
    pickUp(e.key);
  });
}

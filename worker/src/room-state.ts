// --- ROOM STATE REDUCER (pure logic for applying messages to a room's
// synced state) ---
import { tierAtLeast } from './tiers.ts';
import type { RoomState, Project, Job, BoardCard, CalendarEvent, Attachment, RoomMessage } from './types.ts';
import { SYNC_KINDS, TOMBSTONE_TTL_MS } from './sync-wire.ts';
import type { ItemResult, SyncKind, WireItem, AckMessage, DeletedWith } from './sync-wire.ts';

import { projectFor, projectDeltaFor, isHiddenFrom, maySee, keepLogReaders } from './visibility.ts';
import type { StoredLogEntry } from './visibility.ts';

export { TOMBSTONE_TTL_MS };
export const ACTIVITY_LOG_CAP = 50;

// Shape guards for handleUpsertJob/handleUpsertCard/handleUpsertCalendarEvent/
// handleUpsertProjectBatch/handleSetWholeField below. These deliberately do
// NOT validate content (see the "otherwise-unvalidated blob" comment on
// sanitizeJobCommentAuthors() further down) — only that a field client
// rendering code loops over with `.forEach`/`.map` and no defensive
// fallback for a wrong-but-present type is actually the array/object shape
// that code assumes. A field's total ABSENCE is already handled fine
// client-side (`|| []`/`|| {}` patterns); only a wrong-typed PRESENT value
// was previously able to slip through and corrupt shared state for every
// connected teammate.
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
export function isArrayIfPresent(v: unknown): boolean {
  return v === undefined || Array.isArray(v);
}
export function isPlainObjectIfPresent(v: unknown): boolean {
  return v === undefined || isPlainObject(v);
}
// One level deeper than isArrayIfPresent: also rejects an array containing
// a null/primitive element, which the client's own rendering code (task.start,
// item.id, etc. — see the phases/checklists callers below) dereferences with
// no defensive fallback, same "wrong-but-present type" crash risk the
// original shape guards above exist to prevent, just one level further in.
export function isArrayOfPlainObjectsIfPresent(v: unknown): boolean {
  if (v === undefined) return true;
  if (!Array.isArray(v)) return false;
  return v.every(isPlainObject);
}
// card.checklists is a per-column dictionary of item arrays
// (buildMyChecklistRows() in checklist.ts does `stored.map(i => i.id)` on
// each column's value with no defensive check) — isPlainObjectIfPresent
// alone only confirms the dictionary itself is an object, not that each
// column's value is actually an item array.
export function isChecklistsShapeIfPresent(v: unknown): boolean {
  if (v === undefined) return true;
  if (!isPlainObject(v)) return false;
  return Object.values(v).every(isArrayOfPlainObjectsIfPresent);
}

// Safe id: matches every id genId() (the client's src/utils/id.ts) can
// ever produce — a crypto.randomUUID() or an "id-<base36>-<base36>"
// fallback — while excluding every character an HTML/JS-string-breakout
// needs (", ', <, >, &, backslash, whitespace). Client rendering code
// across src/views/ interpolates job/card/event/task ids raw into
// onclick="...('+id+'...)" and data-*="..." attribute strings — rejecting
// a malformed id here, at the one place this content enters shared
// state, closes that off for every one of those render sites at once
// rather than requiring each to escape correctly by hand.
export function isSafeIdString(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= 200 && /^[A-Za-z0-9_.:-]+$/.test(v);
}
// card.id/event.id are typed string|number for legacy reasons — a real
// number can never contain an HTML/JS metacharacter once stringified, so
// it's inherently safe without needing the character-class check above.
export function isSafeIdValue(v: unknown): v is string | number {
  if (typeof v === 'number') return Number.isFinite(v);
  return isSafeIdString(v);
}
// Safe color: the UI only ever produces a value here via <input
// type="color"> (always a lowercase #rrggbb) or a fixed client-side
// swatch palette (COLOR_PRESETS, also always #rrggbb) — never free text.
// Rejecting anything else closes the same class of
// style="background:'+color+';" attribute-breakout risk as
// isSafeIdString above, for every color-rendering site in src/views/ at
// once. Absent/empty means "no color" and is left alone (the client
// renders its own default in that case).
export function isSafeColorIfPresent(v: unknown): boolean {
  return v === undefined || v === null || v === '' || (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v));
}
// Applies the two checks above to a job's nested tasks/phases — Gantt
// renders task.id (in data-cal-task-id) and task.color (in
// style="background:...") unescaped the same way it does the job's own
// top-level fields, so they need the same validation. Assumes the caller
// already ran isArrayOfPlainObjectsIfPresent on job.tasks/job.phases.
export function hasSafeNestedTaskPhaseFields(job: Job): boolean {
  const items = ([] as unknown[]).concat(job.tasks || [], job.phases || []);
  return items.every(function (item) {
    const it = item as Record<string, unknown>;
    if (it.id !== undefined && !isSafeIdValue(it.id)) return false;
    if (!isSafeColorIfPresent(it.color)) return false;
    return true;
  });
}

export function mergeTombstones(a: Record<string, number> | undefined, b: Record<string, number> | undefined): Record<string, number> {
  const merged: Record<string, number> = Object.assign({}, a || {}, b || {});
  const cutoff = Date.now() - TOMBSTONE_TTL_MS;
  Object.keys(merged).forEach(function (id) {
    if (!merged[id] || merged[id] < cutoff) delete merged[id];
  });
  return merged;
}

export function blankProject(name?: string | null): Project {
  return {
    name: name || 'Untitled Project',
    jobs: {},
    boardCards: {},
    calendarEvents: {},
    boardColumns: [],
    fieldOptions: {},
    deletedIds: {},
    header: { title: name || 'Untitled', subtitle: '', theme: { c1: '#1a237e', c2: '#3949ab' } },
    activityLog: [],
    rev: 0,
    fieldRevisions: { boardColumns: 0, fieldOptions: 0, header: 0, workflowItems: 0 }
  };
}

// A project from before some of its parts existed (an old backup, say) gets
// them, empty.
export function withAllParts(project: Project): Project {
  const blank = blankProject(project.name);
  const out: Project = { ...project, fieldRevisions: { ...blank.fieldRevisions, ...project.fieldRevisions } };
  (['jobs', 'boardCards', 'calendarEvents', 'fieldOptions', 'deletedIds', 'activityLog', 'boardColumns'] as const).forEach(function (k) {
    if (!out[k]) (out as Record<string, unknown>)[k] = blank[k];
  });
  return out;
}
export function withAllProjectParts(state: RoomState): RoomState {
  const projects: RoomState['projects'] = {};
  Object.keys(state.projects || {}).forEach(function (pid) { projects[pid] = isPlainObject(state.projects[pid]) ? withAllParts(state.projects[pid]) : state.projects[pid]; });
  return { ...state, projects };
}

export function cloneRoomState<T>(state: T): T {
  return JSON.parse(JSON.stringify(state));
}

// Copy-on-write replacement for deep-cloning the whole project on every
// write (which cost O(entire room) per edit — ~20 ms+ at a few hundred
// jobs, before the broadcast even started). Copies only the containers a
// handler is allowed to change: the three per-id maps, tombstones, the
// activity log and fieldRevisions. Every handler below REPLACES items in
// those containers (next.jobs[id] = job) and never mutates an existing
// item in place, so the previous project object is left untouched —
// which is what lets computeRoomDelta() find what changed by reference.
export function copyProjectForWrite(project: Project): Project {
  return {
    ...project,
    jobs: { ...project.jobs },
    boardCards: { ...project.boardCards },
    calendarEvents: { ...project.calendarEvents },
    deletedIds: { ...project.deletedIds },
    activityLog: (project.activityLog || []).slice(),
    fieldRevisions: { ...project.fieldRevisions },
  };
}

// ===== Delta sync =====
// What a write actually changed, so connected clients get just that
// instead of the whole room re-sent to every socket on every edit (at 250
// jobs / 50 users that was ~75 MB per edit). Relies on copy-on-write:
// an unchanged job/card/event is the SAME object in prev and next, so
// reference comparison finds changes without deep-comparing anything.
//   projects[pid] = { replace: <whole project> }   — project added
//   projects[pid] = { projectRemoved: true }         — project removed
//   projects[pid] = { jobs, boardCards, calendarEvents: {id: item} changed/added,
//                     removedIds: { jobs: [ids], boardCards: [ids], calendarEvents: [ids] },
//                     <other top-level fields>: new value, only if changed }
export type ProjectDelta = Record<string, unknown>;
export interface RoomDelta { projects: Record<string, ProjectDelta>; }

const DELTA_MAP_KEYS = SYNC_KINDS;

export function computeProjectDelta(prev: Project, next: Project): ProjectDelta | null {
  if (prev === next) return null;
  const delta: ProjectDelta = {};
  let any = false;
  const removed: Record<string, string[]> = {};
  DELTA_MAP_KEYS.forEach(function (key) {
    const a = (prev[key] || {}) as Record<string, unknown>;
    const b = (next[key] || {}) as Record<string, unknown>;
    if (a === b) return;
    const changed: Record<string, unknown> = {};
    let n = 0;
    Object.keys(b).forEach(function (id) { if (a[id] !== b[id]) { changed[id] = b[id]; n++; } });
    const gone = Object.keys(a).filter(function (id) { return !(id in b); });
    if (n) { delta[key] = changed; any = true; }
    if (gone.length) { removed[key] = gone; any = true; }
  });
  if (Object.keys(removed).length) delta.removedIds = removed;
  const keys = new Set(Object.keys(prev).concat(Object.keys(next)));
  keys.forEach(function (k) {
    if ((DELTA_MAP_KEYS as string[]).indexOf(k) !== -1 || k === 'removedIds' || k === 'replace' || k === 'projectRemoved') return;
    const a = (prev as Record<string, unknown>)[k], b = (next as Record<string, unknown>)[k];
    if (a === b) return;
    // Copy-on-write re-creates these containers on every write even when
    // their contents didn't change — only send them when they really did.
    if ((k === 'deletedIds' || k === 'activityLog' || k === 'fieldRevisions') && deepEqual(a, b)) return;
    delta[k] = b;
    any = true;
  });
  return any ? delta : null;
}

export function computeRoomDelta(prev: RoomState, next: RoomState): RoomDelta | null {
  if (prev === next) return null;
  const out: RoomDelta = { projects: {} };
  let any = false;
  const ids = new Set(Object.keys(prev.projects || {}).concat(Object.keys(next.projects || {})));
  ids.forEach(function (pid) {
    const a = prev.projects[pid], b = next.projects[pid];
    if (!a && b) { out.projects[pid] = { replace: b }; any = true; return; }
    if (a && !b) { out.projects[pid] = { projectRemoved: true }; any = true; return; }
    const d = computeProjectDelta(a, b);
    if (d) { out.projects[pid] = d; any = true; }
  });
  return any ? out : null;
}

// The part of a change one connection gets (visibility.ts), `prev` and `next`
// being the room before and after it. null when there is nothing in it for them.
export function filterRoomDeltaForAttachment(delta: RoomDelta, attachment: Attachment | null | undefined, prev: RoomState, next: RoomState): RoomDelta | null {
  const out: RoomDelta = { projects: {} };
  Object.keys(delta.projects).forEach(function (pid) {
    if (attachment && attachment.role !== 'admin' && attachment.assignedProjectId && pid !== attachment.assignedProjectId) return;
    const d = projectDeltaFor(prev.projects[pid], next.projects[pid], delta.projects[pid], attachment);
    if (d) out.projects[pid] = d;
  });
  return Object.keys(out.projects).length ? out : null;
}

export function ensureProject(state: RoomState, projectId: string, seedName?: string | null): RoomState {
  if (state.projects[projectId]) return state;
  return { ...state, projects: { ...state.projects, [projectId]: blankProject(seedName) } };
}

export function emptyRoomState(): RoomState {
  return { projects: {} };
}

// Everything one person gets: only what they may see (visibility.ts).
// Read-side counterpart to the write-side project-scoping check in
// ApsRoom.webSocketMessage() — that check already exempts role==='admin'
// and an unset assignedProjectId the same way this does, so a restricted
// connection's blast radius matches on both reads and writes. A
// blankProject() stand-in is sent for the non-assigned project rather than
// omitting it from `projects` entirely, so the client always sees the same
// fixed set of project ids it always has (see the client's
// FIXED_PROJECT_NAMES/enforceFixedProjectSet() in src/app/project.ts) —
// omitting the key would exercise that create-if-missing path instead.
export function filterRoomStateForAttachment(roomState: RoomState, attachment: Attachment | null | undefined): RoomState {
  if (!attachment) return roomState;
  const only = attachment.role !== 'admin' && attachment.assignedProjectId;
  const filtered: RoomState = { projects: {} };
  Object.keys(roomState.projects).forEach(function (pid) {
    filtered.projects[pid] = !only || pid === only
      ? projectFor(roomState.projects[pid], attachment)
      : blankProject(roomState.projects[pid].name);
  });
  return filtered;
}

// Same identity-spoofing issue as handleLogActivity below, but for
// comment/reply author fields embedded inside a job — the client's
// postJobComment()/postJobReply() (src/views/job-comments.ts) stamp
// `author` from the client's own editable localStorage display name, not
// a verified identity. Rather
// than validating the whole job object (the worker deliberately treats
// job/card content as an otherwise-unvalidated blob — see the
// architecture notes on that), this only ever touches the two already-
// load-bearing comments/replies arrays: an entry's author gets
// overwritten with the WebSocket's own verified identity ONLY when it's
// genuinely new this write (its id isn't in existingJob's corresponding
// array) AND it's a live post (`when` is truthy — `when: null` is this
// codebase's existing marker for an imported/historical note, see
// ensureJobAndTaskIds() in the client's src/core/jobs.ts, and must pass
// through untouched, same as anything already persisted).
export function sanitizeJobCommentAuthors(job: Job, existingJob: Job | undefined, attachment: Attachment | null | undefined): void {
  if (!Array.isArray(job.comments) || !attachment || !attachment.displayName) return;
  const existingComments = (existingJob && existingJob.comments) || [];
  const existingCommentIds = new Set(existingComments.map(function (c) { return c.id; }));
  const existingReplyIdsByComment: Record<string, Set<string>> = {};
  existingComments.forEach(function (c) {
    existingReplyIdsByComment[c.id] = new Set((c.replies || []).map(function (r) { return r.id; }));
  });
  job.comments.forEach(function (c) {
    if (!c) return;
    if (!existingCommentIds.has(c.id) && c.when) c.author = attachment.displayName;
    if (Array.isArray(c.replies)) {
      const existingReplyIds = existingReplyIdsByComment[c.id] || new Set();
      c.replies.forEach(function (r) {
        if (r && !existingReplyIds.has(r.id) && r.when) r.author = attachment.displayName;
      });
    }
  });
}

export interface HandlerResult {
  project: Project;
  changed: boolean;
  error?: string;
  rejected?: 'stale';
  currentFieldRevision?: number;
  newFieldRevision?: number;
  items?: ItemResult[];
}

// ===== Item versions =====
// An item's version is its updatedAt, assigned here (see sync-wire.ts).
export function nextVersion(existing: { updatedAt?: number } | undefined): number {
  return Math.max(Date.now(), ((existing && existing.updatedAt) || 0) + 1);
}
// For a writer that brings its own timestamp (an app older than sync
// version 3, the Claude connector): kept if it is sensible, but never in
// the future (a PC clock running ahead would make everyone else's edits
// look old) and always above the version it replaces.
export function withOwnTimestamp<T extends { updatedAt?: number }>(item: T, existing: { updatedAt?: number } | undefined): T {
  let v = Math.min(item.updatedAt || 0, Date.now());
  if (existing) v = Math.max(v, (existing.updatedAt || 0) + 1);
  return v === (item.updatedAt || 0) ? item : Object.assign({}, item, { updatedAt: v });
}

export function handleUpsertJob(project: Project, msg: { job?: Job }, attachment?: Attachment | null): HandlerResult {
  const job = msg.job;
  if (!job || !isSafeIdString(job.id)) return { project, changed: false, error: 'upsertJob missing or unsafe job.id' };
  if (!isArrayOfPlainObjectsIfPresent(job.tasks) || !isArrayOfPlainObjectsIfPresent(job.phases)) {
    return { project, changed: false, error: 'upsertJob: tasks/phases must be arrays of objects if present' };
  }
  if (!isSafeColorIfPresent(job.color) || !hasSafeNestedTaskPhaseFields(job)) {
    return { project, changed: false, error: 'upsertJob: color contains unsafe characters' };
  }
  if (project.deletedIds[job.id]) return { project, changed: false };
  const existing = project.jobs[job.id];
  const incomingUpdatedAt = job.updatedAt || 0;
  if (existing && (existing.updatedAt || 0) > incomingUpdatedAt) {
    return { project, changed: false, rejected: 'stale' };
  }
  sanitizeJobCommentAuthors(job, existing, attachment);
  const next = copyProjectForWrite(project);
  next.jobs[job.id] = withOwnTimestamp(job, existing);
  next.rev++;
  return { project: next, changed: true };
}

export function handleUpsertCard(project: Project, msg: { card?: BoardCard }): HandlerResult {
  const card = msg.card;
  if (!card || !isSafeIdValue(card.id)) return { project, changed: false, error: 'upsertCard missing or unsafe card.id' };
  if (!isArrayIfPresent(card.attachments) || !isChecklistsShapeIfPresent(card.checklists)) {
    return { project, changed: false, error: 'upsertCard: attachments/checklists have wrong shape' };
  }
  if (!isSafeColorIfPresent(card.color)) {
    return { project, changed: false, error: 'upsertCard: color contains unsafe characters' };
  }
  if (project.deletedIds[String(card.id)]) return { project, changed: false };
  const existing = project.boardCards[card.id];
  const incomingUpdatedAt = card.updatedAt || 0;
  if (existing && (existing.updatedAt || 0) > incomingUpdatedAt) {
    return { project, changed: false, rejected: 'stale' };
  }
  const next = copyProjectForWrite(project);
  next.boardCards[card.id] = withOwnTimestamp(card, existing);
  next.rev++;
  return { project: next, changed: true };
}

export function handleUpsertCalendarEvent(project: Project, msg: { event?: CalendarEvent }): HandlerResult {
  const event = msg.event;
  if (!event || !isSafeIdValue(event.id)) return { project, changed: false, error: 'upsertCalendarEvent missing or unsafe event.id' };
  if (!isPlainObjectIfPresent(event.exceptions) || !isArrayIfPresent(event.visibleMembers)) {
    return { project, changed: false, error: 'upsertCalendarEvent: exceptions/visibleMembers have wrong shape' };
  }
  if (!isSafeColorIfPresent(event.color)) {
    return { project, changed: false, error: 'upsertCalendarEvent: color contains unsafe characters' };
  }
  if (project.deletedIds[String(event.id)]) return { project, changed: false };
  const existing = project.calendarEvents[event.id];
  const incomingUpdatedAt = event.updatedAt || 0;
  if (existing && (existing.updatedAt || 0) > incomingUpdatedAt) {
    return { project, changed: false, rejected: 'stale' };
  }
  const next = copyProjectForWrite(project);
  next.calendarEvents[event.id] = withOwnTimestamp(event, existing);
  next.rev++;
  return { project: next, changed: true };
}

export interface UpsertProjectBatchMessage {
  name?: string;
  jobs?: Job[];
  boardCards?: BoardCard[];
  calendarEvents?: CalendarEvent[];
  header?: Record<string, unknown>;
  base?: Partial<Record<SyncKind, Record<string, number | null>>>;
  create?: boolean;
}

// A project's header also holds its board logo (header.logo: an uploaded
// image as a data: URL, an assets/ path, or '' for none) and whether it's
// archived (header.archived). The logo is drawn as a CSS background, so
// only those shapes are accepted.
const LOGO_RE = /^(data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+|assets\/[A-Za-z0-9._\-/]+)$/;
const MAX_LOGO_LEN = 700000;
export function isSafeHeader(header: Record<string, unknown>): boolean {
  if ('logo' in header && header.logo !== '' && (typeof header.logo !== 'string' || header.logo.length > MAX_LOGO_LEN || !LOGO_RE.test(header.logo))) return false;
  if ('archived' in header && typeof header.archived !== 'boolean') return false;
  return true;
}
// Batch upserts replace the header whole, and older app versions only send
// title/subtitle/theme, so a logo or archived flag the message doesn't
// mention is kept rather than wiped.
export function withKeptHeaderFields(incoming: Record<string, unknown>, existing: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...incoming };
  ['logo', 'archived'].forEach(function (k) {
    if (!(k in out) && existing && k in existing) out[k] = existing[k];
  });
  return out;
}

// Shape and safety checks for one item in a batch.
function isValidItem(kind: SyncKind, item: WireItem): boolean {
  if (!item || typeof item !== 'object') return false;
  if (!(kind === 'jobs' ? isSafeIdString(item.id) : isSafeIdValue(item.id))) return false;
  if (!isSafeColorIfPresent(item.color)) return false;
  if (kind === 'jobs') return isArrayOfPlainObjectsIfPresent(item.tasks) && isArrayOfPlainObjectsIfPresent(item.phases) && hasSafeNestedTaskPhaseFields(item as unknown as Job);
  if (kind === 'boardCards') return isArrayIfPresent(item.attachments) && isChecklistsShapeIfPresent(item.checklists);
  return isPlainObjectIfPresent(item.exceptions) && isArrayIfPresent(item.visibleMembers);
}

function sameContent(a: unknown, b: unknown): boolean {
  return !fieldsChangedExcluding(a as Record<string, unknown>, b as Record<string, unknown>, ['updatedAt']);
}

// The app's save: every changed job, card and event of one project in ONE
// message, so a save touching a few dozen items is one storage write and
// one broadcast. Each item is decided on its own, and the answer says what
// happened to each (ItemResult, see sync-wire.ts).
//
// With `base` (sync version 3) an item is stored only if it was edited from
// the current version, and this is also where each item's role check
// happens. Without it (older apps) the item's own timestamp decides, and
// commitAsUser() has already dropped what the role doesn't allow.
//
// name/header are taken from the message that creates a project, and from
// older apps, which send them on every save.
export function handleUpsertProjectBatch(project: Project, msg: UpsertProjectBatchMessage, attachment?: Attachment | null, isNew = false): HandlerResult {
  const versioned = !!msg.base;
  // Only the message that really starts the project brings its name and header.
  // Saying `create` isn't enough: it may be a repeat, or someone who may not.
  // (Batches without `base` had both taken out before this, by role.)
  const setsUp = versioned ? isNew : true;
  const role = attachment ? attachment.role : 'admin';
  const items: ItemResult[] = [];
  let next = project;
  let changed = false;
  function ensureCloned() { if (next === project) next = copyProjectForWrite(next); }

  function saveItem(kind: SyncKind, item: WireItem): ItemResult {
    const id = String(item && item.id);
    const result = (status: ItemResult['status'], stored?: WireItem, reason?: ItemResult['reason']): ItemResult => {
      const r: ItemResult = { kind, id, status };
      if (stored) r.version = stored.updatedAt || 0;
      if (stored && (status === 'conflict' || status === 'refused')) r.item = stored;
      if (reason) r.reason = reason;
      return r;
    };
    const map = next[kind] as unknown as Record<string, WireItem>;
    const existing = Object.prototype.hasOwnProperty.call(map, id) ? map[id] : undefined;
    // First of all, so that no answer says anything about it.
    if (isHiddenFrom(project, kind, id, attachment)) return result('refused', undefined, 'hidden');
    if (!isValidItem(kind, item)) return result('refused', existing, 'invalid');
    if (kind === 'boardCards' && isHiddenFrom(project, 'jobs', item.jobId, attachment)) return result('refused', existing, 'hidden');
    if (next.deletedIds[id]) return result('deleted');
    // An identical re-send is a no-op: no re-save, no broadcast.
    if (existing && sameContent(item, existing)) return result('same', existing);

    let incoming = item;
    let partlyRefused = false;
    if (versioned) {
      const bases = (msg.base as NonNullable<typeof msg.base>)[kind] || {};
      const base = Object.prototype.hasOwnProperty.call(bases, id) ? bases[id] : null;
      if (!existing && base !== null) return result('deleted');
      if (existing && base !== (existing.updatedAt || 0)) return result('conflict', existing);
      if (!existing && !tierAtLeast(role, 'projectAdmin')) return result('refused', undefined, 'role');
      if (existing && !tierAtLeast(role, 'editor')) {
        // Comments are all a commenter may change.
        incoming = Object.assign({}, existing);
        if (kind === 'jobs' && item.comments !== undefined) incoming.comments = item.comments;
        if (sameContent(incoming, existing)) return result('refused', existing, 'role');
        partlyRefused = !sameContent(incoming, item);
      }
      incoming = Object.assign({}, incoming, { updatedAt: nextVersion(existing) });
    } else {
      if (existing && (existing.updatedAt || 0) > (item.updatedAt || 0)) return result('stale', existing);
      incoming = withOwnTimestamp(item, existing);
    }
    if (kind === 'jobs') sanitizeJobCommentAuthors(incoming as unknown as Job, existing as unknown as Job | undefined, attachment);
    ensureCloned();
    (next[kind] as unknown as Record<string, WireItem>)[id] = incoming;
    changed = true;
    return partlyRefused ? result('refused', incoming, 'role') : result('saved', incoming);
  }

  if (setsUp && typeof msg.name === 'string' && msg.name !== next.name) {
    ensureCloned();
    next.name = msg.name;
    changed = true;
  }
  SYNC_KINDS.forEach(function (kind) {
    ((msg[kind] as unknown as WireItem[]) || []).forEach(function (item) { items.push(saveItem(kind, item)); });
  });
  if (setsUp && msg.header && typeof msg.header === 'object' && isSafeHeader(msg.header)) {
    ensureCloned();
    next.header = withKeptHeaderFields(msg.header, next.header);
    changed = true;
  }

  if (!changed) return { project, changed: false, items };
  // An event made for others only, say: it is in, but not for this person.
  if (attachment) items.forEach(function (r) {
    const stored = r.status === 'saved' && (next[r.kind] as unknown as Record<string, WireItem>)[r.id];
    if (stored && !maySee(next, r.kind, stored, attachment)) r.hidden = true;
  });
  next.rev++;
  return { project: next, changed: true, items };
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return a === b;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) { if (!deepEqual(a[i], b[i])) return false; }
    return true;
  }
  const aObj = a as Record<string, unknown>, bObj = b as Record<string, unknown>;
  const aKeys = Object.keys(aObj), bKeys = Object.keys(bObj);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bObj, k)) return false;
    if (!deepEqual(aObj[k], bObj[k])) return false;
  }
  return true;
}

export function fieldsChangedExcluding(a: Record<string, unknown>, b: Record<string, unknown>, ignoreKeys: string[]): boolean {
  const aKeys = Object.keys(a).filter(function (k) { return ignoreKeys.indexOf(k) === -1; });
  const bKeys = Object.keys(b).filter(function (k) { return ignoreKeys.indexOf(k) === -1; });
  if (aKeys.length !== bKeys.length) return true;
  for (const k of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, k)) return true;
    if (!deepEqual(a[k], b[k])) return true;
  }
  return false;
}

// Role check for the batches of apps older than sync version 3 (newer ones
// are checked item by item in handleUpsertProjectBatch(), which can report
// it). Those apps may send items that didn't change, so each one is compared
// with what is stored to find a real edit. Runs after the message-type floor
// (MESSAGE_TIER_REQUIREMENTS) has confirmed at least 'commenter'; this only
// narrows further, so a commenter can't smuggle a non-comment edit and an
// editor can't smuggle in a brand-new job/card/event.
export function filterUpsertProjectBatchByTier(msg: UpsertProjectBatchMessage, storedProject: Project | undefined, role: string): UpsertProjectBatchMessage {
  const stored = storedProject || { jobs: {}, boardCards: {}, calendarEvents: {}, name: undefined, header: undefined } as Partial<Project>;

  function filterMap<T extends { id: string | number }>(items: T[] | undefined, storedMap: Record<string, unknown>, extraIgnoreKeys: string[]): T[] {
    return (items || []).filter(function (item) {
      if (!item || !item.id) return false;
      const existing = storedMap[item.id];
      if (!existing) return tierAtLeast(role, 'projectAdmin');
      const realChange = fieldsChangedExcluding(item as unknown as Record<string, unknown>, existing as Record<string, unknown>, ['updatedAt'].concat(extraIgnoreKeys || []));
      if (!realChange) return tierAtLeast(role, 'commenter');
      return tierAtLeast(role, 'editor');
    });
  }

  const out: UpsertProjectBatchMessage = Object.assign({}, msg, {
    jobs: filterMap(msg.jobs, stored.jobs || {}, ['comments']),
    boardCards: filterMap(msg.boardCards, stored.boardCards || {}, []),
    calendarEvents: filterMap(msg.calendarEvents, stored.calendarEvents || {}, [])
  });

  if (typeof out.name === 'string' && (out.name === stored.name || !tierAtLeast(role, 'projectAdmin'))) {
    delete out.name;
  }
  if (out.header && typeof out.header === 'object' && (deepEqual(out.header, stored.header) || !tierAtLeast(role, 'projectAdmin'))) {
    delete out.header;
  }

  return out;
}

export const SET_WHOLE_FIELD_ARRAY_FIELDS = ['boardColumns', 'workflowItems'];
export const SET_WHOLE_FIELD_OBJECT_FIELDS = ['fieldOptions', 'header'];

export function handleSetWholeField(project: Project, msg: { baseFieldRevision?: number; value?: unknown; exact?: boolean; name?: unknown }, fieldName: keyof Project['fieldRevisions']): HandlerResult {
  const currentRev = (project.fieldRevisions && project.fieldRevisions[fieldName]) || 0;
  const baseRev = typeof msg.baseFieldRevision === 'number' ? msg.baseFieldRevision : -1;
  // Apps from sync version 3 on send the exact revision they edited; older
  // ones may guess ahead. Sending what is already there (a replay after a
  // lost ack) is not a conflict.
  const sameName = fieldName !== 'header' || typeof msg.name !== 'string' || msg.name === project.name;
  if (msg.exact && sameName && deepEqual(msg.value, project[fieldName])) return { project, changed: false, newFieldRevision: currentRev };
  if (msg.exact ? baseRev !== currentRev : baseRev < currentRev) {
    return { project, changed: false, rejected: 'stale', currentFieldRevision: currentRev };
  }
  if (SET_WHOLE_FIELD_ARRAY_FIELDS.indexOf(fieldName) !== -1 && !Array.isArray(msg.value)) {
    return { project, changed: false, error: 'setWholeField: ' + fieldName + ' must be an array' };
  }
  if (SET_WHOLE_FIELD_OBJECT_FIELDS.indexOf(fieldName) !== -1 && !isPlainObject(msg.value)) {
    return { project, changed: false, error: 'setWholeField: ' + fieldName + ' must be a plain object' };
  }
  if (fieldName === 'header' && !isSafeHeader(msg.value as Record<string, unknown>)) {
    return { project, changed: false, error: 'setWholeField: header has an invalid logo or archived value' };
  }
  // boardColumns/workflowItems render their id/color unescaped in every
  // Kanban view (col-swatch style="background:...", changeColumnColor()
  // onclick="...('+id+'...)") the same way job/card/event do above —
  // same validation, same reason.
  if (fieldName === 'boardColumns' || fieldName === 'workflowItems') {
    const itemsSafe = (msg.value as unknown[]).every(function (item) {
      if (!isPlainObject(item)) return false;
      const it = item as Record<string, unknown>;
      return (it.id === undefined || isSafeIdValue(it.id)) && isSafeColorIfPresent(it.color);
    });
    if (!itemsSafe) {
      return { project, changed: false, error: 'setWholeField: ' + fieldName + ' contains an unsafe id/color value' };
    }
  }
  const next = copyProjectForWrite(project);
  (next as Record<string, unknown>)[fieldName] = msg.value;
  if (!sameName && msg.name) next.name = msg.name as string;
  next.fieldRevisions[fieldName] = currentRev + 1;
  next.rev++;
  return { project: next, changed: true, newFieldRevision: currentRev + 1 };
}

export function handleDeleteFromMap(project: Project, msg: { mapKey?: string; id: string | number }): HandlerResult {
  const mapKey = msg.mapKey;
  const id = String(msg.id);
  if (!mapKey || ['jobs', 'boardCards', 'calendarEvents'].indexOf(mapKey) === -1) {
    return { project, changed: false, error: 'deleteFromMap: invalid mapKey' };
  }
  // Already gone (a repeat of the same delete): nothing to do.
  if (project.deletedIds[id] && !((project[mapKey as SyncKind] || {}) as Record<string, unknown>)[id]) return { project, changed: false };
  const next = copyProjectForWrite(project);
  const map = next[mapKey as 'jobs' | 'boardCards' | 'calendarEvents'] as Record<string, unknown>;
  delete map[id];
  delete map[String(msg.id)];
  next.deletedIds = mergeTombstones(next.deletedIds, { [id]: Date.now() });
  next.rev++;
  return { project: next, changed: true };
}

// A delete from an app of sync version 3: it names the version of everything
// it wants gone. If any of that has changed since (or a backup was restored),
// all of it stays, and the answer carries what the server has.
interface VersionedDelete { type?: string; mapKey?: string; id: string | number; jobId?: string; base?: number | null; also?: DeletedWith[]; restore?: number }
export function handleVersionedDelete(project: Project, msg: VersionedDelete, restoredAt: number): HandlerResult {
  const isPhase = msg.type === 'recordTombstone';
  const id = String(msg.id);
  const also = (Array.isArray(msg.also) ? msg.also : []).filter(function (a) { return a && SYNC_KINDS.indexOf(a.kind) !== -1; });
  if (!isPhase && SYNC_KINDS.indexOf(msg.mapKey as SyncKind) === -1) return { project, changed: false, error: 'deleteFromMap: invalid mapKey' };
  const own = function (kind: SyncKind, key: string): WireItem | undefined {
    const map = (project[kind] || {}) as unknown as Record<string, WireItem>;
    return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
  };
  const main: DeletedWith = { kind: isPhase ? 'jobs' : msg.mapKey as SyncKind, id: isPhase ? String(msg.jobId) : id, base: typeof msg.base === 'number' ? msg.base : null };
  const listed = [main].concat(also.map(function (a) { return { kind: a.kind, id: String(a.id), base: a.base }; }));
  // A card someone gave the job (or phase) since is a change to it too.
  Object.values(project.boardCards || {}).forEach(function (card) {
    const goes = isPhase ? card && card.jobId === msg.jobId && String(card.phaseId) === id : card && main.kind === 'jobs' && card.jobId === id;
    if (goes && !listed.some(function (x) { return x.kind === 'boardCards' && x.id === String(card.id); })) listed.push({ kind: 'boardCards', id: String(card.id), base: null });
  });
  const there = listed.filter(function (x) { return !!own(x.kind, x.id); });
  const changed = there.some(function (x) { return x.base !== ((own(x.kind, x.id) as WireItem).updatedAt || 0); });
  if (there.length && (changed || (typeof msg.restore === 'number' && msg.restore !== restoredAt))) {
    return { project, changed: false, items: listed.map(function (x): ItemResult {
      const item = own(x.kind, x.id);
      return item ? { kind: x.kind, id: x.id, status: 'conflict', version: item.updatedAt || 0, item } : { kind: x.kind, id: x.id, status: 'deleted' };
    }) };
  }
  const gone = (isPhase ? also : listed).filter(function (x) { return !!own(x.kind, String(x.id)); });
  // Already gone (a repeat of the same delete): nothing to do.
  if (!gone.length && (!isPhase || project.deletedIds[id])) return { project, changed: false };
  const next = copyProjectForWrite(project);
  const ids: Record<string, number> = { [id]: Date.now() };
  gone.forEach(function (x) { delete (next[x.kind] as unknown as Record<string, unknown>)[String(x.id)]; ids[String(x.id)] = Date.now(); });
  next.deletedIds = mergeTombstones(next.deletedIds, ids);
  next.rev++;
  return { project: next, changed: true };
}

export function handleRecordTombstone(project: Project, msg: { id: string | number }): HandlerResult {
  const id = String(msg.id);
  if (project.deletedIds[id]) return { project, changed: false };
  const next = copyProjectForWrite(project);
  next.deletedIds = mergeTombstones(next.deletedIds, { [id]: Date.now() });
  next.rev++;
  return { project: next, changed: true };
}

// attachment (the WS connection's own server-verified identity, from
// resolveIdentityFromToken() at connect time) is preferred over msg.who
// whenever it's available — msg.who is the client's own display-name
// preference (editable in localStorage, not authenticated), so trusting
// it outright let anyone attribute an activity-log entry to a different
// teammate. Same reasoning for `when`: Date.now() is always server time,
// never the client's claim, since a log a caller can backdate isn't much
// of an audit trail.
export function handleLogActivity(project: Project, msg: { who?: string; what?: string; eventId?: unknown }, attachment?: Attachment | null): HandlerResult {
  const next = copyProjectForWrite(project);
  const who = (attachment && attachment.displayName) || msg.who || 'Someone';
  const entry: StoredLogEntry = { who: who, what: msg.what || '', when: Date.now() };
  if (attachment && attachment.username) entry.by = attachment.username;
  if (isSafeIdValue(msg.eventId)) entry.eventId = String(msg.eventId);
  next.activityLog.push(entry);
  while (next.activityLog.length > ACTIVITY_LOG_CAP) next.activityLog.shift();
  next.rev++;
  return { project: next, changed: true };
}

// Minimum tier required to send each WebSocket message type — enforced in
// ApsRoom.webSocketMessage(), BEFORE applyMessage() ever runs, so an
// unauthorized write is rejected rather than applied and broadcast. Floors
// mirror what the client's own hasMinTier()/data-min-tier gating already
// treats as the minimum for the equivalent UI action. Types with no entry
// here (setPresence is short-circuited earlier; anything unrecognized)
// fall through unchanged to applyMessage()'s own 'unknown message type'
// error — this table only ever narrows, never grants new capability.
export const MESSAGE_TIER_REQUIREMENTS: Record<string, string> = {
  upsertProjectBatch: 'commenter',
  logActivity: 'commenter',
  upsertJob: 'editor',
  upsertCard: 'editor',
  upsertCalendarEvent: 'editor',
  deleteFromMap: 'editor',
  recordTombstone: 'editor',
  setBoardColumns: 'projectAdmin',
  setFieldOptions: 'projectAdmin',
  setHeader: 'projectAdmin',
  setWorkflowItems: 'projectAdmin',
  renameProject: 'projectAdmin',
  removeProject: 'admin'
};

// What only an app older than sync version 3 sends: a change that doesn't say
// what it was made from, so it can silently undo a newer one. Refused over
// the app's connection once REFUSE_OLD_APPS is on (room-do.ts). The server's
// own writers (the Claude connector, the hub, the saw reports) check what they
// change in other ways and don't come through there.
export function needsCurrentApp(msg: RoomMessage): boolean {
  switch (msg.type) {
    case 'upsertJob': case 'upsertCard': case 'upsertCalendarEvent': case 'renameProject': return true;
    case 'upsertProjectBatch': return !msg.base;
    case 'setBoardColumns': case 'setFieldOptions': case 'setHeader': case 'setWorkflowItems': return !msg.exact;
    case 'deleteFromMap': case 'recordTombstone': return msg.base === undefined;
    default: return false;
  }
}

// Does this message change or delete something the sender can't see? (Batches
// are checked item by item, in handleUpsertProjectBatch().)
function touchesHidden(project: Project, msg: RoomMessage, attachment: Attachment): boolean {
  const hidden = function (kind: SyncKind, id: unknown): boolean { return isHiddenFrom(project, kind, id, attachment); };
  const item = (msg.job || msg.card || msg.event || {}) as WireItem;
  switch (msg.type) {
    case 'upsertJob': return hidden('jobs', item.id);
    case 'upsertCard': return hidden('boardCards', item.id) || hidden('jobs', item.jobId);
    case 'upsertCalendarEvent': return hidden('calendarEvents', item.id);
    case 'deleteFromMap': case 'recordTombstone':
      return SYNC_KINDS.some(function (kind) { return hidden(kind, msg.id); }) || hidden('jobs', msg.jobId)
        || (Array.isArray(msg.also) && (msg.also as DeletedWith[]).some(function (a) { return a && SYNC_KINDS.indexOf(a.kind) !== -1 && hidden(a.kind, a.id); }));
    default: return false;
  }
}

export interface ApplyMessageResult {
  state: RoomState;
  changed: boolean;
  error?: string;
  rejected?: { reason: string; currentFieldRevision?: number };
  ack?: AckMessage;
}

// Messages that do something each time they run, so a repeat (the app sends
// again anything it got no answer to) must be recognized: activity lines, and
// deletes from older apps. Everything else carries a version, which already
// makes a repeat harmless.
//
// How many are remembered, per project: about 50 KB, stored with the project's
// settings, and at 100 activity lines a day some ten days' worth. For an
// activity line older than that there is no telling whether it is a repeat,
// so it is left out: a missing old line does no harm, a double one misleads.
const RUN_ONCE = ['logActivity', 'deleteFromMap', 'recordTombstone'];
export const RECENT_MSG_IDS_CAP = 1000;
function rememberedAs(msgId: string, now: number): string { return now.toString(36) + '.' + msgId; }
function alreadyApplied(project: Project, msg: RoomMessage): boolean {
  const seen = project.recentMsgIds || [];
  if (typeof msg.msgId !== 'string') return false;
  const end = '.' + msg.msgId;
  if (seen.some(function (s) { return s.endsWith(end); })) return true;
  if (msg.type !== 'logActivity' || seen.length < RECENT_MSG_IDS_CAP || typeof msg.when !== 'number') return false;
  return msg.when < parseInt(seen[0].split('.')[0], 36);
}

export function applyMessage(state: RoomState, msg: RoomMessage, attachment?: Attachment | null): ApplyMessageResult {
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
    return { state, changed: false, error: 'malformed message' };
  }
  if (!msg.projectId) {
    return { state, changed: false, error: 'message missing projectId' };
  }

  // Special-cased ahead of ensureProject() below: removing a project
  // operates on the whole state directly (see removeProject() just below
  // applyMessage), no reason to fabricate a blank project first.
  if (msg.type === 'removeProject') {
    // Only an empty one: nothing in the app deletes a project's jobs this way.
    const there = state.projects[msg.projectId];
    if (there && SYNC_KINDS.some(function (kind) { return Object.keys(there[kind] || {}).length > 0; })) {
      return { state, changed: false, error: 'That project has jobs, cards or events in it, so it was not removed' };
    }
    // Sent before a backup brought it back.
    if (there && state.restoredAt && msg.restore !== state.restoredAt) {
      return { state, changed: false, error: 'A backup was restored since, so that project was not removed' };
    }
    const result = removeProject(state, msg.projectId);
    return {
      state: result.state,
      changed: result.changed,
      ack: { type: 'ack', msgId: msg.msgId }
    };
  }

  const known = state.projects[msg.projectId];
  const versionedDelete = msg.type !== 'logActivity' && msg.base !== undefined && RUN_ONCE.indexOf(msg.type) !== -1;
  const runOnce = RUN_ONCE.indexOf(msg.type) !== -1 && !versionedDelete;
  if (runOnce || versionedDelete) {
    // None of these may bring a removed project back as an empty one.
    if (!known || (runOnce && alreadyApplied(known, msg))) return { state, changed: false, ack: { type: 'ack', msgId: msg.msgId } };
  }
  if (!known && msg.type === 'upsertProjectBatch' && msg.base && !msg.create) {
    const batch = msg as unknown as Record<SyncKind, WireItem[]>;
    const items: ItemResult[] = [];
    SYNC_KINDS.forEach(function (kind) { (batch[kind] || []).forEach(function (it) { items.push({ kind, id: String(it && it.id), status: 'deleted' }); }); });
    return { state, changed: false, ack: { type: 'ack', msgId: msg.msgId, items } };
  }
  if (!known && msg.type === 'upsertProjectBatch' && msg.base && attachment && !tierAtLeast(attachment.role, 'projectAdmin')) {
    return { state, changed: false, error: 'Your account isn’t allowed to add a project' };
  }
  if (!known && msg.exact) return { state, changed: false, error: 'That project no longer exists' };

  let working = ensureProject(state, msg.projectId, msg.seedProjectName as string | undefined);
  const project = working.projects[msg.projectId];
  let result: HandlerResult;

  if (attachment && touchesHidden(project, msg, attachment)) {
    if (RUN_ONCE.indexOf(msg.type) === -1) return { state, changed: false, error: 'That isn’t available to your account' };
    // A delete: nothing happened, and why is all it says.
    return { state, changed: false, ack: { type: 'ack', msgId: msg.msgId, items: [{ kind: (msg.mapKey as SyncKind) || 'jobs', id: String(msg.id), status: 'refused', reason: 'hidden' }] } };
  }

  switch (msg.type) {
    case 'upsertJob': result = handleUpsertJob(project, msg as { job?: Job }, attachment); break;
    case 'upsertCard': result = handleUpsertCard(project, msg as { card?: BoardCard }); break;
    case 'upsertCalendarEvent': result = handleUpsertCalendarEvent(project, msg as { event?: CalendarEvent }); break;
    case 'upsertProjectBatch': result = handleUpsertProjectBatch(project, msg as UpsertProjectBatchMessage, attachment, !known); break;
    case 'setBoardColumns': result = handleSetWholeField(project, msg as { baseFieldRevision?: number; value?: unknown }, 'boardColumns'); break;
    case 'setFieldOptions': result = handleSetWholeField(project, msg as { baseFieldRevision?: number; value?: unknown }, 'fieldOptions'); break;
    case 'setHeader': result = handleSetWholeField(project, msg as { baseFieldRevision?: number; value?: unknown }, 'header'); break;
    case 'setWorkflowItems': result = handleSetWholeField(project, msg as { baseFieldRevision?: number; value?: unknown }, 'workflowItems'); break;
    case 'deleteFromMap': result = versionedDelete ? handleVersionedDelete(project, msg as unknown as VersionedDelete, state.restoredAt || 0) : handleDeleteFromMap(project, msg as unknown as { mapKey?: string; id: string | number }); break;
    case 'recordTombstone': result = versionedDelete ? handleVersionedDelete(project, msg as unknown as VersionedDelete, state.restoredAt || 0) : handleRecordTombstone(project, msg as unknown as { id: string | number }); break;
    case 'logActivity': result = handleLogActivity(project, msg as { who?: string; what?: string }, attachment); break;
    case 'renameProject': {
      const next = copyProjectForWrite(project);
      next.name = (msg.name as string) || next.name;
      next.rev++;
      result = { project: next, changed: true };
      break;
    }
    default:
      return { state, changed: false, error: 'unknown message type: ' + msg.type };
  }

  if (result.error) return { state, changed: false, error: result.error };
  if (!result.changed) {
    return {
      state,
      changed: false,
      rejected: result.rejected ? { reason: result.rejected, currentFieldRevision: result.currentFieldRevision } : undefined,
      ack: { type: 'ack', msgId: msg.msgId, newFieldRevision: result.newFieldRevision, items: result.items }
    };
  }

  if (msg.type === 'deleteFromMap') result.project = keepLogReaders(project, result.project);
  if (runOnce && typeof msg.msgId === 'string') {
    result.project.recentMsgIds = (project.recentMsgIds || []).concat(rememberedAs(msg.msgId, Date.now())).slice(-RECENT_MSG_IDS_CAP);
  }
  const newState: RoomState = { ...working, projects: { ...working.projects, [msg.projectId]: result.project } };
  return {
    state: newState,
    changed: true,
    ack: { type: 'ack', msgId: msg.msgId, newFieldRevision: result.newFieldRevision, items: result.items }
  };
}

// A backup put back over the current room. Open and offline apps still hold
// what was here before, so what comes back has to win over all of it:
//   - every item, and every field revision, gets a version above anything
//     handed out so far, so an edit made from an older copy is out of date
//     (also one from an app that only goes by timestamps)
//   - what was added after the backup is remembered as deleted, so no app
//     brings it back; what was deleted after it is no longer deleted
export function restoredState(previous: RoomState, imported: RoomState, now: number = Date.now()): RoomState {
  // Also into an empty room: apps may still hold what was there before.
  const old = (previous && previous.projects) || {};
  const out: RoomState = { projects: {}, restoredAt: Math.max(now, (previous.restoredAt || 0) + 1) };
  Object.keys(imported.projects).forEach(function (pid) {
    const was: Partial<Project> = old[pid] || {};
    const next = { ...imported.projects[pid] } as Project;
    const gone: Record<string, number> = {};
    const back = new Set<string>();
    SYNC_KINDS.forEach(function (kind) {
      const before = (was[kind] || {}) as Record<string, WireItem>;
      const items = next[kind] as Record<string, WireItem> | undefined;
      if (items) {
        const restored: Record<string, WireItem> = {};
        Object.keys(items).forEach(function (id) {
          back.add(id);
          const version = Math.max(now, nextVersion(before[id]), nextVersion(items[id]));
          restored[id] = isPlainObject(items[id]) ? { ...items[id], updatedAt: version } : items[id];
        });
        (next as Record<string, unknown>)[kind] = restored;
      }
      Object.keys(before).forEach(function (id) { if (!items || !(id in items)) gone[id] = now; });
    });
    const deletedIds = Object.assign({}, was.deletedIds, next.deletedIds, gone) as Record<string, number>;
    back.forEach(function (id) { delete deletedIds[id]; });
    if (next.deletedIds || Object.keys(deletedIds).length) next.deletedIds = deletedIds;
    if (was.fieldRevisions || next.fieldRevisions) {
      const a = (was.fieldRevisions || {}) as unknown as Record<string, number>, b = (next.fieldRevisions || {}) as unknown as Record<string, number>;
      const revisions: Record<string, number> = {};
      ['boardColumns', 'fieldOptions', 'header', 'workflowItems'].forEach(function (f) { revisions[f] = Math.max(a[f] || 0, b[f] || 0) + 1; });
      next.fieldRevisions = revisions as unknown as Project['fieldRevisions'];
    }
    // Messages already handled stay handled.
    if (was.recentMsgIds) next.recentMsgIds = was.recentMsgIds;
    out.projects[pid] = next;
  });
  return out;
}

export interface RemoveProjectResult {
  state: RoomState;
  changed: boolean;
}

// Removes a project entirely. applyMessage() only lets an empty one through,
// and nothing in the app asks for it.
export function removeProject(state: RoomState, projectId: string): RemoveProjectResult {
  if (!state.projects[projectId]) return { state, changed: false };
  const next: RoomState = { ...state, projects: { ...state.projects } };
  delete next.projects[projectId];
  return { state: next, changed: true };
}

// --- WHO MAY SEE WHAT ---
// The one place on the server that decides which jobs, cards, calendar events
// and activity lines a person gets. The same rules as on screen
// (isJobVisibleToMe() in src/core/jobs.ts, isCalendarEventVisibleToMe() in
// src/views/calendar-events.ts):
//   - a job: project admins and admins see all of them; everyone else only the
//     jobs whose first card lists them as a member. Its cards go with it.
//   - a calendar event: "private" is its maker's, "members" is for the people
//     picked. Project admins see all of them; admins, on purpose, do not.
//   - a restricted account only ever gets its own project (room-state.ts).
// Pure functions over the room data. Nothing here changes it.
import { tierAtLeast } from './tiers.ts';
import { SYNC_KINDS } from './sync-wire.ts';
import type { SyncKind } from './sync-wire.ts';
import type { Project, ActivityLogEntry } from './types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;
// seesAll: the server itself (a saw's report), not a person.
export interface Viewer { username: string; role: string; seesAll?: unknown }

// Stored with an activity line, never sent to anyone.
export interface StoredLogEntry extends ActivityLogEntry {
  eventId?: string;       // the calendar event it names
  wasOpen?: boolean;      // that event was deleted, and everyone could see it
}

const own = (map: AnyObj | undefined, id: unknown): any => (map && Object.prototype.hasOwnProperty.call(map, String(id)) ? map[String(id)] : undefined);
const seesAllJobs = (v: Viewer) => !!v.seesAll || tierAtLeast(v.role, 'projectAdmin');
const seesAllEvents = (v: Viewer) => !!v.seesAll || v.role === 'projectAdmin';
export function seesEverything(v: Viewer): boolean { return seesAllJobs(v) && seesAllEvents(v); }

// Accounts are lowercase (normalizeUsername()), but the app used to store names
// as they were typed at sign-in: "PatSmith" made an event that is patsmith's.
const isPerson = (name: unknown, v: Viewer) => !!name && String(name).trim().toLowerCase() === v.username.toLowerCase();
const listed = (list: unknown, v: Viewer) => Array.isArray(list) && list.some((name) => isPerson(name, v));
const membersOn = (card: AnyObj | undefined): string[] => {
  const m = card && card.customFields && card.customFields.members;
  return Array.isArray(m) ? m : [];
};
function firstPhaseId(job: AnyObj): string | null {
  return (Array.isArray(job.phases) && job.phases.length && job.phases[0] && job.phases[0].id) || null;
}

export function isJobVisibleTo(job: AnyObj, cards: AnyObj[], user: Viewer): boolean {
  if (seesAllJobs(user)) return true;
  const first = firstPhaseId(job);
  return listed(membersOn(cards.find((c) => c.jobId === job.id && (c.phaseId || null) === first)), user);
}
export function isEventVisibleTo(evt: AnyObj, user: Viewer): boolean {
  const visibility = evt.visibility || 'all';
  if (visibility === 'all' || seesAllEvents(user)) return true;
  if (visibility === 'private') return isPerson(evt.createdBy, user);
  if (visibility === 'members') return listed(evt.visibleMembers, user);
  return true;
}

// Each job's cards. A project is replaced, never changed, on every write
// (copyProjectForWrite() in room-state.ts), so this is worked out once for each.
const cardIndex = new WeakMap<object, Map<string, AnyObj[]>>();
function cardsOfJob(p: Project, jobId: string): AnyObj[] {
  const all = p.boardCards || {};
  let m = cardIndex.get(all);
  if (!m) {
    m = new Map();
    for (const c of Object.values(all) as AnyObj[]) {
      if (!c) continue;
      const have = m.get(String(c.jobId));
      if (have) have.push(c); else m.set(String(c.jobId), [c]);
    }
    cardIndex.set(all, m);
  }
  return m.get(jobId) || [];
}
function maySeeJob(p: Project, job: AnyObj, v: Viewer): boolean { return isJobVisibleTo(job, seesAllJobs(v) ? [] : cardsOfJob(p, String(job.id)), v); }

export function maySee(p: Project, kind: SyncKind, item: AnyObj, v: Viewer): boolean {
  if (!item) return false;
  if (kind === 'jobs') return maySeeJob(p, item, v);
  if (kind === 'calendarEvents') return isEventVisibleTo(item, v);
  if (seesAllJobs(v)) return true;
  const job = item.jobId ? own(p.jobs, item.jobId) : undefined;
  return job ? maySeeJob(p, job, v) : listed(membersOn(item), v);
}
// There is something with this id, and it isn't for this person.
export function isHiddenFrom(p: Project, kind: SyncKind, id: unknown, v: Viewer | null | undefined): boolean {
  const item = v ? own(p[kind] as AnyObj, id) : undefined;
  return !!item && !maySee(p, kind, item, v as Viewer);
}

// ---- Activity lines ----
// Only project admins and admins have the activity log (src/app/activity-log.ts).
// A line that names a calendar event is only passed on while that event is open
// to everyone (the app doesn't name the others). New lines say which event;
// those of older apps are matched by the title they quote.
function eventsNamed(p: Project, e: StoredLogEntry): AnyObj[] | null {
  const title = / calendar event "(.*)"$/.exec(String(e.what || ''));
  if (!e.eventId && !title) return null;
  return (e.eventId ? [own(p.calendarEvents, e.eventId)] : Object.values(p.calendarEvents || {}).filter((x) => x && x.title === title![1])).filter(Boolean);
}
const allOpen = (events: AnyObj[]) => events.length > 0 && !events.some((x) => x.visibility === 'private' || x.visibility === 'members');
function mayPassOn(p: Project, e: StoredLogEntry): boolean {
  const events = eventsNamed(p, e);
  return !events || !!e.wasOpen || allOpen(events);
}
export function activityFor(p: Project, v: Viewer | null | undefined): ActivityLogEntry[] {
  if (v && !seesAllJobs(v)) return [];
  const log = (p.activityLog || []) as StoredLogEntry[];
  return (v ? log.filter((e) => e && mayPassOn(p, e)) : log).map((e) => ({ who: e.who, what: e.what, when: e.when }));
}
// An event is being deleted: the lines naming it stay if everyone could see it.
export function keepOpenLines(before: Project, after: Project): Project {
  let any = false;
  const activityLog = ((after.activityLog || []) as StoredLogEntry[]).map((e) => {
    if (!e || e.wasOpen || !allOpen(eventsNamed(before, e) || []) || (eventsNamed(after, e) || []).length) return e;
    any = true;
    return { ...e, wasOpen: true };
  });
  return any ? { ...after, activityLog } : after;
}

// ---- A whole project, or one change to it ----
export function projectFor(p: Project, v: Viewer | null | undefined): Project {
  const out: Project = { ...p, activityLog: activityFor(p, v) };
  if (!v || seesEverything(v)) return out;
  SYNC_KINDS.forEach((kind) => {
    const seen: AnyObj = {};
    Object.keys(p[kind] || {}).forEach((id) => { const item = (p[kind] as AnyObj)[id]; if (maySee(p, kind, item, v)) seen[id] = item; });
    (out as AnyObj)[kind] = seen;
  });
  return out;
}

// `delta`: everything that changed (computeProjectDelta() in room-state.ts).
// What this person can see now and couldn't before comes along whole; what they
// can't see any more is in `removedIds`, so every app drops it, and in `hidden`,
// which says it wasn't deleted. null = nothing for them.
export function projectDeltaFor(before: Project, after: Project, delta: AnyObj, v: Viewer | null | undefined): AnyObj | null {
  if (delta.projectRemoved) return delta;
  if (delta.replace) return { ...delta, replace: projectFor(delta.replace, v) };
  const out: AnyObj = { ...delta };
  if (v && !seesEverything(v)) {
    const removed: AnyObj = {}, hidden: AnyObj = {};
    const ids: Record<SyncKind, Set<string>> = { jobs: new Set(), boardCards: new Set(), calendarEvents: new Set() };
    SYNC_KINDS.forEach((kind) => Object.keys(delta[kind] || {}).concat((delta.removedIds && delta.removedIds[kind]) || []).forEach((id) => ids[kind].add(id)));
    if (!seesAllJobs(v)) {
      // A job's members are on its card: a change there can show or hide all of it.
      const touched = new Set(ids.jobs);
      ids.boardCards.forEach((id) => [before, after].forEach((p) => { const c = own(p.boardCards, id); if (c && c.jobId) touched.add(String(c.jobId)); }));
      touched.forEach((id) => {
        const was = own(before.jobs, id), is = own(after.jobs, id);
        if ((!!was && maySeeJob(before, was, v)) === (!!is && maySeeJob(after, is, v))) return;
        ids.jobs.add(id);
        cardsOfJob(before, id).concat(cardsOfJob(after, id)).forEach((c) => ids.boardCards.add(String(c.id)));
      });
    }
    SYNC_KINDS.forEach((kind) => {
      const send: AnyObj = {}, gone: string[] = [], hide: string[] = [];
      ids[kind].forEach((id) => {
        const a = own(before[kind] as AnyObj, id), b = own(after[kind] as AnyObj, id);
        const was = !!a && maySee(before, kind, a, v), is = !!b && maySee(after, kind, b, v);
        if (is) { if (!was || a !== b) send[id] = b; }
        else if (was) { gone.push(id); if (b) hide.push(id); }
      });
      delete out[kind];
      if (Object.keys(send).length) out[kind] = send;
      if (gone.length) removed[kind] = gone;
      if (hide.length) hidden[kind] = hide;
    });
    delete out.removedIds;
    if (Object.keys(removed).length) out.removedIds = removed;
    if (Object.keys(hidden).length) out.hidden = hidden;
  }
  const log = activityFor(after, v);
  delete out.activityLog;
  if (JSON.stringify(log) !== JSON.stringify(activityFor(before, v))) out.activityLog = log;
  return Object.keys(out).some((k) => k !== 'rev' && k !== 'recentMsgIds') ? out : null;
}

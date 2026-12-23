// --- PANELS BUILT ---
// Karl, 2026-12-11: Reid counts up the length of every panel he built each day and types it
// into a spreadsheet. Instead: TeamSync shows a floor's panels grouped by bunk (the Bunk
// Organizer's plan when the floor has one, else by design file), the shop taps a panel when it
// is built, and TeamSync adds the feet: per day, exterior and interior apart, and for the job.
//
// Where the panels come from: the office PC's hourly scan (aps-hub/tools/hub_scan.py) sends each
// design file's panels with their lengths; hub.ts keeps them in their own rows (hub|w|...).
// Where the taps live: the room's Durable Object, one row per job folder under 'built|' (apart
// from 'hub|', which every scan replaces). A tap keeps the panel's length, so the feet can be
// added up without the panel lists.
//
//   POST /hub/built  { token, action: "jobs" }                      the jobs that have panels
//                    { token, action: "get", projectId, jobId }     one job: floors, bunks, panels
//                    { token, action: "set", projectId, jobId, hub, panels: [[file, label]...], built, day? }
//                                                                   day (YYYY-MM-DD) = a day picked by hand instead of today
//                    { token, action: "today" }                     the Panel page: built today / this week,
//                                                                   what is being built now, what comes from Cut
//                    { token, action: "trucks" }                    the Deliver page: how many trucks the Bunk
//                                                                   Organizer planned, per job and floor
//   Bearer HUB_SYNC_TOKEN + { action: "all" }                       every tap (the office PC keeps a copy)
import type { Project, Job, RoomState } from './types.ts';
import type { KvStorage } from './room-storage.ts';
import type { HubJob, HubFile, HubBunkPlan, HubBunkSave } from './hub.ts';
import { readHub, readWalls, hubJobsFor, mergeWebPlans, readWebPlans } from './hub.ts';
import { partOf, progressOf } from './progress.ts';
import type { ProgressOut } from './progress.ts';
import { isJobVisible, cardsOf, columnsOf, isProjectArchived, jobUnits, isRealTask, stageName, addDays } from './mcp/schedule.ts';
import type { McpUser } from './mcp/schedule.ts';
import { resolveCaller, getUser, timingSafeEqualStr } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { getRoomStub } from './room-stub.ts';
import { cutToday } from './cut.ts';
import { readSaws } from './saw.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

export const BUILT_PREFIX = 'built|';
export const BUILT_MIN_TIER = 'editor';   // who may tap (Reid is an editor); everyone who sees the job may look
const MAX_TAPS = 600;
export const MAX_BACK_DAYS = 90;   // how far back a forgotten day can be filled in

// One built panel: the day, who tapped it, its length in inches, 'ext' | 'int' | ''.
export interface Tap { d: string; by: string; in: number; k: string }
export interface BuiltRow { hub: string; walls: Record<string, Tap> }   // key = fileKey + '|' + label
export type Walls = [string, number][];

const rowKey = (hubId: string) => BUILT_PREFIX + encodeURIComponent(hubId);
// A design file inside its job folder. The same file name in two folders is two buildings.
export function fileKey(f: HubFile): string {
  return ((f.folder ? f.folder + '/' : '') + f.file).replace(/\\/g, '/').toLowerCase();
}
const tapKey = (file: string, label: string) => file + '|' + label;

export async function readBuilt(storage: KvStorage): Promise<Map<string, BuiltRow>> {
  const rows = await storage.list<BuiltRow>({ prefix: BUILT_PREFIX });
  const out = new Map<string, BuiltRow>();
  rows.forEach((r) => { if (r && r.hub && r.walls) out.set(r.hub, r); });
  return out;
}

// Feet tapped per design file of one folder, and the last day anything was tapped: for the
// Panel percentage (progress.ts) and the job record (hub.ts).
export interface Tapped { files: Record<string, number>; last: string; feet: number }
export function tappedOf(row: BuiltRow | undefined): Tapped | null {
  if (!row) return null;
  const files: Record<string, number> = {};
  let last = '', inches = 0;
  Object.keys(row.walls).forEach((k) => {
    const t = row.walls[k], f = k.slice(0, k.lastIndexOf('|'));
    files[f] = (files[f] || 0) + t.in / 12;
    inches += t.in;
    if (t.d > last) last = t.d;
  });
  return inches ? { files, last, feet: Math.round(inches / 12) } : null;
}
export function attachBuilt(jobs: HubJob[], rows: Map<string, BuiltRow>): void {
  jobs.forEach((h) => { const t = tappedOf(rows.get(h.id)); if (t) h.tapped = t; });
}

// The design files whose panels count: a whole-floor file is left out when the same floor also
// has its parts as separate files (the same walls twice), as in progress.ts.
function countedFiles(h: HubJob): { f: HubFile; i: number }[] {
  const parted = new Set(h.design.filter((f) => partOf(f.part)).map((f) => f.floor));
  return h.design.map((f, i) => ({ f, i })).filter((x) => /\.ehx$/i.test(x.f.file) && (x.f.w || 0) > 0 && (partOf(x.f.part) || !parted.has(x.f.floor)));
}
const kindOf = (part: string, label: string) => (/^ext/i.test(part) ? 'ext' : /^int/i.test(part) ? 'int' : /^\w*E-/i.test(label) ? 'ext' : /^\w*I-/i.test(label) ? 'int' : '');
const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const PART_NAME: Record<string, string> = { 'Ext': 'Exterior', 'Int B': 'Interior bearing', 'Int NB': 'Interior non-bearing' };

export interface ViewPanel { id: string; f: number; in: number; k: string; d: string }
export interface ViewGroup { name: string; kind: string; panels: ViewPanel[] }
export interface ViewFloor { id: string; label: string; hub: string; files: string[]; groups: ViewGroup[]; built: number; total: number }
export interface ViewDay { date: string; feet: number; ext: number; int: number }
export interface BuiltView { floors: ViewFloor[]; days: ViewDay[]; built: number; total: number }

// One job's floors, with their panels grouped by bunk and marked built or not.
export function builtView(folders: HubJob[], walls: Map<string, Map<number, Walls>>, taps: Map<string, BuiltRow>): BuiltView {
  const floors: ViewFloor[] = [];
  const perDay = new Map<string, ViewDay>();
  folders.forEach((h) => {
    const row = taps.get(h.id);
    if (row) Object.values(row.walls).forEach((t) => {
      const d = perDay.get(t.d) || { date: t.d, feet: 0, ext: 0, int: 0 };
      d.feet += t.in / 12; if (t.k === 'ext') d.ext += t.in / 12; else if (t.k === 'int') d.int += t.in / 12;
      perDay.set(t.d, d);
    });
    const mine = walls.get(h.id) || new Map<number, Walls>();
    const byFloor = new Map<string, { f: HubFile; i: number }[]>();
    countedFiles(h).forEach((x) => { if (mine.get(x.i)) byFloor.set(x.f.floor, (byFloor.get(x.f.floor) || []).concat([x])); });
    Array.from(byFloor.keys()).sort((a, b) => (a ? 0 : 1) - (b ? 0 : 1) || natural(a, b)).forEach((floor) => {
      const files = (byFloor.get(floor) || []).sort((a, b) => natural(a.f.part || '~', b.f.part || '~') || natural(a.f.file, b.f.file));
      const keys = files.map((x) => fileKey(x.f));
      // every panel of the floor, by label (the first file that has it)
      const byLabel = new Map<string, ViewPanel>();
      const perFile: ViewPanel[][] = files.map(() => []);
      files.forEach((x, fi) => (mine.get(x.i) || []).forEach(([label, inches]) => {
        const tap = row ? row.walls[tapKey(keys[fi], label)] : undefined;
        const p: ViewPanel = { id: label, f: fi, in: inches, k: kindOf(x.f.part, label), d: tap ? tap.d : '' };
        perFile[fi].push(p);
        if (!byLabel.has(label)) byLabel.set(label, p);
      }));
      const groups: ViewGroup[] = [];
      const used = new Set<ViewPanel>();
      // bunks from the Bunk Organizer's plans for this floor
      const plans = (h.bunkOrganizer || []).filter((b) => b.plan && String(b.floor || '') === String(floor || '')).map((b) => b.plan as HubBunkPlan);
      plans.forEach((plan, pi) => plan.bunks.forEach((b) => {
        const panels: ViewPanel[] = [];
        b.layers.forEach((layer) => layer.forEach((label) => { const p = byLabel.get(label); if (p && !used.has(p)) { used.add(p); panels.push(p); } }));
        if (!panels.length) return;
        const kinds = new Set(panels.map((p) => p.k));
        groups.push({ name: 'Bunk ' + b.n + (plans.length > 1 && plan.label ? ' (' + plan.label + ')' : pi ? ' (' + (pi + 1) + ')' : ''), kind: kinds.size === 1 ? panels[0].k : /ext/i.test(b.type) ? 'ext' : /int/i.test(b.type) ? 'int' : '', panels });
      }));
      // what no bunk holds (or the whole file when the floor has no plan), file by file
      files.forEach((x, fi) => {
        const rest = perFile[fi].filter((p) => !used.has(p));
        if (!rest.length) return;
        const part = PART_NAME[partOf(x.f.part)] || (files.length === 1 && byFloor.size === 1 ? 'Panels' : x.f.file.replace(/\.ehx$/i, ''));
        const kinds = new Set(rest.map((p) => p.k));
        groups.push({ name: groups.length && plans.length ? part + ', not in a bunk yet' : part, kind: kinds.size === 1 ? rest[0].k : '', panels: rest });
      });
      const all = perFile.reduce((a, b) => a.concat(b), [] as ViewPanel[]);
      const building = folders.length > 1 ? (h.building ? 'Building ' + h.building : h.name) : '';
      const fl = floor ? (/^\d+$/.test(floor) ? 'Floor ' + floor : floor) : '';
      floors.push({
        id: h.id + '|' + floor, hub: h.id, files: keys, groups,
        label: [building, fl || (byFloor.size > 1 ? 'Other' : '')].filter(Boolean).join(', ') || 'All panels',
        built: Math.round(all.filter((p) => p.d).reduce((s, p) => s + p.in, 0) / 12), total: Math.round(all.reduce((s, p) => s + p.in, 0) / 12),
      });
    });
  });
  const days = Array.from(perDay.values()).sort((a, b) => (a.date < b.date ? 1 : -1)).map((d) => ({ date: d.date, feet: Math.round(d.feet), ext: Math.round(d.ext), int: Math.round(d.int) }));
  return { floors, days, built: floors.reduce((s, f) => s + f.built, 0), total: floors.reduce((s, f) => s + f.total, 0) };
}

// Marks panels built (on `today`, the day being marked) or not built. Only panels the folder's
// design files really have. A panel already built keeps its day, unless `move` (a day picked by
// hand, Karl 2026-12-21: "go back to a specific day"): then it is moved to the day being marked.
export function applyTaps(row: BuiltRow, h: HubJob, mine: Map<number, Walls>, panels: [string, string][], built: boolean, who: string, today: string, move = false): number {
  const have = new Map<string, { in: number; k: string }>();
  countedFiles(h).forEach((x) => { const fk = fileKey(x.f); (mine.get(x.i) || []).forEach(([label, inches]) => have.set(tapKey(fk, label), { in: inches, k: kindOf(x.f.part, label) })); });
  let changed = 0;
  panels.forEach(([file, label]) => {
    const k = tapKey(String(file), String(label));
    const w = have.get(k);
    if (!w) return;
    if (built && (!row.walls[k] || (move && row.walls[k].d !== today))) { row.walls[k] = { d: today, by: who, in: w.in, k: w.k }; changed++; }
    else if (!built && row.walls[k]) { delete row.walls[k]; changed++; }
  });
  return changed;
}

const STAGE_RANK = ['panel', 'cut', 'design', 'deliver'];

// ---- The Panel page's "Today" (Karl, 2026-12-11: the APS layer's Panel stage) ----
export interface TodayRow { projectId: string; jobId: string; name: string; unit: string; pct: number | null; start: string; finish: string; deliver: string; cut: number | null }
export interface TodayDay { date: string; feet: number; ext: number; int: number; jobs: { name: string; feet: number }[] }
export interface PanelToday { today: string; canMark: boolean; feet: { today: number; ext: number; int: number; week: number }; days: TodayDay[]; now: TodayRow[]; next: TodayRow[] }
const day10 = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
const LATE_DAYS = 10;   // a Panel bar this long past its dates and not finished is not "now" any more
const NEXT_DAYS = 7;

export function panelToday(state: RoomState, hub: HubJob[], taps: Map<string, BuiltRow>, me: McpUser, today: string): PanelToday {
  const now: TodayRow[] = [], next: TodayRow[] = [];
  const perDay = new Map<string, { feet: number; ext: number; int: number; jobs: Map<string, number> }>();
  const seenFolders = new Set<string>();
  Object.keys(state.projects || {}).forEach((pid) => {
    const p = state.projects[pid];
    if (!p || isProjectArchived(p)) return;
    const cols = columnsOf(p);
    const out: ProgressOut = { jobs: {}, phases: {}, tasks: {} };
    progressOf(p, hub, today, out, (job) => isJobVisible(job, p, me));
    Object.values(p.jobs || {}).forEach((job) => {
      if (!job || job.archived || !isJobVisible(job, p, me)) return;
      // feet marked built, by day, under this job's name (a folder counts once)
      hubJobsFor(job, p, hub).forEach((h) => {
        const row = taps.get(h.id);
        if (!row || seenFolders.has(h.id)) return;
        seenFolders.add(h.id);
        Object.values(row.walls).forEach((t) => {
          const d = perDay.get(t.d) || { feet: 0, ext: 0, int: 0, jobs: new Map<string, number>() };
          d.feet += t.in / 12; if (t.k === 'ext') d.ext += t.in / 12; else if (t.k === 'int') d.int += t.in / 12;
          d.jobs.set(String(job.name), (d.jobs.get(String(job.name)) || 0) + t.in / 12);
          perDay.set(t.d, d);
        });
      });
      jobUnits(job).forEach((u) => {
        const real = u.tasks.filter((t) => isRealTask(t));
        const of = (re: RegExp) => real.filter((t) => re.test(stageName(t, cols).toLowerCase()) && day10(t.start));
        const cutTask = of(/^cut/)[0], deliver = of(/^deliver/)[0];
        of(/^panel/).forEach((t) => {
          const start = day10(t.start), finish = day10(t.finish) || start;
          const pct = out.tasks[String(t.id)];
          const row: TodayRow = {
            projectId: pid, jobId: String(job.id), name: String(job.name), unit: [u.phase, u.subPhase].filter(Boolean).join(' · '),
            pct: pct === undefined ? null : pct, start, finish, deliver: deliver ? day10(deliver.start) : '',
            cut: cutTask && out.tasks[String(cutTask.id)] !== undefined ? out.tasks[String(cutTask.id)] : null,
          };
          if (start > today) { if (start <= addDays(today, NEXT_DAYS)) next.push(row); return; }
          if (finish >= today || (row.pct !== null && row.pct < 100 && finish >= addDays(today, -LATE_DAYS))) now.push(row);
        });
      });
    });
  });
  const byDate = (a: TodayRow, b: TodayRow, k: 'start' | 'finish') => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  now.sort((a, b) => byDate(a, b, 'finish'));
  next.sort((a, b) => byDate(a, b, 'start'));
  const days: TodayDay[] = Array.from(perDay.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 30).map(([date, d]) => ({
    date, feet: Math.round(d.feet), ext: Math.round(d.ext), int: Math.round(d.int),
    jobs: Array.from(d.jobs.entries()).map(([name, f]) => ({ name, feet: Math.round(f) })).sort((a, b) => b.feet - a.feet),
  }));
  // this week = Monday through today
  const dow = (new Date(today + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const monday = addDays(today, -dow);
  let week = 0;
  perDay.forEach((d, date) => { if (date >= monday && date <= today) week += d.feet; });
  const t = perDay.get(today);
  return { today, canMark: tierAtLeast(me.role, BUILT_MIN_TIER), feet: { today: Math.round(t ? t.feet : 0), ext: Math.round(t ? t.ext : 0), int: Math.round(t ? t.int : 0), week: Math.round(week) }, days, now, next };
}

// ---- The trucks the Bunk Organizer planned, for the Panel area's Deliver page (Karl, 2026-12-14) ----
export interface TruckPlan { project: string; floor: string; label: string; trucks: number | null; hand: boolean }
export function trucksByJob(state: RoomState, hub: HubJob[], me: McpUser): { projectId: string; jobId: string; plans: TruckPlan[] }[] {
  const out: { projectId: string; jobId: string; plans: TruckPlan[] }[] = [];
  Object.keys(state.projects || {}).forEach((pid) => {
    const p = state.projects[pid];
    if (!p || isProjectArchived(p)) return;
    Object.values(p.jobs || {}).forEach((job) => {
      if (!job || job.archived || !isJobVisible(job, p, me)) return;
      const seen = new Set<string>();
      const plans: TruckPlan[] = [];
      hubJobsFor(job, p, hub).forEach((h) => (h.bunkOrganizer || []).forEach((b) => {
        const key = b.project + '|' + b.floor;
        if (!b.plan || seen.has(key)) return;
        seen.add(key);
        const tr = b.plan.trucks;
        plans.push({ project: b.project, floor: b.floor, label: b.plan.label, trucks: tr ? tr.loads.length : null, hand: !!(tr && tr.hand) });
      }));
      if (plans.length) out.push({ projectId: pid, jobId: String(job.id), plans });
    });
  });
  return out;
}

// What the Deliver page needs of the web Bunk Organizer's plans (read from R2 outside the room):
// who, which floor, when, and the trucks (count and whether set by hand); the bunks stay behind.
function slimPlan(b: HubBunkSave): HubBunkSave | null {
  if (!b.plan) return null;
  const tr = b.plan.trucks;
  return { project: b.project, floor: b.floor, bunks: b.bunks, walls: b.walls, savedAt: b.savedAt, web: true,
    plan: { label: b.plan.label, file: b.plan.file, updatedAt: b.plan.updatedAt, bunks: [], precut: [], yard: null,
      trucks: tr ? { hand: tr.hand, choice: tr.choice, yardChanged: tr.yardChanged, loads: tr.loads.map((l) => ({ n: l.n, trailer: l.trailer, bunks: [], order: [], weight: l.weight })), notOnTruck: [] } : null } };
}

// Runs inside the room's Durable Object (room-do.ts /internal/built): it has the storage.
export async function builtRequest(storage: KvStorage, state: RoomState, body: AnyObj, today: string): Promise<{ status: number; data: unknown }> {
  const me = body.user as McpUser;
  if (body.action === 'all') return { status: 200, data: { rows: Array.from((await readBuilt(storage)).values()) } };
  const hub = await readHub(storage, { plans: ['cut', 'today', 'jobs'].indexOf(String(body.action)) === -1 });
  const canMark = tierAtLeast(me.role, BUILT_MIN_TIER);
  const hasPanels = (h: HubJob) => h.design.some((f) => (f.w || 0) > 0);
  if (body.action === 'cut') return { status: 200, data: cutToday(state, hub.jobs, await readSaws(storage), me, today) };
  if (body.action === 'today') return { status: 200, data: panelToday(state, hub.jobs, await readBuilt(storage), me, today) };
  if (body.action === 'trucks') {
    const web: HubBunkSave[] = Array.isArray(body.web) ? body.web : [];
    return { status: 200, data: { jobs: trucksByJob(state, web.length ? mergeWebPlans(hub.jobs, web) : hub.jobs, me) } };
  }
  if (body.action === 'jobs') {
    const jobs: AnyObj[] = [];
    Object.keys(state.projects || {}).forEach((pid) => {
      const p = state.projects[pid];
      if (!p || isProjectArchived(p)) return;
      const cols = columnsOf(p);
      Object.values(p.jobs || {}).forEach((job) => {
        if (!job || job.archived || !isJobVisible(job, p, me)) return;
        const folders = hubJobsFor(job, p, hub.jobs).filter(hasPanels);
        if (!folders.length) return;
        const stages = cardsOf(p).filter((c) => c.jobId === job.id).map((c) => String((cols.find((k) => k.id === c.column) || {}).label || '').toLowerCase());
        const rank = Math.min(...stages.map((s) => { const i = STAGE_RANK.findIndex((r) => s.indexOf(r) === 0); return i === -1 ? 9 : i; }), 9);
        const total = folders.reduce((s, h) => s + countedFiles(h).reduce((a, x) => a + (x.f.feet || 0), 0), 0);
        const built = folders.reduce((s, h) => s + (h.tapped ? h.tapped.feet : 0), 0);
        if (rank === 9 && !built) return;   // not in Design, Cut, Panel or Deliver: nothing to build
        jobs.push({ projectId: pid, jobId: job.id, name: job.name, rank, built, total });
      });
    });
    jobs.sort((a, b) => a.rank - b.rank || String(a.name).localeCompare(String(b.name)));
    return { status: 200, data: { jobs, canMark } };
  }
  const project: Project | undefined = typeof body.projectId === 'string' ? state.projects[body.projectId] : undefined;
  const job: Job | undefined = project && typeof body.jobId === 'string' ? (project.jobs || {})[body.jobId] : undefined;
  if (!project || !job || isProjectArchived(project) || !isJobVisible(job, project, me)) return { status: 404, data: { error: 'No such job.' } };
  const folders = hubJobsFor(job, project, hub.jobs).filter(hasPanels);
  const walls = new Map<string, Map<number, Walls>>();
  for (const h of folders) walls.set(h.id, await readWalls(storage, h.id));
  const taps = await readBuilt(storage);
  if (body.action === 'set') {
    if (!canMark) return { status: 403, data: { error: 'Marking panels built is for people who can change the schedule. Ask an admin.' } };
    const h = folders.find((x) => x.id === body.hub);
    const panels: [string, string][] = (Array.isArray(body.panels) ? body.panels : []).filter((x: unknown) => Array.isArray(x) && x.length === 2).slice(0, MAX_TAPS);
    if (!h || !panels.length) return { status: 400, data: { error: 'Nothing to mark.' } };
    // a day picked by hand (a day that was forgotten): a real day, not ahead of today, not long ago
    let day = today;
    const picked = body.day !== undefined && body.day !== null && body.day !== '';
    if (picked) {
      const d = typeof body.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.day) ? new Date(body.day + 'T00:00:00Z') : null;
      if (!d || isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== body.day || body.day > today || body.day < addDays(today, -MAX_BACK_DAYS)) {
        return { status: 400, data: { error: 'Pick a day from the last ' + MAX_BACK_DAYS + ' days, up to today.' } };
      }
      day = body.day;
    }
    const row = taps.get(h.id) || { hub: h.id, walls: {} };
    if (applyTaps(row, h, walls.get(h.id) || new Map(), panels, body.built !== false, me.username, day, picked)) {
      await storage.put({ [rowKey(h.id)]: row });
      taps.set(h.id, row);
    }
  } else if (body.action !== 'get') {
    return { status: 400, data: { error: 'action must be "jobs", "get" or "set"' } };
  }
  return { status: 200, data: Object.assign({ job: { projectId: body.projectId, jobId: job.id, name: job.name }, canMark, today }, builtView(folders, walls, taps)) };
}

export async function handleHubBuilt(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
  let body: AnyObj;
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400); }
  const secret = (env as unknown as { HUB_SYNC_TOKEN?: string }).HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  let me: McpUser;
  if (bearer) {
    if (!secret || secret.length < 32 || !timingSafeEqualStr(bearer, secret)) return json({ error: 'unauthorized' }, 401);
    if (body.action === 'set') return json({ error: 'the office PC only reads' }, 403);
    me = { username: 'office-pc', displayName: 'Office PC', role: 'admin', assignedProjectId: null };
  } else {
    const caller = await resolveCaller(env, body);
    const user = caller ? await getUser(env, caller.username) : null;
    if (!user) return json({ error: 'Invalid credentials' }, 401);
    if (body.action === 'all') return json({ error: 'not allowed' }, 403);
    me = { username: user.username, displayName: user.displayName, role: user.role, assignedProjectId: (user as AnyObj).assignedProjectId || null };
  }
  // the web Bunk Organizer's plans live in R2, which the room cannot read: the Deliver page's trucks
  let web: HubBunkSave[] = [];
  if (body.action === 'trucks') {
    try { web = await readWebPlans((env as unknown as { BACKUP_BUCKET?: R2Bucket }).BACKUP_BUCKET, slimPlan); } catch (e) { console.error('web bunk plans:', e); }
  }
  const res = await getRoomStub(env).fetch('https://internal/internal/built', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: body.action, projectId: body.projectId, jobId: body.jobId, hub: body.hub, panels: body.panels, built: body.built, day: body.day, web, user: me }),
  });
  return json(await res.json().catch(() => ({ error: 'not available' })), res.status);
}

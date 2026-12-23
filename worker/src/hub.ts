// --- APS HUB: the job record ---
// What the job folders on the shared drive show about each job's progress
// (design files exported, bunk sheets made, feet built per day, delivery
// tickets), read by the office PC's scanner (aps-hub/tools/hub_scan.py) and
// sent here every hour. TeamSync keeps it beside the schedule so Claude can
// answer "where is Highland at?" in one place.
//
// Storage: in the room's Durable Object, under its own prefix, apart from
// the schedule (room-storage.ts only ever lists 'p|' keys, so these never
// mix with projects):
//   hub|meta          { scannedAt, source, receivedAt, count }
//   hub|j|<id>        one record per job folder (id = the PO, or the folder path)
//   hub|b|<id>|<i>    that folder's i-th Bunk Organizer plan (bunks, yard,
//                     trucks), kept apart so one record stays small
//   hub|w|<id>|<i>    the panels (name, inches) of that folder's i-th design file, for the
//                     Built page (built.ts); read only when that page asks
// Every sync replaces the whole set. It is a copy of what the drive shows, so
// losing it costs nothing: the next scan writes it again.
import { listAll } from './r2.ts';
import type { Project, Job } from './types.ts';
import type { KvStorage } from './room-storage.ts';
import { timingSafeEqualStr, resolveCaller, getUser } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { getRoomStub } from './room-stub.ts';
import { jobUnits, isRealTask, isRealDay, stageName, columnsOf, customerOf, cardsOf, fmtDay, fmtRange, primaryCard } from './mcp/schedule.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

export const HUB_PREFIX = 'hub|';
const META_KEY = 'hub|meta';
const JOB_PREFIX = 'hub|j|';
const PLAN_PREFIX = 'hub|b|';
const WALL_PREFIX = 'hub|w|';
const MAX_WALLS = 1500;
const MAX_BUNKS = 400;
const BATCH = 128;
export const HUB_MAX_BODY = 4 * 1024 * 1024;
const MAX_JOBS = 3000;
const MAX_ITEMS = 300;
const MAX_STR = 300;

declare global {
  interface Env {
    HUB_SYNC_TOKEN?: string;
  }
}

import { readSaws, attachCuts, cutLines } from './saw.ts';
import type { HubCut } from './saw.ts';
import { readBuilt, attachBuilt } from './built.ts';
import type { Tapped, Walls } from './built.ts';

// w = how many panels (name + length) are kept for this file in its hub|w| row; walls = those
// panels on the way in (writeHub moves them to their row).
export interface HubFile { file: string; floor: string; part: string; date: string; folder?: string; panels?: number; feet?: number; w?: number; walls?: Walls }
export interface HubBuilt { file: string; part: string; date: string; feet: number; days: { date: string; feet: number }[]; sameAs?: string[] }
// Bunk Organizer's summary of one floor (bunk-organizer/hub_export.py):
// each bunk's walls bottom -> top, the yard's piles, what goes on each truck.
export interface HubBunk { n: number; type: string; unit: string; layers: string[][]; weight: number; height: number; flags: string[] }
export interface HubTruck { n: number; trailer: string; bunks: number[]; order: number[]; weight: number }
export interface HubBunkPlan {
  label: string; file: string; updatedAt: string; bunks: HubBunk[]; precut: string[];
  yard: { placed: boolean; since: string; changed: boolean; columns: { name: string; piles: { name: string; type: string; bunks: number[] }[] }[] } | null;
  trucks: { hand: boolean; choice: string; yardChanged: boolean; loads: HubTruck[]; notOnTruck: number[] } | null;
}
export interface HubBunkSave { project: string; floor: string; bunks: number | null; walls: number | null; savedAt: string; plan?: HubBunkPlan; web?: boolean }
export interface HubJob {
  id: string; po: string; name: string; customer: string; year: number; folder: string; building: string;
  // The folder's Google Drive web address (aps-hub/tools/drive_links.py), for the job window's folder picker.
  link?: string;
  design: HubFile[]; stacking: HubFile[]; built: HubBuilt[]; deliveries: HubFile[];
  bunkOrganizer: HubBunkSave[]; vertex: { project: string; changed: string }[];
  // Hours really worked, from the QuickBooks Time export (aps-hub tools/real_hours.py), matched by P.O.
  hours?: HubHours;
  // Cut progress the saws sent (saw.ts), matched to this folder's design files by name.
  cut?: HubCut[];
  // Feet of panel the shop marked built on the Built page (built.ts).
  tapped?: Tapped;
}
export interface HubHours { design: number; cut: number; panel: number; delivery: number; other: number; total: number; first: string; last: string; through: string }
export interface HubMeta { scannedAt: string; source: string; receivedAt: number; count: number }
export interface HubSnapshot { meta: HubMeta | null; jobs: HubJob[] }

// ---- Cleaning what the scanner sends: known fields only, sizes capped ----
function s(v: unknown, max = MAX_STR): string {
  // eslint-disable-next-line no-control-regex
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\ufffc\ufffd]/g, '').trim().slice(0, max) : typeof v === 'number' && isFinite(v) ? String(v) : '';
}
function n(v: unknown): number | null {
  return typeof v === 'number' && isFinite(v) ? Math.round(v) : null;
}
function d(v: unknown): string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
}
function list<T>(v: unknown, f: (x: AnyObj) => T): T[] {
  return Array.isArray(v) ? v.slice(0, MAX_ITEMS).filter((x) => x && typeof x === 'object').map((x) => f(x as AnyObj)) : [];
}
function nums(v: unknown, max = MAX_BUNKS): number[] {
  return Array.isArray(v) ? v.slice(0, max).map(n).filter((x): x is number => x !== null) : [];
}
function strs(v: unknown, max: number, len = 40): string[] {
  return Array.isArray(v) ? v.slice(0, max).map((x) => s(x, len)).filter(Boolean) : [];
}
function num1(v: unknown): number {
  return typeof v === 'number' && isFinite(v) ? Math.round(v * 10) / 10 : 0;
}
export function cleanBunkPlan(x: unknown): HubBunkPlan | undefined {
  if (!x || typeof x !== 'object' || !Array.isArray((x as AnyObj).bunks)) return undefined;
  const p = x as AnyObj;
  const many = <T>(v: unknown, max: number, f: (o: AnyObj) => T): T[] =>
    Array.isArray(v) ? v.slice(0, max).filter((o) => o && typeof o === 'object').map((o) => f(o as AnyObj)) : [];
  const y = p.yard && typeof p.yard === 'object' ? p.yard as AnyObj : null;
  const tr = p.trucks && typeof p.trucks === 'object' ? p.trucks as AnyObj : null;
  return {
    label: s(p.label, 100), file: s(p.file, 200), updatedAt: s(p.updatedAt, 20),
    bunks: many(p.bunks, MAX_BUNKS, (b) => ({ n: n(b.n) || 0, type: s(b.type, 20), unit: s(b.unit, 40),
      layers: Array.isArray(b.layers) ? b.layers.slice(0, 20).map((l: unknown) => strs(l, 20)).filter((l: string[]) => l.length) : [],
      weight: n(b.weight) || 0, height: num1(b.height), flags: strs(b.flags, 6, 160) })),
    precut: strs(p.precut, MAX_BUNKS),
    yard: y ? { placed: !!y.placed, since: s(y.since, 20), changed: !!y.changed,
      columns: many(y.columns, 40, (c) => ({ name: s(c.name, 10), piles: many(c.piles, 60, (q) => ({ name: s(q.name, 10), type: s(q.type, 20), bunks: nums(q.bunks, 40) })) })) } : null,
    trucks: tr ? { hand: !!tr.hand, choice: s(tr.choice, 20), yardChanged: !!tr.yardChanged,
      loads: many(tr.loads, 80, (l) => ({ n: n(l.n) || 0, trailer: s(l.trailer, 20), bunks: nums(l.bunks, 80), order: nums(l.order, 80), weight: n(l.weight) || 0 })),
      notOnTruck: nums(tr.notOnTruck) } : null,
  };
}

function cleanFile(x: AnyObj): HubFile {
  const out: HubFile = { file: s(x.file), floor: s(x.floor, 40), part: s(x.part, 40), date: d(x.date) };
  if (x.folder !== undefined) out.folder = s(x.folder);
  const p = n(x.panels), f = n(x.feet);
  if (p !== null) out.panels = p;
  if (f !== null) out.feet = f;
  if (Array.isArray(x.walls)) {
    const walls: Walls = [];
    (x.walls as unknown[]).slice(0, MAX_WALLS).forEach((wl) => {
      if (!Array.isArray(wl)) return;
      const label = s(wl[0], 20), inches = typeof wl[1] === 'number' && isFinite(wl[1]) && wl[1] > 0 ? Math.round(wl[1] * 10) / 10 : 0;
      if (label && inches) walls.push([label, inches]);
    });
    if (walls.length) out.walls = walls;
  }
  return out;
}

// Only a Google Drive folder address is kept as a folder's link.
export function driveFolderLink(v: unknown): string {
  const t = typeof v === 'string' ? v.trim() : '';
  return /^https:\/\/drive\.google\.com\/drive\/(u\/\d+\/)?folders\/[A-Za-z0-9_-]{10,100}$/.test(t) ? t : '';
}

export function cleanHubJob(x: AnyObj): HubJob | null {
  const id = s(x.id);
  if (!id) return null;
  return {
    id, po: /^\d{4}$/.test(s(x.po)) ? s(x.po) : '', name: s(x.name), customer: s(x.customer), year: n(x.year) || 0,
    folder: s(x.folder, 500), building: s(x.building, 20),
    ...(driveFolderLink(x.link) ? { link: driveFolderLink(x.link) } : {}),
    design: list(x.design, cleanFile), stacking: list(x.stacking, cleanFile), deliveries: list(x.deliveries, cleanFile),
    built: list(x.built, (b) => {
      const out: HubBuilt = { file: s(b.file), part: s(b.part, 40), date: d(b.date), feet: n(b.feet) || 0, days: list(b.days, (y) => ({ date: d(y.date), feet: n(y.feet) || 0 })) };
      if (Array.isArray(b.sameAs) && b.sameAs.length) out.sameAs = b.sameAs.slice(0, 5).map((v: unknown) => s(v)).filter(Boolean);
      return out;
    }),
    bunkOrganizer: list(x.bunkOrganizer, (b) => {
      const out: HubBunkSave = { project: s(b.project), floor: s(b.floor, 40), bunks: n(b.bunks), walls: n(b.walls), savedAt: s(b.savedAt, 20) };
      const plan = cleanBunkPlan(b.summary);
      if (plan) out.plan = plan;
      return out;
    }).slice(0, 12),
    vertex: list(x.vertex, (v) => ({ project: s(v.project), changed: d(v.changed) })),
    ...(cleanHours(x.hours) ? { hours: cleanHours(x.hours) as HubHours } : {}),
  };
}

function cleanHours(x: unknown): HubHours | null {
  if (!x || typeof x !== 'object') return null;
  const h = x as AnyObj;
  const v = (k: string) => Math.max(0, num1(h[k]) || 0);
  const out: HubHours = { design: v('design'), cut: v('cut'), panel: v('panel'), delivery: v('delivery'), other: v('other'), total: v('total'), first: d(h.first), last: d(h.last), through: d(h.through) };
  return out.total > 0 ? out : null;
}

export function cleanHubSync(body: unknown): { meta: { scannedAt: string; source: string }; jobs: HubJob[] } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'expected { scannedAt, source, jobs: [...] }' };
  const b = body as AnyObj;
  if (!Array.isArray(b.jobs)) return { error: 'jobs must be a list' };
  if (b.jobs.length > MAX_JOBS) return { error: 'too many jobs (at most ' + MAX_JOBS + ')' };
  const seen = new Set<string>();
  const jobs: HubJob[] = [];
  b.jobs.forEach((x: unknown) => {
    const j = x && typeof x === 'object' ? cleanHubJob(x as AnyObj) : null;
    if (j && !seen.has(j.id)) { seen.add(j.id); jobs.push(j); }
  });
  return { meta: { scannedAt: s(b.scannedAt, 40), source: s(b.source, 100) }, jobs };
}

// ---- Storage (inside the room's Durable Object) ----
export async function writeHub(storage: KvStorage, meta: { scannedAt: string; source: string }, jobs: HubJob[], now: number): Promise<void> {
  await storage.transaction(async (txn) => {
    const old = await txn.list<unknown>({ prefix: HUB_PREFIX });
    const keys = Array.from(old.keys());
    for (let i = 0; i < keys.length; i += BATCH) await txn.delete(keys.slice(i, i + BATCH));
    const entries: Record<string, unknown> = {};
    jobs.forEach((j) => {
      // plans in their own rows; the record keeps the rest
      const saves = (j.bunkOrganizer || []).map((b, i) => {
        if (!b.plan) return b;
        entries[PLAN_PREFIX + encodeURIComponent(j.id) + '|' + i] = b.plan;
        const rest = Object.assign({}, b);
        delete rest.plan;
        return rest;
      });
      // each design file's panels in their own row; the record keeps the count
      const design = (j.design || []).map((f, i) => {
        if (!f.walls) return f;
        entries[WALL_PREFIX + encodeURIComponent(j.id) + '|' + i] = f.walls;
        const rest = Object.assign({}, f, { w: f.walls.length });
        delete rest.walls;
        return rest;
      });
      entries[JOB_PREFIX + encodeURIComponent(j.id)] = Object.assign({}, j, { bunkOrganizer: saves, design });
    });
    entries[META_KEY] = { scannedAt: meta.scannedAt, source: meta.source, receivedAt: now, count: jobs.length } as HubMeta;
    const all = Object.keys(entries);
    for (let i = 0; i < all.length; i += BATCH) {
      const chunk: Record<string, unknown> = {};
      all.slice(i, i + BATCH).forEach((k) => { chunk[k] = entries[k]; });
      await txn.put(chunk);
    }
  });
}

// The bunk plans are by far the largest part: { plans: false } leaves them
// where they are, for everything that doesn't look at bunks or trucks.
export async function readHub(storage: KvStorage, opts: { plans?: boolean } = {}): Promise<HubSnapshot> {
  // the job records and the plans; the panel rows (hub|w|) stay where they are
  const [metaRow, jobRows, planRows] = await Promise.all([
    storage.get<HubMeta>(META_KEY), storage.list<unknown>({ prefix: JOB_PREFIX }),
    opts.plans === false ? new Map<string, unknown>() : storage.list<unknown>({ prefix: PLAN_PREFIX }),
  ]);
  const rows = new Map<string, unknown>([...jobRows, ...planRows]);
  if (metaRow) rows.set(META_KEY, metaRow);
  let meta: HubMeta | null = null;
  const jobs: HubJob[] = [];
  const plans = new Map<string, HubBunkPlan>();
  rows.forEach((v, k) => {
    if (k === META_KEY) meta = v as HubMeta;
    else if (k.startsWith(JOB_PREFIX)) jobs.push(v as HubJob);
    else if (k.startsWith(PLAN_PREFIX)) plans.set(k.slice(PLAN_PREFIX.length), v as HubBunkPlan);
  });
  if (plans.size) {
    jobs.forEach((j) => {
      (j.bunkOrganizer || []).forEach((b, i) => {
        const p = plans.get(encodeURIComponent(j.id) + '|' + i);
        if (p) b.plan = p;
      });
    });
  }
  attachCuts(jobs, await readSaws(storage));
  attachBuilt(jobs, await readBuilt(storage));
  return { meta, jobs };
}

// The panels of one folder's design files: index in its design list -> [name, inches][].
export async function readWalls(storage: KvStorage, hubId: string): Promise<Map<number, Walls>> {
  const prefix = WALL_PREFIX + encodeURIComponent(hubId) + '|';
  const rows = await storage.list<Walls>({ prefix });
  const out = new Map<number, Walls>();
  rows.forEach((v, k) => { const i = Number(k.slice(prefix.length)); if (Number.isInteger(i) && Array.isArray(v)) out.set(i, v); });
  return out;
}

// ---- POST /hub/sync (the office PC's scanner) ----
export async function handleHubSync(request: Request, env: Env): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const secret = env.HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32) return json({ error: 'hub sync is not set up' }, 503);
  if (!given || !timingSafeEqualStr(given, secret)) return json({ error: 'unauthorized' }, 401);
  const len = Number(request.headers.get('Content-Length') || 0);
  if (len > HUB_MAX_BODY) return json({ error: 'too large' }, 413);
  const text = await request.text();
  if (text.length > HUB_MAX_BODY) return json({ error: 'too large' }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch (e) { return json({ error: 'bad json' }, 400); }
  const clean = cleanHubSync(body);
  if ('error' in clean) return json({ error: clean.error }, 400);
  const res = await getRoomStub(env).fetch('https://internal/internal/hub-put', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(clean),
  });
  if (!res.ok) return json({ error: 'not saved' }, 500);
  return json({ ok: true, jobs: clean.jobs.length }, 200);
}

// ---- POST /hub/folders (the job window's link button) ----
// The job folders the office PC last saw that have a Drive link, newest year first, for picking a job's
// folder. Editors and above (the people who can set it); the names and links only, nothing else.
export interface HubFolder { name: string; customer: string; year: number; po: string; link: string }
export function folderList(jobs: HubJob[]): HubFolder[] {
  return jobs.filter((j) => j.link).map((j) => ({
    name: String(j.folder || '').split('/').pop() || j.name, customer: j.customer, year: j.year, po: j.po, link: j.link as string,
  })).sort((a, b) => (b.year - a.year) || a.customer.localeCompare(b.customer) || a.name.localeCompare(b.name));
}
// Inside the room's Durable Object (room-do.ts /internal/hub-folders).
export async function hubFolders(storage: KvStorage): Promise<{ folders: ReturnType<typeof folderList>; scannedAt: string }> {
  const snap = await readHub(storage, { plans: false });
  return { folders: folderList(snap.jobs), scannedAt: snap.meta ? snap.meta.scannedAt : '' };
}
export async function handleHubFolders(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
  let body: { token?: string };
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400); }
  const caller = await resolveCaller(env, body);
  const user = caller ? await getUser(env, caller.username) : null;
  if (!user) return json({ error: 'Invalid credentials' }, 401);
  if (!tierAtLeast(user.role, 'editor')) return json({ error: 'Only people who can change jobs can link a folder.' }, 403);
  const res = await getRoomStub(env).fetch('https://internal/internal/hub-folders', { method: 'POST' });
  if (!res.ok) return json({ error: 'not available' }, 500);
  return json(await res.json(), 200);
}

// ---- Which job folders belong to a TeamSync job ----
const STOP = new Set(['the', 'apartments', 'apartment', 'apts', 'and', 'phase', 'building', 'bldg']);
export function words(t: string): string[] {
  return (String(t || '').toLowerCase().match(/[a-z]+|\d+/g) || []).filter((w) => !STOP.has(w));
}
function norm(t: string): string {
  return words(t).join(' ');
}
function hasFacts(h: HubJob): boolean {
  return !!(h.design.length || h.stacking.length || h.built.length || h.deliveries.length);
}

// A folder belongs to the job when its PO is on the job's card (P.O.
// number); with no PO match, when the customer matches and every word of the job's name
// (numbers aside) is in the folder's name. A folder with nothing in it is
// shown only if it has a PO (a real job not designed yet); empty folders
// without one are left out.
export function hubJobsFor(job: Job, project: Project, hub: HubJob[]): HubJob[] {
  const pos = new Set<string>();
  cardsOf(project).filter((c) => c.jobId === job.id).forEach((c) => {
    const v = c.customFields && c.customFields.poNumber;
    (typeof v === 'string' ? v.match(/\d{4}/g) || [] : []).forEach((p) => pos.add(p));
  });
  const nameWords = words(String(job.name || '').replace(/\([^)]*\)/g, ' ')).filter((w) => !/^\d+$/.test(w));
  const cust = norm(customerOf(job, project));
  // A job that names its P.O. gets exactly those folders; the name is only a fallback.
  const byPo = hub.filter((h) => h.po && pos.has(h.po));
  const out = byPo.length ? byPo : hub.filter((h) => {
    if (!nameWords.length || (!hasFacts(h) && !h.po)) return false;
    if (cust && norm(h.customer) !== cust) return false;
    const hw = new Set(words(h.name));
    return nameWords.every((w) => hw.has(w));
  });
  return out.sort((a, b) => (b.year - a.year) || (a.po || '~').localeCompare(b.po || '~') || a.name.localeCompare(b.name));
}

// ---- The report ----
const STAGE_ORDER = ['design', 'cut', 'panel', 'deliver'];

function when(start: string, finish: string, today: string): string {
  if (!start) return 'no dates';
  const f = finish || start;
  const tag = f < today ? 'past' : start > today ? 'coming' : 'NOW';
  return fmtRange(start, f) + ' (' + tag + ')';
}

export function scheduleLines(job: Job, project: Project, today: string): string[] {
  const columns = columnsOf(project);
  const byPhase = new Map<string, Map<string, { start: string; finish: string }>>();
  jobUnits(job).forEach((u) => {
    const key = u.phase || 'Job';
    if (!byPhase.has(key)) byPhase.set(key, new Map());
    const m = byPhase.get(key) as Map<string, { start: string; finish: string }>;
    u.tasks.forEach((t) => {
      if (!isRealTask(t) || !isRealDay(t.start)) return;
      const st = stageName(t, columns);
      const f = isRealDay(t.finish) ? t.finish : t.start;
      const cur = m.get(st);
      if (!cur) m.set(st, { start: t.start, finish: f });
      else { if (t.start < cur.start) cur.start = t.start; if (f > cur.finish) cur.finish = f; }
    });
  });
  const lines: string[] = [];
  byPhase.forEach((m, phase) => {
    if (!m.size) return;
    const stages = Array.from(m.keys()).sort((a, b) => {
      const ia = STAGE_ORDER.indexOf(a.toLowerCase()), ib = STAGE_ORDER.indexOf(b.toLowerCase());
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    lines.push('- ' + phase + ': ' + stages.map((st) => { const r = m.get(st) as { start: string; finish: string }; return st + ' ' + when(r.start, r.finish, today); }).join(' · '));
  });
  return lines;
}

function floorLabel(f: string): string {
  return f ? (/^\d+$/.test(f) ? 'floor ' + f : f.toLowerCase()) : 'no floor in the name';
}

function groupByFloor<T extends { floor: string }>(items: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  items.forEach((x) => { const k = x.floor || ''; if (!m.has(k)) m.set(k, []); (m.get(k) as T[]).push(x); });
  return new Map(Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })));
}

export function hoursLine(x: HubHours): string {
  const r = (v: number) => String(Math.round(v * 10) / 10);
  return 'Real hours (QuickBooks Time, through ' + fmtDay(x.through) + '): design ' + r(x.design) + ' / cut ' + r(x.cut) + ' / panel ' + r(x.panel)
    + (x.delivery ? ', delivery ' + r(x.delivery) : '') + (x.other ? ', other ' + r(x.other) : '') + ', total ' + r(x.total)
    + (x.first ? ' (' + fmtDay(x.first) + ' to ' + fmtDay(x.last) + ')' : '');
}

export function hubJobLines(h: HubJob): string[] {
  const lines: string[] = ['PO ' + (h.po || '(none)') + ' — ' + h.name + ' [' + h.customer + '] (' + h.folder + ')'];
  if (h.hours) lines.push('  - ' + hoursLine(h.hours));
  if (h.design.length) {
    const parts: string[] = [];
    groupByFloor(h.design).forEach((fs, fl) => {
      parts.push(floorLabel(fl) + ': ' + fs.map((f) => (f.part || f.file) + ' ' + fmtDay(f.date) + (f.panels !== undefined ? ' (' + f.panels + ' panels, ' + (f.feet || 0).toLocaleString('en-US') + ' ft)' : '')).join(', '));
    });
    lines.push('  - Design exported (.ehx files): ' + parts.join('; '));
  } else lines.push('  - Design exported: no .ehx files in the folder yet');
  if (h.cut && h.cut.length) lines.push(...cutLines(h.cut));
  if (h.tapped) lines.push('  - Panels marked built in TeamSync (Built page): ' + h.tapped.feet.toLocaleString('en-US') + ' ft, last on ' + fmtDay(h.tapped.last));
  if (h.stacking.length) {
    const parts: string[] = [];
    groupByFloor(h.stacking).forEach((fs, fl) => { parts.push(floorLabel(fl) + ' ' + fmtDay(fs[fs.length - 1].date)); });
    lines.push('  - Bunk / stack / trailer sheets made: ' + parts.join(', '));
  }
  h.bunkOrganizer.filter((b) => b.plan || b.bunks !== null || b.walls !== null).forEach((b) => {
    if (b.plan) { lines.push('  - Bunk Organizer, ' + bunkPlanBrief(b.plan, b.floor) + ' (details: bunk_plan)'); return; }
    lines.push('  - Bunk Organizer: ' + floorLabel(b.floor) + ': ' + (b.bunks !== null ? b.bunks + ' bunks' : '?') + (b.walls !== null ? ', ' + b.walls + ' walls' : '') + (b.savedAt ? ' (saved ' + b.savedAt.slice(0, 10) + ')' : ''));
  });
  if (h.built.length) {
    h.built.forEach((b) => {
      if (b.sameAs && b.sameAs.length) {
        lines.push('  - Shop feet sheet ' + b.file + ': the same numbers as ' + b.sameAs.join(', ') + ' (copied with the folder, so not counted as built)');
        return;
      }
      const dated = b.days.filter((x) => x.date);
      const last = dated.length ? dated[dated.length - 1].date : '';
      lines.push('  - Built (shop feet sheet ' + b.file + '): ' + b.feet.toLocaleString('en-US') + ' ft' + (b.part ? ' ' + b.part : '') +
        (dated.length ? ' over ' + dated.length + ' days, last ' + fmtDay(last) : ' (no dates on the sheet; file saved ' + fmtDay(b.date) + ')'));
    });
  }
  if (h.deliveries.length) {
    lines.push('  - Delivery tickets (' + h.deliveries.length + '): ' + h.deliveries.map((x) => fmtDay(x.date) + ' ' + x.file.replace(/\.pdf$/i, '')).join(', '));
  } else lines.push('  - Delivery tickets: none in the folder');
  if (h.vertex.length) lines.push('  - Vertex project: ' + h.vertex.map((v) => v.project).join(', '));
  return lines;
}

// ---- Bunk Organizer plans (bunks, yard, trucks) ----
const TRAILER: Record<string, string> = { dovetail: 'Dove Tail', short: 'short trailer', both: 'Dove Tail and short' };
function lbs(v: number): string { return Math.round(v).toLocaleString('en-US') + ' lbs'; }
function inches(v: number): string {
  const ft = Math.floor(v / 12), inch = Math.round((v - ft * 12) * 10) / 10;
  return ft ? ft + "'-" + inch + '"' : inch + '"';
}
function day16(t: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(t) ? fmtDay(t.slice(0, 10)) : t;
}
function planName(p: HubBunkPlan, floor: string): string {
  return p.label || floorLabel(floor);
}
function truckLabel(t: HubTruck): string {
  return 'truck ' + t.n + ' (' + (TRAILER[t.trailer] || t.trailer) + ', ' + t.bunks.length + ' bunks, ' + lbs(t.weight) + ')';
}
function trucksBrief(p: HubBunkPlan): string {
  const tr = p.trucks;
  if (!tr) return 'trucks not planned yet';
  if (!tr.loads.length) return 'no trucks planned';
  return tr.loads.length + ' trucks (' + (tr.hand ? 'set by hand' : 'the automatic ' + (TRAILER[tr.choice] || tr.choice) + ' plan') +
    (tr.yardChanged ? '; the yard changed since they were set' : '') + (tr.notOnTruck.length ? '; ' + tr.notOnTruck.length + ' bunks not on a truck yet' : '') + ')';
}

export function bunkPlanBrief(p: HubBunkPlan, floor: string): string {
  const types = new Map<string, number>();
  p.bunks.forEach((b) => types.set(b.type, (types.get(b.type) || 0) + 1));
  const heaviest = p.bunks.reduce((m, b) => Math.max(m, b.weight), 0);
  const noted = p.bunks.filter((b) => b.flags.length).length;
  return planName(p, floor) + ' (updated ' + day16(p.updatedAt) + '): ' + p.bunks.length + ' bunks (' +
    Array.from(types.entries()).map(([t, c]) => c + ' ' + t).join(', ') + '), heaviest ' + lbs(heaviest) +
    (noted ? ', ' + noted + ' with notes' : '') + '; yard: ' + (p.yard ? (p.yard.placed ? 'put in the yard' + (p.yard.since ? ' ' + day16(p.yard.since) : '') : 'planned, not put in the yard yet') : 'not planned') +
    '; ' + trucksBrief(p);
}

function bunkLine(b: HubBunk, where: Map<number, string>): string {
  return 'Bunk ' + b.n + ' (' + b.type + (b.unit ? ', ' + b.unit : '') + '): ' + b.layers.map((l) => l.join(' + ')).join(' / ') + ' — ' + b.layers.length + ' layers, ' + inches(b.height) + ' tall, ' + lbs(b.weight) +
    (where.get(b.n) ? ', ' + where.get(b.n) : '') + (b.flags.length ? ' — notes: ' + b.flags.join('; ') : '');
}

export interface BunkAsk { floor?: string; wall?: string; bunk?: number; truck?: number }

// The plans a question is about: one floor when given (number or name word).
export function pickPlans(saves: HubBunkSave[], floor?: string): HubBunkSave[] {
  const withPlan = saves.filter((b) => b.plan);
  if (!floor) return withPlan;
  const words: Record<string, string> = { first: '1', second: '2', third: '3', fourth: '4', fifth: '5', basement: '0' };
  let f = String(floor).toLowerCase().replace(/\b(floor|flr|level|lvl)\b/g, '').trim();
  f = words[f] || f.replace(/^(\d+)(st|nd|rd|th)$/, '$1');
  // a floor number matches the floor; anything else is looked for in the plan's name
  if (/^\d+$/.test(f)) return withPlan.filter((b) => (b.floor || '0') === f);
  return withPlan.filter((b) => (b.plan as HubBunkPlan).label.toLowerCase().indexOf(f) !== -1);
}

export function bunkPlanText(name: string, saves: HubBunkSave[], ask: BunkAsk): string {
  const plans = pickPlans(saves, ask.floor);
  if (!plans.length) {
    const any = saves.filter((b) => b.plan);
    if (!any.length) return name + ': no Bunk Organizer plan has been sent for this job yet (a floor shows up here after it is organized in Bunk Organizer on the office PC).';
    return name + ': no Bunk Organizer plan for floor "' + ask.floor + '". Plans: ' + any.map((b) => planName(b.plan as HubBunkPlan, b.floor)).join(', ') + '.';
  }
  const out: string[] = [];
  plans.forEach((save) => {
    const p = save.plan as HubBunkPlan;
    const where = new Map<number, string>();
    (p.trucks ? p.trucks.loads : []).forEach((t) => t.bunks.forEach((x) => where.set(x, 'on truck ' + t.n)));
    (p.trucks ? p.trucks.notOnTruck : []).forEach((x) => where.set(x, 'not on a truck yet'));
    const pileOf = new Map<number, string>();
    (p.yard ? p.yard.columns : []).forEach((c) => c.piles.forEach((q) => q.bunks.forEach((x) => pileOf.set(x, 'yard pile ' + q.name))));
    p.bunks.forEach((b) => { if (pileOf.has(b.n)) where.set(b.n, pileOf.get(b.n) + (where.get(b.n) ? ', ' + where.get(b.n) : '')); });
    out.push(name + ' — Bunk Organizer, ' + bunkPlanBrief(p, save.floor));
    if (ask.wall) {
      const w = ask.wall.trim().toUpperCase();
      const b = p.bunks.find((x) => x.layers.some((l) => l.some((y) => y.toUpperCase() === w)));
      if (b) {
        const layer = b.layers.findIndex((l) => l.some((y) => y.toUpperCase() === w)) + 1;
        out.push('Wall ' + w + ' is in bunk ' + b.n + ', layer ' + layer + ' of ' + b.layers.length + ' (counting from the bottom).');
        out.push(bunkLine(b, where));
      } else if (p.precut.some((y) => y.toUpperCase() === w)) out.push('Wall ' + w + ' is a precut part (not in a bunk).');
      else out.push('Wall ' + w + ' is not in this floor\'s bunks.');
      return;
    }
    if (ask.bunk !== undefined) {
      const b = p.bunks.find((x) => x.n === ask.bunk);
      out.push(b ? bunkLine(b, where) : 'There is no bunk ' + ask.bunk + ' (bunks 1–' + p.bunks.length + ').');
      return;
    }
    if (ask.truck !== undefined) {
      const t = p.trucks ? p.trucks.loads.find((x) => x.n === ask.truck) : undefined;
      if (!t) { out.push('There is no truck ' + ask.truck + '; ' + trucksBrief(p) + '.'); return; }
      out.push(truckLabel(t).replace(/^t/, 'T') + ', loaded in this order: ' + (t.order.length ? t.order : t.bunks).join(', '));
      t.bunks.forEach((x) => { const b = p.bunks.find((y) => y.n === x); if (b) out.push('- ' + bunkLine(b, new Map())); });
      return;
    }
    if (p.trucks && p.trucks.loads.length) {
      out.push('Trucks:');
      p.trucks.loads.forEach((t) => out.push('- ' + truckLabel(t) + ': bunks ' + t.bunks.join(', ')));
      if (p.trucks.notOnTruck.length) out.push('- not on a truck yet: bunks ' + p.trucks.notOnTruck.join(', '));
    }
    if (p.yard && p.yard.columns.length) {
      out.push('Yard (' + (p.yard.placed ? 'put in the yard' : 'plan, not put in the yard yet') + '; each pile bottom to top):');
      p.yard.columns.forEach((c) => out.push('- column ' + c.name + ': ' + c.piles.map((q) => q.name + ' ' + q.type + ' [' + q.bunks.join(', ') + ']').join(' · ')));
    }
    out.push('Bunks (layers bottom to top, separated by /):');
    p.bunks.forEach((b) => out.push('- ' + bunkLine(b, where)));
    if (p.precut.length) out.push('Precut parts (not in bunks): ' + p.precut.join(', '));
  });
  return out.join('\n');
}

// ---- Plans from the Bunk Organizer inside TeamSync ----
// The web copy (bunk-organizer cloud/) writes the same summaries into R2 (BACKUP_BUCKET,
// bunk-organizer/saved_jobs/_hub/<job>_<floor>.json) and copies them out within a minute. They are
// matched to job folders the way the office PC's scan matches desktop saves (every word of the save's
// name in the folder's name; a garage / shed folder only when the save says so) and win over a
// desktop save of the same name and floor, unless the desktop one is newer.
export const WEB_PLAN_PREFIX = 'bunk-organizer/saved_jobs/_hub/';
const SIDE = new Set(['garage', 'garages', 'shed', 'sheds', 'carport', 'carports']);

// How many files are fetched at once.
const PLAN_READS = 25;

// Every plan there is. `keep` cuts each one down (or drops it, with null) as it
// is read, so a caller that needs little of them never holds them all.
export async function readWebPlans(bucket: R2Bucket | undefined, keep: (plan: HubBunkSave) => HubBunkSave | null = (p) => p): Promise<HubBunkSave[]> {
  if (!bucket) return [];
  const keys = (await listAll(bucket, WEB_PLAN_PREFIX)).map((o) => o.key).filter((k) => /\.json$/.test(k));
  const out: HubBunkSave[] = [];
  let unread = 0;
  for (let i = 0; i < keys.length; i += PLAN_READS) {
    const batch = await Promise.all(keys.slice(i, i + PLAN_READS).map(async (key) => {
      try {
        const obj = await bucket.get(key);
        if (!obj) return null; // deleted since the listing
        const raw = JSON.parse(await obj.text()) as AnyObj;
        const plan = cleanBunkPlan(raw);
        return plan && keep({ project: s(raw.project), floor: s(raw.floor, 40), bunks: plan.bunks.length, walls: null, savedAt: plan.updatedAt.replace('T', ' '), plan, web: true });
      } catch (e) { unread++; return null; }
    }));
    batch.forEach((p) => { if (p) out.push(p); });
  }
  if (unread) console.error('web bunk plans: ' + unread + ' of ' + keys.length + ' could not be read');
  return out;
}

export function mergeWebPlans(jobs: HubJob[], web: HubBunkSave[]): HubJob[] {
  if (!web.length) return jobs;
  return jobs.map((h) => {
    const jw = new Set(words(h.name));
    const mine = web.filter((b) => {
      const bw = words(b.project);
      if (!bw.length || !bw.every((w) => jw.has(w))) return false;
      return !Array.from(jw).some((w) => SIDE.has(w) && bw.indexOf(w) === -1);
    });
    if (!mine.length) return h;
    const key = (b: HubBunkSave) => words(b.project).join(' ') + '|' + (b.floor || '');
    const merged = (h.bunkOrganizer || []).slice();
    mine.forEach((b) => {
      const i = merged.findIndex((x) => key(x) === key(b));
      if (i === -1) merged.push(b);
      else if (!merged[i].plan || (b.savedAt || '') >= (merged[i].savedAt || '')) merged[i] = b;
    });
    return Object.assign({}, h, { bunkOrganizer: merged });
  });
}

function bidHoursOf(job: Job, project: Project): string {
  const card = primaryCard(job, project);
  const v = card && card.customFields ? card.customFields.bidHours : '';
  return typeof v === 'string' ? v.trim().slice(0, 100) : '';
}

export function jobStatusText(job: Job, project: Project, matches: HubJob[], meta: HubMeta | null, today: string): string {
  const lines: string[] = [String(job.name || 'Job') + (customerOf(job, project) ? ' [' + customerOf(job, project) + ']' : '') + ' — today is ' + fmtDay(today)];
  lines.push('Schedule in TeamSync (dates only; TeamSync does not record when a stage is finished):');
  const sl = scheduleLines(job, project, today);
  lines.push(...(sl.length ? sl : ['- no dated tasks']));
  lines.push('');
  if (!meta) {
    lines.push('Shop record: not received yet (the office PC scanner has not sent anything).');
  } else if (!matches.length) {
    lines.push('Shop record: no job folder matched this job (scanned ' + meta.scannedAt + '). Add its 4-digit PO to the job\'s P.O. number field to link it.');
  } else {
    lines.push('Shop record from the job folders on the shared drive (scanned ' + meta.scannedAt + '):');
    matches.forEach((h) => lines.push(...hubJobLines(h)));
  }
  lines.push('');
  const bid = bidHoursOf(job, project);
  if (bid) lines.push('Bid hours (Design / Cut / Panel): ' + bid + '. Compare with the real hours above; the real hours are only as fresh as their "through" date.');
  lines.push('Cut lines come from the saws after each run; a file with no cut line was not run on a saw in the last 45 days. Delivery-ticket and sheet dates are the day the file was saved to the drive.');
  return lines.join('\n');
}

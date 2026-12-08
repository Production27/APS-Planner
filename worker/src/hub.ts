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
// Every sync replaces the whole set. It is a copy of what the drive shows, so
// losing it costs nothing: the next scan writes it again.
import type { Project, Job } from './types.ts';
import type { KvStorage } from './room-storage.ts';
import { timingSafeEqualStr } from './users.ts';
import { getRoomStub } from './room-stub.ts';
import { jobUnits, isRealTask, isRealDay, stageName, columnsOf, customerOf, cardsOf, fmtDay, fmtRange } from './mcp/schedule.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

export const HUB_PREFIX = 'hub|';
const META_KEY = 'hub|meta';
const JOB_PREFIX = 'hub|j|';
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

export interface HubFile { file: string; floor: string; part: string; date: string; folder?: string; panels?: number; feet?: number }
export interface HubBuilt { file: string; part: string; date: string; feet: number; days: { date: string; feet: number }[]; sameAs?: string[] }
export interface HubBunkSave { project: string; floor: string; bunks: number | null; walls: number | null; savedAt: string }
export interface HubJob {
  id: string; po: string; name: string; customer: string; year: number; folder: string; building: string;
  design: HubFile[]; stacking: HubFile[]; built: HubBuilt[]; deliveries: HubFile[];
  bunkOrganizer: HubBunkSave[]; vertex: { project: string; changed: string }[];
}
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
function cleanFile(x: AnyObj): HubFile {
  const out: HubFile = { file: s(x.file), floor: s(x.floor, 40), part: s(x.part, 40), date: d(x.date) };
  if (x.folder !== undefined) out.folder = s(x.folder);
  const p = n(x.panels), f = n(x.feet);
  if (p !== null) out.panels = p;
  if (f !== null) out.feet = f;
  return out;
}

export function cleanHubJob(x: AnyObj): HubJob | null {
  const id = s(x.id);
  if (!id) return null;
  return {
    id, po: /^\d{4}$/.test(s(x.po)) ? s(x.po) : '', name: s(x.name), customer: s(x.customer), year: n(x.year) || 0,
    folder: s(x.folder, 500), building: s(x.building, 20),
    design: list(x.design, cleanFile), stacking: list(x.stacking, cleanFile), deliveries: list(x.deliveries, cleanFile),
    built: list(x.built, (b) => {
      const out: HubBuilt = { file: s(b.file), part: s(b.part, 40), date: d(b.date), feet: n(b.feet) || 0, days: list(b.days, (y) => ({ date: d(y.date), feet: n(y.feet) || 0 })) };
      if (Array.isArray(b.sameAs) && b.sameAs.length) out.sameAs = b.sameAs.slice(0, 5).map((v: unknown) => s(v)).filter(Boolean);
      return out;
    }),
    bunkOrganizer: list(x.bunkOrganizer, (b) => ({ project: s(b.project), floor: s(b.floor, 40), bunks: n(b.bunks), walls: n(b.walls), savedAt: s(b.savedAt, 20) })),
    vertex: list(x.vertex, (v) => ({ project: s(v.project), changed: d(v.changed) })),
  };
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
    jobs.forEach((j) => { entries[JOB_PREFIX + encodeURIComponent(j.id)] = j; });
    entries[META_KEY] = { scannedAt: meta.scannedAt, source: meta.source, receivedAt: now, count: jobs.length } as HubMeta;
    const all = Object.keys(entries);
    for (let i = 0; i < all.length; i += BATCH) {
      const chunk: Record<string, unknown> = {};
      all.slice(i, i + BATCH).forEach((k) => { chunk[k] = entries[k]; });
      await txn.put(chunk);
    }
  });
}

export async function readHub(storage: KvStorage): Promise<HubSnapshot> {
  const rows = await storage.list<unknown>({ prefix: HUB_PREFIX });
  let meta: HubMeta | null = null;
  const jobs: HubJob[] = [];
  rows.forEach((v, k) => {
    if (k === META_KEY) meta = v as HubMeta;
    else if (k.startsWith(JOB_PREFIX)) jobs.push(v as HubJob);
  });
  return { meta, jobs };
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
// number), or when the customer matches and every word of the job's name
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
  const out = hub.filter((h) => {
    if (h.po && pos.has(h.po)) return true;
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

function scheduleLines(job: Job, project: Project, today: string): string[] {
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

export function hubJobLines(h: HubJob): string[] {
  const lines: string[] = ['PO ' + (h.po || '(none)') + ' — ' + h.name + ' [' + h.customer + '] (' + h.folder + ')'];
  if (h.design.length) {
    const parts: string[] = [];
    groupByFloor(h.design).forEach((fs, fl) => {
      parts.push(floorLabel(fl) + ': ' + fs.map((f) => (f.part || f.file) + ' ' + fmtDay(f.date) + (f.panels !== undefined ? ' (' + f.panels + ' panels, ' + (f.feet || 0).toLocaleString('en-US') + ' ft)' : '')).join(', '));
    });
    lines.push('  - Design exported (.ehx files): ' + parts.join('; '));
  } else lines.push('  - Design exported: no .ehx files in the folder yet');
  if (h.stacking.length) {
    const parts: string[] = [];
    groupByFloor(h.stacking).forEach((fs, fl) => { parts.push(floorLabel(fl) + ' ' + fmtDay(fs[fs.length - 1].date)); });
    lines.push('  - Bunk / stack / trailer sheets made: ' + parts.join(', '));
  }
  h.bunkOrganizer.filter((b) => b.bunks !== null || b.walls !== null).forEach((b) => lines.push('  - Bunk Organizer: ' + floorLabel(b.floor) + ': ' + (b.bunks !== null ? b.bunks + ' bunks' : '?') + (b.walls !== null ? ', ' + b.walls + ' walls' : '') + (b.savedAt ? ' (saved ' + b.savedAt.slice(0, 10) + ')' : '')));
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
  lines.push('Not tracked yet: saw cut progress and hours worked. Delivery-ticket and sheet dates are the day the file was saved to the drive.');
  return lines.join('\n');
}

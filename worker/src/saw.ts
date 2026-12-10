// --- CUT PROGRESS FROM THE SAWS ---
// Each saw PC runs a small reader (aps-hub/saw-report/saw_report.ps1) that
// looks at EasyFrame's own batch files after they are saved and sends, per
// job in a batch (a job there is one .ehx file), how many pieces are cut.
// Nothing is typed in by anyone.
//
//   POST /hub/saw   Bearer SAW_SYNC_TOKEN (its own secret: a saw can send
//                   cut counts and nothing else)
//   { saw: "Saw 2", jobs: [{ job, batch, pieces, cut, panels, panelsDone, first, last, savedAt }] }
//
// Storage: the room's Durable Object, one row per saw under 'saw|' (apart
// from 'hub|', which every folder scan wipes). readHub() (hub.ts) hangs each
// saw job on the job folder whose design file has the same name, so
// job_status and the morning update show it with the rest.
import { timingSafeEqualStr } from './users.ts';
import { getRoomStub } from './room-stub.ts';
import type { KvStorage } from './room-storage.ts';
import type { HubJob } from './hub.ts';
import { fmtDay } from './mcp/schedule.ts';

declare global {
  interface Env {
    SAW_SYNC_TOKEN?: string;
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyObj = Record<string, any>;

export const SAW_PREFIX = 'saw|';
const MAX_BODY = 2 * 1024 * 1024;
const MAX_JOBS = 400;

// One .ehx as the saw has it. first/last = the saw's own clock, "YYYY-MM-DDTHH:MM".
// open (newer readers) = the pieces not cut, by kind and length: { t: "Stud", l: 92.625, n: 544 }.
export interface SawOpen { t: string; l: number; n: number }
export interface SawJob { job: string; batch: string; pieces: number; cut: number; panels: number; panelsDone: number; first: string; last: string; savedAt: string; batches?: number; open?: SawOpen[] }
export interface SawRow { saw: string; receivedAt: number; jobs: SawJob[] }
// toCut = the pieces that really go on the saw (see toCut below); pct = cut / toCut, whole percent.
export interface HubCut extends SawJob { saw: string; toCut?: number; pct?: number }

// A batch lists every piece of a panel, but a good part never goes on the saw: sheathing, precut
// studs (kings and jacks of the same length too), slivers under an inch. Finished jobs stood at
// 43-59% of "all pieces" and at 97-100% once those are left out (both saws' batches, Nov 2026).
// A piece that WAS cut always counts, whatever its kind.
const NEVER_KINDS = new Set(['sheet', 'sub-assembly', 'roughopening']);
const STUD_KINDS = new Set(['stud', 'king', 'jack']);
const PRECUT_LENGTHS = new Set([88.625, 92.25, 92.625, 104.25, 104.625, 116.25, 116.625, 140.625]);
export function neverCut(o: SawOpen): boolean {
  const t = o.t.toLowerCase();
  return NEVER_KINDS.has(t) || (o.l > 0 && o.l < 1) || (STUD_KINDS.has(t) && PRECUT_LENGTHS.has(o.l));
}
export function toCut(j: SawJob): number {
  if (!j.open) return j.pieces;   // an older reader: all pieces is the best it knows
  return j.cut + j.open.reduce((s, o) => s + (neverCut(o) ? 0 : o.n), 0);
}
// Whole percent, never 100 while something is left.
export const pctOf = (cut: number, of: number) => (of <= 0 ? 0 : cut >= of ? 100 : Math.min(99, Math.floor((cut / of) * 100)));

const str = (v: unknown, max: number) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const int = (v: unknown) => (typeof v === 'number' && isFinite(v) && v >= 0 ? Math.min(Math.round(v), 10000000) : 0);
const stamp = (v: unknown) => { const s = str(v, 40); return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? s.slice(0, 16) : ''; };

export function cleanSawSync(body: unknown): { saw: string; jobs: SawJob[] } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'expected { saw, jobs: [...] }' };
  const b = body as AnyObj;
  const saw = str(b.saw, 40);
  if (!saw || !/^[A-Za-z0-9 _-]+$/.test(saw)) return { error: 'saw: a short name is required' };
  if (!Array.isArray(b.jobs)) return { error: 'jobs must be a list' };
  if (b.jobs.length > MAX_JOBS) return { error: 'too many jobs' };
  const jobs: SawJob[] = [];
  (b.jobs as unknown[]).forEach((x) => {
    if (!x || typeof x !== 'object') return;
    const o = x as AnyObj;
    const job = str(o.job, 120);
    const pieces = int(o.pieces);
    if (!job || !pieces) return;
    const panels = int(o.panels);
    const row: SawJob = { job, batch: str(o.batch, 80), pieces, cut: Math.min(int(o.cut), pieces), panels, panelsDone: Math.min(int(o.panelsDone), panels), first: stamp(o.first), last: stamp(o.last), savedAt: stamp(o.savedAt) };
    if (Array.isArray(o.open)) {
      row.batches = int(o.batches) || 1;
      row.open = (o.open as unknown[]).slice(0, 60).map((g) => {
        const q = (g && typeof g === 'object' ? g : {}) as AnyObj;
        return { t: str(q.t, 40), l: typeof q.l === 'number' && isFinite(q.l) && q.l > 0 ? Math.round(q.l * 1000) / 1000 : 0, n: int(q.n) };
      }).filter((g) => g.t && g.n > 0);
    }
    jobs.push(row);
  });
  return { saw, jobs };
}

export async function writeSaw(storage: KvStorage, saw: string, jobs: SawJob[], now: number): Promise<void> {
  const row: SawRow = { saw, receivedAt: now, jobs };
  await storage.put({ [SAW_PREFIX + saw.toLowerCase()]: row });
}
export async function readSaws(storage: KvStorage): Promise<SawRow[]> {
  const rows = await storage.list<SawRow>({ prefix: SAW_PREFIX });
  return Array.from(rows.values()).filter((r) => r && Array.isArray(r.jobs));
}

// A saw job belongs to the job folder that holds the design file of the same
// name ("HL32IntNB" <- "HL32IntNB.ehx"). When a saw has the same file in two
// batches, the one with the newest cut (then the newest save) counts.
// A file downloaded twice reaches the saw as "Howard_Lake3Ext (1)": the " (1)" is not part of the name.
export const stem = (file: string) => file.replace(/^.*[\\/]/, '').replace(/\.ehx$/i, '').replace(/\s*\(\d+\)\s*$/, '').trim().toLowerCase();
export function attachCuts(jobs: HubJob[], saws: SawRow[]): void {
  const byName = new Map<string, HubCut[]>();
  saws.forEach((row) => {
    const newest = new Map<string, SawJob>();
    row.jobs.forEach((j) => {
      const k = stem(j.job), have = newest.get(k);
      if (!have || (j.last || j.savedAt) > (have.last || have.savedAt)) newest.set(k, j);
    });
    newest.forEach((j, k) => {
      const c: HubCut = Object.assign({ saw: row.saw }, j);
      if (j.open) { c.toCut = toCut(j); c.pct = pctOf(j.cut, c.toCut); delete c.open; }
      byName.set(k, (byName.get(k) || []).concat([c]));
    });
  });
  if (!byName.size) return;
  jobs.forEach((h) => {
    const cut: HubCut[] = [];
    const seen = new Set<string>();
    (h.design || []).forEach((f) => {
      const k = stem(f.file);
      if (seen.has(k)) return;
      seen.add(k);
      cut.push(...(byName.get(k) || []));
    });
    if (cut.length) h.cut = cut;
  });
}

function clock(t: string): string {
  if (!t) return '';
  const h = Number(t.slice(11, 13)), m = t.slice(14, 16);
  return fmtDay(t.slice(0, 10)) + ' ' + ((h % 12) || 12) + ':' + m + (h < 12 ? ' AM' : ' PM');
}
// The same file loaded on two saws: each saw counts only its own cuts and the saws never cut the
// same pieces (Karl, 2026-12-10), so the two add up against the one piece total.
const goal = (c: HubCut) => c.toCut || c.pieces;
// One file's cut across the saws: [cut, to cut]. Capped, so two saws can never read over 100%.
export function cutOfFile(g: HubCut[]): [number, number] {
  const of = Math.max(...g.map(goal));
  return [Math.min(g.reduce((s, c) => s + c.cut, 0), of), of];
}
export function cutTotals(cuts: HubCut[]): string[] {
  const by = new Map<string, HubCut[]>();
  cuts.forEach((c) => { const k = stem(c.job); by.set(k, (by.get(k) || []).concat([c])); });
  const out: string[] = [];
  Array.from(by.values()).filter((g) => g.length > 1).sort((a, b) => a[0].job.localeCompare(b[0].job)).forEach((g) => {
    if (g.filter((c) => c.cut > 0).length < 2) return;
    const [cut, of] = cutOfFile(g);
    const n = (v: number) => v.toLocaleString('en-US');
    out.push('  - Cut on both saws together, ' + g[0].job + ': ' + n(cut) + ' of ' + n(of) + ' pieces' + (g.some((c) => c.toCut) ? ' to cut' : '') + ' (' + pctOf(cut, of) + '%)');
  });
  return out;
}
// The whole job: every design file that has been on a saw, added up. null when none has.
export function cutOfJob(cuts: HubCut[] | undefined): { cut: number; toCut: number; pct: number; last: string } | null {
  if (!cuts || !cuts.length) return null;
  const by = new Map<string, HubCut[]>();
  cuts.forEach((c) => { const k = stem(c.job); by.set(k, (by.get(k) || []).concat([c])); });
  let cut = 0, of = 0, last = '';
  by.forEach((g) => { const [c, o] = cutOfFile(g); cut += c; of += o; g.forEach((x) => { if (x.last > last) last = x.last; }); });
  return { cut, toCut: of, pct: pctOf(cut, of), last };
}
export function cutLines(cuts: HubCut[]): string[] {
  return cutLinesEach(cuts).concat(cutTotals(cuts));
}
function cutLinesEach(cuts: HubCut[]): string[] {
  return cuts.slice().sort((a, b) => a.job.localeCompare(b.job) || a.saw.localeCompare(b.saw)).map((c) => {
    const n = (v: number) => v.toLocaleString('en-US');
    const of = goal(c), what = c.toCut ? ' pieces to cut' : ' pieces';
    const panels = !c.toCut && c.panels ? ', ' + n(c.panelsDone) + ' of ' + n(c.panels) + ' panels fully cut' : '';
    if (!c.cut) return '  - Cut on ' + c.saw + ', ' + c.job + ': loaded, nothing cut yet (' + n(of) + what + ')';
    if (c.cut >= of) return '  - Cut on ' + c.saw + ', ' + c.job + ': all ' + n(of) + what.replace(' to cut', '') + ' cut, finished ' + clock(c.last);
    return '  - Cut on ' + c.saw + ', ' + c.job + ': ' + n(c.cut) + ' of ' + n(of) + what + ' (' + pctOf(c.cut, of) + '%)' + panels + ', last cut ' + clock(c.last);
  });
}

// ---- GET /hub/saw (office PC, Bearer HUB_SYNC_TOKEN) ----
// Everything the saws last sent, as sent: for finding saw jobs that matched no job folder.
export async function handleSawList(request: Request, env: Env): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const secret = (env as unknown as { HUB_SYNC_TOKEN?: string }).HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32) return json({ error: 'hub sync is not set up' }, 503);
  if (!given || !timingSafeEqualStr(given, secret)) return json({ error: 'unauthorized' }, 401);
  const res = await getRoomStub(env).fetch('https://internal/internal/saw-list');
  if (!res.ok) return json({ error: 'not read' }, 500);
  return json(await res.json(), 200);
}

// ---- POST /hub/saw ----
export async function handleSawSync(request: Request, env: Env): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const secret = env.SAW_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!secret || secret.length < 32) return json({ error: 'saw sync is not set up' }, 503);
  if (!given || !timingSafeEqualStr(given, secret)) return json({ error: 'unauthorized' }, 401);
  const text = await request.text();
  if (text.length > MAX_BODY) return json({ error: 'too large' }, 413);
  let body: unknown;
  try { body = JSON.parse(text.replace(/^﻿/, '')); } catch (e) { return json({ error: 'bad json' }, 400); }
  const clean = cleanSawSync(body);
  if ('error' in clean) return json({ error: clean.error }, 400);
  const res = await getRoomStub(env).fetch('https://internal/internal/saw-put', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(clean) });
  if (!res.ok) return json({ error: 'not saved' }, 500);
  return json({ ok: true, jobs: clean.jobs.length }, 200);
}

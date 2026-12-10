// --- HOW FAR ALONG EACH JOB IS (the "loading bars") ---
// Karl, 2026-12-10: a percentage by the job's name, and the schedule bars as little loading
// bars that fill as the job gets done. Nothing here is typed in by anyone:
//   Cut    = pieces cut on the saws (saw.ts) out of the pieces that go on a saw
//   Panel  = feet built (the shop's feet sheets) out of feet designed (.ehx files)
// A job's schedule can be split by floor and part (phase "3 F2", sub-phase "Int NB"); each of
// those bars gets the numbers of its own floor and part. Stages with nothing to measure
// (Design, Deliver) get no bar fill, and neither does anything the folders do not show.
//
//   POST /hub/progress  { token }  ->  { jobs: { jobId: { pct, cut, panel } }, tasks: { taskId: pct } }
import type { Project, Job } from './types.ts';
import type { HubJob, HubFile, HubSnapshot } from './hub.ts';
import { hubJobsFor, words } from './hub.ts';
import { cutOfFile, stem, pctOf } from './saw.ts';
import type { HubCut } from './saw.ts';
import { jobUnits, isRealTask, stageName, columnsOf, primaryCard, isJobVisible, isProjectArchived } from './mcp/schedule.ts';
import type { McpUser } from './mcp/schedule.ts';
import { roomGateway } from './mcp/handler.ts';
import { resolveCaller, getUser } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { getRoomStub } from './room-stub.ts';

// While Karl is looking at it: only admins get numbers. Set to 'viewer' to show everyone.
export const PROGRESS_MIN_TIER = 'admin';
// A saw reports the batches of its last 45 days; a design file older than that with no cut line
// is unknown (cut long ago), not "nothing cut".
const SAW_DAYS = 45;

export interface Scope { building: string; floor: string; part: string }

// "Int NB", "INB", "non-bearing" -> Int NB; "Int B", "IB" -> Int B; "Ext..." -> Ext.
export function partOf(text: string): string {
  const t = String(text || '');
  if (/\bext/i.test(t)) return 'Ext';
  if (/\bint\w*[\s._-]*n\.?[\s._-]*b\b|\binb\b|non[\s-]?bearing/i.test(t)) return 'Int NB';
  if (/\bint\w*[\s._-]*b\b|\bib\b|\bbearing/i.test(t)) return 'Int B';
  return '';
}
// Phase "3 F2" = building 3, floor 2; "F3" = floor 3; "2nd floor" = floor 2.
export function scopeOf(phase: string, subPhase: string): Scope {
  const p = String(phase || '');
  const fl = p.match(/\bF(?:loor|lr)?\.?\s*(\d)\b/i) || p.match(/\b(\d)(?:st|nd|rd|th)\b/i) || String(subPhase || '').match(/\bF(?:loor|lr)?\.?\s*(\d)\b/i);
  const rest = fl ? p.replace(fl[0], ' ') : p;
  const b = rest.match(/\b(\d{1,2})\b/);
  return { building: b ? b[1] : '', floor: fl ? fl[1] : '', part: partOf(subPhase) || partOf(rest) };
}

interface FileFacts { folder: HubJob; file: HubFile; part: string; feet: number }

// The design files of a folder that count: a whole-floor file is left out when the same floor
// also has its parts as separate files (the same walls twice).
function countedFiles(h: HubJob): FileFacts[] {
  const parted = new Set(h.design.filter((f) => partOf(f.part)).map((f) => f.floor));
  return h.design.filter((f) => /\.ehx$/i.test(f.file) && (partOf(f.part) || !parted.has(f.floor)))
    .map((f) => ({ folder: h, file: f, part: partOf(f.part), feet: f.feet || 0 }));
}

function filesFor(scope: Scope, folders: HubJob[]): FileFacts[] {
  let fs = folders;
  if (scope.building && folders.length > 1) {
    const named = folders.filter((h) => words(h.name).indexOf(scope.building) !== -1);
    if (named.length) fs = named;
  }
  return fs.flatMap(countedFiles).filter((x) => (!scope.floor || x.file.floor === scope.floor) && (!scope.part || x.part === scope.part));
}

// Feet built of one part in a folder (the shop's sheet is per part, not per floor).
function builtFeet(h: HubJob, part: string): number | null {
  const sheets = h.built.filter((b) => !(b.sameAs && b.sameAs.length) && (part ? partOf(b.part) === part : true));
  return sheets.length ? sheets.reduce((s, b) => s + (b.feet || 0), 0) : null;
}

// lastCut / lastBuilt = the newest day anything was cut / built among these files (YYYY-MM-DD, '' = none).
export interface Measure { cut: number | null; panel: number | null; lastCut: string; lastBuilt: string }

export function measure(files: FileFacts[], today: string): Measure {
  // ---- cut: each file's share, weighted by its feet of wall ----
  let cw = 0, cdone = 0, lastCut = '', lastBuilt = '';
  const old = (date: string) => !!date && (Date.parse(today) - Date.parse(date)) / 86400000 > SAW_DAYS;
  files.forEach((x) => {
    const k = stem(x.file.file);
    const cuts = (x.folder.cut || []).filter((c: HubCut) => stem(c.job) === k);
    const w = x.feet || 1;
    if (cuts.length) { const [c, of] = cutOfFile(cuts); cuts.forEach((q) => { if (q.last.slice(0, 10) > lastCut) lastCut = q.last.slice(0, 10); }); cw += w; cdone += w * (of ? c / of : 0); }
    else if (!old(x.file.date)) cw += w;   // exported lately, not on a saw yet: nothing cut
  });
  // ---- panel: feet built, handed out floor by floor (floors are built in order) ----
  let designed = 0, built = 0, anyBuilt = false;
  const groups = new Map<string, FileFacts[]>();
  files.forEach((x) => { const k = x.folder.id + '|' + x.part; groups.set(k, (groups.get(k) || []).concat([x])); });
  groups.forEach((g) => {
    const h = g[0].folder, part = g[0].part;
    const total = builtFeet(h, part);
    const mine = g.reduce((s, x) => s + x.feet, 0);
    if (!mine) return;
    designed += mine;
    if (total === null) return;
    anyBuilt = true;
    h.built.filter((b) => !(b.sameAs && b.sameAs.length) && (part ? partOf(b.part) === part : true)).forEach((b) => b.days.forEach((d) => { if (d.date > lastBuilt) lastBuilt = d.date; }));
    // feet designed on this part's earlier floors come off first
    const firstFloor = g.map((x) => x.file.floor).sort()[0];
    const before = countedFiles(h).filter((x) => x.part === part && x.file.floor < firstFloor).reduce((s, x) => s + x.feet, 0);
    built += Math.max(0, Math.min(mine, total - before));
  });
  return {
    cut: cw ? pctOf(Math.round(cdone * 100), Math.round(cw * 100)) : null,
    panel: anyBuilt && designed ? pctOf(Math.round(built), Math.round(designed)) : null,
    lastCut, lastBuilt,
  };
}

// Cut and panel as one number for the job: weighted by the bid hours (Design / Cut / Panel)
// when the job has them, else one part cut to three parts panel (how the hours usually fall).
function overall(m: Measure, bidHours: string): number | null {
  if (m.cut === null && m.panel === null) return null;
  if (m.cut === null) return m.panel;
  const h = String(bidHours || '').split('/').map((v) => parseFloat(v));
  const wc = h.length === 3 && h[1] > 0 && h[2] > 0 ? h[1] : 1, wp = h.length === 3 && h[1] > 0 && h[2] > 0 ? h[2] : 3;
  const v = (m.cut * wc + (m.panel || 0) * wp) / (wc + wp);
  return m.cut >= 100 && (m.panel || 0) >= 100 ? 100 : Math.min(99, Math.floor(v));
}

// What a bar shows once its dates have gone by (Karl: "assume its done if it gets close and is
// scheduled to be done"): close = done. Not close and still being worked on this week = the real
// number (it is running late). Not close and nothing lately = unknown, no fill: old files drop
// off the saws and the shop's feet sheets are not always kept up.
export function shown(pct: number | null, last: string, finish: string, today: string): number | null {
  if (pct === null || !finish || finish >= today) return pct;
  if (pct >= 90) return 100;
  return last && (Date.parse(today) - Date.parse(last)) / 86400000 <= 7 ? pct : null;
}

export interface JobProgress { pct: number | null; cut: number | null; panel: number | null }
// phases: one entry per Board card, keyed jobId + '|' + phaseId ('' when the job has no phases),
// and one per sub-phase, keyed jobId + '|' + phaseId + '|' + subPhaseId.
export interface ProgressOut { jobs: Record<string, JobProgress>; phases: Record<string, JobProgress>; tasks: Record<string, number> }

export function progressOf(project: Project, hub: HubJob[], today: string, into: ProgressOut, visible: (job: Job) => boolean): void {
  const columns = columnsOf(project);
  Object.values(project.jobs || {}).forEach((job) => {
    if (!job || job.archived || !visible(job)) return;
    const folders = hubJobsFor(job, project, hub);
    if (!folders.length) return;
    const card0 = primaryCard(job, project);
    const bidOf = card0 && card0.customFields && typeof card0.customFields.bidHours === 'string' ? card0.customFields.bidHours : '';
    const all = new Map<string, FileFacts>();
    const byPhase = new Map<string, Map<string, FileFacts>>();
    jobUnits(job).forEach((u) => {
      const files = filesFor(scopeOf(u.phase, u.subPhase), folders);
      if (!files.length) return;
      const ph = u.phaseId || '';
      if (u.subPhaseId) { const sp = overall(measure(files, today), bidOf); if (sp !== null) { const sm = measure(files, today); into.phases[job.id + '|' + ph + '|' + u.subPhaseId] = { pct: sp, cut: sm.cut, panel: sm.panel }; } }
      if (!byPhase.has(ph)) byPhase.set(ph, new Map());
      files.forEach((x) => { all.set(x.folder.id + '|' + x.file.file, x); (byPhase.get(ph) as Map<string, FileFacts>).set(x.folder.id + '|' + x.file.file, x); });
      const m = measure(files, today);
      u.tasks.forEach((t) => {
        if (!isRealTask(t) || typeof t.id !== 'string') return;
        const st = stageName(t, columns).toLowerCase();
        const isCut = /^cut/.test(st);
        const v = shown(isCut ? m.cut : /^panel/.test(st) ? m.panel : null, isCut ? m.lastCut : m.lastBuilt, typeof t.finish === 'string' && t.finish ? t.finish : String(t.start || ''), today);
        if (v !== null) into.tasks[t.id] = v;
      });
    });
    if (!all.size) return;
    const m = measure(Array.from(all.values()), today);
    const bid = bidOf;
    const pct = overall(m, bid);
    if (pct !== null) into.jobs[String(job.id)] = { pct, cut: m.cut, panel: m.panel };
    byPhase.forEach((fs, ph) => {
      const pm = measure(Array.from(fs.values()), today);
      const pp = overall(pm, bid);
      if (pp !== null) into.phases[job.id + '|' + ph] = { pct: pp, cut: pm.cut, panel: pm.panel };
    });
  });
}

// ---- The saw started: put the job in Cut ----
// Karl, 2026-12-10: when a saw makes its first cut on a job, the job goes to Cut. The Board
// follows the schedule's dates (a card moved by hand slides back after a day), so the lasting
// way to do that is to pull the Cut task's start to the day the saw really started. Only that
// one date changes: the finish stays, nothing else on the job moves.
// Done only when the first cut is fresh (the last 7 days), so an old batch can never rewrite
// a schedule, and only for a Cut task that has not started yet by its dates.
const FIRST_CUT_DAYS = 7;
export interface CutStart { projectId: string; job: Job; before: number; what: string }

export function cutStarts(projects: Record<string, Project>, hub: HubJob[], today: string): CutStart[] {
  const out: CutStart[] = [];
  Object.keys(projects || {}).forEach((projectId) => {
    const project = projects[projectId];
    if (!project || isProjectArchived(project)) return;
    const columns = columnsOf(project);
    Object.values(project.jobs || {}).forEach((job) => {
      if (!job || job.archived || job.isLinkedReference) return;
      const folders = hubJobsFor(job, project, hub);
      if (!folders.length) return;
      let next: Job | null = null;
      const said: string[] = [];
      jobUnits(job).forEach((u, ui) => {
        const files = filesFor(scopeOf(u.phase, u.subPhase), folders);
        let first = '';
        files.forEach((x) => {
          const k = stem(x.file.file);
          (x.folder.cut || []).forEach((c: HubCut) => { if (c.cut > 0 && c.first && stem(c.job) === k && (!first || c.first < first)) first = c.first; });
        });
        const day = first.slice(0, 10);
        if (!day || day > today || (Date.parse(today) - Date.parse(day)) / 86400000 > FIRST_CUT_DAYS) return;
        u.tasks.forEach((t, ti) => {
          if (!isRealTask(t) || !/^cut/i.test(stageName(t, columns)) || typeof t.start !== 'string' || !(t.start > day)) return;
          if (!next) next = JSON.parse(JSON.stringify(job)) as Job;
          const nt = jobUnits(next)[ui].tasks[ti];
          said.push([String(job.name || 'job'), u.phase, u.subPhase].filter(Boolean).join(' - ') + ': Cut now starts ' + day + ' (was ' + t.start + ')');
          nt.start = day;
          if (typeof nt.finish !== 'string' || nt.finish < day) nt.finish = day;
        });
      });
      if (next) out.push({ projectId, job: next, before: (job.updatedAt as number) || 0, what: 'the saw started cutting; ' + said.join('; ') });
    });
  });
  return out;
}

export async function handleHubProgress(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
  let body: { token?: string };
  try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400); }
  const caller = await resolveCaller(env, body);
  const user = caller ? await getUser(env, caller.username) : null;
  if (!user) return json({ error: 'Invalid credentials' }, 401);
  const out: ProgressOut = { jobs: {}, phases: {}, tasks: {} };
  if (!tierAtLeast(user.role, PROGRESS_MIN_TIER)) return json(out, 200);
  const me = user as unknown as McpUser;
  const [state, hubRes] = await Promise.all([
    roomGateway(env, me, 'TeamSync').read(),
    getRoomStub(env).fetch('https://internal/internal/hub-read', { method: 'POST' }),
  ]);
  if (!hubRes.ok) return json(out, 200);
  const snap = await hubRes.json() as HubSnapshot;
  const today = new Date(Date.now() - 6 * 3600000).toISOString().slice(0, 10);   // the shop's day (Central)
  Object.values(state.projects || {}).forEach((p) => {
    if (!p || isProjectArchived(p)) return;
    progressOf(p, snap.jobs || [], today, out, (job) => isJobVisible(job, p, me));
  });
  return json(out, 200);
}

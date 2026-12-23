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
import type { Project, Job, RoomState } from './types.ts';
import type { HubJob, HubFile } from './hub.ts';
import { hubJobsFor, readHub, words } from './hub.ts';
import { cutOfFile, stem, pctOf } from './saw.ts';
import type { HubCut } from './saw.ts';
import { fileKey } from './built.ts';
import type { Tapped } from './built.ts';
import { jobUnits, isRealTask, stageName, columnsOf, isJobVisible, isProjectArchived } from './mcp/schedule.ts';
import type { McpUser } from './mcp/schedule.ts';
import { resolveCaller, getUser, timingSafeEqualStr } from './users.ts';
import { tierAtLeast } from './tiers.ts';
import { getRoomStub } from './room-stub.ts';
import type { KvStorage } from './room-storage.ts';

// Karl, 2026-12-11: "Show the percentage done to everyone" (it was admins only while he looked).
export const PROGRESS_MIN_TIER = 'viewer';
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
// Phase "3 F2" = building 3, floor 2; "F3" = floor 3; "2nd floor" and "2F" = floor 2.
export function scopeOf(phase: string, subPhase: string): Scope {
  const p = String(phase || '');
  const fl = p.match(/\bF(?:loor|lr)?\.?\s*(\d)\b/i) || p.match(/\b(\d)(?:st|nd|rd|th)\b/i) || p.match(/\b(\d)\s*F\b/i) || String(subPhase || '').match(/\bF(?:loor|lr)?\.?\s*(\d)\b/i);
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
    // panels the shop marked built on the Built page (built.ts), file by file
    const tapped = h.tapped ? g.reduce((s, x) => s + Math.min(x.feet, (h.tapped as Tapped).files[fileKey(x.file)] || 0), 0) : 0;
    if (tapped && (h.tapped as Tapped).last > lastBuilt) lastBuilt = (h.tapped as Tapped).last;
    if (total === null) { if (tapped) { anyBuilt = true; built += tapped; } return; }
    anyBuilt = true;
    h.built.filter((b) => !(b.sameAs && b.sameAs.length) && (part ? partOf(b.part) === part : true)).forEach((b) => b.days.forEach((d) => { if (d.date > lastBuilt) lastBuilt = d.date; }));
    // feet designed on this part's earlier floors come off first
    const firstFloor = g.map((x) => x.file.floor).sort()[0];
    const before = countedFiles(h).filter((x) => x.part === part && x.file.floor < firstFloor).reduce((s, x) => s + x.feet, 0);
    // the feet sheet or the taps, whichever says more (a shop that switched to tapping stops filling the sheet)
    built += Math.max(tapped, Math.max(0, Math.min(mine, total - before)));
  });
  return {
    cut: cw ? pctOf(Math.round(cdone * 100), Math.round(cw * 100)) : null,
    panel: anyBuilt && designed ? pctOf(Math.round(built), Math.round(designed)) : null,
    lastCut, lastBuilt,
  };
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

// What a job (or one phase or sub-phase of it) says after its name: the stage it is in and how far.
// "Built 41%" once panels are being built, "Cut 78%" before that. cut / panel are both kept for the tooltip.
export interface JobProgress { pct: number; stage: 'Cut' | 'Built'; cut: number | null; panel: number | null }
// phases: one entry per Board card, keyed jobId + '|' + phaseId ('' when the job has no phases),
// and one per sub-phase, keyed jobId + '|' + phaseId + '|' + subPhaseId.
export interface ProgressOut { jobs: Record<string, JobProgress>; phases: Record<string, JobProgress>; tasks: Record<string, number> }

// A saw's cut on this job's files counts for a Cut task only when it belongs to it: cut more than
// two weeks before the task even starts is an earlier piece of work under the same file name
// (a basement cut in November, the main floor scheduled for December).
const EARLY_CUT_DAYS = 14;
function cutBelongs(lastCut: string, start: string): boolean {
  return !lastCut || !start || (Date.parse(start) - Date.parse(lastCut)) / 86400000 <= EARLY_CUT_DAYS;
}

interface StageTasks { cut: AnyTask[]; panel: AnyTask[] }
type AnyTask = { id?: unknown; start?: unknown; finish?: unknown };
const dayOf = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
const endOf = (t: AnyTask) => dayOf(t.finish) || dayOf(t.start);

// The numbers of a set of files as its tasks would show them: a stage with no dated task gets no
// number (a design-only job has files and never a cut), and the dates-gone-by rule (shown) is
// applied against the stage's last finish.
function summed(files: FileFacts[], tasks: StageTasks, today: string): JobProgress | null {
  if (!files.length) return null;
  const m = measure(files, today);
  const cutT = tasks.cut.filter((t) => dayOf(t.start) && cutBelongs(m.lastCut, dayOf(t.start)));
  const panelT = tasks.panel.filter((t) => dayOf(t.start));
  const last = (ts: AnyTask[]) => ts.map(endOf).sort().pop() || '';
  const cut = cutT.length ? shown(m.cut, m.lastCut, last(cutT), today) : null;
  const panel = panelT.length ? shown(m.panel, m.lastBuilt, last(panelT), today) : null;
  if (panel !== null && (panel > 0 || cut === null)) return { pct: panel, stage: 'Built', cut, panel };
  if (cut !== null) return { pct: cut, stage: 'Cut', cut, panel };
  return null;
}

export function progressOf(project: Project, hub: HubJob[], today: string, into: ProgressOut, visible: (job: Job) => boolean): void {
  const columns = columnsOf(project);
  const stageTasks = (tasks: AnyTask[]): StageTasks => {
    const real = tasks.filter((t) => isRealTask(t as Record<string, unknown>));
    const of = (re: RegExp) => real.filter((t) => re.test(stageName(t as Record<string, unknown>, columns).toLowerCase()));
    return { cut: of(/^cut/), panel: of(/^panel/) };
  };
  Object.values(project.jobs || {}).forEach((job) => {
    if (!job || job.archived || !visible(job)) return;
    const folders = hubJobsFor(job, project, hub);
    if (!folders.length) return;
    const all = new Map<string, FileFacts>();
    const allTasks: AnyTask[] = [];
    const byPhase = new Map<string, { files: Map<string, FileFacts>; tasks: AnyTask[] }>();
    jobUnits(job).forEach((u) => {
      const files = filesFor(scopeOf(u.phase, u.subPhase), folders);
      if (!files.length) return;
      const ph = u.phaseId || '';
      if (!byPhase.has(ph)) byPhase.set(ph, { files: new Map(), tasks: [] });
      const group = byPhase.get(ph) as { files: Map<string, FileFacts>; tasks: AnyTask[] };
      files.forEach((x) => { all.set(x.folder.id + '|' + x.file.file, x); group.files.set(x.folder.id + '|' + x.file.file, x); });
      group.tasks.push(...u.tasks); allTasks.push(...u.tasks);
      if (u.subPhaseId) {
        const sp = summed(files, stageTasks(u.tasks), today);
        if (sp) into.phases[job.id + '|' + ph + '|' + u.subPhaseId] = sp;
      }
      // each bar: this unit's number against the bar's own dates
      const m = measure(files, today);
      const st = stageTasks(u.tasks);
      st.cut.forEach((t) => {
        if (typeof t.id !== 'string' || !dayOf(t.start) || !cutBelongs(m.lastCut, dayOf(t.start))) return;
        const v = shown(m.cut, m.lastCut, endOf(t), today);
        if (v !== null) into.tasks[t.id] = v;
      });
      st.panel.forEach((t) => {
        if (typeof t.id !== 'string' || !dayOf(t.start)) return;
        const v = shown(m.panel, m.lastBuilt, endOf(t), today);
        if (v !== null) into.tasks[t.id] = v;
      });
    });
    const whole = summed(Array.from(all.values()), stageTasks(allTasks), today);
    if (whole) into.jobs[String(job.id)] = whole;
    byPhase.forEach((g, ph) => {
      const pp = summed(Array.from(g.files.values()), stageTasks(g.tasks), today);
      if (pp) into.phases[job.id + '|' + ph] = pp;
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

// Inside the room's Durable Object (room-do.ts /internal/progress), where the jobs and the
// folder records are: only the finished numbers leave it. `state` is what `me` may see.
export async function progressRequest(storage: KvStorage, state: RoomState, me: McpUser, names: boolean, today: string): Promise<ProgressOut | { list: unknown[] }> {
  const out: ProgressOut = { jobs: {}, phases: {}, tasks: {} };
  const hub = await readHub(storage, { plans: false });
  Object.values(state.projects || {}).forEach((p) => {
    if (!p || isProjectArchived(p)) return;
    progressOf(p, hub.jobs, today, out, (job) => isJobVisible(job, p, me));
  });
  if (!names) return out;
  const list: unknown[] = [];
  Object.values(state.projects || {}).forEach((p) => Object.values((p && p.jobs) || {}).forEach((job) => {
    const j = out.jobs[String(job.id)];
    if (!j) return;
    const units = jobUnits(job).map((u) => ({ phase: [u.phase, u.subPhase].filter(Boolean).join(' / '), all: out.phases[job.id + '|' + (u.phaseId || '') + (u.subPhaseId ? '|' + u.subPhaseId : '')] || null,
      bars: u.tasks.filter((t) => isRealTask(t) && out.tasks[t.id] !== undefined).map((t) => stageName(t, columnsOf(p)) + ' ' + t.start + '..' + t.finish + ' = ' + out.tasks[t.id] + '%') })).filter((u) => u.all || u.bars.length);
    list.push({ job: job.name, ...j, units });
  }));
  return { list };
}

export async function handleHubProgress(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const json = (data: unknown, status: number) => new Response(JSON.stringify(data), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
  const out: ProgressOut = { jobs: {}, phases: {}, tasks: {} };
  // The office PC (Bearer HUB_SYNC_TOKEN, as for /hub/sync) may read it too: for checking the
  // numbers and for the morning update. `names: true` adds each job's name to its entry.
  const secret = (env as unknown as { HUB_SYNC_TOKEN?: string }).HUB_SYNC_TOKEN || '';
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  let me: McpUser;
  let names = false;
  if (bearer) {
    if (!secret || secret.length < 32 || !timingSafeEqualStr(bearer, secret)) return json({ error: 'unauthorized' }, 401);
    me = { username: 'office-pc', displayName: 'Office PC', role: 'admin', assignedProjectId: null };
    names = true;
  } else {
    let body: { token?: string };
    try { body = await request.json(); } catch (e) { return json({ error: 'Invalid JSON body' }, 400); }
    const caller = await resolveCaller(env, body);
    const user = caller ? await getUser(env, caller.username) : null;
    if (!user) return json({ error: 'Invalid credentials' }, 401);
    if (!tierAtLeast(user.role, PROGRESS_MIN_TIER)) return json(out, 200);
    me = user as unknown as McpUser;
  }
  const res = await getRoomStub(env).fetch('https://internal/internal/progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: { username: me.username, displayName: me.displayName, role: me.role, assignedProjectId: me.assignedProjectId || null }, names }) });
  if (!res.ok) return json(out, 200);
  return json(await res.json(), 200);
}

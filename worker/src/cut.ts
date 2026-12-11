// --- THE CUT AREA'S PAGES (the APS layer, Karl 2026-12-11) ---
// Today: the Cut bars that are running (with the saws' own percent), and what comes next.
// Saws:  what each saw has loaded and how far each file is, as the saws last reported it.
// Read through POST /hub/built { action: "cut" } (built.ts); nothing here is ever written.
import type { RoomState } from './types.ts';
import type { HubJob } from './hub.ts';
import { hubJobsFor } from './hub.ts';
import { progressOf } from './progress.ts';
import type { ProgressOut } from './progress.ts';
import type { SawRow, SawJob } from './saw.ts';
import { stem, toCut, pctOf } from './saw.ts';
import { isJobVisible, columnsOf, isProjectArchived, jobUnits, isRealTask, stageName, addDays } from './mcp/schedule.ts';
import type { McpUser } from './mcp/schedule.ts';
import { tierAtLeast } from './tiers.ts';

export interface CutRow { projectId: string; jobId: string; name: string; unit: string; pct: number | null; start: string; finish: string; panel: string }
// One file on one saw. last = the saw's own clock, "YYYY-MM-DDTHH:MM" ('' = loaded, nothing cut).
export interface SawFile { file: string; job: string; cut: number; of: number; pct: number; last: string }
export interface SawView { saw: string; files: SawFile[] }
export interface CutToday { today: string; now: CutRow[]; next: CutRow[]; saws: SawView[] }

const day10 = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');
const LATE_DAYS = 10;   // a Cut bar this long past its dates and not finished is not "now" any more
const NEXT_DAYS = 7;
const SAW_DAYS = 21;    // a file the saw has not touched for this long is off the Saws page
const MAX_FILES = 30;

export function cutToday(state: RoomState, hub: HubJob[], saws: SawRow[], me: McpUser, today: string): CutToday {
  const now: CutRow[] = [], next: CutRow[] = [];
  const jobOfFile = new Map<string, string>();   // design file name -> the TeamSync job it belongs to
  Object.keys(state.projects || {}).forEach((pid) => {
    const p = state.projects[pid];
    if (!p || isProjectArchived(p)) return;
    const cols = columnsOf(p);
    const out: ProgressOut = { jobs: {}, phases: {}, tasks: {} };
    progressOf(p, hub, today, out, (job) => isJobVisible(job, p, me));
    Object.values(p.jobs || {}).forEach((job) => {
      if (!job || job.archived || !isJobVisible(job, p, me)) return;
      hubJobsFor(job, p, hub).forEach((h) => (h.design || []).forEach((f) => { const k = stem(f.file); if (!jobOfFile.has(k)) jobOfFile.set(k, String(job.name)); }));
      jobUnits(job).forEach((u) => {
        const real = u.tasks.filter((t) => isRealTask(t));
        const of = (re: RegExp) => real.filter((t) => re.test(stageName(t, cols).toLowerCase()) && day10(t.start));
        const panel = of(/^panel/)[0];
        of(/^cut/).forEach((t) => {
          const start = day10(t.start), finish = day10(t.finish) || start;
          const pct = out.tasks[String(t.id)];
          const row: CutRow = {
            projectId: pid, jobId: String(job.id), name: String(job.name), unit: [u.phase, u.subPhase].filter(Boolean).join(' · '),
            pct: pct === undefined ? null : pct, start, finish, panel: panel ? day10(panel.start) : '',
          };
          if (start > today) { if (start <= addDays(today, NEXT_DAYS)) next.push(row); return; }
          if (finish >= today || (row.pct !== null && row.pct < 100 && finish >= addDays(today, -LATE_DAYS))) now.push(row);
        });
      });
    });
  });
  const byDate = (a: CutRow, b: CutRow, k: 'start' | 'finish') => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  now.sort((a, b) => byDate(a, b, 'finish'));
  next.sort((a, b) => byDate(a, b, 'start'));

  // The saws: the newest batch of each file, the ones touched lately, newest cut first.
  // A file that matches none of the jobs a person may see is shown to project admins only.
  const all = tierAtLeast(me.role, 'projectAdmin');
  const since = addDays(today, -SAW_DAYS);
  const views: SawView[] = saws.slice().sort((a, b) => a.saw.localeCompare(b.saw, undefined, { numeric: true })).map((row) => {
    const newest = new Map<string, SawJob>();
    row.jobs.forEach((j) => {
      const k = stem(j.job), have = newest.get(k);
      if (!have || (j.last || j.savedAt) > (have.last || have.savedAt)) newest.set(k, j);
    });
    const files: SawFile[] = [];
    newest.forEach((j, k) => {
      const job = jobOfFile.get(k) || '';
      if (!job && !all) return;
      if ((j.last || j.savedAt).slice(0, 10) < since) return;
      const of = toCut(j);
      files.push({ file: j.job, job, cut: j.cut, of, pct: pctOf(j.cut, of), last: j.last });
    });
    files.sort((a, b) => (a.last < b.last ? 1 : a.last > b.last ? -1 : a.file.localeCompare(b.file, undefined, { numeric: true })));
    return { saw: row.saw, files: files.slice(0, MAX_FILES) };
  }).filter((v) => v.files.length);   // a saw with nothing to show (a test sender, a saw long idle) is left off
  return { today, now, next, saws: views };
}

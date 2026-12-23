// How far along each job is (Karl 2026-12-10: "a percentage next to the job title" and the
// schedule bars as "little loading bars that show the job slowly getting done").
//
// The numbers come from the worker (POST /hub/progress, worker/src/progress.ts): pieces cut on
// the saws for a Cut bar, feet built against feet designed for a Panel bar. Nobody types them in.
// A bar or job the folders say nothing about simply has no number, and then nothing is drawn.
import { postUsersEndpoint } from './worker-client';

// stage says which number pct is: 'Built' once panels are being built, 'Cut' before that.
export interface JobProgress { pct: number; stage?: 'Cut' | 'Built'; cut: number | null; panel: number | null }

let jobs: Record<string, JobProgress> = {};
let phases: Record<string, JobProgress> = {};
let tasks: Record<string, number> = {};
let loadedAt = 0;
let loading = false;
const FRESH_MS = 5 * 60 * 1000;

// 0-100 for one schedule bar (a Cut or Panel task), or null.
export function taskProgress(taskId: string | null | undefined): number | null {
  const v = taskId ? tasks[taskId] : undefined;
  return typeof v === 'number' ? v : null;
}
// One Board card (the job, or one of its phases), or one sub-phase of it when subPhaseId is given.
export function cardProgress(jobId: string | null | undefined, phaseId: string | null | undefined, subPhaseId?: string | null): JobProgress | null {
  if (!jobId) return null;
  return phases[jobId + '|' + (phaseId || '') + (subPhaseId ? '|' + subPhaseId : '')] || null;
}
export function jobProgress(jobId: string | null | undefined): JobProgress | null {
  return (jobId && jobs[jobId]) || null;
}
// How far the stage a job is in right now is (Karl, 2026-12-11): only Cut and Panel have a
// number, only while the job is IN that stage; once it moves on, the number goes away (the move
// is the signal that it is done). stageLabel = the Board column's / current task's name.
export function stagePct(p: JobProgress | null, stageLabel: string | null | undefined): number | null {
  if (!p || !stageLabel) return null;
  const s = stageLabel.trim().toLowerCase();
  return s.indexOf('cut') === 0 ? p.cut : s.indexOf('panel') === 0 ? p.panel : null;
}
// Design has nothing to count but its checklist (Karl, 2026-12-11): the share of the Design
// stage's items that are ticked, for a card that is sitting in Design. The stage's standard
// items count even before anyone has touched them, as everywhere else in the app.
interface ChecklistCard { column?: unknown; checklists?: Record<string, { id: string; done?: boolean; removed?: boolean }[]> }
interface ChecklistColumn { id: string; label?: string; defaultChecklist?: { id: string }[] }
export function designPct(card: ChecklistCard | null | undefined, col: ChecklistColumn | null | undefined): number | null {
  if (!card || !col || card.column !== col.id || String(col.label || '').trim().toLowerCase().indexOf('design') !== 0) return null;
  const stored = ((card.checklists && card.checklists[col.id]) || []).filter((i) => !i.removed);
  const all = (card.checklists && card.checklists[col.id]) || [];
  const extra = (col.defaultChecklist || []).filter((d) => !all.some((i) => i.id === d.id)).length;
  const total = stored.length + extra;
  if (!total) return null;
  const done = stored.filter((i) => i.done).length;
  return done >= total ? 100 : Math.floor((done / total) * 100);
}
// "Cut 78%" / "Built 41%": what goes after a job's name.
export function progressLabel(p: JobProgress | null): string {
  return p ? (p.stage ? p.stage + ' ' : '') + p.pct + '%' : '';
}
// "Cut 62% · Built 41%", for a tooltip.
export function progressWords(p: JobProgress | null): string {
  if (!p) return '';
  const parts: string[] = [];
  if (p.cut !== null) parts.push('Cut ' + p.cut + '%');
  if (p.panel !== null) parts.push('Built ' + p.panel + '%');
  return parts.join(' · ');
}

// How much of ONE visible piece of a bar is filled (0-1), when the bar is `totalDays` long, is
// `pct` done, and this piece shows `days` days starting `offset` days into it. A bar that wraps
// over two calendar weeks fills its first week before its second.
export function fillOfPiece(pct: number, totalDays: number, offset: number, days: number): number {
  if (days <= 0 || totalDays <= 0) return 0;
  const filled = (pct / 100) * totalDays - offset;
  return Math.max(0, Math.min(1, filled / days));
}

let polling = false;

// Called from renderAll(): fetches the numbers when they are older than five minutes and calls
// `changed` when they differ from what is on screen. Quiet on failure (offline, signed out).
export function ensureProgressLoaded(changed: () => void, force = false): void {
  if (!polling) {
    polling = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      ensureProgressLoaded(changed, true);
      timer = setTimeout(poll, FRESH_MS);
    };
    document.addEventListener('visibilitychange', poll);
    if (!document.hidden) timer = setTimeout(poll, FRESH_MS);
  }
  if (document.hidden || loading || (!force && Date.now() - loadedAt < FRESH_MS)) return;
  loading = true;
  postUsersEndpoint('hub/progress').then((d) => {
    const before = JSON.stringify([jobs, phases, tasks]);
    jobs = (d && d.jobs) || {};
    phases = (d && d.phases) || {};
    tasks = (d && d.tasks) || {};
    loadedAt = Date.now();
    if (JSON.stringify([jobs, phases, tasks]) !== before) changed();
  }).catch(() => {
    loadedAt = Date.now() - FRESH_MS + 60 * 1000;   // look again in a minute
  }).then(() => { loading = false; });
}

// Tests only.
export function setProgressForTest(d: { jobs?: Record<string, JobProgress>; phases?: Record<string, JobProgress>; tasks?: Record<string, number> }): void {
  jobs = d.jobs || {}; phases = d.phases || {}; tasks = d.tasks || {};
  loadedAt = Date.now();
}

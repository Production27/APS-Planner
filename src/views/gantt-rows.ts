// Which rows the Gantt shows, and in what order. Jobs, phases and tasks in, a flat
// list of rows out. Reads and writes nothing on the page.
import type { Job, Phase } from '../core/types';
import { toIsoDate } from '../utils/date';
import { getJobPhases, getPhaseSubUnits } from '../core/models';
import { getVisibleJobs } from '../core/jobs';
import {
  type GanttTask, type GanttSegment, getHiddenTaskOrders, getPhaseSegments, buildSegment,
} from '../core/schedule';
import { getLinkedReferenceJobs } from '../app/project';
import { getSubUnitKey } from './gantt-view-state';
import { isPhaseFinishedOnBoard, getJobDueMarkerTask } from './job-rows';

// ===== GANTT: VISIBLE-ROW BUILDER =====
// Pure data transformation — jobs/phases/tasks in, a flat list of rows to
// draw out. Was a cluster of nested closures inside renderGantt() itself
// with exactly one external call site (`visibleRows =
// buildVisibleTaskRows();`), confirmed by grepping renderGantt()'s whole
// body before moving anything.

export interface GanttRow {
  job: Job;
  task: GanttTask;
  phaseId: string | null;
  phaseName: string | null;
  subPhaseId: string | null;
  subPhaseName: string | null;
  collapsible: boolean;
  collapsedSegments?: GanttSegment[];
}

// Row order across the WHOLE board: earliest start date first, regardless
// of which job a task belongs to. Ties broken by job order then task's
// stored order so identical start dates stay stable/predictable.
function byStartDate(a: GanttTask, b: GanttTask): number {
  const aValid = !!(a.start && a.finish && !isNaN(new Date(a.start + 'T00:00:00').getTime()));
  const bValid = !!(b.start && b.finish && !isNaN(new Date(b.start + 'T00:00:00').getTime()));
  if (aValid && bValid) {
    const diff = new Date(a.start!).getTime() - new Date(b.start!).getTime();
    if (diff !== 0) return diff;
  } else if (aValid !== bValid) {
    // Dated tasks sort above undated ones, which fall to the bottom.
    return aValid ? -1 : 1;
  }
  return (a.order || 0) - (b.order || 0);
}

// Splits a run of days (firstIdx, for `days` days) into stretches with the
// same set of tasks covering every day, an empty set included. from/to count
// from firstIdx. Used by a condensed Gantt bar and by the Calendar's bars.
interface DaySpan { t: GanttTask; sIdx: number; eIdx: number }

export function groupDaysByCoverage<S extends DaySpan>(spans: S[], firstIdx: number, days: number): { from: number; to: number; covering: S[] }[] {
  const byDay: S[][] = [];
  for (let i = 0; i < days; i++) byDay.push([]);
  spans.forEach((span) => {
    for (let d = Math.max(span.sIdx, firstIdx); d <= Math.min(span.eIdx, firstIdx + days - 1); d++) byDay[d - firstIdx].push(span);
  });
  const keyOf = (covering: S[]) => covering.map((span) => span.t.id).sort().join('|');
  const runs: { from: number; to: number; covering: S[] }[] = [];
  for (let from = 0; from < days;) {
    const key = keyOf(byDay[from]);
    let to = from;
    while (to + 1 < days && keyOf(byDay[to + 1]) === key) to++;
    runs.push({ from, to, covering: byDay[from] });
    from = to + 1;
  }
  return runs;
}

// One row for a WHOLE phase — every one of its sub-units' tasks folded
// into a single span, with one solid segment per sub-unit drawn inside it
// (see the isJobSpan collapsed branch in renderGantt() itself). Only
// offered when the phase is actually split into 2+ real sub-phases.
function buildPhaseCollapsedRow(job: Job, phase: Phase, segments: GanttSegment[]): GanttRow {
  let overallStart: Date | null = null;
  let overallFinish: Date | null = null;
  segments.forEach((seg) => {
    if (!overallStart || seg.start < overallStart) overallStart = seg.start;
    if (!overallFinish || seg.finish > overallFinish) overallFinish = seg.finish;
  });
  const namePart = phase.isDefault ? '' : ' — ' + phase.name;
  const pseudoTask: GanttTask = {
    id: 'jobspan-collapsed|' + job.id + '|' + (phase.id || ''),
    name: job.name + namePart,
    start: toIsoDate(overallStart!),
    finish: toIsoDate(overallFinish!),
    notes: '',
    color: job.color,
    order: 0,
    isJobSpan: true,
  };
  return { job, task: pseudoTask, phaseId: phase.id, phaseName: phase.isDefault ? null : phase.name, subPhaseId: null, subPhaseName: null, collapsible: true, collapsedSegments: segments };
}

// One row for a SINGLE sub-unit — its own tasks folded into a single
// span. Used both for every sub-unit of an un-folded phase, and for a still-collapsed (i.e. not yet individually expanded)
// sub-phase in Tasks view (see tasksExpandedSubPhaseIds).
function buildSubPhaseRow(job: Job, phase: Phase, seg: GanttSegment): GanttRow {
  const namePart = (phase.isDefault ? '' : ' — ' + phase.name) + (seg.subPhaseName ? ' — ' + seg.subPhaseName : '');
  const pseudoTask: GanttTask = {
    id: 'jobspan|' + job.id + '|' + (phase.id || '') + '|' + (seg.subPhaseId || ''),
    name: job.name + namePart,
    start: toIsoDate(seg.start),
    finish: toIsoDate(seg.finish),
    notes: '',
    color: job.color,
    order: 0,
    isJobSpan: true,
  };
  const collapsible = !!(phase.subPhases && phase.subPhases.length > 1);
  return { job, task: pseudoTask, phaseId: phase.id, phaseName: phase.isDefault ? null : phase.name, subPhaseId: seg.subPhaseId, subPhaseName: seg.subPhaseName, collapsible };
}

// Tasks view: every phase/sub-phase starts CONDENSED by default —
// explicitly expanding one (see tasksExpandedPhaseIds/
// tasksExpandedSubPhaseIds, toggleTasksPhaseExpanded()/
// toggleTasksSubPhaseExpanded() in gantt-view-state.ts) peels it open independently of
// every other phase/sub-phase.
export function buildVisibleTaskRows(): GanttRow[] {
  const hiddenOrders = getHiddenTaskOrders();
  const rows: GanttRow[] = [];

  if (ganttFocusedTaskColumnId) {
    // See setGanttTaskFocus() in gantt-view-state.ts — the other
    // axis from ganttFocusedJobId below: every job stays, but only the ONE
    // task matching this column. A totally separate pass rather than a
    // branch threaded through the one below — with a single task type
    // singled out there's no phase/sub-phase fold state left to respect
    // (tasksExpandedPhaseIds/tasksExpandedSubPhaseIds), so every phase and
    // sub-unit that has this task dated gets its own row regardless of its
    // own collapse state, instead of collapsing into a job-span pseudo-row.
    getVisibleJobs().concat(getLinkedReferenceJobs()).forEach((job) => {
      if (job.archived) return;
      getJobPhases(job).forEach((phase) => {
        if (isPhaseFinishedOnBoard(job, phase.id)) return;
        const phaseName = phase.isDefault ? null : phase.name;
        const collapsible = !!(phase.subPhases && phase.subPhases.length > 1);
        getPhaseSubUnits(phase).forEach((subUnit) => {
          const subPhaseName = subUnit.isDefault ? null : subUnit.name;
          const task = (subUnit.tasks || []).find((t) => t.columnId === ganttFocusedTaskColumnId);
          if (!task) return;
          if (hiddenOrders.has(task.order)) return;
          if (!task.start || !task.finish) return;
          if (isNaN(new Date(task.start + 'T00:00:00').getTime()) || isNaN(new Date(task.finish + 'T00:00:00').getTime())) return;
          rows.push({ job, task, phaseId: phase.id, phaseName, subPhaseId: subUnit.id, subPhaseName, collapsible });
        });
      });
    });
  } else {
    getVisibleJobs().concat(getLinkedReferenceJobs()).forEach((job) => {
      if (job.archived) return;
      // See toggleGanttJobFocus() in gantt-view-state.ts — isolates the
      // chart to one job's rows when set, Tasks
      // view only. Whichever side of a linked pair is isolated, the other
      // side stays visible too — a job's .link.jobId only ever points at
      // its actual linked counterpart (linkJobs() always pairs across the
      // two fixed projects), so this can't accidentally match an unrelated
      // job.
      if (ganttFocusedJobId && job.id !== ganttFocusedJobId) {
        const isLinkedCounterpart = !!(job.link && job.link.jobId === ganttFocusedJobId);
        if (!isLinkedCounterpart) return;
      }
      getJobPhases(job).forEach((phase) => {
        if (isPhaseFinishedOnBoard(job, phase.id)) return;
        const phaseName = phase.isDefault ? null : phase.name;
        const collapsible = !!(phase.subPhases && phase.subPhases.length > 1);
        if (collapsible && !tasksExpandedPhaseIds.has(phase.id || '')) {
          const segments = getPhaseSegments(phase, hiddenOrders);
          if (segments.length) rows.push(buildPhaseCollapsedRow(job, phase, segments));
          return;
        }
        getPhaseSubUnits(phase).forEach((subUnit, subIdx) => {
          const subPhaseName = subUnit.isDefault ? null : subUnit.name;
          const subKey = getSubUnitKey(job, phase.id, subUnit.id);
          const subCollapsed = !tasksExpandedSubPhaseIds.has(subKey);
          if (subCollapsed) {
            const seg = buildSegment(subUnit, hiddenOrders);
            if (seg) rows.push(buildSubPhaseRow(job, phase, seg));
          } else {
            (subUnit.tasks || []).forEach((task) => {
              if (hiddenOrders.has(task.order)) return;
              // Unscheduled tasks (no start/finish yet) don't get a Gantt row
              // at all — they still exist on the job and in the Job Manager
              // grid, they just don't clutter the schedule until a date is set.
              if (!task.start || !task.finish) return;
              if (isNaN(new Date(task.start + 'T00:00:00').getTime()) || isNaN(new Date(task.finish + 'T00:00:00').getTime())) return;
              rows.push({ job, task, phaseId: phase.id, phaseName, subPhaseId: subUnit.id, subPhaseName, collapsible });
            });
          }
          // A linked reference job's due marker lives on a card in ITS OWN
          // project, not this one's boardCards — nothing to fetch here.
          // Sub-phases never have their own card either, so the due marker
          // only ever shows on the FIRST sub-unit's row — real or synthetic
          // default — never duplicated across every sub-phase. A COLLAPSED
          // first sub-unit already carries its own due marker inline (see
          // the isJobSpan branch in renderGantt()'s own draw loop, which
          // attaches the flag straight to the end of that sub-unit's own
          // condensed bar) — pushing a second, separate due-marker row here
          // on top of that would just duplicate it as an extra dropped-down
          // line.
          if (!job.isLinkedReference && subIdx === 0 && !subCollapsed) {
            const dueTask = getJobDueMarkerTask(job, phase.id);
            if (dueTask) rows.push({ job, task: dueTask, phaseId: phase.id, phaseName, subPhaseId: subUnit.id, subPhaseName, collapsible });
          }
        });
      });
    });
  }

  rows.sort((a, b) => byStartDate(a.task, b.task) || (((a.job.order as number | undefined) || 0) - ((b.job.order as number | undefined) || 0)));
  return rows;
}

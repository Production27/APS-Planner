// The schedule's own rules: what else moves when a task, sub-phase or phase
// moves (stages, sub-phases and phases stay in order), and the dates a
// sub-phase spans. Reads and changes tasks only; nothing here touches the page.
import type { Job, Phase, SubPhase } from './types';
import { findJob, getJobPhases, getPhaseSubUnits } from './models';
import { getDaysDiff, toIsoDate } from '../utils/date';

// Deliberately loose local type (mirrors src/views/calendar.ts's own
// CalTask): `task` here can be a REAL task from a sub-unit's own
// tasks[], a due-date marker synthesized by getJobDueMarkerTask(), or a
// throwaway synthetic {name, start, finish} pseudo-task spanning a
// collapsed phase/sub-phase's whole date range (buildPhaseCollapsedRow/
// buildSubPhaseRow below) or — for a job-span drag — a whole sub-unit
// (startBarMove() above).
export interface GanttTask {
  id?: string;
  name: string;
  start?: string;
  finish?: string;
  order?: number;
  columnId?: string;
  [key: string]: unknown;
}

// Keeps the rest of a job's schedule in line after one task's dates change.
// Moving (or extending) a task LATER slides every later task in the same
// sub-unit (by `order`) along by the same delta, so overlaps between stages
// are kept exactly as they were. Moving (or shortening) a task EARLIER
// leaves the later tasks where they are — they were already scheduled and
// shouldn't be dragged back just because an earlier stage freed up.
// Either way, stage order is then enforced: a later stage never starts
// before an earlier one. Any later stage the change pushed past gets pushed
// along with it, and any earlier stage the task was dragged back past gets
// pulled back with it (each by only as much as needed, duration kept).
// The same order rule then runs further up, between the phase's
// sub-phases and then between the job's phases (see keepSubPhasesInOrder()/
// keepPhasesInOrder()).
export function cascadeShiftLaterTasks(jobId: string, taskId: string, deltaDays: number): void {
  const found = findJob(jobId);
  if (!found) return;
  let unit: SubPhase | null = null;
  let unitPhase: Phase | null = null;
  const phases = getJobPhases(found.job);
  outer: for (let p = 0; p < phases.length; p++) {
    const units = getPhaseSubUnits(phases[p]);
    for (let u = 0; u < units.length; u++) {
      if ((units[u].tasks || []).some((t) => t.id === taskId)) { unit = units[u]; unitPhase = phases[p]; break outer; }
    }
  }
  if (!unit || !unitPhase) return;
  const sorted = (unit.tasks || []).slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const idx = sorted.findIndex((t) => t.id === taskId);
  if (idx === -1) return;
  if (deltaDays > 0) {
    for (let i = idx + 1; i < sorted.length; i++) shiftTaskDays(sorted[i], deltaDays);
  }
  // Only tasks with real dates take part — an unscheduled "Invoiced" task
  // (say) neither blocks nor gets moved.
  const dated = sorted.filter((t) => parseTaskStart(t) !== null);
  const at = dated.findIndex((t) => t.id === taskId);
  if (at !== -1) {
    for (let i = at + 1; i < dated.length; i++) {
      const gap = getDaysDiff(parseTaskStart(dated[i])!, parseTaskStart(dated[i - 1])!);
      if (gap > 0) shiftTaskDays(dated[i], gap);
    }
    for (let i = at - 1; i >= 0; i--) {
      const gap = getDaysDiff(parseTaskStart(dated[i + 1])!, parseTaskStart(dated[i])!);
      if (gap > 0) shiftTaskDays(dated[i], -gap);
    }
  }
  // A task move only changes where its sub-phase starts, it doesn't move
  // the sub-phase as a block — so only the order rule applies (delta 0).
  keepSubPhasesInOrder(unitPhase, unit);
  keepPhasesInOrder(found.job, unitPhase);
}

// Sub-phase version, for a phase split into sub-phases (in the phase's own
// sub-phase order) — ONLY the order rule, same as keepPhasesInOrder():
// a later sub-phase never starts before an earlier one. Moving a sub-phase
// later does NOT push the later ones along by the same amount; another
// sub-phase only moves once this one's start actually passes it (pushed,
// or pulled back when dragging earlier), and then only by as much as
// needed, keeping its own schedule intact. A sub-phase's start is its
// earliest scheduled task (same rule as the Gantt bar drawn for it).
export function keepSubPhasesInOrder(phase: Phase, anchor: SubPhase): void {
  const units = getPhaseSubUnits(phase);
  if (units.length < 2) return;
  const hidden = getHiddenTaskOrders();
  const startOf = (u: SubPhase) => { const seg = buildSegment(u, hidden); return seg ? seg.start : null; };
  const dated = units.filter((u) => startOf(u) !== null);
  const at = dated.indexOf(anchor);
  if (at === -1) return;
  for (let i = at + 1; i < dated.length; i++) {
    const gap = getDaysDiff(startOf(dated[i])!, startOf(dated[i - 1])!);
    if (gap > 0) shiftSubUnitDays(dated[i], gap);
  }
  for (let i = at - 1; i >= 0; i--) {
    const gap = getDaysDiff(startOf(dated[i + 1])!, startOf(dated[i])!);
    if (gap > 0) shiftSubUnitDays(dated[i], -gap);
  }
}

// Phase version, one level further up (in the job's own phase order) —
// but ONLY the order rule: a later phase never starts before an earlier
// one. Unlike stages/sub-phases, moving a phase later does NOT push the
// job's later phases along by the same amount; another phase only moves
// once this one's start actually passes it (pushed, or pulled back when
// dragging earlier), and then only by as much as needed. A phase's start
// is its earliest scheduled task across all its sub-phases (same as its
// collapsed Gantt bar).
export function keepPhasesInOrder(job: Job, anchor: Phase): void {
  const phases = getJobPhases(job);
  if (phases.length < 2) return;
  const shiftPhase = (ph: Phase, days: number) => getPhaseSubUnits(ph).forEach((u) => shiftSubUnitDays(u, days));
  const hidden = getHiddenTaskOrders();
  const startOf = (ph: Phase) => {
    let min: Date | null = null;
    getPhaseSegments(ph, hidden).forEach((seg) => { if (!min || seg.start < min) min = seg.start; });
    return min as Date | null;
  };
  const dated = phases.filter((ph) => startOf(ph) !== null);
  const at = dated.indexOf(anchor);
  if (at === -1) return;
  for (let i = at + 1; i < dated.length; i++) {
    const gap = getDaysDiff(startOf(dated[i])!, startOf(dated[i - 1])!);
    if (gap > 0) shiftPhase(dated[i], gap);
  }
  for (let i = at - 1; i >= 0; i--) {
    const gap = getDaysDiff(startOf(dated[i + 1])!, startOf(dated[i])!);
    if (gap > 0) shiftPhase(dated[i], -gap);
  }
}

// The sub-unit(s) a condensed bar stands for. A collapsed phase row has a
// null subPhaseId meaning "every sub-phase at once" — but an unsplit
// phase's single default sub-unit ALSO has a null id, so which one it
// means depends on whether the phase is actually split.
export function getSpanSubUnits(phase: Phase, subPhaseId: string | null): SubPhase[] {
  const units = getPhaseSubUnits(phase);
  if (!subPhaseId && phase.subPhases && phase.subPhases.length) return units;
  return units.filter((s) => (s.id || null) === (subPhaseId || null));
}

export function shiftSubUnitDays(unit: SubPhase, days: number): void {
  (unit.tasks || []).forEach((t) => shiftTaskDays(t, days));
}

export function parseTaskStart(t: GanttTask): Date | null {
  if (!t.start || !t.finish) return null;
  const d = new Date(t.start + 'T00:00:00');
  const f = new Date(t.finish + 'T00:00:00');
  return isNaN(d.getTime()) || isNaN(f.getTime()) ? null : d;
}

function shiftTaskDays(t: GanttTask, days: number): void {
  // Not every task necessarily has dates set yet — nothing to shift there.
  if (!days || parseTaskStart(t) === null) return;
  const newStart = new Date(t.start + 'T00:00:00');
  const newFinish = new Date(t.finish + 'T00:00:00');
  newStart.setDate(newStart.getDate() + days);
  newFinish.setDate(newFinish.getDate() + days);
  t.start = toIsoDate(newStart);
  t.finish = toIsoDate(newFinish);
}

// Calendar's own version of flattenJobs() — a job's sub-units start
// CONDENSED into one bar each (spanning that sub-unit's own min-start/
// max-finish) instead of one bar per task, using the exact same
// tasksExpandedSubPhaseIds Set the Gantt's Tasks view already maintains
// (see toggleTasksSubPhaseExpanded()) — expanding a sub-phase in either
// view shows it expanded in both, since it's the same shared state, not
// a separate Calendar-only copy.
//
// Deliberately simpler than the Gantt's two-level collapse (a whole
// phase folds into one bar across all its sub-phases, and each
// sub-phase separately folds into one bar across its own tasks): here,
// a real sub-phase always gets its own bar rather than also being
// foldable together with its siblings into one bar — a calendar shows
// literal dates on a grid, and merging unrelated sub-phases' date
// ranges into a single bar read as more confusing than useful for that,
// unlike the Gantt's zoomable timeline where it's a genuine space-saver.
// A phase-less/sub-phase-less job (the common case) still gets exactly
// one collapsible bar per phase, via getPhaseSubUnits()'s synthetic
// single-entry wrap — same as flattenJobs().
export function getHiddenTaskOrders(): Set<number> {
  const hidden = new Set<number>();
  BOARD_COLUMNS.forEach(function (c, i) { if (c.hideFromSchedule) hidden.add(i); });
  return hidden;
}

export interface GanttSegment {
  subPhaseId: string | null;
  subPhaseName: string | null;
  start: Date;
  finish: Date;
}

// Gathers one segment per dated sub-unit of a phase — the sub-unit's own
// min-start/max-finish across its tasks. Shared by both row builders
// below and by a single sub-phase's own condensed row.
export function getPhaseSegments(phase: Phase, hiddenOrders: Set<number>): GanttSegment[] {
  const segments: GanttSegment[] = [];
  getPhaseSubUnits(phase).forEach((subUnit) => {
    const seg = buildSegment(subUnit, hiddenOrders);
    if (seg) segments.push(seg);
  });
  return segments;
}

export function buildSegment(subUnit: SubPhase, hiddenOrders: Set<number>): GanttSegment | null {
  let minStart: Date | null = null;
  let maxFinish: Date | null = null;
  (subUnit.tasks || []).forEach((task) => {
    if (hiddenOrders.has(task.order)) return;
    if (!task.start || !task.finish) return;
    const s = new Date(task.start + 'T00:00:00');
    const f = new Date(task.finish + 'T00:00:00');
    if (isNaN(s.getTime()) || isNaN(f.getTime())) return;
    if (!minStart || s < minStart) minStart = s;
    if (!maxFinish || f > maxFinish) maxFinish = f;
  });
  if (!minStart || !maxFinish) return null;
  return { subPhaseId: subUnit.id, subPhaseName: subUnit.isDefault ? null : subUnit.name, start: minStart!, finish: maxFinish! };
}

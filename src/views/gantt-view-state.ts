// What the Gantt is showing: folding and unfolding phases, and isolating one job
// or one task. Changes the view only, never a task.
import type { Job } from '../core/types';
import { getJobPhases, getPhaseSubUnits } from '../core/models';
import { renderFocusBannerInto } from './gantt-focus-banner';
import { getVisibleJobs } from '../core/jobs';
import { getLinkedReferenceJobs } from '../app/project';
import { isPhaseFinishedOnBoard } from './job-rows';
import { renderGantt } from './gantt';

// ===== GANTT: VIEW-STATE TOGGLES (collapse/expand, job focus) =====
// Sub-phases are keyed by a job+phase+sub-unit composite rather than just
// the sub-unit's own id, because both an unphased job's synthetic default
// phase AND an unsplit phase's synthetic default sub-unit share id:null
// (see getJobPhases()/getPhaseSubUnits()) — without the job/phase prefix,
// expanding one flat job's default bar would collide with every other
// flat job's.
export function getSubUnitKey(job: Job, phaseId: string | null, subPhaseId: string | null): string {
  return job.id + '::' + (phaseId || 'p0') + '::' + (subPhaseId || 's0');
}

// Every phase/sub-phase in Tasks view starts CONDENSED (one bar) instead
// of showing individual tasks — these two track which ones a given user
// has explicitly EXPANDED back open, so that choice survives a reload.
export function toggleTasksPhaseExpanded(phaseId: string | null): void {
  if (tasksExpandedPhaseIds.has(phaseId)) tasksExpandedPhaseIds.delete(phaseId); else tasksExpandedPhaseIds.add(phaseId);
  localStorage.setItem('gantt_tasks_expanded_phases_v1', JSON.stringify(Array.from(tasksExpandedPhaseIds)));
  renderGantt();
}

export function toggleTasksSubPhaseExpanded(key: string): void {
  if (tasksExpandedSubPhaseIds.has(key)) tasksExpandedSubPhaseIds.delete(key); else tasksExpandedSubPhaseIds.add(key);
  localStorage.setItem('gantt_tasks_expanded_subphases_v1', JSON.stringify(Array.from(tasksExpandedSubPhaseIds)));
  renderGantt();
}

// Gantt toolbar's Expand All/Collapse All — bulk versions of the two
// toggles above, over every phase/sub-phase of every job currently in
// view (same job set buildVisibleTaskRows() renders).
function expandAllGantt(): void {
  getVisibleJobs().concat(getLinkedReferenceJobs()).forEach(function(job) {
    getJobPhases(job).forEach(function(phase) {
      const phaseId = phase.id || null;
      tasksExpandedPhaseIds.add(phaseId);
      getPhaseSubUnits(phase).forEach(function(sub) {
        tasksExpandedSubPhaseIds.add(getSubUnitKey(job, phaseId, sub.id || null));
      });
    });
  });
  localStorage.setItem('gantt_tasks_expanded_phases_v1', JSON.stringify(Array.from(tasksExpandedPhaseIds)));
  localStorage.setItem('gantt_tasks_expanded_subphases_v1', JSON.stringify(Array.from(tasksExpandedSubPhaseIds)));
  renderGantt();
}

export function collapseAllGantt(): void {
  tasksExpandedPhaseIds.clear();
  tasksExpandedSubPhaseIds.clear();
  localStorage.setItem('gantt_tasks_expanded_phases_v1', '[]');
  localStorage.setItem('gantt_tasks_expanded_subphases_v1', '[]');
  renderGantt();
}

// Expand All / Collapse All are cleanup tools: after opening and closing
// rows one at a time, one click resets them. The single arrow in the Job
// column header (#ganttBulkToggle, plus a phone-only toolbar copy) shows
// the current mix: ▸ nothing open (click expands everything), ▾ everything
// open, or – a mix (either of those collapses everything). Counts the same
// foldable things the rows' own ▸ arrows toggle, on the rows in view.
function getGanttFoldCounts(): { open: number; total: number } {
  let open = 0, total = 0;
  getVisibleJobs().concat(getLinkedReferenceJobs()).forEach(function (job) {
    if (job.archived) return;
    getJobPhases(job).forEach(function (phase) {
      if (isPhaseFinishedOnBoard(job, phase.id)) return;
      const phaseId = phase.id || null;
      if (phase.subPhases && phase.subPhases.length > 1) {
        total++;
        if (tasksExpandedPhaseIds.has(phaseId)) open++;
      }
      getPhaseSubUnits(phase).forEach(function (sub) {
        total++;
        if (tasksExpandedSubPhaseIds.has(getSubUnitKey(job, phaseId, sub.id || null))) open++;
      });
    });
  });
  return { open: open, total: total };
}

export function toggleGanttBulkFold(): void {
  if (getGanttFoldCounts().open === 0) expandAllGantt(); else collapseAllGantt();
}

// Alt-click on any row's own ▸/▾ arrow does the same for every row, in the
// direction that arrow was about to go (Finder's Option-click).
export function bulkFoldFromRow(wasFolded: boolean): void {
  if (wasFolded) expandAllGantt(); else collapseAllGantt();
}

const BULK_ICON = {
  closed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  open: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>',
  mixed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M7 12h10"/></svg>',
};

export function updateGanttBulkToggle(): void {
  const c = getGanttFoldCounts();
  const state = c.open === 0 ? 'closed' : c.open === c.total ? 'open' : 'mixed';
  const action = state === 'closed' ? 'Expand every job into its tasks' : 'Collapse every job back into one bar';
  const btn = document.getElementById('ganttBulkToggle');
  if (btn) {
    btn.innerHTML = BULK_ICON[state];
    btn.dataset.state = state;
    btn.title = action + ' (or Alt-click any row arrow)';
    btn.setAttribute('aria-label', action);
  }
  const phone = document.getElementById('ganttBulkTogglePhone');
  if (phone) {
    phone.innerHTML = BULK_ICON[state] + (state === 'closed' ? 'Expand all' : 'Collapse all');
    phone.title = action;
  }
}

// Clicking a job's name pill isolates the Gantt to just that job. NOT
// persisted to localStorage — a short-lived "let me focus on this one
// job" tool, reset on every page load and whenever the active project
// changes (see switchProject() in src/app/project.ts). Activating this
// clears ganttFocusedTaskColumnId below — see setGanttTaskFocus()'s own
// comment on why the two stay mutually exclusive.
export function toggleGanttJobFocus(jobId: string): void {
  ganttFocusedJobId = (ganttFocusedJobId === jobId) ? null : jobId;
  if (ganttFocusedJobId) ganttFocusedTaskColumnId = null;
  renderGantt();
}

function clearGanttJobFocus(): void {
  if (!ganttFocusedJobId) return;
  ganttFocusedJobId = null;
  renderGantt();
}

// Mirrors ganttFocusedJobId/toggleGanttJobFocus() above, flipped to the
// other axis: instead of hiding every job but one, this hides every TASK
// but one (by BOARD_COLUMNS entry — see columnId on Task in
// src/core/types.ts) while keeping every job. Same lifecycle as job
// focus — not persisted, reset on reload/project switch (see
// switchProject() in src/app/project.ts).
//
// Kept mutually exclusive with job focus rather than combinable: showing
// "just this job's Framing" and "just Framing, every job" as two
// independently-toggleable filters would need the banner (and the
// toolbar picker) to describe a two-axis state on day one, for a
// combination nobody's asked for yet. Activating one clears the other, so
// exactly one of ganttFocusedJobId/ganttFocusedTaskColumnId is ever set.
function setGanttTaskFocus(columnId: string | null): void {
  ganttFocusedTaskColumnId = columnId;
  if (columnId) ganttFocusedJobId = null;
  renderGantt();
}

// Toggle entry point for clicking a task's name in the left panel (see
// mainLabelClickable in gantt-left-panel.ts) — same click-to-
// toggle-off gesture as toggleGanttJobFocus().
export function toggleGanttTaskFocus(columnId: string): void {
  setGanttTaskFocus(ganttFocusedTaskColumnId === columnId ? null : columnId);
}

function clearGanttTaskFocus(): void {
  if (!ganttFocusedTaskColumnId) return;
  setGanttTaskFocus(null);
}

// Floating chip just above the zoom pill (Tasks view only), shown only
// while a job or task is isolated: "Showing only X · Show all". The
// "click a name to isolate it" tip lives in the Key panel now.
export function syncGanttFocusBanner(): void {
  const el = document.getElementById('ganttJobFocusBanner');
  if (!el) return;
  // The focused job/column could vanish out from under the filter
  // (deleted, no longer a Member, a project switch already cleared
  // ganttFocusedJobId, or it's not in the member currently being
  // previewed; a column stops matching once BOARD_COLUMNS no longer has
  // it, e.g. deleted from Board settings).
  const job = ganttFocusedJobId ? getVisibleJobs().find(function(j) { return j.id === ganttFocusedJobId; }) : null;
  const col = ganttFocusedTaskColumnId ? BOARD_COLUMNS.find(function(c) { return c.id === ganttFocusedTaskColumnId; }) : null;
  renderFocusBannerInto(el, !!(job || col), job ? job.name : null, col ? col.label : null, job ? clearGanttJobFocus : clearGanttTaskFocus);
}

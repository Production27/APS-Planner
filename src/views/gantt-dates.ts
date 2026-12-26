// The date range the Gantt covers, the popover on a date, and the task tooltip.
import type { Job } from '../core/types';
import { getDaysDiff } from '../utils/date';
import { escapeHtml } from '../utils/html';
import { getJobPhases, getPhaseSubUnits } from '../core/models';
import { moveTooltip } from '../utils/ui';
import { taskProgress } from '../app/progress';
import { getVisibleJobs } from '../core/jobs';
import { getHiddenTaskOrders, type GanttTask } from '../core/schedule';
import { getLinkedReferenceJobs } from '../app/project';
import { ARCHIVE_CUTOFF_DAYS } from '../core/constants';
import { getJobDueMarkerTask, isPhaseFinishedOnBoard } from './job-rows';

// ===== GANTT: DATE RANGE, DATE POPOVER, TASK TOOLTIP =====
export function computeDateRange(): void {
  const hiddenOrders = getHiddenTaskOrders();
  let datedTasks: GanttTask[] = [];
  getVisibleJobs().concat(getLinkedReferenceJobs()).forEach(function(job) {
    getJobPhases(job).forEach(function(phase) {
      getPhaseSubUnits(phase).forEach(function(subUnit, subIdx) {
        (subUnit.tasks || []).forEach(function(task: GanttTask) {
          if (hiddenOrders.has(task.order as number)) return;
          if (!task.start || !task.finish) return;
          const s = new Date(task.start + 'T00:00:00');
          const f = new Date(task.finish + 'T00:00:00');
          if (isNaN(s.getTime()) || isNaN(f.getTime())) return;
          datedTasks.push(task);
        });
        // A due date can sit outside every task's date range — without this
        // the marker could fall off the edge of the chart entirely, with no
        // grid to scroll into. Only the FIRST sub-unit's row carries it.
        if (!job.isLinkedReference && subIdx === 0) {
          const dueTask = getJobDueMarkerTask(job, phase.id);
          if (dueTask) datedTasks.push(dueTask as GanttTask);
        }
      });
    });
  });
  // However the task dates work out, always leave room to scroll back at
  // least ARCHIVE_CUTOFF_DAYS — otherwise a project with nothing scheduled
  // that far back leaves no grid to scroll into.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const minPastDate = new Date(today);
  minPastDate.setDate(minPastDate.getDate() - ARCHIVE_CUTOFF_DAYS);

  if (datedTasks.length === 0) {
    // No dated tasks anywhere — give the chart a window around today.
    // Matches the +30 days buffer the dated-tasks branch below gets, so
    // every project behaves the same regardless of whether it has dates
    // set yet.
    startDate = new Date(minPastDate);
    endDate = new Date(today); endDate.setDate(today.getDate() + 30);
    return;
  }
  const starts = datedTasks.map(t => new Date(t.start + 'T00:00:00'));
  const finishes = datedTasks.map(t => new Date(t.finish + 'T00:00:00'));
  startDate = new Date(Math.min.apply(null, starts.map(d => d.getTime())));
  endDate = new Date(Math.max.apply(null, finishes.map(d => d.getTime())));
  startDate.setDate(startDate.getDate() - 3);
  endDate.setDate(endDate.getDate() + 30);
  if (startDate > minPastDate) startDate = minPastDate;
}

export function showDatePopover(e: MouseEvent, date: Date): void {
  const popover = document.getElementById('datePopover')!;
  const dayJobs: { job: Job; task: GanttTask }[] = [];
  getVisibleJobs().forEach(job => {
    if (job.archived) return;
    if (getJobPhases(job).every((p) => isPhaseFinishedOnBoard(job, p.id))) return;
    (job.tasks || []).forEach((task: GanttTask) => {
      const s = new Date(task.start + 'T00:00:00');
      const f = new Date(task.finish + 'T00:00:00');
      if (date >= s && date <= f) dayJobs.push({ job: job, task: task });
    });
  });

  let html = '<h5>' + date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + '</h5>';
  if (dayJobs.length === 0) {
    html += '<div class="dp-row"><span class="dp-label">No jobs</span></div>';
  } else {
    html += '<div class="dp-row"><span class="dp-label">Jobs:</span><span class="dp-value">' + dayJobs.length + '</span></div>';
    dayJobs.slice(0, 5).forEach(jt => {
      html += '<div class="dp-row" style="margin-top: var(--s-1);"><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:' + jt.job.color + ';margin-right: var(--s-1-5);"></span>' + escapeHtml(jt.job.name) + '</div>';
    });
    if (dayJobs.length > 5) html += '<div class="dp-row" style="color:var(--text-light);font-size: var(--t-2xs);">+' + (dayJobs.length - 5) + ' more...</div>';
  }
  popover.innerHTML = html;
  popover.classList.add('show');

  const rect = (e.target as HTMLElement).getBoundingClientRect();
  const timelineBody = document.getElementById('timelineBody')!;
  const parentRect = timelineBody.getBoundingClientRect();
  let left = rect.left - parentRect.left + timelineBody.scrollLeft;
  let top = rect.bottom - parentRect.top + timelineBody.scrollTop + 4;
  popover.style.left = left + 'px';
  popover.style.top = top + 'px';
}

export function hideDatePopover(): void {
  document.getElementById('datePopover')!.classList.remove('show');
}

export function showTooltip(e: MouseEvent, job: Job, task: GanttTask): void {
  const tt = document.getElementById('tooltip')!;
  const s = new Date(task.start + 'T00:00:00');
  const f = new Date(task.finish + 'T00:00:00');
  const dur = getDaysDiff(s, f) + 1;
  let html = '<div class="tt-title">' + escapeHtml(job.name) + '</div>';
  // A job-span bar IS the job/phase, condensed — task.name is just that
  // name again there, so a "Task:" row repeating the title would be
  // redundant.
  if (!task.isJobSpan) {
    html += '<div class="tt-row"><span class="tt-label">Task:</span><span class="tt-value">' + escapeHtml(task.name) + '</span></div>';
  }
  html += '<div class="tt-row"><span class="tt-label">Start:</span><span class="tt-value">' + s.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) + '</span></div>';
  html += '<div class="tt-row"><span class="tt-label">Finish:</span><span class="tt-value">' + f.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}) + '</span></div>';
  html += '<div class="tt-row"><span class="tt-label">Duration:</span><span class="tt-value">' + dur + ' day' + (dur>1?'s':'') + '</span></div>';
  const done = task.isJobSpan ? null : taskProgress(task.id);
  if (done !== null) html += '<div class="tt-row"><span class="tt-label">Done:</span><span class="tt-value">' + done + '%</span></div>';
  if (task.notes) html += '<div class="tt-notes">' + escapeHtml(task.notes as string) + '</div>';
  tt.innerHTML = html;
  tt.classList.add('show');
  moveTooltip(e);
}

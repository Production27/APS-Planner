// Dragging a bar to another day. This is the Calendar code that changes the dates of
// tasks and events.
import type { CalendarEvent } from '../core/types';
import { toIsoDate, getDaysDiff } from '../utils/date';
import { escapeHtml } from '../utils/html';
import { dragDates, applyDueDrag } from './task-drag';
import { findJob } from '../core/models';
import { moveTooltip, showToast, hideTooltip, PHONE_QUERY, isPanelActive } from '../utils/ui';
import { hasMinTier } from '../auth/permissions';
import { renderBoard } from './board';
import { getLinkedReferenceJobs, jumpToLinkedJobReference, saveCalendarEvents, saveJobs } from '../app/project';
import { renderJobList } from './job-list';
import { refreshJobFormIfOpen } from './job-form';
import { DUE_MARKER_TASK_ID, getJobDueMarkerTask, isCalendarJobSpanTaskId } from './job-rows';
import { renderGantt } from './gantt';
import { logActivity } from '../sync/outbound';
import type { CalTask, CalJob, CalDragState } from './calendar-shared';
import { isCalendarEventTaskId, parseCalendarEventTaskId, getCalendarEventOccurrences } from './calendar-events';
import { openEditCalendarEvent, logEvent } from './calendar-event-form';
import { calendarOpenJob } from './calendar-day';
import { takeSwipedTap } from './calendar-swipe';
import { renderCalendar } from './calendar';

// ===== CALENDAR: BAR DRAG-TO-RESCHEDULE =====
// The data-mutating half of the drag/gesture cluster — the purely-visual
// swipe/wheel navigation (initCalendarDragHandlers and friends) is in
// calendar-swipe.ts.

interface CalBarTarget {
  task: CalTask;
  job: CalJob;
  calEventId: string | null;
  calEventSourceDate: string | null;
  phaseId: string | null;
  subPhaseId: string | null;
}

// Resolves a .cal-event-bar element's own dataset back to the job/task
// (or standalone calendar event) it represents. Shared by
// handleCalBarMouseDown below (which uses this to seed a potential drag)
// and handleCalBarKeyDown further down (which uses it to open the exact
// same edit target a click-without-drag would, since Enter/Space never
// goes through a drag at all).
function resolveCalBarTarget(bar: HTMLElement): CalBarTarget | null {
  const jobId = bar.dataset.calJobId!;
  const taskId = bar.dataset.calTaskId!;
  let task: CalTask | undefined;
  let job: CalJob | undefined;
  let calEventId: string | null = null;
  let calEventSourceDate: string | null = null;
  let phaseId: string | null = bar.dataset.calPhaseId || null;
  let subPhaseId: string | null = bar.dataset.calSubPhaseId || null;
  if (taskId === DUE_MARKER_TASK_ID) {
    const jf = findJob(jobId);
    if (!jf) return null;
    job = jf.job;
    const dueTask = getJobDueMarkerTask(job, phaseId);
    if (!dueTask) return null;
    task = dueTask as CalTask;
  } else if (isCalendarEventTaskId(taskId)) {
    const parsed = parseCalendarEventTaskId(taskId);
    const evt = calendarEvents.find((e) => e.id === parsed.eventId);
    if (!evt) return null;
    const occ = getCalendarEventOccurrences(evt, null, null).find((o) => o.sourceDate === parsed.sourceDate);
    if (!occ) return null;
    calEventId = parsed.eventId;
    calEventSourceDate = parsed.sourceDate;
    job = { id: 'calevt-job-' + evt.id, name: evt.title };
    task = { id: taskId, name: evt.title, start: toIsoDate(occ.start), finish: toIsoDate(occ.finish) };
  } else if (isCalendarJobSpanTaskId(taskId)) {
    const jf = findJob(jobId);
    if (!jf) return null;
    job = jf.job;
    task = { id: taskId, name: job.name, start: bar.dataset.calTaskStart, finish: bar.dataset.calTaskFinish, isJobSpan: true };
    if (!task.start || !task.finish) return null;
  }
  if (!task || !job) return null;
  return { task, job, calEventId, calEventSourceDate, phaseId, subPhaseId };
}

export function handleCalBarMouseDown(e: MouseEvent): void {
  const bar = (e.target as Element).closest('.cal-event-bar') as HTMLElement | null;
  if (!bar) return;
  e.preventDefault();
  const jobId = bar.dataset.calJobId!;
  const taskId = bar.dataset.calTaskId!;

  // Read-only: a linked reference job's id only exists in its home
  // project's jobs array, not this one's — findJob() below
  // would find nothing and silently no-op the click. Jump straight to its
  // home project instead of trying to set up a drag for it.
  if (bar.dataset.calLinked === '1') {
    const refJob = getLinkedReferenceJobs().find((j) => j.id === jobId);
    if (refJob) jumpToLinkedJobReference(refJob);
    return;
  }

  const resolved = resolveCalBarTarget(bar);
  if (!resolved) return;
  const { task, job, calEventId, calEventSourceDate, phaseId, subPhaseId } = resolved;

  // Due-marker and calendar-event bars render no drag-zone sub-elements
  // (see renderMonthCalendar/renderWeekCalendar) when they're a single-day
  // marker, so e.target IS the bar and has no data-drag — resolves to
  // 'move'. Multi-day calendar events DO get resize handles like a normal
  // task bar, so this still picks up 'left'/'right' for those.
  const dragType = (e.target as HTMLElement).dataset.drag || 'move';
  const startX = e.clientX;
  const origLeft = parseFloat(bar.style.left);
  const origWidth = parseFloat(bar.style.width);

  const s = new Date(task.start + 'T00:00:00');
  const f = new Date(task.finish + 'T00:00:00');
  const duration = getDaysDiff(s, f) + 1;

  calDragState = {
    jobId, taskId, job, task, bar, dragType, startX, origLeft, origWidth,
    startDateObj: s, finishDateObj: f, duration, phaseId, subPhaseId,
    isCalendarEvent: !!calEventId, calEventId, calEventSourceDate,
    calEventOnce: isOneOffEvent(calendarEvents.find((ev) => ev.id === calEventId)),
    moved: false,
    // Read once here instead of on every mousemove tick (see
    // applyCalBarMouseMove()) — a day cell's width can't change mid-drag,
    // there's nothing to invalidate by caching it up front.
    startY: e.clientY,
    rowTops: Array.from(document.querySelectorAll('.cal-day[data-col="0"]'),
      cell => cell.getBoundingClientRect().top),
    cellWidth: (document.querySelector('.cal-day') as HTMLElement | null)?.offsetWidth || 1,
  };

  if (dragType === 'move') bar.classList.add('cal-dragging');
  else bar.classList.add('cal-resizing');

  document.addEventListener('mousemove', handleCalBarMouseMove);
  document.addEventListener('mouseup', handleCalBarMouseUp);
}

// Keyboard equivalent of a click-without-drag on a bar — dragging itself
// (rescheduling/resizing) stays mouse/touch-only, same scoping as the
// Gantt/Board fixes elsewhere, but every bar can still be opened without
// a mouse. Mirrors handleCalBarMouseUp's own `!moved` branch exactly,
// just without ever setting up calDragState in the first place.
export function handleCalBarKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const bar = (e.target as Element).closest('.cal-event-bar') as HTMLElement | null;
  if (!bar) return;
  e.preventDefault();
  const jobId = bar.dataset.calJobId!;
  const taskId = bar.dataset.calTaskId!;

  if (bar.dataset.calLinked === '1') {
    const refJob = getLinkedReferenceJobs().find((j) => j.id === jobId);
    if (refJob) jumpToLinkedJobReference(refJob);
    return;
  }

  const resolved = resolveCalBarTarget(bar);
  if (!resolved) return;
  if (resolved.calEventId !== null) openEditCalendarEvent(resolved.calEventId, resolved.calEventSourceDate || undefined);
  else calendarOpenJob(jobId, taskId, resolved.phaseId);
}

// rAF-coalesced the same way the Gantt drag handlers are (see
// oncePerFrame()/applyBarMoveMove()) — a raw mousemove can fire far more
// often than this can usefully repaint, and every tick was doing a
// tooltip innerHTML write immediately followed by an offsetWidth/
// offsetHeight read (see moveTooltip()), forcing a synchronous layout
// flush of the bar's own pending style writes on every single event
// instead of once per frame.
let calBarMoveRafPending = false;

let calBarMoveLatestEvent: MouseEvent | null = null;

function handleCalBarMouseMove(e: MouseEvent): void {
  if (!calDragState) return;
  calBarMoveLatestEvent = e;
  if (calBarMoveRafPending) return;
  calBarMoveRafPending = true;
  requestAnimationFrame(function () {
    calBarMoveRafPending = false;
    if (calDragState && calBarMoveLatestEvent) applyCalBarMouseMove(calBarMoveLatestEvent);
    calBarMoveLatestEvent = null;
  });
}

// Month rows can have different heights depending on their event lanes.
function calendarDragOffset(state: CalDragState, e: MouseEvent) {
  const columns = Math.round((e.clientX - state.startX) / state.cellWidth);
  const row = (y: number) => Math.max(0, state.rowTops.filter(top => top <= y).length - 1);
  const from = row(state.startY);
  const to = state.dragType === 'move' ? row(e.clientY) : from;
  return { columns, days: columns + 7 * (to - from), dy: (state.rowTops[to] || 0) - (state.rowTops[from] || 0) };
}

export function applyCalBarMouseMove(e: MouseEvent): void {
  if (!calDragState) return;
  // Below Editor: never let the drag actually move anything (and never set
  // .moved, so a click-drag attempt just resolves as a plain click on
  // mouseup and opens the event read-only, same as any other click).
  // Blocking this in handleCalBarMouseDown instead would also block the
  // click-to-view path that shares the same mousedown handler.
  // A collapsed job-span bar (see buildCalendarJobRows) represents multiple
  // real tasks merged into one — there's no single task to reschedule, so
  // it's read-only the same way, and a click-drag just opens the job.
  if (!hasMinTier('editor') || (calDragState.task && calDragState.task.isJobSpan)) return;
  const { bar, dragType, startX, origLeft, origWidth, duration, startDateObj, finishDateObj, job, cellWidth } = calDragState;
  const deltaX = e.clientX - startX;
  const { columns, days: deltaDays, dy } = calendarDragOffset(calDragState, e);

  if (Math.abs(deltaX) > 3 || dy !== 0) calDragState.moved = true;

  const tt = document.getElementById('tooltip')!;

  if (dragType === 'move') {
    bar.style.left = (origLeft + columns * cellWidth) + 'px';
    bar.style.translate = '0 ' + dy + 'px';
    const newStart = new Date(startDateObj);
    newStart.setDate(newStart.getDate() + deltaDays);
    const newFinish = new Date(newStart);
    newFinish.setDate(newFinish.getDate() + duration - 1);
    tt.innerHTML = '<div class="tt-title">' + escapeHtml(job.name) + '</div>' +
      '<div class="tt-row"><span class="tt-label">Start:</span><span class="tt-value">' + newStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></div>' +
      '<div class="tt-row"><span class="tt-label">Finish:</span><span class="tt-value">' + newFinish.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></div>';
    tt.classList.add('show');
    moveTooltip(e);
  } else if (dragType === 'right') {
    const newDuration = Math.max(1, duration + deltaDays);
    bar.style.width = (origWidth + (newDuration - duration) * cellWidth) + 'px';
    const newFinish = new Date(startDateObj);
    newFinish.setDate(newFinish.getDate() + newDuration - 1);
    tt.innerHTML = '<div class="tt-title">' + escapeHtml(job.name) + '</div>' +
      '<div class="tt-row"><span class="tt-label">Finish:</span><span class="tt-value">' + newFinish.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></div>' +
      '<div class="tt-row"><span class="tt-label">Duration:</span><span class="tt-value">' + newDuration + ' day' + (newDuration > 1 ? 's' : '') + '</span></div>';
    tt.classList.add('show');
    moveTooltip(e);
  } else if (dragType === 'left') {
    const newDuration = Math.max(1, duration - deltaDays);
    const clampedDelta = duration - newDuration;
    bar.style.left = (origLeft + clampedDelta * cellWidth) + 'px';
    bar.style.width = (origWidth - clampedDelta * cellWidth) + 'px';
    const newStart = new Date(finishDateObj);
    newStart.setDate(newStart.getDate() - (newDuration - 1));
    tt.innerHTML = '<div class="tt-title">' + escapeHtml(job.name) + '</div>' +
      '<div class="tt-row"><span class="tt-label">Start:</span><span class="tt-value">' + newStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></div>' +
      '<div class="tt-row"><span class="tt-label">Duration:</span><span class="tt-value">' + newDuration + ' day' + (newDuration > 1 ? 's' : '') + '</span></div>';
    tt.classList.add('show');
    moveTooltip(e);
  }
}

const isOneOffEvent = (evt?: CalendarEvent) => !evt || !evt.repeat || evt.repeat === 'none';

// Moves or resizes the dragged event from where it is now: a teammate may
// have moved, changed or deleted it during the drag.
function applyEventDrag(state: CalDragState, days: number): CalendarEvent | null {
  const evt = calendarEvents.find((ev) => ev.id === state.calEventId);
  if (!evt) {
    showToast('This event was deleted. Nothing changed.', 'error');
    return null;
  }
  const once = isOneOffEvent(evt);
  const all = getCalendarEventOccurrences(evt, null, null);
  const occ = once && state.calEventOnce ? all[0] : all.find((o) => o.sourceDate === state.calEventSourceDate);
  if (!occ) {
    showToast('This event is no longer on that day. Nothing changed.', 'error');
    return null;
  }
  const { start, finish } = dragDates(occ.start, occ.finish, state.dragType, days);
  const duration = getDaysDiff(new Date(start + 'T00:00:00'), new Date(finish + 'T00:00:00')) + 1;
  // A one-off (non-repeating) event just updates directly. A repeating
  // series instead records this as a per-occurrence exception, keyed by the
  // theoretical date it was dragged FROM — the rest of the series is
  // untouched (see getCalendarEventOccurrences).
  if (once) {
    evt.start = start;
    evt.duration = duration;
  } else {
    if (!evt.exceptions) evt.exceptions = {};
    evt.exceptions[occ.sourceDate] = { start, time: evt.time, duration };
  }
  return evt;
}

export function handleCalBarMouseUp(e: MouseEvent): void {
  if (!calDragState) return;
  // A fast drop can beat the last animation frame.
  if (calBarMoveLatestEvent) applyCalBarMouseMove(e);
  calBarMoveLatestEvent = null;
  const { jobId, taskId, job, bar, dragType, moved, isCalendarEvent, calEventId, calEventSourceDate, phaseId } = calDragState;
  document.removeEventListener('mousemove', handleCalBarMouseMove);
  document.removeEventListener('mouseup', handleCalBarMouseUp);
  bar.classList.remove('cal-dragging', 'cal-resizing');
  bar.style.translate = '';
  bar.style.left = calDragState.origLeft + 'px';
  bar.style.width = calDragState.origWidth + 'px';
  hideTooltip();

  const isMobile = window.matchMedia(PHONE_QUERY).matches;

  // A real swipe (see handleCalSwipeEnd in calendar-swipe.ts) already ran
  // on this same gesture's touchend, which always fires before the
  // mousedown/mouseup pair that gets synthesized from a touch — so by the
  // time we're here, it's already decided this was "swipe the month", not
  // "tap this bar", even when the finger started right on top of a bar.
  // Without this, a calendar full of bars would leave nowhere to swipe from.
  if (isMobile && takeSwipedTap()) {
    calDragState = null;
    return;
  }

  // Otherwise, on phones, always treat this as "open", never "reschedule"
  // — regardless of `moved`. A touchscreen tap wobbles more than a mouse
  // click does, and 3px (the threshold that sets `moved`) is well within
  // normal finger imprecision, so without this a slightly-off tap could
  // silently drag a task/event by a day or two instead of opening it.
  // Rescheduling on mobile goes through that same edit modal's date field
  // instead, which is reliable either way.
  if (!moved || isMobile) {
    if (isCalendarEvent) openEditCalendarEvent(calEventId!, calEventSourceDate || undefined);
    else calendarOpenJob(jobId, taskId, phaseId);
    calDragState = null;
    return;
  }

  const { days: deltaDays } = calendarDragOffset(calDragState, e);

  if (isCalendarEvent) {
    if (deltaDays !== 0) {
      const evt = applyEventDrag(calDragState, deltaDays);
      if (evt) {
        saveCalendarEvents();
        logEvent(dragType === 'move' ? 'rescheduled' : 'resized', evt);
        showToast('Event updated', 'success');
      }
    }
    calDragState = null;
    renderCalendar();
    return;
  }

  // Everything else on the calendar is a due marker: a job's own bar is
  // always a whole-span one (buildCalendarJobRows()), which never sets
  // .moved, so it opened the job above.
  if (dragType === 'move' && deltaDays !== 0 && taskId === DUE_MARKER_TASK_ID) {
    if (applyDueDrag(jobId, phaseId, deltaDays)) {
      saveJobs();
      logActivity('rescheduled due date for job "' + job.name + '"');
      if (isPanelActive('gantt')) renderGantt();
      renderJobList();
      if (isPanelActive('board')) renderBoard();
      refreshJobFormIfOpen(jobId);
      showToast('Due date updated', 'success');
    }
  }

  calDragState = null;
  renderCalendar();
}

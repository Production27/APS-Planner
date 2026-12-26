// Dragging on the Gantt: a bar's edge, the divider inside a condensed bar, and a
// whole bar. This is the Gantt code that changes task dates.
import { getDaysDiff, toIsoDate } from '../utils/date';
import { escapeHtml } from '../utils/html';
import { applyTaskDrag, applyDueDrag } from './task-drag';
import { isBusyEditing } from '../sync/connection';
import { findTask, findJob, getJobPhases, getPhaseSubUnits } from '../core/models';
import { moveTooltip, showToast, hideTooltip } from '../utils/ui';
import { hasMinTier } from '../auth/permissions';
import { renderBoard } from './board';
import {
  cascadeShiftLaterTasks, type GanttTask, getSpanSubUnits, getHiddenTaskOrders, parseTaskStart,
  shiftSubUnitDays, keepPhasesInOrder, keepSubPhasesInOrder,
} from '../core/schedule';
import { saveJobs } from '../app/project';
import { renderJobList } from './job-list';
import { refreshJobFormIfOpen } from './job-form';
import { logActivity } from '../sync/outbound';
import type { BarMoveState } from './gantt-shared';
import { GANTT_REORDER_MS } from './gantt-reorder';
import { DUE_MARKER_TASK_ID, getJobDueMarkerTask } from './job-rows';
import { renderGantt } from './gantt';

// ===== The three schedule drags (a bar's edge, a condensed bar's divider, a
// whole bar) share the pieces below; each keeps its own state and feedback. =====

// Runs a drag's update once per animation frame instead of on every raw
// mousemove: each update writes the tooltip and then measures it, which
// forces a layout. flush() runs an update still waiting for its frame, since
// a fast drop can beat the last one.
function oncePerFrame(apply: (e: MouseEvent) => void): { onMove: (e: MouseEvent) => void; flush: () => void } {
  let pending = false;
  let latest: MouseEvent | null = null;
  return {
    onMove(e) {
      latest = e;
      if (pending) return;
      pending = true;
      requestAnimationFrame(function () { pending = false; if (latest) apply(latest); });
    },
    flush() { if (pending && latest) apply(latest); },
  };
}

// The apply functions do nothing once their drag is over (state null).
const barResizeFrames = oncePerFrame(applyBarResizeMove);

const tickResizeFrames = oncePerFrame(applyTickResizeMove);

const barMoveFrames = oncePerFrame(applyBarMoveMove);

function showDragTooltip(e: MouseEvent, title: string, rows: [string, string][]): void {
  const tt = document.getElementById('tooltip')!;
  tt.innerHTML = '<div class="tt-title">' + escapeHtml(title) + '</div>' + rows.map(([label, value]) =>
    '<div class="tt-row"><span class="tt-label">' + label + ':</span><span class="tt-value">' + value + '</span></div>').join('');
  tt.classList.add('show');
  moveTooltip(e);
}

const dragDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

const dragDays = (n: number) => n + ' day' + (n > 1 ? 's' : '');

// The end of a resize that changed the task's length by `delta` days.
function finishTaskResize(jobId: string, taskId: string, side: 'left' | 'right', delta: number): void {
  const task = applyTaskDrag(jobId, taskId, side, side === 'right' ? delta : -delta);
  if (!task) { renderGantt(); return; }
  cascadeShiftLaterTasks(jobId, taskId, side === 'right' ? delta : 0);
  renderGantt();
  // Deferred past the render above — see onBarMoveEnd()'s own comment on
  // why saving/logging/the job list/the toast shouldn't share the same
  // synchronous burst as the reorder the user is actually watching.
  setTimeout(function () {
    saveJobs();
    logActivity('rescheduled task "' + task.name + '"');
    renderJobList();
    refreshJobFormIfOpen(jobId);
    showToast(side === 'right' ? 'Finish date updated' : 'Start date updated', 'success');
  }, 0);
}

// --- Bar edge: drag the right one to change the finish date, the left one
// to change the start date ---
function startBarResize(side: 'left' | 'right', e: MouseEvent, jobId: string, taskId: string, bar: HTMLElement): void {
  e.preventDefault();
  e.stopPropagation();
  if (!hasMinTier('editor')) return;
  const found = findTask(jobId, taskId);
  if (!found) return;
  const task = found.task;
  const s = new Date(task.start + 'T00:00:00');
  const f = new Date(task.finish + 'T00:00:00');
  const initialDuration = getDaysDiff(s, f) + 1;

  barResizeState = {
    side, jobId, taskId, task, bar, startX: e.clientX,
    startDateObj: s, finishDateObj: f, initialDuration, currentDuration: initialDuration,
    origLeftPx: parseFloat(bar.style.left),
  };

  bar.classList.remove('milestone');
  bar.classList.add('resizing');
  document.addEventListener('mousemove', barResizeFrames.onMove);
  document.addEventListener('mouseup', onBarResizeEnd);
}

export function startBarResizeRight(e: MouseEvent, jobId: string, taskId: string, bar: HTMLElement): void { startBarResize('right', e, jobId, taskId, bar); }

export function startBarResizeLeft(e: MouseEvent, jobId: string, taskId: string, bar: HTMLElement): void { startBarResize('left', e, jobId, taskId, bar); }

function applyBarResizeMove(e: MouseEvent): void {
  if (!barResizeState) return;
  const deltaX = e.clientX - barResizeState.startX;
  const rawDeltaDays = Math.round(deltaX / dayWidth);
  const task = barResizeState.task;

  if (barResizeState.side === 'right') {
    const newDuration = Math.max(1, barResizeState.initialDuration + rawDeltaDays);
    barResizeState.currentDuration = newDuration;
    barResizeState.bar.style.width = (newDuration * dayWidth) + 'px';

    const newFinish = new Date(barResizeState.startDateObj);
    newFinish.setDate(newFinish.getDate() + newDuration - 1);

    showDragTooltip(e, task.name, [['Finish', dragDay(newFinish)], ['Duration', dragDays(newDuration)]]);
  } else {
    const newDuration = Math.max(1, barResizeState.initialDuration - rawDeltaDays);
    const clampedDeltaDays = barResizeState.initialDuration - newDuration;
    barResizeState.currentDuration = newDuration;
    barResizeState.bar.style.left = (barResizeState.origLeftPx + clampedDeltaDays * dayWidth) + 'px';
    barResizeState.bar.style.width = (newDuration * dayWidth) + 'px';

    const newStart = new Date(barResizeState.finishDateObj);
    newStart.setDate(newStart.getDate() - (newDuration - 1));

    showDragTooltip(e, task.name, [['Start', dragDay(newStart)], ['Duration', dragDays(newDuration)]]);
  }
}

export function onBarResizeEnd(e: MouseEvent): void {
  if (!barResizeState) return;
  barResizeFrames.flush();
  const { side, jobId, taskId, currentDuration, initialDuration, bar } = barResizeState;
  document.removeEventListener('mousemove', barResizeFrames.onMove);
  document.removeEventListener('mouseup', onBarResizeEnd);
  bar.classList.remove('resizing');
  hideTooltip();

  barResizeState = null;
  if (currentDuration !== initialDuration) finishTaskResize(jobId, taskId, side, currentDuration - initialDuration);
  else renderGantt();
}

// --- Condensed bar: drag a phase-boundary tick to resize the
// task ending there (see the isJobSpan day-sweep in renderGantt(), which
// wires this up on each tick's mousedown). The tick equivalent of
// a bar's right edge (startBarResize() above) — same "drag right to extend, left to
// shorten" semantics and the same cascadeShiftLaterTasks() call to keep
// later tasks in the job at their own duration/gaps — just moving the
// tick element itself for live feedback instead of a bar's width, since
// there's no single bar representing one task in this condensed view.
export function startTickResize(e: MouseEvent, jobId: string, taskId: string, tick: HTMLElement): void {
  e.preventDefault();
  e.stopPropagation();
  if (!hasMinTier('editor')) return;
  const found = findTask(jobId, taskId);
  if (!found) return;
  const task = found.task;
  const s = new Date(task.start + 'T00:00:00');
  const f = new Date(task.finish + 'T00:00:00');
  const initialDuration = getDaysDiff(s, f) + 1;

  tickResizeState = {
    jobId, taskId, task, tick, startX: e.clientX,
    startDateObj: s, origLeftPx: parseFloat(tick.style.left),
    initialDuration, currentDuration: initialDuration,
  };

  tick.classList.add('resizing');
  document.addEventListener('mousemove', tickResizeFrames.onMove);
  document.addEventListener('mouseup', onTickResizeEnd);
}

function applyTickResizeMove(e: MouseEvent): void {
  if (!tickResizeState) return;
  const deltaX = e.clientX - tickResizeState.startX;
  const rawDeltaDays = Math.round(deltaX / dayWidth);
  const newDuration = Math.max(1, tickResizeState.initialDuration + rawDeltaDays);
  tickResizeState.currentDuration = newDuration;
  tickResizeState.tick.style.left =
    (tickResizeState.origLeftPx + (newDuration - tickResizeState.initialDuration) * dayWidth) + 'px';

  const newFinish = new Date(tickResizeState.startDateObj);
  newFinish.setDate(newFinish.getDate() + newDuration - 1);

  showDragTooltip(e, tickResizeState.task.name, [['Finish', dragDay(newFinish)], ['Duration', dragDays(newDuration)]]);
}

export function onTickResizeEnd(e: MouseEvent): void {
  if (!tickResizeState) return;
  tickResizeFrames.flush();
  const { jobId, taskId, currentDuration, initialDuration } = tickResizeState;
  document.removeEventListener('mousemove', tickResizeFrames.onMove);
  document.removeEventListener('mouseup', onTickResizeEnd);
  hideTooltip();

  tickResizeState = null;
  if (currentDuration !== initialDuration) finishTaskResize(jobId, taskId, 'right', currentDuration - initialDuration);
  else renderGantt();
}

// --- Bar body: drag to move the whole task (both dates shift together) ---
// isJobSpan: dragging a condensed phase/sub-phase bar moves every dated
// task in it together (see onBarMoveEnd) rather than one real task, so
// `task` here is a synthetic start/finish spanning all of them, recomputed
// fresh from the job's current tasks (same rule as buildPhaseCollapsedRow()/
// buildSubPhaseRow()).
export function startBarMove(e: MouseEvent, jobId: string, taskId: string, bar: HTMLElement, isJobSpan?: boolean, phaseId?: string | null, subPhaseId?: string | null): void {
  let task: GanttTask | undefined;
  if (isJobSpan) {
    const jf = findJob(jobId);
    if (!jf) return;
    const phase = getJobPhases(jf.job).find((p) => (p.id || null) === (phaseId || null));
    if (!phase) return;
    const spanUnits = getSpanSubUnits(phase, subPhaseId ?? null);
    if (!spanUnits.length) return;
    const hiddenOrders = getHiddenTaskOrders();
    let minStart: Date | null = null;
    let maxFinish: Date | null = null;
    spanUnits.flatMap((u) => u.tasks || []).forEach((t) => {
      if (hiddenOrders.has(t.order as number)) return;
      if (!t.start || !t.finish) return;
      const s = new Date(t.start + 'T00:00:00');
      const f = new Date(t.finish + 'T00:00:00');
      if (isNaN(s.getTime()) || isNaN(f.getTime())) return;
      if (!minStart || s < minStart) minStart = s;
      if (!maxFinish || f > maxFinish) maxFinish = f;
    });
    if (!minStart || !maxFinish) return;
    task = { name: jf.job.name, start: toIsoDate(minStart), finish: toIsoDate(maxFinish) };
  } else if (taskId === DUE_MARKER_TASK_ID) {
    const jf = findJob(jobId);
    if (!jf) return;
    const dueTask = getJobDueMarkerTask(jf.job, phaseId ?? null);
    if (!dueTask) return;
    task = dueTask;
  } else {
    const found = findTask(jobId, taskId);
    if (!found) return;
    task = found.task;
    phaseId = found.phaseId;
    subPhaseId = found.subPhaseId;
  }
  if (!task) return;
  const s = new Date(task.start + 'T00:00:00');
  const f = new Date(task.finish + 'T00:00:00');
  const duration = getDaysDiff(s, f) + 1;

  // A solid piece of a condensed bar only covers the days where its task
  // (or sub-phase) doesn't overlap a neighbour — the overlapped days are
  // drawn as a separate hatch piece. Moving just the solid piece left that
  // hatch behind as a "ghost" of the same task (and moving the whole row
  // with it, as this once did, showed everything else moving when it
  // wouldn't). Instead, stretch the grabbed piece over its task's whole
  // length, dim the rest of the row, and hide the row's outline (it's
  // redrawn around the new dates on drop), so what moves is exactly what
  // will move.
  let preview: BarMoveState['preview'] = null;
  if (bar.dataset.fullLeft && bar.dataset.fullWidth) {
    preview = {
      left: bar.style.left, width: bar.style.width,
      dimmed: Array.from(document.querySelectorAll<HTMLElement>(
        '.job-span-task-tick, .job-span-gap-hash, .job-span-task-hatch, .job-span-task-solid, .job-span-border'
      )).filter((el) => el !== bar && el.dataset.rowKey === bar.dataset.rowKey),
    };
    bar.style.left = bar.dataset.fullLeft + 'px';
    bar.style.width = bar.dataset.fullWidth + 'px';
  }

  barMoveState = {
    jobId, taskId, task, bar, startX: e.clientX,
    startDateObj: s, duration, deltaDays: 0, moved: false, phaseId: phaseId || null, subPhaseId: subPhaseId || null,
    origLeftPx: parseFloat(bar.style.left),
    isJobSpan: !!isJobSpan,
    preview,
    // Queried + filtered ONCE here at drag start instead of on every
    // mousemove tick (see applyBarMoveMove()) — this used to be a
    // whole-document 6-class querySelectorAll + per-element dataset
    // filter running dozens of times a second for the whole duration of
    // a drag. The matching set can't change mid-drag (nothing else
    // touches these overlay elements while a drag is in progress), so
    // there's nothing to invalidate by caching it up front.
    //
    // Matched by rowKey (shared by every piece of one visual row — see
    // ganttRowKey()'s own comment) rather than the (jobId, phaseId,
    // subPhaseId) tuple this used to compare: a phase collapsed into one
    // row that folds several real sub-phases together (isCollapsedRow in
    // renderTimelineBars()) gives its border/label the ROW's own
    // subPhaseId (null, standing for "all of them") but gives each
    // colored day-segment its OWN task's real, specific subPhaseId —
    // genuinely different values for pieces of the exact same row. Matching
    // on that tuple meant grabbing the row's empty background dragged the
    // border/label but left every colored segment behind, while grabbing a
    // segment dragged it (and same-subphase siblings) but left the border
    // behind — a real, visible "duplicate bar" of the row's own outline
    // sitting apart from its own colored segments (Karl's own screenshot).
    // `bar` here is whichever element's own mousedown started this drag
    // (the base bar, or a specific segment), and every piece of this row —
    // border, label, every tick/hash/solid segment regardless of which
    // task or sub-phase it individually represents — already carries this
    // same rowKey, so this reliably grabs the whole row's worth of pieces
    // no matter which one the user actually grabbed.
    jobSpanOverlayEls: isJobSpan && !preview ? Array.from(document.querySelectorAll<HTMLElement>(
      '.job-span-task-tick, .job-span-gap-hash, .job-span-task-hatch, .job-span-task-solid, .job-span-name-wrap, .job-span-border'
    )).filter((tk) => tk.dataset.rowKey === bar.dataset.rowKey)
      .map((tk) => ({ el: tk, origLeft: parseFloat(tk.dataset.origLeft || '0') })) : null,
  };

  document.addEventListener('mousemove', barMoveFrames.onMove);
  document.addEventListener('mouseup', onBarMoveEnd);
}

function applyBarMoveMove(e: MouseEvent): void {
  if (!barMoveState) return;
  // Below Editor: never let the drag actually move anything (and never set
  // .moved, so a click-drag attempt just resolves as a plain click on
  // mouseup and opens the job read-only, same as any other click) — mirrors
  // handleCalBarMouseMove()'s same reasoning for the calendar's bars.
  if (!hasMinTier('editor')) return;
  const deltaX = e.clientX - barMoveState.startX;

  if (Math.abs(deltaX) > 3) {
    barMoveState.moved = true;
    barMoveState.bar.classList.add('moving');
    if (barMoveState.preview) barMoveState.preview.dimmed.forEach((el) => el.classList.add('gantt-drag-dim'));
  }
  if (!barMoveState.moved) return;

  const deltaDays = Math.round(deltaX / dayWidth);
  barMoveState.deltaDays = deltaDays;
  barMoveState.bar.style.left = (barMoveState.origLeftPx + deltaDays * dayWidth) + 'px';

  // Drag the job-span bar's phase-boundary ticks, gap hashing, solid task
  // segments, overlap hatching, name label, and outline along with it so
  // they don't visually detach from the bar mid-drag (they otherwise only
  // catch up once renderGantt() redraws everything on drop). Set (see
  // startBarMove()) once at drag start instead of re-queried here.
  if (barMoveState.isJobSpan && barMoveState.jobSpanOverlayEls) {
    barMoveState.jobSpanOverlayEls.forEach((entry) => {
      entry.el.style.left = (entry.origLeft + deltaDays * dayWidth) + 'px';
    });
  }

  const newStart = new Date(barMoveState.startDateObj);
  newStart.setDate(newStart.getDate() + deltaDays);
  const newFinish = new Date(newStart);
  newFinish.setDate(newFinish.getDate() + barMoveState.duration - 1);

  showDragTooltip(e, barMoveState.task.name, [['Start', dragDay(newStart)], ['Finish', dragDay(newFinish)]]);
}

// By the time the reorder animation is done, someone may be typing in the job
// form or dragging again: leave the redraw to the usual catch-up then.
function refreshAfterReorder(jobId: string, board?: boolean): void {
  if (isBusyEditing()) { pendingRemoteRefresh = true; return; }
  renderJobList();
  if (board) renderBoard();
  refreshJobFormIfOpen(jobId);
}

export function onBarMoveEnd(e: MouseEvent): void {
  if (!barMoveState) return;
  barMoveFrames.flush();
  const { taskId, deltaDays, moved, bar, jobId, isJobSpan, phaseId, subPhaseId } = barMoveState;
  document.removeEventListener('mousemove', barMoveFrames.onMove);
  document.removeEventListener('mouseup', onBarMoveEnd);
  bar.classList.remove('moving');
  hideTooltip();
  // Undo the drag preview before any re-render — Preact only rewrites a
  // style it thinks changed, so a stretched width left on an element that
  // survives the render (e.g. a drag that ended back where it started)
  // would otherwise stick.
  const preview = barMoveState.preview;
  if (preview) {
    bar.style.left = preview.left;
    bar.style.width = preview.width;
    preview.dimmed.forEach((el) => el.classList.remove('gantt-drag-dim'));
  }

  if (isJobSpan) {
    if (moved && deltaDays !== 0) {
      const jf = findJob(jobId);
      const phase = jf && getJobPhases(jf.job).find((p) => (p.id || null) === (phaseId || null));
      const spanUnits = phase ? getSpanSubUnits(phase, subPhaseId) : [];
      const subUnit = spanUnits.length === 1 ? spanUnits[0] : null;
      if (jf && phase && spanUnits.some((u) => (u.tasks || []).some((t) => parseTaskStart(t) !== null))) {
        spanUnits.forEach((u) => shiftSubUnitDays(u, deltaDays));
        // One sub-phase moved on its own: keep the phase's other
        // sub-phases in order around it. The whole phase moving together
        // (a collapsed phase bar, or an unsplit phase's only bar) can't put
        // its own sub-phases out of order. Either way, the job's phases
        // are then kept in order (see keepPhasesInOrder()).
        if (subUnit && spanUnits.length < getPhaseSubUnits(phase).length) {
          keepSubPhasesInOrder(phase, subUnit);
        }
        keepPhasesInOrder(jf.job, phase);
        bar.dataset.dragged = 'true';
        barMoveState = null;
        renderGantt();
        // Deferred past the render above (see this function's own opening
        // comment on why) — saving, activity-log, job-list and the toast
        // are all real work a busy real project makes slow (see
        // saveActiveProject()'s localStorage write), but none of it is what the user actually just let go of
        // the mouse to see. Running it in the very same synchronous burst
        // as the reorder itself made the animation wait behind it for a
        // frame the user was already staring at, which read as the bar
        // freezing for a beat right as it was meant to start moving.
        setTimeout(function () {
          saveJobs();
          logActivity('moved job "' + jf.job.name + '"' + (phase.isDefault ? '' : ' phase "' + phase.name + '"') + (!subUnit || subUnit.isDefault ? '' : ' sub-phase "' + subUnit.name + '"'));
          showToast('Job dates updated', 'success');
        }, 0);
        // renderJobList()/refreshJobFormIfOpen() rebuild real DOM (the
        // whole sidebar list, potentially the open job form) — on a busy
        // real project (measured: 150+ jobs) that's tens of ms of main-
        // thread work, landing well inside the still-playing reorder
        // animation's ~1.1s window (see GANTT_REORDER_MS) once the
        // setTimeout above fires. The animation's own per-frame writes
        // are cheap and keep up fine on their own, but they still share
        // the SAME main thread — a render that expensive blocks whichever
        // frame it lands on, and since each frame's position is computed
        // from real elapsed time (not a frame counter), the bar visibly
        // freezes for that block, then snaps ahead to catch up the moment
        // it's released (Karl's own description: "jumps past the other
        // bar, then freezes, then resumes where it should have been").
        // Neither of these two is time-sensitive the way saveJobs() above
        // is, so pushing them past the animation's own end avoids the
        // collision entirely instead of just racing it.
        setTimeout(function () { refreshAfterReorder(jobId); }, GANTT_REORDER_MS);
        return;
      }
      showToast(spanUnits.length ? 'These tasks no longer have dates. Nothing changed.' : 'This job or phase was deleted. Nothing changed.', 'error');
      bar.dataset.dragged = 'true';
    } else {
      bar.dataset.dragged = 'false';
    }
    barMoveState = null;
    renderGantt();
    return;
  }

  if (moved && deltaDays !== 0 && taskId === DUE_MARKER_TASK_ID) {
    if (applyDueDrag(jobId, phaseId, deltaDays)) {
      bar.dataset.dragged = 'true';
      barMoveState = null;
      renderGantt();
      // See the isJobSpan branch above for why this is deferred rather
      // than run before the render the user is actually watching.
      setTimeout(function () {
        saveJobs();
        const jf = findJob(jobId);
        logActivity('rescheduled due date for job "' + (jf ? jf.job.name : '') + '"');
        showToast('Due date updated', 'success');
      }, 0);
      // See the isJobSpan branch above's own comment on why these three
      // (each a real DOM rebuild, not free on a busy project) wait until
      // the reorder animation is done rather than fight it for the main
      // thread mid-flight.
      // The Board too: card.due drives its "overdue" badge.
      setTimeout(function () { refreshAfterReorder(jobId, true); }, GANTT_REORDER_MS);
      return;
    }
    bar.dataset.dragged = 'true';
  } else if (moved && deltaDays !== 0) {
    const task = applyTaskDrag(jobId, taskId, 'move', deltaDays);
    if (!task) {
      bar.dataset.dragged = 'true';
      barMoveState = null;
      renderGantt();
      return;
    }
    // Keep the rest of the job's schedule in order — see
    // cascadeShiftLaterTasks() for the later/earlier rules.
    cascadeShiftLaterTasks(jobId, taskId, deltaDays);
    bar.dataset.dragged = 'true';
    barMoveState = null;
    renderGantt();
    // See the isJobSpan branch above for why this is deferred.
    setTimeout(function () {
      saveJobs();
      logActivity('moved task "' + task.name + '"');
      showToast('Task dates updated', 'success');
    }, 0);
    // See the isJobSpan branch above's own comment on why these wait
    // until the reorder animation is done.
    setTimeout(function () { refreshAfterReorder(jobId); }, GANTT_REORDER_MS);
    return;
  } else {
    bar.dataset.dragged = 'false';
  }

  barMoveState = null;
  renderGantt();
}

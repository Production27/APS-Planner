// The Gantt's left panel: one row per visible row, with its dates, task and job.
import type { Job, Task } from '../core/types';
import { formatDate, todayIso } from '../utils/date';
import { JOB_NAME_CONTRAST, tintedTextColor, boardColumnColors, softChip } from '../utils/color';
import { getJobPhases, getPhaseSubUnits, getPhaseCard } from '../core/models';
import { type TaskRowProps, type TaskRowPillProps, renderTaskRowsInto } from './gantt-task-row';
import { type RowBgEntry, renderRowBgInto } from './gantt-grid-decor';
import { taskProgress, stagePct, cardProgress, designPct } from '../app/progress';
import { isTaskFinished } from '../core/jobs';
import { jumpToLinkedJobReference } from '../app/project';
import { editJob } from './job-form';
import { ganttRowKey, GANTT_ROW_H } from './gantt-shared';
import {
  toggleGanttJobFocus, toggleGanttTaskFocus, bulkFoldFromRow, toggleTasksPhaseExpanded, getSubUnitKey,
  toggleTasksSubPhaseExpanded,
} from './gantt-view-state';
import type { GanttRow } from './gantt-rows';

// The left-panel Job column's job-name/phase/sub-phase labels have no
// background chip either, same treatment as the on-bar tags in gantt-bars.ts — but
// unlike a bar (whose fill is the job's own softened color, theme-
// independent), a row sits on the app's plain card background, which
// genuinely differs between light and dark mode (see index.html's --card
// under :root vs body.dark-mode). Toggling dark mode doesn't re-render an
// already-open Gantt, so a single computed-at-render-time color can't
// track that — instead this computes BOTH exact answers up front and
// hands them to TaskRowPill/TaskRow (gantt-task-row.tsx) as inline
// `--*-color-light`/`--*-color-dark` custom properties, letting a plain
// `body.dark-mode` CSS rule pick the right one instantly on toggle, no
// re-render needed.
function rowLabelColors(color: string): { light: string; dark: string } {
  // A row's real background isn't a flat color even within one theme —
  // .left-panel is translucent (a gradient in dark mode) over whatever
  // sits behind it, alternating rows tint slightly, and hover recolors it
  // again — so these reference colors are deliberately conservative
  // (already-composited estimates, not exact), checked against
  // JOB_NAME_CONTRAST (WCAG AA).
  return { light: tintedTextColor(color, '#f7f8fb', JOB_NAME_CONTRAST), dark: tintedTextColor(color, '#242732', JOB_NAME_CONTRAST) };
}

// See this function's own visibleRowIdx — barVisibleIdx in
// renderTimelineBars() (gantt-bars.ts) MUST stay in lockstep with it for the same
// reason: both loops walk the identical visibleRows array,
// unconditionally, once — that's the only reason a left-panel row's
// Y-position and its timeline bar's Y-position (computed from two
// separately-incrementing counters) stay aligned. If either loop ever
// gains a mid-loop skip/continue, the other must get the same one.
// Merged Date column — one "Mar 3–7" string instead of separate Start/
// Finish columns. Drops the year unconditionally (unlike the old per-
// column format, which always showed it) since there's no room for it
// twice in one narrow column; the row's own title attribute and the task
// editor both still carry the full dates including year.
function formatMergedDateRange(startIso: string | undefined, finishIso: string | undefined, hasDates: boolean): string {
  if (!hasDates || !startIso || !finishIso) return '—';
  const s = new Date(startIso + 'T00:00:00'), f = new Date(finishIso + 'T00:00:00');
  const sMonth = formatDate(s, { month: 'short' });
  if (startIso === finishIso) return sMonth + ' ' + s.getDate();
  const fMonth = formatDate(f, { month: 'short' });
  if (sMonth === fMonth && s.getFullYear() === f.getFullYear()) return sMonth + ' ' + s.getDate() + '–' + f.getDate();
  return sMonth + ' ' + s.getDate() + ' – ' + fMonth + ' ' + f.getDate();
}

// The new Task column's answer for a folded/merged row, which spans many
// real tasks at once: which one is "current" right now. Priority — a task
// whose start..finish window covers today; else the soonest upcoming one;
// else the most recently finished one; else just the first dated task —
// so the column always shows *something* rather than sitting blank. ISO
// date strings compare correctly as plain strings, no Date parsing needed.
function findCurrentTask(tasks: Task[]): Task | null {
  const dated = tasks.filter((t) => t.start && t.finish && !isNaN(new Date(t.start + 'T00:00:00').getTime()) && !isNaN(new Date(t.finish + 'T00:00:00').getTime()));
  if (!dated.length) return null;
  const today = todayIso();
  const covering = dated.filter((t) => t.start! <= today && today <= t.finish!);
  if (covering.length) return covering.slice().sort((a, b) => (a.order || 0) - (b.order || 0))[0];
  const upcoming = dated.filter((t) => t.start! > today).sort((a, b) => (a.start! < b.start! ? -1 : a.start! > b.start! ? 1 : 0));
  if (upcoming.length) return upcoming[0];
  const past = dated.filter((t) => t.finish! < today).sort((a, b) => (a.finish! > b.finish! ? -1 : a.finish! < b.finish! ? 1 : 0));
  if (past.length) return past[0];
  return dated[0];
}

// All the real tasks a folded/merged row's date-range summarizes — every
// task in the phase (phaseMerged row) or just the one sub-phase
// (subMerged row) — for findCurrentTask() above to pick from. Walks the
// job's real phase/sub-phase structure via getJobPhases()/
// getPhaseSubUnits() rather than trusting the pseudo-row's own fields,
// since a merged row's `task` is a synthetic span, not a real task.
function getTasksForMergedRow(job: Job, phaseId: string | null | undefined, subPhaseId: string | null | undefined, wholePhase: boolean): Task[] {
  const phase = getJobPhases(job).find((p) => (p.id || null) === (phaseId || null));
  if (!phase) return [];
  if (wholePhase) return getPhaseSubUnits(phase).reduce((acc: Task[], su) => acc.concat(su.tasks || []), []);
  const subUnit = getPhaseSubUnits(phase).find((su) => (su.id || null) === (subPhaseId || null));
  return subUnit ? (subUnit.tasks || []) : [];
}

// Which task a folded/merged row's job is actually in right now: the task
// matching its board card's current column, which (unlike findCurrentTask()'s
// date-only guess) also covers a card sitting in a hideFromSchedule board
// (Bid/Invoiced-style — no dates, no Gantt bar, but still the job's real
// stage). Null when there's no card here (a linked reference job's card
// lives in its own project) or no task matches the column, so the caller
// falls back to findCurrentTask().
function findTaskForCardColumn(job: Job, phaseId: string | null | undefined, tasks: Task[]): Task | null {
  if (job.isLinkedReference) return null;
  const card = getPhaseCard(job, phaseId);
  if (!card || !card.column) return null;
  return tasks.find((t) => t.columnId === card.column) || null;
}

// A task pill's colors. A real task mirrors its Board column, so its pill
// is that column exactly as the Board shows it: the same fill and the same
// title color (boardColumnColors() — Karl, 2026-09-30: not a softened
// version). Due markers and colorless tasks get a soft chip of the job's
// color instead (softChip()).
function taskPillColors(task: { [key: string]: any }, jobColor: string): { background: string; color: string | undefined } {
  const own = task.color as string | undefined;
  if (own && !task.isDueMarker) { const cc = boardColumnColors(own); return { background: cc.background, color: cc.title }; }
  return softChip(own || jobColor);
}

export function renderLeftPanelRows(visibleRows: GanttRow[], rowBgLayer: HTMLElement, gridWidth: number, leftBody: HTMLElement, gridHeightPx: number): void {
  const rowProps: TaskRowProps[] = [];
  // Zebra-stripe backgrounds — Preact-rendered too now (see
  // gantt-grid-decor.tsx), but deliberately keyed by POSITION there, not
  // by the row's own identity the way the row/bar above it are: this is
  // pure decoration, full page width, a full 40px row tall, and solidly
  // opaque, so if it were reused/animated by row identity a multi-row
  // reorder would show two of these bands sliding across the same
  // stretch of screen at once — an obvious gray "ghost" bar (a real,
  // reported bug — see tests/gantt-rowbg-no-ghost.spec.js). A positional
  // key means each slot just gets restyled in place, never moved.
  const rowBgEntries: RowBgEntry[] = [];
  let visibleRowIdx = 0;
  visibleRows.forEach(function (entry) {
    const job = entry.job, task = entry.task, phaseId = entry.phaseId, phaseName = entry.phaseName, subPhaseId = entry.subPhaseId, subPhaseName = entry.subPhaseName;
    const rowKey = ganttRowKey(job.id, task.id, phaseId, subPhaseId);

    rowBgEntries.push({ top: visibleRowIdx * GANTT_ROW_H });

    const hasDates = !!(task.start && task.finish && !isNaN(new Date(task.start + 'T00:00:00').getTime()) && !isNaN(new Date(task.finish + 'T00:00:00').getTime()));
    const dateStr = formatMergedDateRange(task.start, task.finish, hasDates);

    // The main label is always the job's own name now, on every row
    // regardless of fold state — a stable anchor since rows from
    // different jobs interleave by date (Tasks view sorts purely by
    // start date, not grouped by job/phase). Clicking it isolates the
    // Gantt to just this job (see ganttFocusedJobId/toggleGanttJobFocus()
    // above) — same feature the old separate job pill used to carry.
    const linkGlyph = job.isLinkedReference ? '🔗 ' : '';
    const mainLabel = linkGlyph + job.name + (job.isLinkedReference ? ' (' + (job.linkedFromProjectName || '') + ')' : '');
    const mainLabelColors = rowLabelColors(job.color || '#999');

    const isFocusedJob = ganttFocusedJobId === job.id;

    // Clicking a real (non-job-span, non-due-marker) task's own name
    // isolates the Gantt to just that BOARD_COLUMNS stage across every
    // job — see toggleGanttTaskFocus() in gantt-view-state.ts. A
    // job-span/due-marker task never carries a columnId (see GanttTask's
    // own comment), so this only ever lights up on a real leaf task row.
    const isFocusableTask = !task.isJobSpan && !task.isDueMarker && !!task.columnId;
    const isTaskFocused = isFocusableTask && ganttFocusedTaskColumnId === task.columnId;

    const pills: TaskRowPillProps[] = [];
    let taskPill: TaskRowPillProps | null = null;
    // The thin line under the Task tag (app/progress.ts): how far the stage in the tag is.
    let taskPct: number | null = null;

    const jobColor = job.color || '#999';
    const jobLabelColors = mainLabelColors;
    // The Task column, between Date and Job: a pill for a real leaf
    // row's own task (clickable — same board-column-focus feature as
    // above). On a folded/merged row there's no single task anymore, so
    // it points at whichever one is "current" right now instead — see
    // findCurrentTask()'s own comment for the priority order — still
    // clickable, isolating by THAT task's own board-column stage.
    // Colored by the task's OWN color (softened, same treatment a
    // regular task bar's fill already gets — see the 'plain' entries
    // push below), falling back to the job's color only when the task
    // has none of its own — unlike every other pill here, which is
    // always the job's color, since this one identifies a task, not a
    // fold level.
    if (!task.isJobSpan) {
      const focusTitle = isFocusableTask ? (isTaskFocused ? 'Click to show every task again' : 'Click to show only ' + task.name + '\'s column — every job') : task.name;
      taskPill = {
        label: (task.isDueMarker ? '🚩 ' : '') + task.name,
        title: focusTitle,
        ...taskPillColors(task, jobColor),
        focused: isTaskFocused,
        onClick: isFocusableTask ? (e) => { e.stopPropagation(); toggleGanttTaskFocus(task.columnId as string); } : undefined,
      };
      // a stage's own row: its number, until it is done and its dates are behind it
      const own = task.isDueMarker || job.isLinkedReference ? null : taskProgress(task.id);
      taskPct = own !== null && own >= 100 && !!task.finish && task.finish < todayIso() ? null : own;
    } else {
      const wholePhase = !!(task.isJobSpan && entry.collapsedSegments);
      const mergedTasks = getTasksForMergedRow(job, phaseId, subPhaseId, wholePhase);
      const current = findTaskForCardColumn(job, phaseId, mergedTasks) || findCurrentTask(mergedTasks);
      // a job's row: the number of the stage it is in now (Cut or Panel), nothing once it has moved on
      if (current && !job.isLinkedReference) {
        taskPct = stagePct(cardProgress(job.id, phaseId, wholePhase ? null : subPhaseId), current.name);
        // Design: the share of its checklist that is ticked, while the job's card sits in Design
        if (taskPct === null) taskPct = designPct(getPhaseCard(job, phaseId), BOARD_COLUMNS.find((c) => c.id === current.columnId));
      }
      if (current && current.columnId) {
        const currentFocused = ganttFocusedTaskColumnId === current.columnId;
        // A task whose board is hidden from the schedule never gets a
        // Gantt row, so isolating by it would just empty the chart —
        // still shown as the current task, just not clickable.
        const currentHidden = BOARD_COLUMNS.some((c) => c.id === current.columnId && c.hideFromSchedule);
        taskPill = {
          label: current.name,
          title: currentHidden
            ? current.name + ' — currently in progress (hidden from the schedule)'
            : (currentFocused ? 'Click to show every task again' : 'Click to show only ' + current.name + '\'s column — every job') + ' — currently in progress',
          ...taskPillColors(current, jobColor),
          focused: currentFocused,
          onClick: currentHidden ? undefined : (e) => { e.stopPropagation(); toggleGanttTaskFocus(current.columnId as string); },
        };
      } else if (current) {
        // A real task, but not tied to any BOARD_COLUMNS stage — show
        // it, just not clickable (nothing for toggleGanttTaskFocus() to
        // isolate by).
        taskPill = { label: current.name, title: current.name, ...taskPillColors(current, jobColor) };
      }
    }
    // Only offered when the phase actually has 2+ real sub-phases —
    // folds/unfolds just THIS phase (tasksExpandedPhaseIds), independent
    // of the sub-phase pill below. phaseName !== null (rather than just
    // truthy) so an unnamed-but-real phase still gets this pill; null
    // specifically means "no real phase here at all" (the synthetic
    // default from getJobPhases()).
    if (entry.collapsible && phaseName !== null) {
      const phaseFolded = !tasksExpandedPhaseIds.has(phaseId || '');
      pills.push({
        chevron: phaseFolded ? '▸' : '▾',
        label: phaseName || '',
        title: phaseFolded ? 'Click to expand sub-phases' : 'Click to collapse sub-phases into one bar',
        colorLight: jobLabelColors.light,
        colorDark: jobLabelColors.dark,
        onClick: (e) => { e.stopPropagation(); if (e.altKey) bulkFoldFromRow(phaseFolded); else toggleTasksPhaseExpanded(phaseId); },
      });
    }
    // Not shown on a whole-phase-collapsed row (task.isJobSpan with
    // collapsedSegments) — that row already stands for every sub-phase
    // at once, so there's no single sub-phase context left to fold.
    if (!(task.isJobSpan && entry.collapsedSegments)) {
      const subKey = getSubUnitKey(job, phaseId, subPhaseId);
      const subFolded = !tasksExpandedSubPhaseIds.has(subKey);
      const subLabel = subPhaseName || (entry.collapsible ? '' : phaseName) || '';
      pills.push({
        chevron: subFolded ? '▸' : '▾',
        label: subLabel,
        title: (subFolded ? 'Click to expand into individual tasks' : 'Click to collapse into a single bar') + (subLabel ? ' — ' + subLabel : ''),
        colorLight: jobLabelColors.light,
        colorDark: jobLabelColors.dark,
        onClick: (e) => { e.stopPropagation(); if (e.altKey) bulkFoldFromRow(subFolded); else toggleTasksSubPhaseExpanded(subKey); },
      });
    }

    const title = (job.isLinkedReference ? 'Linked from ' + job.linkedFromProjectName + ' — read-only, click to open there — ' : '') + job.name + (phaseName ? ' — ' + phaseName : '') + (subPhaseName ? ' — ' + subPhaseName : '');
    const openRow = () => { if (job.isLinkedReference) jumpToLinkedJobReference(job); else editJob(job.id, phaseId, subPhaseId); };

    // Same flat (unpadded) alignment as `bg` above — see its own comment
    // on why this needs its own suffixed key rather than the plain
    // `rowKey` the timeline side uses.
    rowProps.push({
      rowKey: rowKey + '::flat',
      jobId: job.id,
      taskId: task.id || '',
      className: 'task-row' + (task.isDueMarker ? ' due-marker-row' : '') + (job.archived ? ' archived' : '') + (isTaskFinished(job, task) ? ' finished' : '') + (job.isLinkedReference ? ' linked-ref' : ''),
      title,
      dateStr,
      taskPill,
      mainLabel,
      taskPct,
      mainLabelColorLight: mainLabelColors.light,
      mainLabelColorDark: mainLabelColors.dark,
      mainLabelClickable: true,
      mainLabelFocused: isFocusedJob,
      onMainLabelClick: () => toggleGanttJobFocus(job.id),
      hasNote: !!task.notes,
      pills,
      onOpen: openRow,
    });

    visibleRowIdx++;
  });

  // leftBody's own scrollable height is just its stacked .task-row
  // children (visibleRows.length * GANTT_ROW_H) — shorter than
  // .timeline-grid's height (gridHeightPx, from buildRowModel()), which pads in
  // GANTT_EXTRA_ROWS_BELOW of empty space below the last row. Without
  // matching that here, leftBody hits its own scroll limit first while
  // timelineBody (synced 1:1 by scrollTop, see setupScrollSync()) can
  // keep going those extra rows further — the two panels desync and
  // job rows stop lining up with their Gantt bars. A trailing spacer
  // the same size as that padding keeps both panels' max scrollTop
  // identical — rendered as the last item in the Preact tree below
  // rather than appended imperatively after it, since Preact owns every
  // child of #leftBody now (see renderTaskRowsInto()'s own comment).
  const spacerHeight = Math.max(0, gridHeightPx - visibleRows.length * GANTT_ROW_H);
  renderTaskRowsInto(leftBody, rowProps, spacerHeight, GANTT_ROW_H);
  // The row lines carry on below the last job to the bottom of the grid,
  // matching the left panel's filler rows. Whole rows only: a partial one
  // would stick out past the grid and lengthen the scroll.
  for (let i = visibleRows.length; (i + 1) * GANTT_ROW_H <= gridHeightPx; i++) rowBgEntries.push({ top: i * GANTT_ROW_H });
  renderRowBgInto(rowBgLayer, rowBgEntries, gridWidth);
}

// The bars on the Gantt's timeline.
import type { Job, Task } from '../core/types';
import { getDaysDiff, formatDate, toIsoDate } from '../utils/date';
import { tintedTextColor, ganttPastel, ganttPastelHex } from '../utils/color';
import { getJobPhases, getPhaseSubUnits } from '../core/models';
import {
  type BarTagData, renderTimelineBarsInto, type TaskBarEntryProps, type JobSpanDueData, type JobSpanTickData,
  type JobSpanSegmentData,
} from './gantt-task-bar';
import { hideTooltip, moveTooltip } from '../utils/ui';
import { isTaskFinished } from '../core/jobs';
import type { GanttTask } from '../core/schedule';
import { jumpToLinkedJobReference } from '../app/project';
import { editJob } from './job-form';
import { type JobBarMapEntry, ganttRowKey, GANTT_ROW_H, GANTT_BAR_PAD } from './gantt-shared';
import { startBarResizeLeft, startBarMove, startTickResize, startBarResizeRight } from './gantt-drag';
import {
  bulkFoldFromRow, toggleTasksPhaseExpanded, getSubUnitKey, toggleTasksSubPhaseExpanded, toggleGanttJobFocus,
} from './gantt-view-state';
import { showTooltip } from './gantt-dates';
import { type GanttRow, groupDaysByCoverage } from './gantt-rows';
import { DUE_MARKER_TASK_ID, getJobDueMarkerTask } from './job-rows';

// A .task-bar-job-tag has no background chip of its own anymore — just
// plain text in a contrast-adjusted variant of `color` (darkened/lightened
// as needed, never snapped to a flat white/black — see tintedTextColor())
// sitting directly on the bar underneath it. That bar's own fill is always
// `color` run through ganttPastel() (see the various `background:
// ganttPastel(...)` bar/segment fills below), so approximating against
// that same softened tone here keeps the tag readable against its real
// background without needing to thread the exact segment color through.
function barTagTextColor(color: string): string {
  return tintedTextColor(color, ganttPastelHex(color));
}

// Builds the phase-fold and/or sub-phase-fold tag(s) shown on a Tasks-view
// Gantt bar, as plain data for BarTag (see gantt-task-bar.tsx) to render.
// Returns 0-2 of them. `excludeSubTag` is set for a row that already
// represents a WHOLE folded phase (no single sub-unit context to toggle).
function buildPhaseSubTagsData(job: Job, phaseId: string | null, phaseName: string | null, subPhaseId: string | null, subPhaseName: string | null, phaseFoldable: boolean, excludeSubTag: boolean): BarTagData[] {
  const tags: BarTagData[] = [];
  const tagColor = barTagTextColor(job.color || '#999');
  function makeTag(folded: boolean, label: string, foldedTitle: string, unfoldedTitle: string, onClick: () => void): BarTagData {
    return {
      chevron: folded ? '▸' : '▾',
      label,
      title: (folded ? foldedTitle : unfoldedTitle) + (label ? ' — ' + label : ''),
      color: tagColor,
      focused: false,
      onClick: function (e?: MouseEvent) { if (e && e.altKey) bulkFoldFromRow(folded); else onClick(); },
    };
  }
  if (phaseFoldable && phaseName !== null) {
    tags.push(makeTag(!tasksExpandedPhaseIds.has(phaseId as string), phaseName,
      'Click to expand sub-phases', 'Click to collapse sub-phases into one bar',
      function() { toggleTasksPhaseExpanded(phaseId); }));
  }
  if (!excludeSubTag) {
    const subKey = getSubUnitKey(job, phaseId, subPhaseId);
    tags.push(makeTag(!tasksExpandedSubPhaseIds.has(subKey), subPhaseName || phaseName || '',
      'Click to expand into individual tasks', 'Click to collapse into a single bar',
      function() { toggleTasksSubPhaseExpanded(subKey); }));
  }
  return tags;
}

// See renderLeftPanelRows()'s comment on visibleRowIdx — barVisibleIdx
// here must stay in exact lockstep with it for the same reason.
//
// Mutates the jobBarMap parameter in place (pushes an entry per job) —
// this is the one phase whose real output isn't a return value.
// buildRowModel() creates it, this function fills it, and
// drawConnectorLines() reads the same object afterward.
export function renderTimelineBars(visibleRows: GanttRow[], barsLayer: HTMLElement, jobBarMap: Record<string, JobBarMapEntry[]>): void {
  // Builds one big props array (mirroring the original imperative build
  // exactly — same variable names/math/comments where they still apply)
  // and hands it to Preact in a single renderTimelineBarsInto() call. See
  // gantt-task-bar.tsx's own header comment for why this container (and
  // ALL its live-drag/reorder-animation interactions) is safe to convert
  // wholesale: both existing systems match elements by CSS class + data-*
  // attributes (never DOM node identity), and no render — Preact or
  // otherwise — ever runs while a drag/resize gesture is in progress
  // (isBusyEditing() in src/sync/connection.ts), so Preact's diff never
  // has a chance to fight a gesture's direct style.left/width mutations.
  const entries: TaskBarEntryProps[] = [];
  let barVisibleIdx = 0;
  visibleRows.forEach(function (entry) {
    const job = entry.job, task = entry.task, phaseId = entry.phaseId, phaseName = entry.phaseName, subPhaseId = entry.subPhaseId, subPhaseName = entry.subPhaseName;
    const phaseLabel = subPhaseName ? (subPhaseName + (phaseName ? ' (' + phaseName + ')' : '')) : phaseName;
    const hasDates = !!(task.start && task.finish);
    const s = hasDates ? new Date(task.start + 'T00:00:00') : null;
    const f = hasDates ? new Date(task.finish + 'T00:00:00') : null;
    const validDates = hasDates && s && f && !isNaN(s.getTime()) && !isNaN(f.getTime());

    // Tasks without dates still occupy a row (drawn above in the left
    // panel) but get no bar in the timeline grid — nothing to position.
    if (validDates && s && f) {
      const startIdx = getDaysDiff(startDate, s);
      const duration = getDaysDiff(s, f) + 1;
      // Screen-reader name for the bar (A5) — the visible name tag is a
      // separate element, so the focusable bar itself was otherwise nameless.
      const fmtDay = (d: Date) => formatDate(d, { month: 'short', day: 'numeric' });
      const barAriaLabel = [job.name, phaseLabel, task.isJobSpan ? null : task.name].filter(Boolean).join(', ') +
        ': ' + fmtDay(s) + (duration > 1 ? ' to ' + fmtDay(f) : '') + (job.isLinkedReference ? ' (linked from another project, read-only)' : '');
      // Stable identity across a re-render (Preact reuses a node whose
      // `key` matches — see gantt-task-row.tsx's own note on why that's
      // safe here too) so animateReorderedBars() can tell "this is the
      // same row, just moved" from "this is a different row that happens
      // to land at the same top" — see its own comment for why that
      // distinction matters. Applied to EVERY element this row draws, not
      // just `bar` itself — a job-span row's actual VISIBLE content (the
      // border outline, the job-name label, the due marker, the day-by-day
      // segments below) are all separate elements layered over `bar`,
      // which is left transparent and only exists as a fallback drag/click
      // target (see its own comment) — AND renderLeftPanelRows() builds
      // its own separate .task-row for this exact same row in the sidebar,
      // which needs the identical key (see ganttRowKey()) so it animates
      // in step too, instead of snapping while the timeline side glides
      // (Karl's own report: "phases moving independently of the individual
      // job bars").
      const rowKey = ganttRowKey(job.id, task.id, phaseId, subPhaseId);
      const left = startIdx * dayWidth;
      const width = duration * dayWidth;
      const top = barVisibleIdx * GANTT_ROW_H + GANTT_BAR_PAD;

      // Captured at mount/update time (fires synchronously during
      // Preact's own render() call, always before any later user
      // interaction) so the plain-bar branch's resize handles — which
      // listen on their OWN element, a child of `bar` — can still target
      // `bar` itself via startBarResizeLeft/Right, exactly like the old
      // `bar` closure variable did. jobBarMap needs the same node for
      // drawConnectorLines()/redrawConnectorLinesLive() to measure at any
      // time, not just mid-gesture, so it's populated here too.
      let barNode: HTMLDivElement | null = null;
      const barRef = (el: HTMLDivElement | null) => {
        barNode = el;
        if (!el) return;
        if (!jobBarMap[job.id]) jobBarMap[job.id] = [];
        jobBarMap[job.id].push({ left, width, top, bar: el, jobColor: job.color });
      };

      if (task.isJobSpan) {
        // The phase/sub-phase fold toggles are their own
        // separate tags (see buildPhaseSubTagsData() above) instead of
        // folding them into this job tag, so the job tag itself is a pure
        // label there — matches the left-panel pill split (see
        // renderLeftPanelRows() in gantt-left-panel.ts).
        const isFocusedJob = ganttFocusedJobId === job.id;
        // The on-bar name tag gets the same click-to-focus as the left-panel
        // name — its
        // onClick (see BarTag in gantt-task-bar.tsx) wires the
        // stopPropagation + 'collapsible' class together so it toggles
        // instead of also starting a whole-bar drag or falling through to
        // editJob.
        const jobTag: BarTagData = {
          label: (job.isLinkedReference ? '🔗 ' : '') + job.name,
          title: (isFocusedJob ? 'Click to show every job again — ' : 'Click to show only this job — ') +
            job.name + (phaseName ? ' — ' + phaseName : '') + (subPhaseName ? ' — ' + subPhaseName : ''),
          color: barTagTextColor(job.color || '#999'),
          focused: isFocusedJob,
          onClick: () => toggleGanttJobFocus(job.id),
        };
        const subTags: BarTagData[] = buildPhaseSubTagsData(job, phaseId, phaseName, subPhaseId, subPhaseName, entry.collapsible, !!entry.collapsedSegments);

        // Due date marker: its own little flagged circle (same look as a
        // Tasks-view due-marker bar), connected back to the condensed span
        // by a line in the bar's own color — unless the span's own finish
        // already reaches the due date, in which case there's nothing to
        // bridge and the circle just sits on top of the bar instead (see
        // the z-index on .job-span-due-marker). Deliberately left out of
        // the whole-job-move drag-along list (unlike the ticks/segments) —
        // moving the scheduled tasks doesn't move the deadline itself,
        // only re-render() catching up on drop should change how far apart
        // they are. It's independently draggable on its own via
        // startBarMove()'s existing DUE_MARKER_TASK_ID handling, same as
        // the Tasks-view due marker. Only drawn on the FIRST sub-unit's bar
        // (there's no per-sub-phase card to carry a second due date) — same
        // gating as flattenJobs()/buildVisibleTaskRows().
        // phaseId is always the row's real phase — even when collapsed, the
        // collapsed row still belongs to one specific phase (unlike the
        // sub-phases it folds together). A collapsed row's own subPhaseId
        // is null (it stands for all of them at once), which the due
        // marker treats the same as "the first sub-unit" since the card —
        // and its due date — is per-phase either way.
        const parentPhaseForDue = getJobPhases(job).find(function (p) { return (p.id || null) === (phaseId || null); });
        const isFirstSubUnit = entry.collapsedSegments ? true : (!parentPhaseForDue || (getPhaseSubUnits(parentPhaseForDue)[0].id || null) === (subPhaseId || null));
        const dueTask = isFirstSubUnit ? getJobDueMarkerTask(job, phaseId) : null;
        let due: JobSpanDueData | undefined;
        if (dueTask && dueTask.start) {
          const dueDate = new Date(dueTask.start + 'T00:00:00');
          const dueIdx = getDaysDiff(startDate, dueDate);
          const barEndIdx = startIdx + duration - 1;
          const dueLeft = dueIdx * dayWidth;
          const markerColor = (task.color as string | undefined) || '#e53935';

          let lineLeft: number | null = null, lineWidth = 0;
          if (dueIdx > barEndIdx) {
            lineLeft = (barEndIdx + 1) * dayWidth;
            lineWidth = dueLeft - lineLeft;
          } else if (dueIdx < startIdx) {
            lineLeft = dueLeft + 18;
            lineWidth = (startIdx * dayWidth) - lineLeft;
          }

          // Read-only, same as the span's own bar/border above — a linked
          // reference job's real data lives in its home project, so this
          // must jump there (like the bar) instead of calling editJob()
          // straight against job.id, which belongs to the OTHER project's
          // jobs array and would just silently no-op here. No mousedown/
          // startBarMove wiring either — dragging isn't offered for a
          // linked reference's bar, so its due marker shouldn't be
          // draggable on its own either.
          due = {
            left: dueLeft, top,
            background: markerColor,
            title: dueTask.name + ': ' + formatDate(dueDate, { month: 'short', day: 'numeric', year: 'numeric' }),
            onMouseEnter: (e: MouseEvent) => showTooltip(e, job, dueTask),
            onMouseLeave: hideTooltip,
            onMouseMove: moveTooltip,
            onMouseDown: job.isLinkedReference ? undefined : ((e: MouseEvent) => startBarMove(e, job.id, DUE_MARKER_TASK_ID, e.currentTarget as HTMLElement, false, phaseId)),
            onClick: job.isLinkedReference
              ? (() => jumpToLinkedJobReference(job))
              : ((e: MouseEvent | KeyboardEvent) => {
                  const el = e.currentTarget as HTMLElement;
                  if (el.dataset.dragged === 'true') { el.dataset.dragged = 'false'; return; }
                  editJob(job.id, phaseId);
                }),
            line: (lineLeft !== null && lineWidth > 0)
              ? { left: lineLeft, width: lineWidth, top: (barVisibleIdx * GANTT_ROW_H + Math.round(GANTT_ROW_H / 2) - 1), background: markerColor }
              : undefined,
          };
        }

        // The condensed bar is one solid span, but the
        // real tasks inside it usually run back-to-back rather than as a
        // single block. Walk it day by day and group consecutive days that
        // have the exact same set of covering tasks into one segment: a
        // day covered by one task is drawn solid in that task's own color
        // and is individually grabbable to move just that task (leaving
        // the rest of the job alone), a day covered by two or more
        // overlapping tasks gets a hard hatch alternating between their
        // colors (click-through to the whole-job drag, since there's no
        // single task to target), and a day covered by none is left blank.
        // Ticks still mark each task's finish date (except the last, which
        // already coincides with the bar's own right edge) so phase
        // boundaries stay visible even between two same-colored/adjacent
        // tasks.
        // Skipped entirely for a linked reference — there's no single task
        // to individually grab/resize on a read-only bar, so the day-by-day
        // breakdown below (only useful for picking out one draggable task
        // segment from another) has nothing to offer; the plain outline+
        // label built above is enough.
        const ticks: JobSpanTickData[] = [];
        const segments: JobSpanSegmentData[] = [];
        if (!job.isLinkedReference) {
          // A collapsed row (see buildPhaseCollapsedRow)
          // still belongs to one specific phase — phaseId stays the row's
          // real phase either way — it just has no single sub-unit to read
          // tasks from (it spans every sub-phase of that phase). Build one
          // synthetic "task" per sub-phase segment instead, each covering
          // that sub-phase's own date range in the job's own color
          // (per-task coloring doesn't generalize once the same task types
          // repeat across sub-phases). Everything below (ticks, solid/hash/
          // hatch grouping) is identical either way; only which list feeds
          // it, and how a solid segment's drag/click is wired, differs.
          const isCollapsedRow = !!entry.collapsedSegments;
          const jobEndIdx = startIdx + duration - 1;
          let datedTasks: { t: GanttTask; sIdx: number; eIdx: number }[];
          if (isCollapsedRow && entry.collapsedSegments) {
            datedTasks = entry.collapsedSegments.map(function (seg) {
              return {
                t: {
                  id: 'subphaseseg|' + (seg.subPhaseId || ''),
                  name: seg.subPhaseName || '', color: job.color, notes: '',
                  start: toIsoDate(seg.start), finish: toIsoDate(seg.finish),
                  subPhaseId: seg.subPhaseId,
                },
                sIdx: getDaysDiff(startDate, seg.start), eIdx: getDaysDiff(startDate, seg.finish),
              };
            });
          } else {
            const spanPhase = getJobPhases(job).find(function (p) { return (p.id || null) === (phaseId || null); });
            const spanUnit = spanPhase && getPhaseSubUnits(spanPhase).find(function (s) { return (s.id || null) === (subPhaseId || null); });
            datedTasks = ((spanUnit && spanUnit.tasks) || []).map(function (t) {
              if (!t.start || !t.finish) return null;
              const ts = new Date(t.start + 'T00:00:00'), tf = new Date(t.finish + 'T00:00:00');
              if (isNaN(ts.getTime()) || isNaN(tf.getTime())) return null;
              return { t: t, sIdx: getDaysDiff(startDate, ts), eIdx: getDaysDiff(startDate, tf) };
            }).filter((x): x is { t: Task; sIdx: number; eIdx: number } => x !== null);
          }

          const seenIdx: Record<number, boolean> = {};
          datedTasks.forEach(function (dt) {
            if (dt.eIdx >= jobEndIdx || seenIdx[dt.eIdx]) return;
            seenIdx[dt.eIdx] = true;
            const tickLeft = (dt.eIdx + 1) * dayWidth;
            // A sub-phase boundary (collapsed row) has no single task to
            // resize — moving it would mean shifting every task in that
            // sub-phase, which is what dragging the solid segment itself
            // already does. Static divider only; a real task's tick still
            // resizes as before.
            ticks.push({
              domKey: rowKey + '::tick::' + dt.t.id,
              jobId: job.id, phaseId: phaseId || '',
              subPhaseId: isCollapsedRow ? ((dt.t.subPhaseId as string | undefined) || '') : (subPhaseId || ''),
              taskId: dt.t.id!, rowKey, origLeft: tickLeft, left: tickLeft, top,
              title: isCollapsedRow ? (dt.t.name + ' ends') : (dt.t.name + ' — drag to change finish date'),
              cursorDefault: isCollapsedRow,
              onMouseDown: isCollapsedRow ? undefined : ((e: MouseEvent) => startTickResize(e, job.id, dt.t.id!, e.currentTarget as HTMLElement)),
            });
          });

          // Keyed by task id (not color) so two different same-colored
          // tasks never get merged into one segment — each solid segment
          // needs to map to exactly one real task to be individually
          // draggable.
          groupDaysByCoverage(datedTasks, startIdx, duration).forEach(function ({ from, to, covering }) {
            const segLeft = (startIdx + from) * dayWidth;
            const segWidth = (to - from + 1) * dayWidth;

            if (covering.length === 0) {
              segments.push({
                domKey: rowKey + '::hash::' + segLeft, kind: 'hash',
                jobId: job.id, phaseId: phaseId || '', subPhaseId: isCollapsedRow ? '' : (subPhaseId || ''),
                rowKey, origLeft: segLeft, left: segLeft, width: segWidth, top,
                title: 'No task scheduled here',
              });
            } else if (covering.length === 1) {
              // Unambiguously one task's (or, collapsed, one sub-phase's)
              // own stretch — grabbable to move just that task/sub-phase,
              // same as an individual bar in Tasks view. Overlap (below)
              // stays click-through since there's no single one to target
              // there; it falls through to the whole-job drag on `bar`.
              const dt = covering[0];
              segments.push({
                domKey: rowKey + '::solid::' + segLeft, kind: 'solid',
                jobId: job.id, phaseId: phaseId || '',
                subPhaseId: isCollapsedRow ? ((dt.t.subPhaseId as string | undefined) || '') : (subPhaseId || ''),
                rowKey, origLeft: segLeft, left: segLeft, width: segWidth, top,
                fullLeft: dt.sIdx * dayWidth, fullWidth: (dt.eIdx - dt.sIdx + 1) * dayWidth,
                title: dt.t.name,
                background: ganttPastel((dt.t.color as string | undefined) || job.color || '#3949ab'),
                onMouseEnter: (e: MouseEvent) => showTooltip(e, job, dt.t),
                onMouseLeave: hideTooltip,
                onMouseMove: moveTooltip,
                onMouseDown: isCollapsedRow
                  ? ((e: MouseEvent) => startBarMove(e, job.id, dt.t.id!, e.currentTarget as HTMLElement, true, phaseId, dt.t.subPhaseId as string | null))
                  : ((e: MouseEvent) => startBarMove(e, job.id, dt.t.id!, e.currentTarget as HTMLElement)),
                onOpen: (e: MouseEvent | KeyboardEvent) => {
                  const el = e.currentTarget as HTMLElement;
                  if (el.dataset.dragged === 'true') { el.dataset.dragged = 'false'; return; }
                  if (isCollapsedRow) editJob(job.id, phaseId, dt.t.subPhaseId as string | null);
                  else editJob(job.id, phaseId, subPhaseId);
                },
              });
            } else {
              let background: string, title: string;
              if (isCollapsedRow) {
                // Every sub-phase segment already shares the same job
                // color, so a normal same-color-dedup hatch would render
                // as a flat fill indistinguishable from a solid segment.
                // Alternate the job color with a darker shade of itself
                // instead, so an overlap still reads as a hatch.
                const base = ganttPastel(job.color || '#3949ab');
                const dark = ganttPastel(job.color || '#3949ab', true);
                background = 'repeating-linear-gradient(45deg, ' + base + ' 0px, ' + base + ' 6px, ' + dark + ' 6px, ' + dark + ' 12px)';
                title = 'Overlapping sub-phases: ' + covering.map(function (dt) { return dt.t.name; }).join(', ');
              } else {
                const uniqColors = Array.from(new Set(covering.map(function (dt) { return ganttPastel((dt.t.color as string | undefined) || job.color || '#3949ab'); })));
                const stripe = 6;
                const stops: string[] = [];
                uniqColors.forEach(function (c, idx) {
                  stops.push(c + ' ' + (idx * stripe) + 'px');
                  stops.push(c + ' ' + ((idx + 1) * stripe) + 'px');
                });
                background = 'repeating-linear-gradient(45deg, ' + stops.join(', ') + ')';
                title = 'Overlapping tasks';
              }
              segments.push({
                domKey: rowKey + '::hatch::' + segLeft, kind: 'hatch',
                jobId: job.id, phaseId: phaseId || '', subPhaseId: isCollapsedRow ? '' : (subPhaseId || ''),
                rowKey, origLeft: segLeft, left: segLeft, width: segWidth, top,
                title, background,
              });
            }
          });
        }

        entries.push({
          kind: 'jobspan',
          ariaLabel: barAriaLabel,
          rowKey, jobId: job.id, phaseId: phaseId || '', subPhaseId: subPhaseId || '',
          linkedRef: !!job.isLinkedReference,
          finished: isTaskFinished(job, task),
          milestone: duration === 1,
          left, width, top,
          labelWrap: { jobTag, subTags },
          borderColor: job.color || '#3949ab',
          due,
          // Condensed 'jobs'/'leads' bar: left transparent — a solid fill
          // here would otherwise show through in gap stretches, which are
          // meant to look empty. `bar` itself stays in the DOM purely so a
          // grab anywhere that isn't one of the individually-colored task
          // segments (i.e. a gap, or an overlap hatch) still moves the
          // whole job — all the color comes from the outline and the
          // individual day-segments above. Dragging it moves every one of
          // the sub-unit's real tasks by the same number of days (see the
          // isJobSpan branch in onBarMoveEnd), keeping the whole schedule
          // connected. No resize handles — there's no single task to
          // stretch.
          onOpen: (e: MouseEvent | KeyboardEvent) => {
            const el = e.currentTarget as HTMLElement;
            if (el.dataset.dragged === 'true') { el.dataset.dragged = 'false'; return; }
            if (job.isLinkedReference) jumpToLinkedJobReference(job); else editJob(job.id, phaseId, subPhaseId);
          },
          onMouseEnter: (e: MouseEvent) => showTooltip(e, job, task),
          onMouseLeave: hideTooltip,
          onMouseMove: moveTooltip,
          onMouseDown: job.isLinkedReference ? undefined : ((e: MouseEvent) => startBarMove(e, job.id, task.id!, e.currentTarget as HTMLElement, true, phaseId, subPhaseId)),
          barRef,
          ticks, segments,
        });
      } else {
        // Same job-color outline as a condensed bar, so which
        // job a task belongs to is visible at a glance without needing the
        // job-name tag below. Due markers keep their own white/red ring
        // instead — that's a distinct "this is a due date" signal, not a
        // job identity one. Left at full saturation (unsoftened) so it
        // still reads as a crisp edge against the softened fill.
        const isFocusedJob = ganttFocusedJobId === job.id;
        let jobTag: BarTagData | undefined;
        let subTags: BarTagData[] | undefined;
        if (duration !== 1) {
          // Clicking it isolates the Gantt to just this job (see
          // ganttFocusedJobId/toggleGanttJobFocus()) — the phase/sub-phase
          // fold toggles are separate tags appended below, matching the
          // left-panel pill split.
          jobTag = {
            label: (job.isLinkedReference ? '🔗 ' : '') + job.name,
            title: (isFocusedJob ? 'Click to show every job again — ' : 'Click to show only this job — ') + job.name + (phaseName ? ' — ' + phaseName : '') + (subPhaseName ? ' — ' + subPhaseName : ''),
            color: barTagTextColor(job.color || '#999'),
            focused: isFocusedJob,
            onClick: () => toggleGanttJobFocus(job.id),
          };
          subTags = buildPhaseSubTagsData(job, phaseId, phaseName, subPhaseId, subPhaseName, entry.collapsible, false);
        }

        // Read-only: a linked reference job's bar is never draggable/
        // resizable — its real data lives in, and can only be edited from,
        // its home project (see the "Interactivity" decision in the plan).
        // A due date is a single point in time, not a range — only "move"
        // makes sense, so it gets no resize handles.
        entries.push({
          kind: 'plain',
          ariaLabel: barAriaLabel,
          rowKey,
          className: 'task-bar' + (isTaskFinished(job, task) ? ' finished' : '') + (task.isDueMarker ? ' due-marker-bar' : '') + (duration === 1 ? ' milestone' : '') + (job.isLinkedReference ? ' linked-ref' : ''),
          left, width, top,
          background: task.isDueMarker ? undefined : ganttPastel((task.color as string | undefined) || job.color),
          border: task.isDueMarker ? undefined : ('2px solid ' + (job.color || '#3949ab')),
          isFlag: !!task.isDueMarker,
          jobTag, subTags,
          onMouseEnter: (e: MouseEvent) => showTooltip(e, job, task),
          onMouseLeave: hideTooltip,
          onMouseMove: moveTooltip,
          onOpen: (e: MouseEvent | KeyboardEvent) => {
            const el = e.currentTarget as HTMLElement;
            if (el.dataset.dragged === 'true') { el.dataset.dragged = 'false'; return; }
            if (job.isLinkedReference) jumpToLinkedJobReference(job); else editJob(job.id, phaseId, subPhaseId);
          },
          onMouseDown: job.isLinkedReference ? undefined : ((e: MouseEvent) => startBarMove(e, job.id, task.id!, e.currentTarget as HTMLElement)),
          resizeHandles: (!job.isLinkedReference && !task.isDueMarker) ? {
            onLeftDown: (e: MouseEvent) => startBarResizeLeft(e, job.id, task.id!, barNode!),
            onRightDown: (e: MouseEvent) => startBarResizeRight(e, job.id, task.id!, barNode!),
          } : undefined,
          barRef,
        });
      }
    }

    barVisibleIdx++;
  });

  renderTimelineBarsInto(barsLayer, entries);
}

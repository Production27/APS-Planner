// What one bar in the month or week view shows. calendar-bar.tsx draws it.
import { formatTimeLabel } from '../utils/date';
import { ganttPastel, ganttPastelHex, darkenColor, softChip } from '../utils/color';
import type { CalBarProps, CalBarContent, CalBarSegmentBlock } from './calendar-bar';
import { isDarkColor } from './board-column-settings';
import { isTaskFinished } from '../core/jobs';
import { CAL_BAR_H } from '../core/constants';
import type { CalSeg } from './calendar-shared';

// ===== CALENDAR: RENDER ENGINE (month/week/day grids) =====

// What one calendar bar shows, for the
// Calendar tab's .cal-bars-layer (see renderMonthCalendar()/
// renderWeekCalendar() in calendar-month-week.ts): a stable, persistent
// container Preact can diff against across renders — see
// getOrCreateCalBarsLayer()'s own comment for why that fix was needed,
// and calendar-bar.tsx's own header comment for why event delegation
// means this piece needed no handler-rewiring at all.
export function buildCalBarProps(seg: CalSeg, left: number, top: number, width: number): CalBarProps {
  const job = seg.job;
  const task = seg.task;
  const isDue = !!task.isDueMarker;
  const isCalEvt = !!task.isCalendarEvent;
  const isTimedCalEvt = isCalEvt && !!task.time;
  const isJobSpan = !!task.isJobSpan;
  const classes = ['cal-event-bar'];
  if (isDue) classes.push('due-marker');
  if (isCalEvt) classes.push('calendar-event-bar');
  if (isTimedCalEvt) classes.push('timed-style');
  if (job.isLinkedReference) classes.push('linked-ref');
  classes.push(seg.isTrueStart ? 'cap-start' : 'cont-start');
  classes.push(seg.isTrueEnd ? 'cap-end' : 'cont-end');
  if (isTaskFinished(job, task)) classes.push('finished');

  const barColor = task.color || job.color || '#3949ab';
  const showJobBorder = !isDue && !isCalEvt;
  function segmentFill(colors: string[], taskCount: number): string {
    if (taskCount <= 1) return ganttPastel(colors[0]);
    if (colors.length > 1) return 'repeating-linear-gradient(45deg, ' + colors.map(function (c: string, idx: number) { const sc = ganttPastel(c); return sc + ' ' + (idx * 6) + 'px, ' + sc + ' ' + ((idx + 1) * 6) + 'px'; }).join(', ') + ')';
    const base = ganttPastel(colors[0]);
    const dark = ganttPastel(colors[0], true);
    return 'repeating-linear-gradient(45deg, ' + base + ' 0px, ' + base + ' 6px, ' + dark + ' 6px, ' + dark + ' 12px)';
  }
  const clusterSegs = isJobSpan ? task.clusterSegments : null;
  const isMultiSegmentCluster = !!(clusterSegs && clusterSegs.length > 1);
  let fillColor: string;
  if (clusterSegs && clusterSegs.length === 1) {
    fillColor = segmentFill(clusterSegs[0].colors, clusterSegs[0].taskCount);
  } else if (isMultiSegmentCluster && clusterSegs) {
    fillColor = segmentFill(clusterSegs[0].colors, clusterSegs[0].taskCount);
  } else {
    fillColor = isDue ? barColor : ganttPastel(barColor);
  }
  const contrastColor = clusterSegs && clusterSegs.length ? ganttPastelHex(clusterSegs[0].colors[0]) : (isDue ? barColor : ganttPastelHex(barColor));
  const textColor = isDarkColor(contrastColor) ? '#fff' : darkenColor(contrastColor, 0.6);

  // Read-only: no drag handles for a linked reference (its real data
  // lives in, and can only be edited from, its home project) or a
  // collapsed span (see isJobSpan above). Clicking either still works —
  // handleCalBarMouseDown routes a linked reference to
  // jumpToLinkedJobReference(), and a span to calendarOpenJob() via its
  // own isCalendarJobSpanTaskId() branch.
  const dragHandles = !(isDue || job.isLinkedReference || isJobSpan);

  let content: CalBarContent;
  if (isDue) {
    content = { kind: 'flag', timeLabel: null, linkGlyph: false, text: '', tagLabel: null, tagBackground: '' };
  } else if (isTimedCalEvt) {
    content = { kind: 'timed', timeLabel: formatTimeLabel(task.time) || null, linkGlyph: false, text: task.name, tagLabel: null, tagBackground: '' };
  } else {
    const linkGlyph = !!job.isLinkedReference;
    // A span's task.name is already "Job — Phase — SubPhase" (see
    // buildCalendarJobRows()) — the usual job-name tag alongside it would
    // just repeat that.
    const tagLabel = isCalEvt ? formatTimeLabel(task.time) : '';
    content = { kind: 'plain', timeLabel: null, linkGlyph: isJobSpan && linkGlyph, text: task.name, tagLabel: tagLabel || null, tagBackground: softChip(job.color).background };
  }

  // A cluster with more than one internal segment (a hand-off between two
  // tasks, or an overlap sitting inside an otherwise-solo run) still
  // renders as ONE bordered bar (see isMultiSegmentCluster above) — but
  // paints each of its own segments as its own colored block inside that
  // one bar, so a hand-off between different-colored tasks still shows
  // both colors instead of flattening to the first segment's fill.
  // Position is in the bar's content-box coordinate space (a
  // position:absolute child's containing block, per spec, is the padding
  // box — padding doesn't shift it, but the 2px border does, hence only
  // subtracting the border below). seg.spanWindowOffset (set by
  // renderMonthCalendar/renderWeekCalendar) accounts for a cluster bar
  // that's only a clamped slice of a multi-week range.
  const segments: CalBarSegmentBlock[] = [];
  if (isMultiSegmentCluster && clusterSegs) {
    const windowOffset = seg.spanWindowOffset || 0;
    const windowDays = Math.max(1, (seg.colEnd - seg.colStart) + 1);
    const borderW = 2; // matches the bar's own border: 2px, see showJobBorder above
    const perDayPx = Math.max(0, width - borderW * 2) / windowDays;
    clusterSegs.forEach(function (s, i) {
      const clipStart = Math.max(0, s.startOffset - windowOffset);
      const clipEnd = Math.min(windowDays - 1, s.endOffset - windowOffset);
      if (clipEnd < clipStart) return;
      segments.push({
        key: String(i),
        left: clipStart * perDayPx,
        width: (clipEnd - clipStart + 1) * perDayPx,
        background: segmentFill(s.colors, s.taskCount),
      });
    });
  }

  return {
    barKey: job.id + '::' + task.id + '::' + (seg.phaseId || '') + '::' + (seg.subPhaseId || '') + '::' + top + '::' + left,
    className: classes.join(' '),
    left, top, width, height: CAL_BAR_H,
    dotColor: isTimedCalEvt ? barColor : null,
    background: isTimedCalEvt ? null : fillColor,
    color: isTimedCalEvt ? null : textColor,
    border: (!isTimedCalEvt && showJobBorder) ? ('2px ' + (job.isLinkedReference ? 'dashed' : 'solid') + ' ' + (job.color || '#3949ab')) : null,
    title: task.name + (isCalEvt || isJobSpan ? '' : ' — ' + job.name + (seg.phaseName ? ' — ' + seg.phaseName : '') + (seg.subPhaseName ? ' — ' + seg.subPhaseName : '')) + (job.isLinkedReference ? ' (linked, read-only — click to open in ' + (job.linkedFromProjectName || 'its project') + ')' : ''),
    jobId: job.id,
    taskId: task.id,
    phaseId: seg.phaseId || '',
    subPhaseId: seg.subPhaseId || '',
    linked: !!job.isLinkedReference,
    segStart: seg.isTrueStart,
    segEnd: seg.isTrueEnd,
    taskStart: task.start || '',
    taskFinish: task.finish || '',
    dragHandles,
    segments,
    content,
  };
}

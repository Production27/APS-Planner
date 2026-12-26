// Sizes, shared variables and types that several of the Gantt files use.
// Nothing here draws or changes anything.
import type { GanttTask } from '../core/schedule';

// Ambient globals this file shares verbatim with other src/ files
// (BOARD_COLUMNS etc.) are declared once in src/shared-globals.d.ts, not
// repeated here.
declare global {
  // eslint-disable-next-line no-var
  var dayWidth: number;
  // eslint-disable-next-line no-var
  var barResizeState: BarResizeState | null;
  // eslint-disable-next-line no-var
  var tickResizeState: TickResizeState | null;
  // eslint-disable-next-line no-var
  var barMoveState: BarMoveState | null;
  // A phase's own id can be null (an unphased job's synthetic default
  // phase — see getJobPhases()), so this has to accept null keys too.
  // eslint-disable-next-line no-var
  var tasksExpandedPhaseIds: Set<string | null>;
  // eslint-disable-next-line no-var
  var tasksExpandedSubPhaseIds: Set<string>;
  // eslint-disable-next-line no-var
  var ganttFocusedJobId: string | null;
  // eslint-disable-next-line no-var
  var ganttFocusedTaskColumnId: string | null;
  // eslint-disable-next-line no-var
  var startDate: Date;
  // eslint-disable-next-line no-var
  var endDate: Date;
  // eslint-disable-next-line no-var
  var ganttFirstRender: boolean;
}

// Gantt row/bar sizing — threaded through renderGantt(), the drag/resize
// handlers, and the SVG connector lines between split job-span segments.
// The matching CSS (.task-row, .task-bar,
// .row-bg, .job-span-*) is hand-kept in sync with these since plain CSS
// can't reference JS constants — search for GANTT_ROW_H/GANTT_BAR_H in a
// comment there if these ever change again.
export const GANTT_ROW_H = 40;

export const GANTT_BAR_H = 26;

export const GANTT_BAR_PAD = (GANTT_ROW_H - GANTT_BAR_H) / 2;

interface BarResizeState {
  side: 'left' | 'right';
  jobId: string;
  taskId: string;
  task: GanttTask;
  bar: HTMLElement;
  startX: number;
  startDateObj: Date;
  finishDateObj: Date;
  initialDuration: number;
  currentDuration: number;
  origLeftPx: number;
}

interface TickResizeState {
  jobId: string;
  taskId: string;
  task: GanttTask;
  tick: HTMLElement;
  startX: number;
  startDateObj: Date;
  origLeftPx: number;
  initialDuration: number;
  currentDuration: number;
}

export interface BarMoveState {
  jobId: string;
  taskId: string;
  task: GanttTask;
  bar: HTMLElement;
  startX: number;
  startDateObj: Date;
  duration: number;
  deltaDays: number;
  moved: boolean;
  phaseId: string | null;
  subPhaseId: string | null;
  origLeftPx: number;
  isJobSpan: boolean;
  jobSpanOverlayEls: { el: HTMLElement; origLeft: number }[] | null;
  // Grabbing one task's (or sub-phase's) solid piece of a condensed bar:
  // the piece is stretched to that task's FULL length for the drag, and
  // the rest of the row is dimmed — see startBarMove(). Undone on drop.
  preview: { left: string; width: string; dimmed: HTMLElement[] } | null;
}

export interface JobBarMapEntry {
  left: number;
  width: number;
  top: number;
  bar: HTMLElement;
  jobColor?: string;
}

// Used by renderLeftPanelRows() (gantt-left-panel.ts) and
// renderTimelineBars() (gantt-bars.ts) — both build their own separate
// DOM for the exact same logical row (one in #timelineGrid, one in
// #leftBody), so animateReorderedBars() needs the identical key from both
// sides to recognize them as the same row and move them together.
export function ganttRowKey(jobId: string, taskId: string | undefined, phaseId: string | null | undefined, subPhaseId: string | null | undefined): string {
  return jobId + '::' + (taskId || '') + '::' + (phaseId || '') + '::' + (subPhaseId || '');
}

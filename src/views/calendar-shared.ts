// Shared variables and types that several of the Calendar files use.
// Nothing here draws or changes anything.
import type { CalendarEvent } from '../core/types';

// Ambient globals this file shares verbatim with other src/ files
// (BOARD_COLUMNS-style shared state) are declared once in src/shared-globals.d.ts, not repeated here.
declare global {
  // eslint-disable-next-line no-var
  var calendarEvents: CalendarEvent[];
  // eslint-disable-next-line no-var
  var calendarViewDate: Date;
  // eslint-disable-next-line no-var
  var calDragState: CalDragState | null;
}

// Everything a bar-drag (handleCalBarMouseDown/Move/Up) needs to carry
// from mousedown through to mouseup. job/task are CalJob/CalTask (not the
// stricter Job/Task from core/types) because a drag can start on a real
// job task, a job's synthesized due-date marker, a calendar-only event, or
// a collapsed job-span bar — four different shapes, only some of which are
// "real" Jobs/Tasks; see CalJob/CalTask's own comment below.
export interface CalDragState {
  jobId: string;
  taskId: string;
  job: CalJob;
  task: CalTask;
  bar: HTMLElement;
  dragType: string;
  startX: number;
  origLeft: number;
  origWidth: number;
  startDateObj: Date;
  finishDateObj: Date;
  duration: number;
  phaseId: string | null;
  subPhaseId: string | null;
  isCalendarEvent: boolean;
  calEventId: string | null;
  calEventSourceDate: string | null;
  calEventOnce: boolean;
  moved: boolean;
  cellWidth: number;
  startY: number;
  rowTops: number[];
}

// Deliberately loose local types rather than reusing Job/Task from
// core/types: the rows this render code juggles mix REAL job tasks (which
// have Task's required fields) with the "fake" job/task shapes
// flattenCalendarEventsForRange() manufactures for standalone calendar
// events (no `order`, among other gaps — see its own comment), and both
// flow through the exact same lane-packing/bar-building code with
// no runtime distinction between the two.
export interface CalJob {
  id: string;
  name: string;
  color?: string;
  archived?: boolean;
  isLinkedReference?: boolean;
  linkedFromProjectName?: string;
  [key: string]: unknown;
}

export interface CalTask {
  id: string;
  name: string;
  start?: string;
  finish?: string;
  time?: string;
  color?: string;
  isDueMarker?: boolean;
  isJobSpan?: boolean;
  isCalendarEvent?: boolean;
  clusterSegments?: { colors: string[]; taskCount: number; startOffset: number; endOffset: number }[];
  [key: string]: unknown;
}

export interface CalRow {
  job: CalJob;
  task: CalTask;
  phaseId?: string | null;
  phaseName?: string;
  subPhaseId?: string | null;
  subPhaseName?: string;
}

// A lane-packed segment for one visible row/week — clamped to that row's
// own date window (see spanWindowOffset's comment at each call site).
export interface CalSeg {
  flatIdx?: string | number;
  job: CalJob;
  task: CalTask;
  phaseId?: string | null;
  phaseName?: string;
  subPhaseId?: string | null;
  subPhaseName?: string;
  colStart: number;
  colEnd: number;
  isTrueStart: boolean;
  isTrueEnd: boolean;
  spanWindowOffset?: number;
  lane: number;
}

export type CalDateRow = CalRow & { flatIdx: string | number; start: Date; finish: Date };

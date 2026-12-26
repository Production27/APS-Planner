// Draws the Calendar: which view, which dates, which rows. The parts live in their own
// files:
//   calendar-month-week.ts   month view, and the all-day part of the week view
//   calendar-hours.ts        the hour-by-hour grid
//   calendar-day.ts          day view
//   calendar-bar-props.ts    what one bar shows
// What people do on the Calendar:
//   calendar-drag.ts         drag a bar to another day (changes dates)
//   calendar-event-form.ts   add, change and delete an event
//   calendar-swipe.ts        swipe to the next page
// Used by several: calendar-shared.ts, calendar-events.ts (repeats, who may see an
// event) and job-rows.ts (jobs as rows, shared with the Gantt).
import type { Job } from '../core/types';
import { addMonths } from '../utils/date';
import { onPanelResize } from '../utils/ui';
import { getCalendarViewOptions, filterCalendarJobs, renderCalendarFilterBar } from './calendar-filters';
import { getVisibleJobs } from '../core/jobs';
import { buildCalendarJobRows } from './job-rows';
import type { CalRow } from './calendar-shared';
import { renderWeekCalendar, renderMonthCalendar } from './calendar-month-week';
import { renderDayCalendarView } from './calendar-day';

// ===== CALENDAR: VIEW NAVIGATION + RENDER DISPATCH =====

export function setCalendarView(mode: string): void {
  calendarViewMode = mode;
  renderCalendar();
}

export function calendarPrev(): void {
  if (calendarViewMode === 'month') {
    calendarViewDate = addMonths(calendarViewDate, -1);
  } else if (calendarViewMode === 'day') {
    calendarViewDate.setDate(calendarViewDate.getDate() - 1);
  } else {
    calendarViewDate.setDate(calendarViewDate.getDate() - 7);
  }
  renderCalendar();
}

export function calendarNext(): void {
  if (calendarViewMode === 'month') {
    calendarViewDate = addMonths(calendarViewDate, 1);
  } else if (calendarViewMode === 'day') {
    calendarViewDate.setDate(calendarViewDate.getDate() + 1);
  } else {
    calendarViewDate.setDate(calendarViewDate.getDate() + 7);
  }
  renderCalendar();
}

export function calendarToday(): void {
  calendarViewDate = new Date();
  renderCalendar();
}

export function calendarExitDayView(): void {
  calendarViewMode = 'month';
  renderCalendar();
}

// The Calendar tab's own job rows, narrowed by its toolbar options (see
// calendar-filters.tsx). Home's calendar widget calls
// buildCalendarJobRows() directly, so it always shows everything.
export function buildCalendarRowsForView(): CalRow[] {
  const v = getCalendarViewOptions();
  return buildCalendarJobRows(filterCalendarJobs(getVisibleJobs()), { perJob: v.perJob, onlyColumnId: v.stage });
}

// Calendar-only events belong to no job, person or stage, so any active
// filter hides them.
export function calendarFiltersActive(): boolean {
  const v = getCalendarViewOptions();
  return !!(v.jobId || v.person || v.stage);
}

export function renderCalendar(): void {
  // Exposed on <body> so mobile CSS can key off it — see the
  // body[data-calendar-mode="week"] #weekHourSection rule, which day mode
  // must NOT be caught by since it reuses that same element. Set BEFORE
  // the render calls below, not after — renderWeekCalendar() measures
  // real cell offsetLeft positions (see its own "left = startCell.
  // offsetLeft" comment) to place the multi-day job bars, and the week-
  // only #calendarDays/#calendarWeekdays padding-left:48px that keeps
  // those columns aligned with the hourly grid (see that rule's own
  // comment) is keyed off this same attribute — measuring before it was
  // set left the bars computed against the un-padded (pre-shift) column
  // positions, so they landed 48px left of where the columns actually
  // ended up once the padding kicked in.
  document.body.dataset.calendarMode = calendarViewMode;
  const filterBar = document.getElementById('calFilterBar');
  if (filterBar) renderCalendarFilterBar(filterBar, { jobs: getVisibleJobs() as unknown as Job[], mode: calendarViewMode, onChange: renderCalendar });
  if (calendarViewMode === 'week') {
    renderWeekCalendar();
  } else if (calendarViewMode === 'day') {
    renderDayCalendarView();
  } else {
    renderMonthCalendar();
  }
  // Update view toggle buttons
  const monthBtn = document.getElementById('calViewMonth');
  const weekBtn = document.getElementById('calViewWeek');
  if (monthBtn && weekBtn) {
    monthBtn.classList.toggle('active', calendarViewMode === 'month');
    monthBtn.setAttribute('aria-pressed', String(calendarViewMode === 'month'));
    weekBtn.classList.toggle('active', calendarViewMode === 'week');
    weekBtn.setAttribute('aria-pressed', String(calendarViewMode === 'week'));
  }
  const backBtn = document.getElementById('calBackBtn');
  if (backBtn) (backBtn as HTMLElement).style.display = calendarViewMode === 'day' ? 'inline-flex' : 'none';
  const addBtn = document.getElementById('calAddEventBtn');
  if (addBtn) (addBtn as HTMLElement).style.display = calendarViewMode === 'day' ? 'inline-flex' : 'none';
}

// Recomputes on resize (e.g. rotating a tablet, resizing the window) —
// only while Calendar is actually the visible tab, to avoid needless
// work on every other view. A top-level call, run once when this module
// loads (see onPanelResize()'s own comment in src/utils/ui.ts).
onPanelResize('panel-calendar', renderCalendar, 200);

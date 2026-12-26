// The day view: everything on one date. Also opens the job behind an item.
import { toIsoDate } from '../utils/date';
import { escapeHtml } from '../utils/html';
import { getCalendarViewOptions, filterCalendarJobs } from './calendar-filters';
import { getVisibleJobs } from '../core/jobs';
import { editJob } from './job-form';
import { flattenJobs } from './job-rows';
import type { CalJob, CalTask } from './calendar-shared';
import { flattenCalendarEventsForRange, parseCalendarEventTaskId } from './calendar-events';
import { openAddCalendarEvent, openEditCalendarEvent } from './calendar-event-form';
import { renderWeekHourGrid } from './calendar-hours';
import { renderCalendar, calendarFiltersActive } from './calendar';

export function calendarOpenJob(jobId: string, taskId: string, phaseId?: string | null): void {
  editJob(jobId, phaseId);
}

// ===== DAY VIEW (calendarViewMode = 'day') =====
// Tapping a day in the calendar grid (month or week's all-day row — see
// the .cal-day click handlers in renderMonthCalendar()/renderWeekCalendar())
// switches the whole calendar over to a single-day agenda instead of
// opening a separate view on top of it — same toolbar/label/grid area as
// month & week (see renderCalendar()), just showing one day. Prev/Next/
// swipe move a day at a time in this mode (see calendarPrev()/Next() and
// the calendarViewMode checks in handleCalSwipeStart()); "‹ Month" (only
// shown in this mode — see calBackBtn) exits back to the grid.

// Reuses the exact same data flattenJobs()/flattenCalendarEventsForRange()
// already produce for the month grid's own bars (job tasks + due markers +
// calendar-only events), just filtered down to one specific date instead
// of laid out across a whole visible range.
function getScheduledItemsForDate(dateStr: string): { job: CalJob; task: CalTask; phaseId?: string | null }[] {
  const d = new Date(dateStr + 'T00:00:00');
  const items: { job: CalJob; task: CalTask; phaseId?: string | null }[] = [];
  const stage = getCalendarViewOptions().stage;
  flattenJobs(filterCalendarJobs(getVisibleJobs())).forEach(function (row) {
    if (!row.task.start || !row.task.finish) return;
    if (stage && !row.task.isDueMarker && row.task.columnId !== stage) return;
    const s = new Date(row.task.start + 'T00:00:00');
    const f = new Date(row.task.finish + 'T00:00:00');
    if (isNaN(s.getTime()) || isNaN(f.getTime())) return;
    if (d >= s && d <= f) items.push({ job: row.job, task: row.task, phaseId: row.phaseId });
  });
  if (!calendarFiltersActive()) flattenCalendarEventsForRange(d, d).forEach(function (row) {
    items.push({ job: row.job, task: row.task });
  });
  // All-day items first, then timed items chronologically — matches how
  // Google Calendar's own day view orders things.
  items.sort(function (a, b) {
    const ta = a.task.time || '', tb = b.task.time || '';
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
  return items;
}

// Entry point — called by the .cal-day click handlers in
// renderMonthCalendar()/renderWeekCalendar().
export function openDayView(dateStr: string): void {
  calendarViewDate = new Date(dateStr + 'T00:00:00');
  calendarViewMode = 'day';
  renderCalendar();
  // Nothing scheduled — go straight into adding something, layered on top
  // of this (now essentially empty-state) day. Only on entry, not on every
  // subsequent Prev/Next/swipe — renderDayCalendarView() itself has no
  // such side effect, so browsing through several empty days in a row
  // doesn't keep popping the Add Event modal back open.
  if (!getScheduledItemsForDate(dateStr).length) openAddCalendarEvent(dateStr);
}

export function renderDayCalendarView(): void {
  const weekdaysEl = document.getElementById('calendarWeekdays');
  const daysEl = document.getElementById('calendarDays');
  const labelEl = document.getElementById('calendarLabel');
  if (!weekdaysEl || !daysEl || !labelEl) return;

  const d = new Date(calendarViewDate);
  d.setHours(0, 0, 0, 0);
  const dateStr = toIsoDate(d);

  labelEl.textContent = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  weekdaysEl.style.display = 'none';
  weekdaysEl.innerHTML = '';

  const items = getScheduledItemsForDate(dateStr);
  // Timed calendar events render as positioned blocks on the hourly grid
  // below instead of in this list — job tasks/due markers never carry a
  // .time, so they always stay up here.
  const allDayItems = items.filter(function (item) { return !item.task.time; });

  // Sized to content (unlike month/week's flex:1 .calendar-days) so the
  // hourly grid below gets the rest of the space — cleared back to the
  // stylesheet default by renderMonthCalendar()/renderWeekCalendar().
  daysEl.className = 'calendar-days day-agenda-list';
  daysEl.style.flex = '0 1 auto';
  if (!allDayItems.length) {
    daysEl.innerHTML = '<div class="day-view-empty">Nothing all-day.</div>';
  } else {
    daysEl.innerHTML = allDayItems.map(function (item) {
      const idx = items.indexOf(item);
      const color = item.task.color || item.job.color || '#999';
      // A job task's own name is its board column ("Bid", "Scheduled", …),
      // not the job's — worth showing alongside the job name. A calendar
      // event's task.name is just its title again (see
      // flattenCalendarEventsForRange()), so skip the redundant repeat.
      const sub = (item.task.name && item.task.name !== item.job.name)
        ? '<div class="day-view-item-sub">' + escapeHtml(item.task.name) + '</div>' : '';
      return '<div class="day-view-item" data-day-idx="' + idx + '" tabindex="0" role="button">' +
        '<span class="day-view-item-swatch" style="background:' + color + ';"></span>' +
        '<div class="day-view-item-text"><div class="day-view-item-title">' + escapeHtml(item.job.name) + '</div>' + sub + '</div>' +
      '</div>';
    }).join('');
    daysEl.querySelectorAll<HTMLElement>('.day-view-item').forEach(function (el) {
      const openItem = function () {
        const item = items[parseInt(el.dataset.dayIdx || '', 10)];
        if (!item) return;
        if (item.task.isCalendarEvent) {
          const parsed = parseCalendarEventTaskId(item.task.id);
          openEditCalendarEvent(parsed.eventId, parsed.sourceDate);
        } else {
          calendarOpenJob(item.job.id, item.task.id, item.phaseId);
        }
      };
      el.addEventListener('click', openItem);
      el.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(); }
      });
    });
  }

  // Reuses the desktop week view's own hourly-grid renderer, just given a
  // single-date cellDates array instead of a 7-day week.
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const timedRows = items.filter(function (item) { return item.task.time; })
    .map(function (item) { return { task: item.task, job: item.job, start: d }; });
  renderWeekHourGrid([d], timedRows, today);
}

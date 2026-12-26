// The hour-by-hour grid under the week view, also used by the day view.
import { timeToMinutes, formatTimeLabel, toIsoDate } from '../utils/date';
import { ganttPastel } from '../utils/color';
import {
  type HourLabel, renderWeekHourLabelsInto, type WeekHourColumn, type WeekTimedEvent, renderWeekHourColsInto,
} from './calendar-hourgrid';
import type { CalJob, CalTask } from './calendar-shared';
import { parseCalendarEventTaskId } from './calendar-events';
import { openEditCalendarEvent, openAddCalendarEvent } from './calendar-event-form';

// ===== WEEK VIEW HOURLY GRID (Google-Calendar style) =====
const WEEK_HOUR_ROW_H = 48;

// Calendar events only store a start time, not an end time/duration-in-
// minutes — this is the fixed visual block height (and the window used for
// same-day overlap/lane-packing) used to represent one on the hourly grid.
const WEEK_TIMED_EVENT_MIN_HEIGHT_MINUTES = 45;

// sectionId/labelsId/colsId default to the desktop week view's own elements
// — the day view (see renderDayCalendarView()) passes its own IDs to reuse
// this same renderer for a single-day column instead of seven.
export function renderWeekHourGrid(cellDates: Date[], timedCalRows: { job: CalJob; task: CalTask; start: Date; finish?: Date }[], today: Date, sectionId?: string, labelsId?: string, colsId?: string): void {
  const section = document.getElementById(sectionId || 'weekHourSection');
  const labelsEl = document.getElementById(labelsId || 'weekHourLabels');
  const colsEl = document.getElementById(colsId || 'weekHourCols');
  if (!section || !labelsEl || !colsEl) return;
  section.classList.add('show');
  colsEl.style.gridTemplateColumns = 'repeat(' + cellDates.length + ', 1fr)';

  // Hour labels down the left side — pure decoration, never actually
  // varies by date/view, but rebuilt each call for simplicity (cheap for
  // Preact to diff away to nothing once it has).
  const hourLabels: HourLabel[] = [];
  for (let h = 0; h < 24; h++) {
    const label = h === 0 ? '12 AM' : h < 12 ? h + ' AM' : h === 12 ? '12 PM' : (h - 12) + ' PM';
    hourLabels.push({ key: String(h), text: h === 0 ? '' : label });
  }
  renderWeekHourLabelsInto(labelsEl, hourLabels);

  // Bucket each day's timed occurrences by which calendar day they fall on,
  // then lane-pack same-day overlaps by time range (same greedy algorithm
  // used for date-range lane packing elsewhere, just keyed by minutes).
  const dayBuckets: { task: CalTask; job: CalJob; startMin: number; lane?: number }[][] = cellDates.map(function () { return []; });
  timedCalRows.forEach(function (row) {
    const dayIdx = Math.round((row.start.getTime() - cellDates[0].getTime()) / 86400000);
    if (dayIdx < 0 || dayIdx >= cellDates.length) return;
    const startMin = timeToMinutes(row.task.time);
    if (startMin === null) return;
    dayBuckets[dayIdx].push({ task: row.task, job: row.job, startMin: startMin });
  });

  const cols: WeekHourColumn[] = [];
  for (let col = 0; col < cellDates.length; col++) {
    const isToday = cellDates[col].getTime() === today.getTime();

    const items = dayBuckets[col].sort(function (a, b) { return a.startMin - b.startMin; });
    const laneEnds: number[] = [];
    items.forEach(function (it) {
      const endMin = it.startMin + WEEK_TIMED_EVENT_MIN_HEIGHT_MINUTES;
      let lane = laneEnds.findIndex(function (end) { return end <= it.startMin; });
      if (lane === -1) { lane = laneEnds.length; laneEnds.push(endMin); }
      else { laneEnds[lane] = endMin; }
      it.lane = lane;
    });
    const laneCount = laneEnds.length || 1;

    const events: WeekTimedEvent[] = items.map(function (it, i) {
      const top = (it.startMin / 60) * WEEK_HOUR_ROW_H;
      const height = Math.max(20, (WEEK_TIMED_EVENT_MIN_HEIGHT_MINUTES / 60) * WEEK_HOUR_ROW_H - 2);
      const laneWidthPct = 100 / laneCount;
      const leftPct = (it.lane || 0) * laneWidthPct;
      const timeLabel = formatTimeLabel(it.task.time);
      return {
        eventKey: it.task.id + '::' + i,
        top, height, leftPct, widthPct: laneWidthPct,
        background: ganttPastel(it.task.color || it.job.color || '#7e57c2'),
        title: it.task.name + (timeLabel ? ' — ' + timeLabel : ''),
        timeLabel: timeLabel || null,
        text: it.task.name,
        onOpen: () => {
          const parsed = parseCalendarEventTaskId(it.task.id);
          openEditCalendarEvent(parsed.eventId, parsed.sourceDate);
        },
      };
    });

    let nowLineTop: number | null = null;
    if (isToday) {
      const now = new Date();
      nowLineTop = ((now.getHours() * 60 + now.getMinutes()) / 60) * WEEK_HOUR_ROW_H;
    }

    const colDate = toIsoDate(cellDates[col]);
    cols.push({
      colIndex: col,
      date: colDate,
      nowLineTop,
      events,
      onColClick: (e: MouseEvent) => {
        const colEl = e.currentTarget as HTMLElement;
        const rect = colEl.getBoundingClientRect();
        const offsetY = e.clientY - rect.top;
        const totalMinutes = Math.max(0, Math.round((offsetY / WEEK_HOUR_ROW_H) * 60 / 30) * 30);
        const h = Math.min(23, Math.floor(totalMinutes / 60));
        const m = totalMinutes % 60;
        const timeStr = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
        openAddCalendarEvent(colDate, timeStr);
      },
    });
  }
  renderWeekHourColsInto(colsEl, cols);

  // Scroll to a sensible starting point: near the current time if today is
  // in view, otherwise default to business hours (~7 AM) instead of
  // dumping the user at midnight.
  const todayIdx = cellDates.findIndex(function (d) { return d.getTime() === today.getTime(); });
  const scrollHour = todayIdx !== -1 ? Math.max(0, new Date().getHours() - 1) : 7;
  section.scrollTop = scrollHour * WEEK_HOUR_ROW_H;
}

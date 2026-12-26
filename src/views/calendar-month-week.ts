// The month view, and the all-day part of the week view.
import { toIsoDate } from '../utils/date';
import { type CalBarProps, renderCalBarsInto } from './calendar-bar';
import { CAL_DAYNUM_H, CAL_BAR_H, CAL_BAR_GAP } from '../core/constants';
import type { CalDateRow, CalSeg, CalJob, CalTask } from './calendar-shared';
import { flattenCalendarEventsForRange } from './calendar-events';
import { buildCalBarProps } from './calendar-bar-props';
import { renderWeekHourGrid } from './calendar-hours';
import { openDayView } from './calendar-day';
import { buildCalendarRowsForView, calendarFiltersActive } from './calendar';

// #calendarDays > .cal-bars-layer is shared by both month and week view
// (day view doesn't use it — see renderDayCalendarView()'s own comment).
// The old code LOOKED like it cached this ("let barsLayer =
// daysEl.querySelector('.cal-bars-layer'); if (!barsLayer) { create }")
// but never actually did: both renderMonthCalendar() and
// renderWeekCalendar() ran `daysEl.innerHTML = html` first — which,
// since barsLayer is itself a CHILD of daysEl, destroyed it on every
// single call, making that "if not exists" check always true. Exactly
// the same "fresh container every render" trap fixed for Gantt's
// barsLayer (see gantt-grid.ts's getOrCreateGanttGridLayers()) — it just
// wasn't as obvious here since the code already had the shape of a
// cache, it just never actually hit.
//
// #calendarDays can't get the same "wrap everything in a dedicated
// sub-container" treatment Gantt's #timelineGrid did, though: .cal-day
// cells are direct CSS Grid items of #calendarDays (grid-auto-rows:1fr,
// see styles/calendar.css) — wrapping them in an intermediate div would pull them
// out of the grid entirely. So this keeps .cal-day cells as DIRECT
// children (rebuilt fresh every render, same as always) and only makes
// barsLayer itself persistent, inserting fresh cell markup as its
// siblings via insertAdjacentHTML('beforebegin', ...) instead of
// daysEl.innerHTML — which touches every existing .cal-day but never
// barsLayer.
let cachedCalBarsLayer: HTMLElement | null = null;

function getOrCreateCalBarsLayer(daysEl: HTMLElement): HTMLElement {
  if (cachedCalBarsLayer && daysEl.contains(cachedCalBarsLayer)) return cachedCalBarsLayer;
  const layer = document.createElement('div');
  layer.className = 'cal-bars-layer';
  daysEl.appendChild(layer);
  cachedCalBarsLayer = layer;
  return layer;
}

// Month/week rebuild their day cells in place around the persistent bars
// layer. Everything else goes, not just old .cal-day cells: day view
// fills this same element with its own agenda list (.day-view-item /
// .day-view-empty), and a leftover item took the first grid slot and
// shifted every date one cell over after going Day -> Month.
function clearCalendarDaysExceptBars(daysEl: HTMLElement, barsLayer: HTMLElement): void {
  Array.from(daysEl.children).forEach((el) => { if (el !== barsLayer) el.remove(); });
}

export function renderMonthCalendar(): void {
  const weekdaysEl = document.getElementById('calendarWeekdays');
  const daysEl = document.getElementById('calendarDays');
  const labelEl = document.getElementById('calendarLabel');
  if (!weekdaysEl || !daysEl || !labelEl) return;
  daysEl.style.flex = ''; // clears the day mode override — see renderDayCalendarView()

  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const year = calendarViewDate.getFullYear();
  const month = calendarViewDate.getMonth();
  labelEl.textContent = MONTH_NAMES[month] + ' ' + year;

  weekdaysEl.innerHTML = WEEKDAY_NAMES.map(d => '<div class="cal-weekday">' + d + '</div>').join('');
  weekdaysEl.style.display = 'grid';

  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(firstOfMonth);
  gridStart.setDate(gridStart.getDate() - firstOfMonth.getDay());

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const cellDates: Date[] = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(gridStart);
    cellDate.setDate(gridStart.getDate() + i);
    cellDate.setHours(0, 0, 0, 0);
    cellDates.push(cellDate);
  }

  // Build flat list from jobs→tasks, plus standalone calendar-only events
  // (never part of a job — see flattenCalendarEventsForRange) laid out in
  // the exact same lane-packing pass below. buildCalendarJobRows() (not
  // flattenJobs()) so a job's sub-units always render as one condensed,
  // overlapping bar each instead of one row per task — see its own
  // comment for the full rationale.
  const flatRows = buildCalendarRowsForView();
  const allJobs: CalDateRow[] = flatRows.map((row, flatIdx) => {
    const s = new Date(row.task.start! + 'T00:00:00');
    const f = new Date(row.task.finish! + 'T00:00:00');
    return { flatIdx, job: row.job, task: row.task, start: s, finish: f, phaseId: row.phaseId, phaseName: row.phaseName, subPhaseId: row.subPhaseId, subPhaseName: row.subPhaseName };
  });
  if (!calendarFiltersActive()) flattenCalendarEventsForRange(cellDates[0], cellDates[cellDates.length - 1]).forEach(function (row, i) {
    allJobs.push({ flatIdx: 'ce-' + i, job: row.job, task: row.task, start: row.start, finish: row.finish });
  });

  const numRows = 6;
  const rowLanes: number[] = [];
  const rowSegments: CalSeg[][] = [];

  for (let row = 0; row < numRows; row++) {
    const rowStart = cellDates[row * 7];
    const rowEnd = cellDates[row * 7 + 6];
    const segs: CalSeg[] = allJobs.filter(j => j.finish >= rowStart && j.start <= rowEnd)
      .map(j => {
        const clampedStart = j.start < rowStart ? rowStart : j.start;
        const clampedFinish = j.finish > rowEnd ? rowEnd : j.finish;
        return {
          flatIdx: j.flatIdx, job: j.job, task: j.task, phaseId: j.phaseId, phaseName: j.phaseName, subPhaseId: j.subPhaseId, subPhaseName: j.subPhaseName,
          colStart: Math.round((clampedStart.getTime() - rowStart.getTime()) / 86400000),
          colEnd: Math.round((clampedFinish.getTime() - rowStart.getTime()) / 86400000),
          isTrueStart: j.start.getTime() === clampedStart.getTime(),
          isTrueEnd: j.finish.getTime() === clampedFinish.getTime(),
          // Days from the cluster's own true start to THIS row's clamped
          // display window — buildCalBarProps needs it to slice
          // task.clusterSegments (offsets relative to the cluster's own
          // start) down to just what's visible in this particular week row.
          spanWindowOffset: Math.round((clampedStart.getTime() - j.start.getTime()) / 86400000),
          lane: 0
        };
      })
      .sort((a, b) => a.colStart - b.colStart || (a.colEnd - a.colStart) - (b.colEnd - b.colStart));

    const laneEndCols: number[] = [];
    segs.forEach(seg => {
      let lane = laneEndCols.findIndex(endCol => endCol < seg.colStart);
      if (lane === -1) { lane = laneEndCols.length; laneEndCols.push(seg.colEnd); }
      else { laneEndCols[lane] = seg.colEnd; }
      seg.lane = lane;
    });

    rowLanes.push(laneEndCols.length);
    rowSegments.push(segs);
  }

  let html = '';
  for (let row = 0; row < numRows; row++) {
    const minH = CAL_DAYNUM_H + Math.max(rowLanes[row], 1) * (CAL_BAR_H + CAL_BAR_GAP) + 10;
    for (let col = 0; col < 7; col++) {
      const cellDate = cellDates[row * 7 + col];
      const isOutside = cellDate.getMonth() !== month;
      const isToday = cellDate.getTime() === today.getTime();
      html += '<div class="cal-day' + (isOutside ? ' cal-outside' : '') + (isToday ? ' cal-today' : '') +
        '" style="min-height:' + minH + 'px;" data-row="' + row + '" data-col="' + col + '" data-date="' + toIsoDate(cellDate) + '">' +
        '<div class="cal-day-num">' + cellDate.getDate() + '</div>' +
      '</div>';
    }
  }
  // barsLayer is Preact-rendered and persistent (see getOrCreateCalBarsLayer()'s
  // own comment) — fetched BEFORE touching the cells so inserting the new
  // cell markup as its siblings (rather than daysEl.innerHTML, which would
  // destroy it) is possible below.
  const barsLayer = getOrCreateCalBarsLayer(daysEl);
  clearCalendarDaysExceptBars(daysEl, barsLayer);
  daysEl.className = 'calendar-grid calendar-days';
  barsLayer.insertAdjacentHTML('beforebegin', html);

  const cellEls = daysEl.querySelectorAll<HTMLElement>('.cal-day');
  const getCell = (row: number, col: number) => cellEls[row * 7 + col];
  cellEls.forEach(function (cell) {
    cell.addEventListener('click', function (e) { if ((e.target as Element).closest('.cal-day') === cell) openDayView(cell.dataset.date || ''); });
    // Opening the day view is the primary keyboard-reachable action here
    // — the event bars laid over these cells (built separately below) get
    // their own tabIndex/keydown where they're created.
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    cell.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDayView(cell.dataset.date || ''); }
    });
  });

  const barProps: CalBarProps[] = [];
  for (let row = 0; row < numRows; row++) {
    rowSegments[row].forEach(seg => {
      const startCell = getCell(row, seg.colStart);
      const endCell = getCell(row, seg.colEnd);
      const left = startCell.offsetLeft;
      const width = (endCell.offsetLeft + endCell.offsetWidth) - left;
      const top = startCell.offsetTop + CAL_DAYNUM_H + seg.lane * (CAL_BAR_H + CAL_BAR_GAP);
      barProps.push(buildCalBarProps(seg, left, top, width));
    });
  }

  document.getElementById('weekHourSection')!.classList.remove('show');
  daysEl.classList.remove('week-all-day-mode');

  renderCalBarsInto(barsLayer, barProps);
}

export function renderWeekCalendar(): void {
  const weekdaysEl = document.getElementById('calendarWeekdays');
  const daysEl = document.getElementById('calendarDays');
  const labelEl = document.getElementById('calendarLabel');
  if (!weekdaysEl || !daysEl || !labelEl) return;
  daysEl.style.flex = ''; // clears the day mode override — see renderDayCalendarView()

  const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const weekStart = new Date(calendarViewDate);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  weekStart.setHours(0, 0, 0, 0);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);

  labelEl.textContent = weekStart.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) +
    ' – ' + weekEnd.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

  weekdaysEl.innerHTML = WEEKDAY_NAMES.map(d => '<div class="cal-weekday">' + d + '</div>').join('');
  weekdaysEl.style.display = 'grid';

  const cellDates: Date[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    d.setHours(0, 0, 0, 0);
    cellDates.push(d);
  }

  // Build flat list from jobs→tasks, plus standalone calendar-only events —
  // except calendar events that have a time set, which render in the
  // separate hourly grid below (built further down) instead of up here in
  // the all-day-style row.
  const flatRows = buildCalendarRowsForView();
  const allJobs: CalDateRow[] = flatRows.map((row, flatIdx) => {
    const s = new Date(row.task.start! + 'T00:00:00');
    const f = new Date(row.task.finish! + 'T00:00:00');
    return { flatIdx, job: row.job, task: row.task, start: s, finish: f, phaseId: row.phaseId, phaseName: row.phaseName, subPhaseId: row.subPhaseId, subPhaseName: row.subPhaseName };
  });
  const timedCalRows: { job: CalJob; task: CalTask; start: Date; finish: Date }[] = [];
  if (!calendarFiltersActive()) flattenCalendarEventsForRange(weekStart, weekEnd).forEach(function (row, i) {
    if (row.task.time) { timedCalRows.push(row); return; }
    allJobs.push({ flatIdx: 'ce-' + i, job: row.job, task: row.task, start: row.start, finish: row.finish });
  });

  // Build day cells (single row, 7 columns)
  let html = '';
  for (let col = 0; col < 7; col++) {
    const cellDate = cellDates[col];
    const isToday = cellDate.getTime() === today.getTime();
    html += '<div class="cal-day week-day' + (isToday ? ' cal-today' : '') + '" data-week-col="' + col + '" data-date="' + toIsoDate(cellDate) + '">' +
      '<div class="cal-day-num">' + cellDate.getDate() + '</div>' +
    '</div>';
  }
  // barsLayer is Preact-rendered and persistent (see getOrCreateCalBarsLayer()'s
  // own comment) — fetched BEFORE touching the cells so inserting the new
  // cell markup as its siblings (rather than daysEl.innerHTML, which would
  // destroy it) is possible below.
  const barsLayer = getOrCreateCalBarsLayer(daysEl);
  clearCalendarDaysExceptBars(daysEl, barsLayer);
  daysEl.className = 'calendar-grid calendar-days';
  barsLayer.insertAdjacentHTML('beforebegin', html);

  const cellEls = daysEl.querySelectorAll<HTMLElement>('.cal-day');
  const getCell = (col: number) => cellEls[col];
  cellEls.forEach(function (cell) {
    cell.addEventListener('click', function (e) { if ((e.target as Element).closest('.cal-day') === cell) openDayView(cell.dataset.date || ''); });
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    cell.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDayView(cell.dataset.date || ''); }
    });
  });

  // Build continuous segments across the week (like month view but 1 row)
  const segs: CalSeg[] = allJobs.filter(j => j.finish >= weekStart && j.start <= weekEnd)
    .map(j => {
      const clampedStart = j.start < weekStart ? weekStart : j.start;
      const clampedFinish = j.finish > weekEnd ? weekEnd : j.finish;
      return {
        flatIdx: j.flatIdx, job: j.job, task: j.task, phaseId: j.phaseId, phaseName: j.phaseName, subPhaseId: j.subPhaseId, subPhaseName: j.subPhaseName,
        colStart: Math.round((clampedStart.getTime() - weekStart.getTime()) / 86400000),
        colEnd: Math.round((clampedFinish.getTime() - weekStart.getTime()) / 86400000),
        isTrueStart: j.start.getTime() === clampedStart.getTime(),
        isTrueEnd: j.finish.getTime() === clampedFinish.getTime(),
        // See the identical field in renderMonthCalendar() — how far this
        // week's clamped display window starts into the cluster's own
        // full range, so buildCalBarProps can slice task.clusterSegments
        // down to just what's visible here.
        spanWindowOffset: Math.round((clampedStart.getTime() - j.start.getTime()) / 86400000),
        lane: 0
      };
    })
    .sort((a, b) => a.colStart - b.colStart || (a.colEnd - a.colStart) - (b.colEnd - b.colStart));

  const laneEndCols: number[] = [];
  segs.forEach(seg => {
    let lane = laneEndCols.findIndex(endCol => endCol < seg.colStart);
    if (lane === -1) { lane = laneEndCols.length; laneEndCols.push(seg.colEnd); }
    else { laneEndCols[lane] = seg.colEnd; }
    seg.lane = lane;
  });

  const maxLanes = laneEndCols.length || 1;
  const rowMinH = CAL_DAYNUM_H + maxLanes * (CAL_BAR_H + CAL_BAR_GAP) + 16;

  // Set all cells to same height
  cellEls.forEach(c => c.style.minHeight = rowMinH + 'px');

  const barProps: CalBarProps[] = [];
  segs.forEach(seg => {
    const startCell = getCell(seg.colStart);
    const endCell = getCell(seg.colEnd);
    const left = startCell.offsetLeft;
    const width = (endCell.offsetLeft + endCell.offsetWidth) - left;
    const top = startCell.offsetTop + CAL_DAYNUM_H + seg.lane * (CAL_BAR_H + CAL_BAR_GAP);
    barProps.push(buildCalBarProps(seg, left, top, width));
  });

  daysEl.classList.add('week-all-day-mode');

  renderCalBarsInto(barsLayer, barProps);

  renderWeekHourGrid(cellDates, timedCalRows, today);
}

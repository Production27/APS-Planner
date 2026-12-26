// The Gantt's empty chart: its layers, the date header, the row backgrounds' height
// and today's line. renderGantt() in gantt.ts calls these first.
import { getDaysDiff } from '../utils/date';
import { buildDateHeaderCells, renderDateHeaderInto } from './gantt-date-header';
import { renderGridLinesInto, type TodayLineData, renderTodayLineInto } from './gantt-grid-decor';
import { type JobBarMapEntry, GANTT_ROW_H } from './gantt-shared';
import { computeDateRange, showDatePopover, hideDatePopover } from './gantt-dates';
import { type GanttRow, buildVisibleTaskRows } from './gantt-rows';

interface SetupDateRangeAndGridResult {
  grid: HTMLElement;
  header: HTMLElement;
  leftBody: HTMLElement;
  // Five dedicated, purely structural sub-containers of `grid`, one per
  // concern that writes into it — see their own creation below for why.
  gridLinesLayer: HTMLElement;
  rowBgLayer: HTMLElement;
  todayLineLayer: HTMLElement;
  barsLayer: HTMLElement;
  connectorsLayer: HTMLElement;
  totalDays: number;
  containerH: number;
  gridWidth: number;
  savedScrollLeft: number;
  savedScrollTop: number;
}

interface GanttGridLayers {
  gridLinesLayer: HTMLElement;
  rowBgLayer: HTMLElement;
  todayLineLayer: HTMLElement;
  barsLayer: HTMLElement;
  connectorsLayer: HTMLElement;
}

let cachedGanttGridLayers: GanttGridLayers | null = null;

// Five dedicated, purely structural sub-containers of `grid`, one per
// concern that writes into it (grid-lines/today-bg from
// buildDateHeader(), the zebra-stripe row backgrounds from
// renderLeftPanelRows(), the today-line+label from drawTodayLine(), every
// bar/tick/marker from renderTimelineBars(), the connector SVG from
// drawConnectorLines()). A plain, unstyled div creates no new stacking
// context and isn't a `position` ancestor, so absolutely-positioned
// children inside these still resolve their left/top against `grid`
// itself exactly as if these wrapper divs weren't there, and every
// existing z-index still competes in that same shared stacking context
// across group boundaries — this changes nothing visible, only which
// specific element each function is handed to append into.
//
// Created ONCE and cached rather than fresh on every render — barsLayer
// is Preact-rendered (see renderTimelineBars()), and Preact needs the
// SAME container object across calls to diff against; a fresh
// document.createElement('div') every render would look like a brand-new,
// never-before-seen container each time, defeating node reuse entirely
// (this is exactly how #timelineHeader/#leftBody already behave, being
// static elements from index.html rather than dynamically created ones —
// see buildDateHeader()'s/renderLeftPanelRows()'s own comments). The
// `grid.contains()` guard re-creates them if `grid` itself was ever reset
// out from under this cache (defensive; `grid` is a static element from
// index.html today and never actually is).
function getOrCreateGanttGridLayers(grid: HTMLElement): GanttGridLayers {
  if (cachedGanttGridLayers && grid.contains(cachedGanttGridLayers.barsLayer)) {
    return cachedGanttGridLayers;
  }
  grid.innerHTML = '';
  const gridLinesLayer = document.createElement('div');
  const rowBgLayer = document.createElement('div');
  const todayLineLayer = document.createElement('div');
  const barsLayer = document.createElement('div');
  const connectorsLayer = document.createElement('div');
  grid.appendChild(gridLinesLayer);
  grid.appendChild(rowBgLayer);
  grid.appendChild(todayLineLayer);
  grid.appendChild(barsLayer);
  grid.appendChild(connectorsLayer);
  cachedGanttGridLayers = { gridLinesLayer, rowBgLayer, todayLineLayer, barsLayer, connectorsLayer };
  return cachedGanttGridLayers;
}

export function setupDateRangeAndGrid(): SetupDateRangeAndGridResult {
  computeDateRange();
  let totalDays = getDaysDiff(startDate, endDate) + 1;
  const containerW = document.getElementById('timelineBody')!.clientWidth;
  const containerH = document.getElementById('timelineBody')!.clientHeight;
  // Zoomed far out, the date range can be narrower than the chart. Keep
  // adding days until the columns reach the right edge, so they don't
  // stop partway across. The grid itself stays the chart's width then (the
  // last day may be cut off), so this never adds a sideways scroll.
  const daysToFill = Math.ceil(containerW / dayWidth);
  const padded = totalDays < daysToFill;
  if (padded) {
    endDate.setDate(endDate.getDate() + (daysToFill - totalDays));
    totalDays = daysToFill;
  }
  const gridWidth = padded ? containerW : totalDays * dayWidth;
  const grid = document.getElementById('timelineGrid')!;
  const header = document.getElementById('timelineHeader')!;
  const leftBody = document.getElementById('leftBody')!;

  // timelineBody's own scrollLeft is the source of truth for horizontal
  // position now — the header is positioned via transform, driven from
  // it (see setHeaderScroll()), not independently scrolled itself.
  const savedScrollTb = document.getElementById('timelineBody');
  const savedScrollLeft = savedScrollTb ? savedScrollTb.scrollLeft : 0;
  const savedScrollTop = savedScrollTb ? savedScrollTb.scrollTop : 0;

  grid.style.width = gridWidth + 'px';
  header.style.width = gridWidth + 'px';
  // header's and leftBody's children are Preact-rendered now (see
  // buildDateHeader() below, renderLeftPanelRows() and
  // src/views/gantt-date-header.tsx/gantt-task-row.tsx) — NOT cleared
  // here on purpose, for both of them. Preact keeps its own internal
  // record of what it last rendered into a container; wiping that out
  // from outside leaves that record pointing at DOM nodes that no longer
  // exist, so the next render() call diffs against a stale tree and
  // silently produces nothing. Preact's own diffing replaces the previous
  // render's output on every call regardless — it doesn't need this reset
  // the way plain innerHTML-rebuilding code does.
  //
  // The same is now true of `grid` itself: barsLayer below is ALSO
  // Preact-rendered (see renderTimelineBars()/gantt-task-bar.tsx), so
  // `grid.innerHTML = ''` can no longer run unconditionally on every call
  // the way it used to — that would destroy and recreate barsLayer itself
  // every render, handing Preact a brand-new, never-before-seen container
  // each time with no prior tree to diff against, silently defeating node
  // reuse entirely (caught live: a bar's own DOM identity check came back
  // false after this refactor, wired up before Preact ever owned any of
  // `grid`'s content). All five sub-containers are now created ONCE and
  // cached across renders instead.
  const gridLayers = getOrCreateGanttGridLayers(grid);
  const { gridLinesLayer, rowBgLayer, todayLineLayer, barsLayer, connectorsLayer } = gridLayers;
  // gridLinesLayer/rowBgLayer/todayLineLayer are Preact-rendered now too
  // (see gantt-grid-decor.tsx) — same rule as barsLayer/header/leftBody
  // above: never innerHTML-cleared from outside. Only connectorsLayer
  // stays fully imperative; drawConnectorLines() manages its own content
  // by removing its previous SVG-by-id before creating a fresh one, which
  // needs no help here.

  return {
    grid, header, leftBody, gridLinesLayer, rowBgLayer, todayLineLayer, barsLayer, connectorsLayer,
    totalDays, containerH, gridWidth, savedScrollLeft, savedScrollTop,
  };
}

export function buildDateHeader(totalDays: number, gridLinesLayer: HTMLElement, header: HTMLElement): Date {
  const cells = buildDateHeaderCells(startDate, totalDays, dayWidth);

  // The day/week header cells themselves are Preact-rendered (see
  // src/views/gantt-date-header.tsx's own comment on why #timelineHeader
  // specifically was safe to hand over first) — the background grid-lines
  // below are now ALSO Preact's, into their own dedicated sub-container of
  // #timelineGrid (see gantt-grid-decor.tsx and getOrCreateGanttGridLayers()'s
  // own comment on why each concern there gets one).
  renderDateHeaderInto(
    header,
    cells,
    (e, date) => showDatePopover(e, date),
    hideDatePopover,
    (weekLeft) => document.getElementById('timelineBody')!.scrollTo({ left: weekLeft - 20, behavior: 'smooth' })
  );

  renderGridLinesInto(gridLinesLayer, cells.days);

  return cells.today;
}

interface BuildRowModelResult {
  jobBarMap: Record<string, JobBarMapEntry[]>;
  visibleRows: GanttRow[];
  gridHeightPx: number;
}

export function buildRowModel(containerH: number, grid: HTMLElement): BuildRowModelResult {
  const jobBarMap: Record<string, JobBarMapEntry[]> = {};
  const visibleRows = buildVisibleTaskRows();

  // .timeline-grid's own CSS only guarantees min-height:100% of its
  // scroll container — every child in here (row backgrounds aside) is
  // position:absolute, so they never grow that box themselves. Elements
  // anchored with top:0/bottom:0 to fill it (.grid-line day separators,
  // .today-line) were stopping at the viewport edge instead of reaching
  // the actual last task row when there were more rows than fit on
  // screen. Explicitly size the box to cover every row plus a few extra
  // rows of breathing room below the last task, falling back to at least
  // the viewport height so a short list still fills the visible area.
  const GANTT_EXTRA_ROWS_BELOW = 4;
  const gridHeightPx = Math.max(containerH, (visibleRows.length + GANTT_EXTRA_ROWS_BELOW) * GANTT_ROW_H);
  grid.style.height = gridHeightPx + 'px';

  return { jobBarMap, visibleRows, gridHeightPx };
}

export function drawTodayLine(todayLineLayer: HTMLElement, today: Date, totalDays: number): void {
  const todayIdx = getDaysDiff(startDate, today);
  const data: TodayLineData | null = (todayIdx >= 0 && todayIdx < totalDays) ? {
    left: todayIdx * dayWidth + dayWidth / 2,
    label: 'Today — ' + today.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  } : null;
  renderTodayLineInto(todayLineLayer, data);
}

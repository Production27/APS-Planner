// Draws the Gantt. renderGantt() runs these steps in a fixed order, each handing its
// result to the next. The steps live in their own files:
//   gantt-grid.ts          the empty chart, the date header, today's line
//   gantt-rows.ts          which rows to show
//   gantt-left-panel.ts    the left panel
//   gantt-bars.ts          the bars
//   gantt-connectors.ts    the lines joining a job's bars
//   gantt-reorder.ts       the slide when rows change order
// What people do on the Gantt:
//   gantt-drag.ts          move and resize bars (changes task dates)
//   gantt-view-state.ts    fold rows, isolate a job or task
//   gantt-dates.ts         date range, date popover, tooltip
//   gantt-zoom.ts, gantt-scroll.ts, gantt-column-resize.ts
// Used by several: gantt-shared.ts, and job-rows.ts (also the Calendar).
import { syncGanttFocusBanner, updateGanttBulkToggle } from './gantt-view-state';
import { setupDateRangeAndGrid, buildDateHeader, buildRowModel, drawTodayLine } from './gantt-grid';
import { renderLeftPanelRows } from './gantt-left-panel';
import { renderTimelineBars } from './gantt-bars';
import { drawConnectorLines } from './gantt-connectors';
import { captureBarTopsByRowKey, animateReorderedBars } from './gantt-reorder';
import { restoreScrollPosition } from './gantt-scroll';

export function renderGantt(): void {
  syncGanttFocusBanner();

  const oldBarTops = captureBarTopsByRowKey();

  const {
    grid, header, leftBody, gridLinesLayer, rowBgLayer, todayLineLayer, barsLayer, connectorsLayer,
    totalDays, containerH, gridWidth, savedScrollLeft, savedScrollTop,
  } = setupDateRangeAndGrid();
  const today = buildDateHeader(totalDays, gridLinesLayer, header);
  const { jobBarMap, visibleRows, gridHeightPx } = buildRowModel(containerH, grid);
  renderLeftPanelRows(visibleRows, rowBgLayer, gridWidth, leftBody, gridHeightPx);
  drawTodayLine(todayLineLayer, today, totalDays);
  renderTimelineBars(visibleRows, barsLayer, jobBarMap);
  drawConnectorLines(gridWidth, jobBarMap, connectorsLayer);
  restoreScrollPosition(savedScrollTop, savedScrollLeft);

  animateReorderedBars(oldBarTops, jobBarMap, gridWidth, connectorsLayer);
  updateGanttBulkToggle();
}
